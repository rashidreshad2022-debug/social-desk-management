import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-canva-'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
let server, base, canva, cbase;
const log = { register: [], token: [], tools: [], auth: [] };
let codeChallenge = '';
let tokenN = 0;
let expireNext = false;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body) {
    const res = await fetch(base + path, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), data: text ? JSON.parse(text) : null };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}
let alice, sara, co;

// A stand-in for Canva: OAuth discovery, client registration, tokens and the MCP server (SSE answers).
function fakeCanva() {
  return httpServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const url = new URL(req.url, cbase);
    const json = (o, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp') return json({ resource: `${cbase}/mcp`, authorization_servers: [cbase], scopes_supported: ['design:read', 'asset:write'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') return json({ issuer: cbase, authorization_endpoint: `${cbase}/authorize`, token_endpoint: `${cbase}/token`, registration_endpoint: `${cbase}/register` });
    if (url.pathname === '/register') { const b = JSON.parse(raw); log.register.push(b); return json({ client_id: 'client-1', redirect_uris: b.redirect_uris }, 201); }
    if (url.pathname === '/token') {
      const f = Object.fromEntries(new URLSearchParams(raw));
      log.token.push(f);
      if (f.grant_type === 'authorization_code') {
        const ok = f.code === 'good-code' && f.client_id === 'client-1' && createHash('sha256').update(f.code_verifier).digest('base64url') === codeChallenge;
        return ok ? json({ access_token: `at-${++tokenN}`, refresh_token: 'rt-1', expires_in: 3600 }) : json({ error: 'invalid_grant' }, 400);
      }
      if (f.grant_type === 'refresh_token' && f.refresh_token === 'rt-1') return json({ access_token: `at-${++tokenN}`, refresh_token: 'rt-1', expires_in: 3600 });
      return json({ error: 'invalid_grant' }, 400);
    }
    if (url.pathname === '/mcp') {
      log.auth.push(req.headers.authorization);
      if (expireNext) { expireNext = false; return json({ error: 'expired' }, 401); }
      if (req.headers.authorization !== `Bearer at-${tokenN}`) return json({ error: 'no' }, 401);
      const m = JSON.parse(raw);
      if (!m.id) { res.writeHead(202); return res.end(); }
      const sse = (result) => { res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-1' }); res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`); };
      if (m.method === 'initialize') return sse({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-canva' } });
      if (m.method !== 'tools/call') return sse({});
      assert.equal(req.headers['mcp-session-id'], 'sess-1');
      log.tools.push(m.params);
      if (m.params.name === 'generate-image') return sse({ content: [{ type: 'text', text: '{"jobId":"job-1"}' }] });
      if (m.params.name === 'get-generate-image-job') {
        const polls = log.tools.filter((t) => t.name === 'get-generate-image-job').length;
        if (polls % 2 === 1) return sse({ content: [{ type: 'text', text: '{"status":"PENDING"}' }] });
        return sse({ content: [{ type: 'resource_link', uri: 'https://www.canva.com/M/abc123', name: 'image' }, { type: 'image', data: PNG, mimeType: 'image/png' }, { type: 'text', text: '{"status":"SUCCESS"}' }] });
      }
      if (m.params.name === 'create-video') return sse({ content: [{ type: 'text', text: JSON.stringify({ job_id: 'vid-1', continuation_token: 'c1', status: 'in_progress', polling_policy: { wait_seconds: 20, instructions: 'Your video is being made.' } }) }] });
      if (m.params.name === 'get-video-generation-status') {
        if (m.params.arguments.continuation_token === 'c1') return sse({ content: [{ type: 'text', text: JSON.stringify({ job_id: 'vid-1', continuation_token: 'c2', status: 'in_progress', polling_policy: { wait_seconds: 30 } }) }] });
        return sse({ content: [{ type: 'text', text: JSON.stringify({ job_id: 'vid-1', status: 'completed', video: { id: 'V1', view_url: 'https://www.canva.com/v/V1', download_url: 'https://export.canva.com/V1.mp4?sig=1' } }) }] });
      }
      return sse({ isError: true, content: [{ type: 'text', text: 'unknown tool' }] });
    }
    json({ error: 'not found' }, 404);
  });
}

before(async () => {
  canva = fakeCanva();
  await new Promise((r) => canva.listen(0, '127.0.0.1', r));
  cbase = `http://127.0.0.1:${canva.address().port}`;
  server = createServer({ dbFile: join(dir, 't.db'), env: { SD_SECRET_KEY: 'test-secret-key-0123456789abcdef', SD_CANVA_MCP_URL: `${cbase}/mcp`, SD_CANVA_POLL_MS: '10' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); sara = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice Rahimi', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  co = (await alice.me()).companies[0].id;
  const s = createInvitation(server.db, { kind: 'member', email: 'sara@northline.example', companyId: co, role: 'manager' });
  await sara.req('POST', '/api/activate', { token: s.token, name: 'Sara Ahmadi', password: 'a long enough password' });
  await sara.me();
});
after(() => { server.close(); canva.closeAllConnections(); canva.close(); rmSync(dir, { recursive: true, force: true }); });

test('Canva: the company signs in to its own Canva account and posts get real-looking photos from it', async () => {
  const c = `/api/companies/${co}/connections`;
  assert.deepEqual((await alice.req('GET', c)).data.canva, { connected: false, connected_at: null, can_store: true });
  assert.equal((await sara.req('POST', `${c}/canva/connect`, {})).status, 403);
  assert.equal((await alice.req('POST', `${c}/canva/test`, {})).status, 409);

  // Connect: Social Desk registers itself with Canva and sends the owner to Canva's sign-in page.
  const start = await alice.req('POST', `${c}/canva/connect`, {});
  assert.equal(start.status, 200);
  const auth = new URL(start.data.url);
  assert.equal(auth.origin + auth.pathname, `${cbase}/authorize`);
  assert.equal(auth.searchParams.get('client_id'), 'client-1');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('resource'), `${cbase}/mcp`);
  assert.equal(auth.searchParams.get('scope'), 'design:read asset:write');
  assert.equal(auth.searchParams.get('redirect_uri'), `${base}/oauth/canva/callback`);
  assert.deepEqual(log.register[0].redirect_uris, [`${base}/oauth/canva/callback`]);
  codeChallenge = auth.searchParams.get('code_challenge');
  const state = auth.searchParams.get('state');

  // A wrong state is refused; the right one, with Canva's code, connects. The state works once.
  assert.match((await alice.req('GET', `/oauth/canva/callback?code=good-code&state=nope`)).location, /expired/);
  const back = await alice.req('GET', `/oauth/canva/callback?code=good-code&state=${state}`);
  assert.equal(back.status, 303);
  assert.ok(back.location.startsWith(`/#/c/${co}/connections?notice=`));
  assert.match(decodeURIComponent(back.location), /Canva is connected/);
  assert.match((await alice.req('GET', `/oauth/canva/callback?code=good-code&state=${state}`)).location, /expired/);
  const st = (await alice.req('GET', c)).data.canva;
  assert.equal(st.connected, true);
  // Canva's tokens are stored encrypted, never in plain text.
  const row = server.db.prepare("SELECT secret_enc FROM company_services WHERE kind = 'canva'").get();
  assert.ok(!row.secret_enc.includes('at-1') && !row.secret_enc.includes('rt-1'));

  // The test picture comes from Canva (it waits while Canva is still working).
  const t = await alice.req('POST', `${c}/canva/test`, {});
  assert.equal(t.status, 200);
  assert.equal(t.data.data, `data:image/png;base64,${PNG}`);
  assert.equal(t.data.link, 'https://www.canva.com/M/abc123');
  const gen = log.tools.find((x) => x.name === 'generate-image');
  assert.equal(gen.arguments.aspectRatio, 'LANDSCAPE_16_9');
  assert.match(gen.arguments.prompt, /realistic editorial photograph/);

  // Posts: with no photo library, the poster's picture comes from Canva, in the poster's shape.
  log.tools.length = 0;
  const p = await sara.req('POST', `/api/companies/${co}/posts/picture`, { picture: 'a recruiter interviews a candidate in a bright office', style: 'photo', format: 'portrait' });
  assert.equal(p.status, 200);
  assert.equal(p.data.source, 'canva');
  assert.equal(p.data.data, `data:image/png;base64,${PNG}`);
  assert.match(p.data.note, /Canva/);
  const g2 = log.tools.find((x) => x.name === 'generate-image').arguments;
  assert.equal(g2.aspectRatio, 'PORTRAIT_4_5');
  assert.match(g2.prompt, /recruiter interviews a candidate/);

  // When Canva's access runs out, Social Desk renews it once and stores the new token.
  expireNext = true;
  const before = tokenN;
  const p2 = await sara.req('POST', `/api/companies/${co}/posts/picture`, { picture: 'a team meeting', style: 'photo' });
  assert.equal(p2.status, 200);
  assert.equal(tokenN, before + 1);
  assert.equal(log.token.at(-1).grant_type, 'refresh_token');

  // Video: the plan becomes Canva's production specification; the page asks how it goes until it is ready.
  log.tools.length = 0;
  assert.equal((await sara.req('POST', `/api/companies/${co}/posts/video`, { post: '' })).status, 400);
  const v = await sara.req('POST', `/api/companies/${co}/posts/video`, { post: 'Our recruiters help newcomers find their first job in Canada.', format: 'story' });
  assert.equal(v.status, 200);
  assert.equal(v.data.job_id, 'vid-1');
  assert.equal(v.data.state, 'working');
  assert.equal(v.data.wait_seconds, 20);
  const cv = log.tools.find((x) => x.name === 'create-video').arguments;
  const sp = cv.production_spec;
  assert.equal(sp.blueprint.id, 'generic');
  assert.deepEqual(sp.output, { engine: 'h3max', aspect_ratio: '9:16', duration_seconds: 15, resolution: '768p' });
  assert.equal(cv.video_generation_confirmed, undefined);
  assert.equal(sp.audio.mode, 'none');
  assert.equal(sp.storyboard.length, 4);
  assert.equal(sp.storyboard[0].start_ms, 0);
  assert.equal(sp.storyboard.at(-1).end_ms, 15000);
  for (let i = 1; i < 4; i += 1) assert.equal(sp.storyboard[i].start_ms, sp.storyboard[i - 1].end_ms);
  assert.ok(sp.storyboard.every((x) => x.dialogue === '' && x.reference_ids[0] === 'person'));
  assert.equal(sp.reference_images[0].role, 'presenter');
  assert.equal(sp.reference_images[0].subject_kind, 'fictional');
  assert.deepEqual(sp.brief.verified_claims, []);
  assert.match(sp.brief.objective, /newcomers find their first job/);
  const s1 = await sara.req('POST', `/api/companies/${co}/posts/video/status`, { job_id: 'vid-1', continuation_token: 'c1' });
  assert.equal(s1.data.state, 'working');
  assert.equal(s1.data.continuation_token, 'c2');
  assert.equal(s1.data.wait_seconds, 30);
  const s2 = await sara.req('POST', `/api/companies/${co}/posts/video/status`, { job_id: 'vid-1', continuation_token: 'c2' });
  assert.equal(s2.data.state, 'done');
  assert.equal(s2.data.view_url, 'https://www.canva.com/v/V1');
  assert.equal(s2.data.download_url, 'https://export.canva.com/V1.mp4?sig=1');
  assert.equal((await sara.req('POST', `/api/companies/${co}/posts/video/status`, { job_id: 'bad id!', continuation_token: 'c2' })).status, 400);

  // Disconnect forgets the sign-in; the audit log records each step.
  assert.equal((await sara.req('DELETE', `${c}/canva`)).status, 403);
  assert.equal((await alice.req('DELETE', `${c}/canva`)).data.canva.connected, false);
  const acts = server.db.prepare("SELECT action FROM audit_events WHERE action LIKE 'connection.canva.%' ORDER BY created_at").all().map((r) => r.action);
  assert.deepEqual(acts, ['connection.canva.connect', 'connection.canva.test', 'connection.canva.disconnect']);
  // With Canva disconnected, a video cannot start.
  assert.equal((await sara.req('POST', `/api/companies/${co}/posts/video`, { post: 'x' })).status, 409);
});
