// TNT block, primed TNT entity (movement, collision, bounce), explosions, entity storage order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, ticksUntil } from './helpers.js';
import { PrimedTnt } from '../../src/eng/entity/PrimedTnt.js';
import { AABB } from '../../src/eng/phys/AABB.js';
import { UP } from '../../src/eng/core/Direction.js';

const tnts = e => [...e.level.entities.all()].filter(x => x instanceof PrimedTnt);

test('powering TNT replaces it with a primed TNT at the block bottom centre, fuse 80', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'tnt');
  e.place(1, 1, 0, 'redstone_block');
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:air');
  const [t] = tnts(e);
  assert.ok(t);
  assert.deepEqual([t.x, t.y, t.z], [0.5, 1, 0.5]);
  assert.equal(t.fuse, 80);
  // it pops up a little and lands again before exploding
  e.tick();
  assert.ok(t.y > 1 && t.deltaMovement[1] > 0);
  const landed = ticksUntil(e, () => t.onGround, 40);
  assert.ok(landed > 0);
  assert.equal(t.y, 1);
  const left = ticksUntil(e, () => t.removed, 100);
  assert.equal(1 + landed + left, 80);
});

test('placing TNT next to power primes it immediately', () => {
  const e = makeEngine();
  e.place(1, 1, 0, 'redstone_block');
  e.place(0, 1, 0, 'tnt');
  assert.equal(e.getStateString(0, 1, 0), 'minecraft:air');
  assert.equal(tnts(e).length, 1);
});

test('a click (flint and steel) lights TNT', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'tnt');
  assert.equal(e.use(0, 1, 0), true);
  assert.equal(tnts(e).length, 1);
});

test('TNT falls and lands on top of collision shapes: full block, slab, fence', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  e.place(3, 1, 0, 'stone_slab[type=bottom]');
  e.place(6, 1, 0, 'oak_fence');
  const drop = x => {
    const t = new PrimedTnt(e.level, x + 0.5, 6, 0.5, { random: false });
    e.level.addFreshEntity(t);
    return t;
  };
  const a = drop(0), b = drop(3), c = drop(6);
  e.ticks(40);
  assert.equal(a.y, 2);
  assert.equal(b.y, 1.5);
  assert.equal(c.y, 2.5); // fences are 1.5 tall
  assert.ok(a.onGround && b.onGround && c.onGround);
});

test('TNT sliding into a wall stops sideways', () => {
  const e = makeEngine();
  e.place(2, 1, 0, 'stone');
  e.place(2, 2, 0, 'stone');
  const t = new PrimedTnt(e.level, 0.5, 1, 0.5, { random: false });
  t.setDeltaMovement(1, 0, 0);
  e.level.addFreshEntity(t);
  e.ticks(5);
  assert.equal(t.x, 2 - Math.fround(0.49)); // box edge against the wall (half width: the float 0.49)
  assert.equal(Math.abs(t.deltaMovement[0]), 0); // -0.0 like vanilla (-x * restitution 0)
});

test('primed TNT does not bounce on slime (its on-ground -0.5 cancels the bounce)', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'slime_block');
  const t = new PrimedTnt(e.level, 0.5, 8, 0.5, { random: false });
  e.level.addFreshEntity(t);
  let maxAfterLanding = 0, landed = false;
  for (let i = 0; i < 40; i++) {
    e.tick();
    if (t.onGround) landed = true;
    if (landed) maxAfterLanding = Math.max(maxAfterLanding, t.y);
  }
  assert.equal(maxAfterLanding, 2);
});

test('the explosion breaks stone, leaves obsidian, and primes TNT with a short fuse', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  e.place(0, 1, 0, 'tnt');
  e.place(2, 1, 0, 'stone');
  e.place(-2, 1, 0, 'obsidian');
  e.place(0, 1, 2, 'tnt');
  e.use(0, 1, 0);
  const t = tnts(e)[0];
  t.setDeltaMovement(0, 0, 0);
  ticksUntil(e, () => t.removed, 100);
  assert.equal(e.getStateString(2, 1, 0), 'minecraft:air');
  assert.equal(e.getStateString(-2, 1, 0), 'minecraft:obsidian');
  assert.equal(e.getStateString(0, 0, 0), 'minecraft:air'); // the floor under it
  const chained = tnts(e);
  assert.equal(chained.length, 1);
  assert.ok(chained[0].fuse >= 10 && chained[0].fuse <= 29, `short fuse ${chained[0].fuse}`);
});

test('an explosion pushes nearby TNT away from it', () => {
  const e = makeEngine({ floor: [-10, 10, -10, 10] });
  e.place(0, 1, 0, 'obsidian'); // keeps the floor from mattering
  const a = new PrimedTnt(e.level, 0.5, 2, 0.5, { random: false });
  const b = new PrimedTnt(e.level, 2.5, 2, 0.5, { random: false });
  a.fuse = 1;
  b.fuse = 50;
  e.level.addFreshEntity(a);
  e.level.addFreshEntity(b);
  e.tick();
  assert.equal(a.removed, true);
  assert.ok(b.deltaMovement[0] > 0.3, `pushed east: ${b.deltaMovement[0]}`);
});

test('a dispenser fires primed TNT in front of it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dispenser[facing=east]');
  e.setContainerSlot(0, 1, 0, 0, { id: 'tnt', count: 2 });
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  ticksUntil(e, () => tnts(e).length > 0, 10);
  const [t] = tnts(e);
  // spawned at x 1.5 and already moved once this tick by its small random push
  assert.ok(Math.abs(t.xo - 1.5) < 1e-9 && Math.abs(t.x - 1.5) < 0.03, `x ${t.x}`);
  assert.equal(e.getContainer(0, 1, 0).slots[0].count, 1);
});

test('entities tick in spawn order; ones added while ticking wait a tick', () => {
  const e = makeEngine();
  const order = [];
  const mk = name => {
    const t = new PrimedTnt(e.level, 0.5, 1, 0.5, { random: false });
    t.tick = () => { order.push(name); if (name === 'a' && order.length === 1) e.level.addFreshEntity(mk('c')); };
    return t;
  };
  e.level.addFreshEntity(mk('a'));
  e.level.addFreshEntity(mk('b'));
  e.tick();
  assert.deepEqual(order, ['a', 'b']);
  e.tick();
  assert.deepEqual(order, ['a', 'b', 'a', 'b', 'c']);
});

test('entity lookups go by section: negative z sections come after positive ones', () => {
  const e = makeEngine();
  const at = z => { const t = new PrimedTnt(e.level, 0.5, 1, z, { random: false }); e.level.addFreshEntity(t); return t; };
  const neg = at(-8), pos = at(24), zero = at(8);
  const found = e.level.getEntities(null, new AABB(-1, -1, -20, 2, 3, 40));
  assert.deepEqual(found.map(t => t.z), [8, 24, -8]);
  void neg; void pos; void zero; void UP;
});
