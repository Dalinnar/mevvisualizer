// Port of RedstoneWireBlock + DefaultRedstoneWireEvaluator (26.3).
// The experimental evaluator (redstone experiments feature flag) is not ported.

import { Block, UPDATE_CLIENTS } from './Block.js';
import { DOWN, UP, DIRECTIONS, HORIZONTAL, VERTICAL } from '../core/Direction.js';
import { JavaHashSet } from '../core/JavaHash.js';

const NONE = 'none', SIDE = 'side', UPSIDE = 'up';
const isConnected = side => side !== NONE;

export class RedstoneWireBlock extends Block {
  constructor(info, registry) {
    super(info, registry);
    // Instance flag, shared by every wire: false while a wire measures the
    // power it gets from non-wire blocks (getBlockSignal).
    this.shouldSignal = true;
    let cross = this.defaultBlockState();
    for (const d of HORIZONTAL) cross = this.with(cross, d.name, SIDE);
    this.crossState = cross;
  }

  side(state, dir) { return this.get(state, dir.name); }

  getStateForPlacement(state, level, pos) {
    return this.getConnectionState(level, this.crossState, pos);
  }

  getConnectionState(level, state, pos) {
    const wasDot = this.isDot(state);
    state = this.getMissingConnections(level, this.with(this.defaultBlockState(), 'power', this.get(state, 'power')), pos);
    if (wasDot && this.isDot(state)) return state;
    const north = isConnected(this.get(state, 'north'));
    const south = isConnected(this.get(state, 'south'));
    const east = isConnected(this.get(state, 'east'));
    const west = isConnected(this.get(state, 'west'));
    const northSouthEmpty = !north && !south;
    const eastWestEmpty = !east && !west;
    if (!west && northSouthEmpty) state = this.with(state, 'west', SIDE);
    if (!east && northSouthEmpty) state = this.with(state, 'east', SIDE);
    if (!north && eastWestEmpty) state = this.with(state, 'north', SIDE);
    if (!south && eastWestEmpty) state = this.with(state, 'south', SIDE);
    return state;
  }

  getMissingConnections(level, state, pos) {
    const canConnectUp = !level.isRedstoneConductor(level.getBlockState(pos.above()));
    for (const direction of HORIZONTAL) {
      if (!isConnected(this.side(state, direction))) {
        state = this.with(state, direction.name, this.getConnectingSide(level, pos, direction, canConnectUp));
      }
    }
    return state;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (directionToNeighbour === DOWN) {
      return !this.canSurviveOn(level, neighbourPos, neighbourState) ? level.AIR : state;
    } else if (directionToNeighbour === UP) {
      return this.getConnectionState(level, state, pos);
    } else {
      const sideConnection = this.getConnectingSide(level, pos, directionToNeighbour);
      return isConnected(sideConnection) === isConnected(this.side(state, directionToNeighbour)) && !this.isCross(state)
        ? this.with(state, directionToNeighbour.name, sideConnection)
        : this.getConnectionState(
          level,
          this.with(this.with(this.crossState, 'power', this.get(state, 'power')), directionToNeighbour.name, sideConnection),
          pos,
        );
    }
  }

  isCross(state) {
    return isConnected(this.get(state, 'north')) && isConnected(this.get(state, 'south'))
      && isConnected(this.get(state, 'east')) && isConnected(this.get(state, 'west'));
  }

  isDot(state) {
    return !isConnected(this.get(state, 'north')) && !isConnected(this.get(state, 'south'))
      && !isConnected(this.get(state, 'east')) && !isConnected(this.get(state, 'west'));
  }

  updateIndirectNeighbourShapes(state, level, pos, updateFlags, updateLimit) {
    for (const direction of HORIZONTAL) {
      const value = this.side(state, direction);
      const side = pos.relative(direction);
      if (value !== NONE && !this.is(level.getBlockState(side))) {
        const down = side.below();
        if (this.is(level.getBlockState(down))) {
          const neighborPos = down.relative(direction.opposite);
          level.neighborShapeChanged(direction.opposite, down, neighborPos, level.getBlockState(neighborPos), updateFlags, updateLimit);
        }
        const up = side.above();
        if (this.is(level.getBlockState(up))) {
          const neighborPos = up.relative(direction.opposite);
          level.neighborShapeChanged(direction.opposite, up, neighborPos, level.getBlockState(neighborPos), updateFlags, updateLimit);
        }
      }
    }
  }

  getConnectingSide(level, pos, direction, canConnectUp) {
    if (canConnectUp === undefined) canConnectUp = !level.isRedstoneConductor(level.getBlockState(pos.above()));
    const relativePos = pos.relative(direction);
    const relativeState = level.getBlockState(relativePos);
    if (canConnectUp) {
      const isPlaceableAbove = level.blockOf(relativeState).isA('TrapDoorBlock') || this.canSurviveOn(level, relativePos, relativeState);
      if (isPlaceableAbove && RedstoneWireBlock.shouldConnectToPos(level, relativePos.above())) {
        if (level.isFaceSturdy(relativeState, relativePos, direction.opposite)) return UPSIDE;
        return SIDE;
      }
    }
    return !RedstoneWireBlock.shouldConnectTo(relativeState, level, relativePos, direction)
      && (level.isRedstoneConductor(relativeState) || !RedstoneWireBlock.shouldConnectToPos(level, relativePos.below()))
      ? NONE
      : SIDE;
  }

  canSurvive(state, level, pos) {
    const below = pos.below();
    return this.canSurviveOn(level, below, level.getBlockState(below));
  }

  canSurviveOn(level, relativePos, relativeState) {
    return level.isFaceSturdy(relativeState, relativePos, UP) || level.HOPPER.is(relativeState);
  }

  /** DefaultRedstoneWireEvaluator.updatePowerStrength */
  updatePowerStrength(level, pos, state, orientation, skipShapeUpdates) {
    const targetStrength = this.calculateTargetStrength(level, pos);
    if (this.get(state, 'power') !== targetStrength) {
      if (level.getBlockState(pos) === state) {
        level.setBlock(pos, this.with(state, 'power', targetStrength), UPDATE_CLIENTS);
      }
      // HashSet<BlockPos>: iteration order depends on the positions' hashes (locational).
      const toUpdate = new JavaHashSet();
      toUpdate.add(pos);
      for (const direction of DIRECTIONS) toUpdate.add(pos.relative(direction));
      for (const blockPos of toUpdate) level.updateNeighborsAt(blockPos, this);
    }
  }

  calculateTargetStrength(level, pos) {
    const blockSignal = this.getBlockSignal(level, pos);
    return blockSignal === 15 ? blockSignal : Math.max(blockSignal, this.getIncomingWireSignal(level, pos));
  }

  getWireSignal(pos, state) {
    return this.is(state) ? this.get(state, 'power') : 0;
  }

  getIncomingWireSignal(level, pos) {
    let wireSignal = 0;
    for (const direction of HORIZONTAL) {
      const neighborPos = pos.relative(direction);
      const neighborState = level.getBlockState(neighborPos);
      wireSignal = Math.max(wireSignal, this.getWireSignal(neighborPos, neighborState));
      const abovePos = pos.above();
      if (level.isRedstoneConductor(neighborState) && !level.isRedstoneConductor(level.getBlockState(abovePos))) {
        const aboveNeighborPos = neighborPos.above();
        wireSignal = Math.max(wireSignal, this.getWireSignal(aboveNeighborPos, level.getBlockState(aboveNeighborPos)));
      } else if (!level.isRedstoneConductor(neighborState)) {
        const belowNeighborPos = neighborPos.below();
        wireSignal = Math.max(wireSignal, this.getWireSignal(belowNeighborPos, level.getBlockState(belowNeighborPos)));
      }
    }
    return Math.max(0, wireSignal - 1);
  }

  getBlockSignal(level, pos) {
    this.shouldSignal = false;
    const blockSignal = level.getBestNeighborSignal(pos);
    this.shouldSignal = true;
    return blockSignal;
  }

  checkCornerChangeAt(level, pos) {
    if (this.is(level.getBlockState(pos))) {
      level.updateNeighborsAt(pos, this);
      for (const direction of DIRECTIONS) level.updateNeighborsAt(pos.relative(direction), this);
    }
  }

  onPlace(state, level, pos, oldState, movedByPiston) {
    if (!this.is(oldState)) {
      this.updatePowerStrength(level, pos, state, null, true);
      for (const direction of VERTICAL) level.updateNeighborsAt(pos.relative(direction), this);
      this.updateNeighborsOfNeighboringWires(level, pos);
    }
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston) {
      for (const direction of DIRECTIONS) level.updateNeighborsAt(pos.relative(direction), this);
      this.updatePowerStrength(level, pos, state, null, false);
      this.updateNeighborsOfNeighboringWires(level, pos);
    }
  }

  updateNeighborsOfNeighboringWires(level, pos) {
    for (const direction of HORIZONTAL) this.checkCornerChangeAt(level, pos.relative(direction));
    for (const direction of HORIZONTAL) {
      const target = pos.relative(direction);
      if (level.isRedstoneConductor(level.getBlockState(target))) this.checkCornerChangeAt(level, target.above());
      else this.checkCornerChangeAt(level, target.below());
    }
  }

  neighborChanged(state, level, pos, block, orientation, movedByPiston) {
    if (this.canSurvive(state, level, pos)) {
      this.updatePowerStrength(level, pos, state, orientation, false);
    } else {
      Block.dropResources(state, level, pos);
      level.removeBlock(pos, false);
    }
  }

  getDirectSignal(state, level, pos, direction) {
    return !this.shouldSignal ? 0 : this.getSignal(state, level, pos, direction);
  }

  getSignal(state, level, pos, direction) {
    if (this.shouldSignal && direction !== DOWN) {
      const power = this.ownSignal(state, level, pos);
      if (power === 0) return 0;
      return direction !== UP && !isConnected(this.side(this.getConnectionState(level, state, pos), direction.opposite)) ? 0 : power;
    }
    return 0;
  }

  ownSignal(state) { return this.get(state, 'power'); }

  shouldRedstoneWireConnectTo() { return true; }

  static shouldConnectToPos(level, pos) {
    return RedstoneWireBlock.shouldConnectTo(level.getBlockState(pos), level, pos, null);
  }

  static shouldConnectTo(state, level, pos, direction) {
    return level.blockOf(state).shouldRedstoneWireConnectTo(state, level, pos, direction);
  }

  isSignalSource() { return this.shouldSignal; }

  /** Right-click toggles a dot <-> cross. */
  useWithoutItem(state, level, pos) {
    if (this.isCross(state) || this.isDot(state)) {
      let newState = this.isCross(state) ? this.defaultBlockState() : this.crossState;
      newState = this.with(newState, 'power', this.get(state, 'power'));
      newState = this.getConnectionState(level, newState, pos);
      if (newState !== state) {
        level.setBlockAndUpdate(pos, newState);
        this.updatesOnShapeChange(level, pos, state, newState);
        return true;
      }
    }
    return false;
  }

  updatesOnShapeChange(level, pos, oldState, newState) {
    for (const direction of HORIZONTAL) {
      const relativePos = pos.relative(direction);
      if (isConnected(this.side(oldState, direction)) !== isConnected(this.side(newState, direction))
        && level.isRedstoneConductor(level.getBlockState(relativePos))) {
        level.updateNeighborsAtExceptFromFacing(relativePos, this, direction.opposite, null);
      }
    }
  }
}
