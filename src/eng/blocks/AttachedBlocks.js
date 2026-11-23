// Ports of FaceAttachedHorizontalDirectionalBlock, LeverBlock and ButtonBlock (26.3).

import { Block, UPDATE_ALL } from './Block.js';
import { DOWN, UP } from '../core/Direction.js';

export class FaceAttachedHorizontalDirectionalBlock extends Block {
  canSurvive(state, level, pos) {
    return FaceAttachedHorizontalDirectionalBlock.canAttach(level, pos, this.getConnectedDirection(state).opposite);
  }

  static canAttach(level, pos, direction) {
    const relative = pos.relative(direction);
    return level.isFaceSturdy(level.getBlockState(relative), relative, direction.opposite);
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return this.getConnectedDirection(state).opposite === directionToNeighbour && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  getConnectedDirection(state) {
    switch (this.get(state, 'face')) {
      case 'ceiling': return DOWN;
      case 'floor': return UP;
      default: return this.get(state, 'facing');
    }
  }

  updateNeighbours(state, level, pos) {
    const front = this.getConnectedDirection(state).opposite;
    level.updateNeighborsAt(pos, this, null);
    level.updateNeighborsAt(pos.relative(front), this, null);
  }

  isSignalSource() { return true; }

  ownSignal(state) { return this.get(state, 'powered') ? 15 : 0; }

  getDirectSignal(state, level, pos, direction) {
    return this.get(state, 'powered') && this.getConnectedDirection(state) === direction ? 15 : 0;
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston && this.get(state, 'powered')) this.updateNeighbours(state, level, pos);
  }
}

export class LeverBlock extends FaceAttachedHorizontalDirectionalBlock {
  useWithoutItem(state, level, pos) {
    this.pull(state, level, pos);
    return true;
  }

  pull(state, level, pos) {
    state = this.registry.cycle(state, 'powered');
    level.setBlockAndUpdate(pos, state);
    this.updateNeighbours(state, level, pos);
  }
}

export class ButtonBlock extends FaceAttachedHorizontalDirectionalBlock {
  get ticksToStayPressed() { return this.fields.ticksToStayPressed ?? 20; }

  useWithoutItem(state, level, pos) {
    if (this.get(state, 'powered')) return false;
    this.press(state, level, pos);
    return true;
  }

  press(state, level, pos) {
    level.setBlockAndUpdate(pos, this.with(state, 'powered', true));
    this.updateNeighbours(state, level, pos);
    level.scheduleTick(pos, this, this.ticksToStayPressed);
  }

  tick(state, level, pos) {
    if (this.get(state, 'powered')) this.checkPressed(state, level, pos);
  }

  checkPressed(state, level, pos) {
    // Arrows are entities (M5): no arrow can keep a button pressed yet.
    const shouldBePressed = false;
    const wasPressed = this.get(state, 'powered');
    if (shouldBePressed !== wasPressed) {
      level.setBlockAndUpdate(pos, this.with(state, 'powered', shouldBePressed));
      this.updateNeighbours(state, level, pos);
    }
    if (shouldBePressed) level.scheduleTick(pos, this, this.ticksToStayPressed);
  }
}

export { UPDATE_ALL };
