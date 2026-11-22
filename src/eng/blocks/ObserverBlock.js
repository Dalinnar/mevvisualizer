// Port of ObserverBlock (26.3).

import { Block, UPDATE_CLIENTS, UPDATE_KNOWN_SHAPE } from './Block.js';

export class ObserverBlock extends Block {
  tick(state, level, pos) {
    if (this.get(state, 'powered')) {
      level.setBlock(pos, this.with(state, 'powered', false), UPDATE_CLIENTS);
    } else {
      level.setBlock(pos, this.with(state, 'powered', true), UPDATE_CLIENTS);
      level.scheduleTick(pos, this, 2);
    }
    this.updateNeighborsInFront(level, pos, state);
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (this.get(state, 'facing') === directionToNeighbour && !this.get(state, 'powered')) this.startSignal(level, pos);
    return super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  startSignal(level, pos) {
    if (!level.blockTicks.hasScheduledTick(pos, this)) level.scheduleTick(pos, this, 2);
  }

  updateNeighborsInFront(level, pos, state) {
    const direction = this.get(state, 'facing');
    const oppositePos = pos.relative(direction.opposite);
    level.neighborChanged(oppositePos, this, null);
    level.updateNeighborsAtExceptFromFacing(oppositePos, this, direction, null);
  }

  isSignalSource() { return true; }

  shouldRedstoneWireConnectTo(state, level, pos, direction) {
    return direction === this.get(state, 'facing');
  }

  ownSignal(state) { return this.get(state, 'powered') ? 15 : 0; }

  getDirectSignal(state, level, pos, direction) {
    return this.getSignal(state, level, pos, direction);
  }

  getSignal(state, level, pos, direction) {
    return this.get(state, 'facing') === direction ? this.ownSignal(state) : 0;
  }

  onPlace(state, level, pos, oldState, movedByPiston) {
    if (!this.is(oldState)) {
      if (this.get(state, 'powered') && !level.blockTicks.hasScheduledTick(pos, this)) {
        const newState = this.with(state, 'powered', false);
        level.setBlock(pos, newState, UPDATE_CLIENTS | UPDATE_KNOWN_SHAPE);
        this.updateNeighborsInFront(level, pos, newState);
      }
    }
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (this.get(state, 'powered') && level.blockTicks.hasScheduledTick(pos, this)) {
      this.updateNeighborsInFront(level, pos, this.with(state, 'powered', false));
    }
  }
}
