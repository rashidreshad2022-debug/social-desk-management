// Customer links for issued quotes and invoices (web edition). The person sends the link themselves
// (WhatsApp, email); the customer opens it without an account, sees the document and the PDF, and can
// accept or decline a quote, or confirm an invoice. Answers are recorded for the company's reports.
import { createHash, randomBytes } from 'node:crypto';
import { id, now, tx, audit } from './db.mjs';
import { seal, open } from './secret.mjs';

export const SHARE_SCHEMA = `
CREATE TABLE IF NOT EXISTS doc_shares (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, token_sealed TEXT, company_id TEXT NOT NULL REFERENCES companies(id),
  document_id TEXT NOT NULL REFERENCES documents(id), created_by TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT,
  viewed_at TEXT, answer TEXT CHECK (answer IN ('accepted','declined','confirmed','rejected')), answer_name TEXT, answer_note TEXT, answered_at TEXT);
CREATE INDEX IF NOT EXISTS doc_shares_doc ON doc_shares(company_id, document_id);
`;

const hash = (t) => createHash('sha256').update(String(t)).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });
const SHAREABLE = ['issued', 'sent', 'accepted', 'paid'];

function trySeal(token) { try { return seal(token); } catch { return null; } }
function tryOpen(sealed) { try { return sealed ? open(sealed) : null; } catch { return null; } }

export function linkFor(baseUrl, token) { return `${baseUrl}/d/${token}`; }

// One live link per document. A new link replaces the old one (the old link stops working).
export function createLink(db, { companyId, userId, docId, renew = false }) {
  return tx(db, () => {
    const d = db.prepare('SELECT id, kind, status FROM documents WHERE id = ? AND company_id = ?').get(String(docId), companyId);
    if (!d) throw fail(404, 'Not found.');
    if (!SHAREABLE.includes(d.status)) throw fail(409, 'Issue the document first; then you can send it.');
    const live = db.prepare('SELECT * FROM doc_shares WHERE company_id = ? AND document_id = ? AND revoked_at IS NULL').get(companyId, d.id);
    if (live && !renew && tryOpen(live.token_sealed)) return { token: tryOpen(live.token_sealed), id: live.id };
    if (live) db.prepare('UPDATE doc_shares SET revoked_at = ? WHERE id = ?').run(now(), live.id);
    const token = randomBytes(24).toString('base64url');
    const sid = id();
    db.prepare('INSERT INTO doc_shares (id, token_hash, token_sealed, company_id, document_id, created_by, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(sid, hash(token), trySeal(token), companyId, d.id, userId, now());
    audit(db, { company: companyId, user: userId, action: `${d.kind}.link`, target: d.id });
    return { token, id: sid };
  });
}

// What the company sees on the document page.
export function linkInfo(db, companyId, docId) {
  const rows = db.prepare('SELECT * FROM doc_shares WHERE company_id = ? AND document_id = ? ORDER BY created_at DESC').all(companyId, String(docId));
  const live = rows.find((r) => !r.revoked_at);
  const answered = rows.find((r) => r.answer);
  return {
    token: live ? tryOpen(live.token_sealed) : null, live: !!live, created_at: live?.created_at ?? null,
    viewed_at: rows.map((r) => r.viewed_at).filter(Boolean).sort().pop() ?? null,
    answer: answered ? { answer: answered.answer, name: answered.answer_name, note: answered.answer_note, at: answered.answered_at } : null,
  };
}

export function revokeFor(db, companyId, docId) {
  db.prepare('UPDATE doc_shares SET revoked_at = ? WHERE company_id = ? AND document_id = ? AND revoked_at IS NULL').run(now(), companyId, String(docId));
}

// ---- public side (no account): looked up only by the secret in the link ----
export function byToken(db, token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token))) return null;
  const s = db.prepare('SELECT * FROM doc_shares WHERE token_hash = ? AND revoked_at IS NULL').get(hash(token));
  if (!s) return null;
  const d = db.prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?').get(s.document_id, s.company_id);
  const c = db.prepare(`SELECT c.*, w.licence_status, w.licence_expires_at FROM companies c JOIN workspaces w ON w.id = c.workspace_id WHERE c.id = ?`).get(s.company_id);
  return d && c ? { share: s, doc: d, company: c } : null;
}

export function markViewed(db, found) {
  if (found.share.viewed_at) return;
  db.prepare('UPDATE doc_shares SET viewed_at = ? WHERE id = ?').run(now(), found.share.id);
  audit(db, { company: found.company.id, action: `${found.doc.kind}.customer_viewed`, target: found.doc.id });
}

export function answer(db, found, { answer: a, name, note }) {
  const { share, doc } = found;
  const allowed = doc.kind === 'quote' ? ['accepted', 'declined'] : ['confirmed', 'rejected'];
  if (!allowed.includes(a)) throw fail(400, 'Choose an answer.');
  const who = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!who || who.length > 120) throw fail(400, 'Please type your full name to sign.');
  const msg = String(note ?? '').trim().slice(0, 500);
  if (doc.status === 'void') throw fail(409, 'This document was cancelled.');
  if (doc.kind === 'quote' && doc.status === 'accepted') throw fail(409, 'This quote is already accepted.');
  return tx(db, () => {
    db.prepare('UPDATE doc_shares SET answer = ?, answer_name = ?, answer_note = ?, answered_at = ? WHERE id = ?').run(a, who, msg, now(), share.id);
    if (a === 'accepted' && ['issued', 'sent'].includes(doc.status)) {
      db.prepare(`UPDATE documents SET status = 'accepted', updated_at = ?, version = version + 1 WHERE id = ?`).run(now(), doc.id);
    }
    audit(db, { company: doc.company_id, action: `${doc.kind}.customer_${a}`, target: doc.id, detail: { name: who } });
  });
}
