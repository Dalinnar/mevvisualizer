// Dispenser behaviours (26.3): flint and steel, buckets, shulker boxes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { BlockPos } from '../../src/eng/core/BlockPos.js';
import { ItemStack } from '../../src/eng/item/ItemStack.js';
import { UP } from '../../src/eng/core/Direction.js';

const items = e => [...e.level.entities.all()].filter(x => x.isA('ItemEntity'));
const name = (e, x, y, z) => e.getStateString(x, y, z).replace(/\[.*/, '');
const slots = (e, x, y, z) => e.getContainer(x, y, z).slots.filter(Boolean);
const be = (e, x, y, z) => e.level.getBlockEntity(new BlockPos(x, y, z));

/** A dispenser at (0, 1, 0) facing east (front: (1, 1, 0)), fired by a 1-tick redstone block pulse. */
function dispenser(e, facing = 'east') {
  e.place(0, 1, 0, `dispenser[facing=${facing}]`);
}
function fire(e) {
  e.place(0, 1, -1, 'redstone_block');
  e.ticks(5);
  e.destroy(0, 1, -1);
  e.ticks(1);
}

test('flint and steel primes TNT in front and uses one durability', () => {
  const e = makeEngine();
  dispenser(e);
  e.addToContainer(0, 1, 0, { id: 'flint_and_steel', count: 1 });
  e.place(1, 1, 0, 'tnt');
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:air');
  assert.equal([...e.level.entities.all()].filter(x => x.isA('PrimedTnt')).length, 1);
  assert.equal(be(e, 0, 1, 0).getItem(0).getDamageValue(), 1);
});

test('flint and steel lights an unlit campfire, candle and candle cake', () => {
  for (const [block, lit] of [['campfire[lit=false]', 'campfire'], ['candle[lit=false]', 'candle'], ['candle_cake[lit=false]', 'candle_cake']]) {
    const e = makeEngine();
    dispenser(e);
    e.addToContainer(0, 1, 0, { id: 'flint_and_steel', count: 1 });
    e.place(1, 1, 0, block);
    fire(e);
    assert.equal(get(e, 1, 1, 0, 'lit'), true, lit);
  }
});

test('flint and steel facing air places nothing (fire is not simulated) but still wears down, and breaks at 64 uses', () => {
  const e = makeEngine();
  dispenser(e);
  e.addToContainer(0, 1, 0, { id: 'flint_and_steel', count: 1 });
  be(e, 0, 1, 0).getItem(0).setDamageValue(63);
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:air');
  assert.equal(items(e).length, 0);
  assert.ok(be(e, 0, 1, 0).getItem(0).isEmpty()); // broken
});

test('a water bucket places a water source and keeps the empty bucket; the bucket takes it back', () => {
  const e = makeEngine();
  dispenser(e);
  e.addToContainer(0, 1, 0, { id: 'water_bucket', count: 1 });
  fire(e);
  assert.equal(e.getStateString(1, 1, 0), 'minecraft:water[level=0]');
  assert.deepEqual(slots(e, 0, 1, 0).map(s => s.id), ['minecraft:bucket']);
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:air');
  assert.deepEqual(slots(e, 0, 1, 0).map(s => s.id), ['minecraft:water_bucket']);
});

test('lava buckets work the same way', () => {
  const e = makeEngine();
  dispenser(e);
  e.addToContainer(0, 1, 0, { id: 'lava_bucket', count: 1 });
  fire(e);
  assert.equal(e.getStateString(1, 1, 0), 'minecraft:lava[level=0]');
  fire(e);
  assert.deepEqual(slots(e, 0, 1, 0).map(s => s.id), ['minecraft:lava_bucket']);
});

test('water waterlogs a slab in front, and an empty bucket drains it', () => {
  const e = makeEngine();
  dispenser(e);
  e.place(1, 1, 0, 'oak_slab[type=bottom,waterlogged=false]');
  e.addToContainer(0, 1, 0, { id: 'water_bucket', count: 1 });
  fire(e);
  assert.equal(get(e, 1, 1, 0, 'waterlogged'), true);
  fire(e);
  assert.equal(get(e, 1, 1, 0, 'waterlogged'), false);
  assert.deepEqual(slots(e, 0, 1, 0).map(s => s.id), ['minecraft:water_bucket']);
});

test('water breaks a non-solid block in front (a torch) and takes its place', () => {
  const e = makeEngine();
  dispenser(e);
  e.place(1, 1, 0, 'torch');
  e.addToContainer(0, 1, 0, { id: 'water_bucket', count: 1 });
  fire(e);
  assert.equal(e.getStateString(1, 1, 0), 'minecraft:water[level=0]');
});

test('a filled bucket facing a solid block is shot out as an item instead', () => {
  const e = makeEngine();
  dispenser(e);
  e.place(1, 1, 0, 'stone');
  e.addToContainer(0, 1, 0, { id: 'water_bucket', count: 1 });
  fire(e);
  assert.equal(items(e).length, 1);
  assert.equal(items(e)[0].getItem().item.name, 'minecraft:water_bucket');
});

test('an empty bucket with nothing to pick up is shot out', () => {
  const e = makeEngine();
  dispenser(e);
  e.addToContainer(0, 1, 0, { id: 'bucket', count: 1 });
  fire(e);
  assert.equal(items(e)[0].getItem().item.name, 'minecraft:bucket');
});

test('from a stack of empty buckets the filled one goes into a free slot', () => {
  const e = makeEngine();
  dispenser(e);
  e.setRaw(1, 1, 0, 'water[level=0]');
  e.addToContainer(0, 1, 0, { id: 'bucket', count: 16 });
  fire(e);
  const s = slots(e, 0, 1, 0);
  assert.deepEqual(s.map(x => `${x.count} ${x.id}`).sort(), ['1 minecraft:water_bucket', '15 minecraft:bucket']);
});

test('powder snow: the bucket places it into air and picks it back up', () => {
  const e = makeEngine();
  dispenser(e);
  e.addToContainer(0, 1, 0, { id: 'powder_snow_bucket', count: 1 });
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:powder_snow');
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:air');
  assert.deepEqual(slots(e, 0, 1, 0).map(s => s.id), ['minecraft:powder_snow_bucket']);
});

test('a shulker box is placed in front with its contents, facing up when something is under it', () => {
  const e = makeEngine();
  dispenser(e);
  const box = new ItemStack(e.registry.items.get('minecraft:red_shulker_box'), 1, {
    'minecraft:container': [{ slot: 0, item: { id: 'minecraft:diamond', count: 5 } }],
  });
  be(e, 0, 1, 0).setItem(0, box);
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:red_shulker_box');
  assert.equal(get(e, 1, 1, 0, 'facing').name, 'up'); // the floor is under it
  assert.deepEqual(slots(e, 1, 1, 0).map(s => `${s.count} ${s.id}`), ['5 minecraft:diamond']);
  assert.equal(slots(e, 0, 1, 0).length, 0);
});

test('a shulker box over air faces away from the dispenser; into a solid block it fails and stays', () => {
  const e = makeEngine();
  e.place(0, 3, 0, 'dispenser[facing=east]');
  e.addToContainer(0, 3, 0, { id: 'shulker_box', count: 2 });
  e.place(0, 3, -1, 'redstone_block'); e.ticks(5); e.destroy(0, 3, -1); e.ticks(1);
  assert.equal(get(e, 1, 3, 0, 'facing').name, 'east');
  dispenser(e);
  e.place(1, 1, 0, 'stone');
  e.addToContainer(0, 1, 0, { id: 'shulker_box', count: 1 });
  fire(e);
  assert.equal(name(e, 1, 1, 0), 'minecraft:stone');
  assert.equal(items(e).length, 0);
  assert.equal(slots(e, 0, 1, 0)[0].count, 1);
});

test('breaking a shulker box with items hands it over as an item with its contents; placing it brings them back', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'blue_shulker_box');
  e.addToContainer(0, 1, 0, { id: 'diamond', count: 7 });
  let got = null;
  e.destroy(0, 1, 0, s => { got = s; return 0; });
  assert.equal(name(e, 0, 1, 0), 'minecraft:air');
  assert.equal(items(e).length, 0); // nothing spilled
  assert.equal(got.id, 'minecraft:blue_shulker_box');
  assert.deepEqual(got.components['minecraft:container'], [{ slot: 0, item: { id: 'minecraft:diamond', count: 7 } }]);
  e.placeItem(3, 0, 0, UP, got.id, [0, -1, 0], null, { components: got.components });
  assert.deepEqual(slots(e, 3, 1, 0).map(s => `${s.count} ${s.id}`), ['7 minecraft:diamond']);
});

test('an empty shulker box is just broken; a full inventory drops the box as an item', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'shulker_box');
  let called = false;
  e.destroy(0, 1, 0, () => { called = true; return 0; });
  assert.equal(called, false);
  e.place(1, 1, 0, 'shulker_box');
  e.addToContainer(1, 1, 0, { id: 'stone', count: 1 });
  e.destroy(1, 1, 0, s => s.count); // nothing fits
  assert.equal(items(e).length, 1);
  assert.equal(items(e)[0].getItem().item.name, 'minecraft:shulker_box');
});
