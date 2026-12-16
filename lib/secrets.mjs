import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

// Mailbox tokens are encrypted at rest with AES-256-GCM. The key comes from SD_SECRET_KEY (any long
// random string, kept outside the database). Without it, mailboxes cannot be connected.
const keyCache = new Map();
function key(secret) {
  if (!secret || secret.length < 24) throw Object.assign(new Error('Email connections need SD_SECRET_KEY (24+ random characters) set on the server.'), { status: 503 });
  if (!keyCache.has(secret)) keyCache.set(secret, scryptSync(secret, 'social-desk-mailbox-tokens', 32));
  return keyCache.get(secret);
}

export function seal(secret, value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}

export function open(secret, sealed) {
  const [v, iv, tag, data] = String(sealed).split('.');
  if (v !== 'v1') throw new Error('Unknown token format.');
  const d = createDecipheriv('aes-256-gcm', key(secret), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'));
}
