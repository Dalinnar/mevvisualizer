// Joins several litematics into one with a region per source region.
//
// The first file is the base: its regions, metadata and file settings are
// kept. Every other file's regions are moved as a group so that file sits
// next to what is already there along +X (`gap` empty blocks in between),
// with its bottom and north edges lined up with the base. Region contents
// (palette, block states, block entities, entities, pending ticks) are
// relative to the region, so only Position changes. A region whose name is
// taken gets the file's name added ("Main (farm2)", then "Main (farm2) 2").
//
// Metadata: RegionCount, TotalBlocks and TotalVolume are summed,
// EnclosingSize is recomputed, Name joins the names.

import { localToWorld, nbtNum, cloneRegionWithPosition } from './validate.js';

const vec = (entry, tag) => {
  const v = entry.get(tag);
  return { x: nbtNum(v.get('x')), y: nbtNum(v.get('y')), z: nbtNum(v.get('z')) };
};

function setNum(compound, key, val) {
  const node = compound?.get(key);
  if (!node) return;
  node.value !== undefined ? (node.value = val) : compound.set(key, val);
}

function readNum(compound, key) {
  const node = compound?.get(key);
  return node ? nbtNum(node) : 0;
}

function readStr(compound, key) {
  const t = compound?.get(key);
  return (t?.getAsString?.() ?? t?.value ?? '').toString().trim();
}

/** World bounds of a set of region entries (min/max inclusive), or null if there are none. */
export function regionsBounds(entries) {
  let b = null;
  for (const entry of entries) {
    const { bounds: r } = localToWorld(vec(entry, 'Position'), vec(entry, 'Size'));
    if (!b) { b = { ...r }; continue; }
    b.minX = Math.min(b.minX, r.minX); b.maxX = Math.max(b.maxX, r.maxX);
    b.minY = Math.min(b.minY, r.minY); b.maxY = Math.max(b.maxY, r.maxY);
    b.minZ = Math.min(b.minZ, r.minZ); b.maxZ = Math.max(b.maxZ, r.maxZ);
  }
  return b;
}

const entriesOf = root => {
  const regions = root.get('Regions');
  return [...regions.keys()].map(name => [name, regions.get(name)]);
};

/**
 * @param {{ nbt: any, name: string }[]} files parsed NbtFiles with their file names (without extension)
 * @param {{ gap?: number }} [options]
 * @returns {{ nbt: any, warnings: string[], renamed: Record<string, string> }} the base NbtFile, mutated
 */
export function mergeLitematics(files, { gap = 1 } = {}) {
  if (!files.length) throw new Error('nothing to merge');
  const warnings = [];
  const renamed = {};
  const base = files[0].nbt;
  const root = base.root || base;
  const regions = root.get('Regions');
  const meta = root.get('Metadata');
  const baseVersion = readNum(root, 'MinecraftDataVersion');

  let bounds = regionsBounds(entriesOf(root).map(([, e]) => e));
  if (!bounds) throw new Error(`${files[0].name} has no regions`);
  let totalBlocks = readNum(meta, 'TotalBlocks');
  let totalVolume = readNum(meta, 'TotalVolume');
  const names = [readStr(meta, 'Name') || files[0].name];

  for (const { nbt, name: fileName } of files.slice(1)) {
    const other = nbt.root || nbt;
    const entries = entriesOf(other);
    const b = regionsBounds(entries.map(([, e]) => e));
    if (!b) { warnings.push(`${fileName} has no regions; skipped`); continue; }

    const version = readNum(other, 'MinecraftDataVersion');
    if (version && baseVersion && version !== baseVersion) {
      warnings.push(`${fileName} is from data version ${version}, the result keeps ${baseVersion} (${files[0].name})`);
    }

    const dx = bounds.maxX + 1 + gap - b.minX;
    const dy = bounds.minY - b.minY;
    const dz = bounds.minZ - b.minZ;
    for (const [regionName, entry] of entries) {
      let newName = regionName;
      if (regions.has(newName)) {
        newName = `${regionName} (${fileName})`;
        for (let n = 2; regions.has(newName); n++) newName = `${regionName} (${fileName}) ${n}`;
        renamed[`${fileName}/${regionName}`] = newName;
      }
      const pos = vec(entry, 'Position');
      regions.set(newName, cloneRegionWithPosition(entry, { x: pos.x + dx, y: pos.y + dy, z: pos.z + dz }));
    }

    const placed = { minX: b.minX + dx, maxX: b.maxX + dx, minY: b.minY + dy, maxY: b.maxY + dy, minZ: b.minZ + dz, maxZ: b.maxZ + dz };
    bounds = {
      minX: Math.min(bounds.minX, placed.minX), maxX: Math.max(bounds.maxX, placed.maxX),
      minY: Math.min(bounds.minY, placed.minY), maxY: Math.max(bounds.maxY, placed.maxY),
      minZ: Math.min(bounds.minZ, placed.minZ), maxZ: Math.max(bounds.maxZ, placed.maxZ),
    };
    const otherMeta = other.get('Metadata');
    totalBlocks += readNum(otherMeta, 'TotalBlocks');
    totalVolume += readNum(otherMeta, 'TotalVolume');
    names.push(readStr(otherMeta, 'Name') || fileName);
  }

  const enclosing = meta.get('EnclosingSize');
  setNum(enclosing, 'x', bounds.maxX - bounds.minX + 1);
  setNum(enclosing, 'y', bounds.maxY - bounds.minY + 1);
  setNum(enclosing, 'z', bounds.maxZ - bounds.minZ + 1);
  setNum(meta, 'RegionCount', [...regions.keys()].length);
  setNum(meta, 'TotalBlocks', totalBlocks);
  setNum(meta, 'TotalVolume', totalVolume);
  const nameTag = meta.get('Name');
  if (nameTag && nameTag.value !== undefined) nameTag.value = names.join(' + ');

  return { nbt: base, warnings, renamed };
}
