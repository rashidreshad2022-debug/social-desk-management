// Team Work Center end to end over real HTTP with fictional people and two companies.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createInvitation } from '../lib/auth.mjs';
import { parseQuickAssign } from '../lib/tasks.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sd-team-'));
let server, base;

class Browser {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, body, headers = {}) {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
}

let alice, sara, vic, bob, coA, coB, saraId;
const join_ = async (b, email, name, role) => {
  const inv = createInvitation(server.db, { kind: 'member', email, companyId: coA, role });
  await b.req('POST', '/api/activate', { token: inv.token, name, password: 'a long enough password' });
  return (await b.me()).user.id;
};

before(async () => {
  server = createServer({ dbFile: join(dir, 't.db'), env: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  alice = new Browser(); sara = new Browser(); vic = new Browser(); bob = new Browser();
  const a = createInvitation(server.db, { kind: 'activation', email: 'alice@northline.example', workspaceName: 'Northline' });
  await alice.req('POST', '/api/activate', { token: a.token, name: 'Alice Rahimi', company_name: 'Northline Window Studio (fictional)', password: 'correct horse battery 1' });
  coA = (await alice.me()).companies[0].id;
  saraId = await join_(sara, 'sara@northline.example', 'Sara Ahmadi', 'staff');
  await join_(vic, 'vic@northline.example', 'Vic Viewer', 'viewer');
  const b = createInvitation(server.db, { kind: 'activation', email: 'bob@harbour.example', workspaceName: 'Harbour' });
  await bob.req('POST', '/api/activate', { token: b.token, name: 'Bob', company_name: 'Harbour Supply (fictional)', password: 'another long password 2' });
  coB = (await bob.me()).companies[0].id;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

test('Quick Assign understands who, what, when and how urgent, in English and Dari', () => {
  const members = [{ id: 's', name: 'Sara Ahmadi', email: 'sara@x.example' }, { id: 'o', name: 'Omid Karimi', email: 'omid@x.example' }, { id: 'a', name: 'Alice', email: 'alice@x.example' }];
  const at = new Date('2026-12-16T15:00:00Z'); // a Wednesday
  const p = (t) => parseQuickAssign(t, { members, meId: 'a', now: at });
  assert.deepEqual(p('Sara: call Atlas Travel about the invoice by Friday, urgent'), { title: 'Call Atlas Travel about the invoice', assignee_id: 's', priority: 'urgent', due_on: '2026-12-18', understood: ['For: Sara Ahmadi', 'Priority: urgent', 'Due: 2026-12-18'] });
  assert.equal(p('Ask Omid to measure the windows tomorrow').title, 'Measure the windows');
  assert.equal(p('Ask Omid to measure the windows tomorrow').due_on, '2026-12-17');
  assert.equal(p('remind me to renew the domain on Jan 5').due_on, '2027-01-05');
  assert.equal(p('remind me to renew the domain on Jan 5').assignee_id, 'a');
  const d = p('Omid باید پرده‌ها را تا پنجشنبه نصب کند فوری');
  assert.deepEqual([d.assignee_id, d.priority, d.due_on], ['o', 'urgent', '2026-12-17']);
  assert.equal(p('order fabric samples in 3 days').assignee_id, null);
  assert.equal(p('order fabric samples in 3 days').due_on, '2026-12-19');
});

test('Team Work Center is live; a manager assigns, the person sees it under My tasks', async () => {
  assert.equal((await alice.me()).modules.find((m) => m.key === 'team').state, 'live');
  const parsed = (await alice.req('POST', `/api/companies/${coA}/tasks/parse`, { text: 'Sara: measure the windows at 25 Sample Lane tomorrow, urgent' })).data;
  assert.equal(parsed.assignee_id, saraId);
  const r = await alice.req('POST', `/api/companies/${coA}/tasks`, { ...parsed, details: 'Fictional address.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.assignee, 'Sara Ahmadi');
  const mine = (await sara.req('GET', `/api/companies/${coA}/tasks?scope=mine`)).data;
  assert.equal(mine.tasks.length, 1);
  assert.equal(mine.tasks[0].priority, 'urgent');
  assert.equal(mine.members.find((m) => m.id === saraId).open, 1);
});

test('staff work on their own tasks only; viewers read only', async () => {
  const [t] = (await sara.req('GET', `/api/companies/${coA}/tasks?scope=mine`)).data.tasks;
  // Sara moves her task along and comments.
  assert.equal((await sara.req('POST', `/api/companies/${coA}/tasks/${t.id}/status`, { status: 'doing' })).data.status, 'doing');
  assert.equal((await sara.req('POST', `/api/companies/${coA}/tasks/${t.id}/comments`, { body: 'On my way.' })).status, 200);
  // Sara can create a task for herself, not for Alice.
  const aliceId = (await alice.me()).user.id;
  assert.equal((await sara.req('POST', `/api/companies/${coA}/tasks`, { title: 'Order samples', assignee_id: aliceId })).status, 403);
  const own = await sara.req('POST', `/api/companies/${coA}/tasks`, { title: 'Order samples' });
  assert.equal(own.data.assignee_id, saraId);
  // Sara cannot move or edit Alice's task.
  const at = (await alice.req('POST', `/api/companies/${coA}/tasks`, { title: 'Pay supplier', assignee_id: aliceId })).data;
  assert.equal((await sara.req('POST', `/api/companies/${coA}/tasks/${at.id}/status`, { status: 'done' })).status, 403);
  assert.equal((await sara.req('PUT', `/api/companies/${coA}/tasks/${at.id}`, { title: 'x', version: at.version })).status, 403);
  // Viewer reads but changes nothing.
  assert.ok((await vic.req('GET', `/api/companies/${coA}/tasks`)).data.tasks.length >= 3);
  assert.equal((await vic.req('POST', `/api/companies/${coA}/tasks`, { title: 'x' })).status, 403);
  assert.equal((await vic.req('POST', `/api/companies/${coA}/tasks/${t.id}/comments`, { body: 'x' })).status, 403);
  const full = (await alice.req('GET', `/api/companies/${coA}/tasks/${t.id}`)).data;
  assert.equal(full.comments_list[0].body, 'On my way.');
  assert.equal(full.comments_list[0].user, 'Sara Ahmadi');
});

test('edits use versions, assignees must belong to the company, bad input is refused', async () => {
  const t = (await alice.req('POST', `/api/companies/${coA}/tasks`, { title: 'Call the landlord' })).data;
  const bobId = (await bob.me()).user.id;
  assert.equal((await alice.req('PUT', `/api/companies/${coA}/tasks/${t.id}`, { assignee_id: bobId, version: t.version })).status, 400);
  const ok = await alice.req('PUT', `/api/companies/${coA}/tasks/${t.id}`, { assignee_id: saraId, due_on: '2026-12-01', version: t.version });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.overdue, true);
  assert.equal((await alice.req('PUT', `/api/companies/${coA}/tasks/${t.id}`, { title: 'Stale', version: t.version })).status, 409);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/tasks`, { title: '' })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/tasks`, { title: 'x', due_on: '2026-02-30' })).status, 400);
  assert.equal((await alice.req('POST', `/api/companies/${coA}/tasks/${t.id}/status`, { status: 'lost' })).status, 400);
  assert.ok(server.db.prepare("SELECT 1 FROM audit_events WHERE action = 'task.assign' AND target = ?").get(t.id));
});

test('another company cannot see or touch these tasks', async () => {
  const [t] = (await alice.req('GET', `/api/companies/${coA}/tasks`)).data.tasks;
  assert.equal((await bob.req('GET', `/api/companies/${coA}/tasks`)).status, 404);
  assert.equal((await bob.req('GET', `/api/companies/${coB}/tasks/${t.id}`)).status, 404);
  assert.equal((await bob.req('POST', `/api/companies/${coB}/tasks/${t.id}/status`, { status: 'done' })).status, 404);
  assert.deepEqual((await bob.req('GET', `/api/companies/${coB}/tasks`)).data.tasks, []);
});

test('finished tasks count in the home reports', async () => {
  const [t] = (await sara.req('GET', `/api/companies/${coA}/tasks?scope=mine`)).data.tasks.filter((x) => x.status === 'doing');
  assert.equal((await sara.req('POST', `/api/companies/${coA}/tasks/${t.id}/status`, { status: 'done' })).data.status, 'done');
  const o = (await alice.req('GET', `/api/companies/${coA}/overview?period=week`)).data;
  assert.equal(o.totals.tasks_done, 1);
  assert.equal(o.series.at(-1).team, 1);
  assert.ok(o.recent.some((a) => a.label === 'Task completed'));
  assert.ok(o.tasks_open.open >= 3);
  assert.ok(o.tasks_open.overdue >= 1);
});
