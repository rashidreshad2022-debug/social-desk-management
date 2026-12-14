// Website Content Management with a mocked WordPress bridge (no real site is contacted).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, owner, join } from './helpers.mjs';

const wp = { posts: new Map(), calls: 0, mode: 'ok' };
async function fakeWordPress(url, opts = {}) {
  const u = new URL(url);
  if (opts.method === 'POST' && u.pathname === '/wp-json/social-desk/v1/article') {
    wp.calls++;
    if (wp.mode === 'down') throw new TypeError('fetch failed');
    if (wp.mode === 'refuse') return new Response('{}', { status: 403 });
    const auth = Buffer.from(opts.headers.Authorization.split(' ')[1], 'base64').toString();
    assert.equal(auth, 'sd-bot:abcd efgh ijkl mnop');
    const p = JSON.parse(opts.body);
    if (!wp.posts.has(p.operation_id)) wp.posts.set(p.operation_id, { id: wp.posts.size + 100, ...p });
    const post = wp.posts.get(p.operation_id);
    const category = p.section === 'news' ? 7 : 9;
    return Response.json({ id: post.id, status: p.mode, category_id: category, url: p.mode === 'publish' ? `https://blog.example.com/?p=${post.id}` : null });
  }
  if (u.origin === 'https://blog.example.com' && u.searchParams.get('p')) return new Response('ok');
  throw new Error('unexpected request ' + url);
}

let ctx, boss, co, staff, siteId;
before(async () => {
  ctx = await startServer({ fetcher: fakeWordPress });
  [boss, co] = await owner(ctx, 'boss@northline.example', 'Northline (fictional)');
  staff = await join(ctx, boss, co, 'sam@northline.example', 'staff', 'Sam');
});
after(() => ctx.stop());
const A = () => `/api/companies/${co}/articles`;

test('connect a site with a section allow-list; password is never returned', async () => {
  const r = await boss.req('POST', `/api/companies/${co}/sites`, { provider: 'wordpress', name: 'Northline blog', url: 'https://blog.example.com', username: 'sd-bot', app_password: 'abcd efgh ijkl mnop',
    sections: [{ key: 'news', label: 'News', category_id: 7, direct_publish: false }, { key: 'education', label: 'Education', category_id: 9, direct_publish: true, aliases: 'آموزش, learn' }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  siteId = r.data.id;
  const list = (await boss.req('GET', `/api/companies/${co}/sites`)).data;
  assert.equal(list.length, 1);
  assert.ok(!JSON.stringify(list).includes('abcd'));
  const row = ctx.db.prepare('SELECT secret FROM sites').get();
  assert.ok(!row.secret.includes('abcd'), 'stored encrypted');
  assert.equal((await staff.req('POST', `/api/companies/${co}/sites`, { provider: 'wordpress' })).status, 403);
  assert.equal((await boss.req('POST', `/api/companies/${co}/sites`, { provider: 'wordpress', url: 'http://insecure.example.com', username: 'x', app_password: 'y', sections: [{ key: 'a', category_id: 1 }] })).status, 400);
});

test('blocked sections and direct publishing are refused at draft time', async () => {
  assert.equal((await boss.req('POST', A(), { site_id: siteId, section: 'sports', title: 'T', body: 'B' })).status, 400);
  assert.equal((await boss.req('POST', A(), { site_id: siteId, section: 'news', mode: 'publish', title: 'T', body: 'B' })).status, 400);
});

test('draft → review → approve → submit creates a WordPress draft once; nothing goes out before approval', async () => {
  const c = await boss.req('POST', A(), { site_id: siteId, section: 'news', title: 'Winter window care (fictional)', body: 'Keep tracks clean.' });
  assert.equal(c.status, 201);
  const id = c.data.id;
  const get = async () => (await boss.req('GET', `${A()}/${id}`)).data;
  assert.equal((await boss.req('POST', `${A()}/${id}/submit`, {})).status, 409);
  assert.equal(wp.calls, 0);
  let a = await get();
  assert.equal((await boss.req('POST', `${A()}/${id}/review`, { version: a.version })).status, 200);
  a = await get();
  assert.equal((await boss.req('POST', `${A()}/${id}/approve`, { version: a.version })).status, 200);
  const sent = await boss.req('POST', `${A()}/${id}/submit`, {});
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.status, 'completed');
  assert.equal(sent.data.provider.status, 'draft');
  assert.equal(sent.data.provider.url, null);
  assert.equal(wp.calls, 1);
  assert.equal((await boss.req('POST', `${A()}/${id}/submit`, {})).status, 409);
});

test('an edit after approval cancels the approval', async () => {
  const id = (await boss.req('POST', A(), { site_id: siteId, section: 'education', mode: 'publish', title: 'How to measure a window', body: 'Width first.' })).data.id;
  let a = (await boss.req('GET', `${A()}/${id}`)).data;
  await boss.req('POST', `${A()}/${id}/review`, { version: a.version });
  a = (await boss.req('GET', `${A()}/${id}`)).data;
  await boss.req('POST', `${A()}/${id}/approve`, { version: a.version });
  a = (await boss.req('GET', `${A()}/${id}`)).data;
  assert.equal(a.status, 'approved');
  assert.equal((await boss.req('PUT', `${A()}/${id}`, { site_id: siteId, section: 'education', mode: 'publish', title: 'How to measure a window!', body: 'Width first.', version: a.version })).status, 200);
  a = (await boss.req('GET', `${A()}/${id}`)).data;
  assert.equal(a.status, 'draft');
  assert.equal(a.approval, null);
  assert.equal((await boss.req('POST', `${A()}/${id}/submit`, {})).status, 409);
  // Approve again and publish: the public URL is checked.
  await boss.req('POST', `${A()}/${id}/review`, { version: a.version });
  a = (await boss.req('GET', `${A()}/${id}`)).data;
  await boss.req('POST', `${A()}/${id}/approve`, { version: a.version });
  const r = await boss.req('POST', `${A()}/${id}/submit`, {});
  assert.equal(r.data.provider.status, 'publish');
  assert.match(r.data.provider.url, /^https:\/\/blog\.example\.com\//);
});

test('network failure is marked uncertain; the retry reuses the operation and makes no duplicate', async () => {
  const id = (await boss.req('POST', A(), { site_id: siteId, section: 'news', title: 'Holiday hours (fictional)', body: 'Closed Dec 25.' })).data.id;
  let a = (await boss.req('GET', `${A()}/${id}`)).data;
  await boss.req('POST', `${A()}/${id}/review`, { version: a.version });
  a = (await boss.req('GET', `${A()}/${id}`)).data;
  await boss.req('POST', `${A()}/${id}/approve`, { version: a.version });
  wp.mode = 'down';
  assert.equal((await boss.req('POST', `${A()}/${id}/submit`, {})).status, 502);
  assert.equal((await boss.req('GET', `${A()}/${id}`)).data.status, 'uncertain');
  const before = wp.posts.size;
  wp.mode = 'ok';
  assert.equal((await boss.req('POST', `${A()}/${id}/submit`, {})).status, 200);
  assert.equal((await boss.req('POST', `${A()}/${id}/submit`, {})).status, 409);
  assert.equal(wp.posts.size, before + 1);
});

test('approvals page and role limits', async () => {
  assert.equal((await staff.req('GET', A())).status, 403);
  assert.equal((await staff.req('GET', `/api/companies/${co}/approvals`)).status, 403);
  const ap = await boss.req('GET', `/api/companies/${co}/approvals`);
  assert.equal(ap.status, 200);
  assert.ok(Array.isArray(ap.data.articles_to_review));
});
