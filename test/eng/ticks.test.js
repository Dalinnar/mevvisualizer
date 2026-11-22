import test from 'node:test';
import assert from 'node:assert/strict';
import { LevelTicks, TickPriority } from '../../src/eng/level/LevelTicks.js';
import { BlockPos } from '../../src/eng/core/BlockPos.js';

const block = (id, name) => ({ id, name });

test('scheduled ticks run by triggerTick, then priority, then subTickOrder', () => {
  const t = new LevelTicks();
  const A = block(1, 'a'), B = block(2, 'b');
  let sub = 0;
  const sched = (x, b, trigger, prio) => t.schedule({ type: b, pos: new BlockPos(x, 0, 0), triggerTick: trigger, priority: prio, subTickOrder: sub++ });
  sched(0, A, 5, TickPriority.NORMAL);
  sched(1, A, 5, TickPriority.EXTREMELY_HIGH);
  sched(2, A, 4, TickPriority.LOW);
  sched(3, A, 5, TickPriority.EXTREMELY_HIGH);
  sched(4, B, 6, TickPriority.EXTREMELY_HIGH);
  sched(0, A, 3, TickPriority.EXTREMELY_HIGH); // duplicate (pos, type): ignored
  const ran = [];
  t.tick(5, 65536, pos => ran.push(pos.x));
  assert.deepEqual(ran, [2, 1, 3, 0]);
  assert.equal(t.count(), 1);
});

test('willTickThisTick sees collected ticks that have not run yet', () => {
  const t = new LevelTicks();
  const A = block(1, 'a');
  const p0 = new BlockPos(0, 0, 0), p1 = new BlockPos(1, 0, 0);
  t.schedule({ type: A, pos: p0, triggerTick: 1, priority: 0, subTickOrder: 0 });
  t.schedule({ type: A, pos: p1, triggerTick: 1, priority: 0, subTickOrder: 1 });
  const seen = [];
  t.tick(1, 65536, pos => seen.push([pos.x, t.willTickThisTick(p0, A), t.willTickThisTick(p1, A), t.hasScheduledTick(p1, A)]));
  // While p0 runs, p1 is still pending this tick (but no longer "scheduled" in the chunk queue).
  assert.deepEqual(seen, [[0, false, true, false], [1, false, false, false]]);
});
