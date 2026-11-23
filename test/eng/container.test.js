// Hoppers, containers and comparators against known vanilla behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';

const count = (e, x, y, z) => (e.getContainer(x, y, z)?.slots ?? []).reduce((n, s) => n + (s?.count ?? 0), 0);

test('a hopper moves one item every 8 gt (2.5 items/s)', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'hopper[facing=east]');
  e.place(1, 1, 0, 'chest[facing=north]');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 5 });
  const arrivals = [];
  for (let t = 1; t <= 40; t++) {
    const before = count(e, 1, 1, 0);
    e.tick();
    if (count(e, 1, 1, 0) > before) arrivals.push(t);
  }
  assert.deepEqual(arrivals, [1, 9, 17, 25, 33]);
  assert.equal(count(e, 0, 1, 0), 0);
  assert.equal(count(e, 1, 1, 0), 5);
});

test('a powered hopper is locked', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'hopper[facing=east]');
  e.place(1, 1, 0, 'barrel');
  e.place(0, 1, 1, 'redstone_block');
  assert.equal(get(e, 0, 1, 0, 'enabled'), false);
  e.addToContainer(0, 1, 0, { id: 'stone', count: 5 });
  e.ticks(20);
  assert.equal(count(e, 1, 1, 0), 0);
  e.destroy(0, 1, 1);
  e.ticks(1);
  assert.equal(count(e, 1, 1, 0), 1);
});

test('hopper chain: a receiving hopper pushes 7 gt later when it ticks after the source', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'hopper[facing=east]');
  e.place(1, 1, 0, 'hopper[facing=east]');
  e.place(2, 1, 0, 'hopper[facing=east]');
  e.place(3, 1, 0, 'chest[facing=north]');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 1 });
  let arrived = -1;
  for (let t = 1; t <= 40 && arrived < 0; t++) { e.tick(); if (count(e, 3, 1, 0)) arrived = t; }
  // tick 1: H0 pushes; H1 (not ticked yet this gt) gets cooldown 8 and decrements it the same gt
  // -> pushes at gt 8; H2 likewise -> chest at gt 15.
  assert.equal(arrived, 15);
});

test('hoppers pull from a container above', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'barrel');
  e.place(0, 1, 0, 'hopper[facing=down]');
  e.addToContainer(0, 2, 0, { id: 'redstone', count: 3 });
  e.ticks(1);
  assert.equal(count(e, 0, 1, 0), 1);
  e.ticks(16);
  assert.equal(count(e, 0, 1, 0), 3);
});

test('comparator reads container fullness (Mth.lerpDiscrete)', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'hopper[facing=down]');
  e.place(1, 1, 0, 'comparator[facing=west]'); // reads the hopper behind it
  e.place(2, 1, 0, 'redstone_wire');
  e.place(0, 0, 0, 'stone'); // hopper points into stone: keeps its items
  const signal = () => { e.ticks(4); return get(e, 2, 1, 0, 'power'); };
  assert.equal(signal(), 0);
  e.addToContainer(0, 1, 0, { id: 'stone', count: 1 });
  assert.equal(signal(), 1, '1 item -> 1');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 127 }); // 2 full stacks of 5 slots
  assert.equal(signal(), 6, '128/320 -> 6');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 192 });
  assert.equal(signal(), 15, 'full -> 15');
  e.clearContainer(0, 1, 0);
  e.addToContainer(0, 1, 0, { id: 'iron_shovel', count: 1 });
  assert.equal(signal(), 3, 'one unstackable item fills its slot: 1/5 -> 3');
  e.clearContainer(0, 1, 0);
  e.addToContainer(0, 1, 0, { id: 'ender_pearl', count: 16 });
  assert.equal(signal(), 3, 'a full 16-stack counts as a full slot');
});

test('a chest with a solid block above reads 0 on a comparator, but hoppers still use it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'chest[facing=north]');
  e.place(1, 1, 0, 'comparator[facing=west]');
  e.place(2, 1, 0, 'redstone_wire');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 64 });
  e.ticks(4);
  assert.equal(get(e, 2, 1, 0, 'power'), 1);
  e.place(0, 2, 0, 'stone');
  e.ticks(4);
  assert.equal(get(e, 2, 1, 0, 'power'), 1, 'no update reached the comparator: stale value');
  e.place(1, 1, 1, 'stone'); // an update next to the comparator
  e.ticks(4);
  assert.equal(get(e, 2, 1, 0, 'power'), 0, 'blocked chest reads 0');
  // hoppers ignore the block above
  e.place(0, 1, -1, 'hopper[facing=south]');
  e.addToContainer(0, 1, -1, { id: 'stone', count: 1 });
  e.ticks(1);
  assert.equal(count(e, 0, 1, 0), 65);
});

test('double chest: 54 slots, hopper fills the first half first', () => {
  const e = makeEngine();
  // facing north: type=left is at the west... pair (0,1,0) right + (1,1,0) left
  e.place(0, 1, 0, 'chest[facing=north,type=left]', { raw: true });
  e.place(1, 1, 0, 'chest[facing=north,type=right]', { raw: true });
  e.place(0, 2, 0, 'hopper[facing=down]');
  e.addToContainer(0, 2, 0, { id: 'stone', count: 1 });
  e.ticks(1);
  // the "right" half is the first container of the pair (each half's own block entity)
  const own = x => e.level.blockEntityAt(x, 1, 0).items.reduce((n, st) => n + st.getCount(), 0);
  assert.equal(own(1), 1, 'item went into the first half (type=right)');
  assert.equal(own(0), 0);
});

test('shulker boxes reject shulker boxes from hoppers', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'hopper[facing=east]');
  e.place(1, 1, 0, 'shulker_box');
  e.addToContainer(0, 1, 0, { id: 'red_shulker_box', count: 1 });
  e.addToContainer(0, 1, 0, { id: 'stone', count: 1 });
  e.ticks(20);
  assert.equal(count(e, 1, 1, 0), 1, 'only the stone went in');
  assert.equal(e.getContainer(1, 1, 0).slots[0].id, 'minecraft:stone');
});

test('dropper pushes one item into the container it faces, 4 gt after power', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dropper[facing=east]');
  e.place(1, 1, 0, 'hopper[facing=down]');
  e.place(1, 0, 0, 'stone');
  e.addToContainer(0, 1, 0, { id: 'stone', count: 3 });
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  let t = 0;
  while (count(e, 1, 1, 0) === 0 && t < 20) { e.tick(); t++; }
  assert.equal(t, 4);
  assert.equal(count(e, 0, 1, 0), 2);
});

test('stack sizes: 64, 16 and unstackable', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'barrel');
  assert.equal(e.addToContainer(0, 1, 0, { id: 'stone', count: 64 * 27 + 5 }), 5);
  e.clearContainer(0, 1, 0);
  assert.equal(e.addToContainer(0, 1, 0, { id: 'ender_pearl', count: 16 * 27 + 1 }), 1);
  e.clearContainer(0, 1, 0);
  assert.equal(e.addToContainer(0, 1, 0, { id: 'diamond_sword', count: 28 }), 1);
});

test('litematic block entities: hopper items and comparator outputs load (hopper counter)', async () => {
  const { loadRegionExtras } = await import('../../src/eng/io/litematic.js');
  const e = makeEngine();
  // "hopper counter" by Dalinnar: region Position x=1, Size x=-2 -> min corner x=0
  e.setRaw(1, 0, 1, 'comparator[facing=south,mode=compare,powered=false]');
  e.setRaw(1, 0, 2, 'hopper[enabled=true,facing=south]');
  e.setRaw(1, 0, 3, 'hopper[enabled=false,facing=north]');
  e.setRaw(1, 0, 4, 'comparator[facing=north,mode=compare,powered=true]');
  const region = { TileEntities: [
    { x: 1, y: 0, z: 1, id: 'minecraft:comparator', OutputSignal: 0, components: {} },
    { x: 1, y: 0, z: 2, id: 'minecraft:hopper', TransferCooldown: 0, Items: [], components: {} },
    { x: 1, y: 0, z: 3, id: 'minecraft:hopper', TransferCooldown: 0, Items: [{ Slot: 0, id: 'minecraft:barrel', count: 5 }], components: {} },
    { x: 1, y: 0, z: 4, id: 'minecraft:comparator', OutputSignal: 1, components: {} },
  ] };
  assert.deepEqual(loadRegionExtras(e, region, [0, 0, 0]), { blockEntities: 4, ticks: 0, entities: 0 });
  assert.deepEqual(e.getContainer(1, 0, 3).slots[0], { id: 'minecraft:barrel', count: 5, max: 64 });
  assert.equal(count(e, 1, 0, 2), 0);
  assert.equal(e.level.getBlockEntity(new (await import('../../src/eng/core/BlockPos.js')).BlockPos(1, 0, 4)).getOutputSignal(), 1);
});

test('a hopper failing to pull from a barrel still makes a compare comparator update the block in front (BUD)', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'barrel[facing=up]');
  e.addToContainer(0, 2, 0, { id: 'blaze_rod', count: 1 });
  e.place(0, 1, 0, 'hopper[facing=east]');
  for (let i = 0; i < 5; i++) e.setContainerSlot(0, 1, 0, i, { id: 'coal', count: 1 }); // no room for the blaze rod
  e.place(1, 1, 0, 'stone'); // the hopper points into stone: no pushing
  e.place(1, 2, 0, 'comparator[facing=west]'); // reads the barrel, outputs east
  e.ticks(6);
  // a BUD-powered sticky piston in front of the comparator (powered, never updated)
  e.setRaw(2, 2, 0, 'sticky_piston[facing=up,extended=false]');
  e.ticks(6);
  assert.equal(e.registry.getValue(e.getState(2, 2, 0), 'extended'), true);
  assert.equal(e.getContainer(0, 2, 0).slots[0]?.id, 'minecraft:blaze_rod'); // the item never really left
});

test('placing a chest next to another makes a double chest that works as one 54-slot container', async () => {
  const { UP } = await import('../../src/eng/core/Direction.js');
  const e = makeEngine();
  const look = [0, -0.5, -1]; // looking north: chests face south
  e.placeItem(0, 0, 0, UP, 'chest', look);
  e.placeItem(1, 0, 0, UP, 'chest', look);
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:chest[facing=south,type=right,waterlogged=false]');
  assert.equal(e.getStateString(1, 1, 0), 'minecraft:chest[facing=south,type=left,waterlogged=false]');
  const view = e.getContainer(1, 1, 0);
  assert.equal(view.size, 54);
  assert.equal(view.title, 'Large Chest');
  // filling it from either half fills the whole thing: 27 stacks go in the first half, then the second
  assert.equal(e.addToContainer(0, 1, 0, { id: 'stone', count: 64 * 30 }), 0);
  assert.equal(e.getContainer(0, 1, 0).slots.filter(Boolean).length, 30);
  // a comparator reads the double chest (30 of 54 stacks)
  e.place(0, 1, 2, 'comparator[facing=north]');
  e.place(0, 1, 1, 'stone');
  e.ticks(4);
  assert.equal(get(e, 0, 1, 2, 'powered'), true);
  e.clearContainer(1, 1, 0);
  assert.equal(e.getContainer(0, 1, 0).slots.filter(Boolean).length, 0);
});

test('sneaking places a single chest next to another, which stays single', async () => {
  const { UP } = await import('../../src/eng/core/Direction.js');
  const e = makeEngine();
  const look = [0, -0.5, -1];
  e.placeItem(0, 0, 0, UP, 'chest', look);
  e.placeItem(1, 0, 0, UP, 'chest', look, null, { sneaking: true });
  assert.equal(get(e, 1, 1, 0, 'type'), 'single');
  assert.equal(e.getContainer(1, 1, 0).size, 27);
});
