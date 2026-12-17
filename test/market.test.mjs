import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-market-'));
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).toString('base64')}`;
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(64, 1)]);
let server, base, claude;
const asked = [];
let claudeFails = false;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, headers = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, ...headers }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}
let alice, sara, vic, bob, co, co2;

before(async () => {
  claude = httpServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    asked.push(b);
    if (claudeFails) { res.writeHead(500); res.end('{}'); return; }
    const out = { title: 'IKEA Poäng armchair, birch, beige cushion', category: 'Furniture', condition: 'Used - Good', brand: 'IKEA',
      description: 'IKEA Poäng armchair with a birch frame and a beige cushion.\n- Label: IKEA of Sweden, POÄNG\n- Small scuff on the left armrest', checks: ['Check the cushion size: the tag is folded'] };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }] }));
  });
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));
  server = createServer({ dbFile: join(dir, 't.db'), env: { ANTHROPIC_API_KEY: 'test-key', SD_ANTHROPIC_URL: `http://127.0.0.1:${claude.address().port}/v1/messages` } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); sara = new Browser(); vic = new Browser(); bob = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice Rahimi', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  co = (await alice.me()).companies[0].id;
  for (const [br, email, role] of [[sara, 'sara@northline.example', 'manager'], [vic, 'vic@northline.example', 'viewer']]) {
    const s = createInvitation(server.db, { kind: 'member', email, companyId: co, role });
    await br.req('POST', '/api/activate', { token: s.token, name: email.split('@')[0], password: 'a long enough password' });
    await br.me();
  }
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@other.example', workspaceName: 'Other' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Other Co (fictional)', password: 'another long password' });
  co2 = (await bob.me()).companies[0].id;
});
after(() => { server.close(); claude.closeAllConnections(); claude.close(); rmSync(dir, { recursive: true, force: true }); });

test('Marketplace: photos and a price in, a complete listing out; the location is set once', async () => {
  const m = `/api/companies/${co}/marketplace`;
  const first = await sara.req('GET', m);
  assert.equal(first.data.location, '');
  assert.equal(first.data.can_write, true);
  assert.equal((await vic.req('POST', `${m}/listings`, { price: '120', photos: [JPEG] })).status, 403);
  assert.equal((await sara.req('POST', `${m}/listings`, { price: 'cheap', photos: [JPEG], location: 'Scarborough, Toronto, ON' })).status, 400);
  assert.equal((await sara.req('POST', `${m}/listings`, { price: '120', photos: [], location: 'Scarborough, Toronto, ON' })).status, 400);
  assert.equal((await sara.req('POST', `${m}/listings`, { price: '120', photos: ['data:image/png;base64,AAAA'], location: 'Scarborough, Toronto, ON' })).status, 400);
  assert.equal((await sara.req('POST', `${m}/listings`, { price: '120', photos: [JPEG] })).status, 400); // no location yet

  // First listing: the location comes with it and is remembered.
  const r = await sara.req('POST', `${m}/listings`, { price: '$1,200', photos: [JPEG, JPEG], location: 'Scarborough, Toronto, ON', note: 'pick up only' });
  assert.equal(r.status, 200);
  const L = r.data;
  assert.equal(L.title, 'IKEA Poäng armchair, birch, beige cushion');
  assert.equal(L.price, '1200');
  assert.equal(L.category, 'Furniture');
  assert.equal(L.condition, 'Used - Good');
  assert.equal(L.written_by, 'claude');
  assert.deepEqual(L.checks, ['Check the cushion size: the tag is folded']);
  assert.equal(L.location, 'Scarborough, Toronto, ON');
  assert.equal(L.media.length, 2);
  assert.match(L.copy, /\$1200 CAD/);
  assert.match(L.copy, /Pickup: Scarborough, Toronto, ON/);
  // Claude saw both photos and the seller's note, as material.
  const content = asked.at(-1).messages[0].content;
  assert.equal(content.filter((c) => c.type === 'image').length, 2);
  assert.match(content.at(-1).text, /<note>\npick up only\n<\/note>/);
  assert.equal((await sara.req('GET', m)).data.location, 'Scarborough, Toronto, ON');

  // The second listing needs only photos and a price.
  const r2 = await sara.req('POST', `${m}/listings`, { price: '40', photos: [JPEG] });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.location, 'Scarborough, Toronto, ON');
  // Changing the location once changes it for the next listings.
  assert.equal((await sara.req('PUT', `${m}/location`, { location: 'North York, Toronto, ON' })).data.location, 'North York, Toronto, ON');
  assert.equal((await sara.req('POST', `${m}/listings`, { price: '15', photos: [JPEG] })).data.location, 'North York, Toronto, ON');

  // Photos are served only inside the company.
  const pic = await sara.req('GET', L.media[0].url);
  assert.equal(pic.status, 200);
  assert.equal(pic.type, 'image/jpeg');
  assert.equal((await bob.req('GET', L.media[0].url)).status, 404);
  assert.equal((await bob.req('GET', `/api/companies/${co2}/marketplace/listings/${L.id}`)).status, 404);

  // A phone video is kept as the raw file; a fake one is refused.
  const vurl = `${m}/listings/${L.id}/video`;
  assert.equal((await sara.req('POST', vurl, Buffer.from('not a video at all'), { 'Content-Type': 'video/mp4' })).status, 415);
  assert.equal((await sara.req('POST', vurl, MP4, { 'Content-Type': 'image/png' })).status, 415);
  assert.equal((await vic.req('POST', vurl, MP4, { 'Content-Type': 'video/mp4' })).status, 403);
  assert.equal((await sara.req('POST', vurl, MP4, { 'Content-Type': 'video/quicktime' })).status, 201);
  const withVideo = (await sara.req('GET', `${m}/listings/${L.id}`)).data;
  assert.equal(withVideo.media.filter((x) => x.kind === 'video').length, 1);
  const vid = await sara.req('GET', withVideo.media.find((x) => x.kind === 'video').url);
  assert.equal(vid.type, 'video/quicktime');
  assert.equal(vid.data.length, MP4.length);
});

test('Marketplace: approve the exact listing, open Facebook, record it, mark it sold', async () => {
  const m = `/api/companies/${co}/marketplace`;
  const L = (await sara.req('POST', `${m}/listings`, { price: '75', photos: [JPEG] })).data;
  assert.equal((await sara.req('POST', `${m}/listings/${L.id}/listed`, {})).status, 409); // not approved yet
  assert.equal((await sara.req('POST', `${m}/listings/${L.id}/approve`, { version: L.version + 5 })).status, 409);
  const ok = await sara.req('POST', `${m}/listings/${L.id}/approve`, { version: L.version });
  assert.equal(ok.data.status, 'approved');
  assert.equal(ok.data.approved, true);
  // An edit after approval cancels it.
  const ed = await sara.req('PUT', `${m}/listings/${L.id}`, { price: '70', version: ok.data.version });
  assert.equal(ed.data.status, 'draft');
  assert.equal(ed.data.price, '70');
  const ok2 = await sara.req('POST', `${m}/listings/${L.id}/approve`, { version: ed.data.version });
  assert.equal((await sara.req('POST', `${m}/listings/${L.id}/listed`, { url: 'javascript:alert(1)' })).status, 400);
  const listed = await sara.req('POST', `${m}/listings/${L.id}/listed`, { url: 'https://www.facebook.com/marketplace/item/123' });
  assert.equal(listed.data.status, 'listed');
  assert.equal(listed.data.listed_url, 'https://www.facebook.com/marketplace/item/123');
  assert.equal((await sara.req('PUT', `${m}/listings/${L.id}`, { price: '60', version: listed.data.version })).data.status, 'listed');
  const sold = await sara.req('POST', `${m}/listings/${L.id}/sold`, {});
  assert.equal(sold.data.status, 'sold');
  assert.equal((await sara.req('PUT', `${m}/listings/${L.id}`, { price: '50' })).status, 409);
  assert.ok(ok2.data.approved);
  const acts = server.db.prepare("SELECT action FROM audit_events WHERE target = ? ORDER BY created_at, rowid").all(L.id).map((r) => r.action);
  assert.deepEqual(acts, ['listing.create', 'listing.approve', 'listing.update', 'listing.approve', 'listing.listed', 'listing.update', 'listing.sold']);
});

test('Marketplace: when Claude cannot look, the listing is kept and says what to do', async () => {
  claudeFails = true;
  const m = `/api/companies/${co}/marketplace`;
  const r = await sara.req('POST', `${m}/listings`, { price: '30', photos: [JPEG], note: 'Blue kettle' });
  claudeFails = false;
  assert.equal(r.status, 200);
  assert.equal(r.data.written_by, 'person');
  assert.equal(r.data.title, 'Blue kettle');
  assert.match(r.data.checks[0], /Claude could not look/);
  assert.equal((await sara.req('POST', `${m}/listings/${r.data.id}/approve`, { version: r.data.version })).status, 400);
  const again = await sara.req('POST', `${m}/listings/${r.data.id}/again`, {});
  assert.equal(again.data.written_by, 'claude');
  assert.equal(again.data.category, 'Furniture');
});
