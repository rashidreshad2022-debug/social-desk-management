// Home page data for the web edition: every record of the seven sections, in the one shape that
// shared/home.js reads (the Claude edition builds the same shape from its own database). Counting
// happens in the browser, so the overview, the tool cards and the reports always agree.
import { id, now, audit } from './db.mjs';

export const HOME_SCHEMA = `
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), client TEXT NOT NULL,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5), text TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS feedback_company ON feedback(company_id, created_at);
`;

const MANAGE = ['owner', 'admin', 'manager'];
const fail = (status, message) => Object.assign(new Error(message), { status });

export function addFeedback(db, { companyId, user, role, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot record feedback.');
  const client = String(input?.client ?? '').replace(/\s+/g, ' ').trim();
  const text = String(input?.text ?? '').trim();
  const stars = Number(input?.stars);
  if (!client || client.length > 120) throw fail(400, 'Enter the client name (up to 120 characters).');
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw fail(400, 'Choose a rating from 1 to 5.');
  if (text.length > 1000) throw fail(400, 'Keep the feedback under 1000 characters.');
  const fid = id();
  db.prepare('INSERT INTO feedback VALUES (?,?,?,?,?,?,?)').run(fid, companyId, client, stars, text, user.id, now());
  audit(db, { company: companyId, user: user.id, action: 'feedback.create', target: fid });
  return { id: fid };
}

const DOC_STATE = { draft: 'draft', issued: 'open', sent: 'open', accepted: 'done', paid: 'done', void: 'cancelled' };
const TASK_STATE = { awaiting_approval: 'review', completed: 'done', cancelled: 'cancelled' };
const ARTICLE_STATE = { draft: 'draft', ready_for_review: 'review', uncertain: 'review', approved: 'approved', queued: 'approved', completed: 'done', failed: 'open', cancelled: 'cancelled' };
const VIDEO_STATE = { uploaded: 'draft', analysing: 'draft', ready: 'draft', cuts_approved: 'approved', queued: 'approved', rendering: 'approved', rendered: 'done', failed: 'open', interrupted: 'open', cancelled: 'cancelled' };
const DRAFT_ROUTE = { email: ['email', 'email'], post: ['posts', 'posts'], listing: ['marketplace', 'marketplace'] };
const short = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '');

export function homeData(db, { companyId: cid, user, role, gmail, company = {} }) {
  const staff = role === 'staff';
  const manage = MANAGE.includes(role);
  const L = (...p) => `#/c/${cid}/${p.join('/')}`;
  const items = [];

  if (!staff) {
    const pays = {};
    for (const p of db.prepare('SELECT document_id, amount_cents, received_on FROM payments WHERE company_id = ?').all(cid)) (pays[p.document_id] ??= []).push({ cents: p.amount_cents, on: p.received_on });
    for (const d of db.prepare('SELECT id, kind, number, status, client_json, total_cents, until_on, created_at, updated_at, issued_at FROM documents WHERE company_id = ?').all(cid)) {
      const client = JSON.parse(d.client_json || '{}');
      const ps = pays[d.id] ?? [];
      const paid = ps.reduce((a, p) => a + p.cents, 0);
      items.push({ id: d.id, module: 'billing', kind: d.kind, title: `${d.kind === 'quote' ? 'Quote' : 'Invoice'} ${d.number ?? '(draft)'} · ${client.name ?? ''}`, detail: client.contact ?? '',
        link: L('billing', 'doc', d.id), state: DOC_STATE[d.status] ?? 'open', created: d.created_at, updated: d.updated_at,
        done: d.status === 'paid' ? (ps.map((p) => p.on).sort().pop() ?? d.updated_at) : d.status === 'accepted' ? d.updated_at : null,
        due: d.kind === 'invoice' ? d.until_on : null, payments: ps, balance: d.total_cents - paid });
    }
  }
  const tasks = db.prepare(`SELECT t.id, t.title, t.status, t.due_on, t.created_at, t.updated_at, t.completed_at, u.name AS assignee, p.name AS project
      FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN projects p ON p.id = t.project_id WHERE t.company_id = ? AND (? = 0 OR t.assignee_id = ?)`).all(cid, staff ? 1 : 0, user.id);
  for (const t of tasks) {
    items.push({ id: t.id, module: 'team', title: t.title, detail: `${t.assignee ?? ''} ${t.project ?? ''}`, link: L('team', 'task', t.id), state: TASK_STATE[t.status] ?? 'open',
      created: t.created_at, updated: t.updated_at, done: t.status === 'completed' ? (t.completed_at ?? t.updated_at) : null, due: t.due_on, assignee: t.assignee });
  }
  if (!staff) {
    for (const a of db.prepare('SELECT id, title, status, created_at, updated_at FROM articles WHERE company_id = ?').all(cid)) {
      items.push({ id: a.id, module: 'website', title: a.title, link: L('website', 'article', a.id), state: ARTICLE_STATE[a.status] ?? 'open', raw: a.status,
        created: a.created_at, updated: a.updated_at, done: a.status === 'completed' ? a.updated_at : null });
    }
    for (const d of db.prepare('SELECT id, module, title, status, data_json, done_json, created_at, updated_at FROM drafts WHERE company_id = ?').all(cid)) {
      const [module, route] = DRAFT_ROUTE[d.module] ?? [];
      if (!module) continue;
      const dn = d.done_json ? JSON.parse(d.done_json) : null;
      items.push({ id: d.id, module, title: d.title || '(untitled)', detail: d.data_json, link: L(route, 'item', d.id), state: { ready_for_review: 'review' }[d.status] ?? d.status,
        created: d.created_at, updated: d.updated_at, done: d.status === 'done' ? (dn?.at ?? d.updated_at) : null, sold: !!dn?.sold_at });
    }
    for (const v of db.prepare('SELECT id, name, status, cuts_json, created_at, updated_at FROM videos WHERE company_id = ?').all(cid)) {
      const waiting = v.status === 'ready' && v.cuts_json !== '[]';
      items.push({ id: v.id, module: 'video', title: v.name, link: L('video', 'item', v.id), state: waiting ? 'review' : VIDEO_STATE[v.status] ?? 'open',
        created: v.created_at, updated: v.updated_at, done: v.status === 'rendered' ? v.updated_at : null });
    }
  }

  // The person's latest report on each open task: "partly done" or "could not do it" needs the manager.
  const reports = manage ? db.prepare(`SELECT e.task_id, e.kind, e.text, e.created_at, u.name FROM task_events e JOIN users u ON u.id = e.user_id
      WHERE e.company_id = ? AND e.created_at = (SELECT MAX(created_at) FROM task_events x WHERE x.task_id = e.task_id AND x.kind NOT IN ('file','voice'))`).all(cid) : [];
  const NAMES = { billing: 'Quotes & Invoices', team: 'Team Work Center', website: 'Website Content', email: 'Email Desk', posts: 'Posts & Scheduling', marketplace: 'Marketplace', video: 'Video Editing' };
  const approvals = manage ? items.filter((it) => it.state === 'review' || (it.module === 'billing' && it.state === 'draft'))
    .map((it) => ({ title: it.module === 'billing' ? `${it.title.replace(' (draft)', ' draft')}` : it.title, link: it.link, at: it.updated,
      meta: `${NAMES[it.module]} · ${it.module === 'billing' ? 'not issued yet' : it.module === 'team' ? `sent by ${it.assignee ?? 'staff'}` : it.raw === 'uncertain' ? 'check whether it was published' : it.module === 'video' ? 'cut list to approve' : 'ready for review'} · ${short(it.updated)}` }))
    .concat(reports.filter((r) => ['partial', 'failed'].includes(r.kind)).map((r) => {
      const it = items.find((x) => x.id === r.task_id && ['open'].includes(x.state));
      return it && { title: it.title, link: it.link, at: r.created_at, meta: `Team Work Center · ${r.name}: ${r.kind === 'partial' ? 'partly done' : 'could not do it'}${r.text ? ` — ${r.text.slice(0, 80)}` : ''} · ${short(r.created_at)}` };
    }).filter(Boolean))
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')) : [];

  const activity = manage ? db.prepare(`SELECT a.action, a.target, a.created_at AS at, u.name AS who FROM audit_events a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.company_id = ? AND a.action NOT IN ('login', 'document.download') ORDER BY a.created_at DESC LIMIT 50`).all(cid) : [];
  const feedback = db.prepare('SELECT client, stars, text, created_at AS at FROM feedback WHERE company_id = ? ORDER BY created_at DESC LIMIT 50').all(cid);
  const sites = staff ? [] : db.prepare('SELECT name FROM sites WHERE company_id = ? AND disconnected_at IS NULL').all(cid).map((s) => s.name);
  for (const it of items) { delete it.raw; delete it.assignee; }
  return { company: { name: company.legal_name ?? '', owner: company.owner_name ?? '', phone: company.phone ?? '', email: company.email ?? '', contact: company.contact ?? '', address: company.address ?? '', has_logo: !!company.logo_png },
    items, approvals, activity, feedback, connections: { gmail: manage ? gmail : { connected: false }, sites } };
}
