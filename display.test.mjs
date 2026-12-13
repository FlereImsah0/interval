import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, nextInterval, preview } from './web/display.mjs';
import { phaseAt } from './web/timer.mjs';

const plan = { active: 30000, rest: 10000, rounds: 10, prep: 0 };

test('the preview and timer end at the same instant, without a final rest', () => {
  for (const rounds of [1, 2, 10, 24, 25, 9999]) {
    for (const rest of [0, 10000]) {
      const session = { ...plan, rounds, rest, prep: 3000 };
      const { total, segments } = preview(session);
      assert.equal(phaseAt(session, total - 1).kind, 'active');
      assert.equal(phaseAt(session, total).kind, 'complete');
      assert.equal(segments.reduce((time, [, duration]) => time + duration, 0), total);
      assert.ok(segments.length <= 48);
    }
  }
  assert.equal(clockText(preview(plan).total / 1000), '06:30');
  assert.equal(clockText(86400), '24:00:00');
});

test('open-ended preview shows a repeating cycle', () => {
  const result = preview({ ...plan, rounds: Infinity, prep: 2000 });
  assert.equal(result.total, Infinity);
  assert.deepEqual(result.segments, [['active', 30000], ['rest', 10000]]);
});

test('next interval distinguishes preparation, recovery, zero rest and finish', () => {
  const next = (session, ms) => nextInterval(session, phaseAt(session, ms));
  assert.deepEqual(next({ ...plan, prep: 5000 }, 0), ['Next · Active', '00:30']);
  assert.deepEqual(next(plan, 0), ['Next · Rest', '00:10']);
  assert.deepEqual(next(plan, 30000), ['Next · Active', '00:30']);
  assert.deepEqual(next({ ...plan, rest: 0 }, 0), ['Next · Active', '00:30']);
  assert.deepEqual(next(plan, 360000), ['Last interval', '']);
  assert.deepEqual(next(plan, 390000), ['Total time', '06:30']);
});
