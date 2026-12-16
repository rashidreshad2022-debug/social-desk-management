// Team Work Center: Quick Assign (type or say "Sara: call Atlas Travel about the invoice by Friday, urgent"),
// tasks per person with status, due dates and comments. Company-scoped like everything else.
import { id, now, tx, audit } from './db.mjs';
import { todayIn } from './emailquery.mjs';

const WRITE = ['owner', 'admin', 'manager'];
const STATUSES = ['todo', 'doing', 'blocked', 'done'];
const PRIORITIES = ['normal', 'high', 'urgent'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const err = (status, message) => Object.assign(new Error(message), { status });

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DARI_DAYS = { 'یکشنبه': 0, 'دوشنبه': 1, 'سه‌شنبه': 2, 'سهشنبه': 2, 'سه شنبه': 2, 'چهارشنبه': 3, 'پنجشنبه': 4, 'پنج‌شنبه': 4, 'جمعه': 5, 'شنبه': 6 };
const pad = (n) => String(n).padStart(2, '0');
function addDays(s, n) { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const dow = (s) => new Date(`${s}T00:00:00Z`).getUTCDay();
const nextDow = (today, d) => addDays(today, ((d - dow(today) + 7) % 7) || 7);
const validDay = (s) => DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const latin = (s) => s.replace(/[۰-۹]/g, (m) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(m)).replace(/[٠-٩]/g, (m) => '٠١٢٣٤٥٦٧٨٩'.indexOf(m));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Finds the due date in the text; returns { due, match } where match is the text to remove.
function findDue(text, today) {
  const t = text;
  const tries = [
    [/\b(?:by |due |before |on )?(today|tonight|end of (?:the )?day|eod)\b/i, () => today],
    [/(?:تا |برای )?(امروز|امشب)/, () => today],
    [/\b(?:by |due |on )?tomorrow\b/i, () => addDays(today, 1)],
    [/(?:تا |برای )?فردا/, () => addDays(today, 1)],
    [/(?:تا |برای )?پس ?فردا/, () => addDays(today, 2)],
    [/\b(?:by |due )?(?:the )?end of (?:the |this )?week\b/i, () => (dow(today) === 5 ? today : nextDow(today, 5))],
    [/\b(?:by |due )?next week\b/i, () => nextDow(today, 1)],
    [/(?:تا |برای )?هفته (?:آینده|بعد)/, () => nextDow(today, 1)],
    [/\bin (\d{1,3}) days?\b/i, (m) => addDays(today, Number(m[1]))],
    [/(\d{1,3}) روز (?:بعد|دیگر)/, (m) => addDays(today, Number(m[1]))],
    [/\b(?:by |due |on |before )?(\d{4}-\d{2}-\d{2})\b/i, (m) => (validDay(m[1]) ? m[1] : null)],
    [/\b(?:by |due |on |before )?([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?\b/i, (m) => monthDay(m[1], m[2], today)],
    [/\b(?:by |due |on |before )?(\d{1,2})(?:st|nd|rd|th)? (?:of )?([a-z]{3,9})\b/i, (m) => monthDay(m[2], m[1], today)],
    [/\b(?:by |due |on |before |this |next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i, (m) => nextDow(today, DAYS.indexOf(m[1].toLowerCase()))],
  ];
  for (const [re, fn] of tries) {
    const m = t.match(re);
    if (m) { const due = fn(m); if (due) return { due, match: m[0] }; }
  }
  for (const [w, d] of Object.entries(DARI_DAYS)) {
    const m = t.match(new RegExp(`(?:تا |برای |روز )?${esc(w)}`));
    if (m) return { due: nextDow(today, d), match: m[0] };
  }
  return { due: null, match: null };
}
function monthDay(mon, day, today) {
  const mi = MONTHS.indexOf(String(mon).slice(0, 3).toLowerCase());
  if (mi < 0 || String(mon).length > 3 && !['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][mi].startsWith(mon.toLowerCase())) return null;
  let y = Number(today.slice(0, 4));
  let s = `${y}-${pad(mi + 1)}-${pad(Number(day))}`;
  if (!validDay(s)) return null;
  if (s < today) s = `${++y}-${pad(mi + 1)}-${pad(Number(day))}`;
  return validDay(s) ? s : null;
}

// members: [{ id, name, email }]. Returns a filled form; nothing is saved.
export function parseQuickAssign(input, { members = [], meId = null, tz = 'America/Toronto', now: at = new Date() } = {}) {
  let text = latin(String(input ?? '')).replace(/\s+/g, ' ').trim();
  const today = todayIn(tz, at);
  const understood = [];

  let assignee = null;
  const cands = [];
  for (const m of members) {
    const first = m.name.split(' ')[0];
    for (const key of [m.name, first, m.email.split('@')[0], m.email]) if (key && key.length >= 2) cands.push([key, m]);
  }
  cands.sort((a, b) => b[0].length - a[0].length);
  for (const [key, m] of cands) {
    const re = new RegExp(`(^|[\\s,:;(])(?:@)?${esc(key)}(?=$|[\\s,:;.!?)'’]|'s)`, 'i');
    const mm = text.match(re);
    if (mm) { assignee = m; text = text.replace(re, '$1').trim(); break; }
  }
  if (!assignee && meId) {
    const re = /(^|\s)(me|myself|خودم|برای من|به من)(?=$|[\s,.:!?])/i;
    if (re.test(text)) { assignee = members.find((m) => m.id === meId) ?? null; text = text.replace(re, '$1').trim(); }
  }
  if (assignee) understood.push(`For: ${assignee.name}`);

  let priority = 'normal';
  const urg = /\b(urgent(?:ly)?|asap|as soon as possible|immediately|right away)\b|فوری|عاجل|زود/i;
  const high = /\b(high priority|important|priority)\b|مهم/i;
  if (urg.test(text)) { priority = 'urgent'; text = text.replace(urg, ''); } else if (high.test(text)) { priority = 'high'; text = text.replace(high, ''); }
  if (priority !== 'normal') understood.push(`Priority: ${priority}`);

  const { due, match } = findDue(text, today);
  if (match) text = text.replace(match, '');
  if (due) understood.push(`Due: ${due}`);

  const title = text
    .replace(/^\s*(?:please\s+)?(?:assign|ask|tell|remind|get|have)\b\s*/i, '')
    .replace(/^\s*(?:to|that|should|must|needs? to|please)\b\s*/i, '')
    .replace(/^\s*(?:لطفا|لطفاً|به|از|باید)\s+/, '')
    .replace(/\s+(?:by|due|on|before|until|,|and)\s*$/i, '')
    .replace(/\s+(?:تا|برای)\s*$/, '')
    .replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,.;:!?\-–]+|[\s,;:\-–]+$/g, '').replace(/\s+/g, ' ').trim();
  return { title: title ? title[0].toUpperCase() + title.slice(1) : '', assignee_id: assignee?.id ?? null, priority, due_on: due, understood };
}

// ---- data -------------------------------------------------------------------------------------
const members = (db, cid) => db.prepare(`SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id
  WHERE m.company_id = ? AND u.disabled = 0 ORDER BY u.name`).all(cid);

function present(r, today) {
  return {
    id: r.id, title: r.title, details: r.details, assignee_id: r.assignee_id, assignee: r.assignee_name ?? null,
    created_by: r.created_by, created_by_name: r.creator_name ?? null, priority: r.priority, due_on: r.due_on, status: r.status,
    overdue: r.status !== 'done' && !!r.due_on && r.due_on < today, comments: r.comments ?? 0,
    created_at: r.created_at, updated_at: r.updated_at, done_at: r.done_at, version: r.version,
  };
}
const SELECT = `SELECT t.*, a.name AS assignee_name, c.name AS creator_name, (SELECT COUNT(*) FROM task_comments k WHERE k.task_id = t.id) AS comments
  FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users c ON c.id = t.created_by`;

function readFields(db, cid, json, { partial = false } = {}) {
  const out = {};
  if (!partial || 'title' in json) {
    const t = String(json.title ?? '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 200) throw err(400, 'Enter what needs to be done (up to 200 characters).');
    out.title = t;
  }
  if (!partial || 'details' in json) {
    const d = String(json.details ?? '').trim();
    if (d.length > 4000) throw err(400, 'Details are too long.');
    out.details = d;
  }
  if (!partial || 'assignee_id' in json) {
    const a = json.assignee_id ? String(json.assignee_id) : null;
    if (a && !db.prepare('SELECT 1 FROM memberships WHERE user_id = ? AND company_id = ?').get(a, cid)) throw err(400, 'Choose someone from this company.');
    out.assignee_id = a;
  }
  if (!partial || 'priority' in json) {
    const p = json.priority ?? 'normal';
    if (!PRIORITIES.includes(p)) throw err(400, 'Choose a priority.');
    out.priority = p;
  }
  if (!partial || 'due_on' in json) {
    const d = json.due_on ? String(json.due_on) : null;
    if (d && !validDay(d)) throw err(400, 'Enter the due date as YYYY-MM-DD.');
    out.due_on = d;
  }
  return out;
}

export function handleTasks({ db, user, company, sub, method, json, url }) {
  const cid = company.id;
  const tz = company.timezone || 'America/Toronto';
  const today = todayIn(tz);
  const canWrite = WRITE.includes(company.role);
  const canWork = company.role !== 'viewer';
  const need = (ok) => { if (!ok) throw err(403, 'Your role does not allow this.'); };
  const get = (taskId) => {
    const r = db.prepare(`${SELECT} WHERE t.id = ? AND t.company_id = ?`).get(String(taskId), cid);
    if (!r) throw err(404, 'Task not found.');
    return r;
  };

  if (sub === '/tasks' && method === 'GET') {
    const scope = url.searchParams.get('scope') === 'mine' ? 'mine' : 'all';
    const who = url.searchParams.get('assignee') || '';
    const where = ['t.company_id = ?'];
    const args = [cid];
    if (scope === 'mine') { where.push('t.assignee_id = ?'); args.push(user.id); } else if (who === 'none') where.push('t.assignee_id IS NULL');
    else if (who) { where.push('t.assignee_id = ?'); args.push(who); }
    // Finished tasks stay visible for 30 days on the board; older ones remain in reports and activity.
    where.push("(t.status != 'done' OR t.done_at >= ?)");
    args.push(new Date(Date.now() - 30 * 86400_000).toISOString());
    const rows = db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, COALESCE(t.due_on, '9999'), t.created_at`).all(...args);
    const open = db.prepare("SELECT assignee_id, COUNT(*) n, SUM(CASE WHEN due_on < ? THEN 1 ELSE 0 END) late FROM tasks WHERE company_id = ? AND status != 'done' GROUP BY assignee_id").all(today, cid);
    const byPerson = Object.fromEntries(open.map((o) => [o.assignee_id ?? 'none', { open: o.n, overdue: o.late ?? 0 }]));
    return {
      today, can_assign_others: canWrite, can_work: canWork,
      members: members(db, cid).map((m) => ({ id: m.id, name: m.name, email: m.email, role: m.role, ...(byPerson[m.id] ?? { open: 0, overdue: 0 }) })),
      unassigned: byPerson.none ?? { open: 0, overdue: 0 },
      tasks: rows.map((r) => present(r, today)),
    };
  }
  if (sub === '/tasks/parse' && method === 'POST') {
    need(canWork);
    const ms = members(db, cid);
    const p = parseQuickAssign(json.text, { members: ms, meId: user.id, tz });
    if (!canWrite && p.assignee_id && p.assignee_id !== user.id) p.understood.push('Only a manager can assign this to someone else; it will be yours.');
    return p;
  }
  if (sub === '/tasks' && method === 'POST') {
    need(canWork);
    const f = readFields(db, cid, json);
    if (!canWrite && f.assignee_id && f.assignee_id !== user.id) throw err(403, 'Your role can create tasks for yourself only.');
    if (!canWrite && !f.assignee_id) f.assignee_id = user.id;
    const tid = id();
    tx(db, () => {
      db.prepare(`INSERT INTO tasks (id, company_id, title, details, assignee_id, created_by, priority, due_on, status, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,'todo',?,?)`).run(tid, cid, f.title, f.details, f.assignee_id, user.id, f.priority, f.due_on, now(), now());
      audit(db, { company: cid, user: user.id, action: 'task.create', target: tid, detail: { assignee: f.assignee_id } });
    });
    return present(get(tid), today);
  }
  const m = sub.match(/^\/tasks\/([0-9a-f-]{36})(\/[a-z]+)?$/);
  if (!m) return undefined;
  const r = get(m[1]);
  const action = m[2] ?? '';
  if (action === '' && method === 'GET') {
    const comments = db.prepare(`SELECT k.id, k.body, k.created_at, u.name AS user FROM task_comments k JOIN users u ON u.id = k.user_id
      WHERE k.task_id = ? ORDER BY k.created_at`).all(r.id);
    return { ...present(r, today), comments_list: comments };
  }
  if (action === '' && method === 'PUT') {
    need(canWrite || (canWork && r.created_by === user.id));
    const f = readFields(db, cid, json, { partial: true });
    if (!canWrite && 'assignee_id' in f && f.assignee_id !== user.id) throw err(403, 'Only a manager can assign tasks to others.');
    if (Number(json.version) !== r.version) throw err(409, 'Someone else changed this task. Reload to see the latest.');
    const keys = Object.keys(f);
    if (!keys.length) return present(r, today);
    tx(db, () => {
      db.prepare(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?, version = version + 1 WHERE id = ?`).run(...keys.map((k) => f[k]), now(), r.id);
      audit(db, { company: cid, user: user.id, action: 'assignee_id' in f && f.assignee_id !== r.assignee_id ? 'task.assign' : 'task.update', target: r.id });
    });
    return present(get(r.id), today);
  }
  if (action === '/status' && method === 'POST') {
    need(canWrite || (canWork && (r.assignee_id === user.id || (!r.assignee_id && r.created_by === user.id))));
    const s = json.status;
    if (!STATUSES.includes(s)) throw err(400, 'Choose a status.');
    if (s === r.status) return present(r, today);
    tx(db, () => {
      db.prepare('UPDATE tasks SET status = ?, done_at = ?, updated_at = ?, version = version + 1 WHERE id = ?').run(s, s === 'done' ? now() : null, now(), r.id);
      audit(db, { company: cid, user: user.id, action: s === 'done' ? 'task.done' : 'task.status', target: r.id, detail: { from: r.status, to: s } });
    });
    return present(get(r.id), today);
  }
  if (action === '/comments' && method === 'POST') {
    need(canWork);
    const body = String(json.body ?? '').trim();
    if (!body || body.length > 2000) throw err(400, 'Write a comment (up to 2000 characters).');
    db.prepare('INSERT INTO task_comments VALUES (?,?,?,?,?,?)').run(id(), r.id, cid, user.id, body, now());
    audit(db, { company: cid, user: user.id, action: 'task.comment', target: r.id });
    return { ok: true };
  }
  return undefined;
}
