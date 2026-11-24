// Ports of levelgen.feature.trunkplacers (26.3). placeTrunk returns the
// foliage attachments; logs go through the trunk setter (flags 19).
// Float maths keeps Java's float rounding (Math.fround) where vanilla uses floats.

import { UP, DOWN } from '../core/Direction.js';
import { BlockPos } from '../core/BlockPos.js';
import { sin, cos } from '../core/Mth.js';
import { validTreePos, isAirOrLeaves } from './TreeFeature.js';
import { randomHorizontal, allDirectionsShuffled, trySetValue } from './util.js';

const f = Math.fround;
const identity = s => s;

/** FoliagePlacer.FoliageAttachment */
export function attachment(pos, radiusOffsetXZ, doubleTrunk) {
  const size = doubleTrunk ? 2 : 1;
  return { pos, radiusOffsetXZ, foliageHeightOffset: 0, sizeX: size, sizeZ: size, doubleTrunk: !!doubleTrunk };
}

const axisModifier = (level, axis) => state => trySetValue(level.registry, state, 'axis', axis);

export class TrunkPlacer {
  constructor(baseHeight, heightRandA, heightRandB) {
    this.baseHeight = baseHeight;
    this.heightRandA = heightRandA;
    this.heightRandB = heightRandB;
  }
  getBaseHeight() { return this.baseHeight; }
  /** The tallest getTreeHeight can return (max-height mode). */
  getMaxHeight() { return this.baseHeight + this.heightRandA + this.heightRandB; }
  getTreeHeight(random) {
    return this.baseHeight + random.nextInt(this.heightRandA + 1) + random.nextInt(this.heightRandB + 1);
  }
  static placeBelowTrunkBlock(level, trunkSetter, random, pos, tree) {
    const state = tree.belowTrunkProvider.getOptionalState(level, random, pos);
    if (state != null) trunkSetter(pos, state);
  }
  placeLog(level, trunkSetter, random, pos, tree, stateModifier = identity) {
    if (this.validTreePos(level, pos)) {
      trunkSetter(pos, stateModifier(tree.trunkProvider.getState(level, random, pos)));
      return true;
    }
    return false;
  }
  placeLogIfFree(level, trunkSetter, random, pos, tree) {
    if (this.isFree(level, pos)) this.placeLog(level, trunkSetter, random, pos, tree);
  }
  validTreePos(level, pos) { return validTreePos(level, pos); }
  isFree(level, pos) { return this.validTreePos(level, pos) || level.isInTag(level.getBlockState(pos), 'logs'); }
}

export class StraightTrunkPlacer extends TrunkPlacer {
  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, origin.below(), tree);
    for (let y = 0; y < treeHeight; y++) this.placeLog(level, trunkSetter, random, origin.above(y), tree);
    return [attachment(origin.above(treeHeight), 0, false)];
  }
}

export class GiantTrunkPlacer extends TrunkPlacer {
  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    const below = origin.below();
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below, tree);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below.east(), tree);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below.south(), tree);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below.south().east(), tree);
    for (let hh = 0; hh < treeHeight; hh++) {
      this.placeLogIfFree(level, trunkSetter, random, origin.offset(0, hh, 0), tree);
      if (hh < treeHeight - 1) {
        this.placeLogIfFree(level, trunkSetter, random, origin.offset(1, hh, 0), tree);
        this.placeLogIfFree(level, trunkSetter, random, origin.offset(1, hh, 1), tree);
        this.placeLogIfFree(level, trunkSetter, random, origin.offset(0, hh, 1), tree);
      }
    }
    return [attachment(origin.above(treeHeight), 0, true)];
  }
}

export class MegaJungleTrunkPlacer extends GiantTrunkPlacer {
  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    const attachments = [...super.placeTrunk(level, trunkSetter, random, treeHeight, origin, tree)];
    for (let branchHeight = treeHeight - 2 - random.nextInt(4); branchHeight > Math.trunc(treeHeight / 2); branchHeight -= 2 + random.nextInt(4)) {
      const angle = f(random.nextFloat() * f(Math.PI * 2));
      let bx = 0, bz = 0;
      for (let b = 0; b < 5; b++) {
        bx = Math.trunc(f(1.5 + f(cos(angle) * b)));
        bz = Math.trunc(f(1.5 + f(sin(angle) * b)));
        this.placeLog(level, trunkSetter, random, origin.offset(bx, branchHeight - 3 + Math.trunc(b / 2), bz), tree);
      }
      attachments.push(attachment(origin.offset(bx, branchHeight, bz), -2, false));
    }
    return attachments;
  }
}

export class ForkingTrunkPlacer extends TrunkPlacer {
  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, origin.below(), tree);
    const attachments = [];
    const leanDirection = randomHorizontal(random);
    const leanHeight = treeHeight - random.nextInt(4) - 1;
    let leanSteps = 3 - random.nextInt(3);
    let tx = origin.x, tz = origin.z;
    let ey = null;
    for (let yo = 0; yo < treeHeight; yo++) {
      const yy = origin.y + yo;
      if (yo >= leanHeight && leanSteps > 0) {
        tx += leanDirection.dx;
        tz += leanDirection.dz;
        leanSteps--;
      }
      if (this.placeLog(level, trunkSetter, random, new BlockPos(tx, yy, tz), tree)) ey = yy + 1;
    }
    if (ey != null) attachments.push(attachment(new BlockPos(tx, ey, tz), 1, false));

    tx = origin.x; tz = origin.z;
    const branchDirection = randomHorizontal(random);
    if (branchDirection !== leanDirection) {
      const branchPos = leanHeight - random.nextInt(2) - 1;
      let branchSteps = 1 + random.nextInt(3);
      ey = null;
      for (let yo = branchPos; yo < treeHeight && branchSteps > 0; branchSteps--) {
        if (yo >= 1) {
          const yy = origin.y + yo;
          tx += branchDirection.dx;
          tz += branchDirection.dz;
          if (this.placeLog(level, trunkSetter, random, new BlockPos(tx, yy, tz), tree)) ey = yy + 1;
        }
        yo++;
      }
      if (ey != null) attachments.push(attachment(new BlockPos(tx, ey, tz), 0, false));
    }
    return attachments;
  }
}

export class DarkOakTrunkPlacer extends TrunkPlacer {
  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    const attachments = [];
    const below = origin.below();
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below, tree);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below.east(), tree);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below.south(), tree);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, below.south().east(), tree);
    const leanDirection = randomHorizontal(random);
    const leanHeight = treeHeight - random.nextInt(4);
    let leanSteps = 2 - random.nextInt(3);
    const { x, y, z } = origin;
    let tx = x, tz = z;
    const ey = y + treeHeight - 1;
    for (let dy = 0; dy < treeHeight; dy++) {
      if (dy >= leanHeight && leanSteps > 0) {
        tx += leanDirection.dx;
        tz += leanDirection.dz;
        leanSteps--;
      }
      const pos = new BlockPos(tx, y + dy, tz);
      if (isAirOrLeaves(level, pos)) {
        this.placeLog(level, trunkSetter, random, pos, tree);
        this.placeLog(level, trunkSetter, random, pos.east(), tree);
        this.placeLog(level, trunkSetter, random, pos.south(), tree);
        this.placeLog(level, trunkSetter, random, pos.east().south(), tree);
      }
    }
    attachments.push(attachment(new BlockPos(tx, ey, tz), 0, true));
    for (let ox = -1; ox <= 2; ox++) {
      for (let oz = -1; oz <= 2; oz++) {
        if ((ox < 0 || ox > 1 || oz < 0 || oz > 1) && random.nextInt(3) <= 0) {
          const length = random.nextInt(3) + 2;
          for (let branchY = 0; branchY < length; branchY++) {
            this.placeLog(level, trunkSetter, random, new BlockPos(x + ox, ey - branchY - 1, z + oz), tree);
          }
          attachments.push(attachment(new BlockPos(x + ox, ey, z + oz), 0, false));
        }
      }
    }
    return attachments;
  }
}

export class FancyTrunkPlacer extends TrunkPlacer {
  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    const height = treeHeight + 2;
    const trunkHeight = Math.floor(height * 0.618);
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, origin.below(), tree);
    const clustersPerY = Math.min(1, Math.floor(1.382 + Math.pow((1.0 * height) / 13.0, 2.0)));
    const trunkTop = origin.y + trunkHeight;
    let relativeY = height - 5;
    const foliageCoords = [{ attachment: attachment(origin.above(relativeY), 0, false), branchBase: trunkTop }];

    for (; relativeY >= 0; relativeY--) {
      const treeShape = FancyTrunkPlacer.treeShape(height, relativeY);
      if (!(treeShape < 0)) {
        for (let i = 0; i < clustersPerY; i++) {
          const radius = 1.0 * treeShape * (random.nextFloat() + 0.328);
          const angle = f(random.nextFloat() * 2.0) * Math.PI;
          const x = radius * Math.sin(angle) + 0.5;
          const z = radius * Math.cos(angle) + 0.5;
          const checkStart = origin.offset(Math.floor(x), relativeY - 1, Math.floor(z));
          const checkEnd = checkStart.above(5);
          if (this.makeLimb(level, trunkSetter, random, checkStart, checkEnd, false, tree)) {
            const dx = origin.x - checkStart.x;
            const dz = origin.z - checkStart.z;
            const branchHeight = checkStart.y - Math.sqrt(dx * dx + dz * dz) * 0.381;
            const branchTop = branchHeight > trunkTop ? trunkTop : Math.trunc(branchHeight);
            const checkBranchBase = new BlockPos(origin.x, branchTop, origin.z);
            if (this.makeLimb(level, trunkSetter, random, checkBranchBase, checkStart, false, tree)) {
              foliageCoords.push({ attachment: attachment(checkStart, 0, false), branchBase: checkBranchBase.y });
            }
          }
        }
      }
    }

    this.makeLimb(level, trunkSetter, random, origin, origin.above(trunkHeight), true, tree);
    this.makeBranches(level, trunkSetter, random, height, origin, foliageCoords, tree);
    const attachments = [];
    for (const coord of foliageCoords) {
      if (FancyTrunkPlacer.trimBranches(height, coord.branchBase - origin.y)) attachments.push(coord.attachment);
    }
    return attachments;
  }

  makeLimb(level, trunkSetter, random, startPos, endPos, doPlace, tree) {
    if (!doPlace && startPos.equals(endPos)) return true;
    const delta = endPos.offset(-startPos.x, -startPos.y, -startPos.z);
    const steps = Math.max(Math.abs(delta.x), Math.abs(delta.y), Math.abs(delta.z));
    const dx = f(delta.x / steps), dy = f(delta.y / steps), dz = f(delta.z / steps);
    for (let i = 0; i <= steps; i++) {
      const pos = startPos.offset(Math.floor(f(0.5 + f(i * dx))), Math.floor(f(0.5 + f(i * dy))), Math.floor(f(0.5 + f(i * dz))));
      if (doPlace) {
        this.placeLog(level, trunkSetter, random, pos, tree, axisModifier(level, FancyTrunkPlacer.getLogAxis(startPos, pos)));
      } else if (!this.isFree(level, pos)) {
        return false;
      }
    }
    return true;
  }

  static getLogAxis(startPos, pos) {
    const xdiff = Math.abs(pos.x - startPos.x);
    const zdiff = Math.abs(pos.z - startPos.z);
    const maxdiff = Math.max(xdiff, zdiff);
    if (maxdiff > 0) return xdiff === maxdiff ? 'x' : 'z';
    return 'y';
  }

  static trimBranches(height, localY) { return localY >= height * 0.2; }

  makeBranches(level, trunkSetter, random, height, origin, foliageCoords, tree) {
    for (const endCoord of foliageCoords) {
      const branchBase = endCoord.branchBase;
      const baseCoord = new BlockPos(origin.x, branchBase, origin.z);
      if (!baseCoord.equals(endCoord.attachment.pos) && FancyTrunkPlacer.trimBranches(height, branchBase - origin.y)) {
        this.makeLimb(level, trunkSetter, random, baseCoord, endCoord.attachment.pos, true, tree);
      }
    }
  }

  static treeShape(height, y) {
    if (y < f(height * f(0.3))) return -1;
    const radius = f(height / 2);
    const adjacent = f(radius - y);
    let distance = f(Math.sqrt(f(f(radius * radius) - f(adjacent * adjacent))));
    if (adjacent === 0) distance = radius;
    else if (Math.abs(adjacent) >= radius) return 0;
    return f(distance * 0.5);
  }
}

export class CherryTrunkPlacer extends TrunkPlacer {
  constructor(baseHeight, heightRandA, heightRandB, branchCount, branchHorizontalLength, branchStartOffsetFromTop, branchEndOffsetFromTop) {
    super(baseHeight, heightRandA, heightRandB);
    this.branchCount = branchCount;
    this.branchHorizontalLength = branchHorizontalLength;
    this.branchStartOffsetFromTop = branchStartOffsetFromTop;
    // UniformInt.of(min, max - 1)
    const { min, max } = branchStartOffsetFromTop;
    this.secondBranchStartOffsetFromTop = { min, max: max - 1, sample: r => r.nextInt(max - 1 - min + 1) + min };
    this.branchEndOffsetFromTop = branchEndOffsetFromTop;
  }

  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, origin.below(), tree);
    const firstBranchOffsetFromOrigin = Math.max(0, treeHeight - 1 + this.branchStartOffsetFromTop.sample(random));
    let secondBranchOffsetFromOrigin = Math.max(0, treeHeight - 1 + this.secondBranchStartOffsetFromTop.sample(random));
    if (secondBranchOffsetFromOrigin >= firstBranchOffsetFromOrigin) secondBranchOffsetFromOrigin++;
    const branchCount = this.branchCount.sample(random);
    const hasMiddleBranch = branchCount === 3;
    const hasBothSideBranches = branchCount >= 2;
    const trunkHeight = hasMiddleBranch ? treeHeight
      : hasBothSideBranches ? Math.max(firstBranchOffsetFromOrigin, secondBranchOffsetFromOrigin) + 1
        : firstBranchOffsetFromOrigin + 1;
    for (let y = 0; y < trunkHeight; y++) this.placeLog(level, trunkSetter, random, origin.above(y), tree);
    const attachments = [];
    if (hasMiddleBranch) attachments.push(attachment(origin.above(trunkHeight), 0, false));
    const treeDirection = randomHorizontal(random);
    const sideways = axisModifier(level, treeDirection.axis);
    attachments.push(this.generateBranch(level, trunkSetter, random, treeHeight, origin, tree, sideways, treeDirection,
      firstBranchOffsetFromOrigin, firstBranchOffsetFromOrigin < trunkHeight - 1));
    if (hasBothSideBranches) {
      attachments.push(this.generateBranch(level, trunkSetter, random, treeHeight, origin, tree, sideways, treeDirection.opposite,
        secondBranchOffsetFromOrigin, secondBranchOffsetFromOrigin < trunkHeight - 1));
    }
    return attachments;
  }

  generateBranch(level, trunkSetter, random, treeHeight, origin, tree, sideways, branchDirection, offsetFromOrigin, middleContinuesUpwards) {
    let logPos = origin.above(offsetFromOrigin);
    const branchEndPosOffsetFromOrigin = treeHeight - 1 + this.branchEndOffsetFromTop.sample(random);
    const extendBranchAwayFromTrunk = middleContinuesUpwards || branchEndPosOffsetFromOrigin < offsetFromOrigin;
    const distanceToTrunk = this.branchHorizontalLength.sample(random) + (extendBranchAwayFromTrunk ? 1 : 0);
    const branchEndPos = origin.relative(branchDirection, distanceToTrunk).above(branchEndPosOffsetFromOrigin);
    const stepsHorizontally = extendBranchAwayFromTrunk ? 2 : 1;
    for (let i = 0; i < stepsHorizontally; i++) {
      logPos = logPos.relative(branchDirection);
      this.placeLog(level, trunkSetter, random, logPos, tree, sideways);
    }
    const verticalDirection = branchEndPos.y > logPos.y ? UP : DOWN;
    while (true) {
      const distance = Math.abs(logPos.x - branchEndPos.x) + Math.abs(logPos.y - branchEndPos.y) + Math.abs(logPos.z - branchEndPos.z);
      if (distance === 0) return attachment(branchEndPos.above(), 0, false);
      const chanceToGrowVertically = f(Math.abs(branchEndPos.y - logPos.y) / distance);
      const growVertically = random.nextFloat() < chanceToGrowVertically;
      logPos = logPos.relative(growVertically ? verticalDirection : branchDirection);
      this.placeLog(level, trunkSetter, random, logPos, tree, growVertically ? identity : sideways);
    }
  }
}

export class BendingTrunkPlacer extends TrunkPlacer {
  constructor(baseHeight, heightRandA, heightRandB, minHeightForLeaves, bendLength) {
    super(baseHeight, heightRandA, heightRandB);
    this.minHeightForLeaves = minHeightForLeaves;
    this.bendLength = bendLength;
  }

  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    const direction = randomHorizontal(random);
    const logHeight = treeHeight - 1;
    let pos = origin;
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, pos.below(), tree);
    const foliagePoints = [];
    for (let i = 0; i <= logHeight; i++) {
      if (i + 1 >= logHeight + random.nextInt(2)) pos = pos.relative(direction);
      if (validTreePos(level, pos)) this.placeLog(level, trunkSetter, random, pos, tree);
      if (i >= this.minHeightForLeaves) foliagePoints.push(attachment(pos, 0, false));
      pos = pos.above();
    }
    const dirLength = this.bendLength.sample(random);
    for (let i = 0; i <= dirLength; i++) {
      if (validTreePos(level, pos)) this.placeLog(level, trunkSetter, random, pos, tree);
      foliagePoints.push(attachment(pos, 0, false));
      pos = pos.relative(direction);
    }
    return foliagePoints;
  }
}

export class UpwardsBranchingTrunkPlacer extends TrunkPlacer {
  constructor(baseHeight, heightRandA, heightRandB, extraBranchSteps, placeBranchPerLogProbability, extraBranchLength, canGrowThroughTag) {
    super(baseHeight, heightRandA, heightRandB);
    this.extraBranchSteps = extraBranchSteps;
    this.placeBranchPerLogProbability = f(placeBranchPerLogProbability);
    this.extraBranchLength = extraBranchLength;
    this.canGrowThroughTag = canGrowThroughTag;
  }

  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    const attachments = [];
    for (let heightPos = 0; heightPos < treeHeight; heightPos++) {
      const currentHeight = origin.y + heightPos;
      const logPos = new BlockPos(origin.x, currentHeight, origin.z);
      if (this.placeLog(level, trunkSetter, random, logPos, tree)
        && heightPos < treeHeight - 1
        && random.nextFloat() < this.placeBranchPerLogProbability) {
        const branchDir = randomHorizontal(random);
        const branchLen = this.extraBranchLength.sample(random);
        const branchPos = Math.max(0, branchLen - this.extraBranchLength.sample(random) - 1);
        const branchSteps = this.extraBranchSteps.sample(random);
        this.placeBranch(level, trunkSetter, random, treeHeight, tree, attachments, logPos, currentHeight, branchDir, branchPos, branchSteps);
      }
      if (heightPos === treeHeight - 1) {
        attachments.push(attachment(new BlockPos(origin.x, currentHeight + 1, origin.z), 0, false));
      }
    }
    return attachments;
  }

  placeBranch(level, trunkSetter, random, treeHeight, tree, attachments, logPos, currentHeight, branchDir, branchPos, branchSteps) {
    let heightAlongBranch = currentHeight + branchPos;
    let logX = logPos.x, logZ = logPos.z;
    let branchPlacementIndex = branchPos;
    while (branchPlacementIndex < treeHeight && branchSteps > 0) {
      if (branchPlacementIndex >= 1) {
        const placementHeight = currentHeight + branchPlacementIndex;
        logX += branchDir.dx;
        logZ += branchDir.dz;
        heightAlongBranch = placementHeight;
        const pos = new BlockPos(logX, placementHeight, logZ);
        if (this.placeLog(level, trunkSetter, random, pos, tree)) heightAlongBranch = placementHeight + 1;
        attachments.push(attachment(pos, 0, false));
      }
      branchPlacementIndex++;
      branchSteps--;
    }
    if (heightAlongBranch - currentHeight > 1) {
      const foliagePos = new BlockPos(logX, heightAlongBranch, logZ);
      attachments.push(attachment(foliagePos, 0, false));
      attachments.push(attachment(foliagePos.below(2), 0, false));
    }
  }

  validTreePos(level, pos) {
    return super.validTreePos(level, pos) || level.isInTag(level.getBlockState(pos), this.canGrowThroughTag);
  }
}

export class PoplarTrunkPlacer extends TrunkPlacer {
  constructor(baseHeight, heightRandA, heightRandB, trunkHeightAboveBranches, branchAmount) {
    super(baseHeight, heightRandA, heightRandB);
    this.trunkHeightAboveBranches = trunkHeightAboveBranches;
    this.branchAmount = branchAmount;
  }

  placeTrunk(level, trunkSetter, random, treeHeight, origin, tree) {
    TrunkPlacer.placeBelowTrunkBlock(level, trunkSetter, random, origin.below(), tree);
    const trunkHeightUpToFoliageBranches = treeHeight - this.trunkHeightAboveBranches.sample(random);
    for (let y = 0; y < treeHeight; y++) {
      this.placeLog(level, trunkSetter, random, origin.above(y), tree);
      const directions = allDirectionsShuffled(random).filter(d => d.axis !== 'y');
      if (trunkHeightUpToFoliageBranches - 1 === y) {
        const branches = this.branchAmount.sample(random);
        for (let x = 0; x < branches; x++) {
          const branchDirection = directions[x];
          this.placeLog(level, trunkSetter, random, origin.above(y).relative(branchDirection), tree, axisModifier(level, branchDirection.axis));
        }
      }
    }
    return [attachment(origin.above(trunkHeightUpToFoliageBranches), 0, false)];
  }
}
