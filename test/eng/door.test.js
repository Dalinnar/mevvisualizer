// Doors, trapdoors and fence gates against vanilla 26.3 behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { UP, NORTH, EAST } from '../../src/eng/core/Direction.js';

test('placing a door makes both halves; breaking the bottom removes the top', () => {
  const e = makeEngine();
  const at = e.placeItem(0, 0, 0, UP, 'oak_door', [0, -0.5, -1]);
  assert.deepEqual([at.x, at.y, at.z], [0, 1, 0]);
  assert.equal(get(e, 0, 1, 0, 'half'), 'lower');
  assert.equal(get(e, 0, 2, 0, 'half'), 'upper');
  assert.equal(get(e, 0, 1, 0, 'facing'), NORTH);
  e.destroy(0, 1, 0);
  assert.equal(e.getStateString(0, 2, 0), 'minecraft:air');
});

test('a door needs two free blocks', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'stone');
  assert.equal(e.placeItem(0, 0, 0, UP, 'oak_door', [0, -0.5, -1]), null);
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:air');
});

test('clicking a wooden door opens both halves; an iron door ignores clicks', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'oak_door', [0, -0.5, -1]);
  assert.equal(e.use(0, 2, 0), true);
  assert.equal(get(e, 0, 1, 0, 'open'), true);
  assert.equal(get(e, 0, 2, 0, 'open'), true);
  e.placeItem(2, 0, 0, UP, 'iron_door', [0, -0.5, -1]);
  assert.equal(e.use(2, 1, 0), false);
  assert.equal(get(e, 2, 1, 0, 'open'), false);
});

test('power on either half opens and closes the door (iron and copper too)', () => {
  for (const door of ['iron_door', 'copper_door', 'waxed_oxidized_copper_door', 'spruce_door']) {
    const e = makeEngine();
    e.placeItem(0, 0, 0, UP, door, [0, -0.5, -1]);
    e.place(1, 1, 0, 'stone');
    e.place(1, 2, 0, 'lever[face=floor,facing=north]'); // beside the top half only
    e.use(1, 2, 0);
    assert.equal(get(e, 0, 1, 0, 'open'), true, door);
    assert.equal(get(e, 0, 2, 0, 'powered'), true, door);
    e.use(1, 2, 0);
    assert.equal(get(e, 0, 1, 0, 'open'), false, door);
  }
});

test('a door placed next to a solid block hinges on that side; two doors pair up', () => {
  const e = makeEngine();
  // facing north: left is west, right is east
  e.place(1, 1, 0, 'stone');
  e.place(1, 2, 0, 'stone');
  e.placeItem(0, 0, 0, UP, 'oak_door', [0, -0.5, -1]);
  assert.equal(get(e, 0, 1, 0, 'hinge'), 'right');
  e.placeItem(-1, 0, 0, UP, 'oak_door', [0, -0.5, -1]);
  // a door on the right (east) side: hinge left, so the pair opens like a double door
  assert.equal(get(e, -1, 1, 0, 'hinge'), 'left');
});

test('trapdoors: placement half from the click, power and clicks', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  // clicking the east face of the stone, in its upper half
  e.placeItem(0, 1, 0, EAST, 'oak_trapdoor', [-1, 0, 0], [1, 1.8, 0.5]);
  assert.equal(get(e, 1, 1, 0, 'half'), 'top');
  assert.equal(get(e, 1, 1, 0, 'facing'), EAST);
  e.placeItem(0, 0, 2, UP, 'iron_trapdoor', [0, -1, 0.2]);
  assert.equal(get(e, 0, 1, 2, 'half'), 'bottom');
  assert.equal(e.use(0, 1, 2), false);
  assert.equal(e.use(1, 1, 0), true);
  assert.equal(get(e, 1, 1, 0, 'open'), true);
  e.place(1, 1, 2, 'redstone_block');
  assert.equal(get(e, 0, 1, 2, 'open'), true);
  e.destroy(1, 1, 2);
  assert.equal(get(e, 0, 1, 2, 'open'), false);
});

test('fence gates open away from the player and follow redstone', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'oak_fence_gate', [0, -0.5, -1]); // looking north
  assert.equal(get(e, 0, 1, 0, 'facing'), NORTH);
  // a player on the north side looking south opens it toward the south
  e.use(0, 1, 0, [0, -0.3, 1]);
  assert.equal(get(e, 0, 1, 0, 'open'), true);
  assert.equal(get(e, 0, 1, 0, 'facing').name, 'south');
  e.use(0, 1, 0, [0, -0.3, 1]);
  assert.equal(get(e, 0, 1, 0, 'open'), false);
  e.place(1, 1, 0, 'redstone_block');
  assert.equal(get(e, 0, 1, 0, 'open'), true);
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
});

test('a fence gate between walls is in_wall', () => {
  const e = makeEngine();
  e.place(-1, 1, 0, 'cobblestone_wall');
  e.place(1, 1, 0, 'cobblestone_wall');
  e.placeItem(0, 0, 0, UP, 'oak_fence_gate', [0, -0.5, -1]);
  assert.equal(get(e, 0, 1, 0, 'in_wall'), true);
});
