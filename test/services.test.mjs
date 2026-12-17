import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-svc-'));
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]).toString('base64');
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const TOKEN = 'cf_test_token_abcdefghijklmnopqrstuvwxyz_123';
let server, base, cf;
const seen = [];

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body) {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}
let alice, sara, co;

before(async () => {
  // A stand-in for Cloudflare Workers AI (FLUX).
  cf = httpServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    seen.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.headers.authorization === `Bearer ${TOKEN}` ? { success: true, result: { image: JPEG } } : { success: false }));
  });
  await new Promise((r) => cf.listen(0, '127.0.0.1', r));
  server = createServer({ dbFile: join(dir, 't.db'), env: { SD_SECRET_KEY: 'test-secret-key-0123456789abcdef', SD_IMAGE_URL: `http://127.0.0.1:${cf.address().port}/run` } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); sara = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice Rahimi', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  co = (await alice.me()).companies[0].id;
  const s = createInvitation(server.db, { kind: 'member', email: 'sara@northline.example', companyId: co, role: 'manager' });
  await sara.req('POST', '/api/activate', { token: s.token, name: 'Sara Ahmadi', password: 'a long enough password' });
  await sara.me();
});
after(() => { server.close(); cf.closeAllConnections(); cf.close(); rmSync(dir, { recursive: true, force: true }); });

test('picture service: the company connects its own Cloudflare account and posts get real-looking pictures', async () => {
  const c = `/api/companies/${co}/connections`;
  assert.deepEqual((await alice.req('GET', c)).data.picture, { connected: false, ready: false, service: null, account_hint: null, connected_at: null, from_server: false, can_store: true });
  assert.equal((await alice.req('POST', `/api/companies/${co}/posts/picture`, { picture: 'a recruiter interviews a candidate', style: 'photo' })).status, 409);
  // Only an owner or admin connects; keys are checked.
  assert.equal((await sara.req('PUT', `${c}/picture`, { account_id: ACCOUNT, token: TOKEN })).status, 403);
  assert.equal((await alice.req('PUT', `${c}/picture`, { account_id: 'abc', token: TOKEN })).status, 400);
  assert.equal((await alice.req('PUT', `${c}/picture`, { account_id: ACCOUNT, token: 'short' })).status, 400);
  const on = await alice.req('PUT', `${c}/picture`, { account_id: ACCOUNT, token: TOKEN });
  assert.equal(on.status, 200);
  assert.deepEqual([on.data.picture.connected, on.data.picture.ready, on.data.picture.service, on.data.picture.account_hint], [true, true, 'FLUX', '…cdef']);
  // The token is stored encrypted, never in plain text.
  const row = server.db.prepare('SELECT secret_enc, info FROM company_services').get();
  assert.equal(row.secret_enc.includes(TOKEN), false);
  assert.equal(row.info.includes(ACCOUNT), false);

  const t = await alice.req('POST', `${c}/picture/test`, {});
  assert.equal(t.data.data, `data:image/jpeg;base64,${JPEG}`);
  assert.equal(seen.at(-1).auth, `Bearer ${TOKEN}`);

  // A manager's post now gets a FLUX picture made from Claude's description.
  const p = await sara.req('POST', `/api/companies/${co}/posts/picture`, { picture: 'a recruiter interviews a candidate in an office', style: 'photo' });
  assert.deepEqual([p.status, p.data.source, p.data.data], [200, 'image-ai', `data:image/jpeg;base64,${JPEG}`]);
  assert.match(p.data.note, /Made by AI \(FLUX\)/);
  assert.match(seen.at(-1).body.prompt, /realistic editorial photograph.*a recruiter interviews a candidate in an office/);
  assert.equal((await sara.req('GET', `/api/companies/${co}/posts`)).data.image_ready, true);

  // A wrong key says so; disconnect forgets it.
  await alice.req('PUT', `${c}/picture`, { account_id: ACCOUNT, token: 'cf_wrong_token_abcdefghijklmnopqrstuvwxyz_9' });
  const bad = await alice.req('POST', `${c}/picture/test`, {});
  assert.equal(bad.status, 502);
  assert.match(bad.data.error, /Account ID/);
  const off = await alice.req('DELETE', `${c}/picture`);
  assert.equal(off.data.picture.connected, false);
  assert.equal(server.db.prepare('SELECT count(*) AS n FROM company_services').get().n, 0);
  const acts = server.db.prepare("SELECT action FROM audit_events WHERE action LIKE 'connection.picture.%'").all().map((r) => r.action);
  assert.deepEqual(acts, ['connection.picture.connect', 'connection.picture.test', 'connection.picture.connect', 'connection.picture.test', 'connection.picture.disconnect']);
});
