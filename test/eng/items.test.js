// Item entities (26.3): dispensers/droppers shooting items, hoppers picking them up,
// pressure plates, merging, despawning, explosions, containers spilling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';
import { ItemEntity } from '../../src/eng/entity/ItemEntity.js';
import { ItemStack } from '../../src/eng/item/ItemStack.js';
import { MinecartHopper } from '../../src/eng/entity/Minecarts.js';
import { PrimedTnt } from '../../src/eng/entity/PrimedTnt.js';
import { loadRegionExtras } from '../../src/eng/io/litematic.js';

const items = e => [...e.level.entities.all()].filter(x => x.isA('ItemEntity'));
const total = e => items(e).reduce((n, it) => n + it.getItem().getCount(), 0);
const stack = (e, id, count = 1) => new ItemStack(e.registry.items.get('minecraft:' + id), count);
const spawn = (e, id, x, y, z, count = 1) => {
  const it = new ItemEntity(e.level, x, y, z, stack(e, id, count), 0, 0, 0);
  e.level.addFreshEntity(it);
  return it;
};
const pulse = (e, x, y, z) => { e.place(x, y, z, 'redstone_block'); e.tick(); e.destroy(x, y, z); };

test('a dropper with nothing in front shoots one item out of its face, which lands and rests', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dropper[facing=east]');
  e.addToContainer(0, 1, 0, { id: 'cobblestone', count: 5 });
  pulse(e, 0, 2, 0);
  ticksUntil(e, () => items(e).length > 0, 10);
  const [it] = items(e);
  assert.equal(it.getItem().getCount(), 1);
  assert.equal(it.getItem().item.name, 'minecraft:cobblestone');
  // spawned 0.7 blocks east of the centre, 0.15625 lower
  assert.ok(Math.abs(it.position[0] - 1.2) < 0.4, `x ${it.position[0]}`);
  e.ticks(60);
  assert.ok(it.onGround);
  assert.ok(Math.abs(it.position[1] - 1) < 1e-9, `y ${it.position[1]}`);
  assert.equal(e.getContainer(0, 1, 0).slots.reduce((n, s) => n + (s?.count ?? 0), 0), 4);
});

test('a dispenser shoots non-special items as item entities too', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dispenser[facing=up]');
  e.addToContainer(0, 1, 0, { id: 'redstone', count: 1 });
  pulse(e, 1, 1, 0);
  ticksUntil(e, () => items(e).length > 0, 10);
  assert.equal(items(e)[0].getItem().item.name, 'minecraft:redstone');
  assert.ok(items(e)[0].deltaMovement[1] > 0); // shot upward
});

test('items dropped next to each other merge into one stack', () => {
  const e = makeEngine();
  for (let i = 0; i < 3; i++) spawn(e, 'stone', 0.5 + i * 0.2, 1, 0.5);
  e.ticks(81);
  assert.equal(items(e).length, 1);
  assert.equal(items(e)[0].getItem().getCount(), 3);
});

test('an item despawns after 6000 ticks', () => {
  const e = makeEngine();
  const it = spawn(e, 'stone', 0.5, 1, 0.5);
  it.age = 5998;
  e.tick();
  assert.equal(items(e).length, 1);
  e.tick();
  assert.equal(items(e).length, 0);
});

test('a hopper picks up items that land on it, a full block on top stops it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'hopper[facing=down]');
  spawn(e, 'stone', 0.5, 3, 0.5, 3);
  ticksUntil(e, () => items(e).length === 0, 40);
  assert.equal(e.getContainer(0, 1, 0).slots[0].count, 3);
  // covered hopper: an item lying on the full block above is not taken
  e.place(2, 1, 0, 'hopper[facing=down]');
  e.place(2, 2, 0, 'stone');
  spawn(e, 'dirt', 2.5, 3.0, 0.5);
  e.ticks(30);
  assert.equal(items(e).length, 1);
});

test('a dropper above a hopper-fed chain: dropped items end up in the chest', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'chest[facing=north]');
  e.place(0, 2, 0, 'hopper[facing=down]');
  e.place(-1, 3, 0, 'dropper[facing=east]'); // shoots the item over the hopper
  e.addToContainer(-1, 3, 0, { id: 'gold_ingot', count: 1 });
  pulse(e, -2, 3, 0);
  ticksUntil(e, () => (e.getContainer(0, 1, 0).slots.find(s => s)?.count ?? 0) === 1, 100);
  assert.equal(e.getContainer(0, 1, 0).slots.find(s => s).id, 'minecraft:gold_ingot');
  assert.equal(items(e).length, 0);
});

test('a hopper minecart picks up an item next to it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'rail');
  const cart = new MinecartHopper(e.level, 0.5, 1.0625, 0.5);
  e.level.addFreshEntity(cart);
  spawn(e, 'iron_ingot', 1.0, 1, 0.5, 2);
  ticksUntil(e, () => items(e).length === 0, 20);
  assert.equal(cart.getItem(0).getCount(), 2);
});

test('a wooden pressure plate is pressed by an item and released when it is gone', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'oak_pressure_plate');
  const it = spawn(e, 'stone', 0.5, 1.5, 0.5);
  ticksUntil(e, () => get(e, 0, 1, 0, 'powered'), 20);
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  it.discard();
  e.ticks(21);
  assert.equal(get(e, 0, 1, 0, 'powered'), false);
});

test('a stone pressure plate ignores items', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone_pressure_plate');
  spawn(e, 'stone', 0.5, 1.5, 0.5);
  e.ticks(20);
  assert.equal(get(e, 0, 1, 0, 'powered'), false);
});

test('a light weighted pressure plate gives one level per item entity', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'light_weighted_pressure_plate');
  spawn(e, 'stone', 0.5, 1.2, 0.5);
  spawn(e, 'dirt', 0.5, 1.2, 0.5);
  spawn(e, 'sand', 0.5, 1.2, 0.5);
  e.ticks(15);
  assert.equal(get(e, 0, 1, 0, 'power'), 3);
});

test('explosions destroy items', () => {
  const e = makeEngine();
  spawn(e, 'stone', 3.5, 1, 0.5);
  spawn(e, 'nether_star', 3.5, 1, 1.5);
  const tnt = new PrimedTnt(e.level, 0.5, 1, 0.5, { random: false });
  tnt.fuse = 1;
  e.level.addFreshEntity(tnt);
  e.tick();
  assert.deepEqual(items(e).map(i => i.getItem().item.name), ['minecraft:nether_star']);
});

test('breaking a chest spills its items; a shulker box keeps them', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'chest[facing=north]');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 64 });
  e.destroy(0, 1, 0);
  assert.equal(total(e), 64);
  assert.ok(items(e).length >= 3); // split into stacks of 10-30
  e.place(3, 1, 0, 'shulker_box');
  e.addToContainer(3, 1, 0, { id: 'dirt', count: 5 });
  e.destroy(3, 1, 0);
  assert.equal(total(e), 64);
});

test('item entities saved in a schematic are loaded', () => {
  const e = makeEngine();
  loadRegionExtras(e, {
    Size: { x: 1, y: 1, z: 1 },
    Entities: [{ id: 'minecraft:item', Pos: [0.5, 1, 0.5], Motion: [0, 0, 0], Item: { id: 'minecraft:redstone', count: 7 }, Age: 10, PickupDelay: 0 }],
  }, [0, 0, 0]);
  assert.equal(items(e).length, 1);
  assert.equal(items(e)[0].getItem().getCount(), 7);
});

test('items and minecarts falling into the void are removed 64 blocks under the bottom of the world', () => {
  const e = makeEngine();
  const it = spawn(e, 'stone', 20.5, -100, 20.5); // outside the floor: nothing under it
  const cart = new MinecartHopper(e.level, 22.5, -100, 20.5);
  e.level.addFreshEntity(cart);
  ticksUntil(e, () => it.removed, 100);
  assert.equal(it.removed, true);
  assert.ok(it.position[1] < -128 && it.position[1] > -140, `y ${it.position[1]}`);
  ticksUntil(e, () => cart.removed, 100); // carts fall slower (0.95 drag in the air)
  assert.equal(cart.removed, true);
  assert.ok(cart.position[1] < -128, `cart y ${cart.position[1]}`);
});

test('a cobweb slows a falling item down to 5% vertically', () => {
  const e = makeEngine();
  for (let y = 1; y <= 4; y++) e.place(0, y, 0, 'cobweb');
  const free = spawn(e, 'stone', 3.5, 5, 0.5);
  const webbed = spawn(e, 'stone', 0.5, 5, 0.5);
  e.ticks(30);
  assert.ok(free.onGround && Math.abs(free.position[1] - 1) < 1e-9);
  assert.ok(webbed.position[1] > 3.5, `webbed item at y ${webbed.position[1]}`); // barely moved inside the web
  // inside the web it falls 0.002 a tick (gravity 0.04 x 0.05): four blocks of web take ~2000 ticks
  const y0 = webbed.position[1];
  e.ticks(100);
  assert.ok(Math.abs(y0 - webbed.position[1] - 0.2) < 0.01, `fell ${y0 - webbed.position[1]}`);
  e.ticks(2000);
  assert.ok(Math.abs(webbed.position[1] - 1) < 1e-3, `webbed item ends on the floor, y ${webbed.position[1]}`);
});

test('an item sinks slowly into powder snow; one that fell from high up first lands on it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'powder_snow');
  const it = spawn(e, 'stone', 0.5, 2.2, 0.5);
  e.ticks(4);
  assert.ok(it.position[1] < 2 && it.position[1] > 1, `inside the snow, y ${it.position[1]}`);
  e.ticks(60);
  assert.ok(Math.abs(it.position[1] - 1) < 1e-6, `sank to the bottom, y ${it.position[1]}`);
  // from 6 blocks up: lands on the 0.9 tall falling shape first
  e.place(3, 1, 0, 'powder_snow');
  const high = spawn(e, 'stone', 3.5, 8, 0.5);
  ticksUntil(e, () => high.position[1] < 2.0, 60);
  assert.ok(Math.abs(high.position[1] - (1 + Math.fround(0.9))) < 1e-6, `landed on top, y ${high.position[1]}`);
});

test('sand lands on powder snow like on a full block after a short fall; from high up it breaks on it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'powder_snow');
  e.place(0, 3, 0, 'sand');
  e.ticks(30);
  assert.equal(e.getStateString(0, 2, 0), 'minecraft:sand');
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:powder_snow');
  // fallen more than 2.5 blocks: lands on the 0.9 tall shape, inside the snow cell, which it cannot replace
  e.place(3, 1, 0, 'powder_snow');
  e.place(3, 8, 0, 'sand');
  e.ticks(60);
  assert.equal(e.getStateString(3, 2, 0), 'minecraft:air');
  assert.equal(e.getStateString(3, 1, 0), 'minecraft:powder_snow');
});
