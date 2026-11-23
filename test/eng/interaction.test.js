// Right-click order (MultiPlayerGameMode.useItemOn): the clicked block first, then the item; sneaking skips the block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { UP } from '../../src/eng/core/Direction.js';

test('right-clicking a lever with a block in hand flips the lever instead of placing', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'lever[face=floor,facing=north]');
  const r = e.placeItem(0, 1, 0, UP, 'stone', [0, -1, 0]);
  assert.equal(r.used, true);
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  assert.equal(e.getStateString(0, 2, 0), 'minecraft:air');
});

test('sneaking with an item places against a repeater without changing its delay', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'repeater[facing=north]');
  const r = e.placeItem(0, 1, 0, UP, 'redstone_block', [0, -1, 0], null, { sneaking: true });
  assert.deepEqual(r, { x: 0, y: 2, z: 0 });
  assert.equal(get(e, 0, 1, 0, 'delay'), 1);
  assert.equal(e.getStateString(0, 2, 0), 'minecraft:redstone_block');
});

test('a block that does nothing on use gets the item placed against it', () => {
  const e = makeEngine();
  const r = e.placeItem(0, 0, 0, UP, 'stone', [0, -1, 0]);
  assert.deepEqual(r, { x: 0, y: 1, z: 0 });
});
