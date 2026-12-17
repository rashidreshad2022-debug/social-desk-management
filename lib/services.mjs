// Company connections to outside services that the company itself owns and pays for (or uses for free).
// Today: the picture service, FLUX.1 [schnell] on the company's own Cloudflare account (Workers AI has a
// free daily allowance). An owner or admin pastes the Cloudflare account id and an API token on the
// Connections page; the token is encrypted with SD_SECRET_KEY like mailbox tokens. Nothing here depends on
// whoever wrote Social Desk: each copy keeps its own keys in its own database.
import { seal, open } from './secrets.mjs';
import { audit, now } from './db.mjs';
import { imageConfig, imageReady, imageName, makeImage } from './images.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { proConfig, auphonicCheck, descriptCheck } from './proedit.mjs';
import { canvaRedirect, startSignIn, finishSignIn, canvaPicture, canvaStartVideo, canvaVideoStatus } from './canva.mjs';

const err = (status, message) => Object.assign(new Error(message), { status });
const ADMIN = ['owner', 'admin'];
const ACCOUNT = /^[0-9a-f]{32}$/i;

function row(db, cid) {
  return db.prepare("SELECT * FROM company_services WHERE company_id = ? AND kind = 'picture'").get(cid);
}

// The picture service for this company: its own Cloudflare account when connected, else the server's setting.
export function pictureConfig(db, env, cid) {
  const r = row(db, cid);
  if (r && env.secret) {
    try {
      const s = open(env.secret, r.secret_enc);
      return imageConfig({ SD_IMAGE_PROVIDER: 'cloudflare', SD_IMAGE_API_KEY: s.token, SD_CF_ACCOUNT_ID: s.account, SD_IMAGE_URL: env.image?.url || '' });
    } catch { /* the key changed: fall back below */ }
  }
  return env.image;
}

// ---- Canva: the company's own Canva account (signed in through Canva's MCP server) ----
const hash = (v) => createHash('sha256').update(v).digest('hex');
const canvaRow = (db, cid) => db.prepare("SELECT * FROM company_services WHERE company_id = ? AND kind = 'canva'").get(cid);
export const canvaConnected = (db, env, cid) => !!(env.secret && canvaRow(db, cid));
// A picture from the company's Canva account, or null when Canva is not connected. Tokens Canva renews are stored again.
export async function canvaPictureFor(db, env, cid, opts) {
  const r = env.secret && canvaRow(db, cid);
  if (!r) return null;
  let secret;
  try { secret = open(env.secret, r.secret_enc); } catch { return null; }
  const save = (s) => { db.prepare("UPDATE company_services SET secret_enc = ? WHERE company_id = ? AND kind = 'canva'").run(seal(env.secret, s), cid); };
  return canvaPicture(env.canva, secret, save, opts);
}
// Canva video for this company: start one, or ask how it is going.
function canvaSecret(db, env, cid) {
  const r = env.secret && canvaRow(db, cid);
  if (!r) throw err(409, 'Connect Canva first: Connections → Canva.');
  let secret;
  try { secret = open(env.secret, r.secret_enc); } catch { throw err(409, 'Connect Canva again: Connections → Canva.'); }
  const save = (s) => { db.prepare("UPDATE company_services SET secret_enc = ? WHERE company_id = ? AND kind = 'canva'").run(seal(env.secret, s), cid); };
  return [secret, save];
}
export const canvaVideoFor = (db, env, cid, spec) => { const [s, save] = canvaSecret(db, env, cid); return canvaStartVideo(env.canva, s, save, { spec }); };
export const canvaVideoStatusFor = (db, env, cid, job) => { const [s, save] = canvaSecret(db, env, cid); return canvaVideoStatus(env.canva, s, save, job); };
// Canva sends the person back here. The single-use state, stored (hashed) for 10 minutes, ties it to them.
export async function canvaCallback(db, env, { base, code, state, error }) {
  const p = state && db.prepare("SELECT * FROM company_services WHERE kind = 'canva_pending' AND json_extract(info, '$.state_hash') = ?").get(hash(state));
  if (!p) return { companyId: null, message: 'This Canva link expired. Start again from Connections.' };
  db.prepare("DELETE FROM company_services WHERE company_id = ? AND kind = 'canva_pending'").run(p.company_id);
  const cid = p.company_id;
  if (Date.parse(JSON.parse(p.info).expires_at) < Date.now()) return { companyId: cid, message: 'This Canva link expired. Press Connect again.' };
  if (error || !code) return { companyId: cid, message: 'Canva was not connected.' };
  const role = db.prepare('SELECT role FROM memberships WHERE user_id = ? AND company_id = ?').get(p.connected_by, cid)?.role;
  if (!ADMIN.includes(role)) return { companyId: cid, message: 'Your role cannot connect Canva.' };
  try {
    const secret = await finishSignIn(open(env.secret, p.secret_enc), { code, redirectUri: canvaRedirect(base) });
    db.prepare("INSERT INTO company_services (company_id, kind, secret_enc, info, connected_by, connected_at) VALUES (?, 'canva', ?, '{}', ?, ?) ON CONFLICT(company_id, kind) DO UPDATE SET secret_enc = excluded.secret_enc, connected_by = excluded.connected_by, connected_at = excluded.connected_at")
      .run(cid, seal(env.secret, secret), p.connected_by, now());
    audit(db, { company: cid, user: p.connected_by, action: 'connection.canva.connect' });
    return { companyId: cid, message: 'Canva is connected. Press “Make a test picture” to see it work.', ok: true };
  } catch (e) {
    return { companyId: cid, message: e.status === 503 ? e.message : 'Canva did not complete the connection. Try again.' };
  }
}

// ---- Video editors: the company's own Auphonic and/or Descript account (an API key each) ----
const EDITORS = { auphonic: { name: 'Auphonic', check: auphonicCheck, key: /^[A-Za-z0-9_.-]{16,200}$/ }, descript: { name: 'Descript', check: descriptCheck, key: /^[A-Za-z0-9_.:=+/-]{16,400}$/ } };
const editorRow = (db, cid, k) => db.prepare('SELECT * FROM company_services WHERE company_id = ? AND kind = ?').get(cid, `video_${k}`);
// The keys of the video editors this company connected (null for one that is not connected).
export function videoEditorKeys(db, secret, cid) {
  const out = {};
  for (const k of Object.keys(EDITORS)) {
    const r = secret && editorRow(db, cid, k);
    try { out[k] = r ? open(secret, r.secret_enc).key : null; } catch { out[k] = null; }
  }
  return out;
}
function editorStatus(db, env, cid) {
  const out = { can_store: !!env.secret };
  for (const k of Object.keys(EDITORS)) {
    const r = editorRow(db, cid, k);
    out[k] = { connected: !!(r && env.secret), connected_at: r?.connected_at ?? null, ...(r ? JSON.parse(r.info) : {}) };
  }
  return out;
}
async function handleEditors(db, env, user, company, sub, method, json) {
  const m = /^\/connections\/video\/(auphonic|descript)$/.exec(sub);
  if (!m) return undefined;
  if (!ADMIN.includes(company.role)) throw err(403, 'Only an owner or admin connects services.');
  const k = m[1], ed = EDITORS[k], cid = company.id;
  if (method === 'DELETE') {
    db.prepare('DELETE FROM company_services WHERE company_id = ? AND kind = ?').run(cid, `video_${k}`);
    audit(db, { company: cid, user: user.id, action: `connection.video.${k}.disconnect` });
    return status(db, env, cid);
  }
  if (method !== 'PUT') return undefined;
  if (!env.secret) throw err(503, 'Connections need SD_SECRET_KEY (24+ random characters) set on the server, so keys can be stored safely.');
  const key = String(json.key ?? '').trim();
  if (!ed.key.test(key)) throw err(400, `${ed.name} key: paste the whole API key ${ed.name} showed you.`);
  let info;
  try { info = await ed.check(env.pro ?? proConfig({}), key); } catch (e) { throw err(e.status === 409 ? 400 : 502, e.status === 409 ? `${ed.name} did not accept this key.` : e.message); }
  db.prepare("INSERT INTO company_services (company_id, kind, secret_enc, info, connected_by, connected_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(company_id, kind) DO UPDATE SET secret_enc = excluded.secret_enc, info = excluded.info, connected_by = excluded.connected_by, connected_at = excluded.connected_at")
    .run(cid, `video_${k}`, seal(env.secret, { key }), JSON.stringify(info), user.id, now());
  audit(db, { company: cid, user: user.id, action: `connection.video.${k}.connect` });
  return status(db, env, cid);
}

function status(db, env, cid) {
  const r = row(db, cid);
  const cv = canvaRow(db, cid);
  const cfg = pictureConfig(db, env, cid);
  return {
    picture: {
      connected: !!r, ready: imageReady(cfg), service: imageName(cfg) || null,
      account_hint: r ? JSON.parse(r.info).account_hint : null, connected_at: r?.connected_at ?? null,
      from_server: !r && imageReady(env.image), can_store: !!env.secret,
    },
    canva: { connected: !!(cv && env.secret), connected_at: cv?.connected_at ?? null, can_store: !!env.secret },
    video: editorStatus(db, env, cid),
  };
}

export async function handleServices({ db, env, user, company, sub, method, json, base }) {
  const cid = company.id;
  if (sub === '/connections' && method === 'GET') return status(db, env, cid);
  if (sub.startsWith('/connections/video/')) return handleEditors(db, env, user, company, sub, method, json);
  if (sub.startsWith('/connections/canva')) {
    if (!ADMIN.includes(company.role)) throw err(403, 'Only an owner or admin connects services.');
    if (sub === '/connections/canva/connect' && method === 'POST') {
      if (!env.secret) throw err(503, 'Connections need SD_SECRET_KEY (24+ random characters) set on the server, so keys can be stored safely.');
      const state = randomBytes(32).toString('base64url');
      let r;
      try { r = await startSignIn(env.canva, { redirectUri: canvaRedirect(base), state }); } catch (e) { throw err(502, e.message); }
      const info = JSON.stringify({ state_hash: hash(state), expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
      db.prepare("INSERT INTO company_services (company_id, kind, secret_enc, info, connected_by, connected_at) VALUES (?, 'canva_pending', ?, ?, ?, ?) ON CONFLICT(company_id, kind) DO UPDATE SET secret_enc = excluded.secret_enc, info = excluded.info, connected_by = excluded.connected_by, connected_at = excluded.connected_at")
        .run(cid, seal(env.secret, r.pending), info, user.id, now());
      return { url: r.url };
    }
    if (sub === '/connections/canva' && method === 'DELETE') {
      db.prepare("DELETE FROM company_services WHERE company_id = ? AND kind IN ('canva', 'canva_pending')").run(cid);
      audit(db, { company: cid, user: user.id, action: 'connection.canva.disconnect' });
      return status(db, env, cid);
    }
    if (sub === '/connections/canva/test' && method === 'POST') {
      if (!canvaConnected(db, env, cid)) throw err(409, 'Connect Canva first.');
      try {
        const r = await canvaPictureFor(db, env, cid, { picture: 'Two professionals in a bright modern office having a friendly job interview across a table, one smiling and taking notes. Medium shot at eye level.', format: 'wide' });
        audit(db, { company: cid, user: user.id, action: 'connection.canva.test', detail: { ok: true } });
        return { ok: true, data: r.data, link: r.link };
      } catch (e) {
        audit(db, { company: cid, user: user.id, action: 'connection.canva.test', detail: { ok: false } });
        throw err(e.status === 401 ? 409 : 502, e.message);
      }
    }
    return undefined;
  }
  if (!sub.startsWith('/connections/picture')) return undefined;
  if (!ADMIN.includes(company.role)) throw err(403, 'Only an owner or admin connects services.');
  if (sub === '/connections/picture' && method === 'PUT') {
    if (!env.secret) throw err(503, 'Connections need SD_SECRET_KEY (24+ random characters) set on the server, so keys can be stored safely.');
    const account = String(json.account_id ?? '').trim();
    const token = String(json.token ?? '').trim();
    if (!ACCOUNT.test(account)) throw err(400, 'Account ID: the 32 letters and numbers shown on your Cloudflare dashboard.');
    if (!/^[A-Za-z0-9_-]{30,200}$/.test(token)) throw err(400, 'API token: paste the whole token Cloudflare showed you.');
    const enc = seal(env.secret, { account, token });
    const info = JSON.stringify({ account_hint: `…${account.slice(-4)}` });
    db.prepare("INSERT INTO company_services (company_id, kind, secret_enc, info, connected_by, connected_at) VALUES (?, 'picture', ?, ?, ?, ?) ON CONFLICT(company_id, kind) DO UPDATE SET secret_enc = excluded.secret_enc, info = excluded.info, connected_by = excluded.connected_by, connected_at = excluded.connected_at")
      .run(cid, enc, info, user.id, now());
    audit(db, { company: cid, user: user.id, action: 'connection.picture.connect', detail: { service: 'cloudflare', account: `…${account.slice(-4)}` } });
    return status(db, env, cid);
  }
  if (sub === '/connections/picture' && method === 'DELETE') {
    db.prepare("DELETE FROM company_services WHERE company_id = ? AND kind = 'picture'").run(cid);
    audit(db, { company: cid, user: user.id, action: 'connection.picture.disconnect' });
    return status(db, env, cid);
  }
  // One test picture, so the owner sees the service works (it uses a little of the daily allowance).
  if (sub === '/connections/picture/test' && method === 'POST') {
    const cfg = pictureConfig(db, env, cid);
    if (!imageReady(cfg)) throw err(409, 'Connect the picture service first.');
    try {
      const data = await makeImage(cfg, { picture: 'A friendly small-business owner in a bright shop smiles at a customer across the counter. Medium shot at eye level.', style: 'photo', format: 'square' });
      audit(db, { company: cid, user: user.id, action: 'connection.picture.test', detail: { ok: true } });
      return { ok: true, data };
    } catch (e) {
      audit(db, { company: cid, user: user.id, action: 'connection.picture.test', detail: { ok: false } });
      throw err(502, `${e.message} Check the Account ID and that the token may use Workers AI.`);
    }
  }
  return undefined;
}
