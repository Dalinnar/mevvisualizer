import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockPos } from '../../src/eng/core/BlockPos.js';
import { DIRECTIONS } from '../../src/eng/core/Direction.js';
import { JavaHashSet } from '../../src/eng/core/JavaHash.js';
import { makeEngine } from './helpers.js';

test('BlockPos.hashCode matches Vec3i.hashCode', () => {
  assert.equal(new BlockPos(0, 0, 0).hashCode(), 0);
  assert.equal(new BlockPos(1, 2, 3).hashCode(), (2 + 3 * 31) * 31 + 1);
  assert.equal(new BlockPos(0, -1, 0).hashCode(), -31);
  // int overflow wraps like Java
  assert.equal(new BlockPos(30000000, 300, 30000000).hashCode(), ((300 + 30000000 * 31) * 31 + 30000000) | 0);
});

test('JavaHashSet iterates like java.util.HashSet (wire update set at origin)', () => {
  // DefaultRedstoneWireEvaluator adds pos, then its 6 neighbors in Direction.values() order.
  const pos = new BlockPos(0, 0, 0);
  const set = new JavaHashSet();
  set.add(pos);
  for (const d of DIRECTIONS) set.add(pos.relative(d));
  // Hashes: self 0, down -31, up 31, north -961, south 961, west -1, east 1.
  // Buckets (spread & 15): 0: self, north, west | 1: south, east | 14: down | 15: up
  assert.deepEqual([...set].map(p => p.toString()), [
    '0, 0, 0', '0, 0, -1', '-1, 0, 0', '0, 0, 1', '1, 0, 0', '0, -1, 0', '0, 1, 0',
  ]);
});

test('JavaHashSet keeps Java order across resizes', () => {
  const set = new JavaHashSet();
  for (let i = 0; i < 40; i++) set.add(new BlockPos(i * 7, i % 5, -i));
  assert.equal(set.size, 40);
  // Reference: buckets ordered by (spread(hash) & 63), insertion order within a bucket.
  const spread = h => (h ^ (h >>> 16)) | 0;
  const items = [];
  for (let i = 0; i < 40; i++) items.push({ p: new BlockPos(i * 7, i % 5, -i), i });
  items.sort((a, b) => (spread(a.p.hashCode()) & 63) - (spread(b.p.hashCode()) & 63) || a.i - b.i);
  assert.deepEqual([...set].map(String), items.map(x => String(x.p)));
});

test('registry: properties, ids and strings round-trip', () => {
  const e = makeEngine();
  const R = e.registry;
  const s = R.parseState('repeater[facing=east,delay=3,powered=true]');
  assert.equal(R.getValue(s, 'delay'), 3);
  assert.equal(R.getValue(s, 'facing').name, 'east');
  assert.equal(R.getValue(s, 'powered'), true);
  assert.equal(R.getValue(s, 'locked'), false);
  const s2 = R.setValue(s, 'delay', 1);
  assert.equal(R.getValue(s2, 'delay'), 1);
  assert.equal(R.getValue(s2, 'facing').name, 'east');
  assert.equal(R.stateToString(s2), 'minecraft:repeater[delay=1,facing=east,locked=false,powered=true]');
  assert.equal(R.cycle(R.setValue(s, 'delay', 4), 'delay'), R.setValue(s, 'delay', 1));
  assert.ok(R.isRedstoneConductor(R.parseState('stone')));
  assert.ok(!R.isRedstoneConductor(R.parseState('glass')));
  assert.ok(R.isFaceSturdy(R.parseState('stone'), DIRECTIONS[1]));
  assert.equal(R.getPistonPushReaction(R.parseState('obsidian')), 'IMMOVEABLE');
});
