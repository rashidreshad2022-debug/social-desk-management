import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeTotals, centsToString } from './money.mjs';
import { id, now, tx, audit } from './db.mjs';

const WORKER = fileURLToPath(new URL('../pdf_worker.py', import.meta.url));
const PYTHON = process.env.SD_PYTHON || 'python3';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PREFIX = { quote: 'QT', invoice: 'INV' };
// GST/HST by province or territory, as in shared/invoice.js (a test keeps the two the same).
export const PROVINCES = {
  AB: ['Alberta', 'GST', '5'], BC: ['British Columbia', 'GST', '5'], MB: ['Manitoba', 'GST', '5'], NB: ['New Brunswick', 'HST', '15'],
  NL: ['Newfoundland and Labrador', 'HST', '15'], NS: ['Nova Scotia', 'HST', '14'], NT: ['Northwest Territories', 'GST', '5'], NU: ['Nunavut', 'GST', '5'],
  ON: ['Ontario', 'HST', '13'], PE: ['Prince Edward Island', 'HST', '15'], QC: ['Quebec', 'GST', '5'], SK: ['Saskatchewan', 'GST', '5'], YT: ['Yukon', 'GST', '5'],
};
export const taxFor = (province) => { const p = PROVINCES[province] ?? PROVINCES.ON; return { province: p[0], label: p[1], rate: p[2] }; };

const text = (v, max, what, required = true) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if ((required && !s) || s.length > max) throw new Error(`Enter ${what} (max ${max} characters).`);
  return s;
};
const day = (v, what) => {
  if (!DATE.test(String(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new Error(`Enter ${what} as YYYY-MM-DD.`);
  return v;
};

export function runWorker(request) {
  return new Promise((resolve, reject) => {
    const child = execFile(PYTHON, ['-I', WORKER], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, timeout: 30_000,
      env: { PATH: process.env.PATH, SD_BILLING_DIR: process.env.SD_BILLING_DIR ?? '' } },
    (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      let msg = 'PDF service unavailable.';
      try { msg = JSON.parse(stderr.toString()).error; } catch { /* keep generic */ }
      reject(Object.assign(new Error(msg), { status: err.code === 1 ? 400 : 503 }));
    });
    child.stdin.end(JSON.stringify(request));
  });
}

// Normalise an editable draft from the client. Everything is re-validated on every save.
export function normaliseDraft(input, kind, company = {}) {
  const b = input ?? {};
  const client = {
    name: text(b.client?.name, 220, 'customer name'),
    address: text(b.client?.address, 220, 'customer address', false),
    contact: text(b.client?.contact, 220, 'customer contact', false),
  };
  // The simple form: one tax choice for the whole document, from the company's province.
  if (['none', 'gst_hst'].includes(b.tax_mode)) return simpleDraft(b, kind, client, company);
  const items = (Array.isArray(b.items) ? b.items : []).map((it) => ({
    description: String(it?.description ?? ''),
    quantity: String(it?.quantity ?? ''),
    unit_price: String(it?.unit_price ?? ''),
    discount: String(it?.discount || '0'),
    tax_status: it?.tax_status,
    taxes: Object.fromEntries(Object.entries(it?.taxes ?? {}).filter(([, r]) => String(r).trim() !== '').map(([k, r]) => [k, String(r).trim()])),
  }));
  const totals = computeTotals(items, { kind });
  const issued = day(b.issued_on, 'issue date');
  const until = day(b.until_on, kind === 'quote' ? 'valid-until date' : 'due date');
  if (until < issued) throw new Error('The expiry or due date cannot be before the issue date.');
  const signatures = (Array.isArray(b.signatures) ? b.signatures : []).filter((s) => ['supplier', 'customer'].includes(s));
  const manual = String(b.manual_number ?? '').trim();
  if (manual && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(manual)) throw new Error('Manual reference: letters, digits, - and _ only (max 40).');
  return {
    client, issued, until, totals,
    body: {
      items, signatures: [...new Set(signatures)], tax_confirmed: b.tax_confirmed === true,
      terms: text(b.terms, 1200, 'scope and payment terms', false),
      payment_instructions: text(b.payment_instructions, 520, 'payment instructions', false),
      delivery: text(b.delivery, 180, 'delivery or service period', false),
      place_of_supply: text(b.place_of_supply, 100, 'place of supply', false),
      quote_reference: text(b.quote_reference, 80, 'quote reference', false),
      notes: text(b.notes, 1000, 'internal notes', false),
      manual_number: manual || null,
    },
  };
}

const plain = (v) => String(v ?? '').replace(/[$\s,%]/g, '');
function simpleDraft(b, kind, client, company) {
  const t = taxFor(company.province);
  const items = (Array.isArray(b.items) ? b.items : []).map((it) => ({
    description: String(it?.description ?? '').trim(), quantity: plain(it?.quantity), unit_price: plain(it?.unit_price), discount: '0',
    ...(b.tax_mode === 'gst_hst' ? { tax_status: 'taxable', taxes: { [t.label]: t.rate } } : { tax_status: 'not_collected', taxes: {} }),
  }));
  items.forEach((it, i) => { if (!it.description) throw new Error(`Item ${i + 1}: add a description.`); });
  const totals = computeTotals(items, { kind });
  const issued = day(b.issued_on, 'the date');
  const until = day(b.until_on, kind === 'quote' ? 'the valid-until date' : 'the due date');
  if (until < issued) throw new Error('The due date cannot be before the date.');
  const notes = text(b.notes, 1200, 'notes and payment terms', false);
  return {
    client, issued, until, totals,
    body: {
      items, signatures: [], tax_confirmed: true, tax_mode: b.tax_mode,
      terms: notes || (kind === 'quote' ? `This quote is valid until ${until}.` : `Payment due by ${until}.`),
      payment_instructions: '', delivery: '', place_of_supply: t.province, quote_reference: text(b.quote_reference, 80, 'quote reference', false),
      notes: '', manual_number: null,
    },
  };
}

export function createDraft(db, { companyId, userId, kind, input, idemKey, sourceQuoteId = null, company = {} }) {
  if (!['quote', 'invoice'].includes(kind)) throw new Error('Choose quote or invoice.');
  const d = normaliseDraft(input, kind, company);
  return tx(db, () => {
    if (idemKey) {
      const prior = db.prepare('SELECT document_id FROM idempotency WHERE company_id = ? AND key = ?').get(companyId, idemKey);
      if (prior) return { id: prior.document_id, duplicate: true };
    }
    const docId = id();
    const t = now();
    db.prepare(`INSERT INTO documents (id, company_id, kind, number, revision, status, client_id, client_json, body_json,
      subtotal_cents, tax_cents, total_cents, issued_on, until_on, source_quote_id, created_by, created_at, updated_at)
      VALUES (?,?,?,NULL,1,'draft',?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(docId, companyId, kind, upsertClient(db, companyId, d.client), JSON.stringify(d.client), JSON.stringify(d.body),
        d.totals.subtotal_cents, d.totals.tax_cents, d.totals.total_cents, d.issued, d.until, sourceQuoteId, userId, t, t);
    if (idemKey) db.prepare('INSERT INTO idempotency VALUES (?,?,?,?)').run(companyId, idemKey, docId, t);
    audit(db, { company: companyId, user: userId, action: `${kind}.create`, target: docId });
    return { id: docId, duplicate: false };
  });
}

function upsertClient(db, companyId, c) {
  const row = db.prepare('SELECT id FROM clients WHERE company_id = ? AND name = ? COLLATE NOCASE').get(companyId, c.name);
  if (row) {
    db.prepare('UPDATE clients SET address = ?, contact = ? WHERE id = ?').run(c.address, c.contact, row.id);
    return row.id;
  }
  const cid = id();
  db.prepare('INSERT INTO clients VALUES (?,?,?,?,?,?)').run(cid, companyId, c.name, c.address, c.contact, now());
  return cid;
}

export function getDoc(db, companyId, docId) {
  const r = db.prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?').get(String(docId), companyId);
  if (!r) throw Object.assign(new Error('Not found.'), { status: 404 });
  return r;
}

export function present(db, r) {
  const payments = db.prepare('SELECT id, amount_cents, received_on, method, note, created_at FROM payments WHERE document_id = ? AND company_id = ? ORDER BY received_on')
    .all(r.id, r.company_id);
  const paid = payments.reduce((a, p) => a + p.amount_cents, 0);
  const today = new Date().toISOString().slice(0, 10);
  const overdue = r.kind === 'invoice' && ['issued', 'sent'].includes(r.status) && r.until_on < today && paid < r.total_cents;
  return {
    id: r.id, kind: r.kind, number: r.number, revision: r.revision, status: r.status, overdue,
    client: JSON.parse(r.client_json), body: JSON.parse(r.body_json),
    subtotal_cents: r.subtotal_cents, tax_cents: r.tax_cents, total_cents: r.total_cents,
    paid_cents: paid, balance_cents: r.total_cents - paid, payments,
    issued_on: r.issued_on, until_on: r.until_on, source_quote_id: r.source_quote_id,
    has_pdf: !!r.pdf, created_at: r.created_at, updated_at: r.updated_at, issued_at: r.issued_at,
    void_reason: r.void_reason, version: r.version,
  };
}

export function updateDraft(db, { companyId, userId, docId, input, version, company = {} }) {
  return tx(db, () => {
    const r = getDoc(db, companyId, docId);
    if (r.status !== 'draft') throw Object.assign(new Error('Issued documents cannot be edited. Void and reissue, or create a revision.'), { status: 409 });
    if (Number(version) !== r.version) throw Object.assign(new Error('This draft changed in another window. Reload it first.'), { status: 409 });
    const d = normaliseDraft(input, r.kind, company);
    db.prepare(`UPDATE documents SET client_id = ?, client_json = ?, body_json = ?, subtotal_cents = ?, tax_cents = ?, total_cents = ?,
      issued_on = ?, until_on = ?, updated_at = ?, version = version + 1 WHERE id = ? AND company_id = ?`)
      .run(upsertClient(db, companyId, d.client), JSON.stringify(d.client), JSON.stringify(d.body), d.totals.subtotal_cents,
        d.totals.tax_cents, d.totals.total_cents, d.issued, d.until, now(), r.id, companyId);
    audit(db, { company: companyId, user: userId, action: `${r.kind}.update`, target: r.id });
  });
}

export function companyRegistrations(c) {
  const out = {};
  if (c.gst_hst) out['GST/HST'] = c.gst_hst;
  for (const [k, col] of [['PST', 'pst'], ['QST', 'qst'], ['RST', 'rst']]) if (c[col]) out[k] = c[col];
  return out;
}

export function billingPayload(company, r, number, paidCents = 0) {
  const body = JSON.parse(r.body_json);
  const client = JSON.parse(r.client_json);
  return {
    kind: r.kind, currency: 'CAD', number, revision: String(r.revision),
    issued: r.issued_on, until: r.until_on,
    seller: { name: company.legal_name, address: company.address, contact: company.contact },
    buyer: { name: client.name, address: client.address || '—', ...(client.contact ? { contact: client.contact } : {}) },
    place_of_supply: body.place_of_supply || company.place_of_supply || taxFor(company.province).province,
    tax_confirmed: body.tax_confirmed === true,
    registrations: companyRegistrations(company),
    items: body.items,
    terms: body.terms || company.default_terms || (r.kind === 'quote' ? `This quote is valid until ${r.until_on}.` : `Payment due by ${r.until_on}.`),
    ...(r.kind === 'invoice' ? { payment_instructions: body.payment_instructions || company.payment_instructions || `Please pay by ${r.until_on}.` } : {}),
    ...(body.delivery ? { delivery: body.delivery } : {}),
    ...(body.quote_reference ? { quote_reference: body.quote_reference } : {}),
    signatures: body.signatures,
    payments_received: centsToString(paidCents),
  };
}

export async function renderPdf(company, payload) {
  return runWorker({
    mode: 'pdf', document: payload,
    logo_b64: company.logo_png ? Buffer.from(company.logo_png).toString('base64') : null,
    logo_position: company.logo_position,
  });
}

function nextNumber(db, companyId, kind, year, commit = true) {
  const prefix = `${PREFIX[kind]}-${year}-`;
  const row = db.prepare('SELECT next_value FROM sequences WHERE company_id = ? AND kind = ? AND year = ?').get(companyId, kind, year);
  let n = row?.next_value ?? 1;
  // Skip any number already used by a manual reference.
  while (db.prepare('SELECT 1 FROM documents WHERE company_id = ? AND number = ?').get(companyId, prefix + String(n).padStart(4, '0'))) n++;
  if (commit) {
    db.prepare(`INSERT INTO sequences VALUES (?,?,?,?) ON CONFLICT(company_id, kind, year) DO UPDATE SET next_value = excluded.next_value`)
      .run(companyId, kind, year, n + 1);
  }
  return prefix + String(n).padStart(4, '0');
}

export function setSequenceStart(db, companyId, kind, year, value) {
  const v = Number(value);
  if (!Number.isInteger(v) || v < 1 || v > 999999) throw new Error('Enter a whole starting number.');
  db.prepare(`INSERT INTO sequences VALUES (?,?,?,?) ON CONFLICT(company_id, kind, year) DO UPDATE SET next_value = excluded.next_value`)
    .run(companyId, kind, Number(year), v);
}

// Issue = final. The number is reserved and the PDF rendered and stored in one go; the stored PDF
// and its snapshot are never regenerated, so the original logo, totals and reference stay as issued.
export async function issue(db, { company, userId, docId, version }) {
  const r = getDoc(db, company.id, docId);
  if (r.status !== 'draft') throw Object.assign(new Error('Only drafts can be issued.'), { status: 409 });
  if (Number(version) !== r.version) throw Object.assign(new Error('This draft changed in another window. Reload it first.'), { status: 409 });
  const body = JSON.parse(r.body_json);
  if (!company.legal_name || !company.address) throw new Error('Add your company name and address in Settings → Company profile before issuing.');
  if (body.tax_mode === 'gst_hst' && !company.gst_hst) throw new Error('To charge GST/HST, add your GST/HST number in Quotes & Invoices → Invoice settings, or choose "No tax".');
  if (!body.tax_confirmed) throw new Error('Confirm the tax treatment for this transaction before issuing.');
  const year = Number(r.issued_on.slice(0, 4));
  // Render first with the number this document would get, so a validation error never burns a
  // number. Then commit number + PDF atomically; if another issue took the number meanwhile, stop.
  const peek = () => body.manual_number || nextNumber(db, company.id, r.kind, year, false);
  const number = peek();
  if (body.manual_number && db.prepare('SELECT 1 FROM documents WHERE company_id = ? AND number = ?').get(company.id, number)) {
    throw Object.assign(new Error('That reference is already used by this company.'), { status: 409 });
  }
  const payload = billingPayload(company, r, number);
  let pdf;
  try {
    pdf = await renderPdf(company, payload);
  } catch (e) {
    audit(db, { company: company.id, user: userId, action: `${r.kind}.issue`, target: r.id, outcome: 'failed', detail: { error: e.message } });
    throw e;
  }
  tx(db, () => {
    if (peek() !== number) throw Object.assign(new Error('Another document was issued at the same moment. Try again.'), { status: 409 });
    if (!body.manual_number) nextNumber(db, company.id, r.kind, year, true);
    const res = db.prepare(`UPDATE documents SET number = ?, status = 'issued', pdf = ?, snapshot_json = ?, issued_at = ?, updated_at = ?,
      version = version + 1 WHERE id = ? AND company_id = ? AND status = 'draft' AND version = ?`)
      .run(number, pdf, JSON.stringify(payload), now(), now(), r.id, company.id, r.version);
    if (res.changes !== 1) throw Object.assign(new Error('Already issued.'), { status: 409 });
    audit(db, { company: company.id, user: userId, action: `${r.kind}.issue`, target: r.id, detail: { number } });
  });
  return number;
}

const TRANSITIONS = {
  quote: { sent: ['issued'], accepted: ['issued', 'sent'] },
  invoice: { sent: ['issued'] },
};

export function setStatus(db, { companyId, userId, docId, status, reason }) {
  return tx(db, () => {
    const r = getDoc(db, companyId, docId);
    if (status === 'void') {
      if (!['issued', 'sent', 'accepted'].includes(r.status)) throw Object.assign(new Error('Only issued documents can be voided; delete is not offered.'), { status: 409 });
      const why = text(reason, 300, 'a reason for voiding');
      db.prepare(`UPDATE documents SET status = 'void', voided_at = ?, void_reason = ?, updated_at = ?, version = version + 1 WHERE id = ? AND company_id = ?`)
        .run(now(), why, now(), r.id, companyId);
    } else {
      if (!TRANSITIONS[r.kind]?.[status]?.includes(r.status)) throw Object.assign(new Error(`Cannot mark a ${r.status} ${r.kind} as ${status}.`), { status: 409 });
      db.prepare('UPDATE documents SET status = ?, updated_at = ?, version = version + 1 WHERE id = ? AND company_id = ?').run(status, now(), r.id, companyId);
    }
    audit(db, { company: companyId, user: userId, action: `${r.kind}.${status}`, target: r.id, detail: reason ? { reason } : null });
  });
}

export function recordPayment(db, { companyId, userId, docId, amount, receivedOn, method, note }) {
  return tx(db, () => {
    const r = getDoc(db, companyId, docId);
    if (r.kind !== 'invoice' || !['issued', 'sent'].includes(r.status)) throw Object.assign(new Error('Payments are recorded on issued invoices only.'), { status: 409 });
    const cents = Number(computeTotals([{ description: 'x', quantity: '1', unit_price: String(amount ?? ''), tax_status: 'exempt' }]).subtotal_cents);
    if (cents <= 0) throw new Error('Enter the amount received.');
    const paid = db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS s FROM payments WHERE document_id = ?').get(r.id).s;
    if (paid + cents > r.total_cents) throw new Error('Recorded payments cannot exceed the invoice total.');
    db.prepare('INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id(), companyId, r.id, cents, day(receivedOn, 'date received'), text(method, 60, 'method', false), text(note, 300, 'note', false), userId, now());
    if (paid + cents === r.total_cents) db.prepare(`UPDATE documents SET status = 'paid', updated_at = ?, version = version + 1 WHERE id = ?`).run(now(), r.id);
    audit(db, { company: companyId, user: userId, action: 'invoice.payment_recorded', target: r.id, detail: { cents } });
  });
}

export function quoteToInvoice(db, { companyId, userId, quoteId, untilOn, idemKey }) {
  const q = getDoc(db, companyId, quoteId);
  if (q.kind !== 'quote' || !['issued', 'sent', 'accepted'].includes(q.status)) throw Object.assign(new Error('Convert an issued or accepted quote.'), { status: 409 });
  const body = JSON.parse(q.body_json);
  const input = {
    client: JSON.parse(q.client_json), items: body.items, signatures: [], tax_confirmed: body.tax_confirmed, tax_mode: body.tax_mode,
    notes: body.tax_mode && !/^This quote is valid until/.test(body.terms ?? '') ? body.terms : '',
    terms: body.terms, delivery: body.delivery, place_of_supply: body.place_of_supply,
    quote_reference: `${q.number} revision ${q.revision}`,
    issued_on: new Date().toISOString().slice(0, 10), until_on: untilOn,
  };
  return createDraft(db, { companyId, userId, kind: 'invoice', input, idemKey, sourceQuoteId: q.id, company: db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) });
}

export function search(db, companyId, { q = '', kind = '', status = '' } = {}) {
  const like = `%${String(q).slice(0, 100).replace(/[%_]/g, '')}%`;
  return db.prepare(`SELECT * FROM documents WHERE company_id = ?
      AND (? = '' OR kind = ?) AND (? = '' OR status = ?)
      AND (number LIKE ? OR client_json LIKE ?)
      ORDER BY updated_at DESC LIMIT 200`)
    .all(companyId, kind, kind, status, status, like, like);
}
