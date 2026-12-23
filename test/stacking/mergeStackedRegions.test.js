import { test } from 'node:test';
import assert from 'node:assert/strict';
import { create3DBlocks, readPackedId } from '../../src/region.js';
import { Num, List, compound, region, file } from './fakeNbt.js';

const { mergeStackedRegions } = await import('../../src/mergeStackedRegions.js');
const { joinRegions } = await import('../../src/joinRegions.js');

// Every block of the file by world position.
function world(nbt) {
  const out = {};
  const regions = nbt.root.get('Regions');
  for (const name of regions.keys()) {
    const r = create3DBlocks(regions.get(name));
    let i = 0;
    for (let y = 0; y < r.height; y++) for (let z = 0; z < r.depth; z++) for (let x = 0; x < r.width; x++) {
      const block = r.palette[readPackedId(r.words, r.nbits, 2 ** r.nbits - 1, i++)].Name;
      if (block !== 'minecraft:air') out[r.localToWorld(x, y, z)] = block;
    }
  }
  return out;
}
const names = nbt => [...nbt.root.get('Regions').keys()];

const PALETTE = ['minecraft:air', 'a', 'b', 'c', 'd']; // 3 bits: ids cross word borders
const IDS = Array.from({ length: 3 * 4 * 5 }, (_, i) => (i * 7 + (i >> 2)) % 5);

for (const [axis, i] of [['x', 0], ['y', 1], ['z', 2]]) {
  for (const sign of [1, -1]) {
    test(`touching copies become one region along ${axis}, size sign ${sign}`, () => {
      const size = [3, 4, 5].map(s => s * sign);
      const stride = Math.abs(size[i]);
      const copy = k => {
        const pos = [10, 20, 30];
        pos[i] += k * stride;
        return region(pos, size, PALETTE, IDS);
      };
      const src = file({ s_2: copy(2), s: copy(0), other: region([0, 0, 0], [1, 1, 1], ['q'], [0]), s_1: copy(1) });
      const before = world(src);
      const out = mergeStackedRegions(src, [{ axis, stride, names: ['s', 's_1', 's_2'] }]);
      assert.deepEqual(names(out), ['s', 'other']);
      assert.deepEqual(world(out), before);
      assert.equal(out.root.get('Metadata').get('RegionCount').value, 2);
      assert.equal(names(src).length, 4);
      assert.deepEqual(world(src), before);
    });
  }
}

test('a gap is filled with air, unless another region is in it', () => {
  const step = x => region([x, 0, 0], [2, 1, 1], ['a', 'b'], [0, 1]);
  const group = [{ axis: 'x', stride: 3, names: ['s', 's_1'] }];
  const free = file({ s: step(0), s_1: step(3) });
  const out = mergeStackedRegions(free, group);
  assert.deepEqual(names(out), ['s']);
  assert.deepEqual(world(out), world(free));

  const taken = file({ s: step(0), s_1: step(3), cap: region([2, 0, 0], [1, 1, 1], ['c'], [0]) });
  assert.deepEqual(names(mergeStackedRegions(taken, group)), ['s', 's_1', 'cap']);
});

test('different or shifted steps stay separate; missing ones are skipped', () => {
  const src = file({
    s: region([0, 0, 0], [1, 1, 1], ['a'], [0]),
    t: region([1, 0, 0], [1, 1, 1], ['b'], [0]),
    u: region([1, 1, 0], [1, 1, 1], ['a'], [0]),
  });
  const out = mergeStackedRegions(src, [{ axis: 'x', stride: 1, names: ['s', 't', 'u', 'gone'] }]);
  assert.deepEqual(names(out), ['s', 't', 'u']);
});

test('tile entities, ticks and entities keep their world position', () => {
  for (const sign of [1, -1]) {
    const make = x => region([x, 0, 0], [4 * sign, 1, 1], ['a'], [0, 0, 0, 0], {
      TileEntities: new List([compound({ x: new Num(1), y: new Num(0), z: new Num(0) })]),
      PendingBlockTicks: new List([compound({ x: new Num(2), y: new Num(0), z: new Num(0) })]),
      Entities: new List([compound({ Pos: new List([0.5 * sign, 0, 0].map(v => new Num(v))), TileX: new Num(0), TileY: new Num(0), TileZ: new Num(0) })]),
    });
    const src = file({ s: make(10), s_1: make(14) });
    const r = mergeStackedRegions(src, [{ axis: 'x', stride: 4, names: ['s', 's_1'] }]).root.get('Regions').get('s');
    const min = create3DBlocks(r).origin[0], pos = r.get('Position').get('x').value;
    const first = sign > 0 ? 10 : 7; // min corner of the first copy
    assert.deepEqual(r.get('TileEntities').map(t => min + t.get('x').value), [first + 1, first + 5]);
    assert.deepEqual(r.get('PendingBlockTicks').map(t => min + t.get('x').value), [first + 2, first + 6]);
    assert.deepEqual(r.get('Entities').map(t => pos + t.get('Pos').get(0).value), [10 + 0.5 * sign, 14 + 0.5 * sign]);
    assert.deepEqual(r.get('Entities').map(t => pos + t.get('TileX').value), [10, 14]);
  }
});

test('different regions join over their whole box; later blocks win, air does not', () => {
  const te = (x, id) => new List([compound({ x: new Num(x), y: new Num(0), z: new Num(0), id: new Num(id) })]);
  const a = region([0, 0, 0], [3, 1, 1], ['minecraft:air', 'a', 'b'], [1, 2, 1], { TileEntities: te(2, 'under') });
  const b = region([3, 2, 1], [-3, -3, -2], ['c', 'minecraft:air', 'd', 'a', 'e'],
    Array.from({ length: 18 }, (_, i) => (i === 0 ? 1 : i === 1 ? 2 : i % 5)), { TileEntities: te(1, 'top') });
  const far = region([-4, 5, 6], [2, 1, 1], ['far'], [0, 0]);
  const src = file({ a, b, far });
  const out = joinRegions([a, b, far]);
  assert.deepEqual(world(file({ out })), world(src));
  assert.deepEqual(['x', 'y', 'z'].map(k => out.get('Position').get(k).value), [-4, 0, 0]);
  assert.deepEqual(['x', 'y', 'z'].map(k => out.get('Size').get(k).value), [8, 6, 7]);
  // b's block replaced the one under a's tile entity
  assert.deepEqual(out.get('TileEntities').map(t => t.get('id').value), ['top']);
  assert.throws(() => joinRegions([a, region([1e6, 1000, 0], [1, 1, 1], ['a'], [0])]), /too big/);
});
