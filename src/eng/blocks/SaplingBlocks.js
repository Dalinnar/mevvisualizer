// Ports of SaplingBlock, MangrovePropaguleBlock and AzaleaBlock (26.3) with
// the BonemealableBlock methods, and BoneMealItem.growCrop.
//
// level.treeGrowth picks the growth rules:
//  - 'max' (default): bone meal always works and grows the tree at once (no
//    45% roll, no stage 0 -> 1 step), the tree has the tallest height its
//    trunk placer allows (see levelgen/TreeFeature.js), and saplings do not
//    grow on random ticks. Everything else (tree variant, branches, leaves,
//    decorations) is vanilla, drawn from the level random.
//  - 'vanilla': the game's rules (45% per bone meal, two stages, random
//    ticks with light >= 9 and a 1 in 7 roll, random height).
//
// Not simulated: block light (random-tick growth reads sky light only),
// water ticks of waterlogged propagules, item drops of broken saplings.

import { Block } from './Block.js';
import { UP } from '../core/Direction.js';
import { UPDATE_CLIENTS, UPDATE_INVISIBLE, UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS } from './Block.js';
import { growerForBlock, TREE_GROWERS } from '../levelgen/TreeGrower.js';
import { isWaterSourceAt } from '../levelgen/TreeFeature.js';

const vanilla = level => level.treeGrowth === 'vanilla';
/** LevelHeightAccessor.isInsideBuildHeight */
const isInsideBuildHeight = (level, y) => y >= level.minY && y < level.maxY;
/** Block.UPDATE_INVISIBLE | UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS (260) */
const STAGE_FLAGS = UPDATE_INVISIBLE | UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS;

/** VegetationBlock survival: the block below must be in a tag. */
class VegetationLike extends Block {
  mayPlaceOn(state, level) { return level.isInTag(state, 'supports_vegetation'); }
  canSurvive(state, level, pos) { return this.mayPlaceOn(level.getBlockState(pos.below()), level, pos.below()); }
  updateShape(state, level, pos) { return !this.canSurvive(state, level, pos) ? level.AIR : state; }
}

export class SaplingBlock extends VegetationLike {
  get treeGrower() { return growerForBlock(this.name); }

  randomTick(state, level, pos) {
    if (!vanilla(level)) return;
    // getMaxLocalRawBrightness(pos.above()) >= 9: sky light only (no light engine)
    if (level.getEffectiveSkyBrightness(pos.above()) >= 9 && level.random.nextInt(7) === 0) {
      this.advanceTree(level, pos, state, level.random);
    }
  }

  advanceTree(level, pos, state, random) {
    if (this.get(state, 'stage') === 0) {
      level.setBlock(pos, level.registry.cycle(state, 'stage'), STAGE_FLAGS);
    } else {
      this.treeGrower.growTree(level, pos, state, random);
    }
  }

  // ---- BonemealableBlock ----
  isValidBonemealTarget(level, pos, state) {
    const grower = this.treeGrower;
    if (!grower.canGrow(level, pos, state)) return false;
    return isInsideBuildHeight(level, pos.y + (grower.getMinimumHeight(level) ?? 0));
  }
  isBonemealSuccess(level, pos, state) {
    return !vanilla(level) || level.random.nextFloat() < 0.45;
  }
  performBonemeal(level, pos, state) {
    if (vanilla(level)) this.advanceTree(level, pos, state, level.random);
    else this.treeGrower.growTree(level, pos, state, level.random);
  }
}

export class MangrovePropaguleBlock extends SaplingBlock {
  mayPlaceOn(state, level) { return level.isInTag(state, 'supports_mangrove_propagule'); }

  canSurvive(state, level, pos) {
    return this.get(state, 'hanging')
      ? level.isInTag(level.getBlockState(pos.above()), 'supports_hanging_mangrove_propagule')
      : super.canSurvive(state, level, pos);
  }

  updateShape(state, level, pos, directionToNeighbour) {
    return directionToNeighbour === UP && !this.canSurvive(state, level, pos) ? level.AIR : super.updateShape(state, level, pos);
  }

  /** Placed propagules stand (not hanging), fully grown, waterlogged in a water source. */
  getStateForPlacement(state, level, pos) {
    let s = this.with(this.defaultBlockState(), 'waterlogged', isWaterSourceAt(level, pos));
    return this.with(s, 'age', 4);
  }

  randomTick(state, level, pos) {
    if (!this.get(state, 'hanging')) {
      if (vanilla(level) && level.random.nextInt(7) === 0) this.advanceTree(level, pos, state, level.random);
    } else if (this.get(state, 'age') !== 4) {
      level.setBlock(pos, level.registry.cycle(state, 'age'), UPDATE_CLIENTS);
    }
  }

  isValidBonemealTarget(level, pos, state) {
    return !this.get(state, 'hanging') || this.get(state, 'age') !== 4;
  }
  isBonemealSuccess(level, pos, state) {
    return this.get(state, 'hanging') ? this.get(state, 'age') !== 4 : super.isBonemealSuccess(level, pos, state);
  }
  performBonemeal(level, pos, state) {
    if (this.get(state, 'hanging') && this.get(state, 'age') !== 4) {
      level.setBlock(pos, level.registry.cycle(state, 'age'), UPDATE_CLIENTS);
    } else {
      super.performBonemeal(level, pos, state);
    }
  }
}

/** Azalea and flowering azalea bushes: bone meal grows an azalea tree. */
export class AzaleaBlock extends VegetationLike {
  mayPlaceOn(state, level) { return level.isInTag(state, 'supports_azalea'); }

  isValidBonemealTarget(level, pos) {
    const minHeight = TREE_GROWERS.azalea.getMinimumHeight(level) ?? 0;
    return isInsideBuildHeight(level, pos.y + minHeight + 2) && !level.registry.hasFluid(level.getBlockState(pos.above()));
  }
  isBonemealSuccess(level) {
    return !vanilla(level) || level.random.nextFloat() < 0.45;
  }
  performBonemeal(level, pos, state) {
    TREE_GROWERS.azalea.growTree(level, pos, state, level.random);
  }
}

/**
 * BoneMealItem.growCrop: a bonemealable block that accepts it uses one bone
 * meal (even when the 45% roll fails). @returns whether bone meal was used
 */
export function growCrop(itemStack, level, pos) {
  const state = level.getBlockState(pos);
  const block = level.blockOf(state);
  if (typeof block.isValidBonemealTarget === 'function' && block.isValidBonemealTarget(level, pos, state)) {
    if (block.isBonemealSuccess(level, pos, state)) block.performBonemeal(level, pos, state);
    itemStack?.shrink(1);
    return true;
  }
  return false;
}
