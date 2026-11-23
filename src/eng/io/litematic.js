// Loading litematic data into the engine.
//
// Blocks come from the renderer's StructureBuilder (same 16^3 chunk layout and
// world coordinates), so the file is parsed only once. Block entities and
// pending scheduled ticks come from each region's NBT (TileEntities,
// PendingBlockTicks), whose coordinates are relative to the region's minimum
// corner.

import { BlockPos } from '../core/BlockPos.js';
import { PistonMovingBlockEntity } from '../blockentity/PistonMovingBlockEntity.js';
import { DOWN } from '../core/Direction.js';
import { PrimedTnt } from '../entity/PrimedTnt.js';
import { MINECART_TYPES } from '../entity/Minecarts.js';
import { FallingBlockEntity } from '../entity/FallingBlockEntity.js';
import { ItemEntity } from '../entity/ItemEntity.js';
import { ITEM_FRAME_TYPES } from '../entity/ItemFrame.js';
import { ItemStack } from '../item/ItemStack.js';

/** deepslate NBT tag -> plain JS value (duck-typed, so the engine doesn't depend on deepslate). */
export function nbtToPlain(tag) {
  if (tag == null) return tag;
  if (typeof tag !== 'object') return tag;
  if (typeof tag.keys === 'function' && typeof tag.get === 'function' && !Array.isArray(tag)) {
    const out = {};
    for (const k of tag.keys()) out[k] = nbtToPlain(tag.get(k));
    return out;
  }
  if (typeof tag.getItems === 'function') return tag.getItems().map(nbtToPlain);
  if (Array.isArray(tag.items)) return tag.items.map(nbtToPlain);
  // deepslate: every tag has getAsNumber/getAsString (a string's number is 0),
  // so ask the tag what it is first.
  if (typeof tag.isString === 'function' && tag.isString()) return tag.getAsString();
  if (typeof tag.isNumber === 'function' && tag.isNumber()) return tag.getAsNumber();
  if (typeof tag.getAsString === 'function' && typeof tag.getAsNumber !== 'function') return tag.getAsString();
  if (typeof tag.getAsNumber === 'function') return tag.getAsNumber();
  if ('value' in tag) return nbtToPlain(tag.value);
  return tag;
}

/**
 * Copies every block of a StructureBuilder into the engine (raw, no updates).
 * Unknown block names become air and are counted in engine.unknownBlocks.
 * `offset` moves the structure in the simulated world: redstone dust is
 * locational, so simulating at the real build position matters.
 */
export function loadFromStructureBuilder(engine, builder, offset = [0, 0, 0]) {
  const [dx, dy, dz] = offset;
  const R = engine.registry;
  const level = engine.level;
  const map = new Int32Array(builder.palette.length).fill(-1);
  for (let p = 1; p < builder.palette.length; p++) {
    const e = builder.palette[p];
    const s = R.stateFromNbt(e.Name, e.Properties);
    if (s === null) {
      engine.unknownBlocks.set(e.Name, (engine.unknownBlocks.get(e.Name) || 0) + 1);
      map[p] = R.AIR;
    } else {
      map[p] = s;
    }
  }
  let count = 0;
  const withBlockEntity = [];
  for (const chunk of builder.chunks.values()) {
    if (!chunk.count) continue;
    const bx = chunk.cx * 16 + dx, by = chunk.cy * 16 + dy, bz = chunk.cz * 16 + dz;
    const data = chunk.data;
    for (let i = 0; i < 4096; i++) {
      const p = data[i];
      if (!p) continue;
      const x = bx + (i & 15), y = by + (i >> 8), z = bz + ((i >> 4) & 15);
      level.setStateRaw(x, y, z, map[p]);
      if (R.hasBlockEntity(map[p])) withBlockEntity.push(new BlockPos(x, y, z));
      count++;
    }
  }
  // Like a loaded chunk, every block entity exists (and ticks) even when the
  // schematic saved no tile entity for it; saved data is applied afterwards.
  for (const pos of withBlockEntity) level.getBlockEntity(pos);
  return count;
}

/**
 * Loads one region's TileEntities and PendingBlockTicks.
 * @param {any} regionNbt deepslate NbtCompound (or plain object) of the region
 * @param {[number,number,number]} origin world position of the region's minimum corner
 */
export function loadRegionExtras(engine, regionNbt, origin) {
  const region = typeof regionNbt?.keys === 'function' ? nbtToPlain(regionNbt) : regionNbt;
  const level = engine.level;
  const [ox, oy, oz] = origin;
  let blockEntities = 0, ticks = 0, entities = 0;

  for (const te of region.TileEntities || []) {
    const pos = new BlockPos(ox + te.x, oy + te.y, oz + te.z);
    if (te.id === 'minecraft:piston' && level.MOVING_PISTON.is(level.getBlockState(pos))) {
      // Saved mid-move: B36 block entities are never created on demand.
      const be = new PistonMovingBlockEntity(pos, level.getBlockState(pos), level.AIR, DOWN, false, false);
      be.level = level;
      be.load(te);
      level.addAndRegisterBlockEntity(be);
      blockEntities++;
      continue;
    }
    const be = level.getBlockEntity(pos);
    if (be) { be.load(te); blockEntities++; }
  }

  const pending = [...(region.PendingBlockTicks || [])].sort((a, b) => Number(a.SubTick ?? 0) - Number(b.SubTick ?? 0));
  pending.forEach((t, i) => {
    const block = engine.registry.byName.get(t.Block);
    if (!block) return;
    // Saved ticks come before anything scheduled after loading (LevelChunkTicks.unpack).
    level.blockTicks.schedule({
      type: block,
      pos: new BlockPos(ox + t.x, oy + t.y, oz + t.z),
      triggerTick: level.gameTime + Number(t.Time ?? 0),
      priority: Number(t.Priority ?? 0),
      subTickOrder: i - pending.length,
    });
    ticks++;
  });
  // Entities saved with the schematic: primed TNT, minecarts, items and item frames. Unlike tile
  // entities, Litematica stores their Pos relative to the region's Position
  // (the corner it was selected from), which differs from the minimum corner
  // along axes with a negative Size.
  const size = region.Size || {};
  const [ex0, ey0, ez0] = [ox, oy, oz].map((o, i) => {
    const s = Number(size[['x', 'y', 'z'][i]] ?? 1);
    return o - (s < 0 ? s + 1 : 0);
  });
  for (const en of region.Entities || []) {
    const id = en.id ?? en.Id;
    const p = en.Pos;
    if (!Array.isArray(p)) continue;
    const x = ex0 + Number(p[0]), y = ey0 + Number(p[1]), z = ez0 + Number(p[2]);
    let entity = null;
    if (id === 'minecraft:tnt') entity = new PrimedTnt(level, x, y, z, { random: false });
    else if (MINECART_TYPES[id]) entity = new MINECART_TYPES[id](level, x, y, z);
    else if (id === 'minecraft:falling_block') entity = new FallingBlockEntity(level, x, y, z, level.registry.block('sand').defaultBlockState());
    else if (id === 'minecraft:item') entity = new ItemEntity(level, x, y, z, ItemStack.EMPTY, 0, 0, 0);
    else if (ITEM_FRAME_TYPES[id]) {
      // the cell and facing come from Pos and Facing (load)
      entity = new ITEM_FRAME_TYPES[id](level, new BlockPos(Math.floor(x), Math.floor(y), Math.floor(z)), DOWN);
      entity.setPosRaw(x, y, z);
    }
    if (!entity) continue;
    entity.load(en);
    level.addFreshEntity(entity);
    entities++;
  }
  return { blockEntities, ticks, entities };
}
