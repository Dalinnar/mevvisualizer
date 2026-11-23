// Falling blocks: sand/gravel/concrete powder/anvil/dragon egg (26.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';
import { UP } from '../../src/eng/core/Direction.js';

const falling = e => [...e.level.entities.all()].filter(x => x.isA('FallingBlockEntity'));
const name = (e, x, y, z) => e.getStateString(x, y, z).replace(/\[.*/, '');

test('sand in the air starts falling 2 gt after it is placed and lands on the ground', () => {
  const e = makeEngine();
  e.place(0, 6, 0, 'sand');
  e.tick();
  assert.equal(name(e, 0, 6, 0), 'minecraft:sand');
  e.tick();
  assert.equal(name(e, 0, 6, 0), 'minecraft:air');
  assert.equal(falling(e).length, 1);
  ticksUntil(e, () => falling(e).length === 0, 60);
  assert.equal(name(e, 0, 1, 0), 'minecraft:sand');
});

test('a column of gravel falls when the block under it is removed', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  for (let y = 2; y <= 4; y++) e.place(0, y, 0, 'gravel');
  e.ticks(5);
  assert.equal(falling(e).length, 0);
  e.destroy(0, 1, 0);
  e.ticks(80);
  for (let y = 1; y <= 3; y++) assert.equal(name(e, 0, y, 0), 'minecraft:gravel');
  assert.equal(name(e, 0, 4, 0), 'minecraft:air');
});

test('sand landing in a torch breaks instead of being placed', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'torch');
  e.place(0, 5, 0, 'sand');
  ticksUntil(e, () => falling(e).length === 0 && e.gameTime > 3, 60);
  assert.equal(name(e, 0, 1, 0), 'minecraft:torch');
  assert.equal(name(e, 0, 2, 0), 'minecraft:air');
});

test('concrete powder hardens next to water, also when it lands there', () => {
  const e = makeEngine();
  e.setRaw(1, 1, 0, 'water[level=0]');
  e.placeItem(0, 0, 0, UP, 'red_concrete_powder', [0, -1, 0]);
  assert.equal(name(e, 0, 1, 0), 'minecraft:red_concrete');
  e.setRaw(1, 1, 2, 'water[level=0]');
  e.place(0, 6, 2, 'blue_concrete_powder');
  ticksUntil(e, () => falling(e).length === 0 && e.gameTime > 3, 60);
  assert.equal(name(e, 0, 1, 2), 'minecraft:blue_concrete');
});

test('clicking an anvil wears it down: chipped, damaged, then it breaks', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'anvil', [0, -1, -1]); // looking north: facing east (clockwise)
  assert.equal(get(e, 0, 1, 0, 'facing').name, 'east');
  e.use(0, 1, 0);
  assert.equal(name(e, 0, 1, 0), 'minecraft:chipped_anvil');
  e.use(0, 1, 0);
  assert.equal(name(e, 0, 1, 0), 'minecraft:damaged_anvil');
  assert.equal(get(e, 0, 1, 0, 'facing').name, 'east');
  e.use(0, 1, 0);
  assert.equal(name(e, 0, 1, 0), 'minecraft:air');
});

test('an anvil dropped from high up lands, sometimes damaged by the fall', () => {
  const e = makeEngine();
  e.place(0, 30, 0, 'anvil[facing=north]');
  ticksUntil(e, () => falling(e).length === 0 && e.gameTime > 3, 200);
  assert.match(name(e, 0, 1, 0), /^minecraft:(chipped_|damaged_)?anvil$|^minecraft:air$/);
});

test('a piston pushing sand off a ledge makes it fall', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  e.place(1, 1, 0, 'stone');
  e.place(0, 2, 0, 'piston[facing=east]');
  e.place(1, 2, 0, 'sand');
  e.place(-1, 2, 0, 'redstone_block');
  ticksUntil(e, () => name(e, 2, 1, 0) === 'minecraft:sand', 40);
  assert.equal(name(e, 2, 1, 0), 'minecraft:sand');
});

test('clicking the dragon egg teleports it nearby', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dragon_egg');
  e.use(0, 1, 0);
  assert.equal(name(e, 0, 1, 0), 'minecraft:air');
  let found = 0;
  for (let x = -16; x <= 16; x++) for (let y = -8; y <= 9; y++) for (let z = -16; z <= 16; z++) if (name(e, x, y, z) === 'minecraft:dragon_egg') found++;
  assert.equal(found, 1);
});
