// End-to-end tests over real HTTP with fictional data and two companies. No external services.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { computeTotals } from '../lib/money.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-'));
const dbFile = join(dir, 'test.db');
let server, base;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, type };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}

const tokenOf = (link) => new URL(link).searchParams.get('token');
const DRAFT = (over = {}) => ({
  kind: 'invoice',
  client: { name: 'Harbour Home (fictional)', address: '25 Sample Lane, Toronto, ON', contact: 'pat@example.com' },
  issued_on: '2026-12-10', until_on: '2026-12-24', tax_confirmed: true,
  terms: 'Payment due within 14 days.', payment_instructions: 'Fictional example only. Do not send payment.',
  items: [{ description: 'Custom window treatment and installation', quantity: '1', unit_price: '520.00', discount: '20.00', tax_status: 'taxable', taxes: { HST: '13' } }],
  ...over,
});

let alice, bob, eve, coA, coB;

before(async () => {
  server = createServer({ dbFile });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const db = server.db;
  // Two independent customers, each activated by their own one-time link.
  alice = new Browser(); bob = new Browser(); eve = new Browser();
  const a = createInvitation(db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  const b = createInvitation(db, { kind: 'activation', email: 'bob@harbour.example', workspaceName: 'Harbour' });
  assert.equal((await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' })).status, 200);
  assert.equal((await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Harbour Supply (fictional)', password: 'another long password 2' })).status, 200);
  coA = (await alice.me()).companies[0].id;
  coB = (await bob.me()).companies[0].id;
  for (const [br, co] of [[alice, coA], [bob, coB]]) {
    const r = await br.req('PUT', `/api/companies/${co}`, { legal_name: (await br.req('GET', `/api/companies/${co}`)).data.legal_name, address: '100 Sample Avenue, Toronto, ON', contact: 'office@example.com', gst_hst: '000000000RT0000', place_of_supply: 'Ontario (fictional example)', payment_instructions: 'Fictional example only. Do not send payment.', logo_position: 'left' });
    assert.equal(r.status, 200);
  }
});

after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

test('activation link works once and passwords are enforced', async () => {
  const inv = createInvitation(server.db, { kind: 'activation', email: 'carol@example.com' });
  const c = new Browser();
  assert.equal((await c.req('POST', '/api/activate', { token: inv.token, name: 'Carol', company_name: 'Carol Co', password: 'short' })).status, 400);
  assert.equal((await c.req('POST', '/api/activate', { token: inv.token, name: 'Carol', company_name: 'Carol Co', password: 'long enough password' })).status, 200);
  assert.equal((await new Browser().req('POST', '/api/activate', { token: inv.token, name: 'X', company_name: 'X', password: 'long enough password' })).status, 404);
});

test('totals are cent-exact and match the fixture used by billing.py', () => {
  const sample = JSON.parse(readFileSync(new URL('../vendor/billing/sample-invoice.json', import.meta.url)));
  const t = computeTotals(sample.items, { kind: 'invoice', paid: sample.payments_received });
  assert.deepEqual([t.subtotal_cents, t.tax_cents, t.total_cents, t.balance_cents], [50000, 6500, 56500, 46500]);
  // Half-up rounding per line, decimal quantities, several tax marks.
  const t2 = computeTotals([
    { description: 'a', quantity: '2.555', unit_price: '3.33', tax_status: 'taxable', taxes: { GST: '5', PST: '7' } },
    { description: 'b', quantity: '1', unit_price: '0.05', tax_status: 'taxable', taxes: { GST: '5' } },
    { description: 'c', quantity: '1', unit_price: '10.00', tax_status: 'exempt' },
  ]);
  assert.equal(t2.subtotal_cents, 851 + 5 + 1000); // 2.555 × 3.33 = 8.50815 → 8.51
  assert.deepEqual(t2.taxes, [{ mark: 'GST 5%', amount_cents: 43 + 0 }, { mark: 'PST 7%', amount_cents: 60 }]);
  assert.throws(() => computeTotals([{ description: 'x', quantity: '1', unit_price: '1.005', tax_status: 'exempt' }]));
  assert.throws(() => computeTotals([{ description: 'x', quantity: '1', unit_price: '1', tax_status: 'taxable' }]), /taxable/);
});

test('JS totals equal billing.py totals on the same input', () => {
  const py = execFileSync('python3', ['-c', `
import sys, json; from decimal import Decimal
sys.path.insert(0, sys.argv[1]); sys.modules.setdefault('fitz', type(sys)('fitz'))
import billing
d = json.loads(open(sys.argv[2]).read(), parse_float=Decimal)
v = billing.validate(d)
print(json.dumps([int(v['subtotal']*100), int(v['total']*100), int(v['balance']*100)]))
`, new URL('../vendor/billing', import.meta.url).pathname,
  new URL('../vendor/billing/sample-invoice.json', import.meta.url).pathname]).toString();
  assert.deepEqual(JSON.parse(py), [50000, 56500, 46500]);
});

test('draft → issue gives unique company-scoped numbers and a real PDF', async () => {
  const d1 = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT(), { 'Idempotency-Key': 'alice-key-0001' });
  assert.equal(d1.status, 201);
  const doc = (await alice.req('GET', `/api/companies/${coA}/documents/${d1.data.id}`)).data;
  assert.equal(doc.total_cents, 56500);
  assert.equal(doc.number, null);
  const iss = await alice.req('POST', `/api/companies/${coA}/documents/${doc.id}/issue`, { version: doc.version });
  assert.equal(iss.status, 200, JSON.stringify(iss.data));
  assert.equal(iss.data.number, 'INV-2026-0001');
  const pdf = await alice.req('GET', `/api/companies/${coA}/documents/${doc.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.type, 'application/pdf');
  assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.data.toString('latin1'), /INV-2026-0001/);

  // Second invoice in A continues; first invoice in B starts at 0001 independently.
  const d2 = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT());
  const v2 = (await alice.req('GET', `/api/companies/${coA}/documents/${d2.data.id}`)).data.version;
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${d2.data.id}/issue`, { version: v2 })).data.number, 'INV-2026-0002');
  const b1 = await bob.req('POST', `/api/companies/${coB}/documents`, DRAFT());
  const vb = (await bob.req('GET', `/api/companies/${coB}/documents/${b1.data.id}`)).data.version;
  assert.equal((await bob.req('POST', `/api/companies/${coB}/documents/${b1.data.id}/issue`, { version: vb })).data.number, 'INV-2026-0001');
});

test('issued documents are locked; correction is by void, which keeps the PDF', async () => {
  const [doc] = (await alice.req('GET', `/api/companies/${coA}/documents?status=issued`)).data;
  assert.equal((await alice.req('PUT', `/api/companies/${coA}/documents/${doc.id}`, { ...DRAFT(), version: doc.version })).status, 409);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${doc.id}/status`, { status: 'void' })).status, 400); // reason required
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${doc.id}/status`, { status: 'void', reason: 'Wrong address (test)' })).status, 200);
  assert.equal((await alice.req('GET', `/api/companies/${coA}/documents/${doc.id}/pdf`)).status, 200);
});

test('duplicate submission with the same idempotency key creates one record', async () => {
  const before = (await alice.req('GET', `/api/companies/${coA}/documents`)).data.length;
  const r1 = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT({ kind: 'quote', payment_instructions: '' }), { 'Idempotency-Key': 'dup-test-key-01' });
  const r2 = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT({ kind: 'quote', payment_instructions: '' }), { 'Idempotency-Key': 'dup-test-key-01' });
  assert.equal(r1.data.id, r2.data.id);
  assert.equal(r2.data.duplicate, true);
  assert.equal((await alice.req('GET', `/api/companies/${coA}/documents`)).data.length, before + 1);
});

test('quote → invoice conversion, payments recorded separately, paid status', async () => {
  const q = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT({ kind: 'quote' }));
  let qd = (await alice.req('GET', `/api/companies/${coA}/documents/${q.data.id}`)).data;
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${qd.id}/issue`, { version: qd.version })).data.number, 'QT-2026-0001');
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${qd.id}/status`, { status: 'accepted' })).status, 200);
  qd = (await alice.req('GET', `/api/companies/${coA}/documents/${qd.id}`)).data;
  assert.equal(qd.status, 'accepted');
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${qd.id}/payments`, { amount: '10', received_on: '2026-12-11' })).status, 409);
  const inv = await alice.req('POST', `/api/companies/${coA}/documents/${qd.id}/convert`, { until_on: '2027-01-15' });
  assert.equal(inv.status, 201);
  let id = (await alice.req('GET', `/api/companies/${coA}/documents/${inv.data.id}`)).data;
  assert.equal(id.body.quote_reference, 'QT-2026-0001 revision 1');
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${id.id}/issue`, { version: id.version })).data.number, 'INV-2026-0003');
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${id.id}/payments`, { amount: '600.00', received_on: '2026-12-12' })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${id.id}/payments`, { amount: '100.00', received_on: '2026-12-12', method: 'e-Transfer' })).status, 200);
  id = (await alice.req('GET', `/api/companies/${coA}/documents/${id.id}`)).data;
  assert.equal(id.balance_cents, 46500);
  await alice.req('POST', `/api/companies/${coA}/documents/${id.id}/payments`, { amount: '465.00', received_on: '2026-12-13' });
  assert.equal((await alice.req('GET', `/api/companies/${coA}/documents/${id.id}`)).data.status, 'paid');
});

test('company isolation: no access to another company\'s records, PDFs or search', async () => {
  const [bdoc] = (await bob.req('GET', `/api/companies/${coB}/documents`)).data;
  for (const p of [`/api/companies/${coB}/documents`, `/api/companies/${coB}/documents/${bdoc.id}`, `/api/companies/${coB}/documents/${bdoc.id}/pdf`, `/api/companies/${coB}`, `/api/companies/${coB}/export`]) {
    assert.equal((await alice.req('GET', p)).status, 404, p);
  }
  // Bob's document id under Alice's company id is also not found.
  assert.equal((await alice.req('GET', `/api/companies/${coA}/documents/${bdoc.id}/pdf`)).status, 404);
  const hits = (await alice.req('GET', `/api/companies/${coA}/documents?q=Harbour`)).data;
  assert.ok(hits.every((d) => !(d.id === bdoc.id)));
  assert.equal((await new Browser().req('GET', `/api/companies/${coA}/documents`)).status, 401);
});

test('persistence across sessions and devices: sign out, sign in elsewhere, same records', async () => {
  const count = (await alice.req('GET', `/api/companies/${coA}/documents`)).data.length;
  await alice.req('POST', '/api/logout', {});
  assert.equal((await alice.req('GET', '/api/me')).status, 401);
  const phone = new Browser();
  assert.equal((await phone.req('POST', '/api/login', { email: 'alice@northline.example', password: 'correct horse battery 1' })).status, 200);
  await phone.me();
  assert.equal((await phone.req('GET', `/api/companies/${coA}/documents`)).data.length, count);
  alice = phone;
});

test('CSRF and role checks', async () => {
  const noToken = new Browser();
  noToken.cookie = alice.cookie;
  assert.equal((await noToken.req('POST', `/api/companies/${coA}/documents`, DRAFT())).status, 403);
  // Invite a viewer; viewers can read but not write.
  const inv = await alice.req('POST', `/api/companies/${coA}/invitations`, { email: 'viewer@northline.example', role: 'viewer' });
  assert.equal(inv.status, 201);
  const v = new Browser();
  assert.equal((await v.req('POST', '/api/activate', { token: tokenOf(inv.data.link), name: 'Vera', password: 'viewer password long' })).status, 200);
  await v.me();
  assert.equal((await v.req('GET', `/api/companies/${coA}/documents`)).status, 200);
  assert.equal((await v.req('POST', `/api/companies/${coA}/documents`, DRAFT())).status, 403);
  assert.equal((await v.req('GET', `/api/companies/${coB}/documents`)).status, 404);
  // Revoked invitation cannot be used.
  const inv2 = await alice.req('POST', `/api/companies/${coA}/invitations`, { email: 'late@northline.example', role: 'staff' });
  assert.equal((await alice.req('POST', `/api/companies/${coA}/invitations/${inv2.data.id}/revoke`, {})).status, 200);
  assert.equal((await new Browser().req('POST', '/api/activate', { token: tokenOf(inv2.data.link), name: 'L', password: 'late password long' })).status, 404);
});

test('suspended licence blocks work but keeps data and owner export', async () => {
  server.db.prepare("UPDATE workspaces SET licence_status = 'suspended' WHERE owner_user_id = (SELECT id FROM users WHERE email = 'bob@harbour.example')").run();
  assert.equal((await bob.req('GET', `/api/companies/${coB}/documents`)).status, 402);
  const ex = await bob.req('GET', `/api/companies/${coB}/export`);
  assert.equal(ex.status, 200);
  assert.ok(ex.data.documents.length >= 1);
  server.db.prepare("UPDATE workspaces SET licence_status = 'active'").run();
  assert.equal((await bob.req('GET', `/api/companies/${coB}/documents`)).status, 200);
});

test('a validation failure at issue does not consume a number', async () => {
  const bad = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT({ items: [{ description: 'PST line', quantity: '1', unit_price: '10', tax_status: 'taxable', taxes: { PST: '8' } }] }));
  const v = (await alice.req('GET', `/api/companies/${coA}/documents/${bad.data.id}`)).data.version;
  const r = await alice.req('POST', `/api/companies/${coA}/documents/${bad.data.id}/issue`, { version: v });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /PST registration/);
  const ok = await alice.req('POST', `/api/companies/${coA}/documents`, DRAFT());
  const v2 = (await alice.req('GET', `/api/companies/${coA}/documents/${ok.data.id}`)).data.version;
  assert.equal((await alice.req('POST', `/api/companies/${coA}/documents/${ok.data.id}/issue`, { version: v2 })).data.number, 'INV-2026-0004');
});
