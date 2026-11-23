// Ports of HopperBlock, ChestBlock (+ TrappedChestBlock, CopperChestBlock),
// BarrelBlock, ShulkerBoxBlock, DispenserBlock and DropperBlock (26.3).
//
// Dispenser item behaviours ported: TNT, minecarts, flint and steel (primes
// TNT, lights campfires / candles / candle cakes; it does not place fire:
// fire is not simulated), buckets (pick up and place water / lava sources and
// powder snow, waterlog blocks; fluids do not flow) and shulker boxes (placed
// with their contents). Every other item uses the default behaviour
// (DefaultDispenseItemBehavior): it is shot out as an item entity. Droppers
// put the item into the container in front, or shoot it.

import { Block, UPDATE_CLIENTS, UPDATE_ALL, UPDATE_IMMEDIATE } from './Block.js';
import { ItemStack } from '../item/ItemStack.js';
import { AABB } from '../phys/AABB.js';
import { TntBlock } from './TntBlock.js';
import { DOWN, UP } from '../core/Direction.js';
import { TickPriority } from '../level/LevelTicks.js';
import {
  ChestBlockEntity, BarrelBlockEntity, ShulkerBoxBlockEntity, DispenserBlockEntity, CompoundContainer,
  getRedstoneSignalFromContainer,
} from '../blockentity/Containers.js';
import { HopperBlockEntity, addItem, getContainerAt, hopperEntityInside } from '../blockentity/HopperBlockEntity.js';
import { PrimedTnt } from '../entity/PrimedTnt.js';
import { MINECART_TYPES } from '../entity/Minecarts.js';
import { spawnItem } from '../entity/ItemEntity.js';

/** Containers.updateNeighboursAfterDestroy */
function updateNeighboursAfterDestroy(state, level, pos) {
  level.updateNeighbourForOutputSignal(pos, level.blockOf(state));
}

function signalFromBlockEntity(level, pos) {
  const be = level.getBlockEntity(pos);
  return be?.isContainer?.() ? getRedstoneSignalFromContainer(be) : 0;
}

export class HopperBlock extends Block {
  getStateForPlacement(state, level, pos) {
    return this.with(state, 'enabled', true);
  }

  onPlace(state, level, pos, oldState) {
    if (!this.is(oldState)) this.checkPoweredState(level, pos, state);
  }

  neighborChanged(state, level, pos) {
    this.checkPoweredState(level, pos, state);
  }

  checkPoweredState(level, pos, state) {
    const shouldBeOn = !level.hasNeighborSignal(pos);
    if (shouldBeOn !== this.get(state, 'enabled')) level.setBlock(pos, this.with(state, 'enabled', shouldBeOn), UPDATE_CLIENTS);
  }

  /** HopperBlock.entityInside: item entities inside the hopper are picked up. */
  entityInside(state, level, pos, entity) {
    const be = level.getBlockEntity(pos);
    if (be instanceof HopperBlockEntity) hopperEntityInside(level, pos, state, entity, be);
  }

  affectNeighborsAfterRemoval(state, level, pos) { updateNeighboursAfterDestroy(state, level, pos); }
  getAnalogOutputSignal(state, level, pos) { return signalFromBlockEntity(level, pos); }
  newBlockEntity(pos, state) { return new HopperBlockEntity(pos, state); }
}

export class ChestBlock extends Block {
  chestCanConnectTo(state) {
    if (this.isA('CopperChestBlock')) return this.registry.isInTag(state, 'copper_chests') && this.registry.hasProperty(state, 'type');
    return this.is(state);
  }

  getConnectedDirection(state) {
    const facing = this.registry.getValue(state, 'facing');
    return this.registry.getValue(state, 'type') === 'left' ? facing.clockWise : facing.counterClockWise;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    // (waterlogged chests schedule a water tick here: fluids are not simulated yet)
    const R = this.registry;
    if (this.chestCanConnectTo(neighbourState) && directionToNeighbour.isHorizontal()) {
      const neighbourType = R.getValue(neighbourState, 'type');
      if (this.get(state, 'type') === 'single' && neighbourType !== 'single'
        && this.get(state, 'facing') === R.getValue(neighbourState, 'facing')
        && this.getConnectedDirection(neighbourState) === directionToNeighbour.opposite) {
        return this.with(state, 'type', neighbourType === 'left' ? 'right' : 'left');
      }
    } else if (this.get(state, 'type') !== 'single' && this.getConnectedDirection(state) === directionToNeighbour) {
      return this.with(state, 'type', 'single');
    }
    return state;
  }

  /**
   * ChestBlock.getStateForPlacement (facing already set to face the player):
   * sneaking against the side of a single chest joins it in its direction;
   * otherwise a single chest with the same facing to the left or right joins.
   */
  getStateForPlacement(state, level, pos, ctx) {
    let type = 'single';
    let facing = this.get(state, 'facing');
    const clickedFace = ctx?.face;
    const sneaking = !!ctx?.sneaking;
    if (clickedFace && clickedFace.isHorizontal() && sneaking) {
      const neighbourFacing = this.candidatePartnerFacing(level, pos, clickedFace.opposite);
      if (neighbourFacing && neighbourFacing.axis !== clickedFace.axis) {
        facing = neighbourFacing;
        type = neighbourFacing.counterClockWise === clickedFace.opposite ? 'right' : 'left';
      }
    }
    if (type === 'single' && !sneaking) {
      if (facing === this.candidatePartnerFacing(level, pos, facing.clockWise)) type = 'left';
      else if (facing === this.candidatePartnerFacing(level, pos, facing.counterClockWise)) type = 'right';
    }
    let s = this.with(this.with(state, 'facing', facing), 'type', type);
    if (this.propByName.has('waterlogged')) s = this.with(s, 'waterlogged', false);
    return s;
  }

  /** ChestBlock.candidatePartnerFacing: the facing of a single chest it can join at that side, or null. */
  candidatePartnerFacing(level, pos, direction) {
    const state = level.getBlockState(pos.relative(direction));
    return this.chestCanConnectTo(state) && this.registry.getValue(state, 'type') === 'single' ? this.registry.getValue(state, 'facing') : null;
  }

  /** Chest block entity of this block type at pos (BlockEntityType.getBlockEntity). */
  chestEntityAt(level, pos) {
    const be = level.getBlockEntity(pos);
    return be instanceof ChestBlockEntity && be.isValidBlockState(level.getBlockState(pos)) ? be : null;
  }

  static isChestBlockedAt(level, pos) {
    // A conductive block above blocks the chest (sitting cats need entities).
    return level.isRedstoneConductor(level.getBlockState(pos.above()));
  }

  /** ChestBlock.getContainer: single chest, double chest (CompoundContainer) or null. */
  getContainer(state, level, pos, ignoreBeingBlocked) {
    const blocked = ignoreBeingBlocked ? () => false : ChestBlock.isChestBlockedAt;
    const be = this.chestEntityAt(level, pos);
    if (!be || blocked(level, pos)) return null;
    const type = this.get(state, 'type');
    if (type === 'single') return be;
    const neighborPos = pos.relative(this.getConnectedDirection(state));
    const neighbourState = level.getBlockState(neighborPos);
    if (this.is(neighbourState)) {
      const neighbourType = this.get(neighbourState, 'type');
      if (neighbourType !== 'single' && type !== neighbourType && this.get(neighbourState, 'facing') === this.get(state, 'facing')) {
        if (blocked(level, neighborPos)) return null;
        const neighbour = this.chestEntityAt(level, neighborPos);
        if (neighbour) {
          const isFirst = type === 'right';
          return isFirst ? new CompoundContainer(be, neighbour) : new CompoundContainer(neighbour, be);
        }
      }
    }
    return be;
  }

  affectNeighborsAfterRemoval(state, level, pos) { updateNeighboursAfterDestroy(state, level, pos); }
  getAnalogOutputSignal(state, level, pos) { return getRedstoneSignalFromContainer(this.getContainer(state, level, pos, false)); }
  newBlockEntity(pos, state) { return new ChestBlockEntity(pos, state, this.isA('TrappedChestBlock') ? 'TrappedChestBlock' : 'ChestBlock'); }
}

export class TrappedChestBlock extends ChestBlock {
  // Its signal is the number of players looking inside: always 0 here.
  isSignalSource() { return true; }
  ownSignal() { return 0; }
  getDirectSignal(state, level, pos, direction) { return direction === UP ? this.getSignal(state, level, pos, direction) : 0; }
}

export class BarrelBlock extends Block {
  affectNeighborsAfterRemoval(state, level, pos) { updateNeighboursAfterDestroy(state, level, pos); }
  getAnalogOutputSignal(state, level, pos) { return signalFromBlockEntity(level, pos); }
  newBlockEntity(pos, state) { return new BarrelBlockEntity(pos, state); }
}

export class ShulkerBoxBlock extends Block {
  affectNeighborsAfterRemoval(state, level, pos) { updateNeighboursAfterDestroy(state, level, pos); }
  getAnalogOutputSignal(state, level, pos) { return signalFromBlockEntity(level, pos); }
  newBlockEntity(pos, state) { return new ShulkerBoxBlockEntity(pos, state); }
}

export class DispenserBlock extends Block {
  neighborChanged(state, level, pos) {
    const shouldTrigger = level.hasNeighborSignal(pos) || level.hasNeighborSignal(pos.above());
    const isTriggered = this.get(state, 'triggered');
    if (shouldTrigger && !isTriggered) {
      level.scheduleTick(pos, this, 4);
      level.setBlock(pos, this.with(state, 'triggered', true), UPDATE_CLIENTS);
    } else if (!shouldTrigger && isTriggered) {
      level.setBlock(pos, this.with(state, 'triggered', false), UPDATE_CLIENTS);
    }
  }

  tick(state, level, pos) {
    this.dispenseFrom(level, state, pos);
  }

  dispenseFrom(level, state, pos) {
    const be = level.getBlockEntity(pos);
    if (!(be instanceof DispenserBlockEntity)) return;
    const slot = be.getRandomSlot(level.random);
    if (slot < 0) { level.onLevelEvent?.('dispense_fail', pos); return; }
    const itemStack = be.getItem(slot);
    be.setItem(slot, getDispenseMethod(itemStack)(level, state, pos, itemStack));
  }

  affectNeighborsAfterRemoval(state, level, pos) { updateNeighboursAfterDestroy(state, level, pos); }
  getAnalogOutputSignal(state, level, pos) { return signalFromBlockEntity(level, pos); }
  newBlockEntity(pos, state) { return new DispenserBlockEntity(pos, state, 'DispenserBlock'); }
}

/**
 * DispenserBlock.registerBehavior: item -> (level, state, pos, stack) => stack left in the slot.
 * Only the ported ones; every other item uses the default (drop).
 */
const DISPENSE_BEHAVIORS = {
  'minecraft:minecart': dispenseMinecart,
  'minecraft:chest_minecart': dispenseMinecart,
  'minecraft:hopper_minecart': dispenseMinecart,
  'minecraft:tnt_minecart': dispenseMinecart,
  'minecraft:furnace_minecart': dispenseMinecart,
  /** DispenseItemBehavior for TNT: a primed TNT in front of the dispenser. */
  'minecraft:tnt'(level, state, pos, itemStack) {
    const target = pos.relative(level.registry.getValue(state, 'facing'));
    level.addFreshEntity(new PrimedTnt(level, target.x + 0.5, target.y, target.z + 0.5));
    itemStack.shrink(1);
    level.onLevelEvent?.('dispense', pos);
    return itemStack;
  },
  'minecraft:flint_and_steel': dispenseFlintAndSteel,
  'minecraft:bucket': dispenseEmptyBucket,
  'minecraft:water_bucket': dispenseFilledBucket,
  'minecraft:lava_bucket': dispenseFilledBucket,
  'minecraft:powder_snow_bucket': dispenseFilledBucket,
  // mob buckets empty their water (the mob itself is not simulated)
  'minecraft:salmon_bucket': dispenseFilledBucket,
  'minecraft:cod_bucket': dispenseFilledBucket,
  'minecraft:pufferfish_bucket': dispenseFilledBucket,
  'minecraft:tropical_fish_bucket': dispenseFilledBucket,
  'minecraft:axolotl_bucket': dispenseFilledBucket,
  'minecraft:sulfur_cube_bucket': dispenseFilledBucket,
  'minecraft:tadpole_bucket': dispenseFilledBucket,
};

/** DispenserBlock.getDispenseMethod: shulker boxes (every colour) share one behaviour. */
function getDispenseMethod(itemStack) {
  const item = itemStack.item;
  if (!item) return defaultDispense;
  return DISPENSE_BEHAVIORS[item.name] ?? (item.block?.isA('ShulkerBoxBlock') ? dispenseShulkerBox : defaultDispense);
}

const facingOf = (level, state) => level.registry.getValue(state, 'facing');

/**
 * DefaultDispenseItemBehavior.consumeWithRemainder: one item is used; the
 * remainder (an empty or filled bucket) takes its place, or goes into the
 * dispenser, or is shot out when the dispenser is full.
 */
function consumeWithRemainder(level, state, pos, dispensed, remainder) {
  dispensed.shrink(1);
  if (dispensed.isEmpty()) return remainder;
  const rest = level.getBlockEntity(pos).insertItem(remainder);
  if (!rest.isEmpty()) {
    spawnItem(level, rest, 6, facingOf(level, state), getDispensePosition(level, state, pos));
    level.onLevelEvent?.('dispense', pos);
  }
  return dispensed;
}

/**
 * FlintAndSteelDispenseItemBehavior: lights an unlit campfire, candle or
 * candle cake, or primes TNT, in front. It always uses one durability unless
 * TNT could not be primed. (Placing fire in front of it is not simulated.)
 */
function dispenseFlintAndSteel(level, state, pos, dispensed) {
  let success = true;
  const targetPos = pos.relative(facingOf(level, state));
  const target = level.getBlockState(targetPos);
  const block = level.blockOf(target);
  const has = p => block.propByName.has(p);
  const unlit = () => has('lit') && !block.get(target, 'lit');
  const dry = () => !has('waterlogged') || !block.get(target, 'waterlogged');
  const canLight = (level.isInTag(target, 'campfires') && has('waterlogged') && unlit() && dry())
    || (level.isInTag(target, 'candles') && has('waterlogged') && unlit() && dry())
    || (level.isInTag(target, 'candle_cakes') && unlit());
  if (canLight) {
    level.setBlockAndUpdate(targetPos, block.with(target, 'lit', true));
  } else if (block.isA('TntBlock')) {
    if (TntBlock.prime(level, targetPos)) level.removeBlock(targetPos, false);
    else success = false;
  }
  if (success) dispensed.hurtAndBreak(1);
  level.onLevelEvent?.(success ? 'dispense' : 'dispense_fail', pos);
  return dispensed;
}

/** Bucket item -> fluid it holds, and the block a solid bucket places. */
const BUCKET_FLUID = { 'minecraft:lava_bucket': 'lava' };
const SOLID_BUCKET_BLOCK = { 'minecraft:powder_snow_bucket': 'powder_snow' };

/** BlockBehaviour.canBeReplaced(state, fluid): replaceable or not solid (end portals / gateways never). */
function canBeReplacedByFluid(level, state) {
  const R = level.registry, name = level.blockOf(state).name;
  if (name === 'minecraft:end_portal' || name === 'minecraft:end_gateway') return false;
  return R.canBeReplaced(state) || !R.isSolid(state);
}

/**
 * BucketItem.emptyContents (no player) / SolidBucketItem.emptyContents:
 * water waterlogs a waterloggable block; otherwise a replaceable or non-solid
 * block is broken (with drops) and the fluid source placed. Fluids do not
 * flow (not simulated).
 */
function emptyBucketContents(level, itemName, pos) {
  const R = level.registry;
  const solidBlock = SOLID_BUCKET_BLOCK[itemName];
  if (solidBlock) {
    if (!level.isInValidBounds(pos) || !R.isAir(level.getBlockState(pos))) return false;
    level.setBlockAndUpdate(pos, R.block(solidBlock).defaultBlockState());
    return true;
  }
  const fluid = BUCKET_FLUID[itemName] ?? 'water';
  const blockState = level.getBlockState(pos);
  const block = level.blockOf(blockState);
  const mayReplace = canBeReplacedByFluid(level, blockState);
  const waterloggable = block.propByName.has('waterlogged'); // SimpleWaterloggedBlock (LiquidBlockContainer)
  const placeLiquid = mayReplace || (waterloggable && fluid === 'water');
  if (!(R.isAir(blockState) || placeLiquid)) return false;
  if (waterloggable && fluid === 'water') {
    // SimpleWaterloggedBlock.placeLiquid
    if (!block.get(blockState, 'waterlogged')) level.setBlockAndUpdate(pos, block.with(blockState, 'waterlogged', true));
    return true;
  }
  if (mayReplace && !R.isLiquid(blockState)) level.destroyBlock(pos, true);
  const source = R.block(fluid).defaultBlockState(); // level=0: the source block
  return level.setBlock(pos, source, UPDATE_ALL | UPDATE_IMMEDIATE) || R.isFluidSource(blockState);
}

/** The filled-bucket behaviour: empty it in front and keep the empty bucket, else drop it like any item. */
function dispenseFilledBucket(level, state, pos, dispensed) {
  const target = pos.relative(facingOf(level, state));
  if (emptyBucketContents(level, dispensed.item.name, target)) {
    const result = consumeWithRemainder(level, state, pos, dispensed, new ItemStack(level.registry.items.get('minecraft:bucket'), 1));
    level.onLevelEvent?.('dispense', pos);
    return result;
  }
  return defaultDispense(level, state, pos, dispensed);
}

/**
 * BucketPickup.pickupBlock: a water/lava source or powder snow is taken
 * (replaced by air), a waterlogged block is drained. Returns the filled
 * bucket's item name, or null.
 */
function pickupBlock(level, pos, state) {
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

/** The empty-bucket behaviour: fill it from the block in front, else drop it like any item. */
function dispenseEmptyBucket(level, state, pos, dispensed) {
  const target = pos.relative(facingOf(level, state));
  const filled = pickupBlock(level, target, level.getBlockState(target));
  if (!filled) return defaultDispense(level, state, pos, dispensed);
  const result = consumeWithRemainder(level, state, pos, dispensed, new ItemStack(level.registry.items.get(filled), 1));
  level.onLevelEvent?.('dispense', pos);
  return result;
}

/**
 * ShulkerBoxDispenseBehavior: places the shulker box in front (facing away
 * from the dispenser, or up when there is a block under that spot), with its
 * contents. It fails into a block that cannot be replaced, or onto an entity
 * that blocks building (TNT, minecarts, falling blocks).
 */
function dispenseShulkerBox(level, state, pos, dispensed) {
  const R = level.registry;
  const facing = facingOf(level, state);
  const target = pos.relative(facing);
  const clickedFace = R.isAir(level.getBlockState(target.below())) ? facing : UP;
  let success = false;
  const block = dispensed.item.block;
  if (R.canBeReplaced(level.getBlockState(target)) && level.isInValidBounds(target)) {
    const placed = block.with(block.defaultBlockState(), 'facing', clickedFace);
    const box = new AABB(target.x, target.y, target.z, target.x + 1, target.y + 1, target.z + 1);
    const obstructed = level.getEntities(null, box, e => !e.removed && e.blocksBuilding()).length > 0;
    if (!obstructed && level.setBlock(target, placed, UPDATE_ALL | UPDATE_IMMEDIATE)) {
      level.getBlockEntity(target)?.applyComponentsFromItemStack?.(dispensed);
      block.setPlacedBy(level, target, level.getBlockState(target));
      dispensed.shrink(1);
      success = true;
    }
  }
  level.onLevelEvent?.(success ? 'dispense' : 'dispense_fail', pos);
  return dispensed;
}

/** MinecartDispenseItemBehavior: a cart on the rail in front (or on a rail one block below it), else the default drop. */
function dispenseMinecart(level, state, pos, itemStack) {
  const R = level.registry;
  const direction = R.getValue(state, 'facing');
  const spawnX = pos.x + 0.5 + direction.dx * 1.125;
  const spawnY = Math.floor(pos.y + 0.5) + direction.dy;
  const spawnZ = pos.z + 0.5 + direction.dz * 1.125;
  const front = pos.relative(direction);
  const blockFront = level.getBlockState(front);
  const isSlope = s => { const b = level.blockOf(s); return b.isA('BaseRailBlock') && b.get(s, 'shape').startsWith('ascending_'); };
  let yOffset;
  if (level.isInTag(blockFront, 'rails')) {
    yOffset = isSlope(blockFront) ? 0.6 : 0.1;
  } else {
    if (!R.isAir(blockFront)) return defaultDispense(level, state, pos, itemStack);
    const blockBelow = level.getBlockState(front.below());
    if (!level.isInTag(blockBelow, 'rails')) return defaultDispense(level, state, pos, itemStack);
    yOffset = direction.name !== 'down' && isSlope(blockBelow) ? -0.4 : -0.9;
  }
  const Cart = MINECART_TYPES[itemStack.item.name];
  level.addFreshEntity(new Cart(level, spawnX, spawnY + yOffset, spawnZ));
  itemStack.shrink(1);
  level.onLevelEvent?.('dispense', pos);
  return itemStack;
}

/** DispenserBlock.getDispensePosition: 0.7 blocks from the centre toward the front. */
export function getDispensePosition(level, state, pos, scale = 0.7) {
  const direction = level.registry.getValue(state, 'facing');
  return [pos.x + 0.5 + scale * direction.dx, pos.y + 0.5 + scale * direction.dy, pos.z + 0.5 + scale * direction.dz];
}

/** DefaultDispenseItemBehavior.execute: one item is shot out of the front as an item entity. */
function defaultDispense(level, state, pos, itemStack) {
  const direction = level.registry.getValue(state, 'facing');
  spawnItem(level, itemStack.split(1), 6, direction, getDispensePosition(level, state, pos));
  level.onLevelEvent?.('dispense', pos);
  return itemStack;
}

export class DropperBlock extends DispenserBlock {
  dispenseFrom(level, state, pos) {
    const be = level.getBlockEntity(pos);
    if (!(be instanceof DispenserBlockEntity)) return;
    const slot = be.getRandomSlot(level.random);
    if (slot < 0) { level.onLevelEvent?.('dispense_fail', pos); return; }
    const itemStack = be.getItem(slot);
    if (!itemStack.isEmpty()) {
      const direction = this.get(level.getBlockState(pos), 'facing');
      const into = getContainerAt(level, pos.relative(direction));
      let remaining;
      if (!into) {
        remaining = defaultDispense(level, state, pos, itemStack);
      } else {
        remaining = addItem(be, into, itemStack.copyWithCount(1), direction.opposite);
        if (remaining.isEmpty()) {
          remaining = itemStack.copy();
          remaining.shrink(1);
        } else {
          remaining = itemStack.copy();
        }
      }
      be.setItem(slot, remaining);
    }
  }

  newBlockEntity(pos, state) { return new DispenserBlockEntity(pos, state, 'DropperBlock'); }
}

export { TickPriority, DOWN };
