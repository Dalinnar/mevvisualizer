// Litematic NBT import. The viewer hands the engine deepslate tags, where every
// tag (strings included) has getAsNumber(); these fakes mimic that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine } from './helpers.js';
import { nbtToPlain, loadRegionExtras } from '../../src/eng/io/litematic.js';

const base = { isString: () => false, isNumber: () => false, getAsString: () => '', getAsNumber: () => 0 };
const str = v => ({ ...base, isString: () => true, getAsString: () => v });
const num = v => ({ ...base, isNumber: () => true, getAsNumber: () => v, getAsString: () => String(v) });
const list = items => ({ ...base, getItems: () => items });
const compound = obj => {
  const m = new Map(Object.entries(obj));
  return { ...base, keys: () => m.keys(), get: k => m.get(k) };
};

test('deepslate string tags stay strings', () => {
  assert.deepEqual(nbtToPlain(compound({ id: str('minecraft:stone'), count: num(5) })), { id: 'minecraft:stone', count: 5 });
});

test('container items load from deepslate region tags', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'barrel[facing=up]');
  const region = compound({
    TileEntities: list([compound({
      id: str('minecraft:barrel'), x: num(0), y: num(1), z: num(0),
      Items: list([compound({ Slot: num(2), id: str('minecraft:redstone'), count: num(10) })]),
    })]),
  });
  loadRegionExtras(e, region, [0, 0, 0]);
  assert.deepEqual(e.getContainer(0, 1, 0).slots[2], { id: 'minecraft:redstone', count: 10, max: 64 });
});

test('loading creates every block entity, even without saved tile entity data', async () => {
  const { loadFromStructureBuilder } = await import('../../src/eng/io/litematic.js');
  const { BlockPos } = await import('../../src/eng/core/BlockPos.js');
  const e = makeEngine();
  const data = new Uint16Array(4096);
  data[(1 << 8) | (0 << 4) | 0] = 1; // (0, 1, 0)
  const builder = {
    palette: [null, { Name: 'minecraft:daylight_detector', Properties: { inverted: 'false', power: '0' } }],
    chunks: new Map([['0,0,0', { cx: 0, cy: 0, cz: 0, count: 1, data }]]),
  };
  loadFromStructureBuilder(e, builder);
  assert.ok(e.level.blockEntities.get(new BlockPos(0, 1, 0).key), 'daylight detector block entity');
  e.level.dayTime = 6000;
  e.ticks(20);
  assert.equal(e.registry.getValue(e.getState(0, 1, 0), 'power'), 15);
});

test('primed TNT saved in a schematic region is loaded with its fuse and motion', () => {
  const e = makeEngine();
  const region = { Entities: [{ id: 'minecraft:tnt', Pos: [1.5, 2, 0.5], Motion: [0, 0, 0], fuse: 30 }] };
  const r = loadRegionExtras(e, region, [10, 0, 0]);
  assert.equal(r.entities, 1);
  const [t] = [...e.level.entities.all()];
  assert.deepEqual([t.x, t.y, t.z, t.fuse], [11.5, 2, 0.5, 30]);
});

test('minecarts saved in a schematic load with their items', () => {
  const e = makeEngine();
  const region = { Entities: [{ id: 'minecraft:chest_minecart', Pos: [0.5, 1.0625, 0.5], Motion: [0.1, 0, 0], Items: [{ Slot: 3, id: 'minecraft:stone', count: 20 }] }] };
  e.place(0, 1, 0, 'rail');
  assert.equal(loadRegionExtras(e, region, [0, 0, 0]).entities, 1);
  assert.equal(e.getContainer(0, 1, 0).slots[3].count, 20);
});

test('entity positions are relative to the region Position, also with a negative size', () => {
  const e = makeEngine();
  // Litematica region: Position z=2, Size z=-3 -> minimum corner z=0; the cart's Pos z=-0.5 is from Position
  const region = { Size: { x: 1, y: 2, z: -3 }, Entities: [{ id: 'minecraft:minecart', Pos: [0.5, 1.0625, -0.5], Motion: [0, 0, 0] }] };
  loadRegionExtras(e, region, [0, 0, 0]); // origin = minimum corner (0, 0, 0)
  const [c] = [...e.level.entities.all()];
  assert.deepEqual([c.x, c.y, c.z], [0.5, 1.0625, 1.5]); // on the rail at z=1
});
