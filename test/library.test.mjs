import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { readPhoto, rankPhotos } from '../lib/library.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-lib-'));
let server, base, claude;
const asked = [];

// Two fictional photos: a job interview and a family at home (tiny JPEG-looking bytes).
const jpeg = (tag) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag)]);
const INTERVIEW = jpeg('interview');
const FAMILY = jpeg('family-at-home');
const url = (b) => `data:image/jpeg;base64,${b.toString('base64')}`;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body) {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}
let alice, sara, bob, coA, coB;

before(async () => {
  // A stand-in for Claude: describes photos it is shown and picks the photo whose words fit the post.
  claude = httpServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    asked.push(body);
    const content = body.messages[0].content;
    let out;
    if (Array.isArray(content)) {
      const bytes = Buffer.from(content[0].source.data, 'base64').toString();
      out = bytes.includes('interview') ? { description: 'A recruiter talks with a young man across a desk in an office.', tags: 'job interview, hiring, office' } : { description: 'A family relaxes in a cosy living room.', tags: 'home, family, living room' };
    } else if (!content.includes("The company's photos:")) {
      out = { svg: '<svg viewBox="0 0 1000 1000"><circle cx="500" cy="500" r="300" fill="#fde68a"/></svg>' };
    } else {
      const [post, list] = content.split("The company's photos:");
      const lines = list.split('\n').filter((l) => /^\d+\./.test(l));
      const hit = lines.find((l) => (/hiring|interview/i.test(post) ? /recruiter/i : /family/i).test(l));
      out = { ranked: hit ? [parseInt(hit, 10)] : [] };
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }] }));
  });
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));
  server = createServer({ dbFile: join(dir, 't.db'), env: { ANTHROPIC_API_KEY: 'test-key', SD_ANTHROPIC_URL: `http://127.0.0.1:${claude.address().port}/v1/messages` } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); sara = new Browser(); bob = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice Rahimi', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  coA = (await alice.me()).companies[0].id;
  const s = createInvitation(server.db, { kind: 'member', email: 'sara@northline.example', companyId: coA, role: 'staff' });
  await sara.req('POST', '/api/activate', { token: s.token, name: 'Sara Ahmadi', password: 'a long enough password' });
  await sara.me();
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@harbour.example', workspaceName: 'Harbour' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Harbour Supply (fictional)', password: 'another long password 2' });
  coB = (await bob.me()).companies[0].id;
});
after(() => { server.close(); claude.close(); rmSync(dir, { recursive: true, force: true }); });

test('only real JPEG, PNG or WebP photos are accepted', () => {
  assert.equal(readPhoto(url(INTERVIEW)).mime, 'image/jpeg');
  assert.equal(readPhoto(`data:image/png;base64,${INTERVIEW.toString('base64')}`), null);
  assert.equal(readPhoto('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(readPhoto('https://example.com/a.jpg'), null);
});

test('without Claude, shared words pick the photo', async () => {
  const photos = [{ id: '1', description: 'A family in the living room', tags: 'home' }, { id: '2', description: 'A recruiter interviews a candidate', tags: 'hiring, interview' }];
  assert.deepEqual((await rankPhotos({}, false, photos, 'We are hiring! Interview on Friday')).map((p) => p.id), ['2']);
  assert.deepEqual(await rankPhotos({}, false, photos, 'Airplane over mountains'), []);
});

test('photo library: Claude describes each photo and the poster gets the one that fits the post', async () => {
  const p = `/api/companies/${coA}/posts`;
  assert.equal((await sara.req('POST', `${p}/photos`, { data: url(INTERVIEW) })).status, 403);
  assert.equal((await alice.req('POST', `${p}/photos`, { data: 'data:text/html;base64,PGI+' })).status, 400);
  const one = await alice.req('POST', `${p}/photos`, { data: url(INTERVIEW), name: 'IMG_1.jpg' });
  assert.equal(one.status, 200);
  assert.equal(one.data.described, true);
  assert.match(one.data.description, /recruiter/);
  assert.equal(asked[0].messages[0].content[0].type, 'image');
  const two = await alice.req('POST', `${p}/photos`, { data: url(FAMILY) });
  assert.match(two.data.description, /family/);

  const list = await sara.req('GET', `${p}/photos`);
  assert.equal(list.data.photos.length, 2);
  assert.equal(list.data.can_write, false);
  const img = await sara.req('GET', `${p}/photos/${one.data.id}/image`);
  assert.equal(img.type, 'image/jpeg');
  assert.deepEqual(img.data, INTERVIEW);
  // Another company sees none of it.
  assert.equal((await bob.req('GET', `/api/companies/${coB}/posts/photos`)).data.photos.length, 0);
  assert.ok([403, 404].includes((await bob.req('GET', `/api/companies/${coA}/posts/photos/${one.data.id}/image`)).status));

  const hire = await alice.req('POST', `${p}/picture`, { picture: 'a recruiter interviewing a candidate', post: 'We are hiring warehouse staff', style: 'photo' });
  assert.equal(hire.status, 200);
  assert.equal(hire.data.source, 'library');
  assert.equal(hire.data.data, url(INTERVIEW));
  assert.equal(hire.data.note, 'From your photo library.');
  const home = await alice.req('POST', `${p}/picture`, { picture: 'a happy family at home', post: 'Stay warm this winter', style: 'photo' });
  assert.equal(home.data.data, url(FAMILY));
  // A cartoon is never taken from the photos.
  assert.notEqual((await alice.req('POST', `${p}/picture`, { picture: 'a family', style: 'cartoon' })).data.source, 'library');

  // Correct the words, then remove.
  const ed = await alice.req('PUT', `${p}/photos/${two.data.id}`, { description: 'Our team at the Toronto shop', tags: 'team, shop' });
  assert.equal(ed.data.description, 'Our team at the Toronto shop');
  assert.equal((await alice.req('DELETE', `${p}/photos/${two.data.id}`)).data.ok, true);
  assert.equal((await alice.req('GET', `${p}/photos/${two.data.id}/image`)).status, 404);
  assert.equal((await alice.req('GET', `${p}/photos`)).data.photos.length, 1);
  const audit = server.db.prepare("SELECT action FROM audit_events WHERE action LIKE 'post.photo.%'").all().map((r) => r.action);
  assert.deepEqual(audit, ['post.photo.add', 'post.photo.add', 'post.photo.edit', 'post.photo.remove']);
});
