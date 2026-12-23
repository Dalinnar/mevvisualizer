// Suggests how to stack a file: looks for regions that repeat in a row and end
// in a different region, and turns them into Steps and Caps for manualStack.js.
// It only suggests; the stacking rules themselves live there.
//
//   1. Fingerprint every region (size + blocks at relative positions).
//   2. Chains: 2+ equal regions touching in a line (A A A), or 2+ equal
//      pairs (A B A B).
//   3. Caps: the nearest region past the end of a chain, lined up with it.
//   4. One direction per axis: the one where most chains have a Cap.
//   5. Only the copy next to the Cap is the Step; the other copies stay as
//      Regions, which is what "Keep existing steps" expects.
//   6. Stack once in memory and check the result.

import { create3DBlocks, readPackedId } from './region.js';
import { readVec, stateKey } from './joinRegions.js';
import { MAX_CAP_GAP, getRegionWorlds, planClusters, stackClusters } from './manualStack.js';

const AXES = ['x', 'y', 'z'];
const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);
// Smaller regions are too likely to match by chance.
const MIN_BLOCKS = 4;
// One cycle placing more copies than this is not a useful suggestion (strides
// with a huge common multiple), and checking it could freeze the page.
const MAX_COPIES = 1000;

const dirName = (axis, dir) => `${dir > 0 ? '+' : '−'}${AXES[axis].toUpperCase()}`;
const quote = names => names.map(n => `"${n}"`).join(', ');
const others = axis => [0, 1, 2].filter(i => i !== axis);
const overlap = (a, b, i) => a.min[i] <= b.max[i] && b.min[i] <= a.max[i];
const linedUp = (a, b, axis) => others(axis).every(i => overlap(a, b, i));
const unionBox = list => ({
  min: [0, 1, 2].map(i => Math.min(...list.map(r => r.min[i]))),
  max: [0, 1, 2].map(i => Math.max(...list.map(r => r.max[i]))),
});

/** Bounds, block count and fingerprint of every region. */
export function analyzeRegions(nbt) {
  const regions = nbt.root.get('Regions');
  const ids = new Map(); // block state -> id shared by every region, 0 = air
  return [...regions.keys()].map(name => {
    const r = create3DBlocks(regions.get(name));
    const map = r.palette.map(state => {
      if (AIR.has(state.Name)) return 0;
      const key = stateKey(state);
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      return ids.get(key);
    });
    const dims = [r.width, r.height, r.depth];
    const mask = 2 ** r.nbits - 1;
    const idAt = index => map[readPackedId(r.words, r.nbits, mask, index)];
    let blocks = 0, h1 = 0x9e3779b9, h2 = 0x85ebca6b;
    for (let i = 0, n = r.width * r.height * r.depth; i < n; i++) {
      const id = idAt(i);
      if (id) blocks++;
      h1 = Math.imul(h1 ^ id, 0x01000193); h1 ^= h1 >>> 15;
      h2 = Math.imul(h2 + id, 0x5bd1e995); h2 ^= h2 >>> 13;
    }
    return {
      name, dims, blocks,
      min: r.origin,
      max: r.origin.map((o, i) => o + dims[i] - 1),
      print: `${dims.join('x')}:${blocks}:${h1 >>> 0}:${h2 >>> 0}`,
      // Block id at a position relative to the min corner.
      at: (x, y, z) => idAt((y * r.depth + z) * r.width + x),
    };
  });
}

// Every chain along `axis`: { axis, stride, periods: [[region], ...] } from
// low to high; each period has two regions for A B A B.
function findChains(all, axis) {
  const regions = all.filter(r => r.blocks >= MIN_BLOCKS);
  const key = (r, shift) => `${r.print}@${r.min.map((m, i) => (i === axis ? m + shift : m)).join()}`;
  const byPlace = new Map(regions.map(r => [key(r, 0), r]));
  const chains = [];
  const walk = (first, stride) => {
    const at = k => first.map(r => byPlace.get(key(r, k * stride)));
    if (at(-1).every(Boolean)) return; // not the start
    const periods = [];
    for (let p = at(0); p.every(Boolean); p = at(periods.length)) periods.push(p);
    if (periods.length > 1) chains.push({ axis, stride, periods, members: new Set(periods.flat()) });
  };
  for (const a of regions) {
    walk([a], a.dims[axis]);
    for (const b of regions) {
      if (b.min[axis] === a.max[axis] + 1 && b.print !== a.print && linedUp(a, b, axis)) {
        walk([a, b], a.dims[axis] + b.dims[axis]);
      }
    }
  }
  return chains;
}

// The regions right past the end of a chain, or null. Several only when they
// are at the same distance, side by side.
function findCaps(all, chains, chain, dir) {
  const { axis, periods } = chain;
  const steps = periods[dir > 0 ? periods.length - 1 : 0];
  const end = steps[dir > 0 ? steps.length - 1 : 0];
  const found = all
    .filter(r => r.blocks && !chain.members.has(r) && linedUp(r, end, axis))
    .map(r => ({ r, gap: dir > 0 ? r.min[axis] - end.max[axis] - 1 : end.min[axis] - r.max[axis] - 1 }))
    .filter(c => c.gap >= 0 && c.gap <= MAX_CAP_GAP);
  const gap = Math.min(...found.map(c => c.gap));
  const caps = found.filter(c => c.gap === gap).map(c => c.r);
  // Something that repeats along the same line is not an end piece.
  if (!caps.length || caps.some(c => chains.some(o => o.members.has(c)))) return null;
  return { chain, dir, steps, caps, gap };
}

const shares = (chain, used) => [...chain.members].some(r => used.has(r));

// The arms of one axis in one direction. The phases of A B A B A overlap
// (A B / B A), so a region goes to the longest chain that has a Cap.
function armsFor(all, chains, dir) {
  const used = new Set();
  return chains
    .map(c => findCaps(all, chains, c, dir)).filter(Boolean)
    .sort((a, b) => b.chain.periods.length - a.chain.periods.length)
    .filter(arm => {
      if (shares(arm.chain, used)) return false;
      arm.chain.members.forEach(r => used.add(r));
      return true;
    });
}

/**
 * @param {ReturnType<typeof analyzeRegions>} all
 * @param {() => any} parse returns a fresh parse of the same file (stacking mutates it)
 * @param {{ flip?: boolean }} [options] flip: grow the other way where that is possible
 * @returns {{
 *   found: boolean,      whether there is anything to suggest
 *   ok: boolean,         whether the suggestion passed every check
 *   clusters: { regions: { name: string, role: string }[] }[],
 *   arms: { steps: string[], caps: string[], axis: string, dir: number, stride: number }[],
 *   growth: Record<string, number>,   blocks added per cycle, by axis
 *   size: number[], newSize: number[], whole file now and with one cycle
 *   canFlip: boolean, problems: string[], warnings: string[] }}
 */
export function suggestStacking(all, parse, { flip = false } = {}) {
  const warnings = [];
  const options = [0, 1, 2].map(axis => {
    const chains = findChains(all, axis);
    const plus = armsFor(all, chains, 1), minus = armsFor(all, chains, -1);
    const positive = plus.length >= minus.length;
    const [best, other] = positive ? [plus, minus] : [minus, plus];
    const flipped = flip && other.length > 0;
    return { axis, chains, arms: flipped ? other : best, dir: positive !== flipped ? 1 : -1, canFlip: other.length > 0 };
  });

  // A grid of equal regions repeats along several axes; its regions go to the
  // axis with the most arms, then the most copies.
  const copies = o => o.arms.reduce((n, a) => n + a.chain.periods.length, 0);
  options.sort((a, b) => b.arms.length - a.arms.length || copies(b) - copies(a));
  const used = new Set();
  const arms = [];
  for (const o of options) {
    o.arms = o.arms.filter(a => !shares(a.chain, used) && !a.caps.some(c => used.has(c)));
    for (const a of o.arms) [...a.chain.members, ...a.caps].forEach(r => used.add(r));
    arms.push(...o.arms);
  }
  const reported = new Set(used);
  for (const o of options) {
    for (const chain of [...o.chains].sort((a, b) => b.members.size - a.members.size)) {
      if (shares(chain, reported)) continue;
      chain.members.forEach(r => reported.add(r));
      const side = o.arms.length ? ` on the ${dirName(o.axis, o.dir)} side` : '';
      warnings.push(`${quote([...chain.members].map(r => r.name))} repeat along ${AXES[o.axis].toUpperCase()} but have no end piece${side}, so they stay in place`);
    }
  }

  const whole = unionBox(all);
  const size = whole.max.map((m, i) => m - whole.min[i] + 1);
  const result = {
    found: arms.length > 0, ok: false, clusters: [], growth: {}, size, newSize: size,
    canFlip: options.some(o => o.arms.length && o.canFlip), problems: [], warnings,
    arms: arms.map(a => ({
      steps: a.steps.map(r => r.name), caps: a.caps.map(r => r.name),
      axis: AXES[a.chain.axis], dir: a.dir, stride: a.chain.stride,
    })),
  };
  if (!arms.length) return result;

  const roles = new Map();
  for (const a of arms) {
    a.steps.forEach(r => roles.set(r.name, 'step'));
    a.caps.forEach(r => roles.set(r.name, 'cap'));
  }
  result.clusters = [{ regions: all.map(r => ({ name: r.name, role: roles.get(r.name) ?? 'region' })) }];
  check(all, parse(), arms, result);
  result.ok = !result.problems.length;
  return result;
}

// Stacks one cycle and fills in growth, newSize, problems and warnings.
function check(all, nbt, arms, result) {
  const { problems, warnings, growth } = result;
  const [plan] = planClusters(getRegionWorlds(nbt), result.clusters, 1, 0, true);
  if (!plan.ok) { problems.push(plan.error); return; }

  const planned = new Map(plan.arms.flatMap(p => p.steps.map(s => [s, p])));
  for (const { chain, dir, steps, caps } of arms) {
    const p = planned.get(steps[0].name);
    const same = p.axis === AXES[chain.axis] && p.dir === dir && p.stride === chain.stride &&
      steps.every(s => planned.get(s.name) === p) && caps.every(c => p.caps.includes(c.name));
    if (!same) problems.push(`Step ${quote(steps.map(r => r.name))} and Cap ${quote(caps.map(r => r.name))} can't be told apart from another row`);
  }
  for (const p of plan.arms) {
    if (growth[p.axis] !== undefined && growth[p.axis] !== p.growth) {
      problems.push(`The rows along ${p.axis.toUpperCase()} don't grow by the same amount`);
    }
    growth[p.axis] = p.growth;
  }
  const count = plan.arms.reduce((n, p) => n + p.steps.length * p.count, 0);
  if (count > MAX_COPIES) problems.push(`One cycle would place ${count} Step copies: the step sizes only line up every ${Math.max(...Object.values(growth))} blocks`);
  if (problems.length) return;

  // Where everything ends up. `source` has the blocks and the old position.
  const byName = new Map(all.map(r => [r.name, r]));
  const { nbt: stacked, sources, stepGroups } = stackClusters(nbt, [plan]);
  const regions = stacked.root.get('Regions');
  const placed = new Map([...regions.keys()].map(name => {
    const source = byName.get(sources[name] ?? name);
    const sign = readVec(regions.get(name), 'Size');
    const min = readVec(regions.get(name), 'Position').map((p, i) => (sign[i] < 0 ? p + sign[i] + 1 : p));
    const move = min.map((m, i) => m - source.min[i]);
    return [name, { name, source, min, max: min.map((m, i) => m + source.dims[i] - 1), move, moved: move.some(Boolean) }];
  }));
  const whole = unionBox([...placed.values()]);
  result.newSize = whole.max.map((m, i) => m - whole.min[i] + 1);

  for (const { chain, dir, steps, caps, gap } of arms) {
    const group = stepGroups.find(g => g.names.includes(steps[0].name));
    const mine = group.names.map(n => placed.get(n)).filter(p => steps.includes(p.source));
    const box = unionBox(mine), i = chain.axis;
    for (const c of caps) {
      const cap = placed.get(c.name);
      const now = dir > 0 ? cap.min[i] - box.max[i] - 1 : box.min[i] - cap.max[i] - 1;
      if (now !== gap) problems.push(`The gap between Step ${quote(steps.map(r => r.name))} and Cap "${c.name}" changes from ${gap} to ${now}`);
    }
  }

  // Only pairs that moved relative to each other can clash in a new way.
  const list = [...placed.values()];
  const clashes = new Set(), inPath = new Set();
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.move.every((m, k) => m === b.move[k])) continue;
      if (![0, 1, 2].every(k => overlap(a, b, k))) continue;
      const { different, blocksOfA, blocksOfB } = compareOverlap(a, b);
      if (!a.moved && blocksOfA) inPath.add(a.name);
      else if (!b.moved && blocksOfB) inPath.add(b.name);
      else if (different) clashes.add(`"${a.source.name}" and "${b.source.name}"`);
    }
  }
  if (inPath.size) problems.push(`${quote([...inPath])} ${inPath.size > 1 ? 'are' : 'is'} in the way of the new copies. If ${inPath.size > 1 ? 'they are' : 'it is'} part of an end piece, merge it with the Cap (M) and save the region edits first`);
  if (clashes.size) problems.push(`Different blocks would end up in the same place: ${[...clashes].slice(0, 3).join('; ')}${clashes.size > 3 ? `; and ${clashes.size - 3} more` : ''}`);

  for (const text of plan.warnings) {
    if (![...inPath].some(n => text.includes(`"${n}"`))) warnings.push(`${text}: more cycles can run into it`);
  }
}

// What two placed regions have where they overlap.
function compareOverlap(a, b) {
  const lo = a.min.map((m, i) => Math.max(m, b.min[i]));
  const hi = a.max.map((m, i) => Math.min(m, b.max[i]));
  const out = { different: false, blocksOfA: false, blocksOfB: false };
  for (let y = lo[1]; y <= hi[1]; y++) {
    for (let z = lo[2]; z <= hi[2]; z++) {
      for (let x = lo[0]; x <= hi[0]; x++) {
        const p = a.source.at(x - a.min[0], y - a.min[1], z - a.min[2]);
        const q = b.source.at(x - b.min[0], y - b.min[1], z - b.min[2]);
        if (p) out.blocksOfA = true;
        if (q) out.blocksOfB = true;
        if (p && q && p !== q) return { different: true, blocksOfA: true, blocksOfB: true };
      }
    }
  }
  return out;
}

/** "4 arms, strides 6 and 10, grows 30 per cycle along +X (52 → 82)" */
export function describeSuggestion({ arms, growth, size, newSize }) {
  const strides = [...new Set(arms.map(a => a.stride))].sort((a, b) => a - b);
  const listed = strides.length > 1 ? `${strides.slice(0, -1).join(', ')} and ${strides.at(-1)}` : strides[0];
  const grows = Object.entries(growth).map(([axis, by]) => {
    const i = AXES.indexOf(axis);
    const change = size[i] !== newSize[i] ? ` (${size[i]} → ${newSize[i]})` : '';
    return `${by} per cycle along ${dirName(i, arms.find(a => a.axis === axis).dir)}${change}`;
  });
  return `${arms.length} arm${arms.length > 1 ? 's' : ''}, stride${strides.length > 1 ? 's' : ''} ${listed}` +
    (grows.length ? `, grows ${grows.join(' and ')}` : '');
}
