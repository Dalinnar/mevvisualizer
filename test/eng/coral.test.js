// Coral fans riding on a slime block (a wall fan is pushable and sticks to slime).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine } from './helpers.js';

test('a wall fan on a slime block pushed by a sticky piston moves with it and survives', () => {
  // "coral test" by Dalinnar: fan facing north on the slime, sticky piston behind.
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'dead_tube_coral_wall_fan[facing=north,waterlogged=false]');
  e.setRaw(0, 1, 1, 'slime_block');
  e.setRaw(0, 1, 2, 'sticky_piston[facing=north,extended=false]');
  e.place(0, 1, 3, 'redstone_block');
  e.ticks(4);
  // When the fan's moving block finishes, the slime's is still a moving block
  // at progress 1: its face counts as sturdy, so the fan stays.
  assert.equal(e.getStateString(0, 1, -1), 'minecraft:dead_tube_coral_wall_fan[facing=north,waterlogged=false]');
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:slime_block');
  e.destroy(0, 1, 3);
  e.ticks(4);
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:dead_tube_coral_wall_fan[facing=north,waterlogged=false]');
  assert.equal(e.getStateString(0, 1, 1), 'minecraft:slime_block');
});
