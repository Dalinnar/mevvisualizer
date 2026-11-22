// Port of net.minecraft.world.level.redstone.CollectingNeighborUpdater.
//
// Neighbor and shape updates are queued, not run recursively: an update
// issued while others are running goes into `addedThisLayer`, and before the
// current group continues, that layer is pushed onto the stack in reverse,
// so the newest updates run first (depth-first). A MultiNeighborUpdate
// (the 6 neighbors of a block) runs one neighbor at a time and is interrupted
// as soon as one of them queues more updates.

import { WEST, EAST, DOWN, UP, NORTH, SOUTH } from '../core/Direction.js';
import { Block, UPDATE_SKIP_SHAPE_UPDATE_ON_WIRE } from '../blocks/Block.js';

/** NeighborUpdater.UPDATE_ORDER */
export const UPDATE_ORDER = Object.freeze([WEST, EAST, DOWN, UP, NORTH, SOUTH]);

function executeUpdate(level, state, pos, changedBlock, orientation, movedByPiston) {
  level.debugUpdate?.('neighbor', pos, changedBlock);
  level.blockOf(state).neighborChanged(state, level, pos, changedBlock, orientation, movedByPiston);
}

function executeShapeUpdate(level, direction, pos, neighborPos, neighborState, updateFlags, updateLimit) {
  const currentState = level.getBlockState(pos);
  if ((updateFlags & UPDATE_SKIP_SHAPE_UPDATE_ON_WIRE) === 0 || !level.WIRE.is(currentState)) {
    level.debugUpdate?.('shape', pos, direction);
    const newState = level.blockOf(currentState).updateShape(currentState, level, pos, direction, neighborPos, neighborState);
    Block.updateOrDestroy(currentState, newState, level, pos, updateFlags, updateLimit);
  }
}

class ShapeUpdate {
  constructor(direction, neighborState, pos, neighborPos, updateFlags, updateLimit) {
    Object.assign(this, { direction, neighborState, pos, neighborPos, updateFlags, updateLimit });
  }
  runNext(level) {
    executeShapeUpdate(level, this.direction, this.pos, this.neighborPos, this.neighborState, this.updateFlags, this.updateLimit);
    return false;
  }
}

class SimpleNeighborUpdate {
  constructor(pos, block, orientation) { Object.assign(this, { pos, block, orientation }); }
  runNext(level) {
    executeUpdate(level, level.getBlockState(this.pos), this.pos, this.block, this.orientation, false);
    return false;
  }
}

class FullNeighborUpdate {
  constructor(state, pos, block, orientation, movedByPiston) { Object.assign(this, { state, pos, block, orientation, movedByPiston }); }
  runNext(level) {
    executeUpdate(level, this.state, this.pos, this.block, this.orientation, this.movedByPiston);
    return false;
  }
}

class MultiNeighborUpdate {
  constructor(sourcePos, sourceBlock, orientation, skipDirection) {
    this.sourcePos = sourcePos;
    this.sourceBlock = sourceBlock;
    this.orientation = orientation;
    this.skipDirection = skipDirection;
    this.idx = 0;
    if (UPDATE_ORDER[this.idx] === skipDirection) this.idx++;
  }
  runNext(level) {
    const direction = UPDATE_ORDER[this.idx++];
    const neighborPos = this.sourcePos.relative(direction);
    // Orientation only matters with the redstone experiments, which are not ported.
    executeUpdate(level, level.getBlockState(neighborPos), neighborPos, this.sourceBlock, null, false);
    if (this.idx < UPDATE_ORDER.length && UPDATE_ORDER[this.idx] === this.skipDirection) this.idx++;
    return this.idx < UPDATE_ORDER.length;
  }
}

export class CollectingNeighborUpdater {
  constructor(level, maxChainedNeighborUpdates = 1000000) {
    this.level = level;
    this.maxChainedNeighborUpdates = maxChainedNeighborUpdates;
    this.stack = [];          // ArrayDeque used as a stack: top = last element
    this.addedThisLayer = [];
    this.count = 0;
    this.skipped = 0;
  }

  shapeUpdate(direction, neighborState, pos, neighborPos, updateFlags, updateLimit) {
    this.addAndRun(pos, new ShapeUpdate(direction, neighborState, pos, neighborPos, updateFlags, updateLimit));
  }

  /** neighborChanged(pos, block, orientation) */
  neighborChanged(pos, block, orientation) {
    this.addAndRun(pos, new SimpleNeighborUpdate(pos, block, orientation));
  }

  /** neighborChanged(state, pos, block, orientation, movedByPiston) */
  neighborChangedWithState(state, pos, block, orientation, movedByPiston) {
    this.addAndRun(pos, new FullNeighborUpdate(state, pos, block, orientation, movedByPiston));
  }

  updateNeighborsAtExceptFromFacing(pos, block, skipDirection, orientation) {
    this.addAndRun(pos, new MultiNeighborUpdate(pos, block, orientation, skipDirection));
  }

  addAndRun(pos, update) {
    const runningAlready = this.count > 0;
    const tooManyUpdates = this.maxChainedNeighborUpdates >= 0 && this.count >= this.maxChainedNeighborUpdates;
    this.count++;
    if (!tooManyUpdates) {
      if (runningAlready) this.addedThisLayer.push(update);
      else this.stack.push(update);
    } else {
      this.skipped++;
      if (this.count - 1 === this.maxChainedNeighborUpdates) {
        this.level.log?.(`Too many chained neighbor updates. Skipping the rest. First skipped position: ${pos}`);
      }
    }
    if (!runningAlready) this.runUpdates();
  }

  runUpdates() {
    const level = this.level;
    try {
      while (this.stack.length || this.addedThisLayer.length) {
        for (let i = this.addedThisLayer.length - 1; i >= 0; i--) this.stack.push(this.addedThisLayer[i]);
        this.addedThisLayer.length = 0;
        const nextUpdates = this.stack[this.stack.length - 1];
        while (this.addedThisLayer.length === 0) {
          if (!nextUpdates.runNext(level)) {
            this.stack.pop();
            break;
          }
        }
      }
    } finally {
      this.stack.length = 0;
      this.addedThisLayer.length = 0;
      this.count = 0;
    }
  }
}
