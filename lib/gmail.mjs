// Gmail connection for one customer-owned mailbox: OAuth (offline access), search, read, send, drafts.
// Plain fetch, no SDK. Endpoints can be pointed at a test double through the config object.
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

export function gmailConfig(env = process.env) {
  return {
    clientId: env.SD_GOOGLE_CLIENT_ID ?? '',
    clientSecret: env.SD_GOOGLE_CLIENT_SECRET ?? '',
    authUrl: env.SD_GOOGLE_AUTH_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: env.SD_GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token',
    revokeUrl: env.SD_GOOGLE_REVOKE_URL ?? 'https://oauth2.googleapis.com/revoke',
    apiBase: env.SD_GMAIL_API_BASE ?? 'https://gmail.googleapis.com/gmail/v1/users/me',
  };
}
export const gmailReady = (cfg) => !!(cfg.clientId && cfg.clientSecret);

export function authorizeUrl(cfg, { redirectUri, state, loginHint }) {
  const u = new URL(cfg.authUrl);
  const p = { client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code', scope: GMAIL_SCOPE, access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'true', state };
  if (loginHint) p.login_hint = loginHint;
  for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v);
  return u.toString();
}

async function tokenRequest(cfg, params) {
  const res = await fetch(cfg.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error === 'invalid_grant' ? 'Google no longer accepts this connection. Reconnect the mailbox.' : 'Google sign-in failed.'), { status: 502, reconnect: data.error === 'invalid_grant' });
  return { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: Date.now() + (Number(data.expires_in ?? 3600) - 60) * 1000 };
}

export const exchangeCode = (cfg, { code, redirectUri }) => tokenRequest(cfg, { code, redirect_uri: redirectUri, grant_type: 'authorization_code' });

// One client per mailbox. `tokens` is updated in place on refresh; `onRefresh` persists it.
export function client(cfg, tokens, onRefresh = () => {}) {
  async function access() {
    if (tokens.access_token && tokens.expires_at > Date.now()) return tokens.access_token;
    if (!tokens.refresh_token) throw Object.assign(new Error('Reconnect this mailbox.'), { status: 409, reconnect: true });
    const t = await tokenRequest(cfg, { refresh_token: tokens.refresh_token, grant_type: 'refresh_token' });
    tokens.access_token = t.access_token;
    tokens.expires_at = t.expires_at;
    onRefresh(tokens);
    return tokens.access_token;
  }
  async function call(method, path, body) {
    const res = await fetch(cfg.apiBase + path, { method, headers: { Authorization: `Bearer ${await access()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw Object.assign(new Error('Reconnect this mailbox.'), { status: 409, reconnect: true });
    if (!res.ok) throw Object.assign(new Error(`Gmail refused the request (${res.status}).`), { status: 502 });
    return data;
  }
  return {
    profile: () => call('GET', '/profile'),
    list: async (q, max = 25) => (await call('GET', `/messages?${new URLSearchParams({ q, maxResults: String(max) })}`)).messages ?? [],
    message: (id, format = 'full') => call('GET', `/messages/${encodeURIComponent(id)}?format=${format}`),
    send: (raw, threadId) => call('POST', '/messages/send', { raw, ...(threadId ? { threadId } : {}) }),
    // Moves a message to Gmail Trash (Gmail empties it after 30 days; until then it can be restored).
    trash: (id) => call('POST', `/messages/${encodeURIComponent(id)}/trash`),
    draft: (raw, threadId) => call('POST', '/drafts', { message: { raw, ...(threadId ? { threadId } : {}) } }),
    revoke: async () => { if (tokens.refresh_token) await fetch(`${cfg.revokeUrl}?token=${encodeURIComponent(tokens.refresh_token)}`, { method: 'POST' }).catch(() => {}); },
  };
}

// ---- message helpers ----------------------------------------------------------------------------
const b64url = (s) => Buffer.from(s, 'utf8').toString('base64url');
const unb64url = (s) => Buffer.from(String(s ?? ''), 'base64url').toString('utf8');

export function header(msg, name) {
  return msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';
}

export function parseAddress(v) {
  const m = String(v).match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2].trim(), addr: m[2].trim().toLowerCase() };
  return { name: String(v).trim(), addr: String(v).trim().toLowerCase() };
}

function decodeEntities(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
// Plain text of a message: the first text/plain part, else text/html stripped of tags.
export function bodyText(msg) {
  const parts = [];
  const walk = (p) => { if (!p) return; parts.push(p); (p.parts ?? []).forEach(walk); };
  walk(msg.payload);
  const plain = parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
  if (plain) return unb64url(plain.body.data).replace(/\r\n/g, '\n').trim();
  const html = parts.find((p) => p.mimeType === 'text/html' && p.body?.data);
  if (html) return decodeEntities(unb64url(html.body.data).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
  return decodeEntities(msg.snippet ?? '');
}

const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const encodeHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

// RFC 2822 message, base64url-encoded for Gmail. Header values are stripped of line breaks.
export function buildRaw({ from, to, subject, body, inReplyTo }) {
  const lines = [`From: ${clean(from)}`, `To: ${clean(to)}`, `Subject: ${encodeHeader(clean(subject))}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64'];
  if (inReplyTo) lines.push(`In-Reply-To: ${clean(inReplyTo)}`, `References: ${clean(inReplyTo)}`);
  const text = Buffer.from(String(body ?? '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return b64url(`${lines.join('\r\n')}\r\n\r\n${text}`);
}

export const openInGmail = (address, threadId) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${encodeURIComponent(threadId)}`;
