// Outside video editors (Connections → Video editor): Auphonic and Descript, each faked here with a small
// server that speaks their API. Claude plans the cuts; the outside editor makes the finished video, which comes
// back as a version to watch and download. When the editor fails, the video is edited here instead.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { idle } from '../lib/videoedit.mjs';
import { pickEditor, cutsOf, descriptUnderstands, descriptPrompt } from '../lib/proedit.mjs';

let hasFfmpeg = true;
try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }
const skip = hasFfmpeg ? false : 'ffmpeg is not installed';

const dir = mkdtempSync(join(tmpdir(), 'sd-veditors-'));
let server, base, claude, fake, fbase, clip, result, alice, co;
const seen = { auphonic: [], descript: [] };
let auphonicBroken = false;

const AUP_KEY = 'aup_test_key_0123456789abcdef';
const DES_KEY = 'des_test_token_0123456789abcdef';

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, raw) {
    const headers = { Cookie: this.cookie, 'X-CSRF-Token': this.csrf };
    if (!raw && body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: { ...headers, ...(raw?.headers ?? {}) }, body: raw ? raw.body : body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}

async function upload(name) {
  const bytes = readFileSync(clip);
  const s = await alice.req('POST', `/api/companies/${co}/video/uploads`, { name, size: bytes.length });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const p = await alice.req('POST', `/api/companies/${co}/video/${s.data.id}/chunk?offset=0`, undefined, { body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(p.status, 200);
  await idle();
  return (await alice.req('GET', `/api/companies/${co}/video/${s.data.id}`)).data;
}

before(async () => {
  if (skip) return;
  clip = join(dir, 'talk.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:d=12', '-f', 'lavfi', '-i', "sine=f=440:d=12,volume=enable='between(t,3,5)+between(t,9,11)':volume=0",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  // What the outside editor "makes": a 5-second video.
  result = join(dir, 'edited.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:d=5', '-f', 'lavfi', '-i', 'sine=f=300:d=5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', result]);
  claude = httpServer(async (req, res) => {
    for await (const _ of req) { /* drain */ }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ summary: 'Removes the pauses and the um.', remove_pauses: true, min_pause: 0.7, remove_fillers: true, filler_words: [], remove_repeats: true, remove_sounds: false, cleanup: 'light', cuts: [], mutes: [], subtitles: { language: '', burn: false }, notes: '' }) }] }));
  });
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));

  // One fake server plays both services.
  const polls = new Map();
  fake = httpServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const u = new URL(req.url, 'http://x');
    const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const auth = req.headers.authorization ?? '';
    // ---- Auphonic
    if (u.pathname.startsWith('/aup/')) {
      const p = u.pathname.slice(4);
      if (p === '/dl/video.mp4') { if (auth !== `bearer ${AUP_KEY}`) return json(403, {}); res.writeHead(200, { 'content-type': 'video/mp4' }); res.end(readFileSync(result)); return; }
      if (auth !== `bearer ${AUP_KEY}`) return json(401, { error_message: 'bad key' });
      seen.auphonic.push({ method: req.method, path: p, body: p.endsWith('upload.json') ? { bytes: body.length, type: req.headers['content-type'] } : body.length ? JSON.parse(body) : null });
      if (p === '/api/user.json') return json(200, { data: { username: 'northline', credits: 1.9 } });
      if (p === '/api/productions.json') return auphonicBroken ? json(500, { error_message: 'down for maintenance' }) : json(200, { data: { uuid: 'PROD1' } });
      if (p === '/api/production/PROD1/upload.json' || p === '/api/production/PROD1/start.json') return json(200, { data: {} });
      if (p === '/api/production/PROD1.json') {
        const n = (polls.get('PROD1') ?? 0) + 1; polls.set('PROD1', n);
        return json(200, { data: n < 2 ? { status: 4, status_string: 'Audio Processing' } : { status: 3, status_string: 'Done', output_files: [{ format: 'video', ending: 'mp4', download_url: `${fbase}/aup/dl/video.mp4` }] } });
      }
      return json(404, {});
    }
    // ---- Descript
    if (u.pathname.startsWith('/des/')) {
      const p = u.pathname.slice(4);
      if (p === '/put') { seen.descript.push({ method: req.method, path: p, bytes: body.length }); res.writeHead(200); res.end(); return; }
      if (p === '/dl') { res.writeHead(200, { 'content-type': 'video/mp4' }); res.end(readFileSync(result)); return; }
      if (auth !== `Bearer ${DES_KEY}`) return json(401, { message: 'bad token' });
      seen.descript.push({ method: req.method, path: p, body: body.length ? JSON.parse(body) : null });
      if (p === '/v1/jobs' && req.method === 'GET') return json(200, { data: [] });
      if (p === '/v1/jobs/import/project_media') return json(200, { job_id: 'imp1', project_id: 'proj1', project_url: 'https://web.descript.example/proj1', upload_urls: { 'video.mp4': { upload_url: `${fbase}/des/put` } } });
      if (p === '/v1/jobs/agent') return json(200, { job_id: 'agent1', project_id: 'proj1', conversation_id: 'c1' });
      if (p === '/v1/jobs/publish') return json(200, { job_id: 'pub1' });
      const job = /^\/v1\/jobs\/(\w+)$/.exec(p)?.[1];
      if (job) {
        const n = (polls.get(job) ?? 0) + 1; polls.set(job, n);
        if (n < 2) return json(200, { job_id: job, job_state: 'running', progress: { label: 'Working' } });
        const extra = job === 'agent1' ? { agent_response: 'Removed 3 filler words and one repeated sentence.' } : job === 'pub1' ? { download_url: `${fbase}/des/dl`, share_url: 'https://share.descript.example/x' } : {};
        return json(200, { job_id: job, job_state: 'stopped', result: { status: 'success', ...extra } });
      }
      return json(404, {});
    }
    json(404, {});
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fbase = `http://127.0.0.1:${fake.address().port}`;

  server = createServer({ dbFile: join(dir, 't.db'), env: {
    SD_SECRET_KEY: 'test-secret-key-0123456789abcdef', ANTHROPIC_API_KEY: 'test-key', SD_ANTHROPIC_URL: `http://127.0.0.1:${claude.address().port}/v1/messages`,
    SD_VIDEO_DIR: join(dir, 'videos'), SD_VIDEO_PRESET: 'ultrafast', SD_STT_CMD: `node ${join(import.meta.dirname, 'fixtures', 'fake-stt.mjs')} {in} {out}`,
    SD_AUPHONIC_URL: `${fbase}/aup`, SD_DESCRIPT_URL: `${fbase}/des/v1`, SD_PRO_POLL_MS: '10',
  } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice', company_name: 'Northline (fictional)', password: 'correct horse battery 1' });
  co = (await alice.me()).companies[0].id;
});
after(() => { server?.close(); claude?.close(); fake?.close(); rmSync(dir, { recursive: true, force: true }); });

test('which editor, the cut list, and what Descript is told', () => {
  assert.equal(pickEditor({ auphonic: true, descript: true }, 'fa'), 'auphonic');
  assert.equal(pickEditor({ auphonic: true, descript: true }, 'persian'), 'auphonic');
  assert.equal(pickEditor({ auphonic: false, descript: true }, 'ps'), null);
  assert.equal(pickEditor({ auphonic: true, descript: true }, 'en'), 'descript');
  assert.equal(pickEditor({ auphonic: false, descript: true }, 'english'), 'descript');
  assert.equal(pickEditor({ auphonic: false, descript: false }, 'en'), null);
  assert.ok(descriptUnderstands('es') && !descriptUnderstands('fa') && !descriptUnderstands(''));
  assert.deepEqual(cutsOf([[0.5, 3], [5, 9], [11, 12]], 12), [[0, 0.5], [3, 5], [9, 11]]);
  assert.deepEqual(cutsOf([[0, 12]], 12), []);
  assert.match(descriptPrompt('Edit it', [[3, 5]]), /3\.00–5\.00 s/);
});

test('connect Auphonic: the key is checked, stored and shown; a wrong key is refused', { skip }, async () => {
  const bad = await alice.req('PUT', `/api/companies/${co}/connections/video/auphonic`, { key: 'wrong_key_0123456789abcdef' });
  assert.equal(bad.status, 400);
  const ok = await alice.req('PUT', `/api/companies/${co}/connections/video/auphonic`, { key: AUP_KEY });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.video.auphonic.connected, true);
  assert.equal(ok.data.video.auphonic.account, 'northline');
  assert.equal(ok.data.video.descript.connected, false);
  const row = server.db.prepare("SELECT secret_enc FROM company_services WHERE kind = 'video_auphonic'").get();
  assert.ok(!row.secret_enc.includes(AUP_KEY), 'the key is stored encrypted');
});

test('automatic edit made by Auphonic: Claude’s cuts go there, the finished video comes back', { skip }, async () => {
  seen.auphonic.length = 0;
  const ed = await upload('Persian talk.mp4');
  const v = ed.versions[0];
  assert.equal(v.status, 'done', v.message);
  assert.equal(v.editor?.name, 'Auphonic');
  assert.ok(Math.abs(v.duration - 5) < 0.3, `${v.duration}`);
  const made = seen.auphonic.find((x) => x.path === '/api/productions.json').body;
  assert.equal(made.algorithms.filler_cutter, true);
  assert.equal(made.algorithms.cough_cutter, true);
  assert.equal(made.algorithms.cut_mode, 'apply_cuts');
  assert.deepEqual(made.output_files, [{ format: 'video', ending: 'mp4' }]);
  assert.ok(made.cuts.length >= 2, JSON.stringify(made.cuts));
  assert.ok(made.cuts.some(([a, b]) => a >= 2.5 && b <= 5.5), 'the long pause is in the cut list');
  const up = seen.auphonic.find((x) => x.path.endsWith('upload.json')).body;
  assert.ok(up.bytes > readFileSync(clip).length && /multipart\/form-data/.test(up.type));
  const file = await alice.req('GET', `/api/companies/${co}/video/${ed.id}/versions/${v.id}/video?download=1`);
  assert.equal(file.status, 200);
  assert.equal(file.data.length, readFileSync(result).length);
});

test('when Auphonic fails, the video is edited here and the note says why', { skip }, async () => {
  auphonicBroken = true;
  try {
    const ed = await upload('Fallback talk.mp4');
    const v = ed.versions[0];
    assert.equal(v.status, 'done', v.message);
    assert.equal(v.editor, null);
    assert.match(v.message, /Auphonic could not edit it .*edited here instead/);
    assert.ok(v.duration < ed.duration - 3);
  } finally { auphonicBroken = false; }
});

test('English video with Descript connected: Descript’s AI editor makes it', { skip }, async () => {
  const ok = await alice.req('PUT', `/api/companies/${co}/connections/video/descript`, { key: DES_KEY });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  seen.descript.length = 0;
  const ed = await upload('English talk.mp4');
  const v = ed.versions[0];
  assert.equal(v.status, 'done', v.message);
  assert.equal(v.editor?.name, 'Descript');
  assert.match(v.editor.said, /repeated sentence/);
  const imp = seen.descript.find((x) => x.path === '/v1/jobs/import/project_media').body;
  assert.equal(imp.add_media['video.mp4'].file_size, readFileSync(clip).length);
  assert.equal(imp.add_media['video.mp4'].language, 'en');
  assert.ok(seen.descript.find((x) => x.path === '/put').bytes === readFileSync(clip).length);
  const agent = seen.descript.find((x) => x.path === '/v1/jobs/agent').body;
  assert.match(agent.prompt, /professional video editor/);
  assert.match(agent.prompt, /said twice/);
  const pub = seen.descript.find((x) => x.path === '/v1/jobs/publish').body;
  assert.equal(pub.media_type, 'Video');
  // Disconnecting both: the next video is edited here again.
  await alice.req('DELETE', `/api/companies/${co}/connections/video/descript`);
  await alice.req('DELETE', `/api/companies/${co}/connections/video/auphonic`);
  const st = (await alice.req('GET', `/api/companies/${co}/connections`)).data.video;
  assert.equal(st.auphonic.connected || st.descript.connected, false);
});
