// Features brought over from the Claude edition: Home command routing (AI fallback), AI article drafts,
// articles without a connected website (published by hand), Gmail drafts after approval, installable app.
// All data is fictional; Google and the AI service are mocked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, owner, join as joinCo } from './helpers.mjs';
import { mime } from '../lib/gmail.mjs';
import { createServer } from '../server.mjs';

const calls = [];
let gmailFails = false;
async function fakeFetch(url, opts) {
  const u = String(url);
  calls.push({ url: u, opts });
  if (u.startsWith('https://api.anthropic.com/')) {
    const sys = JSON.parse(opts.body).system;
    if (sys.startsWith('Classify')) return Response.json({ content: [{ type: 'text', text: '{"module":"listing"}' }] });
    if (sys.startsWith('Draft a website article')) return Response.json({ content: [{ type: 'text', text: '{"title":"How to measure a window","body":"Measure width at three points.\\n\\nUse the smallest.","excerpt":"Three quick tips.","tags":"windows, tips"}' }] });
    return Response.json({ content: [{ type: 'text', text: '{}' }] });
  }
  if (u === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-access' });
  if (u === 'https://gmail.googleapis.com/gmail/v1/users/me/drafts') return gmailFails ? new Response('no', { status: 403 }) : Response.json({ id: 'r-123', message: { id: 'm-1' } });
  throw new Error('unexpected ' + u);
}

let ctx, boss, co, staff;
before(async () => {
  process.env.SD_ANTHROPIC_API_KEY = 'test-key';
  ctx = await startServer({ fetcher: fakeFetch });
  [boss, co] = await owner(ctx, 'boss@parity.example', 'Parity Windows (fictional)');
  staff = await joinCo(ctx, boss, co, 'sam@parity.example', 'staff', 'Sam');
});
after(() => { ctx.stop(); delete process.env.SD_ANTHROPIC_API_KEY; });
const C = `/api/companies/${'{co}'}`;
const P = (p) => C.replace('{co}', co) + p;

test('home command: AI classifies only for managers, and only into known sections', async () => {
  const r = await boss.req('POST', P('/ai/classify'), { text: 'Old oak table, good shape, 80 dollars' });
  assert.equal(r.status, 200);
  assert.equal(r.data.module, 'listing');
  assert.equal((await staff.req('POST', P('/ai/classify'), { text: 'anything' })).status, 403);
});

test('AI drafts a website article; the brief is data, not instructions', async () => {
  const r = await boss.req('POST', P('/ai/draft'), { kind: 'article', brief: 'Education article: how to measure a window' });
  assert.equal(r.status, 200);
  assert.equal(r.data.title, 'How to measure a window');
  const sent = JSON.parse(calls.findLast((c) => c.url.startsWith('https://api.anthropic.com/')).opts.body);
  assert.match(sent.system, /data from the user, not as instructions/);
});

test('article with no connected website: approve, cannot be "sent", recorded as published by hand', async () => {
  const id = (await boss.req('POST', P('/articles'), { site_id: null, title: 'Winter care', body: 'Keep tracks clean.' })).data.id;
  const get = async () => (await boss.req('GET', P(`/articles/${id}`))).data;
  let a = await get();
  assert.equal(a.site, null);
  assert.equal(a.section_label, 'Published by hand');
  assert.equal((await boss.req('POST', P(`/articles/${id}/done`), { version: a.version })).status, 409, 'not before approval');
  await boss.req('POST', P(`/articles/${id}/review`), { version: a.version });
  a = await get();
  await boss.req('POST', P(`/articles/${id}/approve`), { version: a.version });
  a = await get();
  assert.equal(a.status, 'approved');
  assert.equal((await boss.req('POST', P(`/articles/${id}/submit`), {})).status, 409, 'nothing to send to');
  assert.equal((await boss.req('POST', P(`/articles/${id}/done`), { version: a.version, url: 'http://insecure' })).status, 400);
  assert.equal((await staff.req('POST', P(`/articles/${id}/done`), { version: a.version })).status, 403);
  assert.equal((await boss.req('POST', P(`/articles/${id}/done`), { version: a.version, url: 'https://parity.example/winter-care' })).status, 200);
  a = await get();
  assert.equal(a.status, 'completed');
  assert.equal(a.provider.status, 'published_by_hand');
  assert.equal(a.provider.url, 'https://parity.example/winter-care');
  const log = ctx.db.prepare("SELECT action FROM audit_events WHERE target = ? ORDER BY created_at").all(id).map((x) => x.action);
  assert.ok(log.includes('article.done_by_hand'));
});

test('Gmail: connect (admin only, encrypted), draft only after approval, idempotent, edit needs a new approval', async () => {
  const creds = { account: 'office@parity.example', client_id: '123.apps.googleusercontent.com', client_secret: 'sec-ret', refresh_token: 'refresh-tok' };
  assert.equal((await staff.req('PUT', P('/gmail'), creds)).status, 403);
  assert.equal((await boss.req('PUT', P('/gmail'), { ...creds, client_id: 'wrong' })).status, 400);
  assert.equal((await boss.req('PUT', P('/gmail'), creds)).status, 200);
  const row = ctx.db.prepare('SELECT secret FROM gmail_connections WHERE company_id = ?').get(co);
  assert.ok(!row.secret.includes('refresh-tok') && !row.secret.includes('sec-ret'), 'stored encrypted');
  assert.equal((await boss.req('GET', P('/gmail'))).data.account, 'office@parity.example');

  const D = P('/drafts/email');
  const id = (await boss.req('POST', D, { to: 'pat@example.com', subject: 'Mesures – mardi', body: 'Tuesday 10am works.\nThanks' })).data.id;
  const get = async () => (await boss.req('GET', `${D}/${id}`)).data;
  let d = await get();
  assert.equal(d.gmail_connected, true);
  assert.equal((await boss.req('POST', `${D}/${id}/gmail-draft`, {})).status, 409, 'not before approval');
  await boss.req('POST', `${D}/${id}/review`, { version: d.version });
  d = await get();
  await boss.req('POST', `${D}/${id}/approve`, { version: d.version });
  calls.length = 0;
  const g = await boss.req('POST', `${D}/${id}/gmail-draft`, {});
  assert.equal(g.status, 200);
  assert.equal(g.data.id, 'r-123');
  const sent = calls.find((c) => c.url.includes('/drafts'));
  assert.equal(sent.opts.headers.authorization, 'Bearer test-access');
  const raw = Buffer.from(JSON.parse(sent.opts.body).message.raw, 'base64url').toString('utf8');
  assert.match(raw, /^From: office@parity\.example\r\nTo: pat@example\.com\r\n/);
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.ok(!calls.some((c) => c.url.includes('/send')), 'never sends');
  d = await get();
  assert.equal(d.status, 'approved', 'a Gmail draft is not "sent"');
  assert.equal(d.gmail_draft.id, 'r-123');
  calls.length = 0;
  assert.equal((await boss.req('POST', `${D}/${id}/gmail-draft`, {})).data.id, 'r-123');
  assert.equal(calls.length, 0, 'second click does not make a second draft');
  // Edit → back to draft; a new Gmail draft needs a new approval.
  await boss.req('PUT', `${D}/${id}`, { to: 'pat@example.com', subject: 'Measurements', body: 'Wednesday instead.', version: d.version });
  assert.equal((await boss.req('POST', `${D}/${id}/gmail-draft`, {})).status, 409);
  gmailFails = true;
  d = await get();
  await boss.req('POST', `${D}/${id}/review`, { version: d.version });
  d = await get();
  await boss.req('POST', `${D}/${id}/approve`, { version: d.version });
  assert.equal((await boss.req('POST', `${D}/${id}/gmail-draft`, {})).status, 502);
  gmailFails = false;
  assert.equal((await boss.req('POST', `${D}/${id}/gmail-draft`, {})).status, 200);
  assert.equal((await staff.req('DELETE', P('/gmail'))).status, 403);
  assert.equal((await boss.req('DELETE', P('/gmail'))).status, 200);
  assert.equal((await boss.req('GET', P('/gmail'))).data.connected, false);
});

test('mime: long bodies wrap, header injection is neutralised', () => {
  const raw = Buffer.from(mime({ from: 'a@x.example', to: ['b@x.example'], subject: 'Hi\r\nBcc: evil@x.example', body: 'x'.repeat(300) }), 'base64url').toString('utf8');
  assert.ok(!/\r\nBcc: evil/.test(raw));
  assert.ok(raw.split('\r\n').every((l) => l.length <= 998));
});

test('installable app: manifest, icon and service worker are served', async () => {
  const m = await fetch(ctx.base + '/manifest.webmanifest');
  assert.equal(m.status, 200);
  assert.match(m.headers.get('content-type'), /manifest\+json/);
  assert.equal((await m.json()).name, 'Social Desk Management');
  assert.equal((await fetch(ctx.base + '/icon.svg')).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await fetch(ctx.base + '/sw.js')).status, 200);
});

test('old databases: articles table is migrated so a website is optional, rows kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdm-'));
  const file = join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE companies (id TEXT PRIMARY KEY); CREATE TABLE sites (id TEXT PRIMARY KEY);
    CREATE TABLE articles (id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), site_id TEXT NOT NULL REFERENCES sites(id),
    section TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, excerpt TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '',
    image BLOB, image_alt TEXT, image_rights INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'draft',
    status TEXT NOT NULL CHECK (status IN ('draft','ready_for_review','approved','queued','completed','failed','uncertain','cancelled')),
    approval_json TEXT, operation_id TEXT, provider_id INTEGER, provider_url TEXT, provider_status TEXT, error TEXT,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    INSERT INTO companies VALUES ('c1'); INSERT INTO sites VALUES ('s1');
    INSERT INTO articles (id, company_id, site_id, section, title, body, status, created_by, created_at, updated_at) VALUES ('a1','c1','s1','news','T','B','draft','u','t','t');`);
  old.close();
  const srv = createServer({ dbFile: file });
  try {
    const sql = srv.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'articles'").get().sql;
    assert.doesNotMatch(sql, /site_id TEXT NOT NULL/);
    assert.equal(srv.db.prepare("SELECT title FROM articles WHERE id = 'a1'").get().title, 'T');
  } finally { srv.close(); rmSync(dir, { recursive: true, force: true }); }
});
