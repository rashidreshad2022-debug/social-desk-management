// Quick Assign by voice or text, and task links. All data is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { startServer, owner, join as joinCo } from './helpers.mjs';

function loadAssign() {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../shared/assign.js', import.meta.url), 'utf8'), { window, document: {}, console });
  return (text, people, now) => JSON.parse(JSON.stringify(window.SocialDeskAssign.parse(text, people, now)));
}

test('one sentence, English or Dari, fills person, task, project, day and time', () => {
  const parse = loadAssign();
  const people = [{ id: 'f', name: 'Farshid Reshad' }, { id: 's', name: 'Sara Ahmadi' }, { id: 'a', name: 'Ahmad' }];
  const now = new Date(2026, 11, 15, 12);
  assert.deepEqual(parse('فرشید رشاد اینه یه کار کامپیوتر مرا ترجمه کن دیدلاین تا 18 دسامبر ساعت 4 بعد از ظهر', people, now),
    { assignee: 'f', time: '16:00', due: '2026-12-18', title: 'کار کامپیوتر مرا ترجمه کن' });
  assert.deepEqual(parse('Sara: call the glass supplier, project Atlas, by December 18 at 4 pm', people, now),
    { assignee: 's', project: 'Atlas', time: '16:00', due: '2026-12-18', title: 'Call the glass supplier' });
  assert.deepEqual(parse('به احمد بگو پست های هفته را بنویسد، پروژه زمستان، تا ۲۰ دسامبر ساعت ۹ صبح', people, now),
    { assignee: 'a', project: 'زمستان', time: '09:00', due: '2026-12-20', title: 'پست های هفته را بنویسد' });
  assert.equal(parse('Ask Ahmad to fix the logo tomorrow at 10 am', people, now).due, '2026-12-16');
  assert.equal(parse('سارا گزارش ماهانه را آماده کن تا پنجشنبه', people, now).due, '2026-12-17');
  assert.equal(parse('Sara send invoice in 3 days', people, now).due, '2026-12-18');
  assert.equal(parse('Someone else do it', people, now).assignee, undefined);
});

let ctx, boss, co, sam, samId;
before(async () => {
  ctx = await startServer();
  [boss, co] = await owner(ctx, 'boss@assign.example', 'Atlas Studio (fictional)');
  sam = await joinCo(ctx, boss, co, 'sam@assign.example', 'staff', 'Sam');
  samId = (await sam.me()).user.id;
});
after(() => ctx.stop());
const P = (p) => `/api/companies/${co}${p}`;
const post = (path, body) => fetch(ctx.base + path, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

test('task with a deadline time; the person answers through the link with a voice message', async () => {
  const id = (await boss.req('POST', P('/tasks'), { assignee_id: samId, title: 'Translate the manual (fictional)', due_on: '2026-12-18', due_time: '16:00', notes: 'Sam, translate the manual by Dec 18 at 4 pm' })).data.id;
  assert.equal((await boss.req('POST', P('/tasks'), { assignee_id: samId, title: 'x', due_on: '2026-12-18', due_time: '25:00' })).status, 400);
  let t = (await boss.req('GET', P(`/tasks/${id}`))).data;
  assert.equal(t.due_time, '16:00');
  assert.equal((await sam.req('POST', P(`/tasks/${id}/link`), {})).status, 403, 'only managers make links');
  const link = (await boss.req('POST', P(`/tasks/${id}/link`), {})).data.link;
  const path = new URL(link).pathname;
  const page = await fetch(ctx.base + path);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Translate the manual/);
  assert.match(html, /at 16:00/);
  assert.match(html, /Partly done/);
  assert.equal((await post(path, { outcome: 'partial', text: '' })).status, 400, 'a partial answer needs a reason');
  const voice = Buffer.from('fake-voice-bytes (fictional)').toString('base64');
  assert.equal((await post(path, { outcome: 'partial', text: 'Half is done; chapter 3 needs the original files.', audio: voice, audio_mime: 'audio/webm;codecs=opus' })).status, 303);
  t = (await boss.req('GET', P(`/tasks/${id}`))).data;
  assert.equal(t.status, 'in_progress');
  assert.ok(t.history.some((e) => e.kind === 'partial' && e.user === 'Sam'));
  assert.equal(t.files[0].mime, 'audio/webm');
  const home = (await boss.req('GET', P('/home'))).data;
  assert.ok(home.approvals.some((a) => a.link.endsWith(id) && /partly done/.test(a.meta)), 'the manager is told on Home');
  assert.match(html, /<textarea id="text"[\s\S]*id="attachMount"[\s\S]*Send my answer/, 'an optional file box sits under the message, before Send');
  assert.match(html, /<script src="\/assign.js"><\/script><script src="\/task-reply.js">/);
  const pdf = Buffer.from('%PDF-1.4 fictional proof').toString('base64');
  assert.equal((await post(path, { outcome: 'comment', text: '', doc: pdf, doc_mime: 'application/pdf', doc_name: 'proof (fictional).pdf' })).status, 303, 'a file alone is a valid comment');
  assert.equal((await post(path, { outcome: 'comment', text: 'x', doc: pdf, doc_mime: 'application/x-msdownload', doc_name: 'a.exe' })).status, 400, 'unknown file types are refused');
  assert.equal((await post(path, { outcome: 'done', text: 'All done.', doc: pdf, doc_mime: 'application/pdf', doc_name: 'final.pdf' })).status, 303);
  t = (await boss.req('GET', P(`/tasks/${id}`))).data;
  assert.equal(t.status, 'awaiting_approval');
  assert.deepEqual(t.files.map((f) => f.name).sort(), ['final.pdf', 'proof _fictional_.pdf', t.files.find((f) => f.mime === 'audio/webm').name].sort());
  assert.ok(t.history.some((e) => e.kind === 'file' && e.text === 'final.pdf' && e.user === 'Sam'));
  assert.equal((await post(path, { outcome: 'done', text: 'No file this time.' })).status, 303, 'the file is never required');
  const photo = Buffer.alloc(12 * 1024 * 1024, 7).toString('base64'); // a 12 MB photo (fictional bytes)
  assert.equal((await post(path, { outcome: 'comment', text: 'Big photo', doc: photo, doc_mime: 'image/jpeg', doc_name: 'site.jpg' })).status, 303, 'files up to 25 MB are taken');
  assert.equal((await boss.req('GET', P(`/tasks/${id}/link`))).data.viewed_at != null, true);
  // Closed tasks no longer take answers; a new link replaces the old one.
  t = (await boss.req('GET', P(`/tasks/${id}`))).data;
  assert.equal((await boss.req('POST', P(`/tasks/${id}/action`), { action: 'approve', version: t.version })).status, 200);
  assert.equal((await post(path, { outcome: 'comment', text: 'hi' })).status, 400);
  assert.equal((await fetch(ctx.base + '/t/' + 'y'.repeat(30))).status, 404);
});

test('a task can be from someone else in the team; the receiver answers in the app too', async () => {
  const bossId = (await boss.me()).user.id;
  const id = (await boss.req('POST', P('/tasks'), { sender_id: samId, assignee_id: bossId, title: 'Check the draft (fictional)', due_on: '2026-12-20' })).data.id;
  let t = (await boss.req('GET', P(`/tasks/${id}`))).data;
  assert.equal(t.sender.name, 'Sam');
  assert.equal((await boss.req('POST', P('/tasks'), { sender_id: '00000000-0000-4000-8000-000000000000', assignee_id: bossId, title: 'x' })).status, 400);
  const link = (await boss.req('POST', P(`/tasks/${id}/link`), {})).data.link;
  assert.match(await (await fetch(link.replace(/^http:\/\/[^/]+/, ctx.base))).text(), /<h2>From<\/h2><p>Sam<\/p>/);
  assert.equal((await boss.req('POST', P(`/tasks/${id}/action`), { action: 'partial', text: '', version: t.version })).status, 400, 'a reason is needed');
  assert.equal((await boss.req('POST', P(`/tasks/${id}/action`), { action: 'partial', text: 'Two of three pages done', version: t.version })).status, 200);
  t = (await boss.req('GET', P(`/tasks/${id}`))).data;
  assert.equal(t.status, 'in_progress');
  assert.equal(t.history.at(-1).kind, 'partial');
});
