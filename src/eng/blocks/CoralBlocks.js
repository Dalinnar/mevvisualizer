// Ports of the coral plant / fan blocks (26.3): BaseCoralPlantTypeBlock,
// BaseCoralWallFanBlock and the live versions (CoralPlantBlock, CoralFanBlock,
// CoralWallFanBlock) that die 60-99 gt after being placed out of water.
//
// Redstone relevance: a coral fan pops off through updateShape when the block
// it stands on (or hangs from) stops being sturdy, e.g. when a piston turns
// that block into a moving block (B36). Placing B36 sends shape updates, the
// fan is destroyed with full neighbour updates, and those updates reach blocks
// the piston has already queued but not yet moved. That is how coral-fan TNT
// dupers prime the TNT while it is still moved as a block.
//
// Water is approximated (no fluids yet): a block counts as water if it holds a
// fluid and is not lava.

import { Block, UPDATE_CLIENTS } from './Block.js';
import { DIRECTIONS, UP } from '../core/Direction.js';

/** BaseCoralPlantTypeBlock.scanForWater */
function scanForWater(level, state, pos) {
  const block = level.blockOf(state);
  if (block.get(state, 'waterlogged')) return true;
  const R = level.registry;
  for (const d of DIRECTIONS) {
    const s = level.getBlockState(pos.relative(d));
    if (R.hasFluid(s) && level.blockOf(s).name !== 'minecraft:lava') return true;
  }
  return false;
}

export class BaseCoralPlantTypeBlock extends Block {
  tryScheduleDieTick(state, level, pos) {
    if (!scanForWater(level, state, pos)) level.scheduleTick(pos, this, 60 + level.random.nextInt(40));
  }

  /** Placement waterlogs it only in a water source (Engine.place applies that to every waterloggable block). */
  getStateForPlacement(state) { return this.with(state, 'waterlogged', false); }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.name === 'down' && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  canSurvive(state, level, pos) {
    return level.isFaceSturdy(level.getBlockState(pos.below()), pos.below(), UP, 'FULL');
  }
}

export class BaseCoralWallFanBlock extends BaseCoralPlantTypeBlock {
  updateShape(state, level, pos, directionToNeighbour) {
    return directionToNeighbour.opposite === this.get(state, 'facing') && !this.canSurvive(state, level, pos) ? level.AIR : state;
  }

  canSurvive(state, level, pos) {
    const facing = this.get(state, 'facing');
    return level.isFaceSturdy(level.getBlockState(pos.relative(facing.opposite)), pos.relative(facing.opposite), facing, 'FULL');
  }
}

/** Live coral plants and fans: same as the dead ones, plus dying out of water. */
const LiveCoral = Base => class extends Base {
  get deadBlock() { return this.registry.byName.get(this.name.replace('minecraft:', 'minecraft:dead_')); }

  onPlace(state, level, pos) { this.tryScheduleDieTick(state, level, pos); }

  tick(state, level, pos) {
    if (!scanForWater(level, state, pos)) {
      const dead = this.deadBlock;
      let s = dead.with(dead.defaultBlockState(), 'waterlogged', false);
      if (dead.propByName.has('facing')) s = dead.with(s, 'facing', this.get(state, 'facing'));
      level.setBlock(pos, s, UPDATE_CLIENTS);
    }
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    const attached = this.propByName.has('facing') ? directionToNeighbour.opposite === this.get(state, 'facing') : directionToNeighbour.name === 'down';
    if (attached && !this.canSurvive(state, level, pos)) return level.AIR;
    this.tryScheduleDieTick(state, level, pos);
    return this.propByName.has('facing') ? state : Block.prototype.updateShape.call(this, state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }
};

export class CoralPlantBlock extends LiveCoral(BaseCoralPlantTypeBlock) {}
export class CoralFanBlock extends LiveCoral(BaseCoralPlantTypeBlock) {}
export class CoralWallFanBlock extends LiveCoral(BaseCoralWallFanBlock) {}
