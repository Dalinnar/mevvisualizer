// Port of levelgen.feature.TreeFeature (26.3) with its FeatureSize classes,
// the leaf-distance pass (updateLeaves) and StructureTemplate.updateShapeAtEdge.
//
// A sapling grows on the real level: every log, leaf and decoration is set
// with flags 19 (UPDATE_NEIGHBORS | UPDATE_CLIENTS | UPDATE_KNOWN_SHAPE), so
// neighbours get block updates in placement order; then the leaf distances
// are written and the blocks on the edge of the tree get shape updates (this
// is what observers see).
//
// Positions are collected in Java HashSets (core/JavaHash.js): decorators walk
// them (sorted by y, stable) and draw randoms per entry, and updateLeaves pops
// them in table order, so the order has to be vanilla's.
//
// Max-height mode (level.treeGrowth !== 'vanilla'): getTreeHeight returns
// base + randA + randB instead of drawing; if the tallest tree does not fit,
// the next lower height is tried (down to the base height) with the random
// rewound, so the result is always a tree vanilla could have grown.

import { BlockPos } from '../core/BlockPos.js';
import { DIRECTIONS, DOWN, UP, NORTH, SOUTH, WEST, EAST } from '../core/Direction.js';
import { JavaHashSet } from '../core/JavaHash.js';
import { LeavesBlock } from '../blocks/LeavesBlock.js';
import { UPDATE_NEIGHBORS, UPDATE_CLIENTS, UPDATE_KNOWN_SHAPE } from '../blocks/Block.js';

/** TreeFeature.BLOCK_UPDATE_FLAGS */
export const TREE_UPDATE_FLAGS = UPDATE_NEIGHBORS | UPDATE_CLIENTS | UPDATE_KNOWN_SHAPE; // 19

// ---- FeatureSize ----------------------------------------------------------------

/** TwoLayersFeatureSize */
export function twoLayersFeatureSize(limit, lowerSize, upperSize, minClippedHeight = null) {
  return { minClippedHeight, getSizeAtHeight: (treeHeight, yo) => (yo < limit ? lowerSize : upperSize) };
}

/** ThreeLayersFeatureSize */
export function threeLayersFeatureSize(limit, upperLimit, lowerSize, middleSize, upperSize, minClippedHeight = null) {
  return {
    minClippedHeight,
    getSizeAtHeight: (treeHeight, yo) => (yo < limit ? lowerSize : yo >= treeHeight - upperLimit ? upperSize : middleSize),
  };
}

// ---- level predicates -------------------------------------------------------------

/** TreeFeature.validTreePos: air or #replaceable_by_trees */
export function validTreePos(level, pos) {
  const s = level.getBlockState(pos);
  return level.registry.isAir(s) || level.isInTag(s, 'replaceable_by_trees');
}

/** TreeFeature.isAirOrLeaves */
export function isAirOrLeaves(level, pos) {
  const s = level.getBlockState(pos);
  return level.registry.isAir(s) || level.isInTag(s, 'leaves');
}

export function isVine(level, pos) {
  return level.blockOf(level.getBlockState(pos)).name === 'minecraft:vine';
}

const isLava = (level, s) => level.blockOf(s).name === 'minecraft:lava';
/** FluidState.isSourceOfType(WATER) at pos */
export function isWaterSourceAt(level, pos) {
  const s = level.getBlockState(pos);
  return level.registry.isFluidSource(s) && !isLava(level, s);
}
/** FluidState.is(FluidTags.WATER) at pos (source or flowing) */
export function isWaterAt(level, pos) {
  const s = level.getBlockState(pos);
  return level.registry.hasFluid(s) && !isLava(level, s);
}

/** Java Set.iterator().next() */
function firstOf(set) {
  for (const k of set) return k;
  return undefined;
}

// ---- TreeFeature ------------------------------------------------------------------

export class TreeFeature {
  constructor({
    trunkProvider, trunkPlacer, foliageProvider, foliagePlacer, rootPlacer = null,
    minimumSize, decorators = [], ignoreVines = false, belowTrunkProvider,
  }) {
    this.trunkProvider = trunkProvider;
    this.trunkPlacer = trunkPlacer;
    this.foliageProvider = foliageProvider;
    this.foliagePlacer = foliagePlacer;
    this.rootPlacer = rootPlacer;
    this.minimumSize = minimumSize;
    this.decorators = decorators;
    this.ignoreVines = ignoreVines;
    this.belowTrunkProvider = belowTrunkProvider;
  }

  /** Feature.place: grows the tree at origin. @returns whether it was placed */
  place(level, random, origin) {
    const rootPositions = new JavaHashSet();
    const trunks = new JavaHashSet();
    const foliage = new JavaHashSet();
    const decorations = new JavaHashSet();
    const rootSetter = (pos, state) => { rootPositions.add(pos); level.setBlock(pos, state, TREE_UPDATE_FLAGS); };
    const trunkSetter = (pos, state) => { trunks.add(pos); level.setBlock(pos, state, TREE_UPDATE_FLAGS); };
    const foliageSetter = {
      set(pos, state) { foliage.add(pos); level.setBlock(pos, state, TREE_UPDATE_FLAGS); },
      isSet: pos => foliage.has(pos),
    };
    const decorationSetter = (pos, state) => { decorations.add(pos); level.setBlock(pos, state, TREE_UPDATE_FLAGS); };

    const result = this.doPlace(level, random, origin, rootSetter, trunkSetter, foliageSetter);
    if (!result || (trunks.size === 0 && foliage.size === 0)) return false;

    if (this.decorators.length) {
      const context = new DecoratorContext(level, decorationSetter, random, trunks, foliage, rootPositions);
      for (const decorator of this.decorators) decorator.place(context);
    }

    // BoundingBox.encapsulatingPositions(roots, trunks, foliage, decorations)
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const set of [rootPositions, trunks, foliage, decorations]) {
      for (const p of set) {
        if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.z < minZ) minZ = p.z;
        if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; if (p.z > maxZ) maxZ = p.z;
      }
    }
    const bounds = new Bounds(minX, minY, minZ, maxX, maxY, maxZ);
    const shape = updateLeaves(level, bounds, trunks, decorations, rootPositions);
    updateShapeAtEdge(level, 3, shape, bounds.minX, bounds.minY, bounds.minZ);
    return true;
  }

  doPlace(level, random, origin, rootSetter, trunkSetter, foliageSetter) {
    const maxMode = level.treeGrowth !== 'vanilla';
    const tp = this.trunkPlacer;
    const seed = random.seed;
    for (let height = tp.getMaxHeight(); ; height--) {
      if (maxMode) random.seed = seed;
      const treeHeight = maxMode ? height : tp.getTreeHeight(random);
      const foliageHeight = this.foliagePlacer.foliageHeight(random, treeHeight, this);
      const trunkHeight = treeHeight - foliageHeight;
      const leafRadius = this.foliagePlacer.foliageRadius(random, trunkHeight);
      const trunkOrigin = this.rootPlacer ? this.rootPlacer.getTrunkOrigin(origin, random) : origin;
      const minY = Math.min(origin.y, trunkOrigin.y);
      const maxY = Math.max(origin.y, trunkOrigin.y) + treeHeight + 1;
      // level.getMinY() + 1 / level.getMaxY() + 1 (vanilla getMaxY is inclusive; Level.maxY is exclusive)
      if (minY >= level.minY + 1 && maxY <= level.maxY) {
        const minClippedHeight = this.minimumSize.minClippedHeight;
        const clippedTreeHeight = this.getMaxFreeTreeHeight(level, treeHeight, trunkOrigin);
        if (clippedTreeHeight >= treeHeight || (minClippedHeight != null && clippedTreeHeight >= minClippedHeight)) {
          if (this.rootPlacer && !this.rootPlacer.placeRoots(level, rootSetter, random, origin, trunkOrigin, this)) {
            // roots that cannot be placed do not depend on the height
            return false;
          }
          const attachments = tp.placeTrunk(level, trunkSetter, random, clippedTreeHeight, trunkOrigin, this);
          for (const attachment of attachments) {
            this.foliagePlacer.createFoliage(level, foliageSetter, random, this, clippedTreeHeight, attachment, foliageHeight, leafRadius);
          }
          return true;
        }
      }
      if (!maxMode || height <= tp.baseHeight) return false;
    }
  }

  getMaxFreeTreeHeight(level, maxTreeHeight, treePos) {
    for (let y = 0; y <= maxTreeHeight + 1; y++) {
      const r = this.minimumSize.getSizeAtHeight(maxTreeHeight, y);
      for (let x = -r; x <= r; x++) {
        for (let z = -r; z <= r; z++) {
          const pos = treePos.offset(x, y, z);
          if (!this.trunkPlacer.isFree(level, pos) || (!this.ignoreVines && isVine(level, pos))) return y - 2;
        }
      }
    }
    return maxTreeHeight;
  }

  /** TreeFeature.getLowestTrunkOrRootOfTree */
  static getLowestTrunkOrRootOfTree(context) {
    const { roots, logs } = context;
    if (roots.length === 0) return [...logs];
    if (logs.length && roots[0].y === logs[0].y) return [...logs, ...roots];
    return [...roots];
  }
}

// ---- TreeDecorator.Context ---------------------------------------------------------

const byY = (a, b) => a.y - b.y;

export class DecoratorContext {
  constructor(level, decorationSetter, random, trunkSet, foliageSet, rootSet) {
    this.level = level;
    this.decorationSetter = decorationSetter;
    this.random = random;
    // ObjectArrayList(set) then a stable sort by y (Array.prototype.sort is stable)
    this.roots = [...rootSet].sort(byY);
    this.logs = [...trunkSet].sort(byY);
    this.leaves = [...foliageSet].sort(byY);
  }
  placeVine(pos, side) {
    const vine = this.level.registry.block('vine');
    this.setBlock(pos, vine.with(vine.defaultBlockState(), side, true));
  }
  setBlock(pos, state) { this.decorationSetter(pos, state); }
  isAir(pos) { return this.level.registry.isAir(this.level.getBlockState(pos)); }
  checkBlock(pos, predicate) { return predicate(this.level.getBlockState(pos)); }
  isReplaceable(pos) { return this.level.registry.canBeReplaced(this.level.getBlockState(pos)); }
  isWaterOrWaterNearby(pos) {
    const isWater = p => this.level.blockOf(this.level.getBlockState(p)).name === 'minecraft:water';
    return isWater(pos) || isWater(pos.east()) || isWater(pos.west()) || isWater(pos.north()) || isWater(pos.south());
  }
}

// ---- updateLeaves ------------------------------------------------------------------

class Bounds {
  constructor(minX, minY, minZ, maxX, maxY, maxZ) {
    Object.assign(this, { minX, minY, minZ, maxX, maxY, maxZ });
    this.xs = maxX - minX + 1; this.ys = maxY - minY + 1; this.zs = maxZ - minZ + 1;
  }
  isInside(p) {
    return p.x >= this.minX && p.x <= this.maxX && p.z >= this.minZ && p.z <= this.maxZ && p.y >= this.minY && p.y <= this.maxY;
  }
}

/** BitSetDiscreteVoxelShape (only fill / isFull / forAllFaces are needed). */
class VoxelBits {
  constructor(xs, ys, zs) {
    this.size = [xs, ys, zs];
    this.bits = new Uint8Array(xs * ys * zs);
  }
  index(x, y, z) { return (x * this.size[1] + y) * this.size[2] + z; }
  fill(x, y, z) { this.bits[this.index(x, y, z)] = 1; }
  isFull(x, y, z) { return this.bits[this.index(x, y, z)] === 1; }
}

function updateLeaves(level, bounds, logs, decorationSet, rootPositions) {
  const shape = new VoxelBits(bounds.xs, bounds.ys, bounds.zs);
  const MAX_DISTANCE = 7;
  const toCheck = [];
  for (let i = 0; i < MAX_DISTANCE; i++) toCheck.push(new JavaHashSet());

  for (const set of [decorationSet, rootPositions]) {
    for (const pos of set) {
      if (bounds.isInside(pos)) shape.fill(pos.x - bounds.minX, pos.y - bounds.minY, pos.z - bounds.minZ);
    }
  }

  let smallestDistance = 0;
  for (const p of logs) toCheck[0].add(p);

  while (true) {
    while (smallestDistance >= MAX_DISTANCE || toCheck[smallestDistance].size > 0) {
      if (smallestDistance >= MAX_DISTANCE) return shape;
      const set = toCheck[smallestDistance];
      const pos = firstOf(set);
      set.delete(pos);
      if (!bounds.isInside(pos)) continue;
      if (smallestDistance !== 0) {
        const state = level.getBlockState(pos);
        level.setBlock(pos, level.registry.setValue(state, 'distance', smallestDistance), TREE_UPDATE_FLAGS);
      }
      shape.fill(pos.x - bounds.minX, pos.y - bounds.minY, pos.z - bounds.minZ);
      for (const direction of DIRECTIONS) {
        const neighborPos = pos.relative(direction);
        if (!bounds.isInside(neighborPos)) continue;
        if (shape.isFull(neighborPos.x - bounds.minX, neighborPos.y - bounds.minY, neighborPos.z - bounds.minZ)) continue;
        const distance = LeavesBlock.getOptionalDistanceAt(level, level.getBlockState(neighborPos));
        if (distance != null) {
          const newDistance = Math.min(distance, smallestDistance + 1);
          if (newDistance < MAX_DISTANCE) {
            toCheck[newDistance].add(neighborPos);
            smallestDistance = Math.min(smallestDistance, newDistance);
          }
        }
      }
    }
    smallestDistance++;
  }
}

// ---- StructureTemplate.updateShapeAtEdge ----------------------------------------------

// AxisCycle: axis 0 = x, 1 = y, 2 = z.
const choose = (axis, x, y, z) => (axis === 0 ? x : axis === 1 ? y : z);
const NONE = { cycle: (x, y, z, axis) => choose(axis, x, y, z), cycleAxis: a => a };
const FORWARD = { cycle: (x, y, z, axis) => choose(axis, z, x, y), cycleAxis: a => (a + 1) % 3 };
const BACKWARD = { cycle: (x, y, z, axis) => choose(axis, y, z, x), cycleAxis: a => (a + 2) % 3 };
NONE.inverse = NONE; FORWARD.inverse = BACKWARD; BACKWARD.inverse = FORWARD;
const NEGATIVE = [WEST, DOWN, NORTH];
const POSITIVE = [EAST, UP, SOUTH];

/** DiscreteVoxelShape.forAllFaces */
function forAllFaces(shape, consumer) {
  for (const transform of [NONE, FORWARD, BACKWARD]) {
    const inverse = transform.inverse;
    const cAxis = inverse.cycleAxis(2);
    const aSize = shape.size[inverse.cycleAxis(0)];
    const bSize = shape.size[inverse.cycleAxis(1)];
    const cSize = shape.size[cAxis];
    const isFullT = (a, b, c) => shape.isFull(inverse.cycle(a, b, c, 0), inverse.cycle(a, b, c, 1), inverse.cycle(a, b, c, 2));
    for (let a = 0; a < aSize; a++) {
      for (let b = 0; b < bSize; b++) {
        let lastFull = false;
        for (let c = 0; c <= cSize; c++) {
          const full = c !== cSize && isFullT(a, b, c);
          if (!lastFull && full) {
            consumer(NEGATIVE[cAxis], inverse.cycle(a, b, c, 0), inverse.cycle(a, b, c, 1), inverse.cycle(a, b, c, 2));
          }
          if (lastFull && !full) {
            consumer(POSITIVE[cAxis], inverse.cycle(a, b, c - 1, 0), inverse.cycle(a, b, c - 1, 1), inverse.cycle(a, b, c - 1, 2));
          }
          lastFull = full;
        }
      }
    }
  }
}

function updateShapeAtEdge(level, updateMode, shape, startX, startY, startZ) {
  const flags = updateMode & -2;
  forAllFaces(shape, (direction, x, y, z) => {
    const pos = new BlockPos(startX + x, startY + y, startZ + z);
    const neighborPos = pos.relative(direction);
    const state = level.getBlockState(pos);
    const neighborState = level.getBlockState(neighborPos);
    const newState = level.updateShapeOf(state, pos, direction, neighborPos, neighborState);
    if (state !== newState) level.setBlock(pos, newState, flags);
    const newNeighborState = level.updateShapeOf(neighborState, neighborPos, direction.opposite, pos, newState);
    if (neighborState !== newNeighborState) level.setBlock(neighborPos, newNeighborState, flags);
  });
}
