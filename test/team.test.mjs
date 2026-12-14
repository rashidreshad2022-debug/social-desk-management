// Team Work Center: manager → employee workflow across separate accounts, with fictional data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, owner, join } from './helpers.mjs';

let ctx, boss, co, sara, omar, viewer, other, otherCo, saraId;

before(async () => {
  ctx = await startServer();
  [boss, co] = await owner(ctx, 'boss@northline.example', 'Northline Window Studio (fictional)');
  sara = await join(ctx, boss, co, 'sara@northline.example', 'staff', 'Sara Ahmadi');
  omar = await join(ctx, boss, co, 'omar@northline.example', 'staff', 'Omar Khan');
  viewer = await join(ctx, boss, co, 'view@northline.example', 'viewer', 'Vera');
  [other, otherCo] = await owner(ctx, 'other@harbour.example', 'Harbour Supply (fictional)');
  saraId = (await sara.me()).user.id;
});
after(() => ctx.stop());

const T = (c) => `/api/companies/${c}/tasks`;

test('manager assigns; only that employee sees it', async () => {
  const r = await boss.req('POST', T(co), { assignee_id: saraId, title: 'Measure windows at Harbour Home', due_on: '2026-12-18', project: 'Spring install' });
  assert.equal(r.status, 201);
  assert.equal((await sara.req('GET', T(co))).data.length, 1);
  assert.equal((await omar.req('GET', T(co))).data.length, 0);
  assert.equal((await omar.req('GET', `${T(co)}/${r.data.id}`)).status, 404);
  assert.equal((await viewer.req('GET', `${T(co)}/${r.data.id}`)).status, 200);
  assert.equal((await other.req('GET', `${T(co)}/${r.data.id}`)).status, 404);
  assert.equal((await other.req('GET', `${T(otherCo)}/${r.data.id}`)).status, 404);
});

test('staff cannot assign, cannot approve their own work, cannot see invoices', async () => {
  assert.equal((await sara.req('POST', T(co), { assignee_id: saraId, title: 'x', due_on: '2026-12-20' })).status, 403);
  assert.equal((await sara.req('GET', `/api/companies/${co}/documents`)).status, 403);
  const [t] = (await sara.req('GET', T(co))).data;
  assert.equal((await sara.req('POST', `${T(co)}/${t.id}/action`, { action: 'approve' })).status, 403);
  assert.equal((await boss.req('POST', T(co), { assignee_id: (await viewer.me()).user.id, title: 'x' })).status, 400);
});

test('full loop: start → submit → return → submit → approve, with history and messages', async () => {
  const [t] = (await sara.req('GET', T(co))).data;
  const a = (who, action, text) => who.req('POST', `${T(co)}/${t.id}/action`, { action, text });
  assert.equal((await a(sara, 'start')).status, 200);
  assert.equal((await a(sara, 'submit', 'Measured all six windows')).status, 200);
  assert.equal((await a(boss, 'return')).status, 400); // a reason is required
  assert.equal((await a(boss, 'return', 'Please add the photos')).status, 200);
  assert.equal((await sara.req('POST', `${T(co)}/${t.id}/replies`, { text: 'Photos attached' })).status, 201);
  const file = await sara.req('POST', `${T(co)}/${t.id}/files`, { name: 'notes.txt', mime: 'text/plain', b64: Buffer.from('fictional notes').toString('base64') });
  assert.equal(file.status, 201);
  assert.equal((await sara.req('POST', `${T(co)}/${t.id}/files`, { name: 'x.exe', mime: 'application/x-msdownload', b64: 'AA==' })).status, 400);
  assert.equal((await a(sara, 'submit')).status, 200);
  assert.equal((await a(boss, 'approve')).status, 200);
  assert.equal((await a(boss, 'approve')).status, 409); // already completed
  const d = (await boss.req('GET', `${T(co)}/${t.id}`)).data;
  assert.equal(d.status, 'completed');
  assert.deepEqual(d.history.map((e) => e.kind), ['assigned', 'start', 'submit', 'return', 'reply', 'file', 'submit', 'approve']);
  const f = await sara.req('GET', `${T(co)}/${t.id}/files/${d.files[0].id}`);
  assert.equal(f.data.toString(), 'fictional notes');
  assert.equal((await omar.req('GET', `${T(co)}/${t.id}/files/${d.files[0].id}`)).status, 404);
});

test('stale version is refused; reassignment moves visibility', async () => {
  const r = await boss.req('POST', T(co), { assignee_id: saraId, title: 'Call supplier about glass', due_on: '2020-01-02' });
  const t = (await boss.req('GET', `${T(co)}/${r.data.id}`)).data;
  assert.equal(t.overdue, true);
  const omarId = (await omar.me()).user.id;
  assert.equal((await boss.req('PUT', `${T(co)}/${t.id}`, { title: t.title, assignee_id: omarId, due_on: '2026-12-30', version: t.version - 1 })).status, 409);
  assert.equal((await boss.req('PUT', `${T(co)}/${t.id}`, { title: t.title, assignee_id: omarId, due_on: '2026-12-30', version: t.version })).status, 200);
  assert.equal((await sara.req('GET', `${T(co)}/${t.id}`)).status, 404);
  assert.equal((await omar.req('GET', `${T(co)}/${t.id}`)).status, 200);
});

test('weekly report counts recorded tasks only', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const r = await boss.req('GET', `/api/companies/${co}/team/report?from=${today}&to=${today}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.tasks.assigned, 2);
  assert.equal(r.data.tasks.completed, 1);
  assert.equal(r.data.tasks.returned, 1);
  assert.equal((await sara.req('GET', `/api/companies/${co}/team/report?from=${today}&to=${today}`)).status, 403);
});
