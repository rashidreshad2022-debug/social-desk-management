import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { id, now, audit } from './db.mjs';

// Video Editing: upload → probe → suggested pause cuts (from real silence detection) → the person edits
// and approves the cut list → background render to MP4 (H.264/AAC) → download. Originals are never changed.
// Limits are deliberate for the pilot and shown before upload.
export const LIMITS = { max_bytes: 1024 * 1024 * 1024, max_seconds: 2 * 3600, max_videos_per_company: 50 };
export const VIDEO_SCHEMA = `
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), name TEXT NOT NULL, ext TEXT NOT NULL,
  bytes INTEGER NOT NULL, probe_json TEXT, cuts_json TEXT NOT NULL DEFAULT '[]', suggestions_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('uploaded','analysing','ready','cuts_approved','queued','rendering','rendered','failed','cancelled','interrupted')),
  progress REAL NOT NULL DEFAULT 0, error TEXT, approved_by TEXT, output_bytes INTEGER,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
`;
const MANAGE = ['owner', 'admin', 'manager'];
const TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv' };
const fail = (status, message) => Object.assign(new Error(message), { status });
const running = new Map(); // video id -> child process

export function dataDir() {
  return process.env.SD_DATA_DIR || join(process.cwd(), 'data');
}
const dirOf = (companyId, vid) => join(dataDir(), 'videos', companyId, vid);

function run(cmd, args, { onLine } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (onLine) String(d).split('\n').forEach(onLine); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 200_000) err = err.slice(-100_000); });
    p.on('error', reject);
    p.on('close', (code, signal) => (code === 0 ? resolve({ out, err }) : reject(Object.assign(new Error(signal ? 'cancelled' : err.split('\n').filter(Boolean).slice(-2).join(' ')), { signal }))));
    p.child = p;
    run.last = p;
  });
}

export async function upload(db, { companyId, user, role, name, type, stream, length }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot upload videos.');
  const ext = TYPES[type];
  if (!ext) throw fail(400, 'Upload an MP4, MOV, WebM or MKV video.');
  if (!(length > 0) || length > LIMITS.max_bytes) throw fail(413, `Videos up to ${LIMITS.max_bytes / 1024 / 1024 / 1024} GB in this pilot.`);
  const count = db.prepare('SELECT COUNT(*) n FROM videos WHERE company_id = ?').get(companyId).n;
  if (count >= LIMITS.max_videos_per_company) throw fail(429, 'This company has reached its video limit. Delete old videos first.');
  const vid = id();
  const dir = dirOf(companyId, vid);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `original.${ext}`);
  let seen = 0;
  stream.on('data', (c) => { seen += c.length; if (seen > LIMITS.max_bytes) stream.destroy(new Error('too large')); });
  try { await pipeline(stream, createWriteStream(file, { flags: 'wx' })); } catch (e) { await rm(dir, { recursive: true, force: true }); throw fail(400, `Upload did not finish: ${e.message}`); }
  const safe = String(name ?? 'video').replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 120) || 'video';
  db.prepare(`INSERT INTO videos (id, company_id, name, ext, bytes, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,'analysing',?,?,?)`)
    .run(vid, companyId, safe, ext, (await stat(file)).size, user.id, now(), now());
  audit(db, { company: companyId, user: user.id, action: 'video.upload', target: vid });
  return vid;
}

// Real measurements only: ffprobe for format, silencedetect for pauses. No speech recognition here, so
// filler words are not detected; the screen says so.
export async function analyse(db, companyId, vid) {
  const v = db.prepare('SELECT * FROM videos WHERE id = ? AND company_id = ?').get(vid, companyId);
  const file = join(dirOf(companyId, vid), `original.${v.ext}`);
  try {
    const { out } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
    const p = JSON.parse(out);
    const vs = p.streams.find((s) => s.codec_type === 'video');
    const as = p.streams.find((s) => s.codec_type === 'audio');
    const duration = Number(p.format.duration);
    if (!vs || !(duration > 0)) throw new Error('No playable video track found.');
    if (duration > LIMITS.max_seconds) throw new Error(`This video is ${Math.round(duration / 60)} minutes; the pilot limit is ${LIMITS.max_seconds / 60} minutes.`);
    const probe = { duration, width: vs.width, height: vs.height, video_codec: vs.codec_name, audio_codec: as?.codec_name ?? null, has_audio: !!as };
    let suggestions = [];
    if (as) {
      const { err } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'silencedetect=noise=-35dB:d=1.2', '-vn', '-f', 'null', '-']);
      let start = null;
      for (const line of err.split('\n')) {
        const s = line.match(/silence_start: ([\d.]+)/);
        const e = line.match(/silence_end: ([\d.]+)/);
        if (s) start = Number(s[1]);
        if (e && start != null) {
          // Keep 0.3 s of the pause on each side so speech is never clipped.
          const a = Math.max(0, start + 0.3);
          const b = Number(e[1]) - 0.3;
          if (b - a >= 0.6) suggestions.push({ start: +a.toFixed(2), end: +b.toFixed(2), reason: 'pause' });
          start = null;
        }
      }
      suggestions = suggestions.slice(0, 500);
    }
    db.prepare(`UPDATE videos SET probe_json=?, suggestions_json=?, status='ready', updated_at=?, version=version+1 WHERE id=?`).run(JSON.stringify(probe), JSON.stringify(suggestions), now(), vid);
  } catch (e) {
    db.prepare(`UPDATE videos SET status='failed', error=?, updated_at=? WHERE id=?`).run(String(e.message).slice(0, 400), now(), vid);
  }
}

export function present(r) {
  return {
    id: r.id, name: r.name, bytes: r.bytes, status: r.status, progress: r.progress, error: r.error, probe: r.probe_json ? JSON.parse(r.probe_json) : null,
    cuts: JSON.parse(r.cuts_json), suggestions: r.suggestions_json ? JSON.parse(r.suggestions_json) : [], output_bytes: r.output_bytes,
    created_at: r.created_at, updated_at: r.updated_at, version: r.version,
  };
}

export function getVideo(db, companyId, vid) {
  const r = db.prepare('SELECT * FROM videos WHERE id = ? AND company_id = ?').get(String(vid), companyId);
  if (!r) throw fail(404, 'Not found.');
  return r;
}

function checkCuts(cuts, duration) {
  if (!Array.isArray(cuts) || cuts.length > 1000) throw fail(400, 'Send a list of cuts (max 1000).');
  const c = cuts.map((x) => ({ start: Number(x.start), end: Number(x.end) })).sort((a, b) => a.start - b.start);
  for (const [i, x] of c.entries()) {
    if (!(x.start >= 0) || !(x.end > x.start) || x.end > duration + 0.01) throw fail(400, `Cut ${i + 1}: start and end must be inside the video, end after start.`);
    if (i && x.start < c[i - 1].end) throw fail(400, `Cut ${i + 1} overlaps the one before it.`);
  }
  if (c.reduce((a, x) => a + (x.end - x.start), 0) >= duration - 0.5) throw fail(400, 'The cuts would remove the whole video.');
  return c;
}

export function saveCuts(db, { companyId, user, role, vid, cuts, version }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot edit videos.');
  const r = getVideo(db, companyId, vid);
  if (!['ready', 'cuts_approved', 'rendered', 'failed', 'cancelled', 'interrupted'].includes(r.status) || !r.probe_json) throw fail(409, 'This video is not ready for editing.');
  if (Number(version) !== r.version) throw fail(409, 'This video changed meanwhile. Reload it.');
  const c = checkCuts(cuts, JSON.parse(r.probe_json).duration);
  db.prepare(`UPDATE videos SET cuts_json=?, status='ready', approved_by=NULL, updated_at=?, version=version+1 WHERE id=?`).run(JSON.stringify(c), now(), r.id);
  audit(db, { company: companyId, user: user.id, action: 'video.cuts', target: r.id, detail: { cuts: c.length } });
}

export function approveCuts(db, { companyId, user, role, vid, version }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot approve.');
  const r = getVideo(db, companyId, vid);
  if (!['ready', 'interrupted', 'cancelled'].includes(r.status) || !r.probe_json || Number(version) !== r.version) throw fail(409, 'Approve the current cut list. Reload it.');
  db.prepare(`UPDATE videos SET status='cuts_approved', approved_by=?, updated_at=?, version=version+1 WHERE id=?`).run(user.id, now(), r.id);
  audit(db, { company: companyId, user: user.id, action: 'video.approve_cuts', target: r.id });
}

// Keep-segments are the complement of the cuts; one filter pass keeps audio and video in sync.
export function keepSegments(cuts, duration) {
  const keep = [];
  let t = 0;
  for (const c of cuts) { if (c.start > t) keep.push([t, c.start]); t = c.end; }
  if (t < duration) keep.push([t, duration]);
  return keep.filter(([a, b]) => b - a > 0.04);
}

export function render(db, { companyId, user, role, vid }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot render.');
  const r = getVideo(db, companyId, vid);
  if (r.status !== 'cuts_approved') throw fail(409, 'Approve the cut list first.');
  if (running.size >= Number(process.env.SD_RENDER_SLOTS ?? 1)) throw fail(429, 'Another video is rendering. Try again when it finishes.');
  const probe = JSON.parse(r.probe_json);
  const keep = keepSegments(JSON.parse(r.cuts_json), probe.duration);
  const dir = dirOf(companyId, vid);
  const src = join(dir, `original.${r.ext}`);
  const tmp = join(dir, 'render.tmp.mp4');
  const out = join(dir, 'edited.mp4');
  const sel = keep.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+');
  const vf = `select='${sel}',setpts=N/FRAME_RATE/TB`;
  const af = `aselect='${sel}',asetpts=N/SR/TB`;
  const total = keep.reduce((a, [x, y]) => a + (y - x), 0);
  const args = ['-hide_banner', '-y', '-i', src, '-vf', vf, ...(probe.has_audio ? ['-af', af, '-c:a', 'aac', '-b:a', '160k'] : ['-an']),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', tmp];
  db.prepare(`UPDATE videos SET status='rendering', progress=0, error=NULL, updated_at=?, version=version+1 WHERE id=?`).run(now(), r.id);
  audit(db, { company: companyId, user: user.id, action: 'video.render', target: r.id });
  const job = run('ffmpeg', args, { onLine: (line) => {
    const m = line.match(/^out_time_us=(\d+)/);
    if (m && total > 0) db.prepare('UPDATE videos SET progress = ? WHERE id = ?').run(Math.min(0.99, Number(m[1]) / 1e6 / total), r.id);
  } });
  running.set(r.id, run.last);
  job.then(async () => {
    await rm(out, { force: true });
    const { rename } = await import('node:fs/promises');
    await rename(tmp, out);
    db.prepare(`UPDATE videos SET status='rendered', progress=1, output_bytes=?, updated_at=?, version=version+1 WHERE id=?`).run((await stat(out)).size, now(), r.id);
  }).catch(async (e) => {
    await rm(tmp, { force: true });
    db.prepare(`UPDATE videos SET status=?, error=?, updated_at=?, version=version+1 WHERE id=?`).run(e.signal ? 'cancelled' : 'failed', e.signal ? null : String(e.message).slice(0, 400), now(), r.id);
  }).finally(() => running.delete(r.id));
  return job.catch(() => {});
}

export function cancel(db, { companyId, role, vid }) {
  if (!MANAGE.includes(role)) throw fail(403, 'Your role cannot cancel.');
  getVideo(db, companyId, vid);
  const p = running.get(vid);
  if (!p) throw fail(409, 'This video is not rendering.');
  p.kill('SIGTERM');
}

export function outputPath(db, companyId, vid) {
  const r = getVideo(db, companyId, vid);
  if (r.status !== 'rendered') throw fail(404, 'No finished export yet.');
  return { path: join(dirOf(companyId, vid), 'edited.mp4'), name: r.name.replace(/\.[^.]+$/, '') + '-edited.mp4' };
}

export function originalPath(db, companyId, vid) {
  const r = getVideo(db, companyId, vid);
  return { path: join(dirOf(companyId, vid), `original.${r.ext}`), type: Object.entries(TYPES).find(([, e]) => e === r.ext)[0] };
}

export async function remove(db, { companyId, user, role, vid }) {
  if (!['owner', 'admin'].includes(role)) throw fail(403, 'Only the owner or an admin can delete videos.');
  getVideo(db, companyId, vid);
  if (running.has(vid)) throw fail(409, 'Cancel the render first.');
  await rm(dirOf(companyId, vid), { recursive: true, force: true });
  db.prepare('DELETE FROM videos WHERE id = ? AND company_id = ?').run(vid, companyId);
  audit(db, { company: companyId, user: user.id, action: 'video.delete', target: vid });
}

// After a restart nothing is rendering; say so instead of showing a stuck progress bar.
export function markInterrupted(db) {
  db.prepare(`UPDATE videos SET status='interrupted', error='The server restarted during this render. Approve and render again.' WHERE status IN ('rendering','queued')`).run();
  db.prepare(`UPDATE videos SET status='failed', error='The server restarted during analysis. Upload again.' WHERE status = 'analysing'`).run();
}
