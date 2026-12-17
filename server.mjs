import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { openDb, id, now, tx, audit } from './lib/db.mjs';
import * as auth from './lib/auth.mjs';
import * as billing from './lib/billing.mjs';
import { computeTotals } from './lib/money.mjs';
import { gmailConfig } from './lib/gmail.mjs';
import { aiConfig } from './lib/ai.mjs';
import { imageConfig } from './lib/images.mjs';
import { canvaConfig } from './lib/canva.mjs';
import { photoConfig } from './lib/photos.mjs';
import { handleEmail, oauthCallback, dailySort } from './lib/email.mjs';
import { overview } from './lib/overview.mjs';
import { handleTasks } from './lib/tasks.mjs';
import { handlePosts } from './lib/posts.mjs';
import { handleServices, canvaCallback } from './lib/services.mjs';
import { handleMarket, mediaBytes, addVideo, MAX_VIDEO } from './lib/market.mjs';
import { handleMarketMessages } from './lib/marketmsg.mjs';
import { photoBytes } from './lib/library.mjs';
import { proConfig } from './lib/proedit.mjs';
import { videoConfig, handleVideo, videoRaw, recoverVideoJobs } from './lib/videoedit.mjs';

const PUBLIC = new URL('./public/', import.meta.url);
const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/app.css': 'app.css', '/parser.js': 'parser.js', '/studio.js': 'studio.js', '/visuals.js': 'visuals.js', '/scenes.js': 'scenes.js', '/studio.css': 'studio.css' };
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const WRITE = ['owner', 'admin', 'manager'];
const ADMIN = ['owner', 'admin'];
const MODULES = [
  { key: 'billing', name: 'Quotes & Invoices', state: 'live', phase: 1 },
  { key: 'team', name: 'Team Work Center', state: 'live', phase: 2 },
  { key: 'website', name: 'Website Content Management', state: 'planned', phase: 2 },
  { key: 'email', name: 'Email Desk', state: 'live', phase: 3 },
  { key: 'posts', name: 'Posts & Scheduling', state: 'live', phase: 3 },
  { key: 'marketplace', name: 'Marketplace', state: 'live', phase: 3 },
  { key: 'video', name: 'Video Editing', state: 'live', phase: 3 },
];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function cookies(req) {
  return Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length === 2));
}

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

export function createServer({ dbFile = process.env.SD_DB_FILE ?? 'social-desk.db', secureCookies = process.env.SD_SECURE_COOKIES === '1', baseUrl = process.env.SD_BASE_URL, env: envIn = process.env } = {}) {
  const db = openDb(dbFile);
  // Mailbox tokens are encrypted with SD_SECRET_KEY; Gmail and Claude are only used when their keys are set.
  const env = { secret: envIn.SD_SECRET_KEY || null, gmail: gmailConfig(envIn), ai: aiConfig(envIn), image: imageConfig(envIn), canva: canvaConfig(envIn), photos: photoConfig(envIn), video: videoConfig(envIn, dbFile), pro: proConfig(envIn) };
  env.video.pro = env.pro; env.video.secret = env.secret;
  recoverVideoJobs(db);
  const baseOf = (req) => (baseUrl ?? `http://${req.headers.host}`).replace(/\/$/, '');
  const cookieFlags = `HttpOnly; Path=/; SameSite=Strict${secureCookies ? '; Secure' : ''}`;

  const membership = (userId, companyId) => db.prepare(`SELECT m.role, c.*, w.licence_status, w.licence_expires_at, w.owner_user_id
      FROM memberships m JOIN companies c ON c.id = m.company_id JOIN workspaces w ON w.id = c.workspace_id
      WHERE m.user_id = ? AND m.company_id = ?`).get(userId, String(companyId));

  const licenceActive = (m) => m.licence_status === 'active' && (!m.licence_expires_at || Date.parse(m.licence_expires_at) > Date.now());

  function companyView(c, role) {
    return {
      id: c.id, role, legal_name: c.legal_name, trading_name: c.trading_name, address: c.address, contact: c.contact,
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
    if (path === '/oauth/google/callback' && req.method === 'GET') {
      // Google returns here after the person allows access. The single-use state (stored server-side) ties it to them.
      const r = await oauthCallback(db, env, { base: baseOf(req), code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error') });
      const to = r.companyId ? `/#/c/${r.companyId}/email?notice=${encodeURIComponent(r.message)}` : `/#/?notice=${encodeURIComponent(r.message)}`;
      res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (path === '/oauth/canva/callback' && req.method === 'GET') {
      // Canva returns here after the owner signs in and allows Social Desk.
      const r = await canvaCallback(db, env, { base: baseOf(req), code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error') });
      const to = r.companyId ? `/#/c/${r.companyId}/connections?notice=${encodeURIComponent(r.message)}` : `/#/?notice=${encodeURIComponent(r.message)}`;
      res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (!path.startsWith('/api/')) throw new HttpError(404, 'Not found.');

    // Cross-site writes are refused: same-site cookie, Origin check, and a per-session CSRF token.
    if (req.method !== 'GET' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new HttpError(403, 'Cross-site request refused.');
    const sessionToken = cookies(req).sd_session;
    const user = auth.sessionUser(db, sessionToken);
    // A phone video for a listing comes as the raw file, not JSON.
    const videoUpload = req.method === 'POST' && /^\/api\/companies\/[0-9a-f-]{36}\/marketplace\/listings\/[0-9a-f-]{36}\/video$/.test(path);
    // A long video for Video Editing arrives in raw 32 MB pieces.
    const videoChunk = req.method === 'POST' && /^\/api\/companies\/[0-9a-f-]{36}\/video\/[0-9a-f-]{36}\/(chunk|music)$/.test(path);
    const json = req.method === 'GET' || videoUpload || videoChunk ? {} : await body(req, path.endsWith('/logo') || path.endsWith('/transcript') ? 8_000_000 : /\/marketplace(\/|$)/.test(path) ? 6_000_000 : /\/posts(\/|$)/.test(path) ? 1_200_000 : 300_000);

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
      need(ADMIN);
      const f = (k, max) => { const v = String(json[k] ?? '').replace(/\s+/g, ' ').trim(); if (v.length > max) throw new HttpError(400, `${k} is too long.`); return v; };
      const reg = f('gst_hst', 20).replace(/\s/g, '').toUpperCase();
      if (reg && !/^\d{9}(?:RT\d{4})?$/.test(reg)) throw new HttpError(400, 'GST/HST: use the verified 9-digit number or full RT account number.');
      if (!['left', 'centre', 'right'].includes(json.logo_position ?? 'left')) throw new HttpError(400, 'Choose a logo position.');
      const legal = f('legal_name', 220);
      if (!legal) throw new HttpError(400, 'Enter the legal name.');
      db.prepare(`UPDATE companies SET legal_name=?, trading_name=?, address=?, contact=?, gst_hst=?, pst=?, qst=?, rst=?, place_of_supply=?,
        default_terms=?, payment_instructions=?, timezone=?, logo_position=? WHERE id=?`)
        .run(legal, f('trading_name', 220), f('address', 220), f('contact', 220), reg || null, f('pst', 36) || null, f('qst', 36) || null, f('rst', 36) || null,
          f('place_of_supply', 100), f('default_terms', 1200), f('payment_instructions', 520), f('timezone', 60) || 'America/Toronto', json.logo_position ?? 'left', cid);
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
      const rows = db.prepare('SELECT * FROM documents WHERE company_id = ? ORDER BY updated_at DESC LIMIT 200').all(cid).map((r) => billing.present(db, r));
      return send(200, {
        drafts: rows.filter((r) => r.status === 'draft').length,
        overdue: rows.filter((r) => r.overdue).length,
        open_quotes: rows.filter((r) => r.kind === 'quote' && ['issued', 'sent'].includes(r.status)).length,
        outstanding_cents: rows.filter((r) => r.kind === 'invoice' && ['issued', 'sent'].includes(r.status)).reduce((a, r) => a + r.balance_cents, 0),
        recent: rows.slice(0, 5),
      });
    }
    if (sub === '/overview' && req.method === 'GET') {
      return send(200, overview(db, company, { period: url.searchParams.get('period') ?? 'month', year: url.searchParams.get('year') }));
    }
    if (sub.startsWith('/tasks')) {
      const r = handleTasks({ db, user, company, sub, method: req.method, json, url });
      if (r === undefined) throw new HttpError(404, 'Not found.');
      return send(200, r);
    }
    const pimg = sub.match(/^\/posts\/photos\/([0-9a-f-]{36})\/image$/);
    if (pimg && req.method === 'GET') {
      const r = photoBytes(db, cid, pimg[1]);
      if (!r) throw new HttpError(404, 'Photo not found.');
      res.writeHead(200, { 'Content-Type': r.mime, 'Cache-Control': 'private, max-age=86400' });
      return res.end(Buffer.from(r.bytes));
    }
    const lmedia = sub.match(/^\/marketplace\/listings\/([0-9a-f-]{36})\/media\/([0-9a-f-]{36})$/);
    if (lmedia && req.method === 'GET') {
      const r = mediaBytes(db, cid, lmedia[1], lmedia[2]);
      if (!r) throw new HttpError(404, 'Not found.');
      res.writeHead(200, { 'Content-Type': r.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' });
      return res.end(Buffer.from(r.bytes));
    }
    if (videoUpload) {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_VIDEO) throw new HttpError(413, 'The video is too large (50 MB at most). Record a shorter clip.'); chunks.push(c); }
      return send(201, addVideo(db, { company, user, lid: path.split('/').at(-2), type: req.headers['content-type'], bytes: Buffer.concat(chunks) }));
    }
    if (sub.startsWith('/video')) {
      if (await videoRaw({ db, env, user, company, sub, req, res, url })) return;
      const r = await handleVideo({ db, env, user, company, sub, method: req.method, json });
      if (r === undefined) throw new HttpError(404, 'Not found.');
      return send(200, r);
    }
    if (sub.startsWith('/marketplace')) {
      const r = (await handleMarketMessages({ db, env, user, company, sub, method: req.method, json })) ?? (await handleMarket({ db, env, user, company, sub, method: req.method, json }));
      if (r === undefined) throw new HttpError(404, 'Not found.');
      return send(200, r);
    }
    if (sub.startsWith('/connections')) {
      const r = await handleServices({ db, env, user, company, sub, method: req.method, json, base: baseOf(req) });
      if (r === undefined) throw new HttpError(404, 'Not found.');
      return send(200, r);
    }
    if (sub.startsWith('/posts')) {
      const r = await handlePosts({ db, env, user, company, sub, method: req.method, json, url });
      if (r === undefined) throw new HttpError(404, 'Not found.');
      return send(200, r);
    }
    if (sub.startsWith('/email')) {
      const r = await handleEmail({ db, env, user, company, sub, method: req.method, json, url, base: baseOf(req) });
      if (r === undefined) throw new HttpError(404, 'Not found.');
      return send(200, r);
    }
    if (sub === '/documents' && req.method === 'GET') {
      const rows = billing.search(db, cid, { q: url.searchParams.get('q') ?? '', kind: url.searchParams.get('kind') ?? '', status: url.searchParams.get('status') ?? '' });
      return send(200, rows.map((r) => billing.present(db, r)));
    }
    if (sub === '/documents' && req.method === 'POST') {
      need(WRITE);
      const key = req.headers['idempotency-key'];
      if (key && !/^[A-Za-z0-9-]{8,80}$/.test(key)) throw new HttpError(400, 'Invalid idempotency key.');
      const r = billing.createDraft(db, { companyId: cid, userId: user.id, kind: json.kind, input: json, idemKey: key });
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
        billing.updateDraft(db, { companyId: cid, userId: user.id, docId, input: json, version: json.version });
        return send(200, billing.present(db, billing.getDoc(db, cid, docId)));
      }
      if (action === '/issue' && req.method === 'POST') {
        const number = await billing.issue(db, { company, userId: user.id, docId, version: json.version });
        return send(200, { number });
      }
      if (action === '/status' && req.method === 'POST') {
        billing.setStatus(db, { companyId: cid, userId: user.id, docId, status: json.status, reason: json.reason });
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
    }
    if (sub === '/sequences' && req.method === 'PUT') {
      need(ADMIN);
      billing.setSequenceStart(db, cid, json.kind === 'quote' ? 'quote' : 'invoice', json.year, json.start);
      audit(db, { company: cid, user: user.id, action: 'sequence.set', detail: json });
      return send(200, { ok: true });
    }
    if (sub === '/members' && req.method === 'GET') {
      return send(200, db.prepare(`SELECT u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? ORDER BY u.name`).all(cid));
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
  server.env = env;
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 8080);
  const server = createServer();
  server.listen(port, process.env.HOST ?? '127.0.0.1', () => console.log(`Social Desk on http://127.0.0.1:${port}`));
  // Daily email sorting: checks every 30 minutes and sorts each mailbox once a day after 7:00 local time. It never sends.
  const tick = () => dailySort(server.db, server.env).catch((e) => console.error('email sort', e.message));
  setInterval(tick, 30 * 60_000).unref();
  setTimeout(tick, 60_000).unref();
}
