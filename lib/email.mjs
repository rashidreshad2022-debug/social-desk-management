// Email Desk: customer-owned Gmail mailboxes, Smart Finder, daily sorting with prepared replies,
// Write with AI, and sending only after a person presses Send (that press is the approval).
import { createHash, randomBytes } from 'node:crypto';
import { id, now, tx, audit } from './db.mjs';
import { seal, open } from './secrets.mjs';
import * as gmail from './gmail.mjs';
import { parseFinder, finderIntent, spokenEmails, todayIn, pickSender, recipientName } from './emailquery.mjs';
import { classify, summarize, templateReply, templateCompose } from './triage.mjs';
import { aiReady, aiReply, aiCompose } from './ai.mjs';

const WRITE = ['owner', 'admin', 'manager'];
const ADMIN = ['owner', 'admin'];
const DRAFTERS = ['owner', 'admin', 'manager', 'staff'];
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
const hash = (s) => createHash('sha256').update(String(s)).digest('hex');
const err = (status, message) => Object.assign(new Error(message), { status });
const companyName = (c) => c.trading_name || c.legal_name;

function mailboxRow(db, companyId, mailboxId) {
  const m = db.prepare("SELECT * FROM mailboxes WHERE id = ? AND company_id = ? AND status != 'disconnected'").get(String(mailboxId), companyId);
  if (!m) throw err(404, 'Mailbox not found.');
  return m;
}

function mailboxClient(db, env, m) {
  if (!m.token_enc) throw err(409, 'Reconnect this mailbox.');
  const tokens = open(env.secret, m.token_enc);
  return gmail.client(env.gmail, tokens, (t) => db.prepare('UPDATE mailboxes SET token_enc = ? WHERE id = ?').run(seal(env.secret, t), m.id));
}

function markProblem(db, m, e) {
  if (e.reconnect) db.prepare("UPDATE mailboxes SET status = 'needs_reconnect', last_error = ? WHERE id = ?").run(e.message, m.id);
  else db.prepare('UPDATE mailboxes SET last_error = ? WHERE id = ?').run(e.message, m.id);
}

const presentMailbox = (db, m) => ({
  id: m.id, label: m.label, address: m.address, provider: m.provider, status: m.status, last_sync_at: m.last_sync_at, last_error: m.last_error,
  counts: Object.fromEntries(['urgent', 'later', 'info'].map((c) => [c, db.prepare("SELECT COUNT(*) n FROM email_items WHERE mailbox_id = ? AND state = 'open' AND category = ?").get(m.id, c).n])),
});

const presentItem = (r, m) => ({
  id: r.id, mailbox_id: r.mailbox_id, mailbox: m?.label ?? '', mailbox_address: m?.address ?? '', from_name: r.from_name, from_addr: r.from_addr,
  subject: r.subject, snippet: r.snippet, body: r.body_text, received_at: r.received_at, category: r.category, kind: r.kind, summary: r.summary,
  draft_subject: r.draft_subject, draft_body: r.draft_body, draft_source: r.draft_source, state: r.state,
  open_url: m ? gmail.openInGmail(m.address, r.thread_id) : null,
});

async function draftFor(env, company, msg) {
  if (aiReady(env.ai) && env.aiBudget.left-- > 0) {
    try { return await aiReply(env.ai, { fromName: msg.from_name, subject: msg.subject, text: msg.body_text, companyName: companyName(company) }); } catch { /* falls back below */ }
  }
  return templateReply({ fromName: msg.from_name, subject: msg.subject, companyName: companyName(company) });
}

// Reads new inbox mail since the last run, sorts it and prepares replies. Never sends anything.
export async function syncMailbox(db, env, company, m) {
  const c = mailboxClient(db, env, m);
  const since = m.last_sync_at ? `after:${Math.floor(Date.parse(m.last_sync_at) / 1000) - 3600}` : 'newer_than:2d';
  let added = 0;
  try {
    const list = await c.list(`in:inbox ${since}`, 40);
    const budget = { left: 20 };
    for (const { id: mid } of list) {
      if (db.prepare('SELECT 1 FROM email_items WHERE mailbox_id = ? AND message_id = ?').get(m.id, mid)) continue;
      const msg = await c.message(mid, 'full');
      const from = gmail.parseAddress(gmail.header(msg, 'From'));
      if (from.addr === m.address.toLowerCase()) continue; // own sent mail in a thread
      const row = {
        message_id: msg.id, thread_id: msg.threadId, rfc_message_id: gmail.header(msg, 'Message-ID') || null,
        from_name: from.name.slice(0, 200), from_addr: from.addr.slice(0, 320), subject: gmail.header(msg, 'Subject').slice(0, 500),
        snippet: String(msg.snippet ?? '').slice(0, 500), body_text: gmail.bodyText(msg).slice(0, 20000),
        received_at: new Date(Number(msg.internalDate) || Date.now()).toISOString(),
      };
      const k = classify({ fromAddr: row.from_addr, subject: row.subject, text: row.body_text, labels: msg.labelIds ?? [], listUnsubscribe: gmail.header(msg, 'List-Unsubscribe'), precedence: gmail.header(msg, 'Precedence') });
      const summary = summarize({ fromName: row.from_name, subject: row.subject, text: row.body_text, kind: k.kind });
      const d = k.category === 'info' ? null : await draftFor({ ...env, aiBudget: budget }, company, row);
      db.prepare(`INSERT OR IGNORE INTO email_items (id, company_id, mailbox_id, message_id, thread_id, rfc_message_id, from_name, from_addr, subject, snippet, body_text, received_at,
        category, kind, summary, draft_subject, draft_body, draft_source, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?)`)
        .run(id(), company.id, m.id, row.message_id, row.thread_id, row.rfc_message_id, row.from_name, row.from_addr, row.subject, row.snippet, row.body_text, row.received_at,
          k.category, k.kind, summary, d?.subject ?? null, d?.body ?? null, d?.source ?? null, now(), now());
      added++;
    }
    db.prepare("UPDATE mailboxes SET last_sync_at = ?, last_error = NULL, status = 'connected' WHERE id = ?").run(now(), m.id);
    audit(db, { company: company.id, action: 'email.sort', target: m.id, detail: { added } });
    return added;
  } catch (e) {
    markProblem(db, m, e);
    throw e;
  }
}

// Runs once a day per mailbox, after 7:00 in the company's time zone. Started by server.mjs.
export async function dailySort(db, env) {
  if (!env.secret) return;
  const rows = db.prepare(`SELECT m.*, c.timezone FROM mailboxes m JOIN companies c ON c.id = m.company_id JOIN workspaces w ON w.id = c.workspace_id
    WHERE m.status = 'connected' AND w.licence_status = 'active'`).all();
  for (const m of rows) {
    const tz = m.timezone || 'America/Toronto';
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    if (hour < 7 || (m.last_sync_at && todayIn(tz, new Date(m.last_sync_at)) === todayIn(tz))) continue;
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(m.company_id);
    await syncMailbox(db, env, company, m).catch(() => {});
  }
}

// ---- OAuth ------------------------------------------------------------------------------------
export const redirectUri = (base) => `${base}/oauth/google/callback`;

export async function oauthCallback(db, env, { base, code, state, error }) {
  const s = state && db.prepare('SELECT * FROM oauth_states WHERE state_hash = ?').get(hash(state));
  if (!s || s.used_at || Date.parse(s.expires_at) < Date.now()) return { companyId: null, message: 'This connection link expired. Start again from Email Desk.' };
  db.prepare('UPDATE oauth_states SET used_at = ? WHERE state_hash = ?').run(now(), s.state_hash);
  if (error || !code) return { companyId: s.company_id, message: 'The mailbox was not connected.' };
  const role = db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').get(s.user_id, s.company_id)?.role;
  if (!ADMIN.includes(role)) return { companyId: s.company_id, message: 'Your role cannot connect mailboxes.' };
  try {
    const tokens = await gmail.exchangeCode(env.gmail, { code, redirectUri: redirectUri(base) });
    if (!tokens.refresh_token) return { companyId: s.company_id, message: 'Google did not grant lasting access. Try again and allow access.' };
    const profile = await gmail.client(env.gmail, tokens).profile();
    const address = String(profile.emailAddress ?? '').toLowerCase();
    if (!EMAIL_RE.test(address)) throw new Error('No address');
    tx(db, () => {
      const old = db.prepare("SELECT id FROM mailboxes WHERE company_id = ? AND address = ? AND status != 'disconnected'").get(s.company_id, address);
      if (old) db.prepare("UPDATE mailboxes SET token_enc = ?, status = 'connected', last_error = NULL WHERE id = ?").run(seal(env.secret, tokens), old.id);
      else db.prepare('INSERT INTO mailboxes (id, company_id, provider, address, label, token_enc, status, connected_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id(), s.company_id, 'gmail', address, s.label || address, seal(env.secret, tokens), 'connected', s.user_id, now());
      audit(db, { company: s.company_id, user: s.user_id, action: 'email.mailbox_connect', detail: { address } });
    });
    return { companyId: s.company_id, message: `Connected ${address}.`, ok: true };
  } catch (e) {
    return { companyId: s.company_id, message: e.status === 503 ? e.message : 'Google did not complete the connection. Try again.' };
  }
}

// ---- HTTP routes under /api/companies/<id>/email --------------------------------------------
export async function handleEmail({ db, env, user, company, sub, method, json, url, base }) {
  const need = (roles) => { if (!roles.includes(company.role)) throw err(403, 'Your role does not allow this.'); };
  const cid = company.id;
  const tz = company.timezone || 'America/Toronto';
  const boxes = () => db.prepare("SELECT * FROM mailboxes WHERE company_id = ? AND status != 'disconnected' ORDER BY created_at").all(cid);

  if (sub === '/email' && method === 'GET') {
    const list = boxes().map((m) => presentMailbox(db, m));
    const sum = (k) => list.reduce((a, m) => a + m.counts[k], 0);
    return { gmail_ready: gmail.gmailReady(env.gmail) && !!env.secret, ai_ready: aiReady(env.ai), mailboxes: list, counts: { urgent: sum('urgent'), later: sum('later'), info: sum('info') } };
  }
  if (sub === '/email/connect' && method === 'POST') {
    need(ADMIN);
    if (!gmail.gmailReady(env.gmail) || !env.secret) throw err(503, 'Gmail connection is not set up on this server yet (the server owner adds Google sign-in keys and SD_SECRET_KEY).');
    const label = String(json.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const state = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO oauth_states VALUES (?,?,?,?,?,?,NULL)').run(hash(state), user.id, cid, label, now(), new Date(Date.now() + 10 * 60_000).toISOString());
    const hint = EMAIL_RE.test(String(json.login_hint ?? '')) ? json.login_hint : undefined;
    return { url: gmail.authorizeUrl(env.gmail, { redirectUri: redirectUri(base), state, loginHint: hint }) };
  }
  const mb = sub.match(/^\/email\/mailboxes\/([0-9a-f-]{36})$/);
  if (mb && method === 'PUT') {
    need(ADMIN);
    const m = mailboxRow(db, cid, mb[1]);
    const label = String(json.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!label) throw err(400, 'Enter a name for this mailbox.');
    db.prepare('UPDATE mailboxes SET label = ? WHERE id = ?').run(label, m.id);
    return { ok: true };
  }
  if (mb && method === 'DELETE') {
    need(ADMIN);
    const m = mailboxRow(db, cid, mb[1]);
    try { if (m.token_enc && env.secret) await gmail.client(env.gmail, open(env.secret, m.token_enc)).revoke(); } catch { /* still disconnect locally */ }
    tx(db, () => {
      db.prepare("UPDATE mailboxes SET status = 'disconnected', token_enc = NULL WHERE id = ?").run(m.id);
      db.prepare('DELETE FROM email_items WHERE mailbox_id = ?').run(m.id);
      audit(db, { company: cid, user: user.id, action: 'email.mailbox_disconnect', detail: { address: m.address } });
    });
    return { ok: true };
  }
  if (sub === '/email/sync' && method === 'POST') {
    need(DRAFTERS);
    const list = json.mailbox_id && json.mailbox_id !== 'all' ? [mailboxRow(db, cid, json.mailbox_id)] : boxes().filter((m) => m.status === 'connected');
    const results = [];
    for (const m of list) {
      try { results.push({ mailbox: m.label, added: await syncMailbox(db, env, company, m) }); } catch (e) { results.push({ mailbox: m.label, error: e.message }); }
    }
    return { results };
  }
  if (sub === '/email/items' && method === 'GET') {
    const mailbox = url.searchParams.get('mailbox') || 'all';
    const category = url.searchParams.get('category') || '';
    const byId = Object.fromEntries(boxes().map((m) => [m.id, m]));
    const rows = db.prepare(`SELECT * FROM email_items WHERE company_id = ? AND state = 'open' ${mailbox !== 'all' ? 'AND mailbox_id = ?' : ''} ${category ? 'AND category = ?' : ''}
      ORDER BY received_at DESC LIMIT 200`).all(cid, ...(mailbox !== 'all' ? [mailbox] : []), ...(category ? [category] : []));
    return rows.filter((r) => byId[r.mailbox_id]).map((r) => presentItem(r, byId[r.mailbox_id]));
  }
  const it = sub.match(/^\/email\/items\/([0-9a-f-]{36})(\/[a-z]+)?$/);
  if (it) {
    const r = db.prepare('SELECT * FROM email_items WHERE id = ? AND company_id = ?').get(it[1], cid);
    if (!r) throw err(404, 'Email not found.');
    const m = mailboxRow(db, cid, r.mailbox_id);
    const action = it[2] ?? '';
    if (action === '' && method === 'GET') return presentItem(r, m);
    need(DRAFTERS);
    if (action === '' && method === 'PUT') {
      db.prepare('UPDATE email_items SET draft_subject = ?, draft_body = ?, draft_source = ?, updated_at = ? WHERE id = ?')
        .run(String(json.draft_subject ?? '').slice(0, 300), String(json.draft_body ?? '').slice(0, 20000), 'edited', now(), r.id);
      return { ok: true };
    }
    if (action === '/done' && method === 'POST') {
      db.prepare("UPDATE email_items SET state = 'done', updated_at = ? WHERE id = ?").run(now(), r.id);
      return { ok: true };
    }
    if (action === '/redraft' && method === 'POST') {
      const d = await draftFor({ ...env, aiBudget: { left: 1 } }, company, r);
      db.prepare('UPDATE email_items SET draft_subject = ?, draft_body = ?, draft_source = ?, updated_at = ? WHERE id = ?').run(d.subject, d.body, d.source, now(), r.id);
      return { draft_subject: d.subject, draft_body: d.body, draft_source: d.source };
    }
  }
  if (sub === '/email/find' && method === 'POST') {
    const raw = String(json.text ?? '').trim();
    if (!raw) throw err(400, 'Type or say what you are looking for.');
    // "delete all emails from …" finds them first; nothing is deleted until the person confirms.
    const { intent, text } = finderIntent(raw);
    const parsed = parseFinder(text, { tz });
    if (!parsed.query) throw err(400, 'Add a name, a date or a few words from the email.');
    const list = json.mailbox_id && json.mailbox_id !== 'all' ? [mailboxRow(db, cid, json.mailbox_id)] : boxes().filter((m) => m.status === 'connected');
    if (!list.length) throw err(409, 'Connect a mailbox first.');
    const results = [];
    const problems = [];
    for (const m of list) {
      try {
        const c = mailboxClient(db, env, m);
        for (const { id: mid } of await c.list(parsed.query, intent === 'delete' ? 50 : 15)) {
          const msg = await c.message(mid, 'metadata');
          const from = gmail.parseAddress(gmail.header(msg, 'From'));
          results.push({ id: msg.id, mailbox_id: m.id, mailbox: m.label, mailbox_address: m.address, from_name: from.name, from_addr: from.addr, subject: gmail.header(msg, 'Subject'),
            snippet: msg.snippet ?? '', received_at: new Date(Number(msg.internalDate) || 0).toISOString(), open_url: gmail.openInGmail(m.address, msg.threadId) });
        }
      } catch (e) { markProblem(db, m, e); problems.push(`${m.label}: ${e.message}`); }
    }
    results.sort((a, b) => b.received_at.localeCompare(a.received_at));
    return { intent, can_delete: WRITE.includes(company.role), understood: parsed.chips, query: parsed.query, results: results.slice(0, intent === 'delete' ? 200 : 40), problems };
  }
  if (sub === '/email/trash' && method === 'POST') {
    // Only after the person confirmed the list in the Finder. Messages go to Gmail Trash, not erased.
    need(WRITE);
    const list = Array.isArray(json.messages) ? json.messages : [];
    if (!list.length || list.length > 200) throw err(400, 'Choose between 1 and 200 emails to delete.');
    const byBox = new Map();
    for (const x of list) {
      const mid = String(x?.id ?? '');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(mid)) throw err(400, 'Unknown email.');
      const m = mailboxRow(db, cid, x.mailbox_id);
      if (!byBox.has(m.id)) byBox.set(m.id, { m, ids: [] });
      byBox.get(m.id).ids.push(mid);
    }
    let deleted = 0;
    const problems = [];
    for (const { m, ids } of byBox.values()) {
      try {
        const c = mailboxClient(db, env, m);
        for (const mid of ids) {
          await c.trash(mid);
          db.prepare('DELETE FROM email_items WHERE mailbox_id = ? AND message_id = ?').run(m.id, mid);
          deleted++;
        }
      } catch (e) { markProblem(db, m, e); problems.push(`${m.label}: ${e.message}`); }
    }
    audit(db, { company: cid, user: user.id, action: 'email.trash', detail: { count: deleted }, outcome: problems.length && !deleted ? 'failed' : 'ok' });
    return { deleted, problems };
  }
  if (sub === '/email/compose' && method === 'POST') {
    need(DRAFTERS);
    const instruction = spokenEmails(String(json.instruction ?? '').trim().slice(0, 4000));
    if (!instruction) throw err(400, 'Say or type what the email should be about.');
    const boxes = db.prepare("SELECT id, label, address FROM mailboxes WHERE company_id = ? AND status = 'connected'").all(cid);
    const own = new Set(boxes.map((m) => m.address.toLowerCase()));
    // The recipient comes from the person's own words (never one of the company's own addresses), never an address the AI made up.
    const said = (instruction.match(/[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}/gi) ?? []).filter((a) => !own.has(a.toLowerCase()));
    let d = null;
    if (aiReady(env.ai)) {
      try {
        const r = await aiCompose(env.ai, { instruction, companyName: companyName(company) });
        d = { ...r, to: said.find((a) => a.toLowerCase() === r.to.toLowerCase()) ?? said[0] ?? '' };
      } catch { /* template below */ }
    }
    if (!d) { d = templateCompose({ instruction, companyName: companyName(company) }); if (own.has(d.to.toLowerCase())) d.to = said[0] ?? ''; }
    const from_mailbox_id = pickSender(instruction, boxes);
    // Only a name was said: offer addresses of people with that name who wrote to the company before.
    let to_name = '';
    let to_matches = [];
    if (!d.to) {
      to_name = recipientName(instruction);
      if (to_name) {
        const like = `%${to_name.toLowerCase().replace(/[%_\\]/g, '')}%`;
        to_matches = db.prepare(`SELECT from_name AS name, lower(from_addr) AS address, max(received_at) AS last FROM email_items
          WHERE company_id = ? AND (lower(from_name) LIKE ? OR lower(from_addr) LIKE ?) GROUP BY lower(from_addr) ORDER BY last DESC LIMIT 4`).all(cid, like, like)
          .filter((m) => !own.has(m.address)).slice(0, 3).map(({ name, address }) => ({ name, address }));
        if (to_matches.length === 1) d.to = to_matches[0].address;
      }
    }
    return { ...d, from_mailbox_id, to_name, to_matches };
  }
  if ((sub === '/email/send' || sub === '/email/save-draft') && method === 'POST') {
    // Sending is the approval step: only roles that may act for the company can press Send.
    need(sub === '/email/send' ? WRITE : DRAFTERS);
    const m = mailboxRow(db, cid, json.mailbox_id);
    if (m.status !== 'connected') throw err(409, 'Reconnect this mailbox first.');
    const to = String(json.to ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    if (!to.length || to.length > 20 || !to.every((a) => EMAIL_RE.test(a))) throw err(400, 'Enter a valid recipient email address.');
    const subject = String(json.subject ?? '').trim();
    const bodyText = String(json.body ?? '').trim();
    if (!subject || subject.length > 300) throw err(400, 'Enter a subject.');
    if (!bodyText || bodyText.length > 20000) throw err(400, 'Write the message.');
    const item = json.item_id ? db.prepare('SELECT * FROM email_items WHERE id = ? AND company_id = ?').get(String(json.item_id), cid) : null;
    if (json.item_id && !item) throw err(404, 'Email not found.');
    const raw = gmail.buildRaw({ from: m.address, to: to.join(', '), subject, body: bodyText, inReplyTo: item?.rfc_message_id });
    const c = mailboxClient(db, env, m);
    try {
      if (sub === '/email/send') await c.send(raw, item?.thread_id);
      else await c.draft(raw, item?.thread_id);
    } catch (e) { markProblem(db, m, e); throw e; }
    if (item) db.prepare('UPDATE email_items SET state = ?, draft_subject = ?, draft_body = ?, updated_at = ? WHERE id = ?').run(sub === '/email/send' ? 'sent' : 'open', subject, bodyText, now(), item.id);
    audit(db, { company: cid, user: user.id, action: sub === '/email/send' ? 'email.send' : 'email.save_draft', target: item?.id ?? null, detail: { mailbox: m.address, to: to.length } });
    return { ok: true };
  }
  return undefined;
}
