// Ports of the tree decorators sapling trees use (levelgen.feature.treedecorators)
// and the mangrove root placer (levelgen.feature.rootplacers), 26.3.

import { BlockPos } from '../core/BlockPos.js';
import { HORIZONTAL, SOUTH } from '../core/Direction.js';
import { TreeFeature, validTreePos, isWaterAt } from './TreeFeature.js';
import { shuffle, getRandom, randomHorizontal } from './util.js';

const f = Math.fround;

/** AlterGroundDecorator: podzol circles around the base of mega spruce/pine. */
export class AlterGroundDecorator {
  constructor(provider) { this.provider = provider; }

  place(context) {
    const positions = TreeFeature.getLowestTrunkOrRootOfTree(context);
    if (!positions.length) return;
    const minY = positions[0].y;
    for (const pos of positions.filter(p => p.y === minY)) {
      this.placeCircle(context, pos.west().north());
      this.placeCircle(context, pos.east().east().north());
      this.placeCircle(context, pos.west().south().south());
      this.placeCircle(context, pos.east().east().south().south());
      for (let i = 0; i < 5; i++) {
        const placement = context.random.nextInt(64);
        const xx = placement % 8;
        const zz = Math.trunc(placement / 8);
        if (xx === 0 || xx === 7 || zz === 0 || zz === 7) this.placeCircle(context, pos.offset(-3 + xx, 0, -3 + zz));
      }
    }
  }

  placeCircle(context, pos) {
    for (let xx = -2; xx <= 2; xx++) {
      for (let zz = -2; zz <= 2; zz++) {
        if (Math.abs(xx) !== 2 || Math.abs(zz) !== 2) this.placeBlockAt(context, pos.offset(xx, 0, zz));
      }
    }
  }

  placeBlockAt(context, pos) {
    for (let dy = 2; dy >= -3; dy--) {
      const cursor = pos.above(dy);
      const replaceWith = this.provider.getOptionalState(context.level, context.random, cursor);
      if (replaceWith != null) {
        context.setBlock(cursor, replaceWith);
        break;
      }
      if (!context.isAir(cursor) && dy < 0) break;
    }
  }
}

/** AttachedToLeavesDecorator: hanging mangrove propagules. */
export class AttachedToLeavesDecorator {
  constructor(probability, exclusionRadiusXZ, exclusionRadiusY, blockProvider, requiredEmptyBlocks, directions) {
    Object.assign(this, { probability: f(probability), exclusionRadiusXZ, exclusionRadiusY, blockProvider, requiredEmptyBlocks, directions });
  }

  place(context) {
    const blacklist = new Set();
    const random = context.random;
    for (const leafPos of shuffle([...context.leaves], random)) {
      const direction = getRandom(this.directions, random);
      const placementPos = leafPos.relative(direction);
      if (!blacklist.has(placementPos.key) && random.nextFloat() < this.probability && this.hasRequiredEmptyBlocks(context, leafPos, direction)) {
        const r = this.exclusionRadiusXZ, ry = this.exclusionRadiusY;
        for (let x = -r; x <= r; x++) for (let y = -ry; y <= ry; y++) for (let z = -r; z <= r; z++) blacklist.add(placementPos.offset(x, y, z).key);
        context.setBlock(placementPos, this.blockProvider.getState(context.level, random, placementPos));
      }
    }
  }

  hasRequiredEmptyBlocks(context, leafPos, direction) {
    for (let i = 1; i <= this.requiredEmptyBlocks; i++) {
      if (!context.isAir(leafPos.relative(direction, i))) return false;
    }
    return true;
  }
}

/** BeehiveDecorator: a bee nest facing south under the leaves. Bees are not simulated (their randoms are drawn). */
export class BeehiveDecorator {
  constructor(probability) { this.probability = f(probability); }

  place(context) {
    const { leaves, logs, random } = context;
    if (!logs.length) return;
    if (random.nextFloat() >= this.probability) return;
    const hiveY = leaves.length
      ? Math.max(leaves[0].y - 1, logs[0].y + 1)
      : Math.min(logs[0].y + 1 + random.nextInt(3), logs[logs.length - 1].y);
    // SPAWN_DIRECTIONS: horizontal directions except north (WORLDGEN_FACING.getOpposite())
    const spawnDirections = HORIZONTAL.filter(d => d !== SOUTH.opposite);
    const placements = logs.filter(p => p.y === hiveY).flatMap(p => spawnDirections.map(d => p.relative(d)));
    if (!placements.length) return;
    shuffle(placements, random);
    const hivePos = placements.find(p => context.isAir(p) && context.isAir(p.relative(SOUTH)));
    if (!hivePos) return;
    const nest = context.level.registry.block('bee_nest');
    context.setBlock(hivePos, nest.with(nest.defaultBlockState(), 'facing', SOUTH));
    // BeehiveBlockEntity.storeBee(Occupant.create(random.nextInt(599))) for 2-3 bees
    const numBees = 2 + random.nextInt(2);
    for (let i = 0; i < numBees; i++) random.nextInt(599);
  }
}

/** LeaveVineDecorator: vines hanging from the leaves (up to 5 long). */
export class LeaveVineDecorator {
  constructor(probability) { this.probability = f(probability); }

  place(context) {
    const random = context.random;
    for (const pos of context.leaves) {
      if (random.nextFloat() < this.probability) {
        const west = pos.west();
        if (context.isAir(west)) LeaveVineDecorator.addHangingVine(west, 'east', context);
      }
      if (random.nextFloat() < this.probability) {
        const east = pos.east();
        if (context.isAir(east)) LeaveVineDecorator.addHangingVine(east, 'west', context);
      }
      if (random.nextFloat() < this.probability) {
        const north = pos.north();
        if (context.isAir(north)) LeaveVineDecorator.addHangingVine(north, 'south', context);
      }
      if (random.nextFloat() < this.probability) {
        const south = pos.south();
        if (context.isAir(south)) LeaveVineDecorator.addHangingVine(south, 'north', context);
      }
    }
  }

  static addHangingVine(pos, side, context) {
    context.placeVine(pos, side);
    let maxDir = 4;
    for (let p = pos.below(); context.isAir(p) && maxDir > 0; maxDir--) {
      context.placeVine(p, side);
      p = p.below();
    }
  }
}

/** TrunkVineDecorator: vines on the logs (2 in 3 per side). */
export const TrunkVineDecorator = {
  place(context) {
    const random = context.random;
    for (const pos of context.logs) {
      if (random.nextInt(3) > 0) { const p = pos.west(); if (context.isAir(p)) context.placeVine(p, 'east'); }
      if (random.nextInt(3) > 0) { const p = pos.east(); if (context.isAir(p)) context.placeVine(p, 'west'); }
      if (random.nextInt(3) > 0) { const p = pos.north(); if (context.isAir(p)) context.placeVine(p, 'south'); }
      if (random.nextInt(3) > 0) { const p = pos.south(); if (context.isAir(p)) context.placeVine(p, 'north'); }
    }
  },
};

/** ShelfMushroomDecorator (standing trees: poplar). */
export class ShelfMushroomDecorator {
  constructor(probability) { this.placementProbability = f(probability); }

  place(context) {
    const random = context.random;
    if (random.nextFloat() >= this.placementProbability) return;
    const logs = context.logs;
    if (!logs.length) return;
    if (logs[0].y === logs[logs.length - 1].y) this.placeOnFallenLog(context, logs, random);
    else this.placeOnStandingTree(context, logs, random);
  }

  placeOnStandingTree(context, logs, random) {
    const first = randomHorizontal(random);
    const directions = [first, first.clockWise];
    const treeBaseY = logs[0].y;
    for (const logPos of logs) {
      const dy = logPos.y - treeBaseY;
      if (dy < 1 || dy > 4) continue;
      for (const facing of directions) {
        if (!(random.nextFloat() > 0.25) && this.tryPlaceOnStandingTree(context, logPos, facing, random)) break;
      }
    }
  }

  placeOnFallenLog(context, logs, random) {
    const first = logs[0], last = logs[logs.length - 1];
    const directions = first.x !== last.x ? [HORIZONTAL[0], HORIZONTAL[2]] : [HORIZONTAL[1], HORIZONTAL[3]];
    for (const logPos of logs) {
      for (const facing of directions) {
        if (!(random.nextFloat() > 0.25)) {
          const pos = logPos.offset(facing.dx, 0, facing.dz);
          if (ShelfMushroomDecorator.isReplaceable(context, pos) && !this.adjacentMushroom(context, pos) && !this.adjacentMushroom(context, logPos)) {
            this.placeMushroom(context, pos, facing, random);
          }
        }
      }
    }
  }

  tryPlaceOnStandingTree(context, logPos, facing, random) {
    const pos = logPos.offset(facing.dx, 0, facing.dz);
    if (!ShelfMushroomDecorator.isReplaceable(context, pos)) return false;
    if (this.isMushroom(context, pos.below())) return false;
    this.placeMushroom(context, pos, facing, random);
    return true;
  }

  placeMushroom(context, pos, facing, random) {
    const block = context.level.registry.block('shelf_mushroom');
    context.setBlock(pos, block.with(block.with(block.defaultBlockState(), 'age', random.nextInt(2)), 'facing', facing));
  }

  isMushroom(context, pos) { return context.level.blockOf(context.level.getBlockState(pos)).name === 'minecraft:shelf_mushroom'; }
  adjacentMushroom(context, pos) { return HORIZONTAL.some(d => this.isMushroom(context, pos.relative(d))); }
  static isReplaceable(context, pos) { return context.isReplaceable(pos) && !context.isWaterOrWaterNearby(pos); }
}

// ---- root placers ---------------------------------------------------------------------

/** MangroveRootPlacer (with RootPlacer's base methods). */
export class MangroveRootPlacer {
  /**
   * @param trunkOffsetY IntProvider
   * @param rootProvider state provider for roots
   * @param aboveRoot { provider, chance } or null (AboveRootPlacement)
   * @param placement { canGrowThroughTag, muddyRootsIn: Set<string> block names, muddyRootsProvider, maxRootWidth, maxRootLength, randomSkewChance }
   */
  constructor(trunkOffsetY, rootProvider, aboveRoot, placement) {
    this.trunkOffsetY = trunkOffsetY;
    this.rootProvider = rootProvider;
    this.aboveRoot = aboveRoot && { provider: aboveRoot.provider, chance: f(aboveRoot.chance) };
    this.placement = { ...placement, randomSkewChance: f(placement.randomSkewChance) };
  }

  getTrunkOrigin(origin, random) { return origin.above(this.trunkOffsetY.sample(random)); }

  placeRoots(level, rootSetter, random, origin, trunkOrigin, tree) {
    const rootPositions = [];
    for (let y = origin.y; y < trunkOrigin.y; y++) {
      if (!this.canPlaceRoot(level, new BlockPos(origin.x, y, origin.z))) return false;
    }
    rootPositions.push(trunkOrigin.below());
    for (const dir of HORIZONTAL) {
      const pos = trunkOrigin.relative(dir);
      const inDirection = [];
      if (!this.simulateRoots(level, random, pos, dir, trunkOrigin, inDirection, 0)) return false;
      rootPositions.push(...inDirection);
      rootPositions.push(trunkOrigin.relative(dir));
    }
    for (const rootPos of rootPositions) this.placeRoot(level, rootSetter, random, rootPos, tree);
    return true;
  }

  simulateRoots(level, random, rootPos, dir, rootOrigin, rootPositions, layer) {
    const maxRootLength = this.placement.maxRootLength;
    if (layer === maxRootLength || rootPositions.length > maxRootLength) return false;
    for (const pos of this.potentialRootPositions(rootPos, dir, random, rootOrigin)) {
      if (this.canPlaceRoot(level, pos)) {
        rootPositions.push(pos);
        if (!this.simulateRoots(level, random, pos, dir, rootOrigin, rootPositions, layer + 1)) return false;
      }
    }
    return true;
  }

  potentialRootPositions(pos, prevDir, random, rootOrigin) {
    const below = pos.below();
    const nextTo = pos.relative(prevDir);
    const width = Math.abs(pos.x - rootOrigin.x) + Math.abs(pos.y - rootOrigin.y) + Math.abs(pos.z - rootOrigin.z);
    const { maxRootWidth, randomSkewChance } = this.placement;
    if (width > maxRootWidth - 3 && width <= maxRootWidth) {
      return random.nextFloat() < randomSkewChance ? [below, nextTo.below()] : [below];
    } else if (width > maxRootWidth) {
      return [below];
    } else if (random.nextFloat() < randomSkewChance) {
      return [below];
    }
    return random.nextBoolean() ? [nextTo] : [below];
  }

  canPlaceRoot(level, pos) {
    return validTreePos(level, pos) || level.isInTag(level.getBlockState(pos), this.placement.canGrowThroughTag);
  }

  placeRoot(level, rootSetter, random, pos, tree) {
    if (this.placement.muddyRootsIn.has(level.blockOf(level.getBlockState(pos)).name)) {
      const muddy = this.placement.muddyRootsProvider.getState(level, random, pos);
      rootSetter(pos, this.waterlogged(level, pos, muddy));
      return;
    }
    if (!this.canPlaceRoot(level, pos)) return;
    rootSetter(pos, this.waterlogged(level, pos, this.rootProvider.getState(level, random, pos)));
    if (this.aboveRoot) {
      const above = pos.above();
      if (random.nextFloat() < this.aboveRoot.chance && level.registry.isAir(level.getBlockState(above))) {
        rootSetter(above, this.waterlogged(level, above, this.aboveRoot.provider.getState(level, random, above)));
      }
    }
  }

  /** RootPlacer.getPotentiallyWaterloggedState */
  waterlogged(level, pos, state) {
    const R = level.registry;
    return R.hasProperty(state, 'waterlogged') ? R.setValue(state, 'waterlogged', isWaterAt(level, pos)) : state;
  }
}

