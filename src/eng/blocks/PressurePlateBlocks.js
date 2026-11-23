// Ports of BasePressurePlateBlock, PressurePlateBlock and
// WeightedPressurePlateBlock (26.3).
//
// An entity inside an unpressed plate makes it count the entities in its touch
// box (14x4x14 pixels): wooden plates count every entity, stone and polished
// blackstone plates only living ones (none are simulated yet), weighted plates
// give ceil(min(count, max) / max * 15) (gold: max 15, iron: max 150). While
// pressed it re-counts every 20 gt (weighted: 10 gt). Power goes to the plate's
// neighbours and strongly into the block below.
//
// Simulator helper (not vanilla): clicking a plate counts as one entity
// stepping on it for one check, like a player walking over it.

import { Block, UPDATE_CLIENTS } from './Block.js';
import { UP } from '../core/Direction.js';
import { AABB } from '../phys/AABB.js';

/** BasePressurePlateBlock.TOUCH_AABB: Block.column(14, 0, 4) */
const TOUCH_AABB = new AABB(1 / 16, 0, 1 / 16, 15 / 16, 4 / 16, 15 / 16);

/** BlockSetType.pressurePlateSensitivity: MOBS for stone and polished blackstone, EVERYTHING otherwise. */
const MOBS_ONLY = new Set(['minecraft:stone_pressure_plate', 'minecraft:polished_blackstone_pressure_plate']);

export class BasePressurePlateBlock extends Block {
  getPressedTime() { return 20; }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.name === 'down' && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  canSurvive(state, level, pos) {
    const below = pos.below();
    return level.isFaceSturdy(level.getBlockState(below), below, UP, 'RIGID') || Block.canSupportCenter(level, below, UP);
  }

  tick(state, level, pos) {
    const signal = this.getSignalForState(state);
    if (signal > 0) this.checkPressed(level, pos, state, signal);
  }

  entityInside(state, level, pos) {
    const signal = this.getSignalForState(state);
    if (signal === 0) this.checkPressed(level, pos, state, signal);
  }

  /** Simulator: one entity steps on the plate for one check. */
  useWithoutItem(state, level, pos) {
    this.checkPressed(level, pos, state, this.getSignalForState(state), 1);
    return true;
  }

  checkPressed(level, pos, state, oldSignal, extraEntities = 0) {
    const signal = this.getSignalStrength(level, pos, extraEntities);
    const isPressed = signal > 0;
    if (oldSignal !== signal) {
      const newState = this.setSignalForState(state, signal);
      level.setBlock(pos, newState, UPDATE_CLIENTS);
      this.updateNeighbours(level, pos);
    }
    if (isPressed) level.scheduleTick(pos, this, this.getPressedTime());
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston && this.getSignalForState(state) > 0) this.updateNeighbours(level, pos);
  }

  updateNeighbours(level, pos) {
    level.updateNeighborsAt(pos, this);
    level.updateNeighborsAt(pos.below(), this);
  }

  getDirectSignal(state, level, pos, direction) { return direction === UP ? this.getSignalForState(state) : 0; }
  isSignalSource() { return true; }
  ownSignal(state) { return this.getSignalForState(state); }

  /** BasePressurePlateBlock.getEntityCount (no spectators, no entities ignoring block triggers). */
  static getEntityCount(level, pos, livingOnly) {
    const box = TOUCH_AABB.move(pos.x, pos.y, pos.z);
    return level.getEntities(null, box, e => !e.removed && (!livingOnly || e.isLiving())).length;
  }
}

export class PressurePlateBlock extends BasePressurePlateBlock {
  getSignalForState(state) { return this.get(state, 'powered') ? 15 : 0; }
  setSignalForState(state, signal) { return this.with(state, 'powered', signal > 0); }
  getSignalStrength(level, pos, extraEntities = 0) {
    return BasePressurePlateBlock.getEntityCount(level, pos, MOBS_ONLY.has(this.name)) + extraEntities > 0 ? 15 : 0;
  }
}

export class WeightedPressurePlateBlock extends BasePressurePlateBlock {
  get maxWeight() { return this.name === 'minecraft:heavy_weighted_pressure_plate' ? 150 : 15; }
  getPressedTime() { return 10; }
  getSignalForState(state) { return this.get(state, 'power'); }
  setSignalForState(state, signal) { return this.with(state, 'power', signal); }
  getSignalStrength(level, pos, extraEntities = 0) {
    const max = this.maxWeight;
    const count = Math.min(BasePressurePlateBlock.getEntityCount(level, pos, false) + extraEntities, max);
    if (count <= 0) return 0;
    const percent = Math.fround(Math.min(max, count) / max);
    return Math.ceil(Math.fround(percent * 15));
  }
}
