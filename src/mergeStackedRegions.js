// Joins the Step copies of a stacked litematic into one region per Step, so
// the saved file doesn't carry a sub-region for every repetition.
//
// Regions are joined when they belong to the same row of Steps (a "step
// group" from stackClusters), hold the same blocks and are lined up. Block
// entities, entities and pending ticks of every copy are kept as they are.
// Air is filled in between copies that don't touch, but only where no other
// region sits: in a row like A B A B the copies stay separate, since a region
// spanning them would cover its neighbours with air.

import { create3DBlocks } from './region.js';
import { copyCompound, joinRegions, readVec, withNumber } from './joinRegions.js';

const AXES = ['x', 'y', 'z'];

function readPart(name, entry) {
  const r = create3DBlocks(entry);
  const dims = [r.width, r.height, r.depth];
  return {
    name, entry,
    palette: r.palette, words: r.words,
    size: readVec(entry, 'Size'),
    min: r.origin,
    max: r.origin.map((o, i) => o + dims[i] - 1),
  };
}

// Same blocks, same size (and selection direction) and lined up along `axis`.
function sameStep(a, b, axis) {
  return a.size.every((s, i) => s === b.size[i]) &&
    a.min.every((m, i) => i === axis || m === b.min[i]) &&
    a.words.length === b.words.length &&
    JSON.stringify(a.palette) === JSON.stringify(b.palette) &&
    a.words.every((w, i) => w === b.words[i]);
}

// Whether any region other than a and b reaches into the space between them.
function gapTaken(a, b, axis, boxes) {
  return boxes.some(o => o.name !== a.name && o.name !== b.name &&
    [0, 1, 2].every(i => (i === axis
      ? o.min[i] < b.min[i] && o.max[i] > a.max[i]
      : o.min[i] <= a.max[i] && o.max[i] >= a.min[i])));
}

/**
 * @param {any} nbt parsed NbtFile (left untouched)
 * @param {{ axis: 'x'|'y'|'z', stride: number, names: string[] }[]} stepGroups
 *   rows of Step regions, from stackClusters
 * @returns {any} a new NbtFile with the Step copies joined
 */
export function mergeStackedRegions(nbt, stepGroups) {
  const regions = nbt.root.get('Regions');
  const boxes = [...regions.keys()].map(name => {
    const entry = regions.get(name);
    const size = readVec(entry, 'Size');
    const min = readVec(entry, 'Position').map((p, i) => (size[i] < 0 ? p + size[i] + 1 : p));
    return { name, min, max: min.map((m, i) => m + Math.abs(size[i]) - 1) };
  });

  const joined = new Map();  // name kept -> joined region
  const dropped = new Set(); // names that went into another region
  for (const group of stepGroups) {
    const axis = AXES.indexOf(group.axis);
    const kinds = [];
    // Regions can have been deleted on screen since stacking.
    for (const name of group.names.filter(n => regions.has(n))) {
      const part = readPart(name, regions.get(name));
      const kind = kinds.find(k => sameStep(k[0], part, axis));
      if (kind) kind.push(part); else kinds.push([part]);
    }

    for (const kind of kinds) {
      const order = kind.map(p => p.name); // original Step first
      kind.sort((a, b) => a.min[axis] - b.min[axis]);
      const runs = [];
      for (const part of kind) {
        const run = runs[runs.length - 1];
        const prev = run?.[run.length - 1];
        const gap = prev ? part.min[axis] - prev.max[axis] - 1 : -1;
        const fits = gap === 0 || (gap > 0 && gap < group.stride && !gapTaken(prev, part, axis, boxes));
        if (fits) run.push(part); else runs.push([part]);
      }
      for (const run of runs.filter(r => r.length > 1)) {
        const names = run.map(p => p.name);
        const keep = order.find(n => names.includes(n));
        joined.set(keep, joinRegions(run.map(p => p.entry)));
        names.filter(n => n !== keep).forEach(n => dropped.add(n));
      }
    }
  }

  const outRegions = new deepslate.NbtCompound();
  for (const name of regions.keys()) {
    if (!dropped.has(name)) outRegions.set(name, joined.get(name) ?? regions.get(name));
  }
  const root = copyCompound(nbt.root);
  root.set('Regions', outRegions);
  const meta = root.get('Metadata');
  if (meta?.get('RegionCount')) {
    const outMeta = copyCompound(meta);
    outMeta.set('RegionCount', withNumber(meta.get('RegionCount'), [...outRegions.keys()].length));
    root.set('Metadata', outMeta);
  }
  return new deepslate.NbtFile(nbt.name, root, nbt.compression, nbt.littleEndian, nbt.bedrockHeader);
}
