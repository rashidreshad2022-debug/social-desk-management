import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { idle } from '../lib/videoedit.mjs';
import * as C from '../lib/cutlist.mjs';

let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }
const skip = hasFfmpeg ? false : 'ffmpeg is not installed';

const dir = mkdtempSync(join(tmpdir(), 'sd-video-'));
const vdir = join(dir, 'videos');
let server, base, claude, clip;
const asked = [];
const reply = (prompt) => {
  if (/Translate each subtitle line/.test(prompt)) {
    const n = (prompt.match(/^\d+\. /gm) ?? []).length;
    return { lines: Array.from({ length: n }, (_, i) => `EN line ${i + 1}`) };
  }
  if (/burn the words/.test(prompt)) return { summary: 'Words in the picture.', remove_pauses: false, min_pause: 0.7, remove_fillers: false, filler_words: [], remove_repeats: false, remove_sounds: false, cleanup: 'off', cuts: [], mutes: [], subtitles: { language: 'same', burn: true }, notes: '' };
  if (/cut 0:01 to 0:02/.test(prompt)) return { summary: 'Cuts one second.', remove_pauses: false, min_pause: 0.7, remove_fillers: false, filler_words: [], remove_repeats: false, remove_sounds: false, cleanup: 'off', cuts: [{ start: 1, end: 2, reason: 'asked' }], mutes: [], subtitles: { language: '', burn: false }, notes: '' };
  return { summary: 'Removes the pauses and the um, cleans the sound, adds English subtitles.', remove_pauses: true, min_pause: 0.7, remove_fillers: true, filler_words: [], remove_repeats: true, remove_sounds: false, cleanup: 'light', cuts: [], mutes: [{ start: 11, end: 11.5, reason: 'horn' }], subtitles: { language: 'English', burn: false }, notes: '' };
};

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, raw) {
    const headers = { Cookie: this.cookie, 'X-CSRF-Token': this.csrf };
    if (!raw && body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: { ...headers, ...(raw?.headers ?? {}) }, body: raw ? raw.body : body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}
let alice, vic, bob, co;

async function upload(who, name, bytes) {
  const s = await who.req('POST', `/api/companies/${co}/video/uploads`, { name, size: bytes.length });
  if (s.status !== 200) return s;
  const half = Math.ceil(bytes.length / 2);
  const p1 = await who.req('POST', `/api/companies/${co}/video/${s.data.id}/chunk?offset=0`, undefined, { body: bytes.subarray(0, half), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(p1.data.received, half);
  const p2 = await who.req('POST', `/api/companies/${co}/video/${s.data.id}/chunk?offset=${half}`, undefined, { body: bytes.subarray(half), headers: { 'Content-Type': 'application/octet-stream' } });
  return { ...p2, id: s.data.id };
}

before(async () => {
  if (skip) return;
  clip = join(dir, 'talk.mp4');
  // 12 seconds: sound, 2 s silence, sound, 2 s silence, sound.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:d=12', '-f', 'lavfi', '-i', "sine=f=440:d=12,volume=enable='between(t,3,5)+between(t,9,11)':volume=0",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
  claude = httpServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw);
    asked.push(b);
    const c = b.messages[0].content;
    const text = typeof c === 'string' ? c : c.filter((x) => x.type === 'text').map((x) => x.text).join('');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply(text)) }] }));
  });
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));
  server = createServer({ dbFile: join(dir, 't.db'), env: { ANTHROPIC_API_KEY: 'test-key', SD_ANTHROPIC_URL: `http://127.0.0.1:${claude.address().port}/v1/messages`,
    SD_VIDEO_DIR: vdir, SD_VIDEO_PRESET: 'ultrafast', SD_STT_CMD: `node ${join(import.meta.dirname, 'fixtures', 'fake-stt.mjs')} {in} {out}` } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); vic = new Browser(); bob = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice', company_name: 'Northline (fictional)', password: 'correct horse battery 1' });
  co = (await alice.me()).companies[0].id;
  const v = createInvitation(server.db, { kind: 'member', email: 'vic@northline.example', companyId: co, role: 'viewer' });
  await vic.req('POST', '/api/activate', { token: v.token, name: 'Vic', password: 'a long enough password' });
  await vic.me();
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@other.example', workspaceName: 'Other' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Other (fictional)', password: 'another long password' });
  await bob.me();
});
after(() => { server?.close(); claude?.close(); rmSync(dir, { recursive: true, force: true }); });

test('the cut list: times, pauses, ums, repeated words, plans by rules, subtitles', () => {
  const keeps = C.keepsOf([[2, 4], [10, 12]], 20);
  assert.deepEqual(keeps, [[0, 2], [4, 10], [12, 20]]);
  assert.equal(C.toNew(keeps, 11), 8);
  assert.equal(C.toOriginal(keeps, 5), 7);
  assert.deepEqual(C.rangeToOriginal(keeps, 1, 3), [[1, 2], [4, 5]]);
  const w = [['I', 0, 0.2], ['told', 0.3, 0.5], ['you', 0.5, 0.7], ['I', 0.8, 0.9], ['told', 1, 1.2], ['you', 1.2, 1.4], ['um', 1.6, 1.8], ['ok', 2, 2.2]].map(([x, start, end]) => ({ w: x, start, end }));
  assert.deepEqual(C.repeatCuts(w), [[-0.02, 0.78]]);
  assert.deepEqual(C.fillerCuts(w), [[1.57, 1.83]]);
  assert.deepEqual(C.pauseCuts([[3, 5], [6, 6.3]]), [[3.12, 4.88]]);
  const p = C.cleanPlan(C.rulePlan('Remove the gaps and ums, cut 1:20 to 1:30, mute 2:00-2:05, add English subtitles'), 600);
  assert.equal(p.remove_pauses, true);
  assert.equal(p.remove_fillers, true);
  assert.deepEqual(p.cuts.map((c) => [c.start, c.end]), [[80, 90]]);
  assert.deepEqual(p.mutes.map((c) => [c.start, c.end]), [[120, 125]]);
  assert.equal(p.subtitles.language, 'English');
  const fa = C.rulePlan('جای خالی را بردار و صدای بوق موترها و خنده را پاک کن، زیرنویس انگلیسی');
  assert.equal(fa.remove_pauses, true);
  assert.equal(fa.cleanup, 'strong');
  assert.equal(fa.remove_sounds, true);
  assert.equal(fa.subtitles.language, 'English');
  const e = C.buildEdit({ duration: 20, analysis: { silences: [[5, 7]], words: w, segments: [] }, plan: C.cleanPlan({ ...p, cuts: [], mutes: [] }, 20) });
  assert.equal(e.removed.pauses, 1.8);
  assert.match(C.srt(C.captions(e.keeps, { words: w })), /I told you ok/);
  const t = C.parseTranscript('1\n00:00:01,000 --> 00:00:02,500\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\n[laughter]\n');
  assert.equal(t.segments.length, 2);
  assert.deepEqual(C.soundCuts(t.segments, []), [[3, 4]]);
  assert.equal(C.fmt(3725), '1:02:05');
  assert.equal(C.parseTime('۱۲:۳۰'), 750);
});

test('upload in pieces, Claude edits, watch, download, subtitles, a second round, roles', { skip }, async () => {
  const st = await alice.req('GET', `/api/companies/${co}/video`);
  assert.equal(st.data.ffmpeg, true);
  assert.equal(st.data.stt, true);
  assert.equal(st.data.max_hours, 4);
  const bytes = readFileSync(clip);
  // Viewers cannot upload; other companies cannot see.
  assert.equal((await vic.req('POST', `/api/companies/${co}/video/uploads`, { name: 'x.mp4', size: 10 })).status, 403);
  const tooBig = await alice.req('POST', `/api/companies/${co}/video/uploads`, { name: 'x.mp4', size: 30e9 });
  assert.equal(tooBig.status, 413);
  const s = await alice.req('POST', `/api/companies/${co}/video/uploads`, { name: 'talk.mp4', size: bytes.length });
  const wrong = await alice.req('POST', `/api/companies/${co}/video/${s.data.id}/chunk?offset=5`, undefined, { body: bytes.subarray(0, 10), headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(wrong.status, 409);
  await alice.req('DELETE', `/api/companies/${co}/video/${s.data.id}`);
  const up = await upload(alice, 'My talk.mp4', bytes);
  assert.equal(up.status, 200);
  assert.equal(up.data.done, true);
  assert.equal((await bob.req('GET', `/api/companies/${co}/video/${up.id}`)).status, 404);
  await idle();
  let ed = (await alice.req('GET', `/api/companies/${co}/video/${up.id}`)).data;
  assert.equal(ed.status, 'ready', ed.message);
  assert.equal(ed.title, 'My talk');
  assert.ok(Math.abs(ed.duration - 12) < 0.2);
  assert.equal(ed.analysis.pauses, 2);
  assert.equal(ed.analysis.transcript, true);
  assert.equal(ed.analysis.words, 10);
  assert.equal((await vic.req('POST', `/api/companies/${co}/video/${up.id}/edit`, { instruction: 'remove pauses' })).status, 403);
  assert.equal((await alice.req('POST', `/api/companies/${co}/video/${up.id}/edit`, { instruction: ' ' })).status, 400);
  // Round 1: Claude's plan; the transcript went to Claude as material.
  const r1 = await alice.req('POST', `/api/companies/${co}/video/${up.id}/edit`, { instruction: 'As a professional editor remove the gaps and the ums, clean the noise, add English subtitles' });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  const prompt = asked.at(-1).messages[0].content;
  assert.match(prompt, /<transcript>[\s\S]*Today we talk about video[\s\S]*<\/transcript>/);
  assert.equal((await alice.req('POST', `/api/companies/${co}/video/${up.id}/edit`, { instruction: 'again' })).status, 409); // one at a time
  await idle();
  ed = (await alice.req('GET', `/api/companies/${co}/video/${up.id}`)).data;
  const v1 = ed.versions[0];
  assert.equal(v1.status, 'done', v1.message);
  assert.equal(v1.source, 'ai');
  assert.equal(v1.removed.pauses, 3.5);
  assert.ok(v1.removed.fillers > 0.4);
  assert.ok(v1.duration < 8.5 && v1.duration > 7, `new length ${v1.duration}`);
  assert.deepEqual(v1.subtitles.map((x) => x.lang), ['English', 'Spoken language']);
  // Watch (range request) and download.
  const part = await alice.req('GET', `/api/companies/${co}/video/${up.id}/versions/${v1.id}/video`, undefined, { headers: { Range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal(part.data.length, 100);
  const dl = await alice.req('GET', `/api/companies/${co}/video/${up.id}/versions/${v1.id}/video?download=1`);
  assert.match(dl.headers.get('content-disposition'), /attachment; filename="My-talk-v1.mp4"/);
  assert.equal((await vic.req('GET', `/api/companies/${co}/video/${up.id}/versions/${v1.id}/video`)).status, 200); // viewers can watch
  const en = await alice.req('GET', `/api/companies/${co}/video/${up.id}/versions/${v1.id}/subtitles?lang=English`);
  assert.match(en.data.toString(), /EN line 1/);
  const orig = await alice.req('GET', `/api/companies/${co}/video/${up.id}/versions/${v1.id}/subtitles?lang=Spoken%20language&format=vtt`);
  assert.match(orig.data.toString(), /^WEBVTT[\s\S]*Hello hello friends/);
  // Round 2 from version 1, times on version 1.
  const r2 = await alice.req('POST', `/api/companies/${co}/video/${up.id}/edit`, { instruction: 'cut 0:01 to 0:02', from_version: v1.id });
  assert.equal(r2.status, 200);
  await idle();
  ed = (await alice.req('GET', `/api/companies/${co}/video/${up.id}`)).data;
  const v2 = ed.versions[0];
  assert.equal(v2.n, 2);
  assert.equal(v2.base_n, 1);
  assert.equal(v2.status, 'done', v2.message);
  assert.ok(Math.abs(v1.duration - v2.duration - 1) < 0.25, `${v1.duration} -> ${v2.duration}`);
  assert.deepEqual(v2.subtitles.map((x) => x.lang), ['English', 'Spoken language']); // kept from round 1
  // Round 3: the words drawn into the picture.
  await alice.req('POST', `/api/companies/${co}/video/${up.id}/edit`, { instruction: 'burn the words into the video', from_version: v2.id });
  await idle();
  const v3 = (await alice.req('GET', `/api/companies/${co}/video/${up.id}`)).data.versions[0];
  assert.equal(v3.status, 'done', v3.message);
  assert.deepEqual(v3.subtitles.map((x) => x.lang), ['Spoken language']);
  // Not a video: refused and removed.
  const junk = await upload(alice, 'notes.mp4', Buffer.from('this is not a video at all'.repeat(10)));
  assert.equal(junk.status, 400);
  assert.equal((await alice.req('GET', `/api/companies/${co}/video/${junk.id}`)).status, 404);
  // Audit and delete.
  const acts = server.db.prepare('SELECT action FROM audit_events WHERE company_id = ?').all(co).map((x) => x.action);
  for (const a of ['video.upload', 'video.edit', 'video.download']) assert.ok(acts.includes(a), a);
  assert.equal((await alice.req('DELETE', `/api/companies/${co}/video/${up.id}`)).status, 200);
  assert.equal(existsSync(join(vdir, co, up.id)), false);
  assert.deepEqual(readdirSync(join(vdir, co)), []);
});
