// Walls, fences and panes keep their side connections (and so their collision boxes) up to date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';

test('a fence connects to solid blocks and fences, and disconnects when the block goes', () => {
  const e = makeEngine();
  e.place(1, 1, 0, 'stone');
  e.place(0, 1, -1, 'oak_fence');
  e.place(0, 1, 0, 'oak_fence');
  assert.equal(get(e, 0, 1, 0, 'east'), true);
  assert.equal(get(e, 0, 1, 0, 'north'), true);
  assert.equal(get(e, 0, 1, 0, 'west'), false);
  e.destroy(1, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'east'), false);
});

test('wooden and nether brick fences do not connect to each other', () => {
  const e = makeEngine();
  e.place(1, 1, 0, 'nether_brick_fence');
  e.place(0, 1, 0, 'oak_fence');
  assert.equal(get(e, 0, 1, 0, 'east'), false);
});

test('glass panes connect to panes, iron bars and walls', () => {
  const e = makeEngine();
  e.place(1, 1, 0, 'iron_bars');
  e.place(-1, 1, 0, 'cobblestone_wall');
  e.place(0, 1, 0, 'glass_pane');
  assert.equal(get(e, 0, 1, 0, 'east'), true);
  assert.equal(get(e, 0, 1, 0, 'west'), true);
  assert.equal(get(e, 1, 1, 0, 'west'), true);
});

test('a wall side is tall under a full block, low otherwise; the post drops on a straight wall even when covered', () => {
  const e = makeEngine();
  e.place(-1, 1, 0, 'cobblestone_wall');
  e.place(1, 1, 0, 'cobblestone_wall');
  e.place(0, 1, 0, 'cobblestone_wall');
  assert.equal(get(e, 0, 1, 0, 'east'), 'low');
  assert.equal(get(e, 0, 1, 0, 'west'), 'low');
  assert.equal(get(e, 0, 1, 0, 'up'), false); // straight line: no post
  e.place(0, 2, 0, 'stone');
  assert.equal(get(e, 0, 1, 0, 'east'), 'tall');
  assert.equal(get(e, 0, 1, 0, 'up'), false); // both sides tall: still no post (hasHighWall)
});

test('a fence reconnects after a piston moves a block next to it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'oak_fence');
  e.place(-2, 1, 1, 'piston[facing=north]');
  e.place(-2, 1, 0, 'stone'); // pushed to (-2, 1, -1)
  e.place(-1, 1, 0, 'air');
  e.place(-3, 1, 1, 'redstone_block');
  e.ticks(4);
  assert.equal(e.getStateString(-2, 1, -1), 'minecraft:stone');
  e.place(-1, 1, 1, 'piston[facing=north]');
  e.place(-1, 1, 0, 'stone');
  assert.equal(get(e, 0, 1, 0, 'west'), true);
  e.place(-1, 2, 1, 'redstone_block'); // pushes the stone away from the fence
  e.ticks(4);
  assert.equal(get(e, 0, 1, 0, 'west'), false);
});
