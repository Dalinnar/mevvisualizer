// Ports of BaseRailBlock, RailState, RailBlock, PoweredRailBlock (powered and
// activator rails) and DetectorRailBlock (26.3).
//
// Rails are waterlogged when placed in a water source (Engine.place). Detector rails are pressed
// by minecarts (entityInside) and read container carts for comparators.

import { Block } from './Block.js';
import { BlockPos } from '../core/BlockPos.js';
import { UP, HORIZONTAL } from '../core/Direction.js';
import { getRedstoneSignalFromContainer } from '../blockentity/Containers.js';

const NORTH_SOUTH = 'north_south', EAST_WEST = 'east_west';
const ASCENDING_EAST = 'ascending_east', ASCENDING_WEST = 'ascending_west';
const ASCENDING_NORTH = 'ascending_north', ASCENDING_SOUTH = 'ascending_south';
const SOUTH_EAST = 'south_east', SOUTH_WEST = 'south_west', NORTH_WEST = 'north_west', NORTH_EAST = 'north_east';

const isSlope = shape => shape.startsWith('ascending_');

/** BlockBehaviour.canSupportRigidBlock */
function canSupportRigidBlock(level, pos) {
  return level.isFaceSturdy(level.getBlockState(pos), pos, UP, 'RIGID');
}

/** BaseRailBlock.isRail(state) */
export function isRail(level, state) {
  return level.isInTag(state, 'rails') && level.blockOf(state).isA('BaseRailBlock');
}

export class BaseRailBlock extends Block {
  /** Straight rails (powered, activator, detector) cannot curve. Dumped from the game. */
  isStraight() { return this.fields?.isStraight ?? !this.isA('RailBlock'); }

  getShapeProperty() { return 'shape'; }

  canSurvive(state, level, pos) {
    return canSupportRigidBlock(level, pos.below());
  }

  onPlace(state, level, pos, oldState, movedByPiston) {
    if (!this.is(oldState)) this.updateRailState(state, level, pos, movedByPiston);
  }

  /** BaseRailBlock.updateState(state, level, pos, movedByPiston) */
  updateRailState(state, level, pos, movedByPiston) {
    state = this.updateDir(level, pos, state, true);
    if (this.isStraight()) level.neighborChangedWithState(state, pos, this, null, movedByPiston);
    return state;
  }

  neighborChanged(state, level, pos, block, orientation, movedByPiston) {
    if (this.is(level.getBlockState(pos))) {
      const shape = this.get(state, 'shape');
      if (shouldBeRemoved(pos, level, shape)) {
        Block.dropResources(state, level, pos);
        level.removeBlock(pos, movedByPiston);
      } else {
        this.updateState(state, level, pos, block);
      }
    }
  }

  /** BaseRailBlock.updateState(state, level, pos, block): subclass hook. */
  updateState(state, level, pos, block) {}

  updateDir(level, pos, state, first) {
    const current = this.get(state, 'shape');
    return new RailState(level, pos, state).place(level.hasNeighborSignal(pos), first, current).getState();
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston) {
      if (isSlope(this.get(state, 'shape'))) level.updateNeighborsAt(pos.above(), this);
      if (this.isStraight()) {
        level.updateNeighborsAt(pos, this);
        level.updateNeighborsAt(pos.below(), this);
      }
    }
  }
}

function shouldBeRemoved(pos, level, shape) {
  if (!canSupportRigidBlock(level, pos.below())) return true;
  switch (shape) {
    case ASCENDING_EAST: return !canSupportRigidBlock(level, pos.east());
    case ASCENDING_WEST: return !canSupportRigidBlock(level, pos.west());
    case ASCENDING_NORTH: return !canSupportRigidBlock(level, pos.north());
    case ASCENDING_SOUTH: return !canSupportRigidBlock(level, pos.south());
    default: return false;
  }
}

/** RailState: the connection logic shared by every rail. */
export class RailState {
  constructor(level, pos, state) {
    this.level = level;
    this.pos = pos;
    this.state = state;
    this.block = level.blockOf(state);
    this.straight = this.block.isStraight();
    /** @type {BlockPos[]} */
    this.connections = [];
    this.updateConnections(this.block.get(state, 'shape'));
  }

  getConnections() { return this.connections; }

  updateConnections(direction) {
    const p = this.pos, c = this.connections;
    c.length = 0;
    switch (direction) {
      case NORTH_SOUTH: c.push(p.north(), p.south()); break;
      case EAST_WEST: c.push(p.west(), p.east()); break;
      case ASCENDING_EAST: c.push(p.west(), p.east().above()); break;
      case ASCENDING_WEST: c.push(p.west().above(), p.east()); break;
      case ASCENDING_NORTH: c.push(p.north().above(), p.south()); break;
      case ASCENDING_SOUTH: c.push(p.north(), p.south().above()); break;
      case SOUTH_EAST: c.push(p.east(), p.south()); break;
      case SOUTH_WEST: c.push(p.west(), p.south()); break;
      case NORTH_WEST: c.push(p.west(), p.north()); break;
      case NORTH_EAST: c.push(p.east(), p.north()); break;
    }
  }

  removeSoftConnections() {
    for (let i = 0; i < this.connections.length; i++) {
      const rail = this.getRail(this.connections[i]);
      if (rail !== null && rail.connectsTo(this)) this.connections[i] = rail.pos;
      else this.connections.splice(i--, 1);
    }
  }

  hasRail(pos) {
    const L = this.level;
    return isRail(L, L.getBlockState(pos)) || isRail(L, L.getBlockState(pos.above())) || isRail(L, L.getBlockState(pos.below()));
  }

  /** @returns {RailState|null} the rail at pos, or one block above, or one below */
  getRail(pos) {
    const L = this.level;
    let testState = L.getBlockState(pos);
    if (isRail(L, testState)) return new RailState(L, pos, testState);
    let testPos = pos.above();
    testState = L.getBlockState(testPos);
    if (isRail(L, testState)) return new RailState(L, testPos, testState);
    testPos = pos.below();
    testState = L.getBlockState(testPos);
    return isRail(L, testState) ? new RailState(L, testPos, testState) : null;
  }

  connectsTo(rail) { return this.hasConnection(rail.pos); }

  hasConnection(railPos) {
    for (const pos of this.connections) {
      if (pos.x === railPos.x && pos.z === railPos.z) return true;
    }
    return false;
  }

  countPotentialConnections() {
    let count = 0;
    for (const direction of HORIZONTAL) if (this.hasRail(this.pos.relative(direction))) count++;
    return count;
  }

  canConnectTo(rail) { return this.connectsTo(rail) || this.connections.length !== 2; }

  connectTo(rail) {
    this.connections.push(rail.pos);
    const north = this.pos.north(), south = this.pos.south(), west = this.pos.west(), east = this.pos.east();
    const n = this.hasConnection(north), s = this.hasConnection(south);
    const w = this.hasConnection(west), e = this.hasConnection(east);
    let shape = null;
    if (n || s) shape = NORTH_SOUTH;
    if (w || e) shape = EAST_WEST;
    if (!this.straight) {
      if (s && e && !n && !w) shape = SOUTH_EAST;
      if (s && w && !n && !e) shape = SOUTH_WEST;
      if (n && w && !s && !e) shape = NORTH_WEST;
      if (n && e && !s && !w) shape = NORTH_EAST;
    }
    shape = this.ascend(shape, north, south, west, east);
    if (shape === null) shape = NORTH_SOUTH;
    this.state = this.block.with(this.state, 'shape', shape);
    this.level.setBlockAndUpdate(this.pos, this.state);
  }

  /** Both RailState.connectTo and place turn straight rails into slopes toward a rail one block up. */
  ascend(shape, north, south, west, east) {
    const L = this.level;
    if (shape === NORTH_SOUTH) {
      if (isRail(L, L.getBlockState(north.above()))) shape = ASCENDING_NORTH;
      if (isRail(L, L.getBlockState(south.above()))) shape = ASCENDING_SOUTH;
    }
    if (shape === EAST_WEST) {
      if (isRail(L, L.getBlockState(east.above()))) shape = ASCENDING_EAST;
      if (isRail(L, L.getBlockState(west.above()))) shape = ASCENDING_WEST;
    }
    return shape;
  }

  hasNeighborRail(railPos) {
    const neighbor = this.getRail(railPos);
    if (neighbor === null) return false;
    neighbor.removeSoftConnections();
    return neighbor.canConnectTo(this);
  }

  place(hasSignal, first, defaultShape) {
    const north = this.pos.north(), south = this.pos.south(), west = this.pos.west(), east = this.pos.east();
    const n = this.hasNeighborRail(north);
    const s = this.hasNeighborRail(south);
    const w = this.hasNeighborRail(west);
    const e = this.hasNeighborRail(east);
    let shape = null;
    const northOrSouth = n || s;
    const westOrEast = w || e;
    if (northOrSouth && !westOrEast) shape = NORTH_SOUTH;
    if (westOrEast && !northOrSouth) shape = EAST_WEST;
    const southAndEast = s && e, southAndWest = s && w, northAndEast = n && e, northAndWest = n && w;
    if (!this.straight) {
      if (southAndEast && !n && !w) shape = SOUTH_EAST;
      if (southAndWest && !n && !e) shape = SOUTH_WEST;
      if (northAndWest && !s && !e) shape = NORTH_WEST;
      if (northAndEast && !s && !w) shape = NORTH_EAST;
    }
    if (shape === null) {
      if (northOrSouth && westOrEast) shape = defaultShape;
      else if (northOrSouth) shape = NORTH_SOUTH;
      else if (westOrEast) shape = EAST_WEST;
      if (!this.straight) {
        if (hasSignal) {
          if (southAndEast) shape = SOUTH_EAST;
          if (southAndWest) shape = SOUTH_WEST;
          if (northAndEast) shape = NORTH_EAST;
          if (northAndWest) shape = NORTH_WEST;
        } else {
          if (northAndWest) shape = NORTH_WEST;
          if (northAndEast) shape = NORTH_EAST;
          if (southAndWest) shape = SOUTH_WEST;
          if (southAndEast) shape = SOUTH_EAST;
        }
      }
    }
    shape = this.ascend(shape, north, south, west, east);
    if (shape === null) shape = defaultShape;

    this.updateConnections(shape);
    this.state = this.block.with(this.state, 'shape', shape);
    if (first || this.level.getBlockState(this.pos) !== this.state) {
      this.level.setBlockAndUpdate(this.pos, this.state);
      for (let i = 0; i < this.connections.length; i++) {
        const neighbor = this.getRail(this.connections[i]);
        if (neighbor !== null) {
          neighbor.removeSoftConnections();
          if (neighbor.canConnectTo(this)) neighbor.connectTo(this);
        }
      }
    }
    return this;
  }

  getState() { return this.state; }
}

export class RailBlock extends BaseRailBlock {
  updateState(state, level, pos, block) {
    if (block.isSignalSource(block.defaultBlockState()) && new RailState(level, pos, state).countPotentialConnections() === 3) {
      this.updateDir(level, pos, state, false);
    }
  }
}

/** Powered rail and activator rail: power travels up to 8 rails from a powered one. */
export class PoweredRailBlock extends BaseRailBlock {
  findPoweredRailSignal(level, pos, state, forward, searchDepth) {
    if (searchDepth >= 8) return false;
    let { x, y, z } = pos;
    let checkBelow = true;
    let shape = this.get(state, 'shape');
    switch (shape) {
      case NORTH_SOUTH:
        if (forward) z++; else z--;
        break;
      case EAST_WEST:
        if (forward) x--; else x++;
        break;
      case ASCENDING_EAST:
        if (forward) x--; else { x++; y++; checkBelow = false; }
        shape = EAST_WEST;
        break;
      case ASCENDING_WEST:
        if (forward) { x--; y++; checkBelow = false; } else x++;
        shape = EAST_WEST;
        break;
      case ASCENDING_NORTH:
        if (forward) z++; else { z--; y++; checkBelow = false; }
        shape = NORTH_SOUTH;
        break;
      case ASCENDING_SOUTH:
        if (forward) { z++; y++; checkBelow = false; } else z--;
        shape = NORTH_SOUTH;
        break;
    }
    return this.isSameRailWithPower(level, new BlockPos(x, y, z), forward, searchDepth, shape)
      ? true
      : checkBelow && this.isSameRailWithPower(level, new BlockPos(x, y - 1, z), forward, searchDepth, shape);
  }

  isSameRailWithPower(level, pos, forward, searchDepth, dir) {
    const state = level.getBlockState(pos);
    if (!this.is(state)) return false;
    const myShape = this.get(state, 'shape');
    if (dir === EAST_WEST && (myShape === NORTH_SOUTH || myShape === ASCENDING_NORTH || myShape === ASCENDING_SOUTH)) return false;
    if (dir === NORTH_SOUTH && (myShape === EAST_WEST || myShape === ASCENDING_EAST || myShape === ASCENDING_WEST)) return false;
    if (!this.get(state, 'powered')) return false;
    return level.hasNeighborSignal(pos) ? true : this.findPoweredRailSignal(level, pos, state, forward, searchDepth + 1);
  }

  updateState(state, level, pos, block) {
    const isPowered = this.get(state, 'powered');
    const shouldPower = level.hasNeighborSignal(pos)
      || this.findPoweredRailSignal(level, pos, state, true, 0)
      || this.findPoweredRailSignal(level, pos, state, false, 0);
    if (shouldPower !== isPowered) {
      level.setBlockAndUpdate(pos, this.with(state, 'powered', shouldPower));
      level.updateNeighborsAt(pos.below(), this);
      if (isSlope(this.get(state, 'shape'))) level.updateNeighborsAt(pos.above(), this);
    }
  }
}

const PRESSED_CHECK_PERIOD = 20;

export class DetectorRailBlock extends BaseRailBlock {
  isSignalSource() { return true; }

  ownSignal(state) { return this.get(state, 'powered') ? 15 : 0; }

  getDirectSignal(state, level, pos, direction) {
    if (!this.get(state, 'powered')) return 0;
    return direction === UP ? 15 : 0;
  }

  /** Called by minecarts moving through the rail (M5). */
  entityInside(state, level, pos) {
    if (!this.get(state, 'powered')) this.checkPressed(level, pos, state);
  }

  tick(state, level, pos) {
    if (this.get(state, 'powered')) this.checkPressed(level, pos, state);
  }

  checkPressed(level, pos, state) {
    if (this.canSurvive(state, level, pos) && this.is(level.getBlockState(pos))) {
      const wasPressed = this.get(state, 'powered');
      const shouldBePressed = this.getInteractingMinecarts(level, pos).length > 0;
      if (shouldBePressed !== wasPressed) {
        const newState = this.with(state, 'powered', shouldBePressed);
        level.setBlockAndUpdate(pos, newState);
        this.updatePowerToConnected(level, pos, newState, shouldBePressed);
        level.updateNeighborsAt(pos, this);
        level.updateNeighborsAt(pos.below(), this);
      }
      if (shouldBePressed) level.scheduleTick(pos, this, PRESSED_CHECK_PERIOD);
      level.updateNeighbourForOutputSignal(pos, this);
    }
  }

  updatePowerToConnected(level, pos, state) {
    const rail = new RailState(level, pos, state);
    for (const connectionPos of rail.getConnections()) {
      const connectionState = level.getBlockState(connectionPos);
      level.neighborChangedWithState(connectionState, connectionPos, level.blockOf(connectionState), null, false);
    }
  }

  onPlace(state, level, pos, oldState, movedByPiston) {
    if (!this.is(oldState)) {
      const updatedState = this.updateRailState(state, level, pos, movedByPiston);
      this.checkPressed(level, pos, updatedState);
    }
  }

  hasAnalogOutputSignal() { return true; }

  /** The first container minecart on the rail (comparator reads its fill level). */
  getAnalogOutputSignal(state, level, pos) {
    if (this.get(state, 'powered')) {
      const carts = this.getInteractingMinecarts(level, pos).filter(e => e.isContainer?.());
      if (carts.length) return getRedstoneSignalFromContainer(carts[0]);
    }
    return 0;
  }

  /** Minecarts inside the 0.2-inset search box. */
  getInteractingMinecarts(level, pos) {
    return level.getEntitiesOfClass?.('AbstractMinecart', {
      minX: pos.x + 0.2, minY: pos.y, minZ: pos.z + 0.2,
      maxX: pos.x + 1 - 0.2, maxY: pos.y + 1 - 0.2, maxZ: pos.z + 1 - 0.2,
    }) ?? [];
  }
}
