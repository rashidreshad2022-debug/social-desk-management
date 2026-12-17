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
-- Email Desk (schema 2). Mailbox tokens are stored encrypted (lib/secrets.mjs), never in plain text.
CREATE TABLE IF NOT EXISTS mailboxes (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), provider TEXT NOT NULL CHECK (provider IN ('gmail')),
  address TEXT NOT NULL, label TEXT NOT NULL, token_enc TEXT, status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','needs_reconnect','disconnected')),
  last_sync_at TEXT, last_error TEXT, connected_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS mailboxes_address ON mailboxes(company_id, address) WHERE status != 'disconnected';
CREATE TABLE IF NOT EXISTS email_items (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),
  message_id TEXT NOT NULL, thread_id TEXT NOT NULL, rfc_message_id TEXT, from_name TEXT NOT NULL, from_addr TEXT NOT NULL,
  subject TEXT NOT NULL, snippet TEXT NOT NULL, body_text TEXT NOT NULL, received_at TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('urgent','later','info')), kind TEXT NOT NULL, summary TEXT NOT NULL,
  draft_subject TEXT, draft_body TEXT, draft_source TEXT, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','sent','done')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS email_items_msg ON email_items(mailbox_id, message_id);
CREATE INDEX IF NOT EXISTS email_items_company ON email_items(company_id, state, category, received_at);
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), company_id TEXT NOT NULL REFERENCES companies(id),
  label TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
-- Team Work Center (schema 3).
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
  assignee_id TEXT REFERENCES users(id), created_by TEXT NOT NULL REFERENCES users(id),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high','urgent')), due_on TEXT,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','blocked','done')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, done_at TEXT, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS tasks_company ON tasks(company_id, status, assignee_id);
-- Posts & Scheduling (schema 4): a post with its caption, hashtags, channels, planned time and the poster/video design.
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), text TEXT NOT NULL, hashtags TEXT NOT NULL DEFAULT '',
  channels TEXT NOT NULL DEFAULT '[]', planned_at TEXT, tz TEXT NOT NULL, campaign TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '{}', design TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready_for_review','approved','done','cancelled')),
  approved_by TEXT REFERENCES users(id), approved_at TEXT, approved_digest TEXT, done_by TEXT REFERENCES users(id), done_at TEXT, done_url TEXT,
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS posts_company ON posts(company_id, status, planned_at);
-- Photo library (schema 5): the company's own real photos; Claude picks the one that suits each post.
CREATE TABLE IF NOT EXISTS post_photos (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), mime TEXT NOT NULL, bytes BLOB NOT NULL,
  description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS post_photos_company ON post_photos(company_id, created_at);
-- Company connections to services the company owns (schema 6): secrets encrypted with SD_SECRET_KEY.
CREATE TABLE IF NOT EXISTS company_services (
  company_id TEXT NOT NULL REFERENCES companies(id), kind TEXT NOT NULL, secret_enc TEXT NOT NULL, info TEXT NOT NULL DEFAULT '{}',
  connected_by TEXT NOT NULL REFERENCES users(id), connected_at TEXT NOT NULL, PRIMARY KEY (company_id, kind));
-- Marketplace (schema 7): listings with their photos and videos, and the company's pickup location.
CREATE TABLE IF NOT EXISTS market_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id), location TEXT NOT NULL, updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), title TEXT NOT NULL DEFAULT '', price TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  checks TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', written_by TEXT NOT NULL DEFAULT 'person',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','listed','sold','cancelled')),
  approved_by TEXT REFERENCES users(id), approved_at TEXT, approved_digest TEXT, listed_url TEXT, listed_at TEXT, sold_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS listings_company ON listings(company_id, status, updated_at);
CREATE TABLE IF NOT EXISTS listing_media (
  id TEXT PRIMARY KEY, listing_id TEXT NOT NULL REFERENCES listings(id), company_id TEXT NOT NULL REFERENCES companies(id),
  kind TEXT NOT NULL CHECK (kind IN ('photo','video')), mime TEXT NOT NULL, bytes BLOB NOT NULL, position INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS listing_media_listing ON listing_media(listing_id, position);
-- Marketplace buyer messages and publishing (schema 8). Facebook is not connected yet: replies wait to be sent.
CREATE TABLE IF NOT EXISTS market_auto (
  company_id TEXT PRIMARY KEY REFERENCES companies(id), auto_basic INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS market_publish (
  listing_id TEXT PRIMARY KEY REFERENCES listings(id), company_id TEXT NOT NULL REFERENCES companies(id), status TEXT NOT NULL,
  requested_by TEXT NOT NULL REFERENCES users(id), requested_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS market_threads (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), listing_id TEXT NOT NULL REFERENCES listings(id),
  buyer TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS market_threads_company ON market_threads(company_id, updated_at);
CREATE TABLE IF NOT EXISTS market_messages (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES market_threads(id), company_id TEXT NOT NULL REFERENCES companies(id),
  dir TEXT NOT NULL CHECK (dir IN ('in','out')), text TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
  offer TEXT NOT NULL DEFAULT '', pickup_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('received','needs_seller','ready','sent','declined')),
  decided_by TEXT REFERENCES users(id), decided_at TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS market_messages_thread ON market_messages(thread_id, created_at);
CREATE TABLE IF NOT EXISTS market_pickups (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), thread_id TEXT NOT NULL REFERENCES market_threads(id),
  listing_id TEXT NOT NULL REFERENCES listings(id), buyer TEXT NOT NULL, at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planned','done','cancelled')), created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS market_pickups_company ON market_pickups(company_id, at);
-- Video Editing (schema 10). The files live in the video folder; these rows say what each one is.
CREATE TABLE IF NOT EXISTS video_edits (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), title TEXT NOT NULL, file_name TEXT NOT NULL, ext TEXT NOT NULL,
  size INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0, duration REAL NOT NULL DEFAULT 0, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0,
  fps REAL NOT NULL DEFAULT 30, has_audio INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('uploading','analysing','ready','failed')), progress REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS video_edits_company ON video_edits(company_id, created_at);
CREATE TABLE IF NOT EXISTS video_versions (
  id TEXT PRIMARY KEY, edit_id TEXT NOT NULL REFERENCES video_edits(id), company_id TEXT NOT NULL REFERENCES companies(id), n INTEGER NOT NULL,
  instruction TEXT NOT NULL, base_id TEXT, plan TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','rendering','done','failed')), progress REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '',
  duration REAL, size INTEGER, subtitles TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (edit_id, n));
CREATE TABLE IF NOT EXISTS task_comments (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), company_id TEXT NOT NULL REFERENCES companies(id),
  user_id TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS task_comments_task ON task_comments(task_id, created_at);
`;

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  if (!db.prepare('SELECT version FROM schema_version').get()) db.prepare('INSERT INTO schema_version VALUES (10)').run();
  else db.prepare('UPDATE schema_version SET version = 10 WHERE version < 10').run();
  // Schema 9: Facebook's other item fields (tags, availability, meetup, hide from friends, SKU, pending) as JSON.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('listings') WHERE name = 'extra'").get()) db.exec("ALTER TABLE listings ADD COLUMN extra TEXT NOT NULL DEFAULT '{}'");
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
