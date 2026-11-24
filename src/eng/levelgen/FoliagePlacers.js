// Ports of levelgen.feature.foliageplacers (26.3), the ones sapling trees use
// (bush and pine leaves only come from world generation).

import { BlockPos } from '../core/BlockPos.js';
import { HORIZONTAL, UP, DOWN } from '../core/Direction.js';
import { clamp } from '../core/Mth.js';
import { validTreePos, isWaterSourceAt } from './TreeFeature.js';
import { trySetValue } from './util.js';

const f = Math.fround;
const isPositive = dir => dir.dx + dir.dy + dir.dz > 0;
const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);

export class FoliagePlacer {
  constructor(radius, offset) {
    this.radius = radius;
    this.offset = offset;
  }

  /** FoliagePlacer.createFoliage: draws the offset, then places. */
  createFoliage(level, setter, random, tree, treeHeight, attachment, foliageHeight, leafRadius) {
    this.placeFoliage(level, setter, random, tree, treeHeight, attachment, foliageHeight, leafRadius, this.offset.sample(random));
  }

  foliageRadius(random, trunkHeight) { return this.radius.sample(random); }

  shouldSkipLocationSigned(random, dx, y, dz, currentRadius, doubleTrunk) {
    let minDx, minDz;
    if (doubleTrunk) {
      minDx = Math.min(Math.abs(dx), Math.abs(dx - 1));
      minDz = Math.min(Math.abs(dz), Math.abs(dz - 1));
    } else {
      minDx = Math.abs(dx);
      minDz = Math.abs(dz);
    }
    return this.shouldSkipLocation(random, minDx, y, minDz, currentRadius, doubleTrunk);
  }

  placeLeavesRow(level, setter, random, tree, origin, currentRadius, y, doubleTrunk) {
    const offset = doubleTrunk ? 1 : 0;
    for (let dx = -currentRadius; dx <= currentRadius + offset; dx++) {
      for (let dz = -currentRadius; dz <= currentRadius + offset; dz++) {
        if (!this.shouldSkipLocationSigned(random, dx, y, dz, currentRadius, doubleTrunk)) {
          FoliagePlacer.tryPlaceLeaf(level, setter, random, tree, origin.offset(dx, y, dz));
        }
      }
    }
  }

  placeLeavesRowWithHangingLeavesBelow(level, setter, random, tree, origin, currentRadius, y, doubleTrunk, hangingLeavesChance, hangingLeavesExtensionChance) {
    this.placeLeavesRow(level, setter, random, tree, origin, currentRadius, y, doubleTrunk);
    const offset = doubleTrunk ? 1 : 0;
    const logPos = origin.below();
    for (const alongEdge of HORIZONTAL) {
      const toEdge = alongEdge.clockWise;
      const offsetToEdge = isPositive(toEdge) ? currentRadius + offset : currentRadius;
      let pos = origin.offset(0, y - 1, 0).relative(toEdge, offsetToEdge).relative(alongEdge, -currentRadius);
      for (let offsetAlongEdge = -currentRadius; offsetAlongEdge < currentRadius + offset; offsetAlongEdge++) {
        const leavesAbove = setter.isSet(pos.relative(UP));
        if (leavesAbove && FoliagePlacer.tryPlaceExtension(level, setter, random, tree, hangingLeavesChance, logPos, pos)) {
          FoliagePlacer.tryPlaceExtension(level, setter, random, tree, hangingLeavesExtensionChance, logPos, pos.relative(DOWN));
        }
        pos = pos.relative(alongEdge);
      }
    }
  }

  static tryPlaceExtension(level, setter, random, tree, chance, logPos, pos) {
    if (manhattan(pos, logPos) >= 7) return false;
    return random.nextFloat() > chance ? false : FoliagePlacer.tryPlaceLeaf(level, setter, random, tree, pos);
  }

  static tryPlaceLeaf(level, setter, random, tree, pos) {
    const R = level.registry;
    const current = level.getBlockState(pos);
    const isPersistent = R.hasProperty(current, 'persistent') && R.getValue(current, 'persistent');
    if (!isPersistent && validTreePos(level, pos)) {
      let state = tree.foliageProvider.getState(level, random, pos);
      if (R.hasProperty(state, 'waterlogged')) state = R.setValue(state, 'waterlogged', isWaterSourceAt(level, pos));
      setter.set(pos, state);
      return true;
    }
    return false;
  }
}

export class BlobFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, height) {
    super(radius, offset);
    this.height = height;
  }
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const foliageHeightWithOffset = foliageHeight + att.foliageHeightOffset;
    for (let yo = offset; yo >= offset - foliageHeightWithOffset; yo--) {
      const currentRadius = Math.max(leafRadius + att.radiusOffsetXZ - 1 - Math.trunc(yo / 2), 0);
      this.placeLeavesRow(level, setter, random, tree, att.pos, currentRadius, yo, att.doubleTrunk);
    }
  }
  foliageHeight() { return this.height; }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    return dx === currentRadius && dz === currentRadius && (random.nextInt(2) === 0 || y === 0);
  }
}

export class FancyFoliagePlacer extends BlobFoliagePlacer {
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    for (let yo = offset; yo >= offset - foliageHeight; yo--) {
      const currentRadius = leafRadius + (yo !== offset && yo !== offset - foliageHeight ? 1 : 0);
      this.placeLeavesRow(level, setter, random, tree, att.pos, currentRadius, yo, att.doubleTrunk);
    }
  }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    const sx = f(dx + 0.5), sz = f(dz + 0.5);
    return f(f(sx * sx) + f(sz * sz)) > currentRadius * currentRadius;
  }
}

export class SpruceFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, trunkHeight) {
    super(radius, offset);
    this.trunkHeight = trunkHeight;
  }
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    let currentRadius = random.nextInt(2);
    let maxRadius = 1;
    let minRadius = 0;
    const foliageHeightWithOffset = foliageHeight + att.foliageHeightOffset;
    for (let yo = offset; yo >= -foliageHeightWithOffset; yo--) {
      this.placeLeavesRow(level, setter, random, tree, att.pos, currentRadius, yo, att.doubleTrunk);
      if (currentRadius >= maxRadius) {
        currentRadius = minRadius;
        minRadius = 1;
        maxRadius = Math.min(maxRadius + 1, leafRadius + att.radiusOffsetXZ);
      } else {
        currentRadius++;
      }
    }
  }
  foliageHeight(random, treeHeight) { return Math.max(4, treeHeight - this.trunkHeight.sample(random)); }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    return dx === currentRadius && dz === currentRadius && currentRadius > 0;
  }
}

export class MegaPineFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, crownHeight) {
    super(radius, offset);
    this.crownHeight = crownHeight;
  }
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const foliagePos = att.pos;
    let prevRadius = 0;
    const foliageHeightWithOffset = foliageHeight + att.foliageHeightOffset;
    for (let yy = foliagePos.y - foliageHeightWithOffset + offset; yy <= foliagePos.y + offset; yy++) {
      const yo = foliagePos.y - yy;
      const smoothRadius = leafRadius + att.radiusOffsetXZ + Math.floor(f(f(yo / foliageHeightWithOffset) * 3.5));
      const jaggedRadius = yo > 0 && smoothRadius === prevRadius && (yy & 1) === 0 ? smoothRadius + 1 : smoothRadius;
      this.placeLeavesRow(level, setter, random, tree, new BlockPos(foliagePos.x, yy, foliagePos.z), jaggedRadius, 0, att.doubleTrunk);
      prevRadius = smoothRadius;
    }
  }
  foliageHeight(random) { return this.crownHeight.sample(random); }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    return dx + dz >= 7 ? true : dx * dx + dz * dz > currentRadius * currentRadius;
  }
}

export class MegaJungleFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, height) {
    super(radius, offset);
    this.height = height;
  }
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const leafHeight = (att.doubleTrunk ? foliageHeight : 1 + random.nextInt(2)) + att.foliageHeightOffset;
    for (let yo = offset; yo >= offset - leafHeight; yo--) {
      const currentRadius = leafRadius + att.radiusOffsetXZ + 1 - yo;
      this.placeLeavesRow(level, setter, random, tree, att.pos, currentRadius, yo, att.doubleTrunk);
    }
  }
  foliageHeight() { return this.height; }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    return dx + dz >= 7 ? true : dx * dx + dz * dz > currentRadius * currentRadius;
  }
}

export class DarkOakFoliagePlacer extends FoliagePlacer {
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const pos = att.pos.above(offset);
    const doubleTrunk = att.doubleTrunk;
    if (doubleTrunk) {
      this.placeLeavesRow(level, setter, random, tree, pos, leafRadius + 2, -1, doubleTrunk);
      this.placeLeavesRow(level, setter, random, tree, pos, leafRadius + 3, 0, doubleTrunk);
      this.placeLeavesRow(level, setter, random, tree, pos, leafRadius + 2, 1, doubleTrunk);
      if (random.nextBoolean()) this.placeLeavesRow(level, setter, random, tree, pos, leafRadius, 2, doubleTrunk);
    } else {
      this.placeLeavesRow(level, setter, random, tree, pos, leafRadius + 2, -1, doubleTrunk);
      this.placeLeavesRow(level, setter, random, tree, pos, leafRadius + 1, 0, doubleTrunk);
    }
  }
  foliageHeight() { return 4; }
  shouldSkipLocationSigned(random, dx, y, dz, currentRadius, doubleTrunk) {
    return y !== 0 || !doubleTrunk || (dx !== -currentRadius && dx < currentRadius) || (dz !== -currentRadius && dz < currentRadius)
      ? super.shouldSkipLocationSigned(random, dx, y, dz, currentRadius, doubleTrunk)
      : true;
  }
  shouldSkipLocation(random, dx, y, dz, currentRadius, doubleTrunk) {
    if (y === -1 && !doubleTrunk) return dx === currentRadius && dz === currentRadius;
    return y === 1 ? dx + dz > currentRadius * 2 - 2 : false;
  }
}

export class AcaciaFoliagePlacer extends FoliagePlacer {
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const doubleTrunk = att.doubleTrunk;
    const foliagePos = att.pos.above(offset);
    const foliageHeightWithOffset = foliageHeight + att.foliageHeightOffset;
    this.placeLeavesRow(level, setter, random, tree, foliagePos, leafRadius + att.radiusOffsetXZ, -1 - foliageHeightWithOffset, doubleTrunk);
    this.placeLeavesRow(level, setter, random, tree, foliagePos, leafRadius - 1, -foliageHeightWithOffset, doubleTrunk);
    this.placeLeavesRow(level, setter, random, tree, foliagePos, leafRadius + att.radiusOffsetXZ - 1, 0, doubleTrunk);
  }
  foliageHeight() { return 0; }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    return y === 0
      ? (dx > 1 || dz > 1) && dx !== 0 && dz !== 0
      : dx === currentRadius && dz === currentRadius && currentRadius > 0;
  }
}

export class CherryFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, height, wideBottomLayerHoleChance, cornerHoleChance, hangingLeavesChance, hangingLeavesExtensionChance) {
    super(radius, offset);
    this.height = height;
    this.wideBottomLayerHoleChance = f(wideBottomLayerHoleChance);
    this.cornerHoleChance = f(cornerHoleChance);
    this.hangingLeavesChance = f(hangingLeavesChance);
    this.hangingLeavesExtensionChance = f(hangingLeavesExtensionChance);
  }
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const doubleTrunk = att.doubleTrunk;
    const foliagePos = att.pos.above(offset);
    const currentRadius = leafRadius + att.radiusOffsetXZ - 1;
    const foliageHeightWithOffset = foliageHeight + att.foliageHeightOffset;
    this.placeLeavesRow(level, setter, random, tree, foliagePos, currentRadius - 2, foliageHeightWithOffset - 3, doubleTrunk);
    this.placeLeavesRow(level, setter, random, tree, foliagePos, currentRadius - 1, foliageHeightWithOffset - 4, doubleTrunk);
    for (let y = foliageHeightWithOffset - 5; y >= 0; y--) {
      this.placeLeavesRow(level, setter, random, tree, foliagePos, currentRadius, y, doubleTrunk);
    }
    this.placeLeavesRowWithHangingLeavesBelow(level, setter, random, tree, foliagePos, currentRadius, -1, doubleTrunk,
      this.hangingLeavesChance, this.hangingLeavesExtensionChance);
    this.placeLeavesRowWithHangingLeavesBelow(level, setter, random, tree, foliagePos, currentRadius - 1, -2, doubleTrunk,
      this.hangingLeavesChance, this.hangingLeavesExtensionChance);
  }
  foliageHeight(random) { return this.height.sample(random); }
  shouldSkipLocation(random, dx, y, dz, currentRadius) {
    if (y === -1 && (dx === currentRadius || dz === currentRadius) && random.nextFloat() < this.wideBottomLayerHoleChance) return true;
    const corner = dx === currentRadius && dz === currentRadius;
    const wideLayer = currentRadius > 2;
    return wideLayer
      ? corner || (dx + dz > currentRadius * 2 - 2 && random.nextFloat() < this.cornerHoleChance)
      : corner && random.nextFloat() < this.cornerHoleChance;
  }
}

export class RandomSpreadFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, foliageHeight, leafPlacementAttempts) {
    super(radius, offset);
    this.foliageHeightProvider = foliageHeight;
    this.leafPlacementAttempts = leafPlacementAttempts;
  }
  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius) {
    const origin = att.pos;
    for (let i = 0; i < this.leafPlacementAttempts; i++) {
      const dx = random.nextInt(leafRadius) - random.nextInt(leafRadius);
      const dy = random.nextInt(foliageHeight) - random.nextInt(foliageHeight);
      const dz = random.nextInt(leafRadius) - random.nextInt(leafRadius);
      FoliagePlacer.tryPlaceLeaf(level, setter, random, tree, origin.offset(dx, dy, dz));
    }
  }
  foliageHeight(random) { return this.foliageHeightProvider.sample(random); }
  shouldSkipLocation() { return false; }
}

export class PoplarFoliagePlacer extends FoliagePlacer {
  constructor(radius, offset, height, sideHoleChance) {
    super(radius, offset);
    this.height = height;
    this.sideHoleChance = f(sideHoleChance);
  }

  placeFoliage(level, setter, random, tree, treeHeight, att, foliageHeight, leafRadius, offset) {
    const doubleTrunk = att.doubleTrunk;
    const foliagePos = att.pos.above(offset);
    const currentRadius = leafRadius + att.radiusOffsetXZ - 1;
    const flip = random.nextBoolean();
    const h = foliageHeight + att.foliageHeightOffset;
    const row = (radius, y) => this.placePoplarRow(level, setter, random, tree, foliagePos, radius, y, doubleTrunk, h, flip);
    row(currentRadius - 2, h - 1);
    row(currentRadius - 1, h - 2);
    row(currentRadius - 1, h - 3);
    for (let y = h - 4; y >= 1; y--) row(currentRadius, y);
    this.replaceLeavesWithLog(level, setter, tree, random, foliagePos, currentRadius, h - 4, doubleTrunk, h, flip);
    row(currentRadius - 1, 0);
    row(clamp(currentRadius - 2, 1, 2), -1);
  }

  replaceLeavesWithLog(level, setter, tree, random, origin, currentRadius, y, doubleTrunk, foliageHeight, flip) {
    const offset = doubleTrunk ? 1 : 0;
    for (let dx = -currentRadius; dx <= currentRadius + offset; dx++) {
      for (let dz = -currentRadius; dz <= currentRadius + offset; dz++) {
        const absDz = Math.abs(dz), absDx = Math.abs(dx);
        const cut = this.getCornerBlocksToCut(dx, dz, currentRadius, this.shouldRowBePartialRhombusShape(foliageHeight, y), flip);
        if (PoplarFoliagePlacer.isWithinRhombusShape(currentRadius, absDx, absDz, cut, 2)
          && ((absDz === 0 && currentRadius - absDx >= 4) || (absDx === 0 && currentRadius - absDz >= 4))) {
          const pos = origin.offset(dx, y, dz);
          // tryPlaceLog: only where the foliage provider's state is
          if (level.getBlockState(pos) === tree.foliageProvider.getState(level, random, pos)) {
            const log = trySetValue(level.registry, tree.trunkProvider.getState(level, random, pos), 'axis', absDz === 0 ? 'x' : 'z');
            setter.set(pos, log);
          }
        }
      }
    }
  }

  foliageHeight(random) { return this.height.sample(random); }

  placePoplarRow(level, setter, random, tree, origin, currentRadius, y, doubleTrunk, foliageHeight, flip) {
    const offset = doubleTrunk ? 1 : 0;
    for (let dx = -currentRadius; dx <= currentRadius + offset; dx++) {
      for (let dz = -currentRadius; dz <= currentRadius + offset; dz++) {
        if (!this.shouldSkipPoplar(random, dx, y, dz, currentRadius, foliageHeight, flip)) {
          FoliagePlacer.tryPlaceLeaf(level, setter, random, tree, origin.offset(dx, y, dz));
        }
      }
    }
  }

  shouldSkipPoplar(random, dx, y, dz, currentRadius, foliageHeight, flip) {
    const partial = this.shouldRowBePartialRhombusShape(foliageHeight, y);
    const cut = this.getCornerBlocksToCut(dx, dz, currentRadius, partial, flip);
    const absDx = Math.abs(dx), absDz = Math.abs(dz);
    const isRhombusEdgeBlock = absDx === currentRadius || absDz === currentRadius;
    if (partial && isRhombusEdgeBlock) return true;
    const additionalSideRemoval = random.nextFloat() <= this.sideHoleChance ? 1 : 0;
    return !PoplarFoliagePlacer.isWithinRhombusShape(currentRadius, absDx, absDz, cut, additionalSideRemoval);
  }

  getCornerBlocksToCut(dx, dz, currentRadius, partial, flip) {
    const small = flip ? (dx > 0 && dz > 0) || (dz < 0 && dx < 0) : (dx > 0 && dz < 0) || (dz > 0 && dx < 0);
    return small ? currentRadius - 1 : partial ? currentRadius + 1 : currentRadius;
  }

  static isWithinRhombusShape(currentRadius, absDx, absDz, cut, additionalSideRemoval) {
    return absDx + absDz <= currentRadius * 2 - (cut + additionalSideRemoval);
  }

  shouldRowBePartialRhombusShape(foliageHeight, y) { return foliageHeight - 1 === y || foliageHeight - 2 === y; }
}
