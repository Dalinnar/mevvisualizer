// Ports of FallingBlock (sand, red sand, gravel), ConcretePowderBlock,
// AnvilBlock and DragonEggBlock (26.3).
//
// A falling block schedules a tick 2 gt after it is placed or a neighbour
// changes (5 for the dragon egg); on that tick it turns into a falling block
// entity if the block below is free (air, fire, liquid or replaceable).
//
// Simulator helpers (not vanilla): clicking an anvil stands for one repair
// that wears it down (anvil -> chipped -> damaged -> broken; vanilla does this
// with a 12% chance per repair); clicking the dragon egg teleports it.

import { Block, UPDATE_CLIENTS } from './Block.js';
import { DIRECTIONS } from '../core/Direction.js';
import { FallingBlockEntity, damageAnvil } from '../entity/FallingBlockEntity.js';

export class FallingBlock extends Block {
  getDelayAfterPlace() { return 2; }

  onPlace(state, level, pos) {
    level.scheduleTick(pos, this, this.getDelayAfterPlace());
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    level.scheduleTick(pos, this, this.getDelayAfterPlace());
    return super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  tick(state, level, pos) {
    if (FallingBlockEntity.isFree(level, level.getBlockState(pos.below())) && pos.y >= level.minY) {
      const entity = FallingBlockEntity.fall(level, pos, state);
      this.falling(entity);
    }
  }

  falling(entity) {}
}

/** Water touching concrete powder (fluids are approximated: a block holding a non-lava fluid). */
function canSolidify(level, state) {
  return level.registry.hasFluid(state) && level.blockOf(state).name !== 'minecraft:lava';
}

export class ConcretePowderBlock extends FallingBlock {
  get concrete() { return this.registry.byName.get(this.name.replace('_powder', '')); }

  onLand(level, pos, state, replacedBlock) {
    if (this.shouldSolidify(level, pos, replacedBlock)) level.setBlockAndUpdate(pos, this.concrete.defaultBlockState());
  }

  getStateForPlacement(state, level, pos) {
    return this.shouldSolidify(level, pos, level.getBlockState(pos)) ? this.concrete.defaultBlockState() : state;
  }

  shouldSolidify(level, pos, replacedBlock) {
    return canSolidify(level, replacedBlock) || this.touchesLiquid(level, pos);
  }

  /** ConcretePowderBlock.touchesLiquid */
  touchesLiquid(level, pos) {
    let testPos = pos;
    for (const direction of DIRECTIONS) {
      let blockState = level.getBlockState(testPos);
      if (direction.name !== 'down' || canSolidify(level, blockState)) {
        testPos = pos.relative(direction);
        blockState = level.getBlockState(testPos);
        if (canSolidify(level, blockState) && !level.isFaceSturdy(blockState, testPos, direction.opposite, 'FULL')) return true;
      }
    }
    return false;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return this.touchesLiquid(level, pos)
      ? this.concrete.defaultBlockState()
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }
}

export class AnvilBlock extends FallingBlock {
  /** Anvils hurt entities they land on (2 per block, max 40) and can be damaged by the fall. */
  falling(entity) { entity.setHurtsEntities(2, 40); }

  /** Simulator: a click is one repair that wears the anvil down; the damaged anvil breaks. */
  useWithoutItem(state, level, pos) {
    const next = damageAnvil(level, state);
    if (next === null) level.removeBlock(pos, false);
    else level.setBlock(pos, next, UPDATE_CLIENTS);
    return true;
  }
}

export class DragonEggBlock extends FallingBlock {
  getDelayAfterPlace() { return 5; }

  useWithoutItem(state, level, pos) {
    this.teleport(state, level, pos);
    return true;
  }

  /** DragonEggBlock.teleport: up to 1000 tries for an air block with something under it, within 16/8/16. */
  teleport(state, level, pos) {
    const random = level.random, R = level.registry;
    for (let i = 0; i < 1000; i++) {
      const testPos = pos.offset(random.nextInt(16) - random.nextInt(16), random.nextInt(8) - random.nextInt(8), random.nextInt(16) - random.nextInt(16));
      if (R.isAir(level.getBlockState(testPos)) && !R.isAir(level.getBlockState(testPos.below())) && level.isInValidBounds(testPos)) {
        level.setBlock(testPos, state, UPDATE_CLIENTS);
        level.removeBlock(pos, false);
        return;
      }
    }
  }
}
