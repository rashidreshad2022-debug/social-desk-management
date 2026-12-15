// Home page: one data feed for all seven sections, reports that count those records, client feedback,
// and the same shared home.js/home.css in both editions. All data is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { startServer, owner, join as joinCo } from './helpers.mjs';

let ctx, boss, co, staff, staffId;
before(async () => {
  ctx = await startServer();
  [boss, co] = await owner(ctx, 'boss@home.example', 'Home Windows (fictional)');
  staff = await joinCo(ctx, boss, co, 'sam@home.example', 'staff', 'Sam');
  staffId = (await staff.me()).user.id;
});
after(() => ctx.stop());
const P = (p) => `/api/companies/${co}${p}`;

test('home feed: records of every section, done dates, approvals and activity', async () => {
  const t = (await boss.req('POST', P('/tasks'), { assignee_id: staffId, title: 'Measure Pat\'s windows', due_on: '2020-01-02' })).data;
  const t2 = (await boss.req('POST', P('/tasks'), { assignee_id: staffId, title: 'Call the supplier' })).data;
  assert.equal((await staff.req('POST', P(`/tasks/${t2.id}/action`), { action: 'submit', text: 'Called' })).status, 200);
  const post = (await boss.req('POST', P('/drafts/post'), { channels: ['Instagram'], text: 'Winter sale (fictional)', timezone: 'America/Toronto' })).data;
  let d = (await boss.req('GET', P(`/drafts/post/${post.id}`))).data;
  await boss.req('POST', P(`/drafts/post/${post.id}/review`), { version: d.version });

  const h = (await boss.req('GET', P('/home'))).data;
  assert.equal(h.company.name, 'Home Windows (fictional)');
  const task = h.items.find((x) => x.id === t.id);
  assert.equal(task.module, 'team');
  assert.equal(task.state, 'open');
  assert.equal(task.due, '2020-01-02');
  assert.match(task.link, new RegExp(`^#/c/${co}/team/task/`));
  assert.equal(h.items.find((x) => x.id === t2.id).state, 'review');
  assert.equal(h.items.find((x) => x.id === post.id).module, 'posts');
  assert.ok(h.approvals.some((a) => a.link.endsWith(post.id)), 'post waiting for review is listed');
  assert.ok(h.approvals.some((a) => a.link.endsWith(t2.id) && /sent by Sam/.test(a.meta)), 'task waiting for approval is listed');
  assert.ok(h.activity.some((a) => a.action === 'task.create'));

  // Approving the task makes it "done" with a completion time the reports can count.
  d = (await boss.req('GET', P(`/tasks/${t2.id}`))).data;
  assert.equal((await boss.req('POST', P(`/tasks/${t2.id}/action`), { action: 'approve', version: d.version })).status, 200);
  const done = (await boss.req('GET', P('/home'))).data.items.find((x) => x.id === t2.id);
  assert.equal(done.state, 'done');
  assert.ok(done.done);
});

test('home feed for staff: only their own tasks, no other sections, no approvals or activity', async () => {
  await boss.req('POST', P('/drafts/email'), { to: 'pat@example.com', subject: 'Hello', body: 'x' });
  const h = (await staff.req('GET', P('/home'))).data;
  assert.ok(h.items.length > 0);
  assert.ok(h.items.every((x) => x.module === 'team'));
  assert.deepEqual(h.approvals, []);
  assert.deepEqual(h.activity, []);
  assert.equal(h.connections.gmail.connected, false);
});

test('client feedback: managers record it, staff cannot, ratings are checked', async () => {
  assert.equal((await boss.req('POST', P('/feedback'), { client: 'Bloom Café (fictional)', stars: 6 })).status, 400);
  assert.equal((await boss.req('POST', P('/feedback'), { client: '', stars: 5 })).status, 400);
  assert.equal((await staff.req('POST', P('/feedback'), { client: 'X', stars: 5 })).status, 403);
  assert.equal((await boss.req('POST', P('/feedback'), { client: 'Bloom Café (fictional)', stars: 5, text: 'Great reels.' })).status, 201);
  const h = (await boss.req('GET', P('/home'))).data;
  assert.equal(h.feedback[0].client, 'Bloom Café (fictional)');
  assert.equal(h.feedback[0].stars, 5);
});

test('another company cannot read this home feed', async () => {
  const [other] = await owner(ctx, 'other@home.example', 'Other Co (fictional)');
  assert.equal((await other.req('GET', P('/home'))).status, 404);
  assert.equal((await other.req('POST', P('/feedback'), { client: 'X', stars: 5 })).status, 404);
});

// The shared module's report maths, run on its own with a fixed "today".
function loadHome() {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../shared/home.js', import.meta.url), 'utf8'), { window, document: {}, console });
  // Plain copies, so results compare cleanly outside the sandbox.
  const H = window.SocialDeskHome;
  const plain = (fn) => (...a) => JSON.parse(JSON.stringify(fn(...a)));
  return { ...H, report: plain(H.report), chartSeries: plain(H.chartSeries), describe: plain(H.describe) };
}

test('reports count completed work per period and per section, with trends', () => {
  const H = loadHome();
  const now = new Date(2026, 11, 15, 12); // Tue 15 Dec 2026
  const items = [
    { id: 'a', module: 'team', state: 'done', created: '2026-12-01T10:00:00Z', done: '2026-12-14T15:00:00Z' },
    { id: 'b', module: 'team', state: 'done', created: '2026-11-01T10:00:00Z', done: '2026-11-20T15:00:00Z' },
    { id: 'c', module: 'team', state: 'open', created: '2026-12-02T10:00:00Z', due: '2026-12-10' },
    { id: 'd', module: 'video', state: 'done', created: '2026-12-03T10:00:00Z', done: '2026-12-15T09:00:00Z' },
    { id: 'e', module: 'posts', state: 'review', created: '2026-12-04T10:00:00Z' },
    { id: 'f', module: 'billing', kind: 'invoice', state: 'open', created: '2025-03-04T10:00:00Z', due: '2026-12-01', balance: 5000, payments: [{ cents: 2000, on: '2026-12-05' }] },
  ];
  const month = H.report({ items }, 'month', 2026, now);
  assert.deepEqual(month.kpis.map((k) => k.value), ['1', '1', '0', '1']);
  assert.equal(month.kpis[0].trend, 'Same as last month');
  assert.equal(month.kpis[1].trend, '▲ 1 more than last month');
  const team = month.rows.find((r) => r.key === 'team');
  assert.deepEqual([team.created, team.completed, team.open, team.overdue], [2, 1, 1, 1]);
  assert.equal(month.rows.find((r) => r.key === 'posts').review, 1);
  const bill = month.rows.find((r) => r.key === 'billing');
  assert.equal(bill.overdue, 1);
  assert.equal(bill.paid_cents, 2000);
  assert.equal(bill.outstanding_cents, 5000);
  assert.deepEqual(month.status, { completed: 1, progress: 0, overdue: 1 });

  const week = H.report({ items }, 'week', 2026, now); // week of Mon 14 Dec
  assert.equal(week.kpis[0].value, '1');
  assert.equal(H.report({ items }, 'year', 2025, now).status.progress, 0, 'a past year shows no "now" counts');
  const all = H.report({ items }, 'all', 2026, now);
  assert.equal(all.kpis[0].trend, 'Since 2025');
  assert.deepEqual(H.chartSeries(items, 'all', 2026, 'all', now).bars.map((b) => b.v), [0, 3]);
  assert.equal(H.chartSeries(items, 'month', 2026, 'team', now).bars.at(-1).v, 1);
  assert.match(H.csv({ company: { name: 'X' } }, month), /"Team Work Center",2,1,0,1,1/);
  assert.equal(H.describe('task.approve', 'Call').text, 'Task approved — Call');
  assert.equal(H.describe('listing.sold').module, 'marketplace');
});

test('both editions ship the same Home page files, loaded by their pages', () => {
  const app = '../claude-plugin/social-desk-management/skills/social-desk-management/app/';
  for (const f of ['home.js', 'home.css', 'invoice.js', 'assign.js']) {
    const src = readFileSync(new URL(`../shared/${f}`, import.meta.url), 'utf8');
    assert.equal(readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'), src, `public/${f} is current`);
    assert.equal(readFileSync(new URL(`${app}${f}`, import.meta.url), 'utf8'), src, `Claude edition ${f} is current`);
  }
  assert.match(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /home\.js[\s\S]*app\.js/);
  assert.match(readFileSync(new URL(`${app}index.html`, import.meta.url), 'utf8'), /home\.css[\s\S]*home\.js[\s\S]*app\.js/);
});

test('simple company profile: only the name is required; each form changes only its own fields', async () => {
  const C = `/api/companies/${co}`;
  assert.equal((await boss.req('PUT', C, { gst_hst: '000000000RT0000', default_terms: 'Net 14 (fictional)' })).status, 200);
  assert.equal((await boss.req('PUT', C, { legal_name: 'Home Windows (fictional)', owner_name: '', phone: '', email: '', address: '' })).status, 200, 'name alone is enough');
  assert.equal((await boss.req('PUT', C, { legal_name: '' })).status, 400);
  assert.equal((await boss.req('PUT', C, { email: 'not-an-email' })).status, 400);
  assert.equal((await boss.req('PUT', C, { phone: 'call me' })).status, 400);
  assert.equal((await boss.req('PUT', C, { owner_name: 'Rashid (fictional)', phone: '+1 416 555 0100', email: 'office@home.example', address: '1 Sample Rd, Toronto' })).status, 200);
  const c = (await boss.req('GET', C)).data;
  assert.equal(c.owner_name, 'Rashid (fictional)');
  assert.equal(c.contact, '+1 416 555 0100 · office@home.example', 'quotes and invoices print phone and email');
  assert.equal(c.gst_hst, '000000000RT0000', 'saving the profile keeps the invoice settings');
  assert.equal(c.default_terms, 'Net 14 (fictional)');
  assert.equal((await staff.req('PUT', C, { legal_name: 'X' })).status, 403);
  const h = (await boss.req('GET', P('/home'))).data.company;
  assert.deepEqual([h.owner, h.phone, h.email], ['Rashid (fictional)', '+1 416 555 0100', 'office@home.example']);
});
