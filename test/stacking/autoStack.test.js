import { test } from 'node:test';
import assert from 'node:assert/strict';
import { file, region } from './fakeNbt.js';

const { analyzeRegions, describeSuggestion, suggestStacking } = await import('../../src/autoStack.js');

// A box full of one block, with a marked corner so it isn't symmetric.
const box = (pos, size, block) => {
  const ids = new Array(Math.abs(size[0] * size[1] * size[2])).fill(1);
  ids[0] = 2;
  return region(pos, size, ['minecraft:air', block, `${block}_corner`], ids);
};
const row = (axis, start, len, n, make) => Object.fromEntries(Array.from({ length: n }, (_, k) => {
  const pos = [0, 0, 0];
  pos[axis] = start + k * len;
  return make(k, pos);
}));
const suggest = (make, options) => suggestStacking(analyzeRegions(make()), make, options);
const pairs = s => s.arms.map(a => `${a.steps}>${a.caps}`).sort();
const roles = (s, role) => s.clusters[0].regions.filter(r => r.role === role).map(r => r.name).sort();

// The regions of a real 52-wide world eater: name, min corner, size, content.
const EATER = `22 41,80,13 11,7,13 a|23 35,81,13 6,6,5 b|25 17,83,8 6,3,5 c|26 35,83,8 6,3,5 c|27 29,83,8 6,3,5 c
10 5,81,13 6,6,5 b|11 22,0,0 10,6,4 d|12 42,0,24 10,80,4 e|13 11,0,0 11,6,4 f|15 17,81,13 6,6,5 b|16 41,80,3 11,6,10 g
17 11,83,8 6,3,5 c|18 11,81,13 6,6,5 b|19 23,81,13 6,6,5 b|0 3,0,0 8,6,4 h|1 42,0,0 10,80,4 i|2 32,0,0 10,6,4 d
3 0,81,13 5,6,5 j|4 0,0,24 11,7,4 k|5 22,0,24 10,7,4 l|6 32,0,24 10,7,4 l|7 11,0,24 11,7,4 m|8 1,81,8 4,5,4 n
9 5,83,8 6,3,5 c|20 23,83,8 6,3,5 c|21 29,81,13 6,6,5 b`.split(/[|\n]/).map(l => l.split(' '));
const eater = () => file(Object.fromEntries(EATER.map(([name, pos, size, block]) =>
  [name, box(pos.split(',').map(Number), size.split(',').map(Number), block)])));

test('world eater: four arms along +X, 30 blocks per cycle', () => {
  const s = suggest(eater);
  assert.deepEqual(s.problems, []);
  assert.ok(s.ok && s.canFlip);
  assert.deepEqual(pairs(s), ['23>22', '26>16', '2>1', '6>12']);
  assert.ok(s.arms.every(a => a.axis === 'x' && a.dir === 1));
  assert.deepEqual(s.growth, { x: 30 });
  assert.deepEqual([s.size[0], s.newSize[0]], [52, 82]);
  assert.equal(s.clusters.length, 1);
  assert.equal(roles(s, 'region').length, EATER.length - 8);
  assert.equal(describeSuggestion(s), '4 arms, strides 6 and 10, grows 30 per cycle along +X (52 → 82)');
});

test('world eater flipped is refused: that end is made of two regions in a row', () => {
  const s = suggest(eater, { flip: true });
  assert.ok(s.found && !s.ok);
  assert.match(s.problems.join(), /^"0", "4" are in the way of the new copies/);
  assert.deepEqual(pairs(s), ['10>3', '11>13', '5>7', '9>8']);
  assert.ok(s.arms.every(a => a.dir === -1));
});

test('the direction with more Caps wins; a chain without one is reported', () => {
  const s = suggest(() => file({
    ...row(0, 0, 2, 3, (k, p) => [`s${k}`, box(p, [2, 2, 2], 'a')]), left: box([-2, 0, 0], [2, 2, 2], 'end'),
    ...row(0, 0, 2, 2, (k, p) => [`t${k}`, box([p[0], 9, 0], [2, 2, 2], 'b')]),
  }));
  assert.deepEqual(pairs(s), ['s0>left']);
  assert.equal(s.arms[0].dir, -1);
  assert.equal(s.canFlip, false);
  assert.match(s.warnings.join(), /"t0", "t1" repeat along X/);
});

test('A B A B: the last pair is the Step, in either phase', () => {
  const make = extra => () => file({
    a1: box([0, 0, 0], [2, 2, 2], 'a'), b1: box([2, 0, 0], [3, 2, 2], 'b'),
    a2: box([5, 0, 0], [2, 2, 2], 'a'), b2: box([7, 0, 0], [3, 2, 2], 'b'), ...extra,
  });
  const even = suggest(make({ cap: box([10, 0, 0], [1, 2, 2], 'end') }));
  assert.deepEqual([even.ok, pairs(even), even.growth], [true, ['a2,b2>cap'], { x: 5 }]);
  const odd = suggest(make({ a3: box([10, 0, 0], [2, 2, 2], 'a'), cap: box([12, 0, 0], [1, 2, 2], 'end') }));
  assert.deepEqual([odd.ok, pairs(odd), odd.growth], [true, ['b2,a3>cap'], { x: 5 }]);
});

test('a grid is stacked along the axis that has Caps', () => {
  const regions = {};
  for (let x = 0; x < 3; x++) for (let z = 0; z < 2; z++) regions[`g${x}${z}`] = box([x * 2, 0, z * 2], [2, 2, 2], 'a');
  for (let z = 0; z < 2; z++) regions[`cap${z}`] = box([6, 0, z * 2], [1, 2, 2], 'end');
  const s = suggest(() => file(regions));
  assert.deepEqual([s.ok, pairs(s), s.warnings], [true, ['g20>cap0', 'g21>cap1'], []]);
});

test('the gap to the Cap is kept, up to 32 blocks', () => {
  const make = gap => () => file({ ...row(2, 0, 3, 2, (k, p) => [`s${k}`, box(p, [2, 2, 3], 'a')]), cap: box([0, 0, 6 + gap], [2, 2, 1], 'end') });
  assert.deepEqual([suggest(make(32)).ok, suggest(make(32)).growth], [true, { z: 3 }]);
  assert.equal(suggest(make(33)).found, false);
});

test('a fixed region in the way of the new copies fails the check', () => {
  const s = suggest(() => file({
    ...row(0, 0, 2, 2, (k, p) => [`s${k}`, box(p, [2, 2, 2], 'a')]),
    cap: box([4, 0, 0], [1, 2, 2], 'end'), wall: box([5, 0, 0], [2, 2, 2], 'w'),
  }));
  assert.ok(s.found && !s.ok);
  assert.match(s.problems.join(), /"wall" is in the way/);
});

test('nothing to suggest: no repeats, air, tiny regions or different blocks', () => {
  const air = x => region([x, 0, 0], [2, 2, 2], ['minecraft:air'], new Array(8).fill(0));
  assert.equal(suggest(() => file({ a: box([0, 0, 0], [2, 2, 2], 'a'), b: box([2, 0, 0], [2, 2, 2], 'b') })).found, false);
  assert.equal(suggest(() => file({ a: air(0), b: air(2), cap: box([4, 0, 0], [2, 2, 2], 'c') })).found, false);
  const dot = x => region([x, 0, 0], [1, 1, 1], ['a'], [0]);
  assert.equal(suggest(() => file({ a: dot(0), b: dot(1), cap: box([2, 0, 0], [2, 2, 2], 'c') })).found, false);
});
