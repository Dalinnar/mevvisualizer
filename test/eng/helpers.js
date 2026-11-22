import { readFileSync } from 'node:fs';
import { Engine } from '../../src/eng/Engine.js';

const data = JSON.parse(readFileSync(new URL('../../src/eng/data/blocks.json', import.meta.url), 'utf8'));

/** Fresh engine with a stone floor at y=0 over [x0,x1] x [z0,z1]. */
export function makeEngine({ floor = [-8, 8, -8, 8] } = {}) {
  const e = Engine.fromData(data);
  const [x0, x1, z0, z1] = floor;
  const stone = e.state('stone');
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) e.setRaw(x, 0, z, stone);
  return e;
}

export const get = (e, x, y, z, prop) => e.registry.getValue(e.getState(x, y, z), prop);

/** Ticks until predicate() is true; returns how many ticks it took (or -1). */
export function ticksUntil(e, predicate, max = 200) {
  for (let i = 1; i <= max; i++) {
    e.tick();
    if (predicate()) return i;
  }
  return -1;
}
