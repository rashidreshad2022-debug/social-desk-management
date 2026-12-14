import { createHash, randomUUID } from 'node:crypto';
import { id, now, tx, audit } from './db.mjs';
import { seal, open } from './secret.mjs';
import { makeArticle, sendArticle } from '../vendor/website/publish.mjs';

// Website Content Management. Draft → ready for review → approved (exact content digest) → submitted.
// Any edit after approval cancels it. Only allow-listed sections can receive anything. WordPress is the
// first adapter (through the Social Desk WordPress bridge plugin in vendor/website); Wix and custom CMS
// adapters exist in vendor/ but are not switched on here until each is verified on a real site.
export const WEBSITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), provider TEXT NOT NULL CHECK (provider IN ('wordpress')),
  name TEXT NOT NULL, url TEXT NOT NULL, username TEXT NOT NULL, secret TEXT NOT NULL, sections_json TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, disconnected_at TEXT);
CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), site_id TEXT REFERENCES sites(id),
  section TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, excerpt TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '',
  image BLOB, image_alt TEXT, image_rights INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'draft',
  status TEXT NOT NULL CHECK (status IN ('draft','ready_for_review','approved','queued','completed','failed','uncertain','cancelled')),
  approval_json TEXT, operation_id TEXT, provider_id INTEGER, provider_url TEXT, provider_status TEXT, error TEXT,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS articles_company ON articles(company_id, status);
`;

// Older databases required a website for every article. Articles may now be written with no website
// connected; the person publishes them by hand and records it. Rebuild the table once to allow that.
export function migrateWebsite(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'articles'").get()?.sql ?? '';
  if (!/site_id TEXT NOT NULL/.test(sql)) return;
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    tx(db, () => {
      const create = WEBSITE_SCHEMA.match(/CREATE TABLE IF NOT EXISTS articles \([\s\S]*?\);/)[0];
      db.exec(`ALTER TABLE articles RENAME TO articles_old; ${create}
        INSERT INTO articles SELECT * FROM articles_old; DROP TABLE articles_old;
        CREATE INDEX IF NOT EXISTS articles_company ON articles(company_id, status);`);
    });
  } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

const MANAGE = ['owner', 'admin', 'manager'];
const ADMIN = ['owner', 'admin'];
const APPROVAL_HOURS = 24;
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v, max, what, required = true) => {
  const s = String(v ?? '').trim();
  if ((required && !s) || s.length > max) throw fail(400, `Enter ${what} (max ${max} characters).`);
  return s;
};

function parseSections(list) {
  if (!Array.isArray(list) || !list.length || list.length > 30) throw fail(400, 'Add at least one website section (max 30).');
  const out = {};
  for (const s of list) {
    const key = String(s?.key ?? '').toLowerCase().trim();
    if (!/^[a-z0-9-]{1,64}$/.test(key)) throw fail(400, 'Section keys use lowercase letters, digits and dashes.');
    const cat = Number(s.category_id);
    if (!Number.isSafeInteger(cat) || cat < 1) throw fail(400, `Section ${key}: enter the WordPress category ID (a whole number).`);
    if (out[key]) throw fail(400, `Section ${key} is listed twice.`);
    out[key] = { label: text(s.label || key, 80, 'a section label'), category_id: cat, direct_publish: s.direct_publish === true,
      aliases: String(s.aliases ?? '').split(',').map((a) => a.trim()).filter(Boolean).slice(0, 10) };
  }
  return out;
}

export function connectSite(db, { companyId, user, role, input }) {
  if (!ADMIN.includes(role)) throw fail(403, 'Only the owner or an admin can connect a website.');
  if (input.provider !== 'wordpress') throw fail(400, 'WordPress is the website type available now. Wix and custom CMS follow after testing.');
  let u;
  try { u = new URL(String(input.url)); } catch { throw fail(400, 'Enter the site address, starting with https://'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.port) throw fail(400, 'Use the plain https:// address of the site.');
  const username = text(input.username, 60, 'the WordPress service user name');
  if (username.includes(':')) throw fail(400, 'User names cannot contain a colon.');
  const password = text(input.app_password, 200, 'the WordPress application password');
  const sections = parseSections(input.sections);
  const sid = id();
  db.prepare('INSERT INTO sites VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(sid, companyId, 'wordpress', text(input.name || u.host, 120, 'a site name'), u.origin, username, seal(password), JSON.stringify(sections), user.id, now(), null);
  audit(db, { company: companyId, user: user.id, action: 'website.connect', target: sid, detail: { url: u.origin, sections: Object.keys(sections) } });
  return sid;
}

export function disconnectSite(db, { companyId, user, role, siteId }) {
  if (!ADMIN.includes(role)) throw fail(403, 'Only the owner or an admin can disconnect a website.');
  const r = db.prepare('UPDATE sites SET disconnected_at = ?, secret = ? WHERE id = ? AND company_id = ? AND disconnected_at IS NULL').run(now(), 'removed', String(siteId), companyId);
  if (!r.changes) throw fail(404, 'Not found.');
  audit(db, { company: companyId, user: user.id, action: 'website.disconnect', target: siteId });
}

export function listSites(db, companyId) {
  return db.prepare('SELECT id, name, url, provider, username, sections_json, created_at FROM sites WHERE company_id = ? AND disconnected_at IS NULL ORDER BY name')
    .all(companyId).map((s) => ({ id: s.id, name: s.name, url: s.url, provider: s.provider, username: s.username, created_at: s.created_at,
      sections: Object.entries(JSON.parse(s.sections_json)).map(([key, v]) => ({ key, label: v.label, direct_publish: v.direct_publish })) }));
}

function site(db, companyId, siteId) {
  const s = db.prepare('SELECT * FROM sites WHERE id = ? AND company_id = ? AND disconnected_at IS NULL').get(String(siteId), companyId);
  if (!s) throw fail(400, 'Choose a connected website of this company.');
  return { ...s, sections: JSON.parse(s.sections_json) };
}

function readArticle(input, s) {
  if (!s) {
    let image = null;
    if (input.image_b64) {
      image = Buffer.from(String(input.image_b64), 'base64');
      if (input.image_rights !== true) throw fail(400, 'Confirm you have the right to use this image.');
      if (image.length > 4_000_000) throw fail(400, 'The image is larger than 4 MB.');
    }
    return { section: 'by-hand', mode: 'by_hand', title: text(input.title, 200, 'a title'), body: text(input.body, 60000, 'the article text'),
      excerpt: text(input.excerpt, 600, 'an excerpt', false), tags: text(input.tags, 300, 'tags', false),
      image, image_alt: image ? text(input.image_alt, 300, 'image alt text') : null, image_rights: image ? 1 : 0 };
  }
  const section = String(input.section ?? '');
  if (!Object.hasOwn(s.sections, section)) throw fail(400, 'That section is not on this site\'s allowed list.');
  const mode = input.mode === 'publish' ? 'publish' : 'draft';
  if (mode === 'publish' && !s.sections[section].direct_publish) throw fail(400, 'Publishing straight to this section is not allowed. Send it as a WordPress draft.');
  let image = null;
  if (input.image_b64) {
    image = Buffer.from(String(input.image_b64), 'base64');
    if (input.image_rights !== true) throw fail(400, 'Confirm you have the right to use this image.');
  }
  return {
    section, mode, title: text(input.title, 200, 'a title'), body: text(input.body, 60000, 'the article text'),
    excerpt: text(input.excerpt, 600, 'an excerpt', false), tags: text(input.tags, 300, 'tags', false),
    image, image_alt: image ? text(input.image_alt, 300, 'image alt text') : null, image_rights: image ? 1 : 0,
  };
}

export function createArticle(db, { companyId, user, role, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot write website articles.');
  const s = input.site_id ? site(db, companyId, input.site_id) : null;
  const a = readArticle(input, s);
  if (s) makeArticle({ ...a, alt: a.image_alt ?? undefined }, a.mode, randomUUID(), a.image ?? undefined); // same checks the adapter will apply
  const aid = id();
  db.prepare(`INSERT INTO articles (id, company_id, site_id, section, title, body, excerpt, tags, image, image_alt, image_rights, mode, status, created_by, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'draft', ?,?,?)`)
    .run(aid, companyId, s?.id ?? null, a.section, a.title, a.body, a.excerpt, a.tags, a.image, a.image_alt, a.image_rights, a.mode, user.id, now(), now());
  audit(db, { company: companyId, user: user.id, action: 'article.create', target: aid });
  return aid;
}

export function getArticle(db, companyId, articleId) {
  const a = db.prepare('SELECT * FROM articles WHERE id = ? AND company_id = ?').get(String(articleId), companyId);
  if (!a) throw fail(404, 'Not found.');
  return a;
}

const digestOf = (a, s) => createHash('sha256').update(JSON.stringify([s?.id ?? null, s?.url ?? null, a.section, a.mode, a.title, a.body, a.excerpt, a.tags, a.image ? createHash('sha256').update(a.image).digest('hex') : null, a.image_alt])).digest('hex');

export function present(db, a) {
  const s = a.site_id ? db.prepare('SELECT id, name, url, sections_json FROM sites WHERE id = ?').get(a.site_id) : null;
  const approval = a.approval_json ? JSON.parse(a.approval_json) : null;
  const author = db.prepare('SELECT name FROM users WHERE id = ?').get(a.created_by)?.name;
  return {
    id: a.id, site: s ? { id: s.id, name: s.name, url: s.url } : null, section: a.section,
    section_label: s ? JSON.parse(s.sections_json)[a.section]?.label ?? a.section : 'Published by hand',
    title: a.title, body: a.body, excerpt: a.excerpt, tags: a.tags, has_image: !!a.image, image_alt: a.image_alt, mode: a.mode, status: a.status,
    approval: approval && { by: approval.by_name, at: approval.at, expires_at: approval.expires_at, mode: approval.mode },
    provider: { id: a.provider_id, url: a.provider_url, status: a.provider_status }, error: a.error,
    author, created_at: a.created_at, updated_at: a.updated_at, version: a.version,
  };
}

export function listArticles(db, companyId, { status = '' } = {}) {
  return db.prepare(`SELECT * FROM articles WHERE company_id = ? AND (? = '' OR status = ?) ORDER BY updated_at DESC LIMIT 200`).all(companyId, status, status).map((a) => present(db, a));
}

export function updateArticle(db, { companyId, user, role, articleId, input }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot edit website articles.');
  return tx(db, () => {
    const a0 = getArticle(db, companyId, articleId);
    if (!['draft', 'ready_for_review', 'approved', 'failed'].includes(a0.status)) throw fail(409, `This article is ${a0.status.replace(/_/g, ' ')} and cannot be edited.`);
    if (Number(input.version) !== a0.version) throw fail(409, 'This article changed meanwhile. Reload it.');
    const sid = Object.hasOwn(input, 'site_id') ? input.site_id : a0.site_id;
    const s = sid ? site(db, companyId, sid) : null;
    const keepImage = !input.image_b64 && input.remove_image !== true;
    const a = readArticle({ ...input, image_b64: input.image_b64 ?? null, image_rights: keepImage ? true : input.image_rights }, s);
    if (keepImage && a0.image) { a.image = a0.image; a.image_alt = text(input.image_alt ?? a0.image_alt, 300, 'image alt text'); a.image_rights = 1; }
    // Editing always returns the article to draft: any earlier approval no longer applies.
    db.prepare(`UPDATE articles SET site_id=?, section=?, title=?, body=?, excerpt=?, tags=?, image=?, image_alt=?, image_rights=?, mode=?, status='draft',
      approval_json=NULL, error=NULL, updated_at=?, version=version+1 WHERE id=?`)
      .run(s?.id ?? null, a.section, a.title, a.body, a.excerpt, a.tags, a.image, a.image_alt, a.image_rights, a.mode, now(), a0.id);
    audit(db, { company: companyId, user: user.id, action: 'article.update', target: a0.id, detail: a0.approval_json ? { approval: 'cancelled by edit' } : null });
  });
}

export function requestReview(db, { companyId, user, role, articleId, version }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot do this.');
  const r = db.prepare(`UPDATE articles SET status='ready_for_review', updated_at=?, version=version+1 WHERE id=? AND company_id=? AND status IN ('draft','failed') AND version=?`)
    .run(now(), String(articleId), companyId, Number(version));
  if (!r.changes) throw fail(409, 'Only a current draft can be sent for review. Reload it.');
  audit(db, { company: companyId, user: user.id, action: 'article.ready_for_review', target: articleId });
}

export function approve(db, { companyId, user, role, articleId, version }) {
  if (!ADMIN.includes(role) && role !== 'manager') throw fail(403, 'Your role cannot approve.');
  return tx(db, () => {
    const a = getArticle(db, companyId, articleId);
    if (a.status !== 'ready_for_review' || a.version !== Number(version)) throw fail(409, 'Approve only the version you reviewed. Reload it.');
    const s = a.site_id ? site(db, companyId, a.site_id) : null;
    const approval = { by: user.id, by_name: user.name, at: now(), expires_at: new Date(Date.now() + APPROVAL_HOURS * 3600_000).toISOString(), digest: digestOf(a, s), mode: a.mode, site: s?.url ?? null, section: a.section };
    db.prepare(`UPDATE articles SET status='approved', approval_json=?, updated_at=?, version=version+1 WHERE id=?`).run(JSON.stringify(approval), now(), a.id);
    audit(db, { company: companyId, user: user.id, action: 'article.approve', target: a.id, detail: { site: s?.url ?? 'by hand', section: a.section, mode: a.mode, digest: approval.digest } });
  });
}

// Execute an approved article. Role, connection, section and approval are all checked again here.
export async function submit(db, { companyId, user, role, articleId, fetcher = fetch }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot do this.');
  const prep = tx(db, () => {
    const a = getArticle(db, companyId, articleId);
    if (!['approved', 'uncertain'].includes(a.status)) throw fail(409, 'Only an approved article can be sent.');
    if (!a.site_id) throw fail(409, 'No website is connected for this article. Publish it yourself, then record it with "I published it".');
    const s = site(db, companyId, a.site_id);
    const ap = JSON.parse(a.approval_json ?? 'null');
    if (!ap || ap.digest !== digestOf(a, s)) throw fail(409, 'The approval does not match this content any more. Send it for review again.');
    if (Date.parse(ap.expires_at) < Date.now()) {
      db.prepare(`UPDATE articles SET status='ready_for_review', approval_json=NULL, updated_at=?, version=version+1 WHERE id=?`).run(now(), a.id);
      throw fail(409, 'The approval expired. Approve it again.');
    }
    if (!s.sections[a.section] || (a.mode === 'publish' && !s.sections[a.section].direct_publish)) throw fail(409, 'This section is no longer allowed for this action.');
    // Same operation id on a retry, so the WordPress bridge never creates a second post.
    const op = a.operation_id ?? randomUUID();
    db.prepare(`UPDATE articles SET status='queued', operation_id=?, updated_at=?, version=version+1 WHERE id=?`).run(op, now(), a.id);
    return { a, s, op };
  });
  const { a, s, op } = prep;
  const payload = makeArticle({ section: a.section, title: a.title, body: a.body, alt: a.image_alt ?? undefined }, a.mode, op, a.image ? Buffer.from(a.image) : undefined);
  const config = { site: s.url, username: s.username, password: open(s.secret), sections: { [a.section]: s.sections[a.section] } };
  try {
    const result = await sendArticle(payload, config, fetcher);
    db.prepare(`UPDATE articles SET status='completed', provider_id=?, provider_url=?, provider_status=?, error=NULL, updated_at=?, version=version+1 WHERE id=?`)
      .run(result.id, result.url ?? null, result.status, now(), a.id);
    audit(db, { company: companyId, user: user.id, action: 'article.submit', target: a.id, detail: { provider_id: result.id, status: result.status } });
  } catch (e) {
    // A network error or timeout leaves it unknown whether WordPress acted: mark uncertain, never auto-retry.
    const uncertain = e.name === 'TimeoutError' || e.name === 'AbortError' || e.cause || /fetch failed|network/i.test(e.message);
    db.prepare(`UPDATE articles SET status=?, error=?, updated_at=?, version=version+1 WHERE id=?`).run(uncertain ? 'uncertain' : 'failed', String(e.message).slice(0, 500), now(), a.id);
    audit(db, { company: companyId, user: user.id, action: 'article.submit', target: a.id, outcome: uncertain ? 'uncertain' : 'failed', detail: { error: e.message } });
    throw fail(502, uncertain ? 'No clear answer from the website. Check WordPress before retrying; a retry uses the same operation and will not create a duplicate.' : `The website refused it: ${e.message}`);
  }
}

// An approved article with no connected website: the person published it themselves. Recorded as
// done by hand, never as published by Social Desk.
export function markPublishedByHand(db, { companyId, user, role, articleId, version, url }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot do this.');
  return tx(db, () => {
    const a = getArticle(db, companyId, articleId);
    if (a.site_id) throw fail(409, 'This article goes to a connected website. Use "Send to website now".');
    if (a.status !== 'approved' || a.version !== Number(version)) throw fail(409, 'Only the approved version can be recorded. Reload it.');
    const ap = JSON.parse(a.approval_json ?? 'null');
    if (!ap || ap.digest !== digestOf(a, null)) throw fail(409, 'The approval does not match this content any more. Send it for review again.');
    const link = String(url ?? '').trim();
    if (link && !/^https:\/\/[^\s]+$/.test(link)) throw fail(400, 'Use the https:// link of the live article, or leave it empty.');
    db.prepare(`UPDATE articles SET status='completed', provider_status='published_by_hand', provider_url=?, error=NULL, updated_at=?, version=version+1 WHERE id=?`)
      .run(link || null, now(), a.id);
    audit(db, { company: companyId, user: user.id, action: 'article.done_by_hand', target: a.id, detail: { url: link || null } });
  });
}

export function cancelArticle(db, { companyId, user, role, articleId }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot do this.');
  const r = db.prepare(`UPDATE articles SET status='cancelled', approval_json=NULL, updated_at=?, version=version+1 WHERE id=? AND company_id=? AND status IN ('draft','ready_for_review','approved','failed')`).run(now(), String(articleId), companyId);
  if (!r.changes) throw fail(409, 'This article cannot be cancelled now.');
  audit(db, { company: companyId, user: user.id, action: 'article.cancel', target: articleId });
}
