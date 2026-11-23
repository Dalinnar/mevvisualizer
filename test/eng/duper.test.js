// Regression: a slime TNT duper with a minecart riding on it (user schematic "duper test 2").
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from './fixtures/duperTest2.js';

test('the cart rides the duper back and forth instead of flying off (moving blocks count as large shapes)', () => {
  const e = build();
  const [cart] = [...e.level.entities.all()];
  e.ticks(3);
  e.use(1, 3, 0); // start the machine
  for (let t = 0; t < 60; t++) {
    e.tick();
    assert.ok(cart.z > 3 && cart.z < 5 && cart.y >= 2 - 1e-9, `tick ${t}: cart at ${cart.z} ${cart.y}`);
  }
});
