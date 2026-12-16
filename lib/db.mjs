import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

// Relational storage is the source of truth for every business record (never browser storage).
// SQLite keeps the pilot dependency-free; the SQL is plain enough to move to PostgreSQL later.
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_user_id TEXT REFERENCES users(id),
  licence_status TEXT NOT NULL DEFAULT 'active', licence_expires_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  legal_name TEXT NOT NULL, trading_name TEXT, address TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
  gst_hst TEXT, pst TEXT, qst TEXT, rst TEXT, place_of_supply TEXT NOT NULL DEFAULT '',
  default_terms TEXT NOT NULL DEFAULT '', payment_instructions TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'America/Toronto', logo_png BLOB, logo_position TEXT NOT NULL DEFAULT 'left',
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (
  user_id TEXT NOT NULL REFERENCES users(id), company_id TEXT NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL CHECK (role IN ('owner','admin','manager','staff','viewer')),
  created_at TEXT NOT NULL, PRIMARY KEY (user_id, company_id));
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('activation','member')), workspace_name TEXT, company_id TEXT REFERENCES companies(id),
  role TEXT, created_by TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, revoked_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sequences (
  company_id TEXT NOT NULL REFERENCES companies(id), kind TEXT NOT NULL, year INTEGER NOT NULL,
  next_value INTEGER NOT NULL, PRIMARY KEY (company_id, kind, year));
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id),
  kind TEXT NOT NULL CHECK (kind IN ('quote','invoice')),
  number TEXT, revision INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('draft','issued','sent','accepted','paid','void')),
  client_id TEXT REFERENCES clients(id), client_json TEXT NOT NULL, body_json TEXT NOT NULL,
  subtotal_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  issued_on TEXT NOT NULL, until_on TEXT NOT NULL, source_quote_id TEXT REFERENCES documents(id),
  pdf BLOB, snapshot_json TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  issued_at TEXT, voided_at TEXT, void_reason TEXT, version INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS documents_number ON documents(company_id, number) WHERE number IS NOT NULL;
CREATE INDEX IF NOT EXISTS documents_company ON documents(company_id, kind, status);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), document_id TEXT NOT NULL REFERENCES documents(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), received_on TEXT NOT NULL, method TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', recorded_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency (
  company_id TEXT NOT NULL, key TEXT NOT NULL, document_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, key));
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY, company_id TEXT, user_id TEXT, action TEXT NOT NULL, target TEXT,
  outcome TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_company ON audit_events(company_id, created_at);
`;

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  if (!db.prepare('SELECT version FROM schema_version').get()) db.prepare('INSERT INTO schema_version VALUES (1)').run();
  // Simple company profile (owner, phone, email): added later, so older databases get the columns here.
  const cols = new Set(db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name));
  for (const c of ['owner_name', 'phone', 'email', 'province']) if (!cols.has(c)) db.exec(`ALTER TABLE companies ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`);
  return db;
}

export const now = () => new Date().toISOString();
export const id = () => randomUUID();

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function audit(db, { company = null, user = null, action, target = null, outcome = 'ok', detail = null }) {
  db.prepare('INSERT INTO audit_events VALUES (?,?,?,?,?,?,?,?)')
    .run(id(), company, user, action, target, outcome, detail ? JSON.stringify(detail).slice(0, 2000) : null, now());
}
