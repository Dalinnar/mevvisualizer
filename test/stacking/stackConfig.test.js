import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CONFIG_LENGTH, decodeStackConfig, encodeStackConfig } from '../../src/manualStack.js';

const cluster = (region, step, cap) => ({
  regions: Object.entries({ region, step, cap }).flatMap(([role, names]) => names.map(name => ({ name, role }))),
});
const sorted = clusters => clusters.map(c => c.regions.map(r => `${r.role}:${r.name}`).sort());
const range = (from, to) => Array.from({ length: to - from }, (_, i) => String(from + i));
const STEPS = ['23', '26', '2', '6'], CAPS = ['22', '12', '16', '1'];
const ALL = range(0, 28);
const EATER = [cluster(ALL.filter(n => ![...STEPS, ...CAPS, '14', '24'].includes(n)), STEPS, CAPS)];

function roundTrip(clusters, cycles, gap, add, names) {
  const config = encodeStackConfig(clusters, cycles, gap, add, names);
  const back = decodeStackConfig(config, [...names].reverse());
  assert.deepEqual(sorted(back.clusters), sorted(clusters));
  assert.deepEqual([back.cycles, back.gap, back.add], [cycles, gap, add]);
  return config;
}

test('a 26-region cluster that was over the limit now takes 20 characters', () => {
  assert.equal(roundTrip(EATER, 1, 0, true, ALL).length, 20);
});

test('several clusters, big numbers, long and non-latin names', () => {
  const names = [...range(0, 90).map(n => `无沟世吞 region number ${n}`), 'ünused', 'a"b'];
  const clusters = Array.from({ length: 5 }, (_, i) => cluster(names.slice(i * 18, i * 18 + 16), [names[i * 18 + 16]], [names[i * 18 + 17]]));
  assert.ok(roundTrip(clusters, 1000, 300, false, names).length < 80);
});

test('500 regions in one cluster fit the limit', () => {
  const names = range(0, 500);
  const config = roundTrip([cluster(names.slice(2), ['0'], ['1'])], 12, 0, true, names);
  assert.ok(encodeURIComponent(config).length <= MAX_CONFIG_LENGTH, String(config.length));
});

test('short configs keep the names, and old links still work without the file names', () => {
  const small = encodeStackConfig([cluster([], ['s'], ['c'])], 3, 0, false, ['s', 'c', 'x']);
  assert.equal(JSON.parse(atob(small)).v, 2);
  assert.deepEqual(sorted(decodeStackConfig(small).clusters), [['cap:c', 'step:s']]);
  const old = btoa(JSON.stringify({ v: 2, cycles: 2, gap: 0, clusters: [{ r: ALL.slice(0, 20), s: ['23'], c: ['22'] }] }));
  assert.ok(old.length > 150);
  assert.equal(decodeStackConfig(old).clusters[0].regions.length, 22);
});

test('a compact config is refused for another file or when cut short', t => {
  t.mock.method(console, 'error', () => {});
  const config = encodeStackConfig(EATER, 1, 0, true, ALL);
  assert.equal(decodeStackConfig(config, ALL.slice(1)), null);
  assert.equal(decodeStackConfig(config.slice(0, 4), ALL), null);
});

test('a cluster with a region the file lacks falls back to names', () => {
  const config = encodeStackConfig(EATER, 1, 0, true, ['0']);
  assert.equal(JSON.parse(atob(config)).v, 2);
});
