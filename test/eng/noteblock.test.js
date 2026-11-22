// Note block as an update source: clicking it changes its state (observer
// pulse) and updates its neighbors (BUD trigger).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get, ticksUntil } from './helpers.js';

test('clicking a note block cycles the note and fires an observer watching it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'note_block');
  e.place(1, 1, 0, 'observer[facing=west]'); // watches the note block
  e.place(2, 1, 0, 'redstone_lamp');
  e.ticks(5);
  assert.ok(e.isUsable(0, 1, 0));
  assert.equal(get(e, 0, 1, 0, 'note'), 0);
  e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'note'), 1);
  assert.equal(ticksUntil(e, () => get(e, 1, 1, 0, 'powered')), 2, 'observer fires 2 gt later');
  assert.equal(get(e, 2, 1, 0, 'lit'), true);
  assert.equal(ticksUntil(e, () => !get(e, 1, 1, 0, 'powered')), 2, '2 gt pulse');
});

test('note 24 wraps to 0', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'note_block');
  for (let i = 0; i < 24; i++) e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'note'), 24);
  e.use(0, 1, 0);
  assert.equal(get(e, 0, 1, 0, 'note'), 0);
});

test('clicking a note block updates a budded (QC-powered) piston next to it', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'piston[facing=up]');
  e.place(1, 2, 0, 'redstone_block'); // QC power, but no update reaches the piston
  e.ticks(3);
  assert.equal(get(e, 0, 1, 0, 'extended'), false, 'budded');
  e.place(-1, 1, 0, 'note_block');
  e.ticks(3);
  // placing the note block itself is an update: re-bud the piston for the click test
  assert.equal(get(e, 0, 1, 0, 'extended'), true, 'placing the note block updates it');

  const f = makeEngine();
  f.place(-1, 1, 0, 'note_block');
  f.place(0, 1, 0, 'piston[facing=up]');
  f.place(1, 2, 0, 'redstone_block');
  f.ticks(3);
  assert.equal(get(f, 0, 1, 0, 'extended'), false, 'budded');
  f.use(-1, 1, 0); // click: setBlockAndUpdate -> neighbor update
  f.ticks(3);
  assert.equal(get(f, 0, 1, 0, 'extended'), true, 'the click updates the budded piston');
});

test('the instrument follows the block below, and that change is observable', () => {
  const e = makeEngine();
  e.place(0, 2, 0, 'note_block');
  assert.equal(get(e, 0, 2, 0, 'instrument'), 'harp'); // air below
  e.place(0, 1, 0, 'stone');
  assert.equal(get(e, 0, 2, 0, 'instrument'), 'basedrum');
  e.place(1, 2, 0, 'observer[facing=west]');
  e.ticks(5);
  e.destroy(0, 1, 0);
  e.place(0, 1, 0, 'gold_block');
  assert.equal(get(e, 0, 2, 0, 'instrument'), 'bell');
  assert.equal(ticksUntil(e, () => get(e, 1, 2, 0, 'powered')), 2, 'observer saw the instrument change');
});
