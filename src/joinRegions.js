// Joins litematic regions into one that covers all of them. Used to merge
// regions picked in the 3D view and the Step copies of a stacked file.

import { bitsForPalette, create3DBlocks, readPackedId } from './region.js';
import { nbtNum } from './validate.js';

const AXES = ['x', 'y', 'z'];
const AIR = 'minecraft:air';
// Largest joined region, in blocks: past this the browser runs out of memory.
const MAX_VOLUME = 150e6;

export const readVec = (entry, tag) => AXES.map(a => nbtNum(entry.get(tag).get(a)));
export const withNumber = (tag, value) => new tag.constructor(value);
export const copyCompound = c => {
  const out = new deepslate.NbtCompound();
  for (const key of c.keys()) out.set(key, c.get(key));
  return out;
};
const vecCompound = (like, v) => {
  const out = copyCompound(like);
  AXES.forEach((a, i) => out.set(a, withNumber(like.get(a), v[i])));
  return out;
};

export const stateKey = ({ Name, Properties }) =>
  Name + JSON.stringify(Object.entries(Properties ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

// Moves the x/y/z of a tile entity or pending tick.
function shiftCoords(tag, by) {
  const out = copyCompound(tag);
  AXES.forEach((a, i) => { if (tag.get(a)) out.set(a, withNumber(tag.get(a), nbtNum(tag.get(a)) + by[i])); });
  return out;
}

// Moves an entity's Pos. Hanging entities also store the block they are in
// (TileX/Y/Z, or block_pos in newer versions); it moves too when it is
// relative to the region like Pos, which shows by the two being close.
function shiftEntity(tag, by) {
  const pos = tag.get('Pos');
  if (pos?.length !== 3) return tag;
  const at = [0, 1, 2].map(i => nbtNum(pos.get(i)));
  const near = v => v.every((n, i) => Math.abs(n - at[i]) <= 2);
  const shifted = list => new list.constructor([0, 1, 2].map(i => withNumber(list.get(i), nbtNum(list.get(i)) + by[i])));

  const out = copyCompound(tag);
  out.set('Pos', shifted(pos));
  const tileKeys = ['TileX', 'TileY', 'TileZ'];
  const tiles = tileKeys.map(k => tag.get(k));
  if (tiles.every(Boolean) && near(tiles.map(nbtNum))) {
    tileKeys.forEach((k, i) => out.set(k, withNumber(tiles[i], nbtNum(tiles[i]) + by[i])));
  }
  const block = tag.get('block_pos');
  if (block?.length === 3 && near([0, 1, 2].map(i => nbtNum(block.get(i))))) out.set('block_pos', shifted(block));
  return out;
}

/**
 * One region covering every region in `entries` (left untouched), with air in
 * between. Where they overlap the later one's blocks win and its air is
 * ignored, like the 3D view draws them.
 */
export function joinRegions(entries) {
  const parts = entries.map(entry => ({ entry, ...create3DBlocks(entry) }));
  const min = [0, 1, 2].map(i => Math.min(...parts.map(p => p.origin[i])));
  const [w, h, d] = [0, 1, 2].map(i =>
    Math.max(...parts.map(p => p.origin[i] + [p.width, p.height, p.depth][i])) - min[i]);
  if (w * h * d > MAX_VOLUME) throw new Error(`the merged region would be too big (${w} × ${h} × ${d})`);

  const out = copyCompound(parts[0].entry);
  out.set('Position', vecCompound(out.get('Position'), min));
  out.set('Size', vecCompound(out.get('Size'), [w, h, d]));

  // Shared palette, with air first: untouched cells are 0.
  const air = new deepslate.NbtCompound();
  air.set('Name', new deepslate.NbtString(AIR));
  const palette = [air];
  const ids = new Map([[stateKey({ Name: AIR }), 0]]);
  for (const p of parts) {
    const tags = p.entry.get('BlockStatePalette');
    p.map = p.palette.map((state, i) => {
      const key = stateKey(state);
      if (!ids.has(key)) { ids.set(key, palette.length); palette.push(tags.get(i)); }
      return ids.get(key);
    });
  }
  out.set('BlockStatePalette', new deepslate.NbtList(palette));

  const nbits = bitsForPalette(palette.length);
  const mask = 2 ** nbits - 1;
  const words = new Int32Array(Math.ceil((w * h * d * nbits) / 64) * 2);
  const write = (index, id) => {
    const bit = index * nbits;
    const word = Math.floor(bit / 32), off = bit % 32;
    words[word] = (words[word] & ~(mask << off)) | (id << off);
    const rest = 32 - off;
    if (rest < nbits) words[word + 1] = (words[word + 1] & ~(mask >>> rest)) | (id >>> rest);
  };
  const idAt = (p, index) => p.map[readPackedId(p.words, p.nbits, 2 ** p.nbits - 1, index)];
  for (const p of parts) {
    const [ox, oy, oz] = p.origin.map((o, i) => o - min[i]);
    let i = 0;
    for (let y = 0; y < p.height; y++) {
      for (let z = 0; z < p.depth; z++) {
        const row = ((oy + y) * d + oz + z) * w + ox;
        for (let x = 0; x < p.width; x++) {
          const id = idAt(p, i++);
          if (id) write(row + x, id);
        }
      }
    }
  }
  const longs = [];
  for (let k = 0; k < words.length; k += 2) longs.push([words[k + 1], words[k]]);
  out.set('BlockStates', new deepslate.NbtLongArray(longs));

  // Whether a later region put its own block over a cell of parts[from].
  const replaced = (from, pos) => parts.slice(from + 1).some(p => {
    const [x, y, z] = pos.map((v, i) => v - p.origin[i]);
    return x >= 0 && y >= 0 && z >= 0 && x < p.width && y < p.height && z < p.depth &&
      idAt(p, (y * p.depth + z) * p.width + x) !== 0;
  });
  const joinList = (key, convert) => {
    const items = parts.flatMap((p, n) => p.entry.get(key)?.map(tag => convert(tag, p, n)).filter(Boolean) ?? []);
    if (items.length || out.get(key)) out.set(key, new deepslate.NbtList(items));
  };
  // Tile entities and ticks count from the min corner, entities from Position
  // (the corner the region was selected from).
  for (const key of ['TileEntities', 'PendingBlockTicks', 'PendingFluidTicks']) {
    joinList(key, (tag, p, n) => (replaced(n, AXES.map((a, i) => nbtNum(tag.get(a)) + p.origin[i]))
      ? null
      : shiftCoords(tag, p.origin.map((o, i) => o - min[i]))));
  }
  joinList('Entities', (tag, p) => shiftEntity(tag, readVec(p.entry, 'Position').map((o, i) => o - min[i])));
  return out;
}
