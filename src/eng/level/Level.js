// The simulated world: a port of the parts of net.minecraft.world.level.Level,
// ServerLevel, LevelChunk and SignalGetter that redstone depends on.
//
// Storage: sparse 16x16x16 sections of Uint16 state ids (state ids < 65536),
// keyed by section coordinates. Every chunk counts as loaded and block-ticking.

import { BlockPos, posKey } from '../core/BlockPos.js';
import { DOWN, UP, NORTH, SOUTH, WEST, EAST, DIRECTIONS, HORIZONTAL } from '../core/Direction.js';
import { CollectingNeighborUpdater } from './NeighborUpdater.js';
import { LevelTicks, TickPriority } from './LevelTicks.js';
import { JavaRandom } from '../core/JavaRandom.js';
import { skyDarken, sunAngle } from './DayTime.js';
import { EntityStorage } from './EntityStorage.js';
import { boxesFaceSturdy } from '../phys/Shapes.js';
import { fluidStateOf, tickFluid, tickDelayOf } from './Fluids.js';
import {
  UPDATE_NEIGHBORS, UPDATE_CLIENTS, UPDATE_KNOWN_SHAPE, UPDATE_SUPPRESS_DROPS, UPDATE_MOVE_BY_PISTON,
  UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS, UPDATE_SKIP_ON_PLACE, UPDATE_ALL, UPDATE_LIMIT, UPDATE_SHAPE_ORDER, Block,
} from '../blocks/Block.js';

const sectionKey = (sx, sy, sz) => ((sx + 0x8000) * 0x10000 + (sy + 0x8000)) * 0x10000 + (sz + 0x8000);

export class Level {
  /** @param {import('../registry/Registry.js').Registry} registry */
  constructor(registry, { minY = -64, height = 384, maxChainedNeighborUpdates = 1000000, seed = 0, treeGrowth = 'max' } = {}) {
    this.registry = registry;
    this.minY = minY;
    this.maxY = minY + height; // exclusive
    this.sections = new Map();
    this.gameTime = 0;
    this.subTickCount = 0;
    this.neighborUpdater = new CollectingNeighborUpdater(this, maxChainedNeighborUpdates);
    this.blockTicks = new LevelTicks();
    this.fluidTicks = new LevelTicks();
    /** ObjectLinkedOpenHashSet<BlockEventData>: insertion-ordered, deduplicated */
    this.blockEvents = new Map();
    /** @type {Map<number, any>} */
    this.blockEntities = new Map();
    this.blockEntityTickers = [];
    this.pendingBlockEntityTickers = [];
    /** position key -> ticker wrapper { be } (LevelChunk.tickersInLevel) */
    this.tickersInLevel = new Map();
    this.tickingBlockEntities = false;
    /** ServerLevel.handlingTick: true from the start of a tick until block events are done */
    this.handlingTick = false;
    /** level.getRandom() (seeded from options.seed for reproducible runs) */
    this.random = new JavaRandom(BigInt(seed));
    /** positions whose state changed since the last drainChanges() */
    this.changed = new Map();
    /** optional hooks: debugUpdate(kind, pos, extra), onDrop(state, pos), log(msg) */
    this.debugUpdate = null;
    this.onDrop = null;
    this.log = null;
    /** Entities (tick list + sections) and the Entity.ENTITY_COUNTER id source. */
    this.entities = new EntityStorage();
    this.entityCounter = 0;
    /** GameRules.RANDOM_TICK_SPEED */
    this.randomTickSpeed = 3;
    /** Level.randValue (getBlockRandomPos LCG); vanilla seeds it randomly */
    this.randValue = new JavaRandom(BigInt(seed) + 1n).nextInt();
    /** Overworld clock (time of day, ticks). Fixed unless daylightCycle is on. */
    this.dayTime = 6000;
    this.daylightCycle = false;
    /** Sapling growth: 'max' (bone meal grows the tallest tree at once, no random-tick growth) or 'vanilla'. */
    this.treeGrowth = treeGrowth;
    /** GameRules.WATER_SOURCE_CONVERSION / LAVA_SOURCE_CONVERSION */
    this.waterSourceConversion = true;
    this.lavaSourceConversion = false;

    const R = registry;
    this.AIR = R.AIR;
    this.WIRE = R.block('redstone_wire');
    this.COMPARATOR = R.block('comparator');
    this.REDSTONE_BLOCK = R.block('redstone_block');
    this.HOPPER = R.block('hopper');
    this.MOVING_PISTON = R.block('moving_piston');
  }

  blockOf(state) { return this.registry.blockOf(state); }
  isInTag(state, tag) { return this.registry.isInTag(state, tag); }

  // ---- storage --------------------------------------------------------------

  isInValidBounds(pos) {
    return pos.y >= this.minY && pos.y < this.maxY;
  }

  getBlockState(pos) {
    return this.getStateAt(pos.x, pos.y, pos.z);
  }

  getStateAt(x, y, z) {
    if (y < this.minY || y >= this.maxY) return this.registry.VOID_AIR;
    const s = this.sections.get(sectionKey(x >> 4, y >> 4, z >> 4));
    return s ? s.data[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)] : this.AIR;
  }

  /** Raw write without any update logic (loading, tests). */
  setStateRaw(x, y, z, state) {
    const key = sectionKey(x >> 4, y >> 4, z >> 4);
    let s = this.sections.get(key);
    if (!s) {
      if (state === this.AIR) return this.AIR;
      s = { sx: x >> 4, sy: y >> 4, sz: z >> 4, data: new Uint16Array(4096).fill(this.AIR), randomTicking: 0 };
      this.sections.set(key, s);
    }
    const i = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15);
    const old = s.data[i];
    s.data[i] = state;
    // LevelChunkSection.tickingBlockCount, for isRandomlyTicking()
    const R = this.registry;
    s.randomTicking += (R.isRandomlyTicking(state) ? 1 : 0) - (R.isRandomlyTicking(old) ? 1 : 0);
    return old;
  }

  _markChanged(pos, oldState) {
    const k = pos.key;
    if (!this.changed.has(k)) this.changed.set(k, { pos, oldState });
  }

  /** Positions changed since the last call: [{ pos, oldState, state }] (net change only). */
  drainChanges() {
    const out = [];
    for (const { pos, oldState } of this.changed.values()) {
      const state = this.getBlockState(pos);
      if (state !== oldState) out.push({ pos, oldState, state });
    }
    this.changed.clear();
    return out;
  }

  // ---- setBlock (Level.setBlock + LevelChunk.setBlockState) -----------------

  setBlockAndUpdate(pos, state) {
    return this.setBlock(pos, state, UPDATE_ALL);
  }

  setBlock(pos, blockState, updateFlags, updateLimit = UPDATE_LIMIT) {
    if (!this.isInValidBounds(pos)) return false;
    const R = this.registry;

    // --- LevelChunk.setBlockState ---
    const oldState = this.getBlockState(pos);
    if (oldState === blockState) return false;
    if (oldState === this.AIR && R.isAir(blockState) && !this.sections.has(sectionKey(pos.x >> 4, pos.y >> 4, pos.z >> 4))) return false;
    this._markChanged(pos, oldState);
    this.setStateRaw(pos.x, pos.y, pos.z, blockState);

    const oldBlock = this.blockOf(oldState);
    const newBlock = this.blockOf(blockState);
    const blockChanged = oldBlock !== newBlock;
    const movedByPiston = (updateFlags & UPDATE_MOVE_BY_PISTON) !== 0;
    const sideEffects = (updateFlags & UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS) === 0;

    if (blockChanged && R.hasBlockEntity(oldState) && !newBlock.shouldChangedStateKeepBlockEntity(oldState)) {
      if (sideEffects) this.blockEntities.get(pos.key)?.preRemoveSideEffects?.(pos, oldState);
      this.removeBlockEntity(pos);
    }

    if ((blockChanged || newBlock.isA('BaseRailBlock')) && ((updateFlags & UPDATE_NEIGHBORS) !== 0 || movedByPiston)) {
      oldBlock.affectNeighborsAfterRemoval(oldState, this, pos, movedByPiston);
    }

    if (this.blockOf(this.getBlockState(pos)) !== newBlock) return false;

    if ((updateFlags & UPDATE_SKIP_ON_PLACE) === 0) {
      newBlock.onPlace(blockState, this, pos, oldState, movedByPiston);
    }

    if (R.hasBlockEntity(blockState) && this.blockOf(this.getBlockState(pos)) === newBlock) {
      let be = this.blockEntities.get(pos.key);
      if (be && !be.isValidBlockState(blockState)) {
        this.removeBlockEntity(pos);
        be = null;
      }
      if (!be) {
        be = newBlock.newBlockEntity(pos, blockState);
        if (be) this.addAndRegisterBlockEntity(be);
      } else {
        be.blockState = blockState;
        this.updateBlockEntityTicker(be);
      }
    }

    // --- Level.setBlock (after the chunk accepted the state) ---
    const newState = this.getBlockState(pos);
    if (newState === blockState) {
      if ((updateFlags & UPDATE_NEIGHBORS) !== 0) {
        this.updateNeighborsAt(pos, oldBlock);
        if (R.hasAnalogOutputSignal(blockState)) this.updateNeighbourForOutputSignal(pos, newBlock);
      }
      if ((updateFlags & UPDATE_KNOWN_SHAPE) === 0 && updateLimit > 0) {
        const neighbourUpdateFlags = updateFlags & ~(UPDATE_NEIGHBORS | UPDATE_SUPPRESS_DROPS);
        oldBlock.updateIndirectNeighbourShapes(oldState, this, pos, neighbourUpdateFlags, updateLimit - 1);
        this.updateNeighbourShapes(blockState, pos, neighbourUpdateFlags, updateLimit - 1);
        newBlock.updateIndirectNeighbourShapes(blockState, this, pos, neighbourUpdateFlags, updateLimit - 1);
      }
    }
    return true;
  }

  /** BlockStateBase.updateNeighbourShapes */
  updateNeighbourShapes(state, pos, updateFlags, updateLimit = UPDATE_LIMIT) {
    for (const direction of UPDATE_SHAPE_ORDER) {
      this.neighborShapeChanged(direction.opposite, pos.relative(direction), pos, state, updateFlags, updateLimit);
    }
  }

  /** The block left behind when a block is removed (fluid's legacy block). */
  fluidLegacyBlock(state) {
    const R = this.registry;
    if (!R.hasFluid(state)) return this.AIR;
    const block = this.blockOf(state);
    if (block.name === 'minecraft:water' || block.name === 'minecraft:lava') return state;
    // Waterlogged blocks leave a water source.
    return R.block('water').defaultBlockState();
  }

  removeBlock(pos, movedByPiston) {
    return this.setBlock(pos, this.fluidLegacyBlock(this.getBlockState(pos)), UPDATE_ALL | (movedByPiston ? UPDATE_MOVE_BY_PISTON : 0));
  }

  destroyBlock(pos, dropResources, breaker = null, updateLimit = UPDATE_LIMIT) {
    const state = this.getBlockState(pos);
    if (this.registry.isAir(state)) return false;
    if (dropResources) Block.dropResources(state, this, pos);
    return this.setBlock(pos, this.fluidLegacyBlock(state), UPDATE_ALL, updateLimit);
  }

  // ---- neighbor / shape updates ----------------------------------------------

  updateNeighborsAt(pos, sourceBlock, orientation = null) {
    this.neighborUpdater.updateNeighborsAtExceptFromFacing(pos, sourceBlock, null, orientation);
  }

  updateNeighborsAtExceptFromFacing(pos, block, skipDirection, orientation = null) {
    this.neighborUpdater.updateNeighborsAtExceptFromFacing(pos, block, skipDirection, orientation);
  }

  /** Level.neighborChanged(pos, block, orientation) */
  neighborChanged(pos, changedBlock, orientation = null) {
    this.neighborUpdater.neighborChanged(pos, changedBlock, orientation);
  }

  /** Level.neighborChanged(state, pos, block, orientation, movedByPiston) */
  neighborChangedWithState(state, pos, changedBlock, orientation, movedByPiston) {
    this.neighborUpdater.neighborChangedWithState(state, pos, changedBlock, orientation, movedByPiston);
  }

  neighborShapeChanged(direction, pos, neighborPos, neighborState, updateFlags, updateLimit) {
    this.neighborUpdater.shapeUpdate(direction, neighborState, pos, neighborPos, updateFlags, updateLimit);
  }

  /** Level.updateNeighbourForOutputSignal: comparators next to (or behind a conductor next to) pos. */
  updateNeighbourForOutputSignal(pos, changedBlock) {
    const R = this.registry;
    for (const direction of HORIZONTAL) {
      let relativePos = pos.relative(direction);
      let state = this.getBlockState(relativePos);
      if (this.COMPARATOR.is(state)) {
        this.neighborChangedWithState(state, relativePos, changedBlock, null, false);
      } else if (R.isRedstoneConductor(state)) {
        relativePos = relativePos.relative(direction);
        state = this.getBlockState(relativePos);
        if (this.COMPARATOR.is(state)) this.neighborChangedWithState(state, relativePos, changedBlock, null, false);
      }
    }
  }

  // ---- signals (SignalGetter) ------------------------------------------------

  isRedstoneConductor(state) { return this.registry.isRedstoneConductor(state); }

  getDirectSignal(pos, direction) {
    const state = this.getBlockState(pos);
    return this.blockOf(state).getDirectSignal(state, this, pos, direction);
  }

  getDirectSignalTo(pos) {
    let result = 0;
    result = Math.max(result, this.getDirectSignal(pos.below(), DOWN));
    if (result >= 15) return result;
    result = Math.max(result, this.getDirectSignal(pos.above(), UP));
    if (result >= 15) return result;
    result = Math.max(result, this.getDirectSignal(pos.north(), NORTH));
    if (result >= 15) return result;
    result = Math.max(result, this.getDirectSignal(pos.south(), SOUTH));
    if (result >= 15) return result;
    result = Math.max(result, this.getDirectSignal(pos.west(), WEST));
    if (result >= 15) return result;
    return Math.max(result, this.getDirectSignal(pos.east(), EAST));
  }

  getControlInputSignal(pos, direction, onlyDiodes) {
    const state = this.getBlockState(pos);
    const block = this.blockOf(state);
    if (onlyDiodes) return block.isA('DiodeBlock') ? this.getDirectSignal(pos, direction) : 0;
    if (block === this.REDSTONE_BLOCK) return 15;
    if (block === this.WIRE) return this.registry.getValue(state, 'power');
    return block.isSignalSource(state) ? this.getDirectSignal(pos, direction) : 0;
  }

  hasSignal(pos, direction) {
    return this.getSignal(pos, direction) > 0;
  }

  getSignal(pos, direction) {
    const state = this.getBlockState(pos);
    const signal = this.blockOf(state).getSignal(state, this, pos, direction);
    return this.registry.isRedstoneConductor(state) ? Math.max(signal, this.getDirectSignalTo(pos)) : signal;
  }

  getBestOwnOrNeighbourSignal(pos) {
    const state = this.getBlockState(pos);
    const block = this.blockOf(state);
    return Math.max(this.getBestNeighborSignal(pos), block.isSignalSource(state) ? block.ownSignal(state, this, pos) : 0);
  }

  hasNeighborSignal(pos) {
    if (this.getSignal(pos.below(), DOWN) > 0) return true;
    if (this.getSignal(pos.above(), UP) > 0) return true;
    if (this.getSignal(pos.north(), NORTH) > 0) return true;
    if (this.getSignal(pos.south(), SOUTH) > 0) return true;
    if (this.getSignal(pos.west(), WEST) > 0) return true;
    return this.getSignal(pos.east(), EAST) > 0;
  }

  getBestNeighborSignal(pos) {
    let best = 0;
    for (const direction of DIRECTIONS) {
      const signal = this.getSignal(pos.relative(direction), direction);
      if (signal >= 15) return 15;
      if (signal > best) best = signal;
    }
    return best;
  }

  // ---- scheduled ticks ---------------------------------------------------------

  nextSubTickCount() { return this.subTickCount++; }

  /** ServerLevel.scheduleTick(pos, fluid, delay): fluid ticks share the sub-tick counter with block ticks. */
  scheduleFluidTick(pos, fluid, tickDelay, priority = TickPriority.NORMAL) {
    this.fluidTicks.schedule({
      type: fluid, pos, triggerTick: this.gameTime + tickDelay, priority, subTickOrder: this.nextSubTickCount(),
    });
  }

  /** ServerLevel.tickFluid */
  tickFluid(pos, fluid) { tickFluid(this, pos, fluid); }

  /** Level.getFluidState */
  getFluidState(pos) { return fluidStateOf(this.registry, this.getBlockState(pos)); }

  /**
   * BlockState.updateShape. Every block that holds water but is not a liquid
   * (waterlogged blocks, kelp, seagrass, bubble columns) schedules its water
   * tick here first, as each of their vanilla updateShape methods does.
   */
  updateShapeOf(state, pos, direction, neighbourPos, neighbourState) {
    const block = this.blockOf(state);
    if (this.registry.hasFluid(state) && !block.isA('LiquidBlock')) {
      const fs = fluidStateOf(this.registry, state);
      this.scheduleFluidTick(pos, fs.type, tickDelayOf(fs.type));
    }
    return block.updateShape(state, this, pos, direction, neighbourPos, neighbourState);
  }

  scheduleTick(pos, block, tickDelay, priority = TickPriority.NORMAL) {
    this.blockTicks.schedule({
      type: block, pos, triggerTick: this.gameTime + tickDelay, priority, subTickOrder: this.nextSubTickCount(),
    });
  }

  // ---- block events ----------------------------------------------------------------

  blockEvent(pos, block, b0, b1) {
    const key = `${pos.key}:${block.id}:${b0}:${b1}`;
    if (!this.blockEvents.has(key)) this.blockEvents.set(key, { pos, block, b0, b1 });
  }

  /** Removes and runs the first queued block event. @returns the event, or undefined */
  runNextBlockEvent() {
    const first = this.blockEvents.entries().next();
    if (first.done) return undefined;
    const [key, e] = first.value;
    this.blockEvents.delete(key);
    this.doBlockEvent(e);
    return e;
  }

  doBlockEvent(e) {
    const state = this.getBlockState(e.pos);
    return e.block.is(state) ? e.block.triggerEvent(state, this, e.pos, e.b0, e.b1) : false;
  }

  // ---- block entities ------------------------------------------------------------------

  // Block entities follow LevelChunk: one ticker wrapper per position
  // (tickersInLevel). Replacing a live block entity rebinds the wrapper, so it
  // keeps its place in the level's ticker list; a position whose ticker was
  // removed gets a new wrapper at the end of the list.

  /** The existing block entity at (x, y, z), without creating one. */
  blockEntityAt(x, y, z) { return this.blockEntities.get(posKey(x, y, z)); }

  /**
   * BlockState.isFaceSturdy(level, pos, direction, supportType). States with a
   * fixed shape use the dumped table; a moving block (moving_piston has a
   * dynamic shape) asks its block entity for the current collision shape.
   */
  isFaceSturdy(state, pos, dir, support = 'FULL') {
    if (this.MOVING_PISTON.is(state)) {
      const be = this.blockEntityAt(pos.x, pos.y, pos.z);
      return be?.getCollisionBoxes ? boxesFaceSturdy(be.getCollisionBoxes(this), dir, support) : false;
    }
    return this.registry.isFaceSturdy(state, dir, support);
  }

  /** Level.getBlockEntity (IMMEDIATE: creates a missing block entity on demand). */
  getBlockEntity(pos) {
    let be = this.blockEntities.get(pos.key);
    if (be) return be;
    const state = this.getBlockState(pos);
    if (!this.registry.hasBlockEntity(state)) return null;
    be = this.blockOf(state).newBlockEntity(pos, state);
    if (be) this.addAndRegisterBlockEntity(be);
    return be;
  }

  /** LevelChunk.setBlockEntity */
  setBlockEntity(be) {
    const state = this.getBlockState(be.pos);
    if (!this.registry.hasBlockEntity(state)) {
      this.log?.(`Trying to set block entity at ${be.pos}, but the state does not allow it`);
      return false;
    }
    if (state !== be.blockState) {
      be.level = this;
      if (!be.isValidBlockState(state)) return false;
      be.blockState = state;
    }
    be.level = this;
    be.removed = false;
    const previous = this.blockEntities.get(be.pos.key);
    this.blockEntities.set(be.pos.key, be);
    if (previous && previous !== be) previous.removed = true;
    return true;
  }

  /** Level.setBlockEntity / LevelChunk.addAndRegisterBlockEntity */
  addAndRegisterBlockEntity(be) {
    if (this.setBlockEntity(be)) this.updateBlockEntityTicker(be);
  }

  removeBlockEntity(pos) {
    const be = this.blockEntities.get(pos.key);
    if (be) {
      this.blockEntities.delete(pos.key);
      be.removed = true;
    }
    this.removeBlockEntityTicker(pos);
  }

  removeBlockEntityTicker(pos) {
    const wrapper = this.tickersInLevel.get(pos.key);
    if (wrapper) {
      this.tickersInLevel.delete(pos.key);
      wrapper.be = null; // rebind(NULL_TICKER)
    }
  }

  updateBlockEntityTicker(be) {
    if (typeof be.tick !== 'function') {
      this.removeBlockEntityTicker(be.pos);
      return;
    }
    const existing = this.tickersInLevel.get(be.pos.key);
    if (existing) {
      existing.be = be;
    } else {
      const wrapper = { be };
      this.tickersInLevel.set(be.pos.key, wrapper);
      this.addBlockEntityTicker(wrapper);
    }
  }

  addBlockEntityTicker(ticker) {
    (this.tickingBlockEntities ? this.pendingBlockEntityTickers : this.blockEntityTickers).push(ticker);
  }

  tickBlockEntities() {
    this.tickingBlockEntities = true;
    if (this.pendingBlockEntityTickers.length) {
      this.blockEntityTickers.push(...this.pendingBlockEntityTickers);
      this.pendingBlockEntityTickers.length = 0;
    }
    let w = 0;
    const list = this.blockEntityTickers;
    for (let r = 0; r < list.length; r++) {
      const wrapper = list[r];
      const be = wrapper.be;
      if (!be || be.removed) continue; // isRemoved(): dropped from the list
      list[w++] = wrapper;
      // BoundTickingBlockEntity.tick: only while the block at its position is valid for it.
      if (be.isValidBlockState(this.getBlockState(be.pos))) be.tick(this);
    }
    // Wrappers added while ticking went to pendingBlockEntityTickers; the
    // compaction above only touched entries that existed at the start.
    list.length = w;
    this.tickingBlockEntities = false;
  }

  // ---- entities ----------------------------------------------------------------------

  /** ServerLevel.addFreshEntity */
  addFreshEntity(entity) {
    entity.level = this;
    this.entities.add(entity);
    return true;
  }

  /** Called by Entity.discard(). */
  removeEntity(entity) { this.entities.remove(entity); }

  /** Level.getEntities(except, box, predicate) */
  getEntities(except, box, predicate = null) { return this.entities.getEntities(except, box, predicate); }

  /** Level.getEntitiesOfClass: by entity type id or vanilla class name (e.g. 'AbstractMinecart'). */
  getEntitiesOfClass(type, box, predicate = null) {
    return this.entities.getEntities(null, box, e => (e.type === type || e.isA(type)) && (!predicate || predicate(e)));
  }

  /** The entity phase of ServerLevel.tick. */
  tickEntities() {
    for (const entity of this.entities.tickSnapshot()) {
      if (entity.removed) continue;
      entity.commonTick();
      entity.tick();
    }
  }

  // ---- random ticks (ServerLevel.tickChunk) --------------------------------------

  /** Level.getBlockRandomPos */
  getBlockRandomPos(xo, yo, zo, yMask) {
    this.randValue = (Math.imul(this.randValue, 3) + 1013904223) | 0;
    const val = this.randValue >> 2;
    return new BlockPos(xo + (val & 15), yo + ((val >> 16) & yMask), zo + ((val >> 8) & 15));
  }

  /**
   * Random ticks for every chunk (all chunks count as loaded and ticking).
   * Chunks run in a shuffled order like ServerChunkCache.tickChunks; sections
   * bottom to top. Only ported blocks react (Block.randomTick).
   */
  tickRandomBlocks() {
    const tickSpeed = this.randomTickSpeed;
    const chunks = new Map();
    for (const s of this.sections.values()) {
      const k = s.sx * 0x100000 + s.sz;
      let c = chunks.get(k);
      if (!c) chunks.set(k, (c = { sx: s.sx, sz: s.sz, sections: [] }));
      c.sections.push(s);
    }
    const list = [...chunks.values()];
    // Util.shuffle
    for (let i = list.length; i > 1; i--) {
      const j = this.random.nextInt(i);
      const t = list[i - 1]; list[i - 1] = list[j]; list[j] = t;
    }
    for (const c of list) {
      const minX = c.sx << 4, minZ = c.sz << 4;
      for (let i = 0; i < tickSpeed; i++) {
        if (this.random.nextInt(48) === 0) this.getBlockRandomPos(minX, 0, minZ, 15); // tickPrecipitation (not simulated)
      }
      if (tickSpeed <= 0) continue;
      c.sections.sort((a, b) => a.sy - b.sy);
      for (const s of c.sections) {
        if (s.randomTicking <= 0) continue;
        const minY = s.sy << 4;
        for (let i = 0; i < tickSpeed; i++) {
          const pos = this.getBlockRandomPos(minX, minY, minZ, 15);
          const state = s.data[((pos.y - minY) << 8) | ((pos.z - minZ) << 4) | (pos.x - minX)];
          if (this.registry.isRandomlyTicking(state)) this.blockOf(state).randomTick(state, this, pos);
        }
      }
    }
  }

  // ---- time of day / sky light (daylight detectors) ----------------------------------

  /**
   * Level.getEffectiveSkyBrightness. Sky light is approximated: 15 when no
   * opaque (solid-render) block is above the position in the simulated world,
   * 0 otherwise (no light engine).
   */
  getEffectiveSkyBrightness(pos) {
    return Math.max(0, this.skyLightAt(pos) - skyDarken(this.dayTime));
  }

  skyLightAt(pos) {
    let top = pos.y;
    for (const s of this.sections.values()) if (s.sx === pos.x >> 4 && s.sz === pos.z >> 4) top = Math.max(top, (s.sy << 4) + 15);
    for (let y = pos.y + 1; y <= top; y++) {
      if (this.registry.isSolidRender(this.getStateAt(pos.x, y, pos.z))) return 0;
    }
    return 15;
  }

  /** Sun angle in degrees (EnvironmentAttributes.SUN_ANGLE). */
  sunAngle() { return sunAngle(this.dayTime); }

  /** All block entities of a class (e.g. moving pistons for rendering). */
  blockEntitiesOf(cls) {
    const out = [];
    for (const be of this.blockEntities.values()) if (be instanceof cls) out.push(be);
    return out;
  }
}

export { BlockPos, posKey };
