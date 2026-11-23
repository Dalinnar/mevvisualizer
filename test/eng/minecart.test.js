// Minecarts on rails (old movement), detector/activator/powered rails, hopper and TNT carts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';
import { UP } from '../../src/eng/core/Direction.js';
import { Minecart, MinecartChest, MinecartHopper, MinecartTNT, MinecartFurnace } from '../../src/eng/entity/Minecarts.js';

const carts = e => [...e.level.entities.all()].filter(x => x.isA('AbstractMinecart'));
const line = (e, x0, x1, z = 0, rail = 'rail') => { for (let x = x0; x <= x1; x++) e.place(x, 1, z, rail); };
const spawn = (e, Cls, x, z = 0) => { const c = new Cls(e.level, x + 0.5, 1.0625, z + 0.5); e.level.addFreshEntity(c); return c; };

test('a minecart item on a rail spawns a cart that rests on the rail', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'rail');
  const r = e.placeItem(0, 1, 0, UP, 'minecart', [0, -1, 0]);
  assert.equal(r.used, true);
  const [c] = carts(e);
  assert.deepEqual([c.x, c.y, c.z], [0.5, 1.0625, 0.5]);
  e.ticks(10);
  assert.equal(c.y, 1.0625);
  assert.equal(c.onRails, true);
  assert.equal(Math.hypot(c.deltaMovement[0], c.deltaMovement[2]), 0);
});

test('a powered rail starts a still cart away from a solid block; carts cap at 0.4 blocks a tick', () => {
  const e = makeEngine({ floor: [-2, 40, -2, 2] });
  e.place(-1, 1, 0, 'stone');
  e.place(0, 1, 0, 'powered_rail[shape=east_west]');
  e.place(0, 0, 0, 'redstone_block'); // powers the rail from below
  line(e, 1, 30, 0, 'powered_rail[shape=east_west]');
  for (let x = 1; x <= 30; x++) e.setRaw(x, 0, 0, 'redstone_block');
  e.ticks(1); // let the rails power up
  for (let x = 1; x <= 30; x++) e.place(x, 1, 0, 'powered_rail[shape=east_west]', { raw: false });
  const c = spawn(e, Minecart, 0);
  e.ticks(40);
  assert.ok(c.x > 5, `moved east: ${c.x}`);
  const before = c.x;
  e.tick();
  assert.ok(c.x - before <= 0.4 + 1e-9, `step ${c.x - before}`);
});

test('an unpowered powered rail stops a cart', () => {
  const e = makeEngine({ floor: [-2, 20, -2, 2] });
  line(e, 0, 4);
  e.place(5, 1, 0, 'powered_rail[shape=east_west]');
  e.place(6, 1, 0, 'powered_rail[shape=east_west]');
  line(e, 7, 15);
  const c = spawn(e, Minecart, 0);
  c.setDeltaMovement(0.3, 0, 0);
  e.ticks(60);
  assert.ok(c.x > 5 && c.x < 7.5, `stopped on the brake rails: ${c.x}`);
  assert.equal(Math.hypot(c.deltaMovement[0], c.deltaMovement[2]), 0);
});

test('carts gain speed going down a slope', () => {
  const e = makeEngine({ floor: [-2, 20, -2, 2] });
  e.place(0, 2, 0, 'stone');
  e.place(0, 3, 0, 'rail');
  e.place(1, 1, 0, 'stone');
  e.place(1, 2, 0, 'rail');
  line(e, 2, 15);
  // rails at x=1 and x=2 both slope (y 3 -> 2 -> 1)
  const c = new Minecart(e.level, 0.5, 3.0625, 0.5);
  c.setDeltaMovement(0.05, 0, 0);
  e.level.addFreshEntity(c);
  e.ticks(45);
  assert.ok(c.x > 4, `rolled east: ${c.x}`);
  assert.ok(Math.abs(c.y - 1.0625) < 1e-9, `on the flat rails: ${c.y}`);
  assert.ok(c.deltaMovement[0] > 0.1, `faster than the 0.05 push: ${c.deltaMovement[0]}`);
});

test('a detector rail powers while a cart is on it, and a comparator reads a chest cart', () => {
  const e = makeEngine({ floor: [-2, 20, -2, 2] });
  e.place(0, 1, 0, 'detector_rail[shape=east_west]');
  e.place(0, 1, 1, 'comparator[facing=north]');
  e.place(0, 1, 2, 'redstone_wire');
  e.place(0, 1, -1, 'redstone_lamp');
  const c = spawn(e, MinecartChest, 0);
  for (let i = 0; i < 27; i++) c.setItem(i, e.makeStack({ id: 'stone', count: 64 }));
  e.ticks(4);
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  assert.equal(get(e, 0, 1, -1, 'lit'), true);
  assert.equal(get(e, 0, 1, 2, 'power'), 15); // a full chest cart reads 15
  c.discard();
  ticksUntil(e, () => !get(e, 0, 1, 0, 'powered'), 30);
  assert.equal(get(e, 0, 1, 0, 'powered'), false);
});

test('a powered activator rail primes a TNT minecart; it explodes 80 gt later and spares the rails', () => {
  const e = makeEngine({ floor: [-8, 8, -8, 8] });
  e.place(0, 1, 0, 'activator_rail[shape=east_west]');
  e.place(0, 0, 0, 'redstone_block');
  e.place(1, 1, 0, 'rail');
  e.place(-1, 1, 0, 'rail');
  e.place(3, 1, 0, 'stone');
  const c = spawn(e, MinecartTNT, 0);
  e.tick();
  assert.equal(c.fuse, 79); // primed (80) during this tick's move, then counted down once
  const t = ticksUntil(e, () => c.removed, 100);
  assert.equal(t, 80);
  assert.equal(e.getStateString(1, 1, 0).startsWith('minecraft:rail'), true);
  assert.equal(e.getStateString(3, 1, 0), 'minecraft:air');
});

test('a hopper minecart under a chest pulls items; a hopper under the rail empties it', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'chest[facing=north]');
  e.addToContainer(0, 2, 0, { id: 'stone', count: 3 });
  e.place(0, 1, 0, 'rail');
  e.place(0, 0, 0, 'hopper[facing=east]');
  e.place(1, 0, 0, 'chest[facing=north]');
  const c = spawn(e, MinecartHopper, 0);
  e.ticks(60);
  assert.equal(e.getContainer(0, 2, 0).slots.filter(Boolean).length, 0);
  assert.equal(e.getContainer(1, 0, 0).slots[0]?.count, 3);
  void c;
});

test('an activator rail stops a hopper minecart from pulling', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'chest[facing=north]');
  e.addToContainer(0, 2, 0, { id: 'stone', count: 3 });
  e.place(0, 1, 0, 'activator_rail[shape=east_west]');
  e.place(0, 0, 0, 'redstone_block');
  const c = spawn(e, MinecartHopper, 0);
  e.ticks(20);
  assert.equal(c.enabled, false);
  assert.equal(e.getContainer(0, 2, 0).slots[0]?.count, 3);
});

test('a hopper above the rail fills a chest minecart', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'rail');
  e.place(0, 2, 0, 'hopper[facing=down]');
  e.addToContainer(0, 2, 0, { id: 'stone', count: 2 });
  const c = spawn(e, MinecartChest, 0);
  e.ticks(20);
  assert.equal(c.items[0].getCount(), 2);
});

test('a moving cart pushes a cart standing in front of it', () => {
  const e = makeEngine({ floor: [-2, 20, -2, 2] });
  line(e, 0, 15);
  const a = spawn(e, Minecart, 0), b = spawn(e, Minecart, 2);
  a.setDeltaMovement(0.4, 0, 0);
  e.ticks(30);
  assert.ok(b.x > 2.6, `b was pushed: ${b.x}`);
});

test('a dispenser places a minecart on the rail in front', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'dispenser[facing=east]');
  e.place(1, 1, 0, 'rail');
  e.setContainerSlot(0, 1, 0, 0, { id: 'minecart', count: 1 });
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0);
  ticksUntil(e, () => carts(e).length > 0, 10);
  const [c] = carts(e);
  assert.ok(Math.abs(c.x - 1.625) < 0.2 && c.y < 1.3, `${c.x} ${c.y}`);
});

test('coal makes a furnace minecart push itself away from the player', () => {
  const e = makeEngine({ floor: [-2, 30, -2, 2] });
  line(e, 0, 25);
  spawn(e, MinecartFurnace, 0);
  const r = e.placeItem(0, 1, 0, UP, 'coal', [1, -0.5, 0]); // looking east
  assert.equal(r.used, true);
  const [c] = carts(e);
  e.ticks(60);
  assert.ok(c.x > 4, `moved east: ${c.x}`);
  assert.ok(c.fuel > 0);
});

test('breaking the block with a cart in it removes the cart first', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'rail');
  spawn(e, Minecart, 0);
  e.destroy(0, 1, 0);
  assert.equal(carts(e).length, 0);
  assert.equal(e.getStateString(0, 1, 0).startsWith('minecraft:rail'), true);
});

// ---- pistons moving entities (PistonMovingBlockEntity.moveCollidedEntities) ----

function pistonCart(block) {
  const e = makeEngine();
  e.place(0, 1, 0, 'sticky_piston[facing=up]');
  e.place(0, 2, 0, block);
  const c = new Minecart(e.level, 0.5, 3, 0.5);
  e.level.addFreshEntity(c);
  e.ticks(5);
  e.place(1, 1, 0, 'stone');
  e.place(1, 2, 0, 'lever[face=floor,facing=north]');
  return { e, c };
}

test('a cart on a block a piston pushes up rides along, and falls back with it on retraction', () => {
  const { e, c } = pistonCart('stone');
  e.use(1, 2, 0);
  e.ticks(10);
  assert.equal(c.y, 4);
  e.use(1, 2, 0);
  e.ticks(20);
  assert.equal(c.y, 3); // back on top of the block, not in the gap
  assert.equal(c.removed, false);
});

test('a slime block pushed up launches the cart', () => {
  const { e, c } = pistonCart('slime_block');
  e.use(1, 2, 0);
  e.ticks(6);
  assert.ok(c.y > 6, `launched: ${c.y}`);
});

test('a block pushed sideways into a cart moves it out of the way', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'piston[facing=east]');
  e.place(1, 1, 0, 'stone');
  const c = new Minecart(e.level, 2.5, 1, 0.5);
  e.level.addFreshEntity(c);
  e.place(0, 2, 0, 'redstone_block');
  e.ticks(4);
  assert.equal(e.getStateString(2, 1, 0), 'minecraft:stone');
  assert.ok(c.x - 0.49 >= 3 - 1e-6, `cart pushed out of the stone: ${c.x}`);
});
