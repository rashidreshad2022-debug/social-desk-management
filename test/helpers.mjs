// Shared test helpers: a fresh server on a temp database, and a cookie-keeping "browser".
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';

export async function startServer(opts = {}) {
  process.env.SD_SECRET_KEY ??= Buffer.alloc(32, 7).toString('base64'); // test-only key
  const dir = mkdtempSync(pathJoin(tmpdir(), 'sd-'));
  const server = createServer({ dbFile: pathJoin(dir, 'test.db'), ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base, db: server.db, stop: () => { server.close(); rmSync(dir, { recursive: true, force: true }); } };
}

export class Browser {
  constructor(base) { this.base = base; this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, headers = {}) {
    const res = await fetch(this.base + path, {
      method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, type };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}

export const tokenOf = (link) => new URL(link).searchParams.get('token');

// Activates a fictional owner with one company and returns [browser, companyId].
export async function owner(ctx, email, company) {
  const b = new Browser(ctx.base);
  const inv = createInvitation(ctx.db, { kind: 'activation', email, workspaceName: company });
  const r = await b.req('POST', '/api/activate', { token: inv.token, name: email.split('@')[0], company_name: company, password: 'a long test password 1' });
  if (r.status !== 200) throw new Error(JSON.stringify(r.data));
  const me = await b.me();
  return [b, me.companies[0].id];
}

// Invites someone to a company with a role and returns their signed-in browser.
export async function join(ctx, ownerBrowser, companyId, email, role, name) {
  const inv = await ownerBrowser.req('POST', `/api/companies/${companyId}/invitations`, { email, role });
  if (inv.status !== 201) throw new Error(JSON.stringify(inv.data));
  const b = new Browser(ctx.base);
  const r = await b.req('POST', '/api/activate', { token: tokenOf(inv.data.link), name, password: 'member long password 2' });
  if (r.status !== 200) throw new Error(JSON.stringify(r.data));
  await b.me();
  return b;
}
