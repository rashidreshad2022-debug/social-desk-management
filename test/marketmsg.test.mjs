import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { ruleReply } from '../lib/marketmsg.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-mkmsg-'));
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).toString('base64')}`;
let server, base, claude;
const asked = [];
let claudeFails = false;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body) {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, data: (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : null };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}
let alice, vic, bob, co, co2;

// A fake Claude: a listing for photos; for buyer messages, the kind follows the words in the message.
const answer = (prompt) => {
  if (!/<chat>/.test(prompt)) return { title: 'DeWalt 20V drill', category: 'Tools', condition: 'Used - Good', brand: 'DeWalt', description: 'DeWalt 20V drill with one battery.', checks: [] };
  const last = prompt.split('Buyer: ').at(-1);
  if (/\$\d+/.test(last)) return { kind: 'offer', reply: 'Thanks for the offer! Let me check.', summary: 'Offers $30.', offer: '$30', pickup_hint: '' };
  if (/saturday/i.test(last)) return { kind: 'pickup', reply: 'Saturday could work. What time?', summary: 'Wants to pick up on Saturday.', offer: '', pickup_hint: 'Saturday 2pm' };
  if (/address/i.test(last)) return { kind: 'address', reply: 'The address is [EXACT ADDRESS].', summary: 'Asks for the address.', offer: '', pickup_hint: '' };
  return { kind: 'basic', reply: 'Hi! Yes, it is still available.', summary: 'Asks if it is available.', offer: '', pickup_hint: '' };
};

before(async () => {
  claude = httpServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    asked.push(b);
    if (claudeFails) { res.writeHead(500); res.end('{}'); return; }
    const text = b.messages[0].content.filter((c) => c.type === 'text').map((c) => c.text).join('');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer(text)) }] }));
  });
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));
  server = createServer({ dbFile: join(dir, 't.db'), env: { ANTHROPIC_API_KEY: 'test-key', SD_ANTHROPIC_URL: `http://127.0.0.1:${claude.address().port}/v1/messages` } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); vic = new Browser(); bob = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice', company_name: 'Northline (fictional)', password: 'correct horse battery 1' });
  co = (await alice.me()).companies[0].id;
  const v = createInvitation(server.db, { kind: 'member', email: 'vic@northline.example', companyId: co, role: 'viewer' });
  await vic.req('POST', '/api/activate', { token: v.token, name: 'vic', password: 'a long enough password' });
  await vic.me();
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@other.example', workspaceName: 'Other' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Other (fictional)', password: 'another long password' });
  co2 = (await bob.me()).companies[0].id;
});
after(() => { server.close(); claude.closeAllConnections(); claude.close(); rmSync(dir, { recursive: true, force: true }); });

test('Publish to Marketplace: only an approved listing; the request waits for Facebook, honestly', async () => {
  const m = `/api/companies/${co}/marketplace`;
  const L = (await alice.req('POST', `${m}/listings`, { price: '45', photos: [JPEG], location: 'Scarborough, Toronto, ON' })).data;
  assert.equal((await alice.req('POST', `${m}/listings/${L.id}/publish`, {})).status, 409); // draft
  await alice.req('POST', `${m}/listings/${L.id}/approve`, { version: L.version });
  assert.equal((await vic.req('POST', `${m}/listings/${L.id}/publish`, {})).status, 403);
  const p = await alice.req('POST', `${m}/listings/${L.id}/publish`, {});
  assert.equal(p.status, 200);
  assert.equal(p.data.publish.status, 'waiting_facebook');
  assert.equal(p.data.facebook.marketplace, false);
  assert.equal((await alice.req('GET', `${m}/listings/${L.id}`)).data.publish.status, 'waiting_facebook');
  assert.equal((await bob.req('POST', `/api/companies/${co2}/marketplace/listings/${L.id}/publish`, {})).status, 404);
});

test('Buyer messages: Claude answers simple questions; discount, pickup and address wait for the seller', async () => {
  const m = `/api/companies/${co}/marketplace`;
  const L = (await alice.req('GET', m)).data.listings[0];
  assert.equal((await vic.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Sam', text: 'Is this available?' })).status, 403);
  assert.equal((await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Sam', text: '  ' })).status, 400);

  // Auto-answer is off by default: even a simple answer waits.
  let t = (await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Sam', text: 'Is this still available?' })).data;
  assert.equal(t.messages.at(-1).kind, 'basic');
  assert.equal(t.messages.at(-1).status, 'needs_seller');
  const sent = asked.at(-1);
  const prompt = sent.messages[0].content[0].text;
  assert.match(prompt, /<listing>[\s\S]*DeWalt 20V drill[\s\S]*Price: \$45 CAD/);
  assert.match(prompt, /<chat>[\s\S]*Buyer: Is this still available\?/);
  assert.match(sent.system, /Never confirm a time/);

  // The seller switches on auto-answers: the next simple answer is ready without asking.
  assert.equal((await vic.req('PUT', `${m}/auto`, { on: true })).status, 403);
  assert.equal((await alice.req('PUT', `${m}/auto`, { on: true })).data.auto_basic, true);
  t = (await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Sam', text: 'Is it available today?' })).data;
  assert.equal(t.messages.at(-1).status, 'ready');
  assert.equal(t.messages.length, 4); // same conversation

  // A discount never goes by itself, even with auto-answers on.
  t = (await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Sam', text: 'Would you take $30?' })).data;
  const offer = t.messages.at(-1);
  assert.equal(offer.kind, 'offer');
  assert.equal(offer.offer, '$30');
  assert.equal(offer.status, 'needs_seller');
  const list = (await alice.req('GET', m)).data;
  assert.equal(list.waiting, 2); // the first simple answer and the discount
  assert.equal(list.facebook.messages, false);

  // The seller changes the reply and approves it.
  const a1 = (await alice.req('POST', `${m}/messages/${offer.id}/approve`, { text: 'Sorry, $40 is the lowest I can do.' })).data;
  assert.equal(a1.messages.at(-1).status, 'ready');
  assert.equal(a1.messages.at(-1).text, 'Sorry, $40 is the lowest I can do.');
  assert.equal((await alice.req('POST', `${m}/messages/${offer.id}/approve`, {})).status, 409);

  // Pickup: approved with a date and time, it goes on the schedule.
  t = (await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Ana', text: 'Can I come Saturday?' })).data;
  const pk = t.messages.at(-1);
  assert.equal(pk.kind, 'pickup');
  assert.equal(pk.pickup_hint, 'Saturday 2pm');
  assert.equal((await alice.req('POST', `${m}/messages/${pk.id}/approve`, { text: 'Yes, Saturday 2pm works.', pickup_at: 'not a date' })).status, 400);
  await alice.req('POST', `${m}/messages/${pk.id}/approve`, { text: 'Yes, Saturday 2pm works.', pickup_at: '2026-12-19T19:00:00.000Z' });
  let box = (await alice.req('GET', `${m}/messages`)).data;
  assert.equal(box.pickups.length, 1);
  assert.equal(box.pickups[0].buyer, 'Ana');
  assert.equal(box.pickups[0].at, '2026-12-19T19:00:00.000Z');

  // Address: the placeholder must be replaced before it can be approved.
  t = (await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Ana', text: 'What is the exact address?' })).data;
  const ad = t.messages.at(-1);
  assert.equal(ad.kind, 'address');
  assert.equal((await alice.req('POST', `${m}/messages/${ad.id}/approve`, {})).status, 400);
  await alice.req('POST', `${m}/messages/${ad.id}/decline`, {});

  // Ready replies are marked sent by the person (Facebook is not connected).
  const ready = box.threads.flatMap((x) => x.messages).find((x) => x.status === 'ready');
  assert.equal((await alice.req('POST', `${m}/messages/${ready.id}/sent`, {})).data.messages.find((x) => x.id === ready.id).status, 'sent');
  await alice.req('POST', `${m}/pickups/${box.pickups[0].id}/done`, {});
  box = (await alice.req('GET', `${m}/messages`)).data;
  assert.equal(box.pickups.length, 0);
  assert.equal(box.threads.length, 2);

  // Another company sees none of it.
  assert.equal((await bob.req('GET', `/api/companies/${co2}/marketplace/messages`)).data.threads.length, 0);
  assert.equal((await bob.req('POST', `/api/companies/${co2}/marketplace/messages/${ready.id}/sent`, {})).status, 404);
  const log = server.db.prepare("SELECT action FROM audit_events WHERE company_id = ? AND action LIKE 'listing.%'").all(co).map((r) => r.action);
  for (const a of ['listing.publish_request', 'listing.auto_answers', 'listing.message_in', 'listing.reply_approve', 'listing.reply_decline', 'listing.reply_sent', 'listing.pickup_done']) assert.ok(log.includes(a), a);

  // When Claude fails, word rules answer and everything waits for the seller.
  claudeFails = true;
  t = (await alice.req('POST', `${m}/messages`, { listing_id: L.id, buyer: 'Lee', text: 'Is this still available?' })).data;
  assert.equal(t.messages.at(-1).status, 'needs_seller');
  claudeFails = false;
});

test('Word rules (no Claude) sort the common buyer questions', () => {
  const l = { status: 'listed' };
  assert.equal(ruleReply(l, 'Would you take $30?').kind, 'offer');
  assert.equal(ruleReply(l, 'Would you take $30?').offer, '$30');
  assert.equal(ruleReply(l, 'What is your address?').kind, 'address');
  assert.equal(ruleReply(l, 'Can I have your phone number').kind, 'phone');
  assert.equal(ruleReply(l, 'Can I pick it up tomorrow at 5pm?').kind, 'pickup');
  assert.equal(ruleReply(l, 'Is this still available?').kind, 'basic');
  assert.match(ruleReply({ status: 'sold' }, 'Is this still available?').reply, /sold/);
});

test('Facebook item fields: tags from Claude, availability, meetup, hide from friends, SKU, pending', async () => {
  const m = `/api/companies/${co}/marketplace`;
  const L = (await alice.req('POST', `${m}/listings`, { price: '60', photos: [JPEG] })).data;
  assert.deepEqual([L.availability, L.quantity, L.meetup, L.hide_friends, L.sku, L.pending], ['single', '1', [], false, '', false]);
  assert.equal((await alice.req('PUT', `${m}/listings/${L.id}`, { quantity: '0', version: L.version })).status, 400);
  const tags = Array.from({ length: 25 }, (_, i) => `#Tag${i}`).join(', ');
  const u = (await alice.req('PUT', `${m}/listings/${L.id}`, { tags, availability: 'in_stock', quantity: '3', meetup: ['public', 'dropoff', 'teleport'], hide_friends: true, sku: 'DW-20V', version: L.version })).data;
  assert.equal(u.tags.length, 20);
  assert.equal(u.tags[0], 'tag0');
  assert.deepEqual([u.availability, u.quantity, u.meetup, u.hide_friends, u.sku], ['in_stock', '3', ['public', 'dropoff'], true, 'DW-20V']);
  assert.equal((await alice.req('POST', `${m}/listings/${L.id}/pending`, {})).status, 409); // not listed yet
  const ap = (await alice.req('POST', `${m}/listings/${L.id}/approve`, { version: u.version })).data;
  assert.equal(ap.approved, true);
  // Pending is a sale state: the approval stays.
  const pd = (await alice.req('POST', `${m}/listings/${L.id}/pending`, {})).data;
  assert.equal(pd.pending, true);
  assert.equal(pd.approved, true);
  assert.equal((await alice.req('POST', `${m}/listings/${L.id}/pending`, { pending: false })).data.pending, false);
  // Changing a Facebook field after approval cancels the approval.
  const cur = (await alice.req('GET', `${m}/listings/${L.id}`)).data;
  const ch = (await alice.req('PUT', `${m}/listings/${L.id}`, { hide_friends: false, version: cur.version })).data;
  assert.equal(ch.status, 'draft');
});
