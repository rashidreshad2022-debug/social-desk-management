// Home page reporting: real counts only, from records the app already keeps (documents, payments,
// sorted email, and the audit trail). Nothing is estimated or filled in.
import { todayIn } from './emailquery.mjs';

export const FIRST_YEAR = 2016;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
function addDays(s, n) { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const monthStart = (y, m) => { const d = new Date(Date.UTC(y, m - 1, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`; };

// Buckets are [from, to) local dates in the company's time zone.
export function buckets(period, year, today) {
  const [ty, tm] = today.split('-').map(Number);
  if (period === 'week') {
    const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    const start = addDays(today, -dow);
    return Array.from({ length: 8 }, (_, i) => {
      const from = addDays(start, (i - 7) * 7);
      const [, m, d] = from.split('-').map(Number);
      return { label: `${MON[m - 1]} ${d}`, from, to: addDays(from, 7) };
    });
  }
  if (period === 'month') {
    return Array.from({ length: 12 }, (_, i) => {
      const from = monthStart(ty, tm - 11 + i);
      const [y, m] = from.split('-').map(Number);
      return { label: m === 1 || i === 0 ? `${MON[m - 1]} ${String(y).slice(2)}` : MON[m - 1], from, to: monthStart(y, m + 1) };
    });
  }
  if (period === 'year') return MON.map((label, i) => ({ label, from: monthStart(year, i + 1), to: monthStart(year, i + 2) }));
  return Array.from({ length: ty - FIRST_YEAR + 1 }, (_, i) => ({ label: String(FIRST_YEAR + i), from: `${FIRST_YEAR + i}-01-01`, to: `${FIRST_YEAR + i + 1}-01-01` }));
}

const LABELS = {
  'quote.create': 'Quote drafted', 'invoice.create': 'Invoice drafted', 'quote.issue': 'Quote issued', 'invoice.issue': 'Invoice issued',
  'quote.sent': 'Quote marked sent', 'invoice.sent': 'Invoice marked sent', 'quote.accepted': 'Quote accepted', 'invoice.paid': 'Invoice marked paid',
  'quote.void': 'Quote voided', 'invoice.void': 'Invoice voided', 'invoice.payment_recorded': 'Payment recorded',
  'email.send': 'Email sent', 'email.trash': 'Emails deleted', 'email.save_draft': 'Email saved to Gmail drafts', 'email.sort': 'Inbox sorted', 'email.mailbox_connect': 'Mailbox connected',
  'email.mailbox_disconnect': 'Mailbox disconnected', 'company.update': 'Company profile updated', 'company.logo': 'Logo updated',
  'post.create': 'Post drafted', 'post.approve': 'Post approved', 'post.done': 'Post published',
  'task.create': 'Task assigned', 'task.assign': 'Task reassigned', 'task.done': 'Task completed', 'task.status': 'Task status changed', 'task.comment': 'Comment on a task',
  'invitation.accept': 'Team member joined', 'workspace.activate': 'Workspace activated', 'company.create': 'Company added',
};
const MODULE_OF = (a) => (a.startsWith('quote.') || a.startsWith('invoice.') ? 'billing' : a.startsWith('email.') ? 'email' : a.startsWith('task.') ? 'team' : a.startsWith('post.') ? 'posts' : 'settings');

export function overview(db, company, { period = 'month', year } = {}) {
  const tz = company.timezone || 'America/Toronto';
  const today = todayIn(tz);
  const thisYear = Number(today.slice(0, 4));
  if (!['week', 'month', 'year', 'all'].includes(period)) period = 'month';
  year = Math.min(Math.max(Number(year) || thisYear, FIRST_YEAR), thisYear);
  const bs = buckets(period, year, today);
  const from = bs[0].from;
  const to = bs.at(-1).to;
  // Totals cover the period the person picked: this week, this month, the chosen year, or all years.
  const tFrom = period === 'week' || period === 'month' ? bs.at(-1).from : from;
  const local = (iso) => todayIn(tz, new Date(iso));
  const slack = (d, n) => `${addDays(d, n)}T00:00:00Z`; // widen by a day, then bucket by local date

  const events = db.prepare(`SELECT action, created_at FROM audit_events WHERE company_id = ? AND outcome = 'ok' AND created_at >= ? AND created_at < ?`)
    .all(company.id, slack(from, -1), slack(to, 1)).map((e) => ({ ...e, day: local(e.created_at) })).filter((e) => e.day >= from && e.day < to);
  const pays = db.prepare('SELECT amount_cents, received_on FROM payments WHERE company_id = ? AND received_on >= ? AND received_on < ?').all(company.id, from, to);
  const sorted = db.prepare('SELECT created_at FROM email_items WHERE company_id = ? AND created_at >= ? AND created_at < ?')
    .all(company.id, slack(from, -1), slack(to, 1)).map((e) => local(e.created_at)).filter((d) => d >= from && d < to);

  const inT = (d) => d >= tFrom && d < to;
  const count = (acts) => events.filter((e) => acts.includes(e.action) && inT(e.day)).length;
  const totals = {
    quotes_issued: count(['quote.issue']),
    invoices_issued: count(['invoice.issue']),
    payments_cents: pays.filter((p) => inT(p.received_on)).reduce((a, p) => a + p.amount_cents, 0),
    emails_sorted: sorted.filter(inT).length,
    emails_sent: count(['email.send']),
    tasks_done: count(['task.done']),
  };
  const DONE = ['quote.issue', 'invoice.issue', 'invoice.payment_recorded', 'email.send', 'task.done'];
  const series = bs.map((b) => {
    const e = events.filter((x) => x.day >= b.from && x.day < b.to && DONE.includes(x.action));
    return { label: b.label, from: b.from, billing: e.filter((x) => MODULE_OF(x.action) === 'billing').length, email: e.filter((x) => x.action === 'email.send').length, team: e.filter((x) => x.action === 'task.done').length };
  });
  const recent = db.prepare(`SELECT a.action, a.created_at, u.name AS user FROM audit_events a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.company_id = ? AND a.outcome = 'ok' ORDER BY a.created_at DESC LIMIT 60`).all(company.id)
    .filter((a) => LABELS[a.action]).slice(0, 10).map((a) => ({ label: LABELS[a.action], module: MODULE_OF(a.action), at: a.created_at, user: a.user }));
  const waiting = Object.fromEntries(['urgent', 'later', 'info'].map((c) => [c, db.prepare(`SELECT COUNT(*) n FROM email_items i JOIN mailboxes m ON m.id = i.mailbox_id
    WHERE i.company_id = ? AND i.state = 'open' AND i.category = ? AND m.status != 'disconnected'`).get(company.id, c).n]));
  const tasks = db.prepare("SELECT COUNT(*) open, SUM(CASE WHEN due_on < ? THEN 1 ELSE 0 END) overdue FROM tasks WHERE company_id = ? AND status != 'done'").get(today, company.id);
  return { tasks_open: { open: tasks.open, overdue: tasks.overdue ?? 0 }, period, year, first_year: FIRST_YEAR, this_year: thisYear, range: { from: tFrom, to }, totals, series, recent, email_waiting: waiting };
}
