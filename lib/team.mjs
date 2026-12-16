import { id, now, tx, audit } from './db.mjs';

// Team Work Center: tasks per company. Managers assign, approve and return; staff see and update
// only the tasks assigned to them. Every change leaves a history entry.
export const TEAM_SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), name TEXT NOT NULL,
  created_at TEXT NOT NULL, UNIQUE(company_id, name));
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), project_id TEXT REFERENCES projects(id),
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', assignee_id TEXT NOT NULL REFERENCES users(id),
  due_on TEXT, status TEXT NOT NULL CHECK (status IN ('assigned','in_progress','awaiting_approval','returned','completed','cancelled')),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS tasks_company ON tasks(company_id, status);
CREATE INDEX IF NOT EXISTS tasks_assignee ON tasks(company_id, assignee_id);
CREATE TABLE IF NOT EXISTS task_events (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), company_id TEXT NOT NULL, user_id TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS task_files (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), company_id TEXT NOT NULL, name TEXT NOT NULL,
  mime TEXT NOT NULL, bytes BLOB NOT NULL, size INTEGER NOT NULL, uploaded_by TEXT NOT NULL, created_at TEXT NOT NULL);
-- One-sided delete: a file removed by one side ('manager' or 'receiver') stays for the other side.
-- When both sides have removed it, the file itself is deleted to free space.
CREATE TABLE IF NOT EXISTS task_file_hides (
  file_id TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('manager','receiver')), user_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (file_id, side));
`;

const MANAGE = ['owner', 'admin', 'manager'];
export const FILE_TYPES = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'text/plain': 'txt', 'image/webp': 'webp', 'image/heic': 'heic',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp' };
// Short videos up to 100 MB; everything else up to 25 MB. Longer videos are shared as a link.
export const fileLimit = (mime) => (String(mime).startsWith('video/') ? 100 : 25) * 1024 * 1024;
export const FILE_TYPES_TEXT = 'Use PDF, a photo, a short video (MP4, MOV), Word, Excel, plain text or an audio recording. For a long video, paste a link instead.';
// Which side of the task a person is on: the person doing it, or the managers.
export const sideOf = (t, userId) => (t.assignee_id === userId ? 'receiver' : 'manager');
// Saves one file on a task and records it in the history.
export function storeFile(db, t, userId, { name, mime, bytes }) {
  mime = String(mime ?? '').split(';')[0].trim();
  if (!FILE_TYPES[mime]) throw fail(400, FILE_TYPES_TEXT);
  if (!bytes?.length) throw fail(400, 'The file is empty.');
  const max = fileLimit(mime);
  if (bytes.length > max) throw fail(400, mime.startsWith('video/') ? 'Videos can be up to 100 MB. For a longer video, paste a Google Drive or WhatsApp link instead.' : 'Files can be up to 25 MB.');
  const safe = (String(name ?? '').trim().slice(0, 120) || `File.${FILE_TYPES[mime]}`).replace(/[^\p{L}\p{N} ._-]/gu, '_');
  db.prepare('INSERT INTO task_files (id, task_id, company_id, name, mime, bytes, size, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(id(), t.id, t.company_id, safe, mime, bytes, bytes.length, userId, now());
  event(db, t, userId, 'file', safe);
}
// The files one side still sees.
export const filesFor = (db, taskId, side) => db.prepare(`SELECT id, name, mime, size, created_at FROM task_files f WHERE task_id = ?
  AND NOT EXISTS (SELECT 1 FROM task_file_hides h WHERE h.file_id = f.id AND h.side = ?) ORDER BY created_at`).all(taskId, side);
// Remove a file from one side's list only. The other side keeps it; when both removed it, it is deleted.
export function hideFileFor(db, t, userId, fileId, side) {
  const f = db.prepare('SELECT id, name FROM task_files WHERE id = ? AND task_id = ?').get(String(fileId), t.id);
  if (!f) throw fail(404, 'Not found.');
  db.prepare('INSERT OR IGNORE INTO task_file_hides VALUES (?,?,?,?)').run(f.id, side, userId, now());
  const both = db.prepare('SELECT COUNT(*) AS n FROM task_file_hides WHERE file_id = ?').get(f.id).n >= 2;
  if (both) { db.prepare('DELETE FROM task_file_hides WHERE file_id = ?').run(f.id); db.prepare('DELETE FROM task_files WHERE id = ?').run(f.id); }
  event(db, t, userId, 'unfile', `${f.name} — removed from the ${side === 'receiver' ? "receiver's" : "manager's"} list${both ? '; both sides removed it, so the file was deleted' : '; the other side still has it'}`);
}
// A link to a file kept elsewhere (Google Drive, WhatsApp, Dropbox, YouTube…), e.g. for a long video.
export function cleanLink(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  let u; try { u = new URL(s); } catch { throw fail(400, 'Paste a full link that starts with https://'); }
  if (u.protocol !== 'https:' || s.length > 500) throw fail(400, 'Paste a full link that starts with https:// (up to 500 characters).');
  return u.href;
}
const fail = (status, message) => Object.assign(new Error(message), { status });
const clean = (v, max, what, required = true) => {
  const s = String(v ?? '').replace(/[ \t]+/g, ' ').trim();
  if ((required && !s) || s.length > max) throw fail(400, `Enter ${what} (max ${max} characters).`);
  return s;
};
const hhmm = (v) => {
  if (v == null || v === '') return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw fail(400, 'Enter the time as HH:MM.');
  return String(v);
};
// Older databases get the deadline-time column here.
export function migrateTeam(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name));
  if (!cols.has('due_time')) db.exec('ALTER TABLE tasks ADD COLUMN due_time TEXT');
  if (!cols.has('sender_id')) db.exec('ALTER TABLE tasks ADD COLUMN sender_id TEXT');
}
const date = (v) => {
  if (v == null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || new Date(v).toISOString().slice(0, 10) !== v) throw fail(400, 'Enter the deadline as a date.');
  return v;
};

// Who may do what, depending on current status and on being the manager or the assignee.
const MOVES = {
  start: { from: ['assigned', 'returned'], to: 'in_progress', by: 'assignee' },
  submit: { from: ['assigned', 'in_progress', 'returned'], to: 'awaiting_approval', by: 'assignee' },
  partial: { from: ['assigned', 'in_progress', 'returned'], to: 'in_progress', by: 'assignee', needsText: true },
  failed: { from: ['assigned', 'in_progress', 'returned'], to: 'in_progress', by: 'assignee', needsText: true },
  approve: { from: ['awaiting_approval'], to: 'completed', by: 'manager' },
  return: { from: ['awaiting_approval', 'completed'], to: 'returned', by: 'manager', needsText: true },
  cancel: { from: ['assigned', 'in_progress', 'awaiting_approval', 'returned'], to: 'cancelled', by: 'manager' },
  reopen: { from: ['cancelled'], to: 'assigned', by: 'manager' },
};

function member(db, companyId, userId) {
  return db.prepare(`SELECT u.id, u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND u.id = ?`).get(companyId, String(userId ?? ''));
}

export function event(db, t, userId, kind, text = '') {
  db.prepare('INSERT INTO task_events VALUES (?,?,?,?,?,?,?)').run(id(), t.id, t.company_id, userId, kind, text, now());
}

function projectId(db, companyId, name) {
  const n = clean(name, 120, 'project', false);
  if (!n) return null;
  const row = db.prepare('SELECT id FROM projects WHERE company_id = ? AND name = ? COLLATE NOCASE').get(companyId, n);
  if (row) return row.id;
  const pid = id();
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(pid, companyId, n, now());
  return pid;
}

export function canSeeAll(role) {
  return MANAGE.includes(role) || role === 'viewer';
}

export function createTask(db, { companyId, user, role, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Only managers can assign tasks.');
  const assignee = member(db, companyId, input.assignee_id);
  if (!assignee) throw fail(400, 'Choose a person who belongs to this company.');
  if (assignee.role === 'viewer') throw fail(400, 'Viewers cannot be assigned tasks.');
  const title = clean(input.title, 300, 'the task');
  const due = date(input.due_on);
  return tx(db, () => {
    const t = { id: id(), company_id: companyId };
    const time = hhmm(input.due_time);
    // The sender is who the task is from: you by default, or another member you assign on behalf of.
    const sender = input.sender_id ? member(db, companyId, input.sender_id) : { id: user.id, name: user.name };
    if (!sender) throw fail(400, 'Choose who the task is from (someone in this company).');
    db.prepare(`INSERT INTO tasks (id, company_id, project_id, title, notes, assignee_id, due_on, due_time, status, created_by, created_at, updated_at, sender_id)
      VALUES (?,?,?,?,?,?,?,?,'assigned',?,?,?,?)`)
      .run(t.id, companyId, projectId(db, companyId, input.project), title, clean(input.notes, 4000, 'notes', false), assignee.id, due, due ? time : null, user.id, now(), now(), sender.id);
    event(db, t, user.id, 'assigned', `From ${sender.name} to ${assignee.name}${due ? `, due ${due}${time ? ` ${time}` : ''}` : ''}`);
    audit(db, { company: companyId, user: user.id, action: 'task.create', target: t.id });
    return t.id;
  });
}

export function getTask(db, companyId, user, role, taskId) {
  const t = db.prepare('SELECT * FROM tasks WHERE id = ? AND company_id = ?').get(String(taskId), companyId);
  // Staff only ever see their own tasks: any other id answers as not found.
  if (!t || (!canSeeAll(role) && t.assignee_id !== user.id)) throw fail(404, 'Not found.');
  return t;
}

export function present(db, t) {
  const today = new Date().toISOString().slice(0, 10);
  const people = db.prepare('SELECT id, name FROM users WHERE id IN (?, ?, ?)').all(t.assignee_id, t.created_by, t.sender_id ?? t.created_by);
  const name = (uid) => people.find((p) => p.id === uid)?.name ?? 'Former member';
  return {
    id: t.id, title: t.title, notes: t.notes, status: t.status, due_on: t.due_on, due_time: t.due_time ?? null,
    overdue: !!t.due_on && t.due_on < today && !['completed', 'cancelled'].includes(t.status),
    project: t.project_id ? db.prepare('SELECT name FROM projects WHERE id = ?').get(t.project_id)?.name : null,
    assignee: { id: t.assignee_id, name: name(t.assignee_id) }, created_by: name(t.created_by), sender: { id: t.sender_id ?? t.created_by, name: name(t.sender_id ?? t.created_by) },
    created_at: t.created_at, updated_at: t.updated_at, completed_at: t.completed_at, version: t.version,
  };
}

export function detail(db, t, userId) {
  return {
    ...present(db, t),
    history: db.prepare(`SELECT e.kind, e.text, e.created_at, u.name AS user FROM task_events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.task_id = ? ORDER BY e.created_at`).all(t.id),
    files: filesFor(db, t.id, sideOf(t, userId)),
  };
}

export function listTasks(db, companyId, user, role, { status = '', assignee = '', q = '' } = {}) {
  const mine = !canSeeAll(role);
  const like = `%${String(q).slice(0, 100).replace(/[%_]/g, '')}%`;
  return db.prepare(`SELECT * FROM tasks WHERE company_id = ? AND (? = 0 OR assignee_id = ?)
      AND (? = '' OR status = ? OR (? = 'open' AND status NOT IN ('completed','cancelled')))
      AND (? = '' OR assignee_id = ?) AND (title LIKE ? OR notes LIKE ?)
      ORDER BY CASE WHEN due_on IS NULL THEN 1 ELSE 0 END, due_on, updated_at DESC LIMIT 300`)
    .all(companyId, mine ? 1 : 0, user.id, status, status, status, assignee, assignee, like, like)
    .map((t) => present(db, t));
}

export function move(db, { companyId, user, role, taskId, action, text, version }) {
  const rule = MOVES[action];
  if (!rule) throw fail(400, 'Unknown action.');
  return tx(db, () => {
    const t = getTask(db, companyId, user, role, taskId);
    if (rule.by === 'manager' && !MANAGE.includes(role)) throw fail(403, 'Only a manager can do this.');
    if (rule.by === 'assignee' && t.assignee_id !== user.id) throw fail(403, 'Only the assigned person can do this.');
    if (!rule.from.includes(t.status)) throw fail(409, `This task is ${t.status.replace('_', ' ')}.`);
    if (version != null && Number(version) !== t.version) throw fail(409, 'This task changed meanwhile. Reload it.');
    const note = clean(text, 2000, rule.needsText ? 'what needs to change' : 'a note', !!rule.needsText);
    db.prepare(`UPDATE tasks SET status = ?, updated_at = ?, completed_at = ?, version = version + 1 WHERE id = ?`)
      .run(rule.to, now(), rule.to === 'completed' ? now() : null, t.id);
    event(db, t, user.id, action, note);
    audit(db, { company: companyId, user: user.id, action: `task.${action}`, target: t.id });
  });
}

export function reply(db, { companyId, user, role, taskId, text }) {
  const t = getTask(db, companyId, user, role, taskId);
  if (role === 'viewer') throw fail(403, 'Viewers cannot reply.');
  event(db, t, user.id, 'reply', clean(text, 2000, 'a message'));
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
}

export function editTask(db, { companyId, user, role, taskId, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Only managers can edit tasks.');
  return tx(db, () => {
    const t = getTask(db, companyId, user, role, taskId);
    if (Number(input.version) !== t.version) throw fail(409, 'This task changed meanwhile. Reload it.');
    const assignee = member(db, companyId, input.assignee_id ?? t.assignee_id);
    if (!assignee || assignee.role === 'viewer') throw fail(400, 'Choose a person who belongs to this company.');
    const due = date(input.due_on);
    const changes = [];
    if (assignee.id !== t.assignee_id) changes.push(`reassigned to ${assignee.name}`);
    if (due !== t.due_on) changes.push(`deadline ${due ?? 'removed'}`);
    const time = input.due_time === undefined ? t.due_time : hhmm(input.due_time);
    db.prepare('UPDATE tasks SET title = ?, notes = ?, assignee_id = ?, due_on = ?, due_time = ?, project_id = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(clean(input.title, 300, 'the task'), clean(input.notes, 4000, 'notes', false), assignee.id, due, due ? time : null, projectId(db, companyId, input.project), now(), t.id);
    event(db, t, user.id, 'edited', changes.join('; ') || 'details updated');
    audit(db, { company: companyId, user: user.id, action: 'task.edit', target: t.id });
  });
}

export function addFile(db, { companyId, user, role, taskId, name, mime, b64, bytes }) {
  const t = getTask(db, companyId, user, role, taskId);
  if (role === 'viewer') throw fail(403, 'Viewers cannot upload.');
  clean(name, 120, 'a file name');
  tx(db, () => storeFile(db, t, user.id, { name, mime, bytes: bytes ?? Buffer.from(String(b64 ?? ''), 'base64') }));
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
}

export function hideFile(db, { companyId, user, role, taskId, fileId }) {
  const t = getTask(db, companyId, user, role, taskId);
  if (role === 'viewer') throw fail(403, 'Viewers cannot remove files.');
  tx(db, () => hideFileFor(db, t, user.id, fileId, sideOf(t, user.id)));
}

export function addLink(db, { companyId, user, role, taskId, link, note }) {
  const t = getTask(db, companyId, user, role, taskId);
  if (role === 'viewer') throw fail(403, 'Viewers cannot add links.');
  const href = cleanLink(link);
  if (!href) throw fail(400, 'Paste a link.');
  event(db, t, user.id, 'link', href);
  db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now(), t.id);
}

export function getFile(db, companyId, user, role, taskId, fileId) {
  const t = getTask(db, companyId, user, role, taskId);
  const f = db.prepare(`SELECT * FROM task_files f WHERE id = ? AND task_id = ? AND company_id = ?
    AND NOT EXISTS (SELECT 1 FROM task_file_hides h WHERE h.file_id = f.id AND h.side = ?)`).get(String(fileId), t.id, companyId, sideOf(t, user.id));
  if (!f) throw fail(404, 'Not found.');
  return f;
}

// Weekly report from recorded data only. Every figure is a count of records in the chosen range.
export function weeklyReport(db, companyId, { from, to }) {
  const f = date(from);
  const t = date(to);
  if (!f || !t || t < f) throw fail(400, 'Choose a date range.');
  const end = `${t}T23:59:59.999Z`;
  const tasks = db.prepare('SELECT * FROM tasks WHERE company_id = ?').all(companyId);
  const inRange = (iso) => iso && iso >= f && iso <= end;
  const today = new Date().toISOString().slice(0, 10);
  const byPerson = new Map();
  for (const x of tasks) {
    const p = byPerson.get(x.assignee_id) ?? { assigned: 0, completed: 0, partly_done: 0, could_not: 0, open: 0, overdue: 0 };
    if (inRange(x.created_at)) p.assigned++;
    if (inRange(x.completed_at)) p.completed++;
    if (!['completed', 'cancelled'].includes(x.status)) { p.open++; if (x.due_on && x.due_on < today) p.overdue++; }
    byPerson.set(x.assignee_id, p);
  }
  for (const e of db.prepare(`SELECT e.kind, t.assignee_id FROM task_events e JOIN tasks t ON t.id = e.task_id WHERE e.company_id = ? AND e.kind IN ('partial','failed') AND e.created_at BETWEEN ? AND ?`).all(companyId, f, end)) {
    const p = byPerson.get(e.assignee_id); if (p) p[e.kind === 'partial' ? 'partly_done' : 'could_not']++;
  }
  const names = Object.fromEntries(db.prepare('SELECT id, name FROM users').all().map((u) => [u.id, u.name]));
  const docs = db.prepare(`SELECT kind, status, total_cents, issued_at FROM documents WHERE company_id = ? AND issued_at IS NOT NULL`).all(companyId);
  const paid = db.prepare('SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) n FROM payments WHERE company_id = ? AND received_on BETWEEN ? AND ?').get(companyId, f, t);
  return {
    from: f, to: t, generated_at: now(),
    tasks: {
      assigned: tasks.filter((x) => inRange(x.created_at)).length,
      completed: tasks.filter((x) => inRange(x.completed_at)).length,
      returned: db.prepare(`SELECT COUNT(*) n FROM task_events WHERE company_id = ? AND kind = 'return' AND created_at BETWEEN ? AND ?`).get(companyId, f, end).n,
      partly_done: db.prepare(`SELECT COUNT(*) n FROM task_events WHERE company_id = ? AND kind = 'partial' AND created_at BETWEEN ? AND ?`).get(companyId, f, end).n,
      could_not: db.prepare(`SELECT COUNT(*) n FROM task_events WHERE company_id = ? AND kind = 'failed' AND created_at BETWEEN ? AND ?`).get(companyId, f, end).n,
      open_now: tasks.filter((x) => !['completed', 'cancelled'].includes(x.status)).length,
      overdue_now: tasks.filter((x) => x.due_on && x.due_on < today && !['completed', 'cancelled'].includes(x.status)).length,
      by_person: [...byPerson].map(([uid, v]) => ({ name: names[uid] ?? 'Former member', ...v })),
    },
    sales: {
      quotes_issued: docs.filter((d) => d.kind === 'quote' && inRange(d.issued_at)).length,
      invoices_issued: docs.filter((d) => d.kind === 'invoice' && inRange(d.issued_at)).length,
      invoiced_cents: docs.filter((d) => d.kind === 'invoice' && d.status !== 'void' && inRange(d.issued_at)).reduce((a, d) => a + d.total_cents, 0),
      payments_recorded_cents: paid.s, payments_recorded: paid.n,
    },
    notes: ['Counts come only from records in Social Desk for this company.', 'Payments are only those recorded by hand; nothing is read from a bank.', 'No sale is attributed to a channel unless a record links them.'],
  };
}
