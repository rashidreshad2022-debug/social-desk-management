import { now, tx, audit } from './db.mjs';
import { seal, open } from './secret.mjs';

// Email Desk → the customer's own Gmail. After an email is approved, one click creates a DRAFT in the
// customer's Gmail (Gmail API users.drafts.create). Social Desk never sends: the person opens Gmail,
// checks the draft and presses Send there. Credentials are the customer's own Google OAuth client and
// a refresh token with the gmail.compose scope, stored encrypted (SD_SECRET_KEY).
export const GMAIL_SCHEMA = `
CREATE TABLE IF NOT EXISTS gmail_connections (
  company_id TEXT PRIMARY KEY REFERENCES companies(id), account TEXT NOT NULL, secret TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmail_drafts (
  draft_id TEXT PRIMARY KEY REFERENCES drafts(id), company_id TEXT NOT NULL REFERENCES companies(id),
  gmail_draft_id TEXT NOT NULL, digest TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
`;

const ADMIN = ['owner', 'admin'];
const MANAGE = ['owner', 'admin', 'manager'];
const fail = (status, message) => Object.assign(new Error(message), { status });

export function status(db, companyId) {
  const c = db.prepare('SELECT account, created_at FROM gmail_connections WHERE company_id = ?').get(companyId);
  return c ? { connected: true, account: c.account, since: c.created_at } : { connected: false };
}

export function connect(db, { companyId, user, role, input }) {
  if (!ADMIN.includes(role)) throw fail(403, 'Only the owner or an admin can connect Gmail.');
  const account = String(input?.account ?? '').trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(account)) throw fail(400, 'Enter the Gmail address that the drafts should go to.');
  const creds = { client_id: String(input?.client_id ?? '').trim(), client_secret: String(input?.client_secret ?? '').trim(), refresh_token: String(input?.refresh_token ?? '').trim() };
  if (!creds.client_id.endsWith('.apps.googleusercontent.com')) throw fail(400, 'Enter the OAuth client ID from your own Google Cloud project (it ends with .apps.googleusercontent.com).');
  if (!creds.client_secret || creds.client_secret.length > 200) throw fail(400, 'Enter the OAuth client secret.');
  if (!creds.refresh_token || creds.refresh_token.length > 1000) throw fail(400, 'Enter the refresh token (scope gmail.compose).');
  db.prepare('INSERT INTO gmail_connections VALUES (?,?,?,?,?) ON CONFLICT(company_id) DO UPDATE SET account=excluded.account, secret=excluded.secret, created_by=excluded.created_by, created_at=excluded.created_at')
    .run(companyId, account, seal(JSON.stringify(creds)), user.id, now());
  audit(db, { company: companyId, user: user.id, action: 'gmail.connect', detail: { account } });
}

export function disconnect(db, { companyId, user, role }) {
  if (!ADMIN.includes(role)) throw fail(403, 'Only the owner or an admin can disconnect Gmail.');
  const r = db.prepare('DELETE FROM gmail_connections WHERE company_id = ?').run(companyId);
  if (!r.changes) throw fail(404, 'Gmail is not connected.');
  audit(db, { company: companyId, user: user.id, action: 'gmail.disconnect' });
}

export function draftInfo(db, draftId) {
  const g = db.prepare('SELECT gmail_draft_id, created_at, created_by FROM gmail_drafts WHERE draft_id = ?').get(String(draftId));
  if (!g) return null;
  return { id: g.gmail_draft_id, at: g.created_at, by: db.prepare('SELECT name FROM users WHERE id = ?').get(g.created_by)?.name, url: `https://mail.google.com/mail/u/0/#drafts?compose=${encodeURIComponent(g.gmail_draft_id)}` };
}

// RFC 2822 message, UTF-8 headers encoded per RFC 2047, base64url as the Gmail API expects.
const hdr = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const clean = (s) => String(s).replace(/[\r\n]+/g, ' ');
export function mime({ from, to, cc = [], bcc = [], subject, body }) {
  const lines = [
    `From: ${clean(from)}`, `To: ${to.map(clean).join(', ')}`, cc.length ? `Cc: ${cc.map(clean).join(', ')}` : null, bcc.length ? `Bcc: ${bcc.map(clean).join(', ')}` : null,
    `Subject: ${hdr(clean(subject))}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(String(body).replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ].filter((l) => l !== null);
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

// Create the Gmail draft for an APPROVED email whose approval still matches its content.
// Idempotent: a second click for the same approved content returns the draft made the first time.
export async function createDraft(db, { companyId, user, role, draftId, digestOf, fetcher = fetch }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot do this.');
  const r = db.prepare("SELECT * FROM drafts WHERE id = ? AND company_id = ? AND module = 'email'").get(String(draftId), companyId);
  if (!r) throw fail(404, 'Not found.');
  if (r.status !== 'approved') throw fail(409, 'Approve the email first. Only an approved email goes to Gmail.');
  const ap = JSON.parse(r.approval_json ?? 'null');
  const dg = digestOf(r);
  if (!ap || ap.digest !== dg) throw fail(409, 'The approval does not match this content. Review it again.');
  const made = db.prepare('SELECT digest FROM gmail_drafts WHERE draft_id = ?').get(r.id);
  if (made?.digest === dg) return draftInfo(db, r.id);
  const conn = db.prepare('SELECT * FROM gmail_connections WHERE company_id = ?').get(companyId);
  if (!conn) throw fail(409, 'Gmail is not connected. An owner or admin can connect it under Connections.');
  const creds = JSON.parse(open(conn.secret));
  const tok = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds.client_id, client_secret: creds.client_secret, refresh_token: creds.refresh_token, grant_type: 'refresh_token' }).toString(),
  }).catch((e) => { throw fail(502, `Google could not be reached: ${e.message}`); });
  if (!tok.ok) throw fail(502, `Google refused the Gmail connection (${tok.status}). An owner may need to connect Gmail again.`);
  const access = (await tok.json())?.access_token;
  if (!access) throw fail(502, 'Google did not return an access token.');
  const d = JSON.parse(r.data_json);
  const raw = mime({ from: conn.account, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, body: d.body });
  const res = await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' }, body: JSON.stringify({ message: { raw } }),
  }).catch((e) => { throw fail(502, `Gmail could not be reached: ${e.message}. Check your Gmail drafts before trying again.`); });
  if (!res.ok) throw fail(502, `Gmail refused the draft (${res.status}).`);
  const out = await res.json();
  if (!out?.id) throw fail(502, 'Gmail did not confirm the draft. Check your Gmail drafts before trying again.');
  tx(db, () => {
    db.prepare('INSERT OR REPLACE INTO gmail_drafts VALUES (?,?,?,?,?,?)').run(r.id, companyId, String(out.id), dg, user.id, now());
    audit(db, { company: companyId, user: user.id, action: 'email.gmail_draft', target: r.id, detail: { gmail_draft_id: out.id, digest: dg } });
  });
  return draftInfo(db, r.id);
}
