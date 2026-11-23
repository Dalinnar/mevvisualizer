// Ports of HopperBlock, ChestBlock (+ TrappedChestBlock, CopperChestBlock),
// BarrelBlock, ShulkerBoxBlock, DispenserBlock and DropperBlock (26.3).
//
// Dispenser item behaviours (placing blocks, buckets, bone meal, shooting
// projectiles, ...) are not ported: every item uses the default behaviour,
// which drops it as an item entity. Item entities arrive with M5, so dropped
// items disappear for now (reported through level.onDrop).

import { Block, UPDATE_CLIENTS } from './Block.js';
import { DOWN, UP } from '../core/Direction.js';
import { TickPriority } from '../level/LevelTicks.js';
import {
  ChestBlockEntity, BarrelBlockEntity, ShulkerBoxBlockEntity, DispenserBlockEntity, CompoundContainer,
  getRedstoneSignalFromContainer,
} from '../blockentity/Containers.js';
import { HopperBlockEntity, addItem, getContainerAt } from '../blockentity/HopperBlockEntity.js';
import { PrimedTnt } from '../entity/PrimedTnt.js';
import { MINECART_TYPES } from '../entity/Minecarts.js';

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
    const behavior = DISPENSE_BEHAVIORS[itemStack.item?.name] ?? defaultDispense;
    be.setItem(slot, behavior(level, state, pos, itemStack));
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
};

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

/** DefaultDispenseItemBehavior: drop one item in front (as an item entity). */
function defaultDispense(level, state, pos, itemStack) {
  const one = itemStack.split(1);
  level.onDrop?.(one, pos.relative(level.registry.getValue(state, 'facing')));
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
