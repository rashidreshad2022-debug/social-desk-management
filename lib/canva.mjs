// Canva: each company connects its OWN Canva account (free or paid) on the Connections page, and Social Desk
// asks Canva to make real-looking photos for posts. It talks to Canva's official MCP server
// (https://mcp.canva.com/mcp) the standard way any MCP app does: OAuth 2.1 sign-in with PKCE and dynamic client
// registration, so the copy of Social Desk needs no Canva developer keys and nothing from whoever wrote it.
// Canva's tokens are stored encrypted with SD_SECRET_KEY. Only the picture description is sent to Canva.
import { createHash, randomBytes } from 'node:crypto';
import { picturePrompt } from './images.mjs';
import { readVideoStatus } from './videoplan.mjs';

export const canvaConfig = (env = process.env) => ({ url: env.SD_CANVA_MCP_URL || 'https://mcp.canva.com/mcp', poll: Math.max(10, Number(env.SD_CANVA_POLL_MS) || 3000) });
export const canvaRedirect = (base) => `${base}/oauth/canva/callback`;
const PROTOCOL = '2025-06-18';
const RATIO = { square: 'SQUARE_1_1', portrait: 'PORTRAIT_4_5', story: 'PORTRAIT_9_16', wide: 'LANDSCAPE_16_9' };
const INTENT = 'Make a realistic photo for a small-business social media post';
const b64url = (b) => Buffer.from(b).toString('base64url');
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw fail(`Canva answered ${r.status}.`);
  return r.json();
}
async function firstJson(urls) {
  for (const u of urls) { try { return await getJson(u); } catch { /* next */ } }
  return null;
}

// Where Canva signs people in (RFC 9728 protected-resource metadata, then RFC 8414 server metadata).
export async function discover(cfg) {
  const mcp = new URL(cfg.url);
  const path = mcp.pathname.replace(/\/$/, '');
  const prm = await firstJson([`${mcp.origin}/.well-known/oauth-protected-resource${path}`, `${mcp.origin}/.well-known/oauth-protected-resource`]);
  const issuer = new URL(prm?.authorization_servers?.[0] ?? mcp.origin);
  const ipath = issuer.pathname.replace(/\/$/, '');
  const as = await firstJson([
    `${issuer.origin}/.well-known/oauth-authorization-server${ipath}`, `${issuer.origin}/.well-known/oauth-authorization-server`,
    `${issuer.origin}/.well-known/openid-configuration${ipath}`, `${issuer.origin}${ipath}/.well-known/openid-configuration`,
  ]);
  if (!as?.authorization_endpoint || !as?.token_endpoint) throw fail('Canva sign-in could not be found. Try again later.');
  if (!as.registration_endpoint) throw fail('Canva does not accept new apps this way. Try again later.');
  return { authorize: as.authorization_endpoint, token: as.token_endpoint, register: as.registration_endpoint, resource: prm?.resource || cfg.url, scopes: prm?.scopes_supported ?? as.scopes_supported ?? [] };
}

// Step 1: register this copy of Social Desk with Canva and build the sign-in link.
export async function startSignIn(cfg, { redirectUri, state }) {
  const d = await discover(cfg);
  const reg = await fetch(d.register, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ client_name: 'Social Desk', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  });
  if (!reg.ok) throw fail(`Canva did not register Social Desk (${reg.status}).`);
  const client = await reg.json();
  if (!client.client_id) throw fail('Canva did not register Social Desk.');
  const verifier = b64url(randomBytes(32));
  const p = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri, code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state, resource: d.resource });
  if (d.scopes.length) p.set('scope', d.scopes.join(' '));
  return { url: `${d.authorize}?${p}`, pending: { verifier, client_id: client.client_id, client_secret: client.client_secret ?? null, token_endpoint: d.token, resource: d.resource } };
}

async function tokenRequest(endpoint, form) {
  const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(15_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw fail(`Canva did not give access (${j.error ?? r.status}).`);
  return j;
}
const withSecret = (s, form) => (s.client_secret ? { ...form, client_secret: s.client_secret } : form);
const keep = (s, t) => ({ ...s, access_token: t.access_token, refresh_token: t.refresh_token ?? s.refresh_token ?? null, expires_at: t.expires_in ? Date.now() + Number(t.expires_in) * 1000 : null });

// Step 2: Canva sends the person back with a code; swap it for tokens.
export async function finishSignIn(pending, { code, redirectUri }) {
  const t = await tokenRequest(pending.token_endpoint, withSecret(pending, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: pending.client_id, code_verifier: pending.verifier, resource: pending.resource }));
  const { verifier, ...rest } = pending;
  return keep(rest, t);
}
async function refresh(s) {
  if (!s.refresh_token) throw fail('Canva needs you to sign in again: Connections → Canva → Connect.', 401);
  return keep(s, await tokenRequest(s.token_endpoint, withSecret(s, { grant_type: 'refresh_token', refresh_token: s.refresh_token, client_id: s.client_id, resource: s.resource })));
}

// An MCP answer comes as JSON or as server-sent events; pick the message with our id.
async function readRpc(res, id) {
  const type = res.headers.get('content-type') ?? '';
  const text = await res.text();
  const msgs = [];
  if (type.includes('text/event-stream')) {
    for (const ev of text.split(/\r?\n\r?\n/)) {
      const data = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data) { try { msgs.push(JSON.parse(data)); } catch { /* skip */ } }
    }
  } else if (text) { const j = JSON.parse(text); msgs.push(...(Array.isArray(j) ? j : [j])); }
  const m = msgs.find((x) => x?.id === id);
  if (!m) throw fail('Canva gave no answer.');
  if (m.error) throw fail(`Canva said: ${String(m.error.message ?? 'error').slice(0, 300)}`);
  return m.result;
}

// A short MCP session: sign the requests, refresh the token once if Canva says it expired.
// save(newSecret) is called when the tokens change, so the caller can store them.
export function canvaSession(cfg, secret, save = () => {}) {
  let s = secret;
  let session = null;
  let n = 0;
  async function post(body, retry = true) {
    if (s.expires_at && s.expires_at < Date.now() + 30_000 && s.refresh_token) { s = await refresh(s); await save(s); }
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${s.access_token}`, 'mcp-protocol-version': PROTOCOL };
    if (session) headers['mcp-session-id'] = session;
    const res = await fetch(cfg.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    if (res.status === 401 && retry) { s = await refresh(s); await save(s); return post(body, false); }
    if (res.status === 401) throw fail('Canva needs you to sign in again: Connections → Canva → Connect.', 401);
    if (!res.ok && res.status !== 202) throw fail(`Canva answered ${res.status}.`);
    session = res.headers.get('mcp-session-id') ?? session;
    return res;
  }
  async function call(method, params) { const id = ++n; return readRpc(await post({ jsonrpc: '2.0', id, method, params }), id); }
  let ready = null;
  const open = () => (ready ??= (async () => {
    await call('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Social Desk', version: '1.0' } });
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  })());
  return {
    async tool(name, args) {
      await open();
      const r = await call('tools/call', { name, arguments: args });
      if (r?.isError) throw fail(`Canva said: ${String((r.content ?? []).map((b) => b.text).filter(Boolean).join(' ') || 'error').slice(0, 300)}`);
      return r;
    },
  };
}

const jsonOf = (r) => {
  if (r?.structuredContent) return r.structuredContent;
  for (const b of r?.content ?? []) if (b.type === 'text') { try { return JSON.parse(b.text); } catch { /* next */ } }
  return {};
};
const sniff = (b64) => {
  const b = Buffer.from(String(b64).slice(0, 24), 'base64');
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(1, 4).toString() === 'PNG') return 'image/png';
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
};
const canvaLink = (u) => (typeof u === 'string' && /^https:\/\/([a-z0-9-]+\.)*canva\.com\//i.test(u) ? u : null);

// Ask Canva for a photo and wait for it (about a minute at most). Returns { data: dataURL, link }.
export async function canvaPicture(cfg, secret, save, { picture, style = 'photo', format = 'square', wait = cfg.poll ?? 3000, tries = 40 }) {
  const c = canvaSession(cfg, secret, save);
  const args = { prompt: picturePrompt(picture, style).slice(0, 2000), user_intent: INTENT };
  if (RATIO[format]) args.aspectRatio = RATIO[format];
  const started = jsonOf(await c.tool('generate-image', args));
  const jobId = started.jobId ?? started.job_id;
  if (typeof jobId !== 'string') throw fail('Canva did not start the picture.');
  for (let i = 0; i < tries; i += 1) {
    await new Promise((r) => setTimeout(r, wait));
    const r = await c.tool('get-generate-image-job', { jobId, user_intent: INTENT });
    const j = jsonOf(r);
    if (j.status === 'FAILURE') throw fail(`Canva could not make it: ${String(j.failureMessage ?? j.failureType ?? 'unknown reason').slice(0, 200)}`);
    if (j.status !== 'SUCCESS') continue;
    let data = null; let link = null;
    for (const b of r.content ?? []) {
      if (!data && b.type === 'image' && sniff(b.data)) data = `data:${sniff(b.data)};base64,${b.data}`;
      if (!link && b.type === 'resource_link') link = canvaLink(b.uri);
    }
    if (data) return { data, link };
  }
  throw fail('Canva is still making the picture. It will be in your Canva account; try “New picture” in a minute.');
}

// ---- Video: a short real-looking clip from Canva's AI video (create-video, then get-video-generation-status) ----
const VIDEO_INTENT = 'Make a short real-looking video for a small-business social media post';
const findJob = (x, d = 0) => {
  if (!x || typeof x !== 'object' || d > 5) return null;
  if (typeof x.job_id === 'string') return x.job_id;
  for (const v of Object.values(x)) { const j = findJob(v, d + 1); if (j) return j; }
  return null;
};
// Starts the video and returns at once: { job_id, continuation_token, wait_seconds, ... }. Canva takes minutes.
export async function canvaStartVideo(cfg, secret, save, { spec }) {
  const r = jsonOf(await canvaSession(cfg, secret, save).tool('create-video', { ...spec, user_intent: VIDEO_INTENT }));
  const job = findJob(r);
  if (!job) throw fail('Canva did not start the video.');
  return { job_id: job, ...readVideoStatus(r) };
}
export async function canvaVideoStatus(cfg, secret, save, { job_id, continuation_token }) {
  return readVideoStatus(jsonOf(await canvaSession(cfg, secret, save).tool('get-video-generation-status', { job_id, continuation_token, user_intent: VIDEO_INTENT })));
}
