// Leaves: distance to the nearest log, spreading one block per game tick, decay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';

const dist = (e, x, y, z) => get(e, x, y, z, 'distance');

test('placed leaves take their distance from the neighbours and are persistent', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'oak_log');
  e.place(1, 1, 0, 'oak_leaves');
  e.place(2, 1, 0, 'oak_leaves');
  assert.equal(dist(e, 1, 1, 0), 1);
  assert.equal(dist(e, 2, 1, 0), 2);
  assert.equal(get(e, 1, 1, 0, 'persistent'), true);
});

test('breaking the log updates the leaves one step per game tick until all reach 7', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'oak_log[axis=y]');
  for (let x = 1; x <= 5; x++) e.setRaw(x, 1, 0, `oak_leaves[distance=${x},persistent=false,waterlogged=false]`);
  e.destroy(0, 1, 0);
  const seen = [];
  for (let t = 1; t <= 6; t++) {
    e.tick();
    seen.push([1, 2, 3, 4, 5].map(x => dist(e, x, 1, 0)).join(' '));
  }
  // each leaf takes 1 + its smallest neighbour, read when its 1 gt tick runs
  assert.deepEqual(seen, ['3 2 3 4 5', '3 4 3 4 5', '5 4 5 4 5', '5 6 5 6 5', '7 6 7 6 7', '7 7 7 7 7']);
  // the last changes still schedule redundant ticks (a neighbour at 7 gives 8 != 1); they change nothing
  e.ticks(2);
  assert.equal(e.pendingTicks().length, 0);
  assert.equal([1, 2, 3, 4, 5].map(x => dist(e, x, 1, 0)).join(' '), '7 7 7 7 7');
});

test('leaves at distance 7 decay on random ticks; persistent ones stay', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'oak_leaves[distance=7,persistent=false,waterlogged=false]');
  e.setRaw(2, 1, 0, 'oak_leaves[distance=7,persistent=true,waterlogged=false]');
  e.level.randomTickSpeed = 4096;
  e.ticks(5);
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:air');
  assert.equal(get(e, 2, 1, 0, 'persistent'), true);
});

test('an observer sees leaves change distance when a log is placed', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'oak_leaves[distance=7,persistent=true,waterlogged=false]');
  e.place(0, 1, 1, 'observer[facing=north]'); // faces the leaves
  e.place(0, 1, 2, 'redstone_lamp');
  e.ticks(10);
  e.place(-1, 1, 0, 'oak_log');
  const t = ticksUntil(e, () => get(e, 0, 1, 1, 'powered'), 10);
  assert.equal(dist(e, 0, 1, 0), 1);
  assert.equal(t, 3); // leaf tick (1 gt) + observer delay (2 gt)
});
