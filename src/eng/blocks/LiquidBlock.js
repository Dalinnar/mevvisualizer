// Port of LiquidBlock (26.3): water and lava blocks. Placing one or a
// neighbour change schedules its fluid tick (unless lava turns into obsidian,
// cobblestone or basalt first); a shape update schedules it when this or the
// neighbour is a source. The fluid itself is in level/Fluids.js.
//
// Not simulated: bubble columns, lava setting fire (random ticks).

import { Block } from './Block.js';
import { DOWN, SOUTH, NORTH, EAST, WEST } from '../core/Direction.js';
import { fluidStateOf, getFluidState, tickDelayOf } from '../level/Fluids.js';

/** LiquidBlock.POSSIBLE_FLOW_DIRECTIONS */
const POSSIBLE_FLOW_DIRECTIONS = [DOWN, SOUTH, NORTH, EAST, WEST];

export class LiquidBlock extends Block {
  get isLava() { return this.name === 'minecraft:lava'; }

  fluidOf(state) { return fluidStateOf(this.registry, state); }

  onPlace(state, level, pos) {
    if (this.shouldSpreadLiquid(level, pos, state)) {
      const type = this.fluidOf(state).type;
      level.scheduleFluidTick(pos, type, tickDelayOf(type));
    }
  }

  neighborChanged(state, level, pos) {
    if (this.shouldSpreadLiquid(level, pos, state)) {
      const type = this.fluidOf(state).type;
      level.scheduleFluidTick(pos, type, tickDelayOf(type));
    }
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (this.fluidOf(state).isSource() || fluidStateOf(this.registry, neighbourState).isSource()) {
      const type = this.fluidOf(state).type;
      level.scheduleFluidTick(pos, type, tickDelayOf(type));
    }
    return state;
  }

  /** Lava next to water (or above soul soil next to blue ice) hardens instead of spreading. */
  shouldSpreadLiquid(level, pos, state) {
    if (!this.isLava) return true;
    const isOverSoulSoil = level.blockOf(level.getBlockState(pos.below())).name === 'minecraft:soul_soil';
    for (const direction of POSSIBLE_FLOW_DIRECTIONS) {
      const neighbourPos = pos.relative(direction.opposite);
      if (getFluidState(level, neighbourPos).isWater()) {
        const convertTo = getFluidState(level, pos).isSource() ? 'obsidian' : 'cobblestone';
        level.setBlockAndUpdate(pos, level.registry.block(convertTo).defaultBlockState());
        level.onLevelEvent?.('lava_fizz', pos);
        return false;
      }
      if (isOverSoulSoil && level.blockOf(level.getBlockState(neighbourPos)).name === 'minecraft:blue_ice') {
        level.setBlockAndUpdate(pos, level.registry.block('basalt').defaultBlockState());
        level.onLevelEvent?.('lava_fizz', pos);
        return false;
      }
    }
    return true;
  }
}
