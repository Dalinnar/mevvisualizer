// Piston behaviour against known vanilla timings and rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';

const name = (e, x, y, z) => e.getStateString(x, y, z).replace('minecraft:', '').replace(/\[.*$/, '');

test('piston extends in the block event phase; B36 finishes on the 3rd tick', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'piston[facing=east]');
  e.place(1, 1, 0, 'stone');
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0); // player input: queues the block event for the next tick
  assert.equal(get(e, 0, 1, 0, 'extended'), false);
  e.tick();
  assert.equal(get(e, 0, 1, 0, 'extended'), true);
  assert.equal(name(e, 1, 1, 0), 'moving_piston', 'head is a B36');
  assert.equal(name(e, 2, 1, 0), 'moving_piston', 'pushed block is a B36');
  e.tick();
  assert.equal(name(e, 2, 1, 0), 'moving_piston');
  e.tick();
  assert.equal(name(e, 1, 1, 0), 'piston_head');
  assert.equal(name(e, 2, 1, 0), 'stone');
  // retract (normal piston leaves the block)
  e.use(-1, 1, 0);
  e.ticks(3);
  assert.equal(get(e, 0, 1, 0, 'extended'), false);
  assert.equal(name(e, 1, 1, 0), 'air');
  assert.equal(name(e, 2, 1, 0), 'stone');
});

test('push limit is 12 blocks', () => {
  for (const [n, moves] of [[12, true], [13, false]]) {
    const e = makeEngine({ floor: [-2, 20, -2, 2] });
    e.place(0, 1, 0, 'piston[facing=east]');
    for (let i = 1; i <= n; i++) e.setRaw(i, 1, 0, 'stone');
    e.place(-1, 1, 0, 'redstone_block');
    e.ticks(3);
    assert.equal(get(e, 0, 1, 0, 'extended'), moves, `${n} blocks`);
  }
});

test('obsidian and block entities are immovable; popped blocks break', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'piston[facing=east]');
  e.setRaw(1, 1, 0, 'obsidian');
  e.place(-1, 1, 0, 'redstone_block');
  e.ticks(3);
  assert.equal(get(e, 0, 1, 0, 'extended'), false);

  const e2 = makeEngine();
  e2.place(0, 1, 0, 'piston[facing=east]');
  e2.setRaw(1, 1, 0, 'stone');
  e2.setRaw(2, 1, 0, 'torch'); // POPPED: destroyed by the push
  e2.place(-1, 1, 0, 'redstone_block');
  e2.ticks(3);
  assert.equal(name(e2, 2, 1, 0), 'stone');
  assert.equal(name(e2, 3, 1, 0), 'air');
});

test('sticky piston pulls the block back', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'sticky_piston[facing=east]');
  e.setRaw(1, 1, 0, 'stone');
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  e.ticks(4);
  assert.equal(name(e, 2, 1, 0), 'stone');
  e.use(-1, 1, 0);
  e.ticks(4);
  assert.equal(get(e, 0, 1, 0, 'extended'), false);
  assert.equal(name(e, 1, 1, 0), 'stone');
  assert.equal(name(e, 2, 1, 0), 'air');
});

test('a 1-tick pulse makes a sticky piston drop its block (event 2)', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'sticky_piston[facing=east]');
  e.setRaw(1, 1, 0, 'stone');
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  e.tick(); // extension starts
  e.use(-1, 1, 0); // unpowered while the B36 is still under half way
  e.ticks(4);
  assert.equal(get(e, 0, 1, 0, 'extended'), false);
  assert.equal(name(e, 1, 1, 0), 'air', 'block not pulled back');
  assert.equal(name(e, 2, 1, 0), 'stone', 'block left at its pushed position');
});

test('quasi-connectivity: powered from above-diagonal, but only when updated (BUD)', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'piston[facing=up]');
  e.place(1, 2, 0, 'redstone_block'); // diagonal: does not update the piston
  e.ticks(3);
  assert.equal(get(e, 0, 1, 0, 'extended'), false, 'budded: no update reached it');
  e.place(0, 1, 1, 'stone'); // any neighbor update
  e.ticks(3);
  assert.equal(get(e, 0, 1, 0, 'extended'), true, 'QC-powered once updated');
});

test('slime blocks drag attached blocks; honey and slime do not stick', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'sticky_piston[facing=east]');
  e.setRaw(1, 1, 0, 'slime_block');
  e.setRaw(1, 2, 0, 'stone');      // sticks to slime (side, relative to the push axis)
  e.setRaw(1, 1, 1, 'honey_block'); // slime/honey don't stick
  e.place(-1, 1, 0, 'redstone_block');
  e.ticks(4);
  assert.equal(name(e, 2, 1, 0), 'slime_block');
  assert.equal(name(e, 2, 2, 0), 'stone', 'stone moved with the slime');
  assert.equal(name(e, 1, 1, 1), 'honey_block', 'honey stayed');
});

test('piston head breaks the base when removed', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'piston[facing=east]');
  e.place(-1, 1, 0, 'redstone_block');
  e.ticks(3);
  assert.equal(name(e, 1, 1, 0), 'piston_head');
  e.destroy(1, 1, 0);
  assert.equal(name(e, 0, 1, 0), 'air');
});
