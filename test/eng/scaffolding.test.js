// Scaffolding (26.3): distance updates one block per tick, breaking at 7, falling, observers, placement, entities.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { UP, NORTH } from '../../src/eng/core/Direction.js';
import { PrimedTnt } from '../../src/eng/entity/PrimedTnt.js';
import { BlockPos } from '../../src/eng/core/BlockPos.js';

const name = (e, x, y, z) => e.getStateString(x, y, z).replace(/\[.*/, '');
const fallingCount = e => [...e.level.entities.all()].filter(x => x.isA('FallingBlockEntity')).length;
const LOOK_EAST = [1, 0, 0];

/** A pillar on the floor at (0, 1, 0) and an arm going east at y = 1 (x = 1..n), built with the item. */
function buildArm(e, n) {
  assert.ok(e.placeItem(0, 0, 0, UP, 'scaffolding', [0, -1, 0]));
  for (let i = 0; i < n; i++) {
    const r = e.placeItem(0, 1, 0, UP, 'scaffolding', LOOK_EAST);
    assert.ok(r, `arm block ${i + 1}`);
    e.ticks(2);
  }
}

test('distance is 0 on a sturdy block and counts up along an arm', () => {
  const e = makeEngine();
  for (let x = -1; x <= 8; x++) e.setRaw(x, 0, 0, 'air');
  e.place(0, 0, 0, 'stone');
  buildArm(e, 3);
  assert.equal(get(e, 0, 1, 0, 'distance'), 0);
  assert.equal(get(e, 0, 1, 0, 'bottom'), false);
  for (let x = 1; x <= 3; x++) {
    assert.equal(get(e, x, 1, 0, 'distance'), x);
    assert.equal(get(e, x, 1, 0, 'bottom'), true);
  }
});

test('extending the arm past distance 6 places a scaffolding that falls on its first tick', () => {
  const e = makeEngine();
  for (let x = -1; x <= 9; x++) for (let z = -1; z <= 1; z++) e.setRaw(x, 0, z, 'air');
  e.place(0, 0, 0, 'stone');
  buildArm(e, 6);
  assert.equal(get(e, 6, 1, 0, 'distance'), 6);
  const r = e.placeItem(0, 1, 0, UP, 'scaffolding', LOOK_EAST);
  assert.deepEqual(r, { x: 7, y: 1, z: 0 });
  assert.equal(get(e, 7, 1, 0, 'distance'), 7);
  e.tick();
  assert.equal(name(e, 7, 1, 0), 'minecraft:air');
  assert.equal(fallingCount(e), 1);
});

test('removing the support makes the distances leapfrog up to 7, then the blocks break', () => {
  const e = makeEngine();
  for (let x = -1; x <= 6; x++) e.setRaw(x, 0, 0, 'air');
  e.place(0, 0, 0, 'stone');
  buildArm(e, 4);
  const row = () => [0, 1, 2, 3, 4].map(x => (name(e, x, 1, 0) === 'minecraft:air' ? '.' : String(get(e, x, 1, 0, 'distance')))).join(' ');
  assert.equal(row(), '0 1 2 3 4');
  e.destroy(0, 0, 0);
  // each block re-ticks 1 gt after a neighbour changes: neighbours keep holding
  // each other up with higher and higher distances until they reach 7
  const expected = ['2 1 2 3 4', '2 3 2 3 4', '4 3 4 3 4', '4 5 4 5 4', '6 5 6 5 6', '6 . 6 . .', '. . . . .'];
  for (const want of expected) { e.tick(); assert.equal(row(), want); }
  assert.equal(fallingCount(e), 0); // they break (destroyBlock), they do not fall
});

test('a scaffolding loaded at distance 7 falls instead of breaking', () => {
  const e = makeEngine();
  e.setRaw(0, 5, 0, 'scaffolding[distance=7,bottom=true,waterlogged=false]');
  e.level.scheduleTick(new BlockPos(0, 5, 0), e.registry.block('scaffolding'), 1);
  e.tick();
  assert.equal(name(e, 0, 5, 0), 'minecraft:air');
  assert.equal(fallingCount(e), 1);
});

test('an observer sees the distance change when another support is removed', () => {
  const e = makeEngine();
  for (let x = -1; x <= 4; x++) e.setRaw(x, 0, 0, 'air');
  e.place(0, 0, 0, 'stone');
  e.place(2, 0, 0, 'stone');
  buildArm(e, 2); // (1,1,0) distance 1, (2,1,0) distance 0 (on stone)
  assert.equal(get(e, 1, 1, 0, 'distance'), 1);
  e.place(1, 1, -1, 'observer[facing=south]'); // looks at (1,1,0)
  e.ticks(4);
  e.destroy(0, 0, 0); // pillar breaks; (1,1,0) still reaches the stone at x=2: distance 1, no change
  e.destroy(2, 0, 0); // now (2,1,0) goes to 1 and later (1,1,0) to 2 / breaks
  let fired = false;
  for (let t = 0; t < 10; t++) { e.tick(); if (get(e, 1, 1, -1, 'powered')) fired = true; }
  assert.ok(fired);
});

test('TNT stands on top of scaffolding and does not fall through', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'scaffolding', [0, -1, 0]);
  e.placeItem(0, 1, 0, NORTH, 'scaffolding', [0, -1, 0]); // second one on top: (0,2,0)
  e.ticks(2);
  assert.equal(name(e, 0, 2, 0), 'minecraft:scaffolding');
  const tnt = new PrimedTnt(e.level, 0.5, 4, 0.5);
  e.level.addFreshEntity(tnt);
  e.ticks(30);
  assert.ok(Math.abs(tnt.position[1] - 3) < 1e-6, `tnt y ${tnt.position[1]}`);
});

test('sand falling onto scaffolding lands on top of it', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'scaffolding', [0, -1, 0]);
  e.place(0, 6, 0, 'sand');
  e.ticks(60);
  assert.equal(name(e, 0, 1, 0), 'minecraft:scaffolding');
  assert.equal(name(e, 0, 2, 0), 'minecraft:sand');
});
