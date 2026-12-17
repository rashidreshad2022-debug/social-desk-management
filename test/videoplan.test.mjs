import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planToSpec, simplePlan, readVideoStatus } from '../lib/videoplan.mjs';

test('video plan: Canva’s limits are kept whatever Claude writes', () => {
  const long = 'x'.repeat(5000);
  const plan = { ...simplePlan('a bakery'), title: 'Fresh bread 🍞 <b>', setting: long, shots: [...simplePlan('a').shots, ...simplePlan('b').shots].map((s) => ({ ...s, action: long })) };
  const { video_title: title, production_spec: sp } = planToSpec(plan, { format: 'wide', post: long });
  assert.equal(title, 'Fresh bread b');
  assert.equal(sp.output.aspect_ratio, '16:9');
  assert.equal(sp.storyboard.length, 4);
  assert.ok(sp.storyboard.every((s) => s.action.length <= 600));
  assert.ok(sp.visual_direction.setting.length <= 600 && sp.brief.objective.length <= 600 && sp.brief.subject.length <= 500);
  assert.ok(JSON.stringify(sp).length < 64 * 1024);
  assert.throws(() => planToSpec({ ...plan, shots: plan.shots.slice(0, 2) }), /four shots/);
});

test('video status: finished, failed and still-working answers are read', () => {
  assert.equal(readVideoStatus({ status: 'FAILED', message: 'blocked' }).state, 'failed');
  assert.equal(readVideoStatus({ status: 'delayed', projects_url: 'https://www.canva.com/projects' }).state, 'delayed');
  const w = readVideoStatus({ status: 'in_progress', continuation_token: 't', polling_policy: { wait_seconds: 1 } });
  assert.equal(w.state, 'working'); assert.equal(w.wait_seconds, 5);
  assert.equal(readVideoStatus({ result: { view_url: 'https://www.canva.com/v/1' } }).state, 'done');
  assert.equal(readVideoStatus({ view_url: 'javascript:alert(1)' }).view_url, null);
});
