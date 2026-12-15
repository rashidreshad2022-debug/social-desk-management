// Task links (web edition). The manager copies the link into WhatsApp, email or any app. The person opens
// it on a phone or computer — no sign-in — sees the task and its deadline, and answers: done, partly done,
// or could not do it, with a comment and an optional voice message. The manager sees it at once on Home.
import { createHash, randomBytes } from 'node:crypto';
import { id, now, tx, audit } from './db.mjs';
import { seal, open } from './secret.mjs';
import { event, FILE_TYPES, storeFile, filesFor, hideFileFor, cleanLink } from './team.mjs';

export const TASKLINK_SCHEMA = `
CREATE TABLE IF NOT EXISTS task_links (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, token_sealed TEXT, company_id TEXT NOT NULL REFERENCES companies(id),
  task_id TEXT NOT NULL REFERENCES tasks(id), created_by TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT, viewed_at TEXT);
CREATE INDEX IF NOT EXISTS task_links_task ON task_links(company_id, task_id);
`;
const hash = (t) => createHash('sha256').update(String(t)).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });
const trySeal = (t) => { try { return seal(t); } catch { return null; } };
const tryOpen = (s) => { try { return s ? open(s) : null; } catch { return null; } };
const MANAGE = ['owner', 'admin', 'manager'];

export function createLink(db, { companyId, user, role, taskId, renew = false }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Only managers make task links.');
  return tx(db, () => {
    const t = db.prepare('SELECT id, status FROM tasks WHERE id = ? AND company_id = ?').get(String(taskId), companyId);
    if (!t) throw fail(404, 'Not found.');
    if (['completed', 'cancelled'].includes(t.status)) throw fail(409, 'This task is closed.');
    const live = db.prepare('SELECT * FROM task_links WHERE company_id = ? AND task_id = ? AND revoked_at IS NULL').get(companyId, t.id);
    if (live && !renew && tryOpen(live.token_sealed)) return tryOpen(live.token_sealed);
    if (live) db.prepare('UPDATE task_links SET revoked_at = ? WHERE id = ?').run(now(), live.id);
    const token = randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO task_links (id, token_hash, token_sealed, company_id, task_id, created_by, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id(), hash(token), trySeal(token), companyId, t.id, user.id, now());
    audit(db, { company: companyId, user: user.id, action: 'task.link', target: t.id });
    return token;
  });
}

export function linkInfo(db, companyId, taskId) {
  const rows = db.prepare('SELECT * FROM task_links WHERE company_id = ? AND task_id = ? ORDER BY created_at DESC').all(companyId, String(taskId));
  const live = rows.find((r) => !r.revoked_at);
  return { token: live ? tryOpen(live.token_sealed) : null, live: !!live, viewed_at: rows.map((r) => r.viewed_at).filter(Boolean).sort().pop() ?? null };
}

export function byToken(db, token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token))) return null;
  const l = db.prepare('SELECT * FROM task_links WHERE token_hash = ? AND revoked_at IS NULL').get(hash(token));
  if (!l) return null;
  const t = db.prepare(`SELECT t.*, a.name AS assignee_name, b.name AS manager_name, p.name AS project FROM tasks t
    JOIN users a ON a.id = t.assignee_id JOIN users b ON b.id = COALESCE(t.sender_id, t.created_by) LEFT JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND t.company_id = ?`).get(l.task_id, l.company_id);
  const c = db.prepare('SELECT c.*, w.licence_status, w.licence_expires_at FROM companies c JOIN workspaces w ON w.id = c.workspace_id WHERE c.id = ?').get(l.company_id);
  if (!t || !c) return null;
  const history = db.prepare(`SELECT e.kind, e.text, e.created_at, u.name AS user FROM task_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.task_id = ? ORDER BY e.created_at`).all(t.id);
  return { link: l, token, task: t, company: c, history, files: filesFor(db, t.id, 'receiver') };
}

export function markViewed(db, found) {
  if (found.link.viewed_at) return;
  db.prepare('UPDATE task_links SET viewed_at = ? WHERE id = ?').run(now(), found.link.id);
  audit(db, { company: found.company.id, user: found.task.assignee_id, action: 'task.viewed', target: found.task.id });
}

// The person's answer. Acts as the person the task is assigned to.
export function reply(db, found, form) {
  const t = found.task;
  if (['completed', 'cancelled'].includes(t.status)) throw fail(409, 'This task is already closed.');
  const outcome = String(form.outcome ?? '');
  if (!['done', 'partial', 'failed', 'comment'].includes(outcome)) throw fail(400, 'Choose what happened.');
  const text = String(form.text ?? '').trim().slice(0, 2000);
  if (['partial', 'failed'].includes(outcome) && !text && !form.audio) throw fail(400, 'Please say what was done and what was not, or why.');
  const link = cleanLink(form.link);
  if (outcome === 'comment' && !text && !form.audio && !form.doc && !link && form.uploaded !== '1') throw fail(400, 'Write a comment, record a voice message, attach a file or paste a link.');
  let audio = null;
  if (form.audio) {
    const mime = String(form.audio_mime ?? '').split(';')[0].trim();
    if (!FILE_TYPES[mime] || !mime.startsWith('audio/')) throw fail(400, 'The voice message format is not supported.');
    const bytes = Buffer.from(String(form.audio), 'base64');
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw fail(400, 'Voice messages can be up to 8 MB.');
    audio = { mime, bytes };
  }
  // An optional file (a document, photo or proof of the work), never required.
  const doc = form.doc ? { mime: form.doc_mime, bytes: Buffer.from(String(form.doc), 'base64'), name: form.doc_name } : null;
  const who = t.assignee_id;
  return tx(db, () => {
    const kind = { done: 'submit', partial: 'partial', failed: 'failed', comment: 'reply' }[outcome];
    let status = t.status;
    if (outcome === 'done' && ['assigned', 'in_progress', 'returned'].includes(t.status)) status = 'awaiting_approval';
    if (['partial', 'failed'].includes(outcome) && ['assigned', 'returned'].includes(t.status)) status = 'in_progress';
    db.prepare('UPDATE tasks SET status = ?, updated_at = ?, version = version + 1 WHERE id = ?').run(status, now(), t.id);
    event(db, t, who, kind, text);
    if (audio) {
      const name = `Voice message ${new Date().toISOString().slice(0, 16).replace('T', ' ')}.${FILE_TYPES[audio.mime]}`;
      db.prepare('INSERT INTO task_files VALUES (?,?,?,?,?,?,?,?,?)').run(id(), t.id, t.company_id, name, audio.mime, audio.bytes, audio.bytes.length, who, now());
      event(db, t, who, 'voice', name);
    }
    if (doc) storeFile(db, t, who, doc);
    if (link) event(db, t, who, 'link', link);
    audit(db, { company: t.company_id, user: who, action: `task.${kind === 'reply' ? 'message' : kind}`, target: t.id });
  });
}

// A file sent from the task page on its own request (so a short video does not travel inside the form).
export function uploadFile(db, found, file) {
  const t = found.task;
  if (['completed', 'cancelled'].includes(t.status)) throw fail(409, 'This task is already closed.');
  tx(db, () => { storeFile(db, t, t.assignee_id, file); db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id); });
}
// The receiver removes a file from their own list; the manager keeps it.
export function hideFile(db, found, fileId) {
  tx(db, () => hideFileFor(db, found.task, found.task.assignee_id, fileId, 'receiver'));
}
export function getFile(db, found, fileId) {
  return db.prepare(`SELECT * FROM task_files f WHERE id = ? AND task_id = ?
    AND NOT EXISTS (SELECT 1 FROM task_file_hides h WHERE h.file_id = f.id AND h.side = 'receiver')`).get(String(fileId), found.task.id) ?? null;
}
