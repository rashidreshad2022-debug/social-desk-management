import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { openDb, id, now, tx, audit } from './lib/db.mjs';
import * as auth from './lib/auth.mjs';
import * as billing from './lib/billing.mjs';
import { computeTotals } from './lib/money.mjs';
import * as team from './lib/team.mjs';
import * as website from './lib/website.mjs';
import * as drafts from './lib/drafts.mjs';
import * as video from './lib/video.mjs';
import * as ai from './lib/ai.mjs';
import * as gmail from './lib/gmail.mjs';
import * as home from './lib/home.mjs';
import * as share from './lib/share.mjs';
import * as tasklink from './lib/tasklink.mjs';
import { publicPage, taskPage, readForm } from './lib/public-page.mjs';
import { createReadStream } from 'node:fs';
import { stat as fstat } from 'node:fs/promises';

const PUBLIC = new URL('./public/', import.meta.url);
const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/app.css': 'app.css', '/parser.js': 'parser.js', '/voice.js': 'voice.js',
  '/manifest.webmanifest': 'manifest.webmanifest', '/sw.js': 'sw.js', '/icon.svg': 'icon.svg',
  '/home.js': 'home.js', '/home.css': 'home.css', '/invoice.js': 'invoice.js', '/assign.js': 'assign.js', '/share.css': 'share.css', '/task-reply.js': 'task-reply.js' };
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', webmanifest: 'application/manifest+json', svg: 'image/svg+xml' };
const WRITE = ['owner', 'admin', 'manager'];
const ADMIN = ['owner', 'admin'];
const MODULES = [
  { key: 'billing', name: 'Quotes & Invoices', state: 'live', phase: 1 },
  { key: 'team', name: 'Team Work Center', state: 'live', phase: 2 },
  { key: 'website', name: 'Website Content Management', state: 'live', phase: 2 },
  { key: 'email', name: 'Email Desk', state: 'live', phase: 3, note: 'Drafts and approval. After approval: a draft in your own Gmail (when connected) or your mail app. You press Send yourself.' },
  { key: 'posts', name: 'Posts & Scheduling', state: 'live', phase: 3, note: 'Drafts, plan and calendar. Posting is by hand until Buffer is connected.' },
  { key: 'marketplace', name: 'Marketplace', state: 'live', phase: 3, note: 'Listing drafts and reply templates. You list by hand.' },
  { key: 'video', name: 'Video Editing', state: 'live', phase: 3, note: 'Upload, pause cuts, render. Filler-word detection not included yet.' },
];

// Browsers send "Origin: null" when the page's referrer policy is no-referrer; that is not another site.
function crossSite(req) {
  const o = req.headers.origin;
  if (!o || o === 'null') return false;
  try { return new URL(o).host !== req.headers.host; } catch { return true; }
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function cookies(req) {
  return Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length === 2));
}

// Sends a stored task file; supports Range so phones (Safari) can play videos and seek.
function sendStored(req, res, f, disposition) {
  const buf = Buffer.from(f.bytes);
  const head = { 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'Content-Disposition': `${disposition}; filename="${f.name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}` };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, buf.length - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
    if (start > end || start >= buf.length) { res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
    return res.end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, { ...head, 'Content-Length': buf.length });
  return res.end(buf);
}

// A file sent as it is (not inside JSON): used for short videos and large photos.
async function rawBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'The file is too big. Videos can be up to 100 MB; for a longer video paste a link instead.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
const rawFile = async (req) => {
  let name = '';
  try { name = decodeURIComponent(String(req.headers['x-file-name'] ?? '')); } catch { name = ''; }
  return { name, mime: String(req.headers['content-type'] ?? ''), bytes: await rawBody(req, 101 * 1024 * 1024) };
};
const isRaw = (req) => req.method === 'POST' && !String(req.headers['content-type'] ?? '').startsWith('application/json') && !!req.headers['x-file-name'];

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Request too large.');
    chunks.push(c);
  }
  if (!size) return {};
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'Send JSON.');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
}

export function createServer({ fetcher = fetch, dbFile = process.env.SD_DB_FILE ?? 'social-desk.db', secureCookies = process.env.SD_SECURE_COOKIES === '1', baseUrl = process.env.SD_BASE_URL } = {}) {
  const db = openDb(dbFile);
  db.exec(team.TEAM_SCHEMA);
  team.migrateTeam(db);
  db.exec(tasklink.TASKLINK_SCHEMA);
  db.exec(website.WEBSITE_SCHEMA);
  website.migrateWebsite(db);
  db.exec(drafts.DRAFTS_SCHEMA);
  db.exec(video.VIDEO_SCHEMA);
  db.exec(gmail.GMAIL_SCHEMA);
  db.exec(home.HOME_SCHEMA);
  db.exec(share.SHARE_SCHEMA);
  video.markInterrupted(db);
  const cookieFlags = `HttpOnly; Path=/; SameSite=Strict${secureCookies ? '; Secure' : ''}`;

  const membership = (userId, companyId) => db.prepare(`SELECT m.role, c.*, w.licence_status, w.licence_expires_at, w.owner_user_id
      FROM memberships m JOIN companies c ON c.id = m.company_id JOIN workspaces w ON w.id = c.workspace_id
      WHERE m.user_id = ? AND m.company_id = ?`).get(userId, String(companyId));

  const licenceActive = (m) => m.licence_status === 'active' && (!m.licence_expires_at || Date.parse(m.licence_expires_at) > Date.now());

  function companyView(c, role) {
    return {
      id: c.id, role, legal_name: c.legal_name, trading_name: c.trading_name, address: c.address, contact: c.contact,
      owner_name: c.owner_name, phone: c.phone, email: c.email, province: c.province || 'ON',
      gst_hst: c.gst_hst, pst: c.pst, qst: c.qst, rst: c.rst, place_of_supply: c.place_of_supply,
      default_terms: c.default_terms, payment_instructions: c.payment_instructions, timezone: c.timezone,
      has_logo: !!c.logo_png, logo_position: c.logo_position,
    };
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    const path = url.pathname;
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'GET' && (STATIC[path] || path === '/activate')) {
      const file = STATIC[path] ?? 'index.html';
      res.writeHead(200, { 'Content-Type': TYPES[file.split('.').pop()], 'Cache-Control': 'no-cache' });
      return res.end(await readFile(new URL(file, PUBLIC)));
    }
    if (path === '/healthz') return send(200, { ok: true });
    // ---- Task page for the person a task is assigned to (no sign-in; the link is the key) ----
    const tl = path.match(/^\/t\/([A-Za-z0-9_-]{20,64})(?:\/files(?:\/([0-9a-f-]{36})(\/hide)?)?)?$/);
    if (tl) {
      const page = (status, html) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); res.end(html); };
      const found = tasklink.byToken(db, tl[1]);
      if (!found || !licenceActive(found.company)) return page(404, taskPage(null));
      if (path.includes('/files')) {
        const [, , fileId, hide] = tl;
        if (!fileId && isRaw(req)) {
          if (crossSite(req)) throw new HttpError(403, 'Cross-site request refused.');
          try { tasklink.uploadFile(db, found, await rawFile(req)); } catch (e) { if (!e.status || e.status >= 500) throw e; return send(e.status, { error: e.message }); }
          return send(201, { ok: true });
        }
        if (fileId && !hide && req.method === 'GET') {
          const f = tasklink.getFile(db, found, fileId);
          if (!f) throw new HttpError(404, 'Not found.');
          return sendStored(req, res, f, /^(image|video|audio)\/|pdf$/.test(f.mime) ? 'inline' : 'attachment');
        }
        if (fileId && hide && req.method === 'POST') {
          if (crossSite(req)) throw new HttpError(403, 'Cross-site request refused.');
          await readForm(req);
          try { tasklink.hideFile(db, found, fileId); } catch (e) { if (!e.status || e.status >= 500) throw e; return page(e.status, taskPage(tasklink.byToken(db, tl[1]), e.message)); }
          res.writeHead(303, { Location: `/t/${tl[1]}?removed=1`, 'Cache-Control': 'no-store' });
          return res.end();
        }
        throw new HttpError(404, 'Not found.');
      }
      if (req.method === 'POST') {
        if (crossSite(req)) throw new HttpError(403, 'Cross-site request refused.');
        let problem = null;
        try { tasklink.reply(db, found, await readForm(req, 48_000_000)); } catch (e) { if (!e.status || e.status >= 500) throw e; problem = e.message; }
        if (problem) return page(400, taskPage(tasklink.byToken(db, tl[1]), problem));
        res.writeHead(303, { Location: `/t/${tl[1]}?sent=1`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (req.method === 'GET') { tasklink.markViewed(db, found); return page(200, taskPage(tasklink.byToken(db, tl[1]), null, url.searchParams.get('sent') === '1', url.searchParams.get('removed') === '1')); }
      throw new HttpError(404, 'Not found.');
    }
    // ---- Customer page for a shared quote or invoice (no account; the link is the key) ----
    const pub = path.match(/^\/d\/([A-Za-z0-9_-]{20,64})(\/pdf|\/logo)?$/);
    if (pub) {
      const found = share.byToken(db, pub[1]);
      const page = (status, html) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); res.end(html); };
      if (!found || !licenceActive(found.company)) return page(404, publicPage(null));
      if (pub[2] === '/pdf' && req.method === 'GET') {
        if (!found.doc.pdf) throw new HttpError(404, 'Not found.');
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="${found.doc.number}.pdf"` });
        return res.end(Buffer.from(found.doc.pdf));
      }
      if (pub[2] === '/logo' && req.method === 'GET') {
        if (!found.company.logo_png) throw new HttpError(404, 'Not found.');
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(Buffer.from(found.company.logo_png));
      }
      if (!pub[2] && req.method === 'POST') {
        if (crossSite(req)) throw new HttpError(403, 'Cross-site request refused.');
        let problem = null;
        try { share.answer(db, found, await readForm(req)); } catch (e) { if (!e.status || e.status >= 500) throw e; problem = e.message; }
        if (problem) return page(400, publicPage(share.byToken(db, pub[1]), problem, pub[1]));
        res.writeHead(303, { Location: `/d/${pub[1]}`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (!pub[2] && req.method === 'GET') {
        share.markViewed(db, found);
        return page(200, publicPage(share.byToken(db, pub[1]), null, pub[1]));
      }
      throw new HttpError(404, 'Not found.');
    }
    if (!path.startsWith('/api/')) throw new HttpError(404, 'Not found.');

    // Cross-site writes are refused: same-site cookie, Origin check, and a per-session CSRF token.
    if (req.method !== 'GET' && crossSite(req)) throw new HttpError(403, 'Cross-site request refused.');
    const sessionToken = cookies(req).sd_session;
    const user = auth.sessionUser(db, sessionToken);
    const json = req.method === 'GET' || path.endsWith('/videos/upload') || (path.endsWith('/files') && isRaw(req)) ? {} : await body(req, path.endsWith('/logo') ? 8_000_000 : path.endsWith('/files') ? 35_000_000 : 300_000);

    // ---- Public endpoints -------------------------------------------------------------------
    if (path === '/api/login' && req.method === 'POST') {
      const s = auth.login(db, json.email, json.password);
      return send(200, { ok: true }, { 'Set-Cookie': `sd_session=${s.token}; ${cookieFlags}; Max-Age=43200` });
    }
    if (path === '/api/invitation' && req.method === 'GET') {
      const inv = auth.findInvitation(db, url.searchParams.get('token'));
      if (!inv) throw new HttpError(404, 'This link is invalid, used, revoked or expired.');
      const company = inv.company_id ? db.prepare('SELECT legal_name FROM companies WHERE id = ?').get(inv.company_id) : null;
      const exists = !!db.prepare('SELECT 1 FROM users WHERE email = ?').get(inv.email);
      return send(200, { kind: inv.kind, email: inv.email, workspace_name: inv.workspace_name, company: company?.legal_name ?? null, role: inv.role, account_exists: exists });
    }
    if (path === '/api/activate' && req.method === 'POST') {
      const inv = auth.findInvitation(db, json.token);
      if (!inv) throw new HttpError(404, 'This link is invalid, used, revoked or expired.');
      let existing = db.prepare('SELECT * FROM users WHERE email = ?').get(inv.email);
      if (existing && !auth.verifyPassword(json.password, existing.password_hash)) throw new HttpError(401, 'This email already has an account. Enter its password to accept.');
      const userId = tx(db, () => {
        let uid = existing?.id;
        if (!uid) {
          const name = String(json.name ?? '').trim();
          if (!name || name.length > 120) throw new HttpError(400, 'Enter your name.');
          uid = id();
          db.prepare('INSERT INTO users VALUES (?,?,?,?,?,0)').run(uid, inv.email, name, auth.hashPassword(json.password), now());
        }
        if (inv.kind === 'activation') {
          const companyName = String(json.company_name ?? '').trim();
          if (!companyName || companyName.length > 220) throw new HttpError(400, 'Enter your company legal name.');
          const wid = id();
          const cid = id();
          db.prepare('INSERT INTO workspaces VALUES (?,?,?,?,?,?)').run(wid, inv.workspace_name || companyName, uid, 'active', null, now());
          db.prepare('INSERT INTO companies (id, workspace_id, legal_name, created_at) VALUES (?,?,?,?)').run(cid, wid, companyName, now());
          db.prepare('INSERT INTO memberships VALUES (?,?,?,?)').run(uid, cid, 'owner', now());
          audit(db, { company: cid, user: uid, action: 'workspace.activate', target: wid });
        } else {
          db.prepare('INSERT OR IGNORE INTO memberships VALUES (?,?,?,?)').run(uid, inv.company_id, inv.role, now());
          audit(db, { company: inv.company_id, user: uid, action: 'invitation.accept', target: inv.id });
        }
        db.prepare('UPDATE invitations SET used_at = ? WHERE id = ?').run(now(), inv.id);
        return uid;
      });
      const s = auth.createSession(db, userId);
      return send(200, { ok: true }, { 'Set-Cookie': `sd_session=${s.token}; ${cookieFlags}; Max-Age=43200` });
    }

    // ---- Signed-in endpoints ----------------------------------------------------------------
    if (!user) throw new HttpError(401, 'Sign in to continue.');
    if (req.method !== 'GET' && req.headers['x-csrf-token'] !== user.csrf) throw new HttpError(403, 'Session check failed. Reload the page.');

    if (path === '/api/logout' && req.method === 'POST') {
      auth.logout(db, sessionToken);
      return send(200, { ok: true }, { 'Set-Cookie': `sd_session=; ${cookieFlags}; Max-Age=0` });
    }
    if (path === '/api/me' && req.method === 'GET') {
      const companies = db.prepare(`SELECT m.role, c.id, c.legal_name, w.licence_status, w.licence_expires_at FROM memberships m
        JOIN companies c ON c.id = m.company_id JOIN workspaces w ON w.id = c.workspace_id WHERE m.user_id = ? ORDER BY c.legal_name`).all(user.id);
      return send(200, { user: { id: user.id, email: user.email, name: user.name }, csrf: user.csrf, modules: MODULES,
        companies: companies.map((c) => ({ id: c.id, name: c.legal_name, role: c.role, licence_active: licenceActive(c) })) });
    }
    if (path === '/api/companies' && req.method === 'POST') {
      // Only a workspace owner adds companies, inside their own workspace.
      const ws = db.prepare('SELECT * FROM workspaces WHERE owner_user_id = ?').get(user.id);
      if (!ws) throw new HttpError(403, 'Only the workspace owner can add a company.');
      const name = String(json.legal_name ?? '').trim();
      if (!name || name.length > 220) throw new HttpError(400, 'Enter the company legal name.');
      const cid = id();
      tx(db, () => {
        db.prepare('INSERT INTO companies (id, workspace_id, legal_name, created_at) VALUES (?,?,?,?)').run(cid, ws.id, name, now());
        db.prepare('INSERT INTO memberships VALUES (?,?,?,?)').run(user.id, cid, 'owner', now());
        audit(db, { company: cid, user: user.id, action: 'company.create' });
      });
      return send(201, { id: cid });
    }
    if (path === '/api/ai' && req.method === 'GET') return send(200, { configured: ai.aiConfigured() });
    if (path === '/api/preview-totals' && req.method === 'POST') {
      try { return send(200, computeTotals(json.items, { kind: json.kind })); } catch (e) { return send(200, { error: e.message }); }
    }

    const m = path.match(/^\/api\/companies\/([0-9a-f-]{36})(\/.*)?$/);
    if (!m) throw new HttpError(404, 'Not found.');
    const company = membership(user.id, m[1]);
    // Same answer for "does not exist" and "not yours", so ids cannot be probed across companies.
    if (!company) throw new HttpError(404, 'Not found.');
    const sub = m[2] ?? '';
    const need = (roles) => { if (!roles.includes(company.role)) throw new HttpError(403, 'Your role does not allow this.'); };
    const cid = company.id;

    if (sub === '/export' && req.method === 'GET') {
      need(['owner']);
      const docs = db.prepare('SELECT * FROM documents WHERE company_id = ?').all(cid).map((r) => billing.present(db, r));
      audit(db, { company: cid, user: user.id, action: 'company.export' });
      return send(200, { exported_at: now(), company: companyView(company, company.role), clients: db.prepare('SELECT id, name, address, contact, created_at FROM clients WHERE company_id = ?').all(cid), documents: docs },
        { 'Content-Disposition': 'attachment; filename="social-desk-export.json"' });
    }
    // A suspended or expired licence blocks work but never deletes data; export above stays open to the owner.
    if (!licenceActive(company)) throw new HttpError(402, 'This workspace licence is not active. Your data is kept; the owner can still export it.');

    if (sub === '' && req.method === 'GET') return send(200, companyView(company, company.role));
    if (sub === '' && req.method === 'PUT') {
      // Only the fields sent are changed: the company profile (Settings) and the invoice settings
      // (Quotes & Invoices) are saved from separate forms.
      need(ADMIN);
      const LIMITS = { legal_name: 220, trading_name: 220, owner_name: 120, phone: 40, email: 160, address: 220, contact: 220, gst_hst: 20, pst: 36, qst: 36, rst: 36,
        place_of_supply: 100, default_terms: 1200, payment_instructions: 520, timezone: 60, logo_position: 10, province: 2 };
      const set = {};
      for (const [k, max] of Object.entries(LIMITS)) {
        if (!Object.hasOwn(json, k)) continue;
        const v = String(json[k] ?? '').replace(/\s+/g, ' ').trim();
        if (v.length > max) throw new HttpError(400, `${k.replace('_', ' ')} is too long.`);
        set[k] = v;
      }
      if ('legal_name' in set && !set.legal_name) throw new HttpError(400, 'Enter the company name.');
      if (set.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(set.email)) throw new HttpError(400, 'Email: use an address like office@example.com.');
      if (set.phone && !/^[0-9+().\s-]{3,40}$/.test(set.phone)) throw new HttpError(400, 'Phone: digits, spaces, + ( ) - only.');
      if ('gst_hst' in set) {
        set.gst_hst = set.gst_hst.replace(/\s/g, '').toUpperCase() || null;
        if (set.gst_hst && !/^\d{9}(?:RT\d{4})?$/.test(set.gst_hst)) throw new HttpError(400, 'GST/HST: use the verified 9-digit number or full RT account number.');
      }
      for (const k of ['pst', 'qst', 'rst']) if (k in set) set[k] = set[k] || null;
      if ('logo_position' in set && !['left', 'centre', 'right'].includes(set.logo_position)) throw new HttpError(400, 'Choose a logo position.');
      if ('timezone' in set) set.timezone ||= 'America/Toronto';
      if ('province' in set && !billing.PROVINCES[set.province]) throw new HttpError(400, 'Choose your province.');
      // Quotes and invoices print one contact line: kept in step with the profile's phone and email.
      if (('phone' in set || 'email' in set) && !('contact' in set)) {
        set.contact = [set.phone ?? company.phone, set.email ?? company.email].filter(Boolean).join(' · ');
      }
      const keys = Object.keys(set);
      if (!keys.length) throw new HttpError(400, 'Nothing to save.');
      db.prepare(`UPDATE companies SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => set[k]), cid);
      audit(db, { company: cid, user: user.id, action: 'company.update' });
      return send(200, { ok: true });
    }
    if (sub === '/logo' && req.method === 'POST') {
      need(ADMIN);
      const png = await billing.runWorker({ mode: 'logo', logo_b64: String(json.logo_b64 ?? '') });
      db.prepare('UPDATE companies SET logo_png = ? WHERE id = ?').run(png, cid);
      audit(db, { company: cid, user: user.id, action: 'company.logo' });
      return send(200, { ok: true });
    }
    if (sub === '/logo' && req.method === 'GET') {
      if (!company.logo_png) throw new HttpError(404, 'No logo.');
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' });
      return res.end(Buffer.from(company.logo_png));
    }
    if (sub === '/logo' && req.method === 'DELETE') {
      need(ADMIN);
      db.prepare('UPDATE companies SET logo_png = NULL WHERE id = ?').run(cid);
      return send(200, { ok: true });
    }
    if (sub === '/summary' && req.method === 'GET') {
      const rows = company.role === 'staff' ? [] : db.prepare('SELECT * FROM documents WHERE company_id = ? ORDER BY updated_at DESC LIMIT 200').all(cid).map((r) => billing.present(db, r));
      return send(200, {
        drafts: rows.filter((r) => r.status === 'draft').length,
        overdue: rows.filter((r) => r.overdue).length,
        open_quotes: rows.filter((r) => r.kind === 'quote' && ['issued', 'sent'].includes(r.status)).length,
        outstanding_cents: rows.filter((r) => r.kind === 'invoice' && ['issued', 'sent'].includes(r.status)).reduce((a, r) => a + r.balance_cents, 0),
        recent: rows.slice(0, 5),
        tasks_due: team.listTasks(db, cid, user, company.role, { status: 'open' }).filter((t) => t.due_on && t.due_on <= new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)).slice(0, 8),
        tasks_awaiting_approval: team.canSeeAll(company.role) ? team.listTasks(db, cid, user, company.role, { status: 'awaiting_approval' }).length : null,
      });
    }
    // Staff work on their own tasks only; quotes, invoices and customers stay with managers and viewers.
    if ((sub.startsWith('/documents') || sub === '/export') && company.role === 'staff') throw new HttpError(403, 'Your role does not include Quotes & Invoices.');
    if (sub === '/documents' && req.method === 'GET') {
      const rows = billing.search(db, cid, { q: url.searchParams.get('q') ?? '', kind: url.searchParams.get('kind') ?? '', status: url.searchParams.get('status') ?? '' });
      return send(200, rows.map((r) => billing.present(db, r)));
    }
    if (sub === '/documents' && req.method === 'POST') {
      need(WRITE);
      const key = req.headers['idempotency-key'];
      if (key && !/^[A-Za-z0-9-]{8,80}$/.test(key)) throw new HttpError(400, 'Invalid idempotency key.');
      const r = billing.createDraft(db, { companyId: cid, userId: user.id, kind: json.kind, input: json, idemKey: key, company });
      return send(r.duplicate ? 200 : 201, r);
    }
    const d = sub.match(/^\/documents\/([0-9a-f-]{36})(\/[a-z]+)?$/);
    if (d) {
      const [, docId, action = ''] = d;
      if (action === '' && req.method === 'GET') return send(200, billing.present(db, billing.getDoc(db, cid, docId)));
      if (action === '/pdf' && req.method === 'GET') {
        const r = billing.getDoc(db, cid, docId);
        if (!r.pdf) throw new HttpError(404, 'This document has not been issued yet. Use Preview.');
        audit(db, { company: cid, user: user.id, action: 'document.download', target: r.id });
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
          'Content-Disposition': `inline; filename="${r.number}.pdf"` });
        return res.end(Buffer.from(r.pdf));
      }
      if (action === '/preview' && req.method === 'POST') {
        const r = billing.getDoc(db, cid, docId);
        const paid = db.prepare('SELECT COALESCE(SUM(amount_cents),0) s FROM payments WHERE document_id = ?').get(r.id).s;
        const payload = billing.billingPayload(company, r, r.number ?? 'DRAFT', paid);
        payload.tax_confirmed = true; // preview only; issuing still requires the explicit confirmation
        const pdf = await billing.renderPdf(company, payload);
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store' });
        return res.end(pdf);
      }
      need(WRITE);
      if (action === '' && req.method === 'PUT') {
        billing.updateDraft(db, { companyId: cid, userId: user.id, docId, input: json, version: json.version, company });
        return send(200, billing.present(db, billing.getDoc(db, cid, docId)));
      }
      if (action === '/issue' && req.method === 'POST') {
        const number = await billing.issue(db, { company, userId: user.id, docId, version: json.version });
        return send(200, { number });
      }
      if (action === '/status' && req.method === 'POST') {
        billing.setStatus(db, { companyId: cid, userId: user.id, docId, status: json.status, reason: json.reason });
        if (json.status === 'void') share.revokeFor(db, cid, docId);
        return send(200, { ok: true });
      }
      if (action === '/payments' && req.method === 'POST') {
        billing.recordPayment(db, { companyId: cid, userId: user.id, docId, amount: json.amount, receivedOn: json.received_on, method: json.method, note: json.note });
        return send(200, { ok: true });
      }
      if (action === '/convert' && req.method === 'POST') {
        const r = billing.quoteToInvoice(db, { companyId: cid, userId: user.id, quoteId: docId, untilOn: json.until_on, idemKey: req.headers['idempotency-key'] });
        return send(201, r);
      }
      // Customer link: the person copies it into WhatsApp or email themselves; nothing is sent from here.
      if (action === '/share' && req.method === 'GET') {
        const info = share.linkInfo(db, cid, docId);
        return send(200, { ...info, token: undefined, link: info.token ? share.linkFor(baseUrl ?? `http://${req.headers.host}`, info.token) : null });
      }
      if (action === '/share' && req.method === 'POST') {
        const r = share.createLink(db, { companyId: cid, userId: user.id, docId, renew: json.renew === true });
        return send(201, { link: share.linkFor(baseUrl ?? `http://${req.headers.host}`, r.token) });
      }
    }
    // ---- Team Work Center ----
    if (sub === '/tasks' && req.method === 'GET') {
      return send(200, team.listTasks(db, cid, user, company.role, { status: url.searchParams.get('status') ?? '', assignee: url.searchParams.get('assignee') ?? '', q: url.searchParams.get('q') ?? '' }));
    }
    if (sub === '/tasks' && req.method === 'POST') {
      return send(201, { id: team.createTask(db, { companyId: cid, user, role: company.role, input: json }) });
    }
    if (sub === '/team/report' && req.method === 'GET') {
      need(WRITE);
      return send(200, team.weeklyReport(db, cid, { from: url.searchParams.get('from'), to: url.searchParams.get('to') }));
    }
    const tk = sub.match(/^\/tasks\/([0-9a-f-]{36})(?:\/(action|replies|files|link|links)(?:\/([0-9a-f-]{36})(\/hide)?)?)?$/);
    if (tk) {
      const [, taskId, part, fileId, hide] = tk;
      const args = { companyId: cid, user, role: company.role, taskId };
      if (!part && req.method === 'GET') return send(200, team.detail(db, team.getTask(db, cid, user, company.role, taskId), user.id));
      if (!part && req.method === 'PUT') { team.editTask(db, { ...args, input: json }); return send(200, { ok: true }); }
      if (part === 'action' && req.method === 'POST') { team.move(db, { ...args, action: json.action, text: json.text, version: json.version }); return send(200, { ok: true }); }
      if (part === 'replies' && req.method === 'POST') { team.reply(db, { ...args, text: json.text }); return send(201, { ok: true }); }
      // Task link: the manager copies it to the person; nothing is sent from here.
      if (part === 'link' && req.method === 'GET') {
        need(WRITE);
        const info = tasklink.linkInfo(db, cid, taskId);
        return send(200, { live: info.live, viewed_at: info.viewed_at, link: info.token ? `${baseUrl ?? `http://${req.headers.host}`}/t/${info.token}` : null });
      }
      if (part === 'link' && req.method === 'POST') {
        const token = tasklink.createLink(db, { companyId: cid, user, role: company.role, taskId, renew: json.renew === true });
        return send(201, { link: `${baseUrl ?? `http://${req.headers.host}`}/t/${token}` });
      }
      if (part === 'files' && !fileId && req.method === 'POST') {
        if (isRaw(req)) { const f = await rawFile(req); team.addFile(db, { ...args, ...f }); }
        else team.addFile(db, { ...args, name: json.name, mime: json.mime, b64: json.b64 });
        return send(201, { ok: true });
      }
      if (part === 'files' && fileId && hide && req.method === 'POST') { team.hideFile(db, { ...args, fileId }); return send(200, { ok: true }); }
      if (part === 'links' && !fileId && req.method === 'POST') { team.addLink(db, { ...args, link: json.link }); return send(201, { ok: true }); }
      if (part === 'files' && fileId && !hide && req.method === 'GET') {
        const f = team.getFile(db, cid, user, company.role, taskId, fileId);
        return sendStored(req, res, f, /^(video|audio)\//.test(f.mime) ? 'inline' : 'attachment');
      }
    }
    // ---- Website Content Management ----
    if (sub === '/sites' && req.method === 'GET') return send(200, website.listSites(db, cid));
    if (sub === '/sites' && req.method === 'POST') return send(201, { id: website.connectSite(db, { companyId: cid, user, role: company.role, input: json }) });
    const st = sub.match(/^\/sites\/([0-9a-f-]{36})\/disconnect$/);
    if (st && req.method === 'POST') { website.disconnectSite(db, { companyId: cid, user, role: company.role, siteId: st[1] }); return send(200, { ok: true }); }
    if (sub === '/articles' && req.method === 'GET') { need([...WRITE, 'viewer']); return send(200, website.listArticles(db, cid, { status: url.searchParams.get('status') ?? '' })); }
    if (sub === '/articles' && req.method === 'POST') return send(201, { id: website.createArticle(db, { companyId: cid, user, role: company.role, input: json }) });
    const ar = sub.match(/^\/articles\/([0-9a-f-]{36})(?:\/(review|approve|submit|cancel|done))?$/);
    if (ar) {
      const [, articleId, step] = ar;
      const args = { companyId: cid, user, role: company.role, articleId };
      if (!step && req.method === 'GET') { need([...WRITE, 'viewer']); return send(200, website.present(db, website.getArticle(db, cid, articleId))); }
      if (!step && req.method === 'PUT') { website.updateArticle(db, { ...args, input: json }); return send(200, { ok: true }); }
      if (req.method === 'POST' && step === 'review') { website.requestReview(db, { ...args, version: json.version }); return send(200, { ok: true }); }
      if (req.method === 'POST' && step === 'approve') { website.approve(db, { ...args, version: json.version }); return send(200, { ok: true }); }
      if (req.method === 'POST' && step === 'submit') { await website.submit(db, { ...args, fetcher }); return send(200, website.present(db, website.getArticle(db, cid, articleId))); }
      if (req.method === 'POST' && step === 'cancel') { website.cancelArticle(db, args); return send(200, { ok: true }); }
      if (req.method === 'POST' && step === 'done') { website.markPublishedByHand(db, { ...args, version: json.version, url: json.url }); return send(200, { ok: true }); }
    }
    // ---- AI drafting (optional, server key) ----
    if (sub === '/ai/draft' && req.method === 'POST') {
      need(WRITE);
      const ctxText = `${company.legal_name}${company.trading_name ? ` (${company.trading_name})` : ''}, ${company.address}`;
      const out = await ai.draft(json.kind, { brief: json.brief, context: ctxText }, fetcher);
      audit(db, { company: cid, user: user.id, action: 'ai.draft', detail: { kind: json.kind } });
      return send(200, out);
    }
    if (sub === '/ai/classify' && req.method === 'POST') {
      need(WRITE);
      const out = await ai.draft('classify', { brief: json.text }, fetcher);
      return send(200, { module: ai.MODULE_KEYS.includes(out?.module) ? out.module : null });
    }
    // ---- Gmail (the customer's own account; drafts only, never sends) ----
    if (sub === '/gmail' && req.method === 'GET') { need(WRITE); return send(200, gmail.status(db, cid)); }
    if (sub === '/gmail' && req.method === 'PUT') { gmail.connect(db, { companyId: cid, user, role: company.role, input: json }); return send(200, gmail.status(db, cid)); }
    if (sub === '/gmail' && req.method === 'DELETE') { gmail.disconnect(db, { companyId: cid, user, role: company.role }); return send(200, { ok: true }); }
    const gd = sub.match(/^\/drafts\/email\/([0-9a-f-]{36})\/gmail-draft$/);
    if (gd && req.method === 'POST') return send(200, await gmail.createDraft(db, { companyId: cid, user, role: company.role, draftId: gd[1], digestOf: drafts.digest, fetcher }));
    // ---- Email Desk, Posts & Scheduling, Marketplace (shared draft workflow) ----
    const dm = sub.match(/^\/drafts\/(email|post|listing)(?:\/([0-9a-f-]{36})(?:\/(review|approve|done|cancel|sold))?)?$/);
    if (dm) {
      const [, module, draftId, action] = dm;
      need([...WRITE, 'viewer']);
      const args = { companyId: cid, user, role: company.role, module };
      if (!draftId && req.method === 'GET') return send(200, drafts.list(db, cid, module, { status: url.searchParams.get('status') ?? '', q: url.searchParams.get('q') ?? '' }));
      if (!draftId && req.method === 'POST') return send(201, { id: drafts.create(db, { ...args, input: json }) });
      if (draftId && !action && req.method === 'GET') {
        const out = drafts.present(db, drafts.get(db, cid, module, draftId));
        if (module === 'email') { out.gmail_draft = gmail.draftInfo(db, draftId); out.gmail_connected = gmail.status(db, cid).connected; }
        return send(200, out);
      }
      if (draftId && !action && req.method === 'PUT') { drafts.update(db, { ...args, draftId, input: json }); return send(200, { ok: true }); }
      if (draftId && action && req.method === 'POST') { drafts.step(db, { ...args, draftId, action, version: json.version, done: json.done }); return send(200, { ok: true }); }
    }
    if (sub === '/channels' && req.method === 'GET') return send(200, { channels: drafts.CHANNELS, conditions: drafts.CONDITIONS });
    // ---- Video Editing ----
    if (sub === '/videos' && req.method === 'GET') { need([...WRITE, 'viewer']); return send(200, { limits: video.LIMITS, videos: db.prepare('SELECT * FROM videos WHERE company_id = ? ORDER BY created_at DESC').all(cid).map(video.present) }); }
    if (sub === '/videos/upload' && req.method === 'POST') {
      if (req.headers['x-csrf-token'] !== user.csrf) throw new HttpError(403, 'Session check failed.');
      const vid = await video.upload(db, { companyId: cid, user, role: company.role, name: url.searchParams.get('name'), type: String(req.headers['content-type'] ?? '').split(';')[0], stream: req, length: Number(req.headers['content-length']) });
      video.analyse(db, cid, vid);
      return send(201, { id: vid });
    }
    const vm = sub.match(/^\/videos\/([0-9a-f-]{36})(?:\/(cuts|approve|render|cancel|download|original))?$/);
    if (vm) {
      const [, vid, action = ''] = vm;
      need([...WRITE, 'viewer']);
      const args = { companyId: cid, user, role: company.role, vid };
      if (!action && req.method === 'GET') return send(200, video.present(video.getVideo(db, cid, vid)));
      if (!action && req.method === 'DELETE') { await video.remove(db, args); return send(200, { ok: true }); }
      if (action === 'cuts' && req.method === 'PUT') { video.saveCuts(db, { ...args, cuts: json.cuts, version: json.version }); return send(200, { ok: true }); }
      if (action === 'approve' && req.method === 'POST') { video.approveCuts(db, { ...args, version: json.version }); return send(200, { ok: true }); }
      if (action === 'render' && req.method === 'POST') { video.render(db, args); return send(202, { ok: true }); }
      if (action === 'cancel' && req.method === 'POST') { video.cancel(db, args); return send(200, { ok: true }); }
      if ((action === 'download' || action === 'original') && req.method === 'GET') {
        const f = action === 'download' ? video.outputPath(db, cid, vid) : video.originalPath(db, cid, vid);
        const size = (await fstat(f.path)).size;
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        const headers = { 'Content-Type': f.type ?? 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
          ...(action === 'download' ? { 'Content-Disposition': `attachment; filename="${encodeURIComponent(f.name)}"` } : {}) };
        if (range) {
          const start = range[1] ? Number(range[1]) : size - Number(range[2]);
          const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
          if (!(start >= 0 && start <= end)) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
          res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
          return createReadStream(f.path, { start, end }).pipe(res);
        }
        res.writeHead(200, { ...headers, 'Content-Length': size });
        return createReadStream(f.path).pipe(res);
      }
    }
    // ---- Approvals: everything waiting for a person's decision, across modules ----
    if (sub === '/approvals' && req.method === 'GET') {
      need(WRITE);
      return send(200, {
        articles_to_review: website.listArticles(db, cid, { status: 'ready_for_review' }),
        articles_approved_not_sent: website.listArticles(db, cid, { status: 'approved' }),
        articles_uncertain: website.listArticles(db, cid, { status: 'uncertain' }),
        tasks_awaiting_approval: team.listTasks(db, cid, user, company.role, { status: 'awaiting_approval' }),
        drafts_to_review: ['email', 'post', 'listing'].flatMap((m) => drafts.list(db, cid, m, { status: 'ready_for_review' })),
        drafts_approved: ['email', 'post', 'listing'].flatMap((m) => drafts.list(db, cid, m, { status: 'approved' })),
        videos_to_approve: db.prepare(`SELECT * FROM videos WHERE company_id = ? AND status = 'ready' AND cuts_json != '[]'`).all(cid).map(video.present),
      });
    }
    if (sub === '/sequences' && req.method === 'PUT') {
      need(ADMIN);
      billing.setSequenceStart(db, cid, json.kind === 'quote' ? 'quote' : 'invoice', json.year, json.start);
      audit(db, { company: cid, user: user.id, action: 'sequence.set', detail: json });
      return send(200, { ok: true });
    }
    if (sub === '/members' && req.method === 'GET') {
      return send(200, db.prepare(`SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? ORDER BY u.name`).all(cid));
    }
    if (sub === '/invitations' && req.method === 'GET') {
      need(ADMIN);
      return send(200, db.prepare('SELECT id, email, role, created_at, expires_at, used_at, revoked_at FROM invitations WHERE company_id = ? AND kind = ? ORDER BY created_at DESC').all(cid, 'member'));
    }
    if (sub === '/invitations' && req.method === 'POST') {
      need(ADMIN);
      if (company.role === 'admin' && json.role === 'admin') throw new HttpError(403, 'Only the owner can invite another admin.');
      const inv = auth.createInvitation(db, { kind: 'member', email: json.email, companyId: cid, role: json.role, createdBy: user.id });
      // The link is shown to the admin to share personally. Nothing is emailed or messaged.
      return send(201, { id: inv.id, expires_at: inv.expires_at, link: `${baseUrl ?? `http://${req.headers.host}`}/activate?token=${inv.token}` });
    }
    const rv = sub.match(/^\/invitations\/([0-9a-f-]{36})\/revoke$/);
    if (rv && req.method === 'POST') {
      need(ADMIN);
      const r = db.prepare('UPDATE invitations SET revoked_at = ? WHERE id = ? AND company_id = ? AND used_at IS NULL AND revoked_at IS NULL').run(now(), rv[1], cid);
      if (!r.changes) throw new HttpError(404, 'No open invitation with that id.');
      audit(db, { company: cid, user: user.id, action: 'invitation.revoke', target: rv[1] });
      return send(200, { ok: true });
    }
    // ---- Home: all seven sections' records for the overview, cards and reports ----
    if (sub === '/home' && req.method === 'GET') {
      return send(200, home.homeData(db, { companyId: cid, user, role: company.role, gmail: gmail.status(db, cid), company }));
    }
    if (sub === '/feedback' && req.method === 'POST') {
      return send(201, home.addFeedback(db, { companyId: cid, user, role: company.role, input: json }));
    }
    if (sub === '/activity' && req.method === 'GET') {
      need(WRITE);
      return send(200, db.prepare(`SELECT a.action, a.target, a.outcome, a.created_at, u.name AS user FROM audit_events a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.company_id = ? ORDER BY a.created_at DESC LIMIT 100`).all(cid));
    }
    throw new HttpError(404, 'Not found.');
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      await handle(req, res);
    } catch (e) {
      // Validation errors are plain Errors without a code; anything else is unexpected.
      const status = e.status ?? (e.constructor === Error && !e.code ? 400 : 500);
      if (status === 500) console.error(e);
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: status === 500 ? 'Something went wrong. Nothing was changed.' : e.message }));
      } else res.end();
    }
  });
  server.db = db;
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 8080);
  createServer().listen(port, process.env.HOST ?? '127.0.0.1', () => console.log(`Social Desk on http://127.0.0.1:${port}`));
}
