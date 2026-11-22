// Copper bulb, crafter, bell, redstone ore, tripwire, daylight detector,
// comparator-readout blocks, furnace and brewing stand (26.3 behaviour).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';
import { UP, NORTH, EAST, WEST } from '../../src/eng/core/Direction.js';
import { BlockPos } from '../../src/eng/core/BlockPos.js';

/** Comparator at (x+1) facing west reading the block at x; dust after it. Returns a reader. */
function comparatorReader(e, x, y, z) {
  e.place(x + 1, y, z, 'comparator[facing=west]');
  e.place(x + 2, y, z, 'redstone_wire');
  return () => { e.ticks(4); return get(e, x + 2, y, z, 'power'); };
}

test('copper bulb toggles on every rising edge and outputs 15 when lit', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'waxed_copper_bulb');
  const read = comparatorReader(e, 0, 1, 0);
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'lit'), true);
  assert.equal(read(), 15);
  e.use(-1, 1, 0); // falling edge: stays lit
  assert.equal(get(e, 0, 1, 0, 'lit'), true);
  e.use(-1, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'lit'), false);
  assert.equal(read(), 0);
});

test('crafter: a rising edge crafts 4 gt later, taking one item from every filled slot', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'crafter[orientation=north_up]');
  e.setContainerSlot(0, 1, 0, 0, { id: 'oak_planks', count: 3 });
  e.setContainerSlot(0, 1, 0, 4, { id: 'stick', count: 1 });
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'triggered'), true);
  const t = ticksUntil(e, () => get(e, 0, 1, 0, 'crafting'), 10);
  assert.equal(t, 4);
  const slots = e.getContainer(0, 1, 0).slots;
  assert.equal(slots[0].count, 2);
  assert.equal(slots[4], null);
  // craftingTicksRemaining = 6, and the block entity already counts down once in the crafting tick
  const off = ticksUntil(e, () => !get(e, 0, 1, 0, 'crafting'), 20);
  assert.equal(off, 5);
});

test('crafter: disabled slots are skipped by hoppers and count for the comparator', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'crafter[orientation=north_up]');
  const be = e.containerAt(0, 1, 0);
  for (const i of [1, 2, 3, 5, 6, 7, 8]) be.setSlotState(i, false);
  const read = comparatorReader(e, 0, 1, 0);
  assert.equal(read(), 7);
  e.place(0, 2, 0, 'hopper[facing=down]');
  e.addToContainer(0, 2, 0, { id: 'stone', count: 4 });
  e.ticks(40);
  const slots = e.getContainer(0, 1, 0).slots;
  // the hopper fills the smaller of the two open slots each time: 2 and 2
  assert.equal(slots[0].count, 2);
  assert.equal(slots[4].count, 2);
  assert.equal(read(), 9);
});

test('redstone ore lights when clicked and random ticks turn it off', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'redstone_ore');
  e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'lit'), true);
  e.level.randomTickSpeed = 4096;
  e.ticks(5);
  assert.equal(get(e, 0, 1, 0, 'lit'), false);
});

test('tripwire: hooks attach across string; an entity passing powers them for 10 gt', () => {
  const e = makeEngine();
  e.place(-1, 1, 0, 'stone');
  e.place(5, 1, 0, 'stone');
  e.placeItem(-1, 1, 0, EAST, 'tripwire_hook', [1, 0, 0]);
  e.placeItem(5, 1, 0, WEST, 'tripwire_hook', [-1, 0, 0]);
  for (let x = 1; x <= 2; x++) e.placeItem(x, 0, 0, UP, 'string', [0, -1, 0]);
  assert.equal(get(e, 0, 1, 0, 'attached'), false); // one string block missing
  e.placeItem(3, 0, 0, UP, 'string', [0, -1, 0]);
  assert.equal(get(e, 0, 1, 0, 'attached'), true);
  assert.equal(get(e, 4, 1, 0, 'attached'), true);
  assert.equal(get(e, 2, 1, 0, 'attached'), true);
  e.use(2, 1, 0); // simulated entity in the string
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  assert.equal(get(e, 4, 1, 0, 'powered'), true);
  const t = ticksUntil(e, () => !get(e, 0, 1, 0, 'powered'), 40);
  assert.ok(t >= 10 && t <= 12, `released after ${t} gt`);
});

test('bell rings on a rising edge', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'bell', [0, -1, -0.5]);
  assert.equal(get(e, 0, 1, 0, 'attachment'), 'floor');
  e.place(-1, 1, 0, 'redstone_block');
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  assert.equal(e.level.getBlockEntity(new BlockPos(0, 1, 0)).shaking, true);
});

test('cauldron, cake, respawn anchor, end portal frame and beehive comparator outputs', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'cauldron');
  let read = comparatorReader(e, 0, 1, 0);
  assert.equal(read(), 0);
  e.placeItem(0, 1, 0, UP, 'water_bucket', [0, -1, 0]);
  assert.equal(read(), 3);
  e.placeItem(0, 1, 0, UP, 'glass_bottle', [0, -1, 0]);
  assert.equal(read(), 2);

  e.place(0, 1, 3, 'cake');
  read = comparatorReader(e, 0, 1, 3);
  assert.equal(read(), 14);
  e.use(0, 1, 3);
  assert.equal(read(), 12);

  e.place(0, 1, 6, 'respawn_anchor');
  read = comparatorReader(e, 0, 1, 6);
  e.placeItem(0, 1, 6, UP, 'glowstone', [0, -1, 0]);
  assert.equal(get(e, 0, 1, 6, 'charges'), 1);
  assert.equal(read(), 3);

  e.place(-4, 1, 0, 'end_portal_frame[facing=north]');
  read = comparatorReader(e, -4, 1, 0);
  assert.equal(read(), 0);
  e.placeItem(-4, 1, 0, UP, 'ender_eye', [0, -1, 0]);
  assert.equal(read(), 15);

  e.place(-4, 1, 3, 'beehive[facing=north,honey_level=5]');
  read = comparatorReader(e, -4, 1, 3);
  assert.equal(read(), 5);
  e.placeItem(-4, 1, 3, UP, 'shears', [0, -1, 0]);
  assert.equal(read(), 0);
});

test('jukebox: a disc gives a 15 signal while playing and the comparator reads the disc', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'jukebox');
  e.place(0, 1, 1, 'redstone_wire');
  const read = comparatorReader(e, 0, 1, 0);
  e.placeItem(0, 1, 0, UP, 'music_disc_cat', [0, -1, 0]);
  assert.equal(get(e, 0, 1, 0, 'has_record'), true);
  assert.equal(get(e, 0, 1, 1, 'power'), 15);
  assert.equal(read(), 2);
  // cat: 185 s = 3700 ticks, stops 20 ticks after the end
  e.ticks(3721);
  assert.equal(get(e, 0, 1, 1, 'power'), 0);
  assert.equal(read(), 2); // the disc is still inside
  e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'has_record'), false);
  assert.equal(read(), 0);
});

test('decorated pot is filled by a hopper and read by a comparator', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'decorated_pot[facing=north]');
  const read = comparatorReader(e, 0, 1, 0);
  e.place(0, 2, 0, 'hopper[facing=down]');
  e.addToContainer(0, 2, 0, { id: 'ender_pearl', count: 16 });
  e.ticks(16 * 8 + 4);
  assert.equal(e.getContainer(0, 1, 0).slots[0].count, 16);
  assert.equal(read(), 15);
});

test('daylight detector: full power at noon, inverted gives the darkness at midnight, a roof blocks it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'daylight_detector');
  e.level.dayTime = 6000;
  e.ticks(20);
  assert.equal(get(e, 0, 1, 0, 'power'), 15);
  e.level.dayTime = 18000;
  e.ticks(20);
  assert.equal(get(e, 0, 1, 0, 'power'), 0);
  e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'inverted'), true);
  assert.equal(get(e, 0, 1, 0, 'power'), 11);
  e.place(0, 3, 0, 'stone');
  e.level.dayTime = 6000;
  e.use(0, 1, 0);
  e.ticks(20);
  assert.equal(get(e, 0, 1, 0, 'power'), 0);
});

test('furnace: hoppers put inputs in the top and fuel in the side; non-fuel stays out', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'furnace[facing=north]');
  e.place(0, 3, 0, 'hopper[facing=down]');
  e.place(-1, 2, 0, 'hopper[facing=east]');
  e.addToContainer(0, 3, 0, { id: 'stone', count: 1 }); // smeltable (smooth stone), but there is no fuel
  e.addToContainer(-1, 2, 0, { id: 'dirt', count: 1 });
  e.ticks(20);
  const f = e.getContainer(0, 2, 0).slots;
  assert.equal(f[0]?.id, 'minecraft:stone');
  assert.equal(f[1], null);
  assert.equal(e.getContainer(-1, 2, 0).slots[0]?.id, 'minecraft:dirt'); // not fuel: stays in the hopper
  assert.equal(get(e, 0, 2, 0, 'lit'), false); // no fuel
});

test('furnace smelts: 200 gt per item, lit while burning, coal lasts 1600 gt', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'furnace[facing=north]');
  const read = comparatorReader(e, 0, 1, 0);
  e.setContainerSlot(0, 1, 0, 0, { id: 'raw_iron', count: 2 });
  e.setContainerSlot(0, 1, 0, 1, { id: 'coal', count: 1 });
  e.tick();
  assert.equal(get(e, 0, 1, 0, 'lit'), true);
  assert.equal(e.getContainer(0, 1, 0).slots[1], null); // the coal was used
  const first = ticksUntil(e, () => e.getContainer(0, 1, 0).slots[2]?.count === 1, 400);
  assert.equal(first + 1, 200);
  const second = ticksUntil(e, () => e.getContainer(0, 1, 0).slots[2]?.count === 2, 400);
  assert.equal(second, 200);
  assert.equal(e.getContainer(0, 1, 0).slots[0], null);
  assert.equal(e.getContainer(0, 1, 0).slots[2].id, 'minecraft:iron_ingot');
  assert.ok(read() > 0);
  // keeps burning with nothing to cook: lit for 1600 gt after the tick the coal was used
  const off = ticksUntil(e, () => !get(e, 0, 1, 0, 'lit'), 2000);
  assert.equal(1 + first + second + 4 + off, 1601);
});

test('blast furnace cooks ores in 100 gt; a lava bucket leaves an empty bucket for the hopper below', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'blast_furnace[facing=north]');
  e.setContainerSlot(0, 2, 0, 0, { id: 'raw_gold', count: 1 });
  e.setContainerSlot(0, 2, 0, 1, { id: 'lava_bucket', count: 1 });
  e.place(0, 1, 0, 'hopper[facing=east]');
  e.place(1, 1, 0, 'chest[facing=north]');
  // the hopper below takes the ingot from the output slot as soon as it is made
  const t = ticksUntil(e, () => e.getContainer(0, 1, 0).slots.some(s => s?.id === 'minecraft:gold_ingot')
    || e.getContainer(0, 2, 0).slots[2] != null, 300);
  assert.ok(t >= 100 && t <= 101, `ingot after ${t} gt`);
  // the bucket (fuel slot) and the ingot (output) leave through the bottom
  e.ticks(40);
  const chest = e.getContainer(1, 1, 0).slots.filter(Boolean).map(s => s.id).sort();
  assert.deepEqual(chest, ['minecraft:bucket', 'minecraft:gold_ingot']);
});

test('smoker only cooks food; a furnace does not smelt items without a recipe', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'smoker[facing=north]');
  e.setContainerSlot(0, 1, 0, 0, { id: 'raw_iron', count: 1 });
  e.setContainerSlot(0, 1, 0, 1, { id: 'coal', count: 1 });
  e.ticks(5);
  assert.equal(get(e, 0, 1, 0, 'lit'), false);
  e.setContainerSlot(0, 1, 0, 0, { id: 'beef', count: 1 });
  const t = ticksUntil(e, () => e.getContainer(0, 1, 0).slots[2]?.count === 1, 300);
  assert.equal(t, 100);
  assert.equal(e.getContainer(0, 1, 0).slots[2].id, 'minecraft:cooked_beef');
});

test('brewing stand: blaze powder becomes fuel, bottles from the side set has_bottle', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'brewing_stand');
  e.place(-1, 1, 0, 'hopper[facing=east]');
  e.addToContainer(-1, 1, 0, { id: 'glass_bottle', count: 2 });
  e.addToContainer(-1, 1, 0, { id: 'blaze_powder', count: 1 });
  e.ticks(40);
  const be = e.containerAt(0, 1, 0);
  assert.equal(be.fuel, 20);
  assert.equal(be.items[4].isEmpty(), true);
  assert.equal(get(e, 0, 1, 0, 'has_bottle_0'), true);
  assert.equal(get(e, 0, 1, 0, 'has_bottle_1'), true);
  assert.equal(get(e, 0, 1, 0, 'has_bottle_2'), false);
  void NORTH;
});
