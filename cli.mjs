#!/usr/bin/env node
// Seller-side admin commands. Run on the server that hosts the app; nothing is emailed.
//   node cli.mjs activation --email owner@client.example --workspace "Client Inc." [--days 7]
//   node cli.mjs licence --email owner@client.example --status active|suspended [--expires 2027-12-31]
//   node cli.mjs revoke-invitation --email someone@example.com
import { parseArgs } from 'node:util';
import { openDb, now, audit } from './lib/db.mjs';
import { createInvitation } from './lib/auth.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const { values: a } = parseArgs({ args: rest, options: { email: { type: 'string' }, workspace: { type: 'string' }, days: { type: 'string' }, status: { type: 'string' }, expires: { type: 'string' } } });
const db = openDb(process.env.SD_DB_FILE ?? 'social-desk.db');
const base = process.env.SD_BASE_URL ?? 'http://127.0.0.1:8080';

if (cmd === 'activation') {
  const inv = createInvitation(db, { kind: 'activation', email: a.email, workspaceName: a.workspace ?? null, days: Number(a.days ?? 7) });
  console.log(`Activation link for ${inv.email} (expires ${inv.expires_at}):\n${base}/activate?token=${inv.token}`);
  console.log('Share it with the customer yourself. It works once.');
} else if (cmd === 'licence') {
  if (!['active', 'suspended'].includes(a.status)) throw new Error('--status active|suspended');
  const ws = db.prepare('SELECT w.id FROM workspaces w JOIN users u ON u.id = w.owner_user_id WHERE u.email = ?').get(String(a.email).toLowerCase());
  if (!ws) throw new Error('No workspace owned by that email.');
  db.prepare('UPDATE workspaces SET licence_status = ?, licence_expires_at = ? WHERE id = ?').run(a.status, a.expires ?? null, ws.id);
  audit(db, { action: 'licence.set', target: ws.id, detail: { status: a.status, expires: a.expires ?? null } });
  console.log(`Licence for ${a.email}: ${a.status}${a.expires ? ` until ${a.expires}` : ''}. No data was changed.`);
} else if (cmd === 'revoke-invitation') {
  const r = db.prepare('UPDATE invitations SET revoked_at = ? WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL').run(now(), String(a.email).toLowerCase());
  console.log(`Revoked ${r.changes} open invitation(s).`);
} else {
  console.log('Commands: activation, licence, revoke-invitation');
}
