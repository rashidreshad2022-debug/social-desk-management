#!/usr/bin/env node
// Seller tool for Social Desk Management activation codes. Run on YOUR computer only.
//   node licence.mjs init  --key ~/social-desk-private-key.json   (once: makes your key pair, writes the public key into the app)
//   node licence.mjs issue --key ~/social-desk-private-key.json --uid <Installation ID> [--email owner@client.ca] --customer "Client Inc." [--expires 2027-12-31] [--plan standard]
// Keep the private key file secret and backed up. Never commit it. Anyone with it can make codes.
import { generateKeyPairSync, createPrivateKey, sign, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const [cmd, ...rest] = process.argv.slice(2);
const { values: a } = parseArgs({ args: rest, options: { key: { type: 'string' }, email: { type: 'string' }, customer: { type: 'string' }, expires: { type: 'string' }, plan: { type: 'string' }, app: { type: 'string' }, uid: { type: 'string' } } });
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const APP = a.app ?? fileURLToPath(new URL('../social-desk-management/skills/social-desk-management/app/licence.js', import.meta.url));

if (cmd === 'init') {
  if (!a.key) throw new Error('--key <path to save your private key>');
  if (existsSync(a.key)) throw new Error('That key file already exists. Keep using it; a new key would make old codes invalid.');
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  writeFileSync(a.key, JSON.stringify(privateKey.export({ format: 'jwk' })), { mode: 0o600, flag: 'wx' });
  const pub = publicKey.export({ format: 'jwk' });
  const src = readFileSync(APP, 'utf8').replace(/const PUBLIC_KEY = \{[^}]*\};/, `const PUBLIC_KEY = ${JSON.stringify({ kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y })};`);
  writeFileSync(APP, src);
  console.log(`Private key saved to ${a.key} (keep it secret).\nPublic key written into ${APP}.`);
} else if (cmd === 'issue') {
  if (!a.key || (!a.uid && !a.email)) throw new Error('--key and --uid (Installation ID from the activation screen) or --email are required');
  if (a.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) throw new Error('invalid --email');
  if (a.uid && !/^[A-Za-z0-9_-]{4,100}$/.test(a.uid)) throw new Error('invalid --uid');
  if (a.expires && !/^\d{4}-\d{2}-\d{2}$/.test(a.expires)) throw new Error('--expires YYYY-MM-DD');
  const key = createPrivateKey({ key: JSON.parse(readFileSync(a.key, 'utf8')), format: 'jwk' });
  const payload = b64u(JSON.stringify({ id: randomUUID(), ...(a.uid ? { uid: a.uid } : {}), ...(a.email ? { email: a.email.trim().toLowerCase() } : {}), customer: a.customer ?? '', plan: a.plan ?? 'standard', expires: a.expires ?? null, issued: new Date().toISOString().slice(0, 10) }));
  const sig = sign('sha256', Buffer.from(`SDM1.${payload}`), { key, dsaEncoding: 'ieee-p1363' });
  console.log(`SDM1.${payload}.${b64u(sig)}`);
} else {
  console.log('Commands: init, issue');
}
