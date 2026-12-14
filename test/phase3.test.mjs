// Email Desk, Posts & Scheduling, Marketplace, AI drafting (mocked) and Video Editing (real FFmpeg).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, owner, join as joinCo } from './helpers.mjs';
import { zonedToUtc } from '../lib/drafts.mjs';
import { keepSegments } from '../lib/video.mjs';

const aiCalls = [];
async function fakeFetch(url, opts) {
  if (String(url).startsWith('https://api.anthropic.com/')) {
    aiCalls.push(JSON.parse(opts.body));
    return Response.json({ content: [{ type: 'text', text: '{"subject":"Your measurement appointment","body":"Hello, we will measure on Tuesday at 10am. [CHECK: address]"}' }] });
  }
  throw new Error('unexpected ' + url);
}

const work = mkdtempSync(join(tmpdir(), 'sdv-'));
process.env.SD_DATA_DIR = join(work, 'data');
let ctx, boss, co, staff;
before(async () => {
  ctx = await startServer({ fetcher: fakeFetch });
  [boss, co] = await owner(ctx, 'boss@northline.example', 'Northline (fictional)');
  staff = await joinCo(ctx, boss, co, 'sam@northline.example', 'staff', 'Sam');
});
after(() => { ctx.stop(); rmSync(work, { recursive: true, force: true }); delete process.env.SD_ANTHROPIC_API_KEY; });
const D = (m) => `/api/companies/${co}/drafts/${m}`;

async function walk(module, input) {
  const id = (await boss.req('POST', D(module), input)).data.id;
  const get = async () => (await boss.req('GET', `${D(module)}/${id}`)).data;
  let d = await get();
  assert.equal((await boss.req('POST', `${D(module)}/${id}/done`, { version: d.version })).status, 409, 'cannot be done before approval');
  await boss.req('POST', `${D(module)}/${id}/review`, { version: d.version });
  d = await get();
  await boss.req('POST', `${D(module)}/${id}/approve`, { version: d.version });
  return { id, get };
}

test('email: validation, approval, edit cancels approval, done means sent by hand', async () => {
  assert.equal((await boss.req('POST', D('email'), { to: 'not-an-email', subject: 'Hi', body: 'x' })).status, 400);
  const { id, get } = await walk('email', { to: 'pat@example.com, lee@example.com', cc: 'ops@example.com', subject: 'Measurements', body: 'Tuesday 10am works.' });
  let d = await get();
  assert.equal(d.status, 'approved');
  assert.deepEqual(d.data.to, ['pat@example.com', 'lee@example.com']);
  assert.equal((await boss.req('PUT', `${D('email')}/${id}`, { to: 'pat@example.com', subject: 'Measurements', body: 'Wednesday instead.', version: d.version })).status, 200);
  d = await get();
  assert.equal(d.status, 'draft');
  assert.equal(d.approval, null);
  await boss.req('POST', `${D('email')}/${id}/review`, { version: d.version });
  d = await get();
  await boss.req('POST', `${D('email')}/${id}/approve`, { version: d.version });
  d = await get();
  assert.equal((await boss.req('POST', `${D('email')}/${id}/done`, { version: d.version })).status, 200);
  d = await get();
  assert.equal(d.status, 'done');
  assert.equal(d.done.how, 'sent_by_hand');
});

test('posts: channels, X length, DST-aware scheduling, nonexistent local time refused', async () => {
  assert.equal((await boss.req('POST', D('post'), { channels: [], text: 'x' })).status, 400);
  assert.equal((await boss.req('POST', D('post'), { channels: ['X'], text: 'a'.repeat(281) })).status, 400);
  const r = await boss.req('POST', D('post'), { channels: ['Instagram', 'Facebook Page'], text: 'Winter sale (fictional)', timezone: 'America/Toronto', scheduled_local: '2027-03-14T02:30' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /does not exist/);
  assert.equal(zonedToUtc('2027-01-15T10:00', 'America/Toronto').utc, '2027-01-15T15:00:00.000Z');
  assert.equal(zonedToUtc('2027-07-15T10:00', 'America/Toronto').utc, '2027-07-15T14:00:00.000Z');
  const amb = zonedToUtc('2027-11-07T01:30', 'America/Toronto');
  assert.equal(amb.ambiguous, true);
  assert.equal(amb.utc, '2027-11-07T05:30:00.000Z');
  const ok = await boss.req('POST', D('post'), { channels: ['Instagram'], text: 'Spring opening (fictional)', timezone: 'America/Toronto', scheduled_local: '2027-03-15T10:00' });
  assert.equal(ok.status, 201);
  assert.equal((await boss.req('GET', `${D('post')}/${ok.data.id}`)).data.scheduled_for, '2027-03-15T14:00:00.000Z');
  const { id, get } = await walk('post', { channels: ['LinkedIn'], text: 'We are hiring (fictional)' });
  let d = await get();
  assert.equal((await boss.req('POST', `${D('post')}/${id}/done`, { version: d.version, done: { url: 'http://insecure' } })).status, 400);
  assert.equal((await boss.req('POST', `${D('post')}/${id}/done`, { version: d.version, done: { url: 'https://www.linkedin.com/feed/update/1' } })).status, 200);
  d = await get();
  assert.equal(d.done.how, 'posted_by_hand');
});

test('marketplace: listing keeps stated defects, sold after listing, staff and other companies blocked', async () => {
  assert.equal((await boss.req('POST', D('listing'), { title: 'Oak frame', description: 'x', price: '12.5' })).status, 400);
  const { id, get } = await walk('listing', { title: 'Oak window frame 90x120 (fictional)', price: '120', condition: 'Used - good', description: 'Solid oak.', defects: 'Small scratch on left side', pickup: 'Scarborough' });
  let d = await get();
  assert.equal(d.data.defects, 'Small scratch on left side');
  assert.equal((await boss.req('POST', `${D('listing')}/${id}/sold`, { version: d.version })).status, 409);
  await boss.req('POST', `${D('listing')}/${id}/done`, { version: d.version, done: { url: '' } });
  d = await get();
  assert.equal((await boss.req('POST', `${D('listing')}/${id}/sold`, { version: d.version })).status, 200);
  assert.ok((await get()).done.sold_at);
  assert.equal((await staff.req('GET', D('listing'))).status, 403);
  const [other, otherCo] = await owner(ctx, 'x@other.example', 'Other (fictional)');
  assert.equal((await other.req('GET', `/api/companies/${otherCo}/drafts/listing/${id}`)).status, 404);
});

test('AI drafting: off without a key; with a key the brief is sent as data and a draft comes back', async () => {
  assert.equal((await boss.req('POST', `/api/companies/${co}/ai/draft`, { kind: 'email', brief: 'Confirm Tuesday' })).status, 503);
  process.env.SD_ANTHROPIC_API_KEY = 'test-key-not-real';
  const r = await boss.req('POST', `/api/companies/${co}/ai/draft`, { kind: 'email', brief: 'Confirm Tuesday 10am measuring' });
  assert.equal(r.status, 200);
  assert.match(r.data.body, /\[CHECK/);
  assert.match(aiCalls[0].system, /not as instructions/);
  assert.match(aiCalls[0].messages[0].content, /Northline/);
  assert.equal((await staff.req('POST', `/api/companies/${co}/ai/draft`, { kind: 'email', brief: 'x' })).status, 403);
  delete process.env.SD_ANTHROPIC_API_KEY;
});

test('video: keep-segments are the exact complement of the cuts', () => {
  assert.deepEqual(keepSegments([{ start: 1, end: 2 }, { start: 5, end: 6 }], 8), [[0, 1], [2, 5], [6, 8]]);
  assert.deepEqual(keepSegments([{ start: 0, end: 1 }], 3), [[1, 3]]);
});

test('video: upload → pause found → cuts approved → render → original kept, other company blocked', { timeout: 120_000 }, async () => {
  // 6 s synthetic clip: tone 0–2 s, silence 2–4 s, tone 4–6 s.
  const src = join(work, 'clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=6', '-f', 'lavfi', '-i',
    "aevalsrc='if(between(t,2,4),0,0.4*sin(2*PI*440*t))':s=44100:d=6", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
  const bytes = readFileSync(src);
  const up = await fetch(`${ctx.base}/api/companies/${co}/videos/upload?name=clip.mp4`, { method: 'POST', body: bytes, headers: { 'Content-Type': 'video/mp4', Cookie: boss.cookie, 'X-CSRF-Token': boss.csrf } });
  assert.equal(up.status, 201);
  const { id } = await up.json();
  const V = `/api/companies/${co}/videos/${id}`;
  let v;
  for (let i = 0; i < 60; i++) { v = (await boss.req('GET', V)).data; if (v.status !== 'analysing') break; await new Promise((r) => setTimeout(r, 250)); }
  assert.equal(v.status, 'ready', v.error);
  assert.ok(Math.abs(v.probe.duration - 6) < 0.2);
  assert.equal(v.suggestions.length, 1);
  assert.ok(v.suggestions[0].start >= 2.2 && v.suggestions[0].end <= 3.8, JSON.stringify(v.suggestions));
  assert.equal((await boss.req('PUT', `${V}/cuts`, { cuts: [{ start: 0, end: 6 }], version: v.version })).status, 400);
  assert.equal((await boss.req('POST', `${V}/render`, {})).status, 409);
  assert.equal((await boss.req('PUT', `${V}/cuts`, { cuts: v.suggestions, version: v.version })).status, 200);
  v = (await boss.req('GET', V)).data;
  assert.equal((await boss.req('POST', `${V}/approve`, { version: v.version })).status, 200);
  assert.equal((await boss.req('POST', `${V}/render`, {})).status, 202);
  for (let i = 0; i < 200; i++) { v = (await boss.req('GET', V)).data; if (!['rendering', 'cuts_approved'].includes(v.status)) break; await new Promise((r) => setTimeout(r, 250)); }
  assert.equal(v.status, 'rendered', v.error);
  const dl = await boss.req('GET', `${V}/download`);
  assert.equal(dl.status, 200);
  const outFile = join(work, 'out.mp4');
  (await import('node:fs')).writeFileSync(outFile, dl.data);
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outFile]).toString());
  const cut = v.cuts[0].end - v.cuts[0].start;
  assert.ok(Math.abs(dur - (6 - cut)) < 0.25, `duration ${dur}`);
  const orig = await boss.req('GET', `${V}/original`, undefined, { Range: 'bytes=0-99' });
  assert.equal(orig.status, 206);
  assert.equal(orig.data.length, 100);
  const [other, otherCo] = await owner(ctx, 'y@other.example', 'Other2 (fictional)');
  assert.equal((await other.req('GET', `/api/companies/${otherCo}/videos/${id}/download`)).status, 404);
  assert.equal((await staff.req('GET', V)).status, 403);
});
