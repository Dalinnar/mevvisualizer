// Regression: "seamless automatic floor anvil by Dich" (user schematic). It relies on a hopper
// that keeps failing to pull from a barrel, which makes the comparator next to the barrel
// update the sticky piston in front of it (BaseContainerBlockEntity.removeItem -> setChanged).
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from './fixtures/floorAnvil.js';

test('breaking the top anvil makes the machine bring the next anvil up', () => {
  const e = build();
  e.ticks(10);
  assert.equal(e.getStateString(2, 12, 1), 'minecraft:anvil[facing=north]');
  e.destroy(2, 12, 1);
  e.ticks(80);
  assert.equal(e.getStateString(2, 12, 1), 'minecraft:anvil[facing=north]');
  assert.equal(e.getStateString(1, 9, 2), 'minecraft:air'); // taken from the refill column
});
