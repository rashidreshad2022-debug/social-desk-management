// Company connections to outside services that the company itself owns and pays for (or uses for free).
// Today: the picture service, FLUX.1 [schnell] on the company's own Cloudflare account (Workers AI has a
// free daily allowance). An owner or admin pastes the Cloudflare account id and an API token on the
// Connections page; the token is encrypted with SD_SECRET_KEY like mailbox tokens. Nothing here depends on
// whoever wrote Social Desk: each copy keeps its own keys in its own database.
import { seal, open } from './secrets.mjs';
import { audit, now } from './db.mjs';
import { imageConfig, imageReady, imageName, makeImage } from './images.mjs';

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

function status(db, env, cid) {
  const r = row(db, cid);
  const cfg = pictureConfig(db, env, cid);
  return {
    picture: {
      connected: !!r, ready: imageReady(cfg), service: imageName(cfg) || null,
      account_hint: r ? JSON.parse(r.info).account_hint : null, connected_at: r?.connected_at ?? null,
      from_server: !r && imageReady(env.image), can_store: !!env.secret,
    },
  };
}

export async function handleServices({ db, env, user, company, sub, method, json }) {
  const cid = company.id;
  if (sub === '/connections' && method === 'GET') return status(db, env, cid);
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
