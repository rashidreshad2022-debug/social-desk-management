import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Provider credentials are stored encrypted (AES-256-GCM) with a key that lives only in the server's
// environment (SD_SECRET_KEY, 32 bytes base64). The database alone cannot reveal them.
function key() {
  const raw = process.env.SD_SECRET_KEY;
  const k = raw ? Buffer.from(raw, 'base64') : null;
  if (!k || k.length !== 32) throw Object.assign(new Error('The server has no SD_SECRET_KEY set, so it cannot store account credentials yet. Ask your administrator.'), { status: 503 });
  return k;
}

export function seal(text) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${enc.toString('base64')}`;
}

export function open(sealed) {
  const [v, iv, tag, enc] = String(sealed).split('.');
  if (v !== 'v1') throw new Error('Unreadable credential.');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}
