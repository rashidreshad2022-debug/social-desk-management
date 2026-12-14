import { createHash } from 'node:crypto';
import { id, now, tx, audit } from './db.mjs';

// Email Desk, Posts & Scheduling and Marketplace share one approval workflow:
// draft → ready_for_review → approved → done (by hand, or later by a connected account) / cancelled.
// The approval is bound to a digest of the exact content; any edit cancels it.
// Until a customer's own Gmail / Buffer is connected and tested, "done" means the person did it
// themselves (sent from their mail app, posted in the platform) and recorded it. Nothing claims delivery.
export const DRAFTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id),
  module TEXT NOT NULL CHECK (module IN ('email','post','listing')),
  data_json TEXT NOT NULL, title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','ready_for_review','approved','done','cancelled')),
  scheduled_for TEXT, approval_json TEXT, done_json TEXT,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS drafts_company ON drafts(company_id, module, status);
`;

export const CHANNELS = ['Facebook Page', 'Instagram', 'LinkedIn', 'X', 'TikTok', 'YouTube Shorts', 'Threads', 'Pinterest', 'Google Business Profile', 'Bluesky', 'Mastodon'];
export const CONDITIONS = ['New', 'Used - like new', 'Used - good', 'Used - fair', 'For parts'];
const MANAGE = ['owner', 'admin', 'manager'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max, what, required = false) => {
  const s = String(v ?? '').trim();
  if ((required && !s) || s.length > max) throw fail(400, `Enter ${what} (max ${max} characters).`);
  return s;
};
const emails = (v, what, required = false) => {
  const list = String(v ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  if (required && !list.length) throw fail(400, `Enter at least one ${what} address.`);
  if (list.length > 50) throw fail(400, `Too many ${what} addresses.`);
  for (const e of list) if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e)) throw fail(400, `${e} is not an email address.`);
  return list;
};

function validTimeZone(tz) {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
}

// Converts a local wall-clock time in a zone (DST-aware) to a UTC ISO string. Refuses times that do
// not exist (spring-forward gap) and asks to pick one of two (fall-back overlap).
export function zonedToUtc(local, tz) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) throw fail(400, 'Choose the date and time.');
  if (!validTimeZone(tz)) throw fail(400, 'Choose a valid time zone.');
  const [d, t] = local.split('T');
  const want = `${d} ${t}`;
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const show = (ms) => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
  const guess = Date.parse(`${local}:00Z`);
  const hits = [];
  for (let off = -14 * 60; off <= 14 * 60; off += 15) {
    const ms = guess - off * 60_000;
    if (show(ms) === want && !hits.includes(ms)) hits.push(ms);
  }
  if (!hits.length) throw fail(400, `${local.replace('T', ' ')} does not exist in ${tz} (the clocks jump forward). Pick another time.`);
  hits.sort((a, b) => a - b);
  return { utc: new Date(hits[0]).toISOString(), ambiguous: hits.length > 1 };
}

const SPECS = {
  email: (d) => {
    const to = emails(d.to, 'recipient', true);
    return { data: { from_note: str(d.from_note, 200, 'the sending address'), to, cc: emails(d.cc, 'cc'), bcc: emails(d.bcc, 'bcc'),
      subject: str(d.subject, 300, 'a subject', true), body: str(d.body, 50000, 'the message', true), in_reply_to: str(d.in_reply_to, 300, 'the original message reference') }, title: str(d.subject, 300, 'a subject', true) };
  },
  post: (d) => {
    const channels = (Array.isArray(d.channels) ? d.channels : []).filter((c) => CHANNELS.includes(c));
    if (!channels.length) throw fail(400, 'Choose at least one channel.');
    const text = str(d.text, 5000, 'the post text', true);
    if (channels.includes('X') && [...text].length > 280) throw fail(400, 'X allows 280 characters. Shorten the text or remove X.');
    const tz = str(d.timezone || 'America/Toronto', 60, 'a time zone');
    let when = null;
    if (d.scheduled_local) when = zonedToUtc(d.scheduled_local, tz);
    return { data: { channels, text, hashtags: str(d.hashtags, 500, 'hashtags'), image_brief: str(d.image_brief, 1000, 'an image brief'), campaign: str(d.campaign, 120, 'a campaign name'),
      timezone: tz, scheduled_local: when ? d.scheduled_local : null, ambiguous_time: when?.ambiguous ?? false, paid_ad: d.paid_ad === true }, title: text.slice(0, 80), scheduled_for: when?.utc ?? null };
  },
  listing: (d) => {
    const price = String(d.price ?? '').trim();
    if (price && !/^\d{1,7}(\.\d{2})?$/.test(price)) throw fail(400, 'Enter the price in dollars, e.g. 120 or 120.00.');
    const condition = d.condition && CONDITIONS.includes(d.condition) ? d.condition : '';
    return { data: { title: str(d.title, 100, 'a listing title', true), price, condition, category: str(d.category, 80, 'a category'), description: str(d.description, 5000, 'a description', true),
      defects: str(d.defects, 1000, 'known defects'), pickup: str(d.pickup, 300, 'pickup details'), delivery: str(d.delivery, 300, 'delivery details'),
      quantity: str(d.quantity, 10, 'a quantity') }, title: str(d.title, 100, 'a listing title', true) };
  },
};

export const digest = (row) => createHash('sha256').update(`${row.module}|${row.data_json}|${row.scheduled_for ?? ''}`).digest('hex');

export function create(db, { companyId, user, role, module, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot create drafts here.');
  if (!SPECS[module]) throw fail(400, 'Unknown module.');
  const v = SPECS[module](input ?? {});
  const did = id();
  db.prepare(`INSERT INTO drafts (id, company_id, module, data_json, title, status, scheduled_for, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'draft',?,?,?,?)`)
    .run(did, companyId, module, JSON.stringify(v.data), v.title, v.scheduled_for ?? null, user.id, now(), now());
  audit(db, { company: companyId, user: user.id, action: `${module}.create`, target: did });
  return did;
}

export function get(db, companyId, module, draftId) {
  const r = db.prepare('SELECT * FROM drafts WHERE id = ? AND company_id = ? AND module = ?').get(String(draftId), companyId, module);
  if (!r) throw fail(404, 'Not found.');
  return r;
}

export function present(db, r) {
  const ap = r.approval_json ? JSON.parse(r.approval_json) : null;
  return {
    id: r.id, module: r.module, title: r.title, status: r.status, data: JSON.parse(r.data_json), scheduled_for: r.scheduled_for,
    approval: ap && { by: ap.by_name, at: ap.at }, done: r.done_json ? JSON.parse(r.done_json) : null,
    author: db.prepare('SELECT name FROM users WHERE id = ?').get(r.created_by)?.name, created_at: r.created_at, updated_at: r.updated_at, version: r.version,
  };
}

export function list(db, companyId, module, { status = '', q = '' } = {}) {
  const like = `%${String(q).slice(0, 100).replace(/[%_]/g, '')}%`;
  return db.prepare(`SELECT * FROM drafts WHERE company_id = ? AND module = ? AND (? = '' OR status = ?) AND (title LIKE ? OR data_json LIKE ?)
    ORDER BY CASE WHEN scheduled_for IS NULL THEN 1 ELSE 0 END, scheduled_for, updated_at DESC LIMIT 300`)
    .all(companyId, module, status, status, like, like).map((r) => present(db, r));
}

export function update(db, { companyId, user, role, module, draftId, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot edit drafts here.');
  return tx(db, () => {
    const r = get(db, companyId, module, draftId);
    if (!['draft', 'ready_for_review', 'approved'].includes(r.status)) throw fail(409, `This item is ${r.status.replace(/_/g, ' ')}.`);
    if (Number(input?.version) !== r.version) throw fail(409, 'This item changed meanwhile. Reload it.');
    const v = SPECS[module](input ?? {});
    db.prepare(`UPDATE drafts SET data_json=?, title=?, scheduled_for=?, status='draft', approval_json=NULL, updated_at=?, version=version+1 WHERE id=?`)
      .run(JSON.stringify(v.data), v.title, v.scheduled_for ?? null, now(), r.id);
    audit(db, { company: companyId, user: user.id, action: `${module}.update`, target: r.id, detail: r.approval_json ? { approval: 'cancelled by edit' } : null });
  });
}

export function step(db, { companyId, user, role, module, draftId, action, version, done }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot do this.');
  return tx(db, () => {
    const r = get(db, companyId, module, draftId);
    if (Number(version) !== r.version) throw fail(409, 'This item changed meanwhile. Reload it.');
    const set = (status, extra = {}) => {
      db.prepare(`UPDATE drafts SET status=?, approval_json=COALESCE(?, approval_json), done_json=COALESCE(?, done_json), updated_at=?, version=version+1 WHERE id=?`)
        .run(status, extra.approval ?? null, extra.done ?? null, now(), r.id);
      audit(db, { company: companyId, user: user.id, action: `${module}.${action}`, target: r.id });
    };
    if (action === 'review') { if (r.status !== 'draft') throw fail(409, 'Only a draft can go to review.'); return set('ready_for_review'); }
    if (action === 'approve') {
      if (r.status !== 'ready_for_review') throw fail(409, 'Approve only an item that is ready for review.');
      return set('approved', { approval: JSON.stringify({ by: user.id, by_name: user.name, at: now(), digest: digest(r) }) });
    }
    if (action === 'done') {
      if (r.status !== 'approved') throw fail(409, 'Only an approved item can be marked done.');
      const ap = JSON.parse(r.approval_json ?? 'null');
      if (!ap || ap.digest !== digest(r)) throw fail(409, 'The approval does not match this content. Review it again.');
      const how = { email: 'sent_by_hand', post: 'posted_by_hand', listing: 'listed_by_hand' }[module];
      let url = String(done?.url ?? '').trim();
      if (url && !/^https:\/\/[^\s]+$/.test(url)) throw fail(400, 'Use the https:// link of the live post or listing, or leave it empty.');
      return set('done', { done: JSON.stringify({ how, url: url || null, note: str(done?.note, 300, 'a note'), by: user.name, at: now() }) });
    }
    if (action === 'cancel') { if (['done', 'cancelled'].includes(r.status)) throw fail(409, 'This item is closed.'); return set('cancelled'); }
    if (action === 'sold') {
      if (module !== 'listing' || r.status !== 'done') throw fail(409, 'Only a listed item can be marked sold.');
      const dn = JSON.parse(r.done_json ?? '{}');
      return set('done', { done: JSON.stringify({ ...dn, sold_at: now(), sold_by: user.name }) });
    }
    throw fail(400, 'Unknown action.');
  });
}
