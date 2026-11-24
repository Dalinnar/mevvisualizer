// Behaviour tests against well-known vanilla timings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';

test('lever powers an adjacent lamp instantly; lamp turns off 4 gt later', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'lever[face=floor,facing=north]');
  e.place(1, 1, 0, 'redstone_lamp');
  assert.equal(get(e, 1, 1, 0, 'lit'), false);
  e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'powered'), true);
  assert.equal(get(e, 1, 1, 0, 'lit'), true, 'lamp turns on immediately');
  e.use(0, 1, 0);
  assert.equal(get(e, 1, 1, 0, 'lit'), true, 'lamp turn-off is delayed');
  assert.equal(ticksUntil(e, () => !get(e, 1, 1, 0, 'lit')), 4);
});

test('dust loses one power level per block', () => {
  const e = makeEngine({ floor: [-1, 20, -1, 1] });
  e.place(0, 1, 0, 'redstone_block');
  for (let x = 1; x <= 17; x++) e.place(x, 1, 0, 'redstone_wire');
  for (let x = 1; x <= 15; x++) assert.equal(get(e, x, 1, 0, 'power'), 16 - x, `power at x=${x}`);
  assert.equal(get(e, 16, 1, 0, 'power'), 0);
  // connections: a line is connected east-west
  assert.equal(get(e, 5, 1, 0, 'east'), 'side');
  assert.equal(get(e, 5, 1, 0, 'west'), 'side');
  // removing the source depowers the whole line
  e.destroy(0, 1, 0);
  for (let x = 1; x <= 17; x++) assert.equal(get(e, x, 1, 0, 'power'), 0);
});

test('repeater delays: 1..4 ticks = 2..8 gt', () => {
  for (const delay of [1, 2, 3, 4]) {
    const e = makeEngine();
    e.place(0, 1, 0, 'lever[face=floor,facing=north]');
    // facing points at the input: lever at x=0, output to x=2
    e.place(1, 1, 0, `repeater[facing=west,delay=${delay}]`);
    e.place(2, 1, 0, 'redstone_lamp');
    e.use(0, 1, 0);
    assert.equal(ticksUntil(e, () => get(e, 2, 1, 0, 'lit')), delay * 2, `delay ${delay}`);
    e.use(0, 1, 0);
    assert.equal(ticksUntil(e, () => !get(e, 1, 1, 0, 'powered')), delay * 2, `off delay ${delay}`);
  }
});

test('redstone torch inverts with 2 gt delay', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  e.place(0, 2, 0, 'redstone_torch');
  e.place(-1, 1, 0, 'lever[face=wall,facing=west]');
  assert.equal(get(e, 0, 2, 0, 'lit'), true);
  e.use(-1, 1, 0);
  assert.equal(ticksUntil(e, () => !get(e, 0, 2, 0, 'lit')), 2);
  e.use(-1, 1, 0);
  assert.equal(ticksUntil(e, () => get(e, 0, 2, 0, 'lit')), 2);
});

test('torch burns out after 8 toggles within 60 gt', () => {
  const e = makeEngine();
  // A torch on a block, powering dust that loops back into the block: a 1-torch clock.
  e.place(0, 1, 0, 'stone');
  e.place(1, 1, 0, 'redstone_wall_torch[facing=east]');
  e.place(1, 2, 0, 'stone');
  e.place(0, 2, 0, 'redstone_wire');
  e.place(1, 3, 0, 'redstone_wire');
  // Drive with a lever-free self clock: torch -> block above -> dust -> back to the torch's block
  let offs = 0, last = get(e, 1, 1, 0, 'lit');
  for (let i = 0; i < 100; i++) {
    e.tick();
    const lit = get(e, 1, 1, 0, 'lit');
    if (last && !lit) offs++;
    last = lit;
  }
  assert.ok(offs >= 4, `clock runs (toggled off ${offs} times)`);
  assert.ok(offs <= 8, `torch toggled off ${offs} times, burnout caps it`);
  // burnt out: stays off while still powered, relights once the 160 gt restart tick passes and it is unpowered
  assert.equal(get(e, 1, 1, 0, 'lit'), false);
});

test('observer emits a 2 gt pulse 2 gt after the observed block changes', () => {
  const e = makeEngine();
  // observer at x=1 looks west (facing=west watches x=0), outputs east into x=2
  e.place(1, 1, 0, 'observer[facing=west]');
  e.place(2, 1, 0, 'redstone_lamp');
  e.ticks(5);
  e.place(0, 1, 0, 'stone');
  assert.equal(ticksUntil(e, () => get(e, 1, 1, 0, 'powered')), 2);
  assert.equal(get(e, 2, 1, 0, 'lit'), true);
  assert.equal(ticksUntil(e, () => !get(e, 1, 1, 0, 'powered')), 2);
});

test('comparator compare/subtract with side input', () => {
  const e = makeEngine({ floor: [-20, 20, -3, 3] });
  // back input: dust next to a redstone block carries 15
  e.place(-2, 1, 0, 'redstone_block');
  e.place(-1, 1, 0, 'redstone_wire');
  // comparator at 0, facing=west (input from west), output east
  e.place(0, 1, 0, 'comparator[facing=west,mode=subtract]');
  e.place(1, 1, 0, 'redstone_wire');
  // side input: redstone block -> 3 dust -> power 13 at the comparator side
  e.place(0, 1, 4, 'redstone_block');
  e.place(0, 1, 3, 'redstone_wire');
  e.place(0, 1, 2, 'redstone_wire');
  e.place(0, 1, 1, 'redstone_wire');
  e.ticks(10);
  assert.equal(get(e, -1, 1, 0, 'power'), 15);
  assert.equal(get(e, 0, 1, 1, 'power'), 13);
  // subtract: 15 - 13 = 2, so the dust after it carries 2
  assert.equal(get(e, 1, 1, 0, 'power'), 2);
  e.use(0, 1, 0); // -> compare: 15 >= 13 passes 15
  e.ticks(4);
  assert.equal(get(e, 1, 1, 0, 'power'), 15);
  // weaker back input (14, via 2 dust) still beats the side (13) in compare mode
  e.destroy(-2, 1, 0);
  e.place(-2, 1, 0, 'redstone_wire');
  e.place(-3, 1, 0, 'redstone_block');
  e.ticks(4);
  assert.equal(get(e, -1, 1, 0, 'power'), 14);
  assert.equal(get(e, 1, 1, 0, 'power'), 14);
});

test('button stays pressed 20 gt (stone) / 30 gt (wood)', () => {
  for (const [name, ticks] of [['stone_button', 20], ['oak_button', 30]]) {
    const e = makeEngine();
    e.place(0, 1, 0, `${name}[face=floor,facing=north]`);
    e.use(0, 1, 0);
    assert.equal(get(e, 0, 1, 0, 'powered'), true);
    assert.equal(ticksUntil(e, () => !get(e, 0, 1, 0, 'powered')), ticks, name);
  }
});

test('repeater lock: a powered side repeater locks the main one', () => {
  const e = makeEngine();
  // main repeater at (0,1,0) facing west (input x=-1). Side repeater at (0,1,1) facing south (outputs north into main)
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.place(0, 1, 0, 'repeater[facing=west]');
  e.place(0, 1, 2, 'redstone_block');
  e.place(0, 1, 1, 'repeater[facing=south]');
  e.ticks(4);
  assert.equal(get(e, 0, 1, 0, 'locked'), true);
  e.use(-1, 1, 0);
  e.ticks(4);
  assert.equal(get(e, 0, 1, 0, 'powered'), false, 'locked repeater ignores its input');
});

test('dust breaks when its support is removed, and depowers', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'redstone_block');
  e.place(1, 1, 0, 'redstone_wire');
  e.place(2, 1, 0, 'redstone_wire');
  e.setRaw(2, 0, 0, 'air');
  e.place(2, -1, 0, 'stone'); // trigger an update below the support
  e.place(2, 0, 0, 'glass', { raw: true });
  e.destroy(2, 0, 0);
  assert.equal(e.getStateString(2, 1, 0), 'minecraft:air');
});

test('stepping a tick yields phases, scheduled ticks and block events', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'note_block');
  e.place(-1, 1, 0, 'lever[face=floor,facing=north]');
  e.use(-1, 1, 0); // note block powered: queues a block event
  const phases = [];
  for (;;) {
    const s = e.step();
    phases.push(s.phase);
    if (s.phase === 'end') break;
  }
  assert.deepEqual(phases, ['start', 'blockTicksDone', 'fluidTicksDone', 'randomTicksDone', 'blockEvent', 'blockEventsDone', 'entitiesDone', 'blockEntitiesDone', 'end']);
});

test('change feed reports net state changes', () => {
  const e = makeEngine();
  e.drainChanges();
  e.place(0, 1, 0, 'lever[face=floor,facing=north]');
  e.place(1, 1, 0, 'redstone_lamp');
  e.use(0, 1, 0);
  const changes = e.drainChanges().map(c => e.registry.stateToString(c.state));
  assert.ok(changes.includes('minecraft:redstone_lamp[lit=true]'));
  assert.ok(changes.some(s => s.startsWith('minecraft:lever') && s.includes('powered=true')));
  assert.equal(e.drainChanges().length, 0);
});
