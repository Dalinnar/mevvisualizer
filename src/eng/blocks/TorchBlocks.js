// Ports of BaseTorchBlock, WallTorchBlock, RedstoneTorchBlock and
// RedstoneWallTorchBlock (26.3). Plain torches only need the survival rules.

import { Block } from './Block.js';
import { DOWN, UP, DIRECTIONS } from '../core/Direction.js';

export class BaseTorchBlock extends Block {
  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour === DOWN && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  canSurvive(state, level, pos) {
    return Block.canSupportCenter(level, pos.below(), UP);
  }
}

/** WallTorchBlock.canSurvive(level, pos, facing) */
function wallTorchCanSurvive(level, pos, facing) {
  const relativePos = pos.relative(facing.opposite);
  return level.isFaceSturdy(level.getBlockState(relativePos), relativePos, facing);
}

export class WallTorchBlock extends BaseTorchBlock {
  canSurvive(state, level, pos) { return wallTorchCanSurvive(level, pos, this.get(state, 'facing')); }

  updateShape(state, level, pos, directionToNeighbour) {
    return directionToNeighbour.opposite === this.get(state, 'facing') && !this.canSurvive(state, level, pos) ? level.AIR : state;
  }
}

const RECENT_TOGGLE_TIMER = 60;
const MAX_RECENT_TOGGLES = 8;
const RESTART_DELAY = 160;

export class RedstoneTorchBlock extends BaseTorchBlock {
  onPlace(state, level, pos) {
    this.notifyNeighbors(level, pos, state);
  }

  notifyNeighbors(level, pos, state) {
    for (const direction of DIRECTIONS) level.updateNeighborsAt(pos.relative(direction), this, null);
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston) this.notifyNeighbors(level, pos, state);
  }

  hasNeighborSignal(level, pos, state) {
    return level.hasSignal(pos.below(), DOWN);
  }

  tick(state, level, pos) {
    const neighborSignal = this.hasNeighborSignal(level, pos, state);
    const toggles = recentToggles(level);
    while (toggles.length && level.gameTime - toggles[0].when > RECENT_TOGGLE_TIMER) toggles.shift();
    if (this.get(state, 'lit')) {
      if (neighborSignal) {
        level.setBlockAndUpdate(pos, this.with(state, 'lit', false));
        if (isToggledTooFrequently(level, pos, true)) {
          level.onLevelEvent?.('torch_burnout', pos);
          level.scheduleTick(pos, level.blockOf(level.getBlockState(pos)), RESTART_DELAY);
        }
      }
    } else if (!neighborSignal && !isToggledTooFrequently(level, pos, false)) {
      level.setBlockAndUpdate(pos, this.with(state, 'lit', true));
    }
  }

  neighborChanged(state, level, pos) {
    if (this.get(state, 'lit') === this.hasNeighborSignal(level, pos, state) && !level.blockTicks.willTickThisTick(pos, this)) {
      level.scheduleTick(pos, this, 2);
    }
  }

  getDirectSignal(state, level, pos, direction) {
    return direction === DOWN ? this.getSignal(state, level, pos, direction) : 0;
  }

  isSignalSource() { return true; }

  ownSignal(state) { return this.get(state, 'lit') ? 15 : 0; }

  getSignal(state, level, pos, direction) {
    return UP !== direction ? this.ownSignal(state) : 0;
  }
}

export class RedstoneWallTorchBlock extends RedstoneTorchBlock {
  canSurvive(state, level, pos) { return wallTorchCanSurvive(level, pos, this.get(state, 'facing')); }

  updateShape(state, level, pos, directionToNeighbour) {
    return directionToNeighbour.opposite === this.get(state, 'facing') && !this.canSurvive(state, level, pos) ? level.AIR : state;
  }

  hasNeighborSignal(level, pos, state) {
    const opposite = this.get(state, 'facing').opposite;
    return level.hasSignal(pos.relative(opposite), opposite);
  }

  getSignal(state, level, pos, direction) {
    return this.get(state, 'facing') !== direction ? this.ownSignal(state) : 0;
  }
}

// RedstoneTorchBlock.RECENT_TOGGLES (static, per level)
function recentToggles(level) {
  return (level._torchToggles ??= []);
}

function isToggledTooFrequently(level, pos, add) {
  const toggles = recentToggles(level);
  if (add) toggles.push({ pos, when: level.gameTime });
  let count = 0;
  for (const toggle of toggles) {
    if (toggle.pos.equals(pos) && ++count >= MAX_RECENT_TOGGLES) return true;
  }
  return false;
}
