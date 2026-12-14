import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { id, now, audit } from './db.mjs';

// Pilot identity layer: email + password with scrypt, server-side sessions, expiring single-use
// invitations. Kept behind this small module so a managed identity provider (e.g. WorkOS, already
// used by the licence service) can replace it without touching module code.
export const ROLES = ['owner', 'admin', 'manager', 'staff', 'viewer'];
const SESSION_HOURS = 12;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const token = () => randomBytes(32).toString('base64url');

export function hashPassword(pw) {
  checkPassword(pw);
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(pw, salt, 64).toString('base64')}`;
}

export function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 12 || pw.length > 200) throw new Error('Use a password of at least 12 characters.');
}

export function verifyPassword(pw, stored) {
  const [, salt, hash] = String(stored).split('$');
  if (!salt || !hash || typeof pw !== 'string' || pw.length > 200) return false;
  const a = scryptSync(pw, Buffer.from(salt, 'base64'), 64);
  const b = Buffer.from(hash, 'base64');
  return a.length === b.length && timingSafeEqual(a, b);
}

const DUMMY = hashPassword('placeholder-password-not-used');
const attempts = new Map(); // email -> {n, until}

export function login(db, email, pw) {
  const key = String(email ?? '').toLowerCase();
  const a = attempts.get(key);
  if (a && a.until > Date.now()) throw Object.assign(new Error('Too many attempts. Try again in a few minutes.'), { status: 429 });
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(key);
  const ok = verifyPassword(pw, user?.password_hash ?? DUMMY) && user && !user.disabled;
  if (!ok) {
    const n = (a?.n ?? 0) + 1;
    attempts.set(key, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
    audit(db, { user: user?.id ?? null, action: 'login', outcome: 'denied' });
    throw Object.assign(new Error('Email or password is incorrect.'), { status: 401 });
  }
  attempts.delete(key);
  audit(db, { user: user.id, action: 'login' });
  return createSession(db, user.id);
}

export function createSession(db, userId) {
  const t = token();
  const csrf = token();
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)')
    .run(sha(t), userId, csrf, now(), new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString());
  return { token: t, csrf };
}

export function sessionUser(db, t) {
  if (!t || t.length > 100) return null;
  const s = db.prepare(`SELECT s.csrf, s.expires_at, u.id, u.email, u.name, u.disabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha(t));
  if (!s || s.disabled || Date.parse(s.expires_at) < Date.now()) return null;
  return { id: s.id, email: s.email, name: s.name, csrf: s.csrf };
}

export function logout(db, t) {
  if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(t));
}

export function createInvitation(db, { kind, email, workspaceName = null, companyId = null, role = null, createdBy = null, days = 7 }) {
  const e = String(email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 200) throw new Error('Enter a valid email address.');
  if (kind === 'member' && !ROLES.includes(role)) throw new Error('Choose a role.');
  if (kind === 'member' && role === 'owner') throw new Error('Owners are created by activation only.');
  const t = token();
  const inv = { id: id(), kind, email: e, expires_at: new Date(Date.now() + days * 86400_000).toISOString() };
  db.prepare('INSERT INTO invitations VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(inv.id, sha(t), e, kind, workspaceName, companyId, role, createdBy, now(), inv.expires_at, null, null);
  audit(db, { company: companyId, user: createdBy, action: 'invitation.create', target: inv.id, detail: { kind, role } });
  return { ...inv, token: t };
}

export function findInvitation(db, t) {
  if (!t || t.length > 100) return null;
  const inv = db.prepare('SELECT * FROM invitations WHERE token_hash = ?').get(sha(t));
  if (!inv || inv.used_at || inv.revoked_at || Date.parse(inv.expires_at) < Date.now()) return null;
  return inv;
}
