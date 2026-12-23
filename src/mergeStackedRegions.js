// Joins the Step copies of a stacked litematic into one region per Step, so
// the saved file doesn't carry a sub-region for every repetition.
//
// Regions are joined when they belong to the same row of Steps (a "step
// group" from stackClusters), hold the same blocks and are lined up. Block
// entities, entities and pending ticks of every copy are kept as they are.
// Air is filled in between copies that don't touch, but only where no other
// region sits: in a row like A B A B the copies stay separate, since a region
// spanning them would cover its neighbours with air.

import { bitsForPalette, create3DBlocks, readPackedId } from './region.js';
import { nbtNum } from './validate.js';

const AXES = ['x', 'y', 'z'];
const AIR = 'minecraft:air';

const readVec = (entry, tag) => AXES.map(a => nbtNum(entry.get(tag).get(a)));
const copyCompound = c => {
  const out = new deepslate.NbtCompound();
  for (const key of c.keys()) out.set(key, c.get(key));
  return out;
};
const withNumber = (tag, value) => new tag.constructor(value);
const vecCompound = (like, v) => {
  const out = copyCompound(like);
  AXES.forEach((a, i) => out.set(a, withNumber(like.get(a), v[i])));
  return out;
};

function readPart(name, entry) {
  const r = create3DBlocks(entry);
  const dims = [r.width, r.height, r.depth];
  return {
    name, entry, dims,
    palette: r.palette, words: r.words, nbits: r.nbits,
    size: readVec(entry, 'Size'),
    pos: readVec(entry, 'Position'),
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

// Moves the x/y/z of a tile entity or pending tick.
function shiftCoords(tag, axis, by) {
  const key = AXES[axis];
  if (!by || !tag.get(key)) return tag;
  const out = copyCompound(tag);
  out.set(key, withNumber(tag.get(key), nbtNum(tag.get(key)) + by));
  return out;
}

// Moves an entity's Pos. Hanging entities also store the block they are in
// (TileX/Y/Z, or block_pos in newer versions); it moves too when it is
// relative to the region like Pos, which shows by the two being close.
function shiftEntity(tag, axis, by) {
  const pos = tag.get('Pos');
  if (!by || !pos || pos.length !== 3) return tag;
  const at = nbtNum(pos.get(axis));
  const shifted = list => new list.constructor(
    [0, 1, 2].map(i => (i === axis ? withNumber(list.get(i), nbtNum(list.get(i)) + by) : list.get(i))));
  const near = v => Math.abs(v - at) <= 2;

  const out = copyCompound(tag);
  out.set('Pos', shifted(pos));
  const tileKey = `Tile${AXES[axis].toUpperCase()}`;
  const tile = tag.get(tileKey);
  if (tile && near(nbtNum(tile))) out.set(tileKey, withNumber(tile, nbtNum(tile) + by));
  const block = tag.get('block_pos');
  if (block?.length === 3 && near(nbtNum(block.get(axis)))) out.set('block_pos', shifted(block));
  return out;
}

// One region covering `parts` (identical, sorted along `axis`).
function joinParts(parts, axis) {
  const first = parts[0], last = parts[parts.length - 1];
  const length = last.max[axis] - first.min[axis] + 1;
  const out = copyCompound(first.entry);

  // Position is the corner the region was selected from: with a negative Size
  // that is the max corner, so it comes from the last part.
  const corner = first.size[axis] < 0 ? last : first;
  const size = [...first.size];
  size[axis] = Math.sign(size[axis]) * length;
  out.set('Position', vecCompound(first.entry.get('Position'), corner.pos));
  out.set('Size', vecCompound(first.entry.get('Size'), size));

  // Blocks
  const paletteTag = first.entry.get('BlockStatePalette');
  const paletteItems = Array.from({ length: paletteTag.length }, (_, i) => paletteTag.get(i));
  const hasGaps = length !== parts.length * first.dims[axis];
  let airId = first.palette.findIndex(p => p.Name === AIR);
  if (hasGaps && airId < 0) {
    airId = paletteItems.length;
    const air = new deepslate.NbtCompound();
    air.set('Name', new deepslate.NbtString(AIR));
    paletteItems.push(air);
    out.set('BlockStatePalette', new deepslate.NbtList(paletteItems));
  }
  const nbits = bitsForPalette(paletteItems.length);
  const dims = [...first.dims];
  dims[axis] = length;
  const [w, h, d] = dims;
  const words = new Int32Array(Math.ceil((w * h * d * nbits) / 64) * 2);
  const write = (index, id) => {
    const bit = index * nbits;
    const word = Math.floor(bit / 32), off = bit % 32;
    words[word] |= id << off;
    if (off + nbits > 32) words[word + 1] |= id >>> (32 - off);
  };

  const stride = [1, w * d, w]; // index step per x / y / z
  const starts = parts.map(p => (p.min[axis] - first.min[axis]) * stride[axis]);
  const [pw, ph, pd] = first.dims;
  const mask = 2 ** first.nbits - 1;
  let i = 0;
  for (let y = 0; y < ph; y++) {
    for (let z = 0; z < pd; z++) {
      for (let x = 0; x < pw; x++) {
        const id = readPackedId(first.words, first.nbits, mask, i++);
        if (!id) continue; // already 0
        const at = y * stride[1] + z * stride[2] + x;
        for (const s of starts) write(at + s, id);
      }
    }
  }
  if (hasGaps && airId > 0) {
    const covered = new Uint8Array(length);
    for (const p of parts) covered.fill(1, p.min[axis] - first.min[axis], p.max[axis] - first.min[axis] + 1);
    i = 0;
    for (let y = 0; y < h; y++) {
      for (let z = 0; z < d; z++) {
        for (let x = 0; x < w; x++, i++) if (!covered[[x, y, z][axis]]) write(i, airId);
      }
    }
  }
  const longs = [];
  for (let k = 0; k < words.length; k += 2) longs.push([words[k + 1], words[k]]);
  out.set('BlockStates', new deepslate.NbtLongArray(longs));

  // Everything placed inside the region. Tile entities and ticks count from
  // the min corner, entities from Position.
  const joinList = (key, shift) => {
    const items = parts.flatMap(p => {
      const list = p.entry.get(key);
      return list ? list.map(tag => shift(tag, p)) : [];
    });
    if (items.length) out.set(key, new deepslate.NbtList(items));
  };
  for (const key of ['TileEntities', 'PendingBlockTicks', 'PendingFluidTicks']) {
    joinList(key, (tag, p) => shiftCoords(tag, axis, p.min[axis] - first.min[axis]));
  }
  joinList('Entities', (tag, p) => shiftEntity(tag, axis, p.pos[axis] - corner.pos[axis]));
  return out;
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
        joined.set(keep, joinParts(run, axis));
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
