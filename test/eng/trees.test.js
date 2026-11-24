// Saplings and bone meal (26.3 TreeGrower / TreeFeature / trunk and foliage
// placers). Default rules ('max'): one bone meal grows the tallest tree the
// trunk placer allows; 'vanilla' keeps the 45% roll, the two stages and the
// random height.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { UP } from '../../src/eng/core/Direction.js';
import { BlockPos } from '../../src/eng/core/BlockPos.js';
import { DIRECTIONS } from '../../src/eng/core/Direction.js';

const R = 16;
const name = (e, x, y, z) => e.getStateString(x, y, z).replace(/\[.*/, '').replace('minecraft:', '');

/** Engine with a ground layer at y=1 (grass, or `ground`) over a stone floor, seeded random. */
function world({ ground = 'grass_block', seed = 1, mode } = {}) {
  const e = makeEngine({ floor: [-R, R, -R, R] });
  for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) e.setRaw(x, 1, z, ground);
  e.level.random.setSeed(BigInt(seed));
  e.level.randomTickSpeed = 0;
  if (mode) e.level.treeGrowth = mode;
  return e;
}

const boneMeal = (e, x, y, z) => e.placeItem(x, y, z, UP, 'bone_meal', [0, -1, 0]);

/** Every block of the area above the ground: { counts, logs: [{x,y,z}] }. */
function scan(e, y0 = 2, y1 = 60) {
  const counts = {}, logs = [];
  for (let x = -R; x <= R; x++) for (let y = y0; y <= y1; y++) for (let z = -R; z <= R; z++) {
    const n = name(e, x, y, z);
    if (n === 'air') continue;
    counts[n] = (counts[n] ?? 0) + 1;
    if (n.endsWith('_log')) logs.push({ x, y, z });
  }
  return { counts, logs };
}

/** Number of logs in the straight column above (x, 2, z). */
function column(e, x, z) {
  let n = 0;
  while (name(e, x, 2 + n, z).endsWith('_log')) n++;
  return n;
}

test('each 1x1 sapling grows its tallest tree with one bone meal', () => {
  // the straight trunk is base + randA + randB of its trunk placer
  const cases = [
    ['oak_sapling', 'oak_log', 6, 1],       // StraightTrunkPlacer(4, 2, 0); seed 1 picks the normal oak (9 in 10)
    ['birch_sapling', 'birch_log', 7, 1],   // (5, 2, 0)
    ['spruce_sapling', 'spruce_log', 8, 1], // (5, 2, 1)
    ['jungle_sapling', 'jungle_log', 12, 1], // (4, 8, 0)
    ['cherry_sapling', 'cherry_log', 8, 1], // CherryTrunkPlacer(7, 1, 0), 3 branches with seed 1
    ['poplar_sapling', 'poplar_log', 11, 1], // PoplarTrunkPlacer(7, 4, 0)
  ];
  for (const [sapling, log, height, seed] of cases) {
    const e = world({ seed });
    e.place(0, 2, 0, sapling);
    assert.deepEqual(boneMeal(e, 0, 2, 0), { x: 0, y: 2, z: 0, used: true }, sapling);
    assert.equal(name(e, 0, 2, 0), log, sapling);
    assert.equal(column(e, 0, 0), height, sapling);
    assert.equal(name(e, 0, 1, 0), 'dirt', `${sapling}: the grass under the trunk becomes dirt`);
    assert.equal(name(e, 0, 2 + height, 0).endsWith('leaves') || name(e, 0, 2 + height, 0) === 'air', true);
  }
});

test('acacia leans: 9 logs from the sapling up to y+8, the top displaced sideways', () => {
  const e = world();
  e.place(0, 2, 0, 'acacia_sapling');
  boneMeal(e, 0, 2, 0);
  const { logs } = scan(e);
  const trunkTop = Math.max(...logs.map(p => p.y));
  assert.equal(trunkTop - 2 + 1, 9); // ForkingTrunkPlacer(5, 2, 2): 9 log layers
  assert.ok(column(e, 0, 0) < 9, 'the trunk leans before its top');
});

test('fancy oak (1 in 10 oaks) is 12 logs tall at the maximum height', () => {
  // seed 33 draws the fancy oak
  const e = world({ seed: 33 });
  e.place(0, 2, 0, 'oak_sapling');
  boneMeal(e, 0, 2, 0);
  // FancyTrunkPlacer(3, 11, 0): height 16, trunk to floor(16 * 0.618) = 9, top branch up to y+11
  assert.equal(column(e, 0, 0), 12);
  const { logs } = scan(e);
  assert.ok(logs.some(p => p.x !== 0 || p.z !== 0), 'fancy oak has branches');
  assert.ok(logs.some(p => e.registry.getValue(e.getState(p.x, p.y, p.z), 'axis') !== 'y'), 'branch logs are rotated');
});

test('2x2 saplings grow mega trees; the trunk counts from the north-west sapling', () => {
  const cases = [
    ['spruce_sapling', 'spruce_log', 29, 1], // GiantTrunkPlacer(13, 2, 14)
    ['jungle_sapling', 'jungle_log', 31, 1], // MegaJungleTrunkPlacer(10, 2, 19)
    ['dark_oak_sapling', 'dark_oak_log', 9, 1], // DarkOakTrunkPlacer(6, 2, 1)
    ['pale_oak_sapling', 'pale_oak_log', 9, 1],
  ];
  for (const [sapling, log, height, seed] of cases) {
    const e = world({ seed });
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) e.place(x, 2, z, sapling);
    // bone meal on the south-east one: the 2x2 search finds the square to its north-west
    boneMeal(e, 1, 2, 1);
    const { logs } = scan(e);
    assert.equal(Math.max(...logs.map(p => p.y)) - 2 + 1, height, sapling);
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      assert.equal(name(e, x, 2, z), log, `${sapling}: ${x},${z} became a log`);
    }
  }
});

test('mega spruce/pine turn the ground around the trunk into podzol', () => {
  const e = world();
  for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) e.place(x, 2, z, 'spruce_sapling');
  boneMeal(e, 0, 2, 0);
  const { counts } = scan(e, 1, 1);
  assert.ok(counts.podzol > 50, `podzol: ${counts.podzol}`);
});

test('a single dark oak sapling cannot take bone meal; spruce and jungle grow their small tree', () => {
  const e = world();
  e.place(0, 2, 0, 'dark_oak_sapling');
  assert.equal(boneMeal(e, 0, 2, 0), null);
  assert.equal(name(e, 0, 2, 0), 'dark_oak_sapling');

  const s = world();
  s.place(0, 2, 0, 'spruce_sapling');
  boneMeal(s, 0, 2, 0);
  assert.equal(column(s, 0, 0), 8);
});

test('when the tallest tree does not fit, the tallest one that fits grows', () => {
  const e = world();
  e.place(0, 2, 0, 'oak_sapling');
  // a block 7 above the sapling: getMaxFreeTreeHeight stops at y=7, so a 6-log oak is 2 short
  e.place(0, 9, 0, 'stone');
  boneMeal(e, 0, 2, 0);
  assert.equal(column(e, 0, 0), 5);
  assert.equal(name(e, 0, 9, 0), 'stone');
});

test('a sapling with no room keeps its place, and the bone meal is still used', () => {
  const e = world();
  e.place(0, 2, 0, 'oak_sapling');
  e.place(0, 4, 0, 'stone');
  assert.deepEqual(boneMeal(e, 0, 2, 0), { x: 0, y: 2, z: 0, used: true });
  assert.equal(name(e, 0, 2, 0), 'oak_sapling');
  assert.equal(scan(e).logs.length, 0);
});

/** The distance a leaf should have: BFS from the logs (prevents_nearby_leaf_decay) through blocks with a distance. */
function trueDistances(e) {
  const d = new Map();
  let queue = [];
  for (let x = -R; x <= R; x++) for (let y = 1; y <= 45; y++) for (let z = -R; z <= R; z++) {
    if (e.level.isInTag(e.getState(x, y, z), 'prevents_nearby_leaf_decay')) { d.set(`${x},${y},${z}`, 0); queue.push(new BlockPos(x, y, z)); }
  }
  while (queue.length) {
    const next = [];
    for (const p of queue) {
      for (const dir of DIRECTIONS) {
        const n = p.relative(dir);
        if (d.has(`${n.x},${n.y},${n.z}`) || !e.registry.hasProperty(e.level.getBlockState(n), 'distance')) continue;
        d.set(`${n.x},${n.y},${n.z}`, Math.min(7, d.get(`${p.x},${p.y},${p.z}`) + 1));
        next.push(n);
      }
    }
    queue = next;
  }
  for (const [k, v] of d) if (v === 0) d.delete(k);
  return d;
}

test('tree leaves: updateLeaves writes the distance, at most 1 too high; leaf ticks then settle it', () => {
  // TreeFeature.updateLeaves does not skip a position it already set: a leaf
  // queued at distance n+1 by a neighbour before it was popped at n is
  // written again with n+1. The edge shape updates schedule leaf ticks,
  // which spread the correct distance in a few game ticks.
  for (const sapling of ['oak_sapling', 'spruce_sapling', 'cherry_sapling', 'acacia_sapling']) {
    const e = world();
    e.place(0, 2, 0, sapling);
    boneMeal(e, 0, 2, 0);
    const expected = trueDistances(e);
    assert.ok(expected.size > 20, sapling);
    const off = () => [...expected].map(([k, v]) => e.registry.getValue(e.getState(...k.split(',').map(Number)), 'distance') - v);
    for (const [k] of expected) assert.equal(e.registry.getValue(e.getState(...k.split(',').map(Number)), 'persistent'), false);
    assert.ok(off().every(x => x === 0 || x === 1), `${sapling}: right after growing`);
    e.ticks(20);
    assert.ok(off().every(x => x === 0), `${sapling}: after the leaf ticks`);
    assert.equal(e.pendingTicks().length, 0);
  }
});

test('the same seed grows the same tree', () => {
  const grow = seed => {
    const e = world({ seed });
    e.place(0, 2, 0, 'cherry_sapling');
    boneMeal(e, 0, 2, 0);
    const out = [];
    for (let x = -8; x <= 8; x++) for (let y = 2; y <= 14; y++) for (let z = -8; z <= 8; z++) out.push(e.getState(x, y, z));
    return out.join(',');
  };
  assert.equal(grow(5), grow(5));
  assert.notEqual(grow(5), grow(6));
});

test('mangrove propagule grows on mud with roots, the trunk raised above the propagule', () => {
  const e = world({ ground: 'mud' });
  e.place(0, 2, 0, 'mangrove_propagule');
  assert.equal(get(e, 0, 2, 0, 'age'), 4); // placed propagules are fully grown
  boneMeal(e, 0, 2, 0);
  const { counts, logs } = scan(e);
  assert.ok(counts.mangrove_roots > 0);
  const top = Math.max(...logs.filter(p => p.x === 0 && p.z === 0).map(p => p.y));
  const bottom = Math.min(...logs.filter(p => p.x === 0 && p.z === 0).map(p => p.y));
  // tall mangrove (85%): UpwardsBranchingTrunkPlacer(4, 1, 9) = 14 logs, raised 3..7 by the roots
  assert.equal(top - bottom + 1, 14);
  assert.ok(bottom - 2 >= 3 && bottom - 2 <= 7, `trunk raised by ${bottom - 2}`);
  assert.ok(counts.mangrove_propagule > 0, 'hanging propagules under the leaves');
});

test('bone meal on a hanging propagule ages it by one', () => {
  const e = world();
  e.setRaw(0, 5, 0, 'mangrove_leaves[distance=1,persistent=true,waterlogged=false]');
  e.setRaw(0, 4, 0, 'mangrove_propagule[age=0,hanging=true,stage=0,waterlogged=false]');
  boneMeal(e, 0, 4, 0);
  assert.equal(get(e, 0, 4, 0, 'age'), 1);
  for (let i = 0; i < 3; i++) boneMeal(e, 0, 4, 0);
  assert.equal(get(e, 0, 4, 0, 'age'), 4);
  assert.equal(boneMeal(e, 0, 4, 0), null); // fully grown: not a target
});

test('azalea bush grows an azalea tree on rooted dirt', () => {
  const e = world();
  e.place(0, 2, 0, 'azalea');
  boneMeal(e, 0, 2, 0);
  assert.equal(name(e, 0, 1, 0), 'rooted_dirt');
  const { counts, logs } = scan(e);
  // BendingTrunkPlacer(4, 2, 0): 6 logs up, then 2-3 more bent sideways one level higher
  assert.equal(Math.max(...logs.map(p => p.y)) - 2 + 1, 7);
  assert.ok((counts.azalea_leaves ?? 0) + (counts.flowering_azalea_leaves ?? 0) > 20);
});

test('saplings need a supporting block and break when it goes', () => {
  const e = world();
  assert.equal(e.placeItem(0, 0, 5, UP, 'oak_sapling', [0, -1, 0]), null, 'not on the stone floor');
  e.setRaw(0, 1, 5, 'stone');
  e.setRaw(1, 1, 5, 'dirt');
  assert.ok(e.placeItem(1, 1, 5, UP, 'oak_sapling', [0, -1, 0]));
  e.destroy(1, 1, 5);
  assert.equal(name(e, 1, 2, 5), 'air');
});

test('a dispenser bone meals the sapling in front and uses one bone meal', () => {
  const e = world();
  e.place(0, 2, 0, 'dispenser[facing=east]');
  e.addToContainer(0, 2, 0, { id: 'bone_meal', count: 3 });
  e.place(1, 2, 0, 'birch_sapling');
  e.place(0, 2, -1, 'redstone_block');
  e.ticks(5);
  assert.equal(column(e, 1, 0), 7);
  assert.equal(e.getContainer(0, 2, 0).slots.filter(Boolean)[0].count, 2);
});

test('a dispenser with nothing to bone meal keeps its bone meal', () => {
  const e = world();
  e.place(0, 2, 0, 'dispenser[facing=east]');
  e.addToContainer(0, 2, 0, { id: 'bone_meal', count: 3 });
  e.place(0, 2, -1, 'redstone_block');
  e.ticks(5);
  assert.equal(e.getContainer(0, 2, 0).slots.filter(Boolean)[0].count, 3);
  assert.equal([...e.level.entities.all()].filter(x => x.isA('ItemEntity')).length, 0);
});

test('vanilla rules: 45% per bone meal, stage 0 then the tree, random height', () => {
  const heights = new Set();
  let meals = 0, trees = 0;
  for (let seed = 0; seed < 40; seed++) {
    const e = world({ seed, mode: 'vanilla' });
    e.place(0, 2, 0, 'birch_sapling');
    let n = 0;
    while (name(e, 0, 2, 0) === 'birch_sapling' && n < 50) {
      boneMeal(e, 0, 2, 0);
      n++;
    }
    assert.ok(n >= 2, 'at least two bone meals: stage, then tree');
    meals += n; trees++;
    heights.add(column(e, 0, 0));
  }
  // StraightTrunkPlacer(5, 2, 0): 5, 6 or 7
  assert.deepEqual([...heights].sort(), [5, 6, 7]);
  // two successes at 45% each: about 4.4 bone meals per tree
  const perTree = meals / trees;
  assert.ok(perTree > 3 && perTree < 6, `bone meals per tree: ${perTree}`);
});

test('vanilla rules: saplings in the light grow on random ticks; max mode ignores random ticks', () => {
  const v = world({ mode: 'vanilla' });
  v.place(0, 2, 0, 'oak_sapling');
  v.level.randomTickSpeed = 4096;
  v.ticks(100);
  assert.equal(name(v, 0, 2, 0), 'oak_log');

  const m = world();
  m.place(0, 2, 0, 'oak_sapling');
  m.level.randomTickSpeed = 4096;
  m.ticks(100);
  assert.equal(name(m, 0, 2, 0), 'oak_sapling');
});

test('an observer facing the canopy pulses when the leaves appear', () => {
  const e = world();
  e.place(0, 2, 0, 'oak_sapling');
  // observer at (3, 6, 0) facing west watches (2, 6, 0), inside the oak's leaves
  e.place(3, 6, 0, 'observer[facing=west]');
  e.ticks(5);
  boneMeal(e, 0, 2, 0);
  let pulsed = false;
  for (let i = 0; i < 6; i++) { e.tick(); if (get(e, 3, 6, 0, 'powered')) pulsed = true; }
  assert.ok(name(e, 2, 6, 0).endsWith('leaves'));
  assert.ok(pulsed, 'the observer pulses');
});
