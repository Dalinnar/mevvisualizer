// BucketItem / SolidBucketItem (26.3) and BucketPickup.pickupBlock, shared by
// players (Engine.placeItem) and dispensers.

import { UPDATE_ALL, UPDATE_IMMEDIATE } from '../blocks/Block.js';
import { WATER, LAVA, sourceState, isLiquidBlockContainer, canPlaceLiquid, placeLiquid, createLegacyBlock } from '../level/Fluids.js';

/** Bucket item -> fluid it holds (BucketItem.content); mob buckets hold water. */
export function bucketFluid(itemName) {
  if (itemName === 'minecraft:lava_bucket') return LAVA;
  if (itemName === 'minecraft:bucket' || itemName === 'minecraft:powder_snow_bucket') return null;
  return itemName.endsWith('_bucket') ? WATER : null;
}

/** BlockBehaviour.canBeReplaced(state, fluid): replaceable or not solid (end portals / gateways never). */
function canBeReplacedByFluid(level, state) {
  const R = level.registry, name = level.blockOf(state).name;
  if (name === 'minecraft:end_portal' || name === 'minecraft:end_gateway') return false;
  return R.canBeReplaced(state) || !R.isSolid(state);
}

/**
 * BucketItem.emptyContents: water waterlogs a waterloggable block; otherwise
 * a replaceable or non-solid block is broken (with drops) and the source
 * placed (its onPlace schedules the fluid tick). `hit` ({ pos, face }) is the
 * clicked block for players: when the fluid cannot go into `pos`, it goes in
 * front of the clicked face. Powder snow buckets place powder snow in air.
 * @returns {boolean} whether the bucket was emptied
 */
export function emptyContents(level, itemName, pos, hit = null, { sneaking = false, creative = false } = {}) {
  const R = level.registry;
  if (!level.isInValidBounds(pos)) return false;
  if (itemName === 'minecraft:powder_snow_bucket') {
    // SolidBucketItem.emptyContents
    if (!R.isAir(level.getBlockState(pos))) return false;
    level.setBlockAndUpdate(pos, R.block('powder_snow').defaultBlockState());
    return true;
  }
  const content = bucketFluid(itemName);
  if (!content) return false;
  const blockState = level.getBlockState(pos);
  const mayReplace = canBeReplacedByFluid(level, blockState);
  const isContainer = isLiquidBlockContainer(level, blockState);
  const placeLiquidHere = mayReplace || (isContainer && canPlaceLiquid(level, pos, blockState, content, creative));
  const canPlaceFluidInsideBlock = R.isAir(blockState) || (placeLiquidHere && (!sneaking || hit == null));
  if (!canPlaceFluidInsideBlock) {
    return hit != null && emptyContents(level, itemName, hit.pos.relative(hit.face), null, { sneaking, creative });
  }
  if (isContainer && content === WATER) {
    placeLiquid(level, pos, blockState, sourceState('water'));
    return true;
  }
  if (mayReplace && !R.isLiquid(blockState)) level.destroyBlock(pos, true);
  const source = createLegacyBlock(level, sourceState(content.kind));
  return level.setBlock(pos, source, UPDATE_ALL | UPDATE_IMMEDIATE) || R.isFluidSource(blockState);
}

/**
 * BucketPickup.pickupBlock: a water/lava source or powder snow is taken
 * (replaced by air), a waterlogged block is drained (and broken if it cannot
 * stay dry). @returns the filled bucket's item name, or null
 */
export function pickupBlock(level, pos, state) {
  const block = level.blockOf(state);
  if (block.isA('LiquidBlock')) {
    if (block.get(state, 'level') !== 0) return null;
    level.setBlock(pos, level.AIR, UPDATE_ALL | UPDATE_IMMEDIATE);
    return block.name === 'minecraft:lava' ? 'minecraft:lava_bucket' : 'minecraft:water_bucket';
  }
  if (block.isA('PowderSnowBlock')) {
    level.setBlock(pos, level.AIR, UPDATE_ALL | UPDATE_IMMEDIATE);
    return 'minecraft:powder_snow_bucket';
  }
  if (block.isA('BubbleColumnBlock')) {
    level.setBlock(pos, level.AIR, UPDATE_ALL | UPDATE_IMMEDIATE);
    return 'minecraft:water_bucket';
  }
  if (block.propByName.has('waterlogged')) { // SimpleWaterloggedBlock
    if (!block.get(state, 'waterlogged')) return null;
    level.setBlockAndUpdate(pos, block.with(state, 'waterlogged', false));
    if (!block.canSurvive(state, level, pos)) level.destroyBlock(pos, true);
    return 'minecraft:water_bucket';
  }
  return null;
}

/** Is there something a bucket picks up at pos (ClipContext.Fluid.SOURCE_ONLY target)? */
export function hasPickableFluid(level, pos) {
  const s = level.getBlockState(pos);
  return level.registry.isFluidSource(s) || level.blockOf(s).isA('PowderSnowBlock');
}
