// Rails (shape connections, powered/activator propagation) and composters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';
import { EAST, UP } from '../../src/eng/core/Direction.js';

const shape = (e, x, y, z) => get(e, x, y, z, 'shape');

test('a third rail turns the end of a straight line into a curve', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'rail');
  e.place(1, 1, 0, 'rail');
  assert.equal(shape(e, 0, 1, 0), 'east_west');
  assert.equal(shape(e, 1, 1, 0), 'east_west');
  e.place(0, 1, 1, 'rail');
  assert.equal(shape(e, 0, 1, 0), 'south_east');
  assert.equal(shape(e, 0, 1, 1), 'north_south');
});

test('a rail one block up makes a slope', () => {
  const e = makeEngine();
  e.place(1, 1, 0, 'stone');
  e.place(0, 1, 0, 'rail');
  e.place(1, 2, 0, 'rail');
  assert.equal(shape(e, 0, 1, 0), 'ascending_east');
  assert.equal(shape(e, 1, 2, 0), 'east_west');
});

test('a rail breaks when the block under it is removed', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  e.place(0, 2, 0, 'rail');
  e.destroy(0, 1, 0);
  assert.equal(e.getStateString(0, 2, 0), 'minecraft:air');
});

test('placing a rail uses the look direction', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'rail', [1, -0.5, 0.1]);
  assert.equal(shape(e, 0, 1, 0), 'east_west');
});

test('powered rails carry power 8 rails from the powered one', () => {
  const e = makeEngine({ floor: [-2, 12, -2, 2] });
  for (let x = 0; x < 11; x++) e.place(x, 1, 0, 'powered_rail[shape=east_west]');
  e.place(-1, 1, 0, 'redstone_block');
  const powered = () => Array.from({ length: 11 }, (_, x) => get(e, x, 1, 0, 'powered'));
  assert.deepEqual(powered(), [true, true, true, true, true, true, true, true, true, false, false]);
  e.destroy(-1, 1, 0);
  assert.deepEqual(powered(), Array(11).fill(false));
});

test('activator rails do not pass power through powered rails', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'activator_rail[shape=east_west]');
  e.place(1, 1, 0, 'powered_rail[shape=east_west]');
  e.place(2, 1, 0, 'activator_rail[shape=east_west]');
  e.place(-1, 1, 0, 'redstone_block');
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  assert.equal(get(e, 1, 1, 0, 'powered'), false);
  assert.equal(get(e, 2, 1, 0, 'powered'), false);
});

test('a T junction switches its curve with redstone power', () => {
  const e = makeEngine();
  e.place(0, 1, -1, 'rail');
  e.place(0, 1, 1, 'rail');
  e.place(0, 1, 0, 'rail');
  e.place(1, 1, 0, 'rail');
  // The east rail could not join (the middle already had two connections).
  assert.equal(shape(e, 0, 1, 0), 'north_south');
  // Placing the lever updates neighbours with the *old* block (air, Level.setBlock),
  // which is not a signal source, so the junction is not re-evaluated yet.
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  assert.equal(shape(e, 0, 1, 0), 'north_south');
  e.use(-1, 1, 0);
  assert.equal(shape(e, 0, 1, 0), 'north_east');
  e.use(-1, 1, 0);
  assert.equal(shape(e, 0, 1, 0), 'south_east');
});

test('a detector rail without minecarts stays off', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'detector_rail');
  assert.equal(get(e, 0, 1, 0, 'powered'), false);
});

// ---- composter ----------------------------------------------------------------

test('a hopper fills a composter; it is ready 20 gt after level 7 and a hopper below takes the bone meal', () => {
  const e = makeEngine();
  e.place(0, 3, 0, 'hopper[facing=down]');
  e.place(0, 2, 0, 'composter');
  e.place(0, 1, 0, 'hopper[facing=east]');
  e.place(1, 1, 0, 'chest[facing=north]');
  e.place(1, 2, 0, 'comparator[facing=west]');
  // cake always adds a layer (compostable/always_add_one)
  e.addToContainer(0, 3, 0, { id: 'cake', count: 1 });
  for (let i = 0; i < 6; i++) e.addToContainer(0, 3, 0, { id: 'pumpkin_pie', count: 1 });
  const lvl = () => get(e, 0, 2, 0, 'level');
  const t7 = ticksUntil(e, () => lvl() === 7, 200);
  assert.ok(t7 > 0, 'reaches level 7');
  const before = e.gameTime;
  ticksUntil(e, () => lvl() !== 7, 40);
  assert.equal(e.gameTime - before, 20);
  // the hopper below pulls the bone meal as soon as it is ready (same tick or the next)
  ticksUntil(e, () => lvl() === 0, 10);
  assert.equal(lvl(), 0);
  ticksUntil(e, () => (e.getContainer(1, 1, 0).slots.some(s => s?.id === 'minecraft:bone_meal')), 20);
  assert.ok(e.getContainer(1, 1, 0).slots.some(s => s?.id === 'minecraft:bone_meal'));
});

test('a comparator reads the composter level; an empty composter always takes an item', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'composter');
  e.place(1, 1, 0, 'comparator[facing=west]');
  e.place(2, 1, 0, 'redstone_wire');
  // wheat seeds are "low" (30%), but the first item on an empty composter always counts
  const r = e.placeItem(0, 1, 0, UP, 'wheat_seeds', [0, -1, 0]);
  assert.equal(r.used, true);
  assert.equal(get(e, 0, 1, 0, 'level'), 1);
  e.ticks(4);
  assert.equal(get(e, 2, 1, 0, 'power'), 1);
});

test('right-clicking a ready composter empties it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'composter[level=8]');
  assert.equal(e.use(0, 1, 0), true);
  assert.equal(get(e, 0, 1, 0, 'level'), 0);
});

test('a hopper cannot insert into a composter at level 7 or from the side', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'composter[level=7]');
  e.place(-1, 1, 0, 'hopper[facing=east]');
  e.addToContainer(-1, 1, 0, { id: 'cake', count: 1 });
  e.ticks(10);
  assert.equal(e.getContainer(-1, 1, 0).slots[0]?.count, 1);
  void EAST;
});
