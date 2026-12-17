// Outside video editors that a company connects with its own account (Connections → Video editor).
// Claude still decides what to cut (repeated sentences, false starts, long pauses between sentences); the
// outside editor does the cutting and the sound work, then Social Desk downloads the finished video and shows
// it as a new version, ready to play and download here. Nothing is posted anywhere.
//
//  - Auphonic (auphonic.com, free for 2 hours a month; free productions get a short Auphonic jingle):
//    works in every language, Persian and Pashto included, because it listens to the sound itself. It takes
//    Claude's cut list and also cuts "um/uh" sounds and coughs, removes background noise and evens out the voice.
//  - Descript (descript.com): its AI editor, Underlord, edits from an instruction. Descript understands only
//    languages written in the Latin alphabet (English, Spanish, French, …), so it is used only for those.
import { openAsBlob } from 'node:fs';
import { createWriteStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

export function proConfig(env = process.env) {
  return {
    auphonic: (env.SD_AUPHONIC_URL || 'https://auphonic.com').replace(/\/+$/, ''),
    descript: (env.SD_DESCRIPT_URL || 'https://descriptapi.com/v1').replace(/\/+$/, ''),
    poll: Number(env.SD_PRO_POLL_MS) || 5000,
    maxWait: (Number(env.SD_PRO_MAX_HOURS) || 6) * 3600_000,
  };
}

// Languages Descript can transcribe (its help centre, "Supported transcription languages").
const DESCRIPT_LANGS = new Set(['en', 'pt', 'ca', 'hr', 'cs', 'da', 'nl', 'fi', 'fr', 'de', 'el', 'hi', 'hu', 'it', 'lv', 'lt', 'ms', 'no', 'nb', 'pl', 'ro', 'sk', 'sl', 'es', 'sv', 'tr', 'cy']);
const LANG_NAMES = { english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt', dutch: 'nl', turkish: 'tr', polish: 'pl', swedish: 'sv', danish: 'da', finnish: 'fi', norwegian: 'no', czech: 'cs', greek: 'el', hindi: 'hi', hungarian: 'hu', romanian: 'ro' };
export function langCode(language) {
  const l = String(language ?? '').trim().toLowerCase();
  return LANG_NAMES[l] ?? (/^[a-z]{2}$/.test(l) ? l : '');
}
export const descriptUnderstands = (language) => DESCRIPT_LANGS.has(langCode(language));

// Which editor makes this version: Descript for a language it understands, else Auphonic, else none (made here).
export function pickEditor(connected, language) {
  if (connected.descript && descriptUnderstands(language)) return 'descript';
  if (connected.auphonic) return 'auphonic';
  return null;
}

// The parts to remove, as [start, end] seconds of the original, from the parts to keep.
export function cutsOf(keeps, duration) {
  const cuts = [];
  let at = 0;
  for (const [a, b] of keeps) { if (a - at > 0.02) cuts.push([+at.toFixed(3), +a.toFixed(3)]); at = Math.max(at, b); }
  if (duration - at > 0.02) cuts.push([+at.toFixed(3), +duration.toFixed(3)]);
  return cuts;
}

async function call(url, init, what) {
  let r;
  try { r = await fetch(url, init); } catch (e) { throw fail(`${what} could not be reached (${e.cause?.code || e.message}).`); }
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (r.status === 401 || r.status === 403) throw fail(`${what} refused the key. Connect it again under Connections → Video editor.`, 409);
  if (r.status === 402) throw fail(`${what}: the account has no minutes or credits left this month.`, 409);
  if (r.status === 429) throw fail(`${what} is busy (too many requests). Try again in a minute.`, 503);
  if (!r.ok) throw fail(`${what} answered ${r.status}: ${String(body?.error_message || body?.message || body?.error || text).slice(0, 200)}`);
  return body ?? {};
}
async function download(url, headers, out, what) {
  let r;
  try { r = await fetch(url, { headers }); } catch (e) { throw fail(`${what}: the finished video could not be downloaded (${e.cause?.code || e.message}).`); }
  if (!r.ok || !r.body) throw fail(`${what}: the finished video could not be downloaded (${r.status}).`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(out));
  if (!statSync(out).size) throw fail(`${what} sent an empty file.`);
}

// ---- Auphonic ----------------------------------------------------------------------------------------------
export async function auphonicCheck(pc, key) {
  const b = await call(`${pc.auphonic}/api/user.json`, { headers: { Authorization: `bearer ${key}` } }, 'Auphonic');
  const d = b.data ?? {};
  return { account: d.username ? String(d.username).slice(0, 60) : 'connected', hours_left: typeof d.credits === 'number' ? Math.round(d.credits * 10) / 10 : null };
}

export async function auphonicEdit(pc, key, { src, out, cuts, title, name = 'video.mp4', onStep = () => {}, stillWanted = () => true }) {
  const H = { Authorization: `bearer ${key}` };
  onStep(0.02, 'Sending the plan to Auphonic…');
  const made = await call(`${pc.auphonic}/api/productions.json`, {
    method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      metadata: { title: String(title || 'Social Desk video').slice(0, 200) },
      algorithms: {
        filtering: true, leveler: true, normloudness: true, loudnesstarget: -16, maxpeak: -1,
        denoise: true, denoiseamount: 12, // 12 dB: clear voice, background noise gone, no robotic sound
        filler_cutter: true, cough_cutter: true, silence_cutter: false, cut_mode: 'apply_cuts',
      },
      cuts,
      output_files: [{ format: 'video', ending: 'mp4' }],
    }),
  }, 'Auphonic');
  const uuid = made.data?.uuid;
  if (!uuid) throw fail('Auphonic did not create the production.');
  try {
    onStep(0.05, 'Uploading the video to Auphonic…');
    const form = new FormData();
    form.append('input_file', await openAsBlob(src), name);
    await call(`${pc.auphonic}/api/production/${uuid}/upload.json`, { method: 'POST', headers: H, body: form }, 'Auphonic');
    await call(`${pc.auphonic}/api/production/${uuid}/start.json`, { method: 'POST', headers: H }, 'Auphonic');
    const t0 = Date.now();
    for (;;) {
      if (!stillWanted()) throw fail('deleted');
      if (Date.now() - t0 > pc.maxWait) throw fail('Auphonic took too long.');
      const p = (await call(`${pc.auphonic}/api/production/${uuid}.json`, { headers: H }, 'Auphonic')).data ?? {};
      if (p.status === 3) {
        const file = (p.output_files ?? []).find((f) => f.format === 'video' && f.download_url) ?? (p.output_files ?? []).find((f) => f.download_url);
        if (!file) throw fail('Auphonic finished but gave no video.');
        onStep(0.9, 'Downloading the finished video from Auphonic…');
        await download(file.download_url, H, out, 'Auphonic');
        const st = p.statistics?.cuts ?? p.statistics?.cut ?? null;
        return { service: 'auphonic', production: uuid, stats: st };
      }
      if (p.status === 2 || p.status === 9) throw fail(`Auphonic could not edit it: ${String(p.error_message || p.status_string || 'error').slice(0, 200)}`);
      onStep(0.1 + Math.min(0.75, (Date.now() - t0) / 1000 / 900), `Auphonic is editing: ${p.status_string || 'working'}…`);
      await sleep(pc.poll);
    }
  } catch (e) {
    if (e.message === 'deleted') fetch(`${pc.auphonic}/api/production/${uuid}.json`, { method: 'DELETE', headers: H }).catch(() => {});
    throw e;
  }
}

// ---- Descript ----------------------------------------------------------------------------------------------
export async function descriptCheck(pc, token) {
  await call(`${pc.descript}/jobs?limit=1`, { headers: { Authorization: `Bearer ${token}` } }, 'Descript');
  return { account: 'connected' };
}

async function descriptJob(pc, H, jobId, label, onStep, from, to, stillWanted) {
  const t0 = Date.now();
  for (;;) {
    if (!stillWanted()) throw fail('deleted');
    if (Date.now() - t0 > pc.maxWait) throw fail(`Descript took too long (${label}).`);
    const j = await call(`${pc.descript}/jobs/${encodeURIComponent(jobId)}`, { headers: H }, 'Descript');
    if (j.job_state === 'stopped') {
      if (j.result?.status !== 'success' && j.result?.status !== 'partial') throw fail(`Descript could not finish (${label}): ${String(j.result?.error_message || j.result?.status || 'error').slice(0, 200)}`);
      return j;
    }
    onStep(from + Math.min(to - from, (to - from) * ((Date.now() - t0) / 1000 / 600)), `Descript: ${j.progress?.label || label}…`);
    await sleep(pc.poll);
  }
}

export async function descriptEdit(pc, token, { src, out, size, language, prompt, title, name = 'video.mp4', onStep = () => {}, stillWanted = () => true }) {
  const H = { Authorization: `Bearer ${token}` };
  const J = { ...H, 'Content-Type': 'application/json' };
  onStep(0.02, 'Sending the video to Descript…');
  const lang = langCode(language);
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? 'mp4').toLowerCase();
  const type = { mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo' }[ext] ?? 'video/mp4';
  const media = `video.${ext}`;
  const imp = await call(`${pc.descript}/jobs/import/project_media`, {
    method: 'POST', headers: J,
    body: JSON.stringify({
      project_name: String(title || 'Social Desk video').slice(0, 200),
      add_media: { [media]: { content_type: type, file_size: size, ...(lang ? { language: lang } : {}) } },
      add_compositions: [{ name: 'Edit', clips: [{ media }] }],
    }),
  }, 'Descript');
  const up = imp.upload_urls?.[media]?.upload_url;
  if (!up || !imp.job_id || !imp.project_id) throw fail('Descript did not give an upload link.');
  onStep(0.05, 'Uploading the video to Descript…');
  let r;
  try { r = await fetch(up, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: await openAsBlob(src) }); } catch (e) { throw fail(`Descript upload failed (${e.cause?.code || e.message}).`); }
  if (!r.ok) throw fail(`Descript upload failed (${r.status}).`);
  await descriptJob(pc, H, imp.job_id, 'reading and transcribing', onStep, 0.1, 0.35, stillWanted);
  onStep(0.35, 'Descript’s AI editor is editing…');
  const ag = await call(`${pc.descript}/jobs/agent`, { method: 'POST', headers: J, body: JSON.stringify({ project_id: imp.project_id, prompt }) }, 'Descript');
  const done = await descriptJob(pc, H, ag.job_id, 'editing', onStep, 0.36, 0.7, stillWanted);
  onStep(0.7, 'Descript is making the finished video…');
  const pub = await call(`${pc.descript}/jobs/publish`, { method: 'POST', headers: J, body: JSON.stringify({ project_id: imp.project_id, media_type: 'Video', resolution: '1080p' }) }, 'Descript');
  const pj = await descriptJob(pc, H, pub.job_id, 'rendering the video', onStep, 0.71, 0.9, stillWanted);
  if (!pj.result?.download_url) throw fail('Descript finished but gave no download link.');
  onStep(0.92, 'Downloading the finished video from Descript…');
  await download(pj.result.download_url, {}, out, 'Descript');
  return { service: 'descript', project_url: imp.project_url ?? null, said: String(done.result?.agent_response ?? '').slice(0, 600) };
}

// What Descript's editor is told: the same professional edit Claude plans, plus the cuts Claude found.
export function descriptPrompt(instruction, cuts) {
  const list = cuts.slice(0, 300).map(([a, b]) => `${a.toFixed(2)}–${b.toFixed(2)} s`).join(', ');
  return `${instruction}\n\nWork like a professional video editor with 20 years of experience, with no questions: remove filler words (um, uh), every word or sentence said twice and every false start (keep the best take once), shorten long pauses between sentences to a natural breath, apply Studio Sound, and keep the meaning and natural rhythm. Never cut a sentence that is said only once. Do not add captions, music or titles.${list ? `\n\nClaude already found these parts of the original to remove (seconds): ${list}.` : ''}`;
}
