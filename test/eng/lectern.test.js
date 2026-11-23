// Lecterns and item frames as comparator inputs (26.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { NORTH, UP } from '../../src/eng/core/Direction.js';

const items = e => [...e.level.entities.all()].filter(x => x.isA('ItemEntity'));
const frames = e => [...e.level.entities.all()].filter(x => x.isA('ItemFrame'));
const comparatorOut = (e, x, y, z) => e.level.blockEntityAt(x, y, z).getOutputSignal();

// ---- lecterns ------------------------------------------------------------------

/** A lectern at (0, 1, 0) read by a comparator at (0, 1, 1) facing north (its input side). */
function lecternSetup() {
  const e = makeEngine();
  e.place(0, 1, 0, 'lectern[facing=south]', { raw: true });
  e.place(0, 1, 1, 'comparator[facing=north]');
  return e;
}

test('a book and quill placed by hand: has_book, comparator 15 (no pages)', () => {
  const e = lecternSetup();
  const r = e.placeItem(0, 1, 0, UP, 'writable_book', [0, -1, 0]);
  assert.ok(r?.used);
  assert.equal(get(e, 0, 1, 0, 'has_book'), true);
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 1), 15);
});

test('comparator reads floor(page / (pages - 1) * 14) + 1', () => {
  const e = lecternSetup();
  assert.ok(e.putLecternBook(0, 1, 0, 15));
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 1), 1);
  for (const [page, signal] of [[7, 8], [14, 15], [99, 15], [1, 2]]) {
    e.setLecternPage(0, 1, 0, page);
    e.ticks(4);
    assert.equal(comparatorOut(e, 0, 1, 1), signal, `page ${page}`);
  }
  assert.equal(e.getLectern(0, 1, 0).page, 1);
});

test('turning the page powers the lectern for 2 ticks, strongly into the block below', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  e.place(0, 2, 0, 'lectern[facing=south]', { raw: true });
  e.place(1, 1, 0, 'redstone_lamp');
  e.putLecternBook(0, 2, 0, 3);
  e.ticks(2);
  e.setLecternPage(0, 2, 0, 1);
  assert.equal(get(e, 0, 2, 0, 'powered'), true);
  assert.equal(get(e, 1, 1, 0, 'lit'), true); // the stone below is strongly powered
  e.ticks(2);
  assert.equal(get(e, 0, 2, 0, 'powered'), false);
  // the same page again changes nothing
  e.ticks(10);
  e.setLecternPage(0, 2, 0, 1);
  assert.equal(get(e, 0, 2, 0, 'powered'), false);
});

test('taking the book empties the lectern; breaking one drops its book', () => {
  const e = lecternSetup();
  e.putLecternBook(0, 1, 0, 2);
  const book = e.takeLecternBook(0, 1, 0);
  assert.equal(book.id, 'minecraft:writable_book');
  assert.equal(get(e, 0, 1, 0, 'has_book'), false);
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 1), 0);
  e.putLecternBook(0, 1, 0, 2);
  e.destroy(0, 1, 0);
  assert.deepEqual(items(e).map(i => i.getItem().item.name), ['minecraft:writable_book']);
});

// ---- item frames -----------------------------------------------------------------

/** Comparator (0,1,2) facing north -> stone (0,1,1) -> item frame on the stone's north face, in (0,1,0). */
function frameSetup() {
  const e = makeEngine();
  e.place(0, 1, 2, 'comparator[facing=north]');
  e.place(0, 1, 1, 'stone');
  const r = e.placeItem(0, 1, 1, NORTH, 'item_frame', [0, 0, 1]);
  assert.ok(r?.used);
  const [frame] = frames(e);
  return { e, frame };
}

test('an item frame on the far side of a block: rotation + 1, 0 when empty', () => {
  const { e, frame } = frameSetup();
  assert.equal(frame.getDirection(), NORTH);
  assert.deepEqual([frame.pos.x, frame.pos.y, frame.pos.z], [0, 1, 0]);
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 0);
  assert.ok(e.interactEntity(frame.id, { id: 'stick' }));
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 1);
  for (let i = 0; i < 3; i++) e.interactEntity(frame.id, { id: 'stick' });
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 4);
  for (let i = 0; i < 5; i++) e.interactEntity(frame.id, null);
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 1); // 8 rotations wrap around
  // hitting it takes the item out (creative: nothing drops)
  e.attackEntity(frame.id);
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 0);
  assert.equal(items(e).length, 0);
  e.attackEntity(frame.id);
  assert.equal(frames(e).length, 0);
});

test('a frame pops off within 100 ticks of losing its block, dropping itself and its item', () => {
  const { e, frame } = frameSetup();
  e.interactEntity(frame.id, { id: 'stick' });
  e.level.setBlock(frame.pos.relative(NORTH.opposite), e.level.AIR, 3);
  const t = (() => { for (let i = 1; i <= 120; i++) { e.tick(); if (frame.removed) return i; } return -1; })();
  assert.ok(t > 0 && t <= 101, `popped after ${t} ticks`);
  assert.deepEqual(items(e).map(i => i.getItem().item.name).sort(), ['minecraft:item_frame', 'minecraft:stick']);
});

test('a frame cannot hang on a non-solid block', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'redstone_torch');
  assert.equal(e.placeItem(0, 1, 0, NORTH, 'item_frame', [0, 0, 1]), null);
  assert.equal(frames(e).length, 0);
});

test('a piston pushing a block into a frame breaks it at once', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'stone');
  e.placeItem(0, 1, 0, UP, 'item_frame', [0, -1, 0]); // frame lying on top, in (0, 2, 0)
  e.place(1, 2, 0, 'stone');
  e.place(2, 2, 0, 'piston[facing=west]');
  e.place(3, 2, 0, 'redstone_block');
  e.ticks(4);
  assert.equal(frames(e).length, 0);
  assert.deepEqual(items(e).map(i => i.getItem().item.name), ['minecraft:item_frame']);
});

test('two frames facing the same way in one cell: the comparator reads neither', () => {
  const { e, frame } = frameSetup();
  e.interactEntity(frame.id, { id: 'stick' });
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 1);
  // a second frame cannot normally be placed there (canCoexist); force one in
  const Type = frame.constructor;
  const other = new Type(e.level, frame.pos, NORTH);
  e.level.addFreshEntity(other);
  other.setItem(other.getFrameItemStack());
  e.ticks(3);
  assert.equal(comparatorOut(e, 0, 1, 2), 0);
});
