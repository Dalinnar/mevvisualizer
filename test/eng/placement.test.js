import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, get } from './helpers.js';
import { UP, DOWN, NORTH, EAST, WEST } from '../../src/eng/core/Direction.js';

const s = (e, x, y, z) => e.getStateString(x, y, z).replace('minecraft:', '');
const lookEast = [1, -0.3, 0], lookDown = [0.1, -1, 0.2];

test('placing on top of a block puts the item above it', () => {
  const e = makeEngine();
  assert.deepEqual(e.placeItem(0, 0, 0, UP, 'redstone', lookDown), { x: 0, y: 1, z: 0 });
  assert.match(s(e, 0, 1, 0), /^redstone_wire\[/);
});

test('repeater/comparator face away from the player; observer looks where the player looks', () => {
  const e = makeEngine();
  e.placeItem(0, 0, 0, UP, 'repeater', lookEast);
  assert.equal(get(e, 0, 1, 0, 'facing'), WEST, 'input on the player side (facing points at the input)');
  e.placeItem(1, 0, 0, UP, 'observer', lookEast);
  assert.equal(get(e, 1, 1, 0, 'facing'), EAST);
  e.placeItem(2, 0, 0, UP, 'piston', lookEast);
  assert.equal(get(e, 2, 1, 0, 'facing'), WEST, 'piston faces the player');
});

test('torches: standing on top, wall torch on a side', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'stone');
  e.placeItem(0, 1, 0, UP, 'redstone_torch', lookDown);
  assert.match(s(e, 0, 2, 0), /^redstone_torch\[/);
  e.placeItem(0, 1, 0, EAST, 'redstone_torch', [-1, 0, 0]);
  assert.equal(s(e, 1, 1, 0), 'redstone_wall_torch[facing=east,lit=true]');
});

test('levers attach to the clicked face', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'stone');
  e.placeItem(0, 1, 0, NORTH, 'lever', [0, 0, 1]);
  assert.equal(get(e, 0, 1, -1, 'face'), 'wall');
  assert.equal(get(e, 0, 1, -1, 'facing'), NORTH);
  e.placeItem(0, 1, 0, UP, 'lever', lookEast);
  assert.equal(get(e, 0, 2, 0, 'face'), 'floor');
});

test('dust needs support; items without a block cannot be placed', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'stone');
  assert.equal(e.placeItem(0, 1, 0, DOWN, 'redstone', [0, 1, 0]), null, 'no dust hanging under a block');
  assert.equal(e.placeItem(0, 0, 0, UP, 'ender_pearl', lookDown), null);
});

test('hopper points into the block it was placed against', () => {
  const e = makeEngine();
  e.setRaw(0, 1, 0, 'chest');
  e.placeItem(0, 1, 0, EAST, 'hopper', [-1, 0, 0]);
  assert.equal(get(e, 1, 1, 0, 'facing'), WEST);
  e.placeItem(5, 0, 5, UP, 'hopper', lookDown);
  assert.equal(get(e, 5, 1, 5, 'facing'), DOWN);
});

test('pick block gives the item', () => {
  const e = makeEngine();
  e.place(0, 1, 0, 'redstone_wire');
  e.setRaw(1, 1, 1, 'stone');
  e.place(2, 1, 1, 'redstone_wall_torch[facing=east]', { raw: true }); // on the stone's east face
  assert.equal(e.itemForBlock(0, 1, 0), 'minecraft:redstone');
  assert.equal(e.itemForBlock(2, 1, 1), 'minecraft:redstone_torch');
  assert.equal(e.itemForBlock(0, 0, 0), 'minecraft:stone');
});

test('previewPlacement shows what placeItem would place, without changing anything', () => {
  const cases = [
    [0, 0, 0, UP, 'repeater', lookEast],
    [0, 0, 0, UP, 'redstone', lookDown],
    [0, 0, 0, UP, 'observer', lookEast],
    [0, 0, 0, UP, 'oak_slab', lookDown, [0.5, 1, 0.5]],
  ];
  for (const [x, y, z, face, item, look, click] of cases) {
    const e = makeEngine();
    const preview = e.previewPlacement(x, y, z, face, item, look, click);
    assert.ok(preview, item);
    assert.equal(e.drainChanges().length, 0, `${item}: the preview changes no block`);
    const at = e.placeItem(x, y, z, face, item, look, click);
    assert.deepEqual([preview.x, preview.y, preview.z], [at.x, at.y, at.z], item);
    assert.equal(preview.state, e.getState(at.x, at.y, at.z), item);
  }
});

test('previewPlacement: nothing for non-block items, clicks that use the block, or unsupported spots', () => {
  const e = makeEngine();
  assert.equal(e.previewPlacement(0, 0, 0, UP, 'stick', lookDown), null);
  e.place(1, 1, 0, 'lever[face=floor,facing=north,powered=false]');
  assert.equal(e.previewPlacement(1, 1, 0, UP, 'stone', lookDown), null, 'a right click flips the lever');
  assert.ok(e.previewPlacement(1, 1, 0, UP, 'stone', lookDown, null, { sneaking: true }), 'sneaking places against it');
  e.place(2, 1, 0, 'glass');
  assert.equal(e.previewPlacement(2, 1, 0, UP, 'redstone_torch', lookDown)?.state, e.state('redstone_torch'));
  assert.equal(e.previewPlacement(0, 0, 3, DOWN, 'redstone', [0, 1, 0]), null, 'dust under the floor cannot survive');
});
