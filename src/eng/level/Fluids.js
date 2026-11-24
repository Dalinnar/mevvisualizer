// Fluids (26.3): Fluid / FluidState / FlowingFluid / WaterFluid / LavaFluid,
// the LiquidBlockContainer side of waterloggable blocks, and the fluid state
// of every block state.
//
// Fluid states are interned objects (vanilla FluidStates are flyweights, and
// FlowingFluid.tick compares them by identity). A block state's fluid:
//  - water / lava blocks: LiquidBlock.stateCache (level 0 source, 1..7
//    flowing 8 - level, 8..15 flowing 8 falling);
//  - any other state that holds fluid (waterlogged blocks, kelp, seagrass,
//    bubble columns): a water source.
//
// Scheduled fluid ticks go in Level.fluidTicks, typed by the fluid (source and
// flowing are different types, like Fluids.WATER / Fluids.FLOWING_WATER); they
// run after the block ticks (ServerLevel.tick).
//
// Not simulated: lava starting fires (random ticks), the nether's fast lava,
// water evaporating in the nether, bubble columns.

import { DOWN, UP, NORTH, SOUTH, WEST, EAST, HORIZONTAL } from '../core/Direction.js';
import { Block } from '../blocks/Block.js';
import { collisionShapeAt } from '../phys/Shapes.js';

const f = Math.fround;

// ---- Fluid types ----------------------------------------------------------------

class FluidType {
  constructor(id, name, kind, isSourceType) {
    this.id = id;
    this.name = name;
    /** 'water' | 'lava' | null (empty) */
    this.kind = kind;
    this.isSourceType = isSourceType;
  }
  /** Fluid.isSame */
  isSame(other) { return this.kind !== null && this.kind === other.kind; }
  /** fluid.is(FluidTags.WATER / LAVA) */
  isWater() { return this.kind === 'water'; }
  isLava() { return this.kind === 'lava'; }
  toString() { return this.name; }
}

export const EMPTY = new FluidType(0, 'minecraft:empty', null, false);
export const WATER = new FluidType(1, 'minecraft:water', 'water', true);
export const FLOWING_WATER = new FluidType(2, 'minecraft:flowing_water', 'water', false);
export const LAVA = new FluidType(3, 'minecraft:lava', 'lava', true);
export const FLOWING_LAVA = new FluidType(4, 'minecraft:flowing_lava', 'lava', false);

// ---- FluidState -------------------------------------------------------------------

export class FluidState {
  constructor(type, amount, falling) {
    this.type = type;
    this.amount = amount;
    this.falling = falling;
  }
  isEmpty() { return this.type === EMPTY; }
  isSource() { return this.type.isSourceType; }
  /** FluidState.is(Fluid): exact type */
  is(type) { return this.type === type; }
  isWater() { return this.type.isWater(); }
  isLava() { return this.type.isLava(); }
  getAmount() { return this.amount; }
  isFull() { return this.amount === 8; }
  /** FlowingFluid.getOwnHeight: amount / 9 (float) */
  getOwnHeight() { return this.type === EMPTY ? 0 : f(this.amount / 9); }
  /** FlowingFluid.getHeight: a full block when the same fluid is above. */
  getHeight(level, pos) {
    if (this.type === EMPTY) return 0;
    return this.type.isSame(getFluidState(level, pos.above()).type) ? 1 : this.getOwnHeight();
  }
  toString() { return `${this.type.name}[amount=${this.amount},falling=${this.falling}]`; }
}

const interned = new Map();
function fluidState(type, amount, falling) {
  const key = type.id * 64 + amount * 2 + (falling ? 1 : 0);
  let s = interned.get(key);
  if (!s) interned.set(key, (s = new FluidState(type, amount, falling)));
  return s;
}
export const EMPTY_STATE = fluidState(EMPTY, 0, false);

/** The behaviour of one fluid kind (WaterFluid / LavaFluid). */
const KINDS = {
  water: {
    source: WATER, flowing: FLOWING_WATER,
    getDropOff: () => 1,
    getTickDelay: () => 5,
    getSlopeFindDistance: () => 4,
    canConvertToSource: level => level.waterSourceConversion !== false,
    /** WaterFluid.beforeDestroyingBlock: the block drops. */
    beforeDestroyingBlock(level, pos, state) { Block.dropResources(state, level, pos); },
    /** WaterFluid.canBeReplacedWith */
    canBeReplacedWith: (fs, level, pos, other, direction) => direction === DOWN && !other.isWater(),
    getSpreadDelay: level => 5,
  },
  lava: {
    source: LAVA, flowing: FLOWING_LAVA,
    getDropOff: () => 2,
    getTickDelay: () => 30,
    getSlopeFindDistance: () => 2,
    canConvertToSource: level => level.lavaSourceConversion === true,
    /** LavaFluid.beforeDestroyingBlock: fizz (no drops). */
    beforeDestroyingBlock(level, pos) { level.onLevelEvent?.('lava_fizz', pos); },
    /** LavaFluid.canBeReplacedWith */
    canBeReplacedWith: (fs, level, pos, other) => fs.getHeight(level, pos) >= f(0.44444445) && other.isWater(),
    /** LavaFluid.getSpreadDelay: rising lava waits 4x as long, 3 times in 4. */
    getSpreadDelay(level, pos, oldFs, newFs) {
      let result = 30;
      if (!oldFs.isEmpty() && !newFs.isEmpty() && !oldFs.falling && !newFs.falling
        && newFs.getHeight(level, pos) > oldFs.getHeight(level, pos) && level.random.nextInt(4) !== 0) {
        result *= 4;
      }
      return result;
    },
  },
};

export const kindOf = type => KINDS[type.kind];
export const sourceState = (kind, falling = false) => fluidState(KINDS[kind].source, 8, falling);
export const flowingState = (kind, amount, falling) => fluidState(KINDS[kind].flowing, amount, falling);

/** Fluid tick delay of a fluid type (Fluid.getTickDelay). */
export const tickDelayOf = type => KINDS[type.kind].getTickDelay();

// ---- block state <-> fluid state ---------------------------------------------------

/** BlockState.getFluidState (cached per state id). */
export function fluidStateOf(registry, state) {
  let cache = registry._fluidStates;
  if (!cache) cache = registry._fluidStates = new Array(registry.stateCount);
  let fs = cache[state];
  if (fs === undefined) {
    fs = EMPTY_STATE;
    if (registry.hasFluid(state)) {
      const block = registry.blockOf(state);
      if (block.name === 'minecraft:water' || block.name === 'minecraft:lava') {
        const kind = block.name === 'minecraft:lava' ? 'lava' : 'water';
        const lvl = block.get(state, 'level');
        fs = lvl === 0 ? sourceState(kind) : lvl < 8 ? flowingState(kind, 8 - lvl, false) : flowingState(kind, 8, true);
      } else {
        fs = sourceState('water');
      }
    }
    cache[state] = fs;
  }
  return fs;
}

export function getFluidState(level, pos) {
  return fluidStateOf(level.registry, level.getBlockState(pos));
}

/** FlowingFluid.getLegacyLevel */
function getLegacyLevel(fs) {
  return fs.isSource() ? 0 : 8 - Math.min(fs.amount, 8) + (fs.falling ? 8 : 0);
}

/** FluidState.createLegacyBlock */
export function createLegacyBlock(level, fs) {
  if (fs.isEmpty()) return level.AIR;
  const block = level.registry.block(fs.type.kind === 'lava' ? 'lava' : 'water');
  return block.with(block.defaultBlockState(), 'level', getLegacyLevel(fs));
}

// ---- LiquidBlockContainer ------------------------------------------------------------

const PLANT_CONTAINERS = new Set(['minecraft:kelp', 'minecraft:kelp_plant', 'minecraft:seagrass', 'minecraft:tall_seagrass']);

/** state.getBlock() instanceof LiquidBlockContainer: waterloggable blocks, kelp, seagrass. */
export function isLiquidBlockContainer(level, state) {
  const block = level.blockOf(state);
  return block.propByName.has('waterlogged') || PLANT_CONTAINERS.has(block.name);
}

/** LiquidBlockContainer.canPlaceLiquid(user, level, pos, state, type); user null unless a creative player. */
export function canPlaceLiquid(level, pos, state, type, creativePlayer = false) {
  const block = level.blockOf(state);
  if (PLANT_CONTAINERS.has(block.name)) return false;
  if (block.name === 'minecraft:barrier' && !creativePlayer) return false;
  if (block.propByName.has('type') && block.get(state, 'type') === 'double' && block.name.endsWith('_slab')) return false;
  // SimpleWaterloggedBlock: only the water source type
  return type === WATER;
}

/** LiquidBlockContainer.placeLiquid: waterlogs (campfires and candles go out) and schedules the water tick. */
export function placeLiquid(level, pos, state, fs) {
  const block = level.blockOf(state);
  if (PLANT_CONTAINERS.has(block.name)) return false;
  if (block.get(state, 'waterlogged') || fs.type !== WATER) return false;
  let s = block.with(state, 'waterlogged', true);
  if (block.propByName.has('lit') && (level.isInTag(state, 'campfires') || level.isInTag(state, 'candles'))) s = block.with(s, 'lit', false);
  level.setBlockAndUpdate(pos, s);
  level.scheduleFluidTick(pos, fs.type, tickDelayOf(fs.type));
  return true;
}

// ---- FlowingFluid ---------------------------------------------------------------------

/**
 * Shapes.mergedFaceOccludes(shape, occluder, direction): the faces of the two
 * shapes where they touch cover the whole face together.
 */
function mergedFaceOccludes(shape, occluder, direction) {
  if (shape.isFullBlock || occluder.isFullBlock) return true;
  const a = direction.axis === 'x' ? 0 : direction.axis === 'y' ? 1 : 2;
  const positive = direction.dx + direction.dy + direction.dz > 0;
  const first = positive ? shape : occluder;
  const second = positive ? occluder : shape;
  const u = a === 0 ? 1 : 0, v = a === 2 ? 1 : 2;
  const rects = [];
  const collect = (s, atMax) => {
    const b = s.boxes, n = b.length / 6;
    if (!n) return;
    // first.max(axis) must be 1 (second.min(axis) 0), else the shape counts as empty
    let extreme = atMax ? -Infinity : Infinity;
    for (let i = 0; i < n; i++) extreme = atMax ? Math.max(extreme, b[i * 6 + a + 3]) : Math.min(extreme, b[i * 6 + a]);
    if (Math.abs(extreme - (atMax ? 1 : 0)) > 1e-7) return;
    for (let i = 0; i < n; i++) {
      const touches = atMax ? Math.abs(b[i * 6 + a + 3] - 1) <= 1e-7 : Math.abs(b[i * 6 + a]) <= 1e-7;
      if (touches) rects.push([b[i * 6 + u], b[i * 6 + v], b[i * 6 + u + 3], b[i * 6 + v + 3]]);
    }
  };
  collect(first, true);
  collect(second, false);
  if (!rects.length) return false;
  const us = [...new Set([0, 1, ...rects.flatMap(r => [r[0], r[2]])])].filter(x => x >= 0 && x <= 1).sort((p, q) => p - q);
  const vs = [...new Set([0, 1, ...rects.flatMap(r => [r[1], r[3]])])].filter(x => x >= 0 && x <= 1).sort((p, q) => p - q);
  for (let i = 0; i + 1 < us.length; i++) {
    const cu = (us[i] + us[i + 1]) / 2;
    for (let j = 0; j + 1 < vs.length; j++) {
      const cv = (vs[j] + vs[j + 1]) / 2;
      if (!rects.some(r => cu > r[0] && cu < r[2] && cv > r[1] && cv < r[3])) return false;
    }
  }
  return true;
}

/** FlowingFluid.canPassThroughWall */
export function canPassThroughWall(direction, level, sourcePos, sourceState, targetPos, targetState) {
  const targetShape = collisionShapeAt(level, targetPos.x, targetPos.y, targetPos.z, targetState);
  if (targetShape.isFullBlock) return false;
  const sourceShape = collisionShapeAt(level, sourcePos.x, sourcePos.y, sourcePos.z, sourceState);
  if (sourceShape.isFullBlock) return false;
  if (sourceShape.empty && targetShape.empty) return true;
  return !mergedFaceOccludes(sourceShape, targetShape, direction);
}

const fsAt = (level, state) => fluidStateOf(level.registry, state);

/** canHoldAnyFluid: a LiquidBlockContainer or #washed_away_by_fluids (air included). */
function canHoldAnyFluid(level, state) {
  return isLiquidBlockContainer(level, state) || level.isInTag(state, 'washed_away_by_fluids');
}

function canHoldSpecificFluid(level, pos, state, type) {
  return isLiquidBlockContainer(level, state) ? canPlaceLiquid(level, pos, state, type) : true;
}

function canHoldFluid(level, pos, state, type) {
  return canHoldAnyFluid(level, state) && canHoldSpecificFluid(level, pos, state, type);
}

/** Port of FlowingFluid for one kind ('water' | 'lava'). */
class FlowingFluid {
  constructor(kind) {
    this.kind = kind;
    this.k = KINDS[kind];
  }

  isSourceBlockOfThisType(fs) { return fs.type.kind === this.kind && fs.isSource(); }
  isSame(type) { return type.kind === this.kind; }

  tick(level, pos, blockState, fs) {
    if (!fs.isSource()) {
      const newFs = this.getNewLiquid(level, pos, level.getBlockState(pos));
      const tickDelay = this.k.getSpreadDelay(level, pos, fs, newFs);
      if (newFs.isEmpty()) {
        fs = newFs;
        blockState = level.AIR;
        level.setBlockAndUpdate(pos, blockState);
      } else if (newFs !== fs) {
        fs = newFs;
        blockState = createLegacyBlock(level, newFs);
        level.setBlockAndUpdate(pos, blockState);
        level.scheduleFluidTick(pos, newFs.type, tickDelay);
      }
    }
    this.spread(level, pos, blockState, fs);
  }

  spread(level, pos, state, fs) {
    if (fs.isEmpty()) return;
    const belowPos = pos.below();
    const belowState = level.getBlockState(belowPos);
    const belowFluid = fsAt(level, belowState);
    if (this.canMaybePassThrough(level, pos, state, DOWN, belowPos, belowState, belowFluid)) {
      const newBelowFluid = this.getNewLiquid(level, belowPos, belowState);
      if (this.canBeReplacedWith(belowFluid, level, belowPos, newBelowFluid.type, DOWN)
        && canHoldSpecificFluid(level, belowPos, belowState, newBelowFluid.type)) {
        this.spreadTo(level, belowPos, belowState, DOWN, newBelowFluid);
        if (this.sourceNeighborCount(level, pos) >= 3) this.spreadToSides(level, pos, fs, state);
        return;
      }
    }
    if (fs.isSource() || !this.isWaterHole(level, pos, state, belowPos, belowState)) {
      this.spreadToSides(level, pos, fs, state);
    }
  }

  /** FluidState.canBeReplacedWith -> Fluid.canBeReplacedWith (EmptyFluid: always). */
  canBeReplacedWith(fs, level, pos, otherType, direction) {
    if (fs.isEmpty()) return true;
    return KINDS[fs.type.kind].canBeReplacedWith(fs, level, pos, otherType, direction);
  }

  spreadToSides(level, pos, fs, state) {
    let neighbor = fs.amount - this.k.getDropOff(level);
    if (fs.falling) neighbor = 7;
    if (neighbor <= 0) return;
    const spreads = this.getSpread(level, pos, state);
    // EnumMap: Direction ordinal order (north, south, west, east)
    for (const direction of [NORTH, SOUTH, WEST, EAST]) {
      const newNeighborFluid = spreads.get(direction);
      if (!newNeighborFluid) continue;
      const neighborPos = pos.relative(direction);
      this.spreadTo(level, neighborPos, level.getBlockState(neighborPos), direction, newNeighborFluid);
    }
  }

  getNewLiquid(level, pos, state) {
    let highestNeighbor = 0;
    let neighbourSources = 0;
    for (const direction of HORIZONTAL) {
      const relativePos = pos.relative(direction);
      const blockState = level.getBlockState(relativePos);
      const fs = fsAt(level, blockState);
      if (this.isSame(fs.type) && canPassThroughWall(direction, level, pos, state, relativePos, blockState)) {
        if (fs.isSource()) neighbourSources++;
        highestNeighbor = Math.max(highestNeighbor, fs.amount);
      }
    }
    if (neighbourSources >= 2 && this.k.canConvertToSource(level)) {
      const belowState = level.getBlockState(pos.below());
      if (level.registry.isSolid(belowState) || this.isSourceBlockOfThisType(fsAt(level, belowState))) {
        return sourceState(this.kind, false);
      }
    }
    const abovePos = pos.above();
    const aboveState = level.getBlockState(abovePos);
    const aboveFluid = fsAt(level, aboveState);
    if (!aboveFluid.isEmpty() && this.isSame(aboveFluid.type) && canPassThroughWall(UP, level, pos, state, abovePos, aboveState)) {
      return flowingState(this.kind, 8, true);
    }
    const amount = highestNeighbor - this.k.getDropOff(level);
    return amount <= 0 ? EMPTY_STATE : flowingState(this.kind, amount, false);
  }

  spreadTo(level, pos, state, direction, target) {
    // LavaFluid.spreadTo: lava flowing down into water makes stone
    if (this.kind === 'lava' && direction === DOWN && fsAt(level, level.getBlockState(pos)).isWater()) {
      if (level.blockOf(state).isA('LiquidBlock')) level.setBlockAndUpdate(pos, level.registry.block('stone').defaultBlockState());
      level.onLevelEvent?.('lava_fizz', pos);
      return;
    }
    if (isLiquidBlockContainer(level, state)) {
      placeLiquid(level, pos, state, target);
    } else {
      if (!level.registry.isAir(state)) this.k.beforeDestroyingBlock(level, pos, state);
      level.setBlockAndUpdate(pos, createLegacyBlock(level, target));
    }
  }

  getSlopeDistance(level, pos, pass, from, state, context) {
    let lowest = 1000;
    for (const direction of HORIZONTAL) {
      if (direction === from) continue;
      const testPos = pos.relative(direction);
      const testState = context.getBlockState(testPos);
      const testFluid = fsAt(level, testState);
      if (this.canPassThrough(level, this.k.flowing, pos, state, direction, testPos, testState, testFluid)) {
        if (context.isHole(testPos)) return pass;
        if (pass < this.k.getSlopeFindDistance(level)) {
          const v = this.getSlopeDistance(level, testPos, pass + 1, direction.opposite, testState, context);
          if (v < lowest) lowest = v;
        }
      }
    }
    return lowest;
  }

  isWaterHole(level, topPos, topState, bottomPos, bottomState) {
    if (!canPassThroughWall(DOWN, level, topPos, topState, bottomPos, bottomState)) return false;
    return this.isSame(fsAt(level, bottomState).type) ? true : canHoldFluid(level, bottomPos, bottomState, this.k.flowing);
  }

  canPassThrough(level, type, sourcePos, sourceState, direction, testPos, testState, testFluid) {
    return this.canMaybePassThrough(level, sourcePos, sourceState, direction, testPos, testState, testFluid)
      && canHoldSpecificFluid(level, testPos, testState, type);
  }

  canMaybePassThrough(level, sourcePos, sourceState, direction, testPos, testState, testFluid) {
    return !this.isSourceBlockOfThisType(testFluid)
      && canHoldAnyFluid(level, testState)
      && canPassThroughWall(direction, level, sourcePos, sourceState, testPos, testState);
  }

  sourceNeighborCount(level, pos) {
    let count = 0;
    for (const direction of HORIZONTAL) {
      if (this.isSourceBlockOfThisType(getFluidState(level, pos.relative(direction)))) count++;
    }
    return count;
  }

  /** @returns {Map<Direction, FluidState>} */
  getSpread(level, pos, state) {
    let lowest = 1000;
    const result = new Map();
    let context = null;
    for (const direction of HORIZONTAL) {
      const testPos = pos.relative(direction);
      const testState = level.getBlockState(testPos);
      const testFluid = fsAt(level, testState);
      if (this.canMaybePassThrough(level, pos, state, direction, testPos, testState, testFluid)) {
        const newFluid = this.getNewLiquid(level, testPos, testState);
        if (canHoldSpecificFluid(level, testPos, testState, newFluid.type)) {
          context ??= new SpreadContext(this, level);
          const distance = context.isHole(testPos) ? 0 : this.getSlopeDistance(level, testPos, 1, direction.opposite, testState, context);
          if (distance < lowest) result.clear();
          if (distance <= lowest) {
            if (this.canBeReplacedWith(testFluid, level, testPos, newFluid.type, direction)) result.set(direction, newFluid);
            lowest = distance;
          }
        }
      }
    }
    return result;
  }
}

/** FlowingFluid.SpreadContext: caches block states and hole checks during one getSpread. */
class SpreadContext {
  constructor(fluid, level) {
    this.fluid = fluid;
    this.level = level;
    this.states = new Map();
    this.holes = new Map();
  }
  getBlockState(pos) {
    const k = pos.key;
    let s = this.states.get(k);
    if (s === undefined) this.states.set(k, (s = this.level.getBlockState(pos)));
    return s;
  }
  isHole(pos) {
    const k = pos.key;
    let h = this.holes.get(k);
    if (h === undefined) {
      const below = pos.below();
      h = this.fluid.isWaterHole(this.level, pos, this.getBlockState(pos), below, this.level.getBlockState(below));
      this.holes.set(k, h);
    }
    return h;
  }
}

const FLOWING = { water: new FlowingFluid('water'), lava: new FlowingFluid('lava') };

/** ServerLevel.tickFluid: runs the tick if the fluid there is still of that type. */
export function tickFluid(level, pos, type) {
  const blockState = level.getBlockState(pos);
  const fs = fluidStateOf(level.registry, blockState);
  if (fs.type === type) FLOWING[type.kind].tick(level, pos, blockState, fs);
}

// ---- flow (entities are pushed along it) -------------------------------------------------

function isSolidFace(fluid, level, pos, direction) {
  const state = level.getBlockState(pos);
  if (fluid.isSame(fsAt(level, state).type)) return false;
  if (direction === UP) return true;
  if (level.blockOf(state).isA('IceBlock')) return false;
  return level.isFaceSturdy(state, pos, direction, 'FULL');
}

/** Vec3.normalize */
function normalize(v) {
  const d = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return d < f(1e-5) ? [0, 0, 0] : [v[0] / d, v[1] / d, v[2] / d];
}
export { normalize };

/** FlowingFluid.getFlow: the direction the fluid at pos pushes entities ([x, y, z], unit or zero). */
export function getFlow(level, pos, fs) {
  if (fs.isEmpty()) return [0, 0, 0];
  const fluid = FLOWING[fs.type.kind];
  let flowX = 0, flowZ = 0;
  const own = fs.getOwnHeight();
  for (const direction of HORIZONTAL) {
    const blockPos = pos.relative(direction);
    const neighbour = getFluidState(level, blockPos);
    if (!(neighbour.isEmpty() || fluid.isSame(neighbour.type))) continue;
    let neighborHeight = neighbour.getOwnHeight();
    let distance = 0;
    if (neighborHeight === 0) {
      if (!level.isInTag(level.getBlockState(blockPos), 'blocks_fluid_flow')) {
        const belowNeighbour = getFluidState(level, blockPos.below());
        if (belowNeighbour.isEmpty() || fluid.isSame(belowNeighbour.type)) {
          neighborHeight = belowNeighbour.getOwnHeight();
          if (neighborHeight > 0) distance = f(own - f(neighborHeight - f(0.8888889)));
        }
      }
    } else if (neighborHeight > 0) {
      distance = f(own - neighborHeight);
    }
    if (distance !== 0) {
      flowX += direction.dx * distance;
      flowZ += direction.dz * distance;
    }
  }
  let flow = [flowX, 0, flowZ];
  if (fs.falling) {
    for (const direction of HORIZONTAL) {
      const blockPos = pos.relative(direction);
      if (isSolidFace(fluid, level, blockPos, direction) || isSolidFace(fluid, level, blockPos.above(), direction)) {
        const n = normalize(flow);
        flow = [n[0], n[1] - 6, n[2]];
        break;
      }
    }
  }
  return normalize(flow);
}

