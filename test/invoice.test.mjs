// The simple quote/invoice form and customer links. All data is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { startServer, owner, join as joinCo } from './helpers.mjs';
import { PROVINCES } from '../lib/billing.mjs';

let ctx, boss, co, staff;
before(async () => {
  ctx = await startServer();
  [boss, co] = await owner(ctx, 'boss@inv.example', 'Maple Studio (fictional)');
  staff = await joinCo(ctx, boss, co, 'sam@inv.example', 'staff', 'Sam');
});
after(() => ctx.stop());
const P = (p) => `/api/companies/${co}${p}`;
const simple = (over = {}) => ({ kind: 'invoice', client: { name: 'Pat Example (fictional)', contact: 'pat@example.com', address: '' }, issued_on: '2026-12-15', until_on: '2026-12-29',
  items: [{ description: 'Social media package', quantity: '1', unit_price: '$400' }], tax_mode: 'none', notes: '', ...over });

test('a draft needs only the customer name, a date and the items; $ and commas are fine', async () => {
  const r = await boss.req('POST', P('/documents'), simple({ items: [{ description: 'Website', quantity: '1', unit_price: '1,200.50' }] }));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const d = (await boss.req('GET', P(`/documents/${r.data.id}`))).data;
  assert.equal(d.total_cents, 120050);
  assert.equal(d.body.items[0].tax_status, 'not_collected');
  assert.equal(d.body.terms, 'Payment due by 2026-12-29.');
  assert.equal((await boss.req('POST', P('/documents'), simple({ client: { name: '' } }))).status, 400);
  assert.equal((await boss.req('POST', P('/documents'), simple({ items: [{ description: '', quantity: '1', unit_price: '5' }] }))).status, 400);
});

test('GST/HST comes from the province; charging it needs the GST/HST number before issuing', async () => {
  await boss.req('PUT', P(''), { province: 'NS', address: '1 Sample Rd, Halifax NS' });
  assert.equal((await boss.req('PUT', P(''), { province: 'XX' })).status, 400);
  const id = (await boss.req('POST', P('/documents'), simple({ tax_mode: 'gst_hst' }))).data.id;
  let d = (await boss.req('GET', P(`/documents/${id}`))).data;
  assert.deepEqual(d.body.items[0].taxes, { HST: '14' });
  assert.equal(d.total_cents, 45600);
  const r = await boss.req('POST', P(`/documents/${id}/issue`), { version: d.version });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /GST\/HST number/);
});

test('customer link: issue, share, the customer opens it and accepts the quote', async () => {
  await boss.req('PUT', P(''), { gst_hst: '000000000RT0000', province: 'ON' });
  const id = (await boss.req('POST', P('/documents'), simple({ kind: 'quote', tax_mode: 'gst_hst' }))).data.id;
  let d = (await boss.req('GET', P(`/documents/${id}`))).data;
  assert.equal((await boss.req('POST', P(`/documents/${id}/share`), {})).status, 409, 'drafts are not shared');
  const iss = await boss.req('POST', P(`/documents/${id}/issue`), { version: d.version });
  assert.equal(iss.status, 200, JSON.stringify(iss.data));
  assert.equal((await staff.req('POST', P(`/documents/${id}/share`), {})).status, 403);
  const link = (await boss.req('POST', P(`/documents/${id}/share`), {})).data.link;
  const path = new URL(link).pathname;
  assert.match(path, /^\/d\/[A-Za-z0-9_-]{20,}$/);
  const page = await fetch(ctx.base + path);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Quote QT-2026-0001/);
  assert.match(html, /Accept and sign/);
  assert.match(html, /HST 13%/);
  assert.equal((await fetch(ctx.base + path + '/pdf')).headers.get('content-type'), 'application/pdf');
  let info = (await boss.req('GET', P(`/documents/${id}/share`))).data;
  assert.ok(info.viewed_at, 'opening is recorded');
  const noName = await fetch(ctx.base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'answer=accepted&name=' });
  assert.equal(noName.status, 400);
  const ok = await fetch(ctx.base + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'answer=accepted&name=Pat+Example&note=Looks+good' });
  assert.equal(ok.status, 303);
  d = (await boss.req('GET', P(`/documents/${id}`))).data;
  assert.equal(d.status, 'accepted');
  info = (await boss.req('GET', P(`/documents/${id}/share`))).data;
  assert.equal(info.answer.answer, 'accepted');
  assert.equal(info.answer.name, 'Pat Example');
  const acts = (await boss.req('GET', P('/activity'))).data.map((a) => a.action);
  assert.ok(acts.includes('quote.customer_viewed') && acts.includes('quote.customer_accepted'));
  // A new link replaces the old one.
  const link2 = (await boss.req('POST', P(`/documents/${id}/share`), { renew: true })).data.link;
  assert.notEqual(link2, link);
  assert.equal((await fetch(ctx.base + path)).status, 404);
});

test('invoices are confirmed, not accepted; a voided document stops its link', async () => {
  const id = (await boss.req('POST', P('/documents'), simple())).data.id;
  const d = (await boss.req('GET', P(`/documents/${id}`))).data;
  assert.equal((await boss.req('POST', P(`/documents/${id}/issue`), { version: d.version })).status, 200);
  const path = new URL((await boss.req('POST', P(`/documents/${id}/share`), {})).data.link).pathname;
  const bad = await fetch(ctx.base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'answer=accepted&name=Pat' });
  assert.equal(bad.status, 400);
  const ok = await fetch(ctx.base + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'answer=confirmed&name=Pat' });
  assert.equal(ok.status, 303);
  assert.equal((await boss.req('GET', P(`/documents/${id}/share`))).data.answer.answer, 'confirmed');
  const rej = await fetch(ctx.base + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'answer=rejected&name=Pat&note=Wrong+amount' });
  assert.equal(rej.status, 303);
  assert.equal((await boss.req('GET', P(`/documents/${id}/share`))).data.answer.answer, 'rejected');
  assert.equal((await boss.req('POST', P(`/documents/${id}/status`), { status: 'void', reason: 'Test (fictional)' })).status, 200);
  assert.equal((await fetch(ctx.base + path)).status, 404);
  assert.equal((await fetch(ctx.base + '/d/' + 'x'.repeat(30))).status, 404);
});

test('the browser form and the server use the same provinces and rates, and the same totals', () => {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../shared/invoice.js', import.meta.url), 'utf8'), { window, document: {}, navigator: {}, console });
  const I = window.SocialDeskInvoice;
  assert.deepEqual(JSON.parse(JSON.stringify(I.PROVINCES)), PROVINCES);
  const t = JSON.parse(JSON.stringify(I.totals([{ description: 'x', quantity: '1', unit_price: '$400' }, { description: 'y', quantity: '2.5', unit_price: '19.99' }], 'gst_hst', 'ON')));
  assert.deepEqual([t.subtotal, t.tax, t.total, t.label], [44998, 5850, 50848, 'HST 13%']);
  assert.equal(JSON.parse(JSON.stringify(I.issueProblems({ taxMode: 'gst_hst', totalCents: 100, client: { name: 'x' }, company: { legal_name: 'A', address: 'B' } }))).length, 1);
});
