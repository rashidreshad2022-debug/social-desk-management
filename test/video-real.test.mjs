// The fully automatic edit with real speech-to-text: runs only where `npm run speech:setup` was done and
// espeak-ng can speak the test sentences (skipped elsewhere, also in CI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { idle, videoConfig } from '../lib/videoedit.mjs';

const has = (cmd) => { try { execFileSync(cmd, [cmd === 'ffprobe' ? '-version' : '--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const ready = !!videoConfig({}, 'x.db').stt && has('espeak-ng') && has('ffprobe');

test('real speech: the automatic edit removes a sentence said twice, the um and the long pauses', { skip: !ready && 'needs npm run speech:setup and espeak-ng', timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-real-'));
  try {
    const parts = [['Hello and welcome to my channel.'], [2.5], ['Today I want to talk about job interviews.'], [0.3], ['Today I want to talk about job interviews.'], [1.6], ['umm'], [0.5], ['The first tip is to arrive early.'], [3], ['Thank you for watching.']];
    const list = parts.map(([x], i) => {
      const f = join(dir, `p${i}.wav`), raw = join(dir, `r${i}.wav`);
      if (typeof x === 'number') execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', String(x), f]);
      else { execFileSync('espeak-ng', ['-v', 'en', '-s', '150', '-w', raw, x]); execFileSync('ffmpeg', ['-v', 'error', '-i', raw, '-ar', '22050', '-ac', '1', f]); }
      return `file '${f}'`;
    });
    writeFileSync(join(dir, 'list.txt'), list.join('\n'));
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), join(dir, 'talk.wav')]);
    const clip = join(dir, 'talk.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:d=30', '-i', join(dir, 'talk.wav'), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip]);
    const server = createServer({ dbFile: join(dir, 't.db'), env: { SD_VIDEO_DIR: join(dir, 'v'), SD_VIDEO_PRESET: 'ultrafast' } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const inv = createInvitation(server.db, { kind: 'activation', email: 'a@x.example', workspaceName: 'X' });
    const act = await fetch(`${base}/api/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: inv.token, name: 'A', company_name: 'X (fictional)', password: 'correct horse battery 1' }) });
    const cookie = act.headers.get('set-cookie').split(';')[0];
    const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookie } })).json();
    const H = { Cookie: cookie, 'X-CSRF-Token': me.csrf }, co = me.companies[0].id;
    const bytes = readFileSync(clip);
    const s = await (await fetch(`${base}/api/companies/${co}/video/uploads`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'talk.mp4', size: bytes.length }) })).json();
    await fetch(`${base}/api/companies/${co}/video/${s.id}/chunk?offset=0`, { method: 'POST', headers: H, body: bytes });
    await idle(); await idle();
    const ed = await (await fetch(`${base}/api/companies/${co}/video/${s.id}`, { headers: H })).json();
    server.close();
    const v = ed.versions[0];
    assert.equal(v.status, 'done', v.message);
    assert.ok(ed.analysis.words > 20, `words ${ed.analysis.words}`);
    assert.ok(v.removed.repeats > 2, JSON.stringify(v.removed));
    assert.ok(v.removed.pauses > 5, JSON.stringify(v.removed));
    assert.ok(v.duration < ed.duration * 0.6, `${ed.duration} -> ${v.duration}`);
    // What is left, heard again: every sentence once.
    const out = join(dir, 'v', co, s.id, 'v1.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-ac', '1', '-ar', '16000', join(dir, 'o.wav')]);
    const stt = videoConfig({}, 'x.db').stt.replaceAll('{in}', `"${join(dir, 'o.wav')}"`).replaceAll('{out}', `"${join(dir, 'o')}"`);
    execFileSync('sh', ['-c', stt], { stdio: 'ignore' });
    const text = JSON.parse(readFileSync(join(dir, 'o.json'), 'utf8')).transcription.map((x) => x.text).join(' ').toLowerCase();
    for (const said of ['welcome to my channel', 'job interviews', 'arrive early', 'thank you for watching']) assert.ok(text.includes(said), `${said} missing in: ${text}`);
    assert.equal(text.split('job interviews').length - 1, 1, `said twice still: ${text}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
