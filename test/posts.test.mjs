import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { templatePost, wantsMedia, normalizeDesign, safeSvg, normalizeVisuals } from '../lib/posts.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-posts-'));
let server, base;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, headers = {}) {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}

let alice, sara, vic, bob, coA, coB, saraId;
const join_ = async (b, email, name, role) => {
  const inv = createInvitation(server.db, { kind: 'member', email, companyId: coA, role });
  await b.req('POST', '/api/activate', { token: inv.token, name, password: 'a long enough password' });
  return (await b.me()).user.id;
};

before(async () => {
  server = createServer({ dbFile: join(dir, 't.db'), env: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); sara = new Browser(); vic = new Browser(); bob = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice Rahimi', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  coA = (await alice.me()).companies[0].id;
  saraId = await join_(sara, 'sara@northline.example', 'Sara Ahmadi', 'staff');
  await join_(vic, 'vic@northline.example', 'Vic Viewer', 'viewer');
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@harbour.example', workspaceName: 'Harbour' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Harbour Supply (fictional)', password: 'another long password 2' });
  coB = (await bob.me()).companies[0].id;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

test('a request for a poster or a reel is understood, in English and Dari', () => {
  assert.deepEqual(wantsMedia('Post about our winter sale with a poster and a short reel'), { poster: true, video: true });
  assert.deepEqual(wantsMedia('یک پست با عکس برای تخفیف زمستانی'), { poster: true, video: false });
  assert.deepEqual(wantsMedia('برای اینستاگرام یک ویدیو کوتاه بساز'), { poster: false, video: true });
  assert.deepEqual(wantsMedia('Thank our customers for 2026'), { poster: false, video: false });
  const t = templatePost('Write a post about our winter sale: 15% off insulation kits, with a poster and a reel');
  assert.equal(t.text, 'Our winter sale: 15% off insulation kits');
  assert.deepEqual(t.media, { poster: true, video: true });
  assert.match(t.hashtags, /#Winter/);
  const d = normalizeDesign({ headline: 'x'.repeat(200), theme: 'neon', layout: 'zigzag', scenes: ['a', '', 'b', 'c', 'd', 'e', 'f'], extra: '<script>' });
  assert.equal(d.headline.length, 70);
  assert.deepEqual([d.theme, d.layout, d.scenes.length, 'extra' in d], ['indigo', 'bold', 5, false]);
});

test('Posts & Scheduling: draft with poster and reel, review, approve the exact version, record as posted', async () => {
  assert.equal((await alice.me()).modules.find((m) => m.key === 'posts').state, 'live');
  const d = (await alice.req('POST', `/api/companies/${coA}/posts/draft`, { brief: 'post about our winter sale, 15% off until Jan 10, with a poster and a reel', channels: ['Instagram'] })).data;
  assert.equal(d.source, 'template');
  assert.deepEqual(d.media, { poster: true, video: true });
  const design = { headline: 'Winter sale', sub: '15% off until Jan 10', cta: 'Shop now', badge: '15% OFF', theme: 'sunset', layout: 'card', scenes: ['Stay warm', '15% off', 'Until Jan 10'] };
  const r = await alice.req('POST', `/api/companies/${coA}/posts`, { text: d.text, hashtags: d.hashtags, channels: ['Instagram', 'TikTok'], planned_at: '2026-12-20T10:00', tz: 'America/Toronto', media: d.media, design });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = r.data;
  assert.deepEqual(p.design, { ...design, style: 'photo', visuals: [], palette: 'navy' });
  assert.equal(p.status, 'draft');
  // Recording as posted needs the approved version; approval needs review first.
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'done' })).status, 409);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'approve' })).status, 409);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'review' })).data.status, 'ready_for_review');
  const ap = (await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'approve' })).data;
  assert.equal(ap.approved_current, true);
  // Editing cancels the approval.
  const ed = (await alice.req('PUT', `/api/companies/${coA}/posts/${p.id}`, { ...ap, design: { ...design, theme: 'ocean' } })).data;
  assert.deepEqual([ed.status, ed.approved_current, ed.design.theme], ['draft', false, 'ocean']);
  assert.equal((await alice.req('PUT', `/api/companies/${coA}/posts/${p.id}`, { ...ap })).status, 409, 'stale version');
  await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'review' });
  await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'approve' });
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'done', url: 'javascript:alert(1)' })).status, 400);
  const done = (await alice.req('POST', `/api/companies/${coA}/posts/${p.id}/status`, { action: 'done', url: 'https://instagram.example/p/1' })).data;
  assert.equal(done.status, 'done');
  assert.ok(server.db.prepare("SELECT 1 FROM audit_events WHERE action = 'post.done'").get());
});

test('posts check channels and X length, and stay inside roles and companies', async () => {
  const base = { text: 'Hello', channels: ['Instagram'], tz: 'America/Toronto' };
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts`, { ...base, channels: [] })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts`, { ...base, channels: ['MySpace'] })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts`, { ...base, channels: ['X'], text: 'a'.repeat(281) })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts`, { ...base, tz: 'Mars/Base' })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/posts`, { ...base, planned_at: 'tomorrow' })).status, 400);
  const p = (await alice.req('POST', `/api/companies/${coA}/posts`, base)).data;
  assert.equal((await sara.req('POST', `/api/companies/${coA}/posts`, base)).status, 403, 'staff cannot write posts');
  assert.equal((await vic.req('POST', `/api/companies/${coA}/posts/draft`, { brief: 'x' })).status, 403);
  assert.equal((await vic.req('GET', `/api/companies/${coA}/posts`)).status, 200, 'viewers can read');
  assert.ok([403, 404].includes((await bob.req('GET', `/api/companies/${coA}/posts/${p.id}`)).status), 'other company is refused');
  assert.equal((await bob.req('GET', `/api/companies/${coB}/posts/${p.id}`)).status, 404);
});

test('poster pictures: built-in scenes, safe drawings and small photos are kept; anything else is dropped', async () => {
  const base = { headline: 'We are hiring', sub: '', cta: '', badge: '', theme: 'indigo', layout: 'bold', scenes: [] };
  assert.equal(normalizeDesign({ ...base, art: 'interview' }).art, 'interview');
  assert.equal(normalizeDesign({ ...base, art: 'unicorn' }).art, undefined);
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><defs><linearGradient id="a"><stop offset="0" stop-color="#fff"/></linearGradient></defs><circle cx="500" cy="500" r="400" fill="url(#a)"/><path d="M0 0h10"/></svg>';
  assert.equal(safeSvg(ok), ok);
  assert.deepEqual(normalizeDesign({ ...base, art: 'ai', svg: ok }).svg, ok);
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"></svg>', '<svg><image href="https://x"/></svg>', '<svg><a href="#"><rect/></a></svg>',
    '<svg><rect fill="url(https://x/y)"/></svg>', '<svg><foreignObject/></svg>', '<svg><rect style="fill:red"/></svg>', '<!DOCTYPE svg><svg></svg>']) assert.equal(safeSvg(bad), '', bad);
  assert.equal(normalizeDesign({ ...base, art: 'ai', svg: '<svg><script/></svg>' }).art, undefined);
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  assert.equal(normalizeDesign({ ...base, art: 'photo', photo }).photo, photo);
  assert.equal(normalizeDesign({ ...base, art: 'photo', photo: 'data:image/svg+xml;base64,PHN2Zz4=' }).art, undefined);
  // Without a picture AI or Claude switched on, making a picture says so instead of failing silently.
  const r = await alice.req('POST', `/api/companies/${coA}/posts/picture`, { picture: 'an employer interviewing a candidate', style: 'photo' });
  assert.equal(r.status, 409);
  assert.equal((await sara.req('POST', `/api/companies/${coA}/posts/picture`, { picture: 'x' })).status, 403);
  assert.equal(normalizeDesign({ ...base, picture: 'a pilot in a cockpit', style: 'cartoon' }).style, 'cartoon');
  const saved = await alice.req('POST', `/api/companies/${coA}/posts`, { text: 'We are hiring', hashtags: '', channels: ['Instagram'], tz: 'America/Toronto', media: { poster: true, video: false }, design: { ...base, art: 'photo', photo } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.design.photo, photo);
});

test('designed images: short texts and chart numbers are kept, the rest is dropped', async () => {
  const v = normalizeVisuals([
    { kind: 'cover', kicker: 'Canada job market', stat: '6.8%', stat_label: 'unemployment rate', title: 'Where the jobs are', body: 'x', items: [], unit: '', source: 'Statistics Canada, LFS, Nov 2026', extra: '<script>' },
    { kind: 'chart', title: 'Open jobs by sector', items: [{ label: 'Health care', value: 121.456 }, { label: 'Retail', value: 'abc' }], unit: 'k' },
    { kind: 'slide', title: 'Skilled trades', items: [{ label: 'Paid apprenticeships', value: 0 }] },
    { kind: 'hack', title: 'y'.repeat(500) }, { kind: 'quote' }, null, 'text',
    ...Array.from({ length: 6 }, () => ({ kind: 'slide', title: 'more' })),
  ]);
  assert.equal(v.length, 6);
  assert.equal('extra' in v[0], false);
  assert.deepEqual(v[1].items, [{ label: 'Health care', value: 121.46 }, { label: 'Retail', value: null }]);
  assert.deepEqual(v[2].items, [{ label: 'Paid apprenticeships', value: null }]);
  assert.deepEqual([v[3].kind, v[3].title.length], ['slide', 110]);
  const r = await alice.req('POST', `/api/companies/${coA}/posts`, { text: 'The job market in Canada', channels: ['LinkedIn'], tz: 'America/Toronto', media: { poster: false, video: false }, design: { headline: 'Jobs', palette: 'maple', vsize: 'wide', visuals: v.slice(0, 3) } });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.design.visuals.length, r.data.design.palette, r.data.design.vsize, r.data.design.visuals[0].stat], [3, 'maple', 'wide', '6.8%']);
});
