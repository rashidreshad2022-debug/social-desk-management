// Email Desk end to end over real HTTP, against local stand-ins for Google and Anthropic. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { parseFinder } from '../lib/emailquery.mjs';
import { buckets } from '../lib/overview.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-email-'));
let server, base, fake, fakeBase;
const seen = { queries: [], sent: [], drafts: [], ai: [], revoked: 0, trashed: [] };

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const now = Date.now();
const MESSAGES = {
  m1: { id: 'm1', threadId: 't1', labelIds: ['INBOX', 'IMPORTANT'], internalDate: String(now - 3600_000), snippet: 'Could you sign the contract today?',
    payload: { headers: [{ name: 'From', value: 'Sara Ahmadi <sara@client.example>' }, { name: 'Subject', value: 'Contract needs your signature today' }, { name: 'Message-ID', value: '<m1@client.example>' }],
      mimeType: 'text/plain', body: { data: b64('Hello, could you sign the attached contract today? Thanks, Sara') } } },
  m2: { id: 'm2', threadId: 't2', labelIds: ['INBOX'], internalDate: String(now - 7200_000), snippet: 'Some ideas',
    payload: { headers: [{ name: 'From', value: 'Pat Lee <pat@friend.example>' }, { name: 'Subject', value: 'Ideas for the spring catalogue' }],
      mimeType: 'text/plain', body: { data: b64('No rush at all, here are some thoughts for the spring catalogue when you have time.') } } },
  m3: { id: 'm3', threadId: 't3', labelIds: ['INBOX', 'CATEGORY_PROMOTIONS'], internalDate: String(now - 9000_000), snippet: 'New templates',
    payload: { headers: [{ name: 'From', value: 'Design Tool <marketing@designtool.example>' }, { name: 'Subject', value: 'New templates for your brand' }, { name: 'List-Unsubscribe', value: '<https://designtool.example/u>' }],
      mimeType: 'text/plain', body: { data: b64('We added forty new templates for small businesses this month. Try them today.') } } },
};

function startFake() {
  return http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://x');
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.pathname === '/token') {
      const p = new URLSearchParams(raw);
      if (p.get('grant_type') === 'authorization_code') return p.get('code') === 'good' ? json(200, { access_token: 'at-1', refresh_token: 'rt-secret-1', expires_in: 3600 }) : json(400, { error: 'invalid_grant' });
      return json(200, { access_token: 'at-2', expires_in: 3600 });
    }
    if (url.pathname === '/revoke') { seen.revoked++; return json(200, {}); }
    if (url.pathname === '/v1/messages') {
      const body = JSON.parse(raw);
      seen.ai.push({ headers: req.headers, body });
      return json(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ to: '', subject: 'Re: Contract needs your signature today', body: 'Hi Sara,\n\nThank you. I will sign it today.\n\nBest regards' }) }] });
    }
    if (!url.pathname.startsWith('/gmail/')) return json(404, {});
    if (!/^Bearer at-/.test(req.headers.authorization ?? '')) return json(401, {});
    const p = url.pathname.slice('/gmail'.length);
    if (p === '/profile') return json(200, { emailAddress: 'Office@Northline.example' });
    if (p === '/messages' && req.method === 'GET') {
      const q = url.searchParams.get('q');
      seen.queries.push(q);
      return json(200, { messages: (q.startsWith('in:inbox') ? ['m1', 'm2', 'm3'] : q.includes('designtool') ? ['m3'] : ['m1']).map((id) => ({ id })) });
    }
    if (p === '/messages/send' && req.method === 'POST') { seen.sent.push(JSON.parse(raw)); return json(200, { id: 'sent-1' }); }
    const m = p.match(/^\/messages\/(\w+)$/);
    if (m && MESSAGES[m[1]]) return json(200, MESSAGES[m[1]]);
    const tr = p.match(/^\/messages\/(\w+)\/trash$/);
    if (tr && req.method === 'POST') { seen.trashed.push(tr[1]); return json(200, { id: tr[1], labelIds: ['TRASH'] }); }
    if (p === '/drafts') { seen.drafts.push(JSON.parse(raw)); return json(200, { id: 'd-1' }); }
    return json(404, {});
  });
}

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, headers = {}) {
    const res = await fetch(base + path, { method, redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, location: res.headers.get('location') };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}

let alice, bob, sam, coA, coB, state;

before(async () => {
  fake = startFake();
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeBase = `http://127.0.0.1:${fake.address().port}`;
  server = createServer({ dbFile: join(dir, 'e.db'), env: {
    SD_SECRET_KEY: 'test-only-secret-key-0123456789', SD_GOOGLE_CLIENT_ID: 'client-123', SD_GOOGLE_CLIENT_SECRET: 'shh',
    SD_GOOGLE_AUTH_URL: `${fakeBase}/auth`, SD_GOOGLE_TOKEN_URL: `${fakeBase}/token`, SD_GOOGLE_REVOKE_URL: `${fakeBase}/revoke`, SD_GMAIL_API_BASE: `${fakeBase}/gmail`,
    ANTHROPIC_API_KEY: 'test-key', SD_ANTHROPIC_URL: `${fakeBase}/v1/messages`,
  } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); bob = new Browser(); sam = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@harbour.example', workspaceName: 'Harbour' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Harbour Supply (fictional)', password: 'another long password 2' });
  coA = (await alice.me()).companies[0].id;
  coB = (await bob.me()).companies[0].id;
  const s = createInvitation(server.db, { kind: 'member', email: 'sam@northline.example', companyId: coA, role: 'staff' });
  await sam.req('POST', '/api/activate', { token: s.token, name: 'Sam', password: 'staff member password 3' });
  await sam.me();
});

after(() => { server.close(); fake.close(); rmSync(dir, { recursive: true, force: true }); });

test('Email Desk is live and reports its setup honestly', async () => {
  assert.equal((await alice.me()).modules.find((m) => m.key === 'email').state, 'live');
  const st = (await alice.req('GET', `/api/companies/${coA}/email`)).data;
  assert.equal(st.gmail_ready, true);
  assert.equal(st.ai_ready, true);
  assert.deepEqual(st.mailboxes, []);
});

test('only owners and admins connect a mailbox, through Google with a single-use state', async () => {
  assert.equal((await sam.req('POST', `/api/companies/${coA}/email/connect`, { label: 'Office' })).status, 403);
  const r = await alice.req('POST', `/api/companies/${coA}/email/connect`, { label: 'Office 1', login_hint: 'office@northline.example' });
  assert.equal(r.status, 200);
  const u = new URL(r.data.url);
  assert.equal(u.searchParams.get('client_id'), 'client-123');
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('redirect_uri'), `${base}/oauth/google/callback`);
  state = u.searchParams.get('state');

  const cb = await new Browser().req('GET', `/oauth/google/callback?state=${state}&code=good`);
  assert.equal(cb.status, 303);
  assert.match(decodeURIComponent(cb.location), new RegExp(`/#/c/${coA}/email\\?notice=Connected office@northline.example`));
  const again = await new Browser().req('GET', `/oauth/google/callback?state=${state}&code=good`);
  assert.match(decodeURIComponent(again.location), /expired/);
  const forged = await new Browser().req('GET', '/oauth/google/callback?state=made-up&code=good');
  assert.match(decodeURIComponent(forged.location), /expired/);

  const boxes = server.db.prepare('SELECT * FROM mailboxes').all();
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].address, 'office@northline.example');
  assert.equal(boxes[0].label, 'Office 1');
  // Tokens are encrypted at rest.
  assert.match(boxes[0].token_enc, /^v1\./);
  assert.ok(!boxes[0].token_enc.includes('rt-secret-1'));
});

test('sorting puts new mail into three groups and prepares replies, sending nothing', async () => {
  const r = await sam.req('POST', `/api/companies/${coA}/email/sync`, { mailbox_id: 'all' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.results[0].added, 3);
  assert.match(seen.queries[0], /^in:inbox newer_than:2d$/);
  assert.equal(seen.sent.length, 0);
  const st = (await alice.req('GET', `/api/companies/${coA}/email`)).data;
  assert.deepEqual(st.counts, { urgent: 1, later: 1, info: 1 });
  const [urgent] = (await alice.req('GET', `/api/companies/${coA}/email/items?category=urgent`)).data;
  assert.equal(urgent.from_addr, 'sara@client.example');
  assert.equal(urgent.draft_source, 'ai');
  assert.match(urgent.draft_body, /sign it today/);
  assert.match(urgent.open_url, /^https:\/\/mail\.google\.com\/mail\/\?authuser=office%40northline\.example#all\/t1$/);
  const [info] = (await alice.req('GET', `/api/companies/${coA}/email/items?category=info`)).data;
  assert.equal(info.kind, 'Marketing');
  assert.equal(info.draft_body, null);
  assert.ok(info.summary.length > 10);
  // The AI call fences email text as material and asks for structured output.
  const call = seen.ai[0];
  assert.equal(call.headers['x-api-key'], 'test-key');
  assert.equal(call.body.model, 'claude-opus-5-5');
  assert.match(call.body.messages[0].content, /<email>[\s\S]*sign the attached contract[\s\S]*<\/email>/);
  assert.equal(call.body.output_config.format.type, 'json_schema');
  // A second run does not duplicate.
  await alice.req('POST', `/api/companies/${coA}/email/sync`, {});
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM email_items').get().n, 3);
  assert.match(seen.queries.at(-1), /^in:inbox after:\d+$/);
});

test('Smart Finder turns words into a Gmail search with links that open Gmail', async () => {
  const p = parseFinder('the invoice from Atlas Travel in March 2026', { tz: 'America/Toronto', now: new Date('2026-12-16T12:00:00Z') });
  assert.match(p.query, /from:\(atlas travel\)/);
  assert.match(p.query, /after:\d+ before:\d+/);
  assert.match(p.query, /invoice/);
  const r = await alice.req('POST', `/api/companies/${coA}/email/find`, { text: 'contract from sara last week' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(seen.queries.at(-1), /from:\(sara\)/);
  assert.equal(r.data.results.length, 1);
  assert.match(r.data.results[0].open_url, /mail\.google\.com/);
  assert.ok(r.data.understood.length >= 2);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/email/find`, { text: '' })).status, 400);
});

test('editing, drafts and sending: role, CSRF and recipient checks, reply stays in thread', async () => {
  const [urgent] = (await alice.req('GET', `/api/companies/${coA}/email/items?category=urgent`)).data;
  const mb = urgent.mailbox_id;
  assert.equal((await sam.req('PUT', `/api/companies/${coA}/email/items/${urgent.id}`, { draft_subject: 'Re: Contract', draft_body: 'Signed and attached.' })).status, 200);
  assert.equal((await alice.req('GET', `/api/companies/${coA}/email/items/${urgent.id}`)).data.draft_source, 'edited');
  const msg = { mailbox_id: mb, item_id: urgent.id, to: 'sara@client.example', subject: 'Re: Contract', body: 'Signed and attached.' };
  // Staff can save to Gmail drafts but cannot send.
  assert.equal((await sam.req('POST', `/api/companies/${coA}/email/save-draft`, msg)).status, 200);
  assert.equal(seen.drafts[0].message.threadId, 't1');
  assert.equal((await sam.req('POST', `/api/companies/${coA}/email/send`, msg)).status, 403);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/email/send`, msg, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/email/send`, { ...msg, to: 'not an address' })).status, 400);
  assert.equal(seen.sent.length, 0);
  const ok = await alice.req('POST', `/api/companies/${coA}/email/send`, msg);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(seen.sent.length, 1);
  assert.equal(seen.sent[0].threadId, 't1');
  const mime = Buffer.from(seen.sent[0].raw, 'base64url').toString('utf8');
  assert.match(mime, /^From: office@northline\.example\r\nTo: sara@client\.example\r\nSubject: Re: Contract/);
  assert.match(mime, /In-Reply-To: <m1@client\.example>/);
  assert.equal((await alice.req('GET', `/api/companies/${coA}/email/items?category=urgent`)).data.length, 0);
  assert.ok(server.db.prepare("SELECT 1 FROM audit_events WHERE action = 'email.send' AND company_id = ?").get(coA));
  // Header injection is neutralised.
  await alice.req('POST', `/api/companies/${coA}/email/send`, { mailbox_id: mb, to: 'sara@client.example', subject: 'Hi\r\nBcc: evil@example.com', body: 'x' });
  assert.ok(!/\r\nBcc:/.test(Buffer.from(seen.sent.at(-1).raw, 'base64url').toString('utf8')));
});

test('Write with AI returns an editable draft and nothing is sent', async () => {
  const before = seen.sent.length;
  const r = await sam.req('POST', `/api/companies/${coA}/email/compose`, { instruction: 'Write to sara@client.example and thank her for signing' });
  assert.equal(r.status, 200);
  assert.equal(r.data.source, 'ai');
  assert.ok(r.data.subject && r.data.body);
  assert.match(seen.ai.at(-1).body.messages[0].content, /<instruction>/);
  assert.equal(seen.sent.length, before);
});

test('companies cannot see each other’s mailboxes or email', async () => {
  const [item] = (await alice.req('GET', `/api/companies/${coA}/email/items?category=later`)).data;
  assert.equal((await bob.req('GET', `/api/companies/${coA}/email`)).status, 404);
  assert.equal((await bob.req('GET', `/api/companies/${coB}/email/items/${item.id}`)).status, 404);
  assert.equal((await bob.req('POST', `/api/companies/${coB}/email/send`, { mailbox_id: item.mailbox_id, to: 'a@b.example', subject: 's', body: 'b' })).status, 404);
  assert.deepEqual((await bob.req('GET', `/api/companies/${coB}/email/items`)).data, []);
});

test('home overview counts real work by week, month, year and all years', async () => {
  const o = (await alice.req('GET', `/api/companies/${coA}/overview?period=month`)).data;
  assert.equal(o.totals.emails_sent, 2);
  assert.equal(o.totals.emails_sorted, 3);
  assert.equal(o.series.length, 12);
  assert.equal(o.series.at(-1).email, 2);
  assert.ok(o.recent.some((a) => a.label === 'Email sent'));
  assert.deepEqual(o.email_waiting, { urgent: 0, later: 1, info: 1 });
  const all = (await alice.req('GET', `/api/companies/${coA}/overview?period=all`)).data;
  assert.equal(all.series[0].label, '2016');
  assert.equal(all.series.at(-1).label, String(all.this_year));
  const old = (await alice.req('GET', `/api/companies/${coA}/overview?period=year&year=2010`)).data;
  assert.equal(old.year, 2016);
  assert.equal(old.series.length, 12);
  assert.equal(buckets('week', 2026, '2026-12-16').at(-1).from, '2026-12-14'); // weeks start on Monday
  assert.equal(buckets('all', 2026, '2029-01-01').at(-1).label, '2029'); // new years appear on their own
  assert.equal((await bob.req('GET', `/api/companies/${coB}/overview?period=week`)).data.totals.emails_sent, 0);
});

test('“delete all emails from …” lists them first and deletes only after confirmation', async () => {
  const f = await alice.req('POST', `/api/companies/${coA}/email/find`, { text: 'delete all emails from marketing at designtool dot example' });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  assert.equal(f.data.intent, 'delete');
  assert.equal(f.data.can_delete, true);
  assert.match(seen.queries.at(-1), /^from:\(marketing@designtool\.example\)$/);
  assert.equal(f.data.results.length, 1);
  assert.equal(seen.trashed.length, 0); // finding never deletes
  const pick = f.data.results.map((m) => ({ id: m.id, mailbox_id: m.mailbox_id }));
  // Staff and other companies cannot delete; bad input is refused.
  assert.equal((await sam.req('POST', `/api/companies/${coA}/email/trash`, { messages: pick })).status, 403);
  assert.equal((await bob.req('POST', `/api/companies/${coB}/email/trash`, { messages: pick })).status, 404);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/email/trash`, { messages: [] })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/email/trash`, { messages: [{ id: '../x', mailbox_id: pick[0].mailbox_id }] })).status, 400);
  assert.equal(seen.trashed.length, 0);
  const d = await alice.req('POST', `/api/companies/${coA}/email/trash`, { messages: pick });
  assert.deepEqual(d.data, { deleted: 1, problems: [] });
  assert.deepEqual(seen.trashed, ['m3']);
  // The sorted copy disappears from Info & marketing too.
  assert.equal((await alice.req('GET', `/api/companies/${coA}/email/items?category=info`)).data.length, 0);
  assert.ok(server.db.prepare("SELECT 1 FROM audit_events WHERE action = 'email.trash'").get());
  // Dari works the same way.
  assert.equal((await alice.req('POST', `/api/companies/${coA}/email/find`, { text: 'ایمیل‌های designtool را حذف کن' })).data.intent, 'delete');
});

test('Write with AI takes the address from spoken words and never invents one', async () => {
  const r = await alice.req('POST', `/api/companies/${coA}/email/compose`, { instruction: 'email sara at client dot example and thank her for signing' });
  assert.equal(r.data.to, 'sara@client.example');
  assert.match(seen.ai.at(-1).body.messages[0].content, /sara@client\.example/);
  const none = await alice.req('POST', `/api/companies/${coA}/email/compose`, { instruction: 'thank Sara for signing' });
  assert.equal(none.data.to, '');
  // Only a name: the address comes from people who wrote before; the mailbox comes from "from my office email".
  const [box] = (await alice.req('GET', `/api/companies/${coA}/email`)).data.mailboxes;
  const named = await alice.req('POST', `/api/companies/${coA}/email/compose`, { instruction: 'Email Sara from my office email about Monday' });
  assert.equal(named.data.to, 'sara@client.example');
  assert.equal(named.data.to_name, 'Sara');
  assert.equal(named.data.from_mailbox_id, box.id);
  const unknown = await alice.req('POST', `/api/companies/${coA}/email/compose`, { instruction: 'Email Zed about Monday' });
  assert.equal(unknown.data.to, '');
  assert.deepEqual(unknown.data.to_matches, []);
});

test('disconnecting revokes access and forgets the sorted list', async () => {
  const [m] = (await alice.req('GET', `/api/companies/${coA}/email`)).data.mailboxes;
  assert.equal((await sam.req('DELETE', `/api/companies/${coA}/email/mailboxes/${m.id}`)).status, 403);
  assert.equal((await alice.req('DELETE', `/api/companies/${coA}/email/mailboxes/${m.id}`)).status, 200);
  assert.equal(seen.revoked, 1);
  assert.equal(server.db.prepare('SELECT COUNT(*) n FROM email_items').get().n, 0);
  assert.equal(server.db.prepare('SELECT token_enc FROM mailboxes WHERE id = ?').get(m.id).token_enc, null);
  assert.deepEqual((await alice.req('GET', `/api/companies/${coA}/email`)).data.mailboxes, []);
});

test('without Google keys the server says so instead of pretending', async () => {
  const s2 = createServer({ dbFile: join(dir, 'bare.db'), env: {} });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const prev = base;
  base = `http://127.0.0.1:${s2.address().port}`;
  try {
    const inv = createInvitation(s2.db, { kind: 'activation', email: 'dee@example.com' });
    const d = new Browser();
    await d.req('POST', '/api/activate', { token: inv.token, name: 'Dee', company_name: 'Dee Co (fictional)', password: 'long enough password 4' });
    const co = (await d.me()).companies[0].id;
    const st = (await d.req('GET', `/api/companies/${co}/email`)).data;
    assert.equal(st.gmail_ready, false);
    assert.equal(st.ai_ready, false);
    assert.equal((await d.req('POST', `/api/companies/${co}/email/connect`, {})).status, 503);
    assert.equal((await d.req('POST', `/api/companies/${co}/email/compose`, { instruction: 'Thank Pat for the order' })).data.source, 'template');
  } finally { base = prev; s2.close(); }
});
