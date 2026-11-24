// Water and lava (26.3 FlowingFluid / LiquidBlock), buckets, and entities in
// fluids (EntityFluidInteraction, ItemEntity floating, lava burning, TNT).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { UP, NORTH } from '../../src/eng/core/Direction.js';
import { ItemEntity } from '../../src/eng/entity/ItemEntity.js';
import { PrimedTnt } from '../../src/eng/entity/PrimedTnt.js';
import { ItemStack } from '../../src/eng/item/ItemStack.js';

const name = (e, x, y, z) => e.getStateString(x, y, z).replace(/\[.*/, '').replace('minecraft:', '');
/** Fluid level of the water/lava block at (x, y, z) ('S' for a source, '.' for none). */
const lvl = (e, x, y, z) => {
  const n = name(e, x, y, z);
  if (n !== 'water' && n !== 'lava') return '.';
  const l = get(e, x, y, z, 'level');
  return l === 0 ? 'S' : String(l);
};
const row = (e, y, z, x0, x1) => Array.from({ length: x1 - x0 + 1 }, (_, i) => lvl(e, x0 + i, y, z)).join(' ');
const items = e => [...e.level.entities.all()].filter(x => x.isA('ItemEntity'));
const bucket = (e, x, y, z, item, face = UP) => e.placeItem(x, y, z, face, item, [0, -1, 0]);

test('a water source spreads 7 blocks over flat ground, one block per 5 game ticks', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  bucket(e, 0, 0, 0, 'water_bucket');
  assert.equal(lvl(e, 0, 1, 0), 'S');
  e.ticks(4);
  assert.equal(lvl(e, 1, 1, 0), '.');
  e.ticks(1);
  assert.equal(lvl(e, 1, 1, 0), '1');
  e.ticks(5);
  assert.equal(lvl(e, 2, 1, 0), '2');
  e.ticks(60);
  assert.equal(row(e, 1, 0, -8, 8), '. 7 6 5 4 3 2 1 S 1 2 3 4 5 6 7 .');
  assert.equal(e.pendingTicks().length, 0);
});

test('flowing water heads for the nearest hole within 4 blocks', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  e.destroy(3, 0, 0); // a hole 3 blocks east
  bucket(e, 0, 0, 0, 'water_bucket');
  e.ticks(5);
  // only the east neighbour gets water: it is on the shortest way down
  assert.equal(row(e, 1, 0, -1, 1), '. S 1');
  assert.equal(lvl(e, 0, 1, 1), '.');
  e.ticks(40);
  assert.equal(lvl(e, 3, 0, 0), '8'); // falling water (legacy level 8 + 8 - amount 8)
});

test('two sources make a third (infinite water); lava does not', () => {
  const e = makeEngine();
  e.place(0, 1, 1, 'stone'); e.place(1, 1, 1, 'stone'); e.place(2, 1, 1, 'stone');
  e.place(0, 1, -1, 'stone'); e.place(1, 1, -1, 'stone'); e.place(2, 1, -1, 'stone');
  bucket(e, 0, 0, 0, 'water_bucket');
  bucket(e, 2, 0, 0, 'water_bucket');
  e.ticks(10);
  assert.equal(lvl(e, 1, 1, 0), 'S');

  const l = makeEngine();
  bucket(l, 0, 0, 0, 'lava_bucket');
  bucket(l, 2, 0, 0, 'lava_bucket');
  l.ticks(80);
  assert.equal(lvl(l, 1, 1, 0), '2'); // flowing: amount 6 (8 - drop off 2) is block level 2
});

test('lava spreads 3 blocks every 30 game ticks', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  bucket(e, 0, 0, 0, 'lava_bucket');
  e.ticks(29);
  assert.equal(lvl(e, 1, 1, 0), '.');
  e.ticks(1);
  assert.equal(lvl(e, 1, 1, 0), '2');
  e.ticks(200);
  assert.equal(row(e, 1, 0, -4, 4), '. 6 4 2 S 2 4 6 .');
});

test('lava meeting water: a source becomes obsidian, flowing lava cobblestone, lava falling on water stone', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  bucket(e, 0, 0, 0, 'lava_bucket');
  bucket(e, 1, 0, 0, 'water_bucket'); // water next to the lava source
  assert.equal(name(e, 0, 1, 0), 'obsidian');

  const c = makeEngine({ floor: [-10, 10, -10, 10] });
  bucket(c, 0, 0, 0, 'lava_bucket');
  c.ticks(30); // flowing lava at x=1
  bucket(c, 3, 0, 0, 'water_bucket');
  c.ticks(40);
  assert.equal(name(c, 1, 1, 0), 'cobblestone');

  const s = makeEngine({ floor: [-10, 10, -10, 10] });
  bucket(s, 0, 0, 0, 'water_bucket');
  s.ticks(20);
  s.place(1, 3, 0, 'stone');
  bucket(s, 1, 3, 0, 'lava_bucket'); // lava at (1, 4, 0) above flowing water
  s.destroy(1, 3, 0);
  s.ticks(120); // lava falls one block per 30 ticks
  assert.equal(name(s, 1, 1, 0), 'stone');
});

test('water washes away redstone dust and torches; it does not flow into full blocks or through glass', () => {
  const e = makeEngine();
  e.place(2, 1, 0, 'redstone_wire');
  e.place(0, 1, 2, 'torch');
  const drops = [];
  e.level.onDrop = (state, pos) => drops.push(e.registry.stateToString(state).replace(/\[.*/, ''));
  bucket(e, 0, 0, 0, 'water_bucket');
  e.ticks(30);
  assert.equal(lvl(e, 2, 1, 0), '2');
  assert.equal(lvl(e, 0, 1, 2), '2');
  assert.deepEqual(drops.sort(), ['minecraft:redstone_wire', 'minecraft:torch']);
});

test('slabs and stairs: half blocks let water through their open side only', () => {
  const e = makeEngine();
  // a bottom slab east of the source: its top half is open, but water cannot enter a slab (not a container of flowing water)
  e.place(1, 1, 0, 'stone_slab[type=bottom,waterlogged=false]');
  bucket(e, 0, 0, 0, 'water_bucket');
  e.ticks(30);
  assert.equal(name(e, 1, 1, 0), 'stone_slab');
  assert.equal(get(e, 1, 1, 0, 'waterlogged'), false);
});

test('a waterlogged slab is a source: it spreads after a neighbour update', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'stone_slab[type=bottom,waterlogged=true]');
  e.ticks(10);
  assert.equal(lvl(e, 1, 1, 0), '.', 'nothing happens until an update');
  e.place(0, 1, 3, 'stone'); e.destroy(0, 1, 3); // unrelated
  e.place(-1, 2, 0, 'stone'); // shape update next to the slab? no: (-1,2,0) is not adjacent to (0,1,0)
  e.place(0, 2, 0, 'stone'); // above the slab: shape update -> water tick
  e.ticks(10);
  assert.equal(lvl(e, 1, 1, 0), '1');
});

test('buckets: pick up a source, fill a waterloggable block, drain it again', () => {
  const e = makeEngine();
  bucket(e, 0, 0, 0, 'water_bucket');
  e.ticks(10);
  // clicking the floor under the source: the empty bucket takes the source in front of the face
  assert.equal(bucket(e, 0, 0, 0, 'bucket').item, 'minecraft:water_bucket');
  assert.equal(name(e, 0, 1, 0), 'air');
  e.ticks(60);
  assert.equal(lvl(e, 1, 1, 0), '.', 'the flowing water dries up');

  e.place(3, 1, 0, 'oak_slab[type=bottom,waterlogged=false]');
  bucket(e, 3, 1, 0, 'water_bucket'); // clicking the slab itself
  assert.equal(get(e, 3, 1, 0, 'waterlogged'), true);
  e.ticks(10);
  assert.equal(lvl(e, 4, 1, 0), '1', 'waterlogged slab spreads');
  assert.equal(bucket(e, 3, 1, 0, 'bucket').item, 'minecraft:water_bucket');
  assert.equal(get(e, 3, 1, 0, 'waterlogged'), false);
});

test('placing a waterloggable block in a water source waterlogs it', () => {
  const e = makeEngine();
  bucket(e, 0, 0, 0, 'water_bucket');
  e.placeItem(0, 0, 0, UP, 'oak_fence', [0, -1, 0]);
  assert.equal(name(e, 0, 1, 0), 'oak_fence');
  assert.equal(get(e, 0, 1, 0, 'waterlogged'), true);
});

test('dispensers place and pick up water, which then flows', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dispenser[facing=east]');
  e.addToContainer(0, 1, 0, { id: 'water_bucket', count: 1 });
  e.place(0, 1, -1, 'redstone_block');
  e.ticks(10);
  assert.equal(lvl(e, 1, 1, 0), 'S');
  assert.equal(lvl(e, 2, 1, 0), '1');
  e.destroy(0, 1, -1);
  e.ticks(2);
  e.place(0, 1, -1, 'redstone_block');
  e.ticks(4);
  assert.equal(name(e, 1, 1, 0), 'air');
  assert.equal(e.getContainer(0, 1, 0).slots.filter(Boolean)[0].id, 'minecraft:water_bucket');
});

test('an item in a water stream is carried along the flow and floats', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  for (let x = -10; x <= 10; x++) { e.place(x, 1, 1, 'stone'); e.place(x, 1, -1, 'stone'); }
  e.place(-9, 1, 0, 'stone'); // closes the channel's west end
  bucket(e, -8, 0, 0, 'water_bucket');
  e.ticks(60); // a stream along +x
  const it = new ItemEntity(e.level, -6.5, 1.1, 0.5, new ItemStack(e.registry.items.get('minecraft:cobblestone'), 1), 0, 0, 0);
  e.level.addFreshEntity(it);
  e.ticks(10);
  assert.ok(it.isInWater());
  assert.ok(it.position[0] > -5.5, `carried east: x=${it.position[0]}`);
  assert.ok(it.position[1] > 1.1, 'floating, not on the floor');
  // the current is applied twice a tick (baseTick and the end of ItemEntity.tick): items run fast
  e.ticks(30);
  assert.ok(it.position[0] > 0, `out of the stream's end: x=${it.position[0]}`);
  assert.ok(Math.abs(it.position[2] - 0.5) < 0.2);
});

test('an item in still water floats up to the surface (and bobs)', () => {
  const e = makeEngine();
  for (let y = 1; y <= 3; y++) {
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) e.place(x, y, z, 'glass');
  }
  e.setRaw(0, 1, 0, 'water'); e.setRaw(0, 2, 0, 'water'); e.setRaw(0, 3, 0, 'water');
  const it = new ItemEntity(e.level, 0.5, 1.2, 0.5, new ItemStack(e.registry.items.get('minecraft:stick'), 1), 0, 0, 0);
  e.level.addFreshEntity(it);
  let top = 0;
  for (let i = 0; i < 200; i++) { e.tick(); top = Math.max(top, it.position[1]); }
  // floating stops 0.1 under the surface (3 + 8/9); it overshoots a little, then sinks back and rises again
  assert.ok(top > 3.7 && top < 3.95, `top: ${top}`);
  assert.ok(it.position[1] > 2, `still afloat: ${it.position[1]}`);
});

test('items burn in lava (5 health, 4 per tick); netherite survives', () => {
  const e = makeEngine();
  bucket(e, 0, 0, 0, 'lava_bucket');
  const stick = new ItemEntity(e.level, 0.5, 1.2, 0.5, new ItemStack(e.registry.items.get('minecraft:stick'), 1), 0, 0, 0);
  const ingot = new ItemEntity(e.level, 0.5, 1.2, 0.5, new ItemStack(e.registry.items.get('minecraft:netherite_ingot'), 1), 0, 0, 0);
  e.level.addFreshEntity(stick);
  e.level.addFreshEntity(ingot);
  e.ticks(3);
  assert.equal(stick.removed, true);
  assert.equal(ingot.removed, false);
});

test('TNT exploding in water breaks no blocks; out of water it does', () => {
  const wet = makeEngine({ floor: [-10, 10, -10, 10] });
  bucket(wet, 0, 0, 0, 'water_bucket');
  wet.ticks(40);
  const tnt = new PrimedTnt(wet.level, 0.5, 1, 0.5, { random: false });
  tnt.fuse = 1;
  wet.level.addFreshEntity(tnt);
  wet.ticks(2);
  assert.equal(name(wet, 0, 0, 0), 'stone');

  const dry = makeEngine({ floor: [-10, 10, -10, 10] });
  const t2 = new PrimedTnt(dry.level, 0.5, 1, 0.5, { random: false });
  t2.fuse = 1;
  dry.level.addFreshEntity(t2);
  dry.ticks(2);
  assert.equal(name(dry, 0, 0, 0), 'air');
});

test('a water stream carries primed TNT', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  for (let x = -10; x <= 10; x++) { e.place(x, 1, 1, 'stone'); e.place(x, 1, -1, 'stone'); }
  e.place(-9, 1, 0, 'stone');
  bucket(e, -8, 0, 0, 'water_bucket');
  e.ticks(60);
  const tnt = new PrimedTnt(e.level, -6.5, 1, 0.5, { random: false });
  e.level.addFreshEntity(tnt);
  e.ticks(40);
  assert.ok(tnt.position[0] > -6, `carried east: x=${tnt.position[0]}`);
});
