// Ports of CopperBulbBlock, BellBlock (+ BellBlockEntity), RedStoneOreBlock,
// TripWireHookBlock, TripWireBlock and DaylightDetectorBlock (26.3).
//
// Not simulated: entities walking on redstone ore or through tripwire (M5),
// raiders hearing bells, sounds. Simulator helpers (not vanilla): clicking a
// tripwire acts like an entity passing through it; clicking redstone ore
// stands for punching it.

import { Block, UPDATE_CLIENTS } from './Block.js';
import { BlockEntity } from '../blockentity/BlockEntity.js';
import { FaceAttachedHorizontalDirectionalBlock } from './AttachedBlocks.js';
import { UP, DOWN, NORTH, SOUTH, WEST, EAST } from '../core/Direction.js';
import * as Mth from '../core/Mth.js';

// ---- copper bulb -----------------------------------------------------------------

/** Copper bulb (all weathering stages and waxed): toggles on each rising edge. */
export class CopperBulbBlock extends Block {
  onPlace(state, level, pos, oldState) {
    if (level.blockOf(oldState) !== this) this.checkAndFlip(state, level, pos);
  }

  neighborChanged(state, level, pos) {
    this.checkAndFlip(state, level, pos);
  }

  checkAndFlip(state, level, pos) {
    const signal = level.hasNeighborSignal(pos);
    if (signal !== this.get(state, 'powered')) {
      let newState = state;
      if (!this.get(state, 'powered')) newState = this.registry.cycle(state, 'lit');
      level.setBlockAndUpdate(pos, this.with(newState, 'powered', signal));
    }
  }

  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) {
    return this.get(level.getBlockState(pos), 'lit') ? 15 : 0;
  }
}

// ---- bell ------------------------------------------------------------------------

export class BellBlockEntity extends BlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'BellBlock');
    this.ticks = 0;
    this.shaking = false;
    this.clickDirection = null;
  }

  onHit(direction) {
    this.clickDirection = direction;
    if (this.shaking) this.ticks = 0;
    else this.shaking = true;
    this.level.blockEvent(this.pos, this.level.blockOf(this.blockState), 1, direction.ordinal);
  }

  /** BellBlockEntity.serverTick: the swing lasts 50 ticks. */
  tick() {
    if (this.shaking) this.ticks++;
    if (this.ticks >= 50) {
      this.shaking = false;
      this.ticks = 0;
    }
  }
}

export class BellBlock extends Block {
  neighborChanged(state, level, pos) {
    const signal = level.hasNeighborSignal(pos);
    if (signal !== this.get(state, 'powered')) {
      if (signal) this.attemptToRing(level, pos, null);
      level.setBlockAndUpdate(pos, this.with(state, 'powered', signal));
    }
  }

  /** ctx: { face, click } from the viewer; without them the bell just rings. */
  useWithoutItem(state, level, pos, ctx) {
    const face = ctx?.face;
    if (face && ctx.click && !this.isProperHit(state, face, ctx.click[1])) return false;
    this.attemptToRing(level, pos, face ?? null);
    return true;
  }

  isProperHit(state, clickedDirection, clickY) {
    if (clickedDirection.axis === 'y' || clickY > Math.fround(0.8124)) return false;
    const facing = this.get(state, 'facing');
    switch (this.get(state, 'attachment')) {
      case 'floor': return facing.axis === clickedDirection.axis;
      case 'single_wall':
      case 'double_wall': return facing.axis !== clickedDirection.axis;
      case 'ceiling': return true;
      default: return false;
    }
  }

  attemptToRing(level, pos, direction) {
    const be = level.getBlockEntity(pos);
    if (!(be instanceof BellBlockEntity)) return false;
    be.onHit(direction ?? this.get(level.getBlockState(pos), 'facing'));
    return true;
  }

  /** BaseEntityBlock.triggerEvent -> BellBlockEntity.triggerEvent (restarts the swing). */
  triggerEvent(state, level, pos, b0) {
    const be = level.getBlockEntity(pos);
    if (!(be instanceof BellBlockEntity) || b0 !== 1) return false;
    be.ticks = 0;
    be.shaking = true;
    return true;
  }

  /** Placement candidates come from placement.js; this fixes double_wall. */
  getStateForPlacement(state, level, pos) {
    if (this.get(state, 'attachment') !== 'single_wall') return state;
    const axis = this.get(state, 'facing').axis;
    const R = level.registry;
    const sturdy = (p, d) => level.isFaceSturdy(level.getBlockState(p), p, d, 'FULL');
    const doubleAttached = (axis === 'x' && sturdy(pos.west(), EAST) && sturdy(pos.east(), WEST))
      || (axis === 'z' && sturdy(pos.north(), SOUTH) && sturdy(pos.south(), NORTH));
    return doubleAttached ? this.with(state, 'attachment', 'double_wall') : state;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    const attachment = this.get(state, 'attachment');
    const connectedDirection = this.getConnectedDirection(state).opposite;
    if (connectedDirection === directionToNeighbour && !this.canSurvive(state, level, pos) && attachment !== 'double_wall') {
      return level.AIR;
    }
    if (directionToNeighbour.axis === this.get(state, 'facing').axis) {
      const R = level.registry;
      if (attachment === 'double_wall' && !level.isFaceSturdy(neighbourState, neighbourPos, directionToNeighbour, 'FULL')) {
        return this.with(this.with(state, 'attachment', 'single_wall'), 'facing', directionToNeighbour.opposite);
      }
      if (attachment === 'single_wall' && connectedDirection.opposite === directionToNeighbour
        && level.isFaceSturdy(neighbourState, neighbourPos, this.get(state, 'facing'), 'FULL')) {
        return this.with(state, 'attachment', 'double_wall');
      }
    }
    return super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  canSurvive(state, level, pos) {
    const connectionDir = this.getConnectedDirection(state).opposite;
    return connectionDir === UP
      ? Block.canSupportCenter(level, pos.above(), DOWN)
      : FaceAttachedHorizontalDirectionalBlock.canAttach(level, pos, connectionDir);
  }

  getConnectedDirection(state) {
    switch (this.get(state, 'attachment')) {
      case 'floor': return UP;
      case 'ceiling': return DOWN;
      default: return this.get(state, 'facing').opposite;
    }
  }

  newBlockEntity(pos, state) { return new BellBlockEntity(pos, state); }
}

// ---- redstone ore ------------------------------------------------------------------

export class RedStoneOreBlock extends Block {
  /** Simulator: a click stands for punching it (vanilla attack). */
  useWithoutItem(state, level, pos) {
    RedStoneOreBlock.interact(state, level, pos);
    return true;
  }

  /** Right-click with an item lights it; block items still get placed. */
  useItemOn(itemStack, state, level, pos) {
    RedStoneOreBlock.interact(state, level, pos);
    return !itemStack.item?.block;
  }

  /** Entities stepping on it (M5). */
  stepOn(level, pos, state) { RedStoneOreBlock.interact(state, level, pos); }

  static interact(state, level, pos) {
    const block = level.blockOf(state);
    if (!block.get(state, 'lit')) level.setBlockAndUpdate(pos, block.with(state, 'lit', true));
  }

  randomTick(state, level, pos) {
    if (this.get(state, 'lit')) level.setBlockAndUpdate(pos, this.with(state, 'lit', false));
  }
}

// ---- tripwire ------------------------------------------------------------------------

const WIRE_DIRS = { north: NORTH, east: EAST, south: SOUTH, west: WEST };

export class TripWireHookBlock extends Block {
  canSurvive(state, level, pos) {
    const direction = this.get(state, 'facing');
    const relative = pos.relative(direction.opposite);
    return direction.isHorizontal() && level.isFaceSturdy(level.getBlockState(relative), relative, direction, 'FULL');
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.opposite === this.get(state, 'facing') && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  getStateForPlacement(state) {
    return this.with(this.with(state, 'powered', false), 'attached', false);
  }

  setPlacedBy(level, pos, state) {
    TripWireHookBlock.calculateState(level, pos, state, false, false, -1, null);
  }

  /**
   * TripWireHookBlock.calculateState: walks up to 41 blocks of string to the
   * facing hook and sets attached/powered on both hooks and the string.
   */
  static calculateState(level, pos, state, isBeingDestroyed, canUpdate, wireSource, wireSourceState) {
    const block = level.blockOf(state);
    if (!block.propByName.has('facing')) return;
    const R = level.registry;
    const hook = R.block('tripwire_hook'), wire = R.block('tripwire');
    const direction = block.get(state, 'facing');
    const wasAttached = block.propByName.has('attached') ? block.get(state, 'attached') : false;
    const wasPowered = block.propByName.has('powered') ? block.get(state, 'powered') : false;
    let attached = !isBeingDestroyed;
    let powered = false;
    let receiverPos = 0;
    const wireStates = new Array(42).fill(null);
    for (let i = 1; i < 42; i++) {
      const testPos = pos.relative(direction, i);
      let wireState = level.getBlockState(testPos);
      if (hook.is(wireState)) {
        if (hook.get(wireState, 'facing') === direction.opposite) receiverPos = i;
        break;
      }
      if (!wire.is(wireState) && i !== wireSource) {
        wireStates[i] = null;
        attached = false;
      } else {
        if (i === wireSource) wireState = wireSourceState ?? wireState;
        const wireArmed = !wire.get(wireState, 'disarmed');
        const wirePowered = wire.get(wireState, 'powered');
        powered ||= wireArmed && wirePowered;
        wireStates[i] = wireState;
        if (i === wireSource) {
          level.scheduleTick(pos, block, 10);
          attached &&= wireArmed;
        }
      }
    }
    attached &&= receiverPos > 1;
    powered &&= attached;
    const newState = block.with(block.with(block.defaultBlockState(), 'attached', attached), 'powered', powered);
    if (receiverPos > 0) {
      const testPos = pos.relative(direction, receiverPos);
      const opposite = direction.opposite;
      level.setBlockAndUpdate(testPos, block.with(newState, 'facing', opposite));
      TripWireHookBlock.notifyNeighbors(block, level, testPos, opposite);
      if (!hook.is(level.getBlockState(pos))) {
        TripWireHookBlock.onRemoved(newState, level, pos);
        return;
      }
    }
    if (!isBeingDestroyed) {
      level.setBlockAndUpdate(pos, block.with(newState, 'facing', direction));
      if (canUpdate) TripWireHookBlock.notifyNeighbors(block, level, pos, direction);
    }
    if (wasAttached !== attached) {
      for (let i = 1; i < receiverPos; i++) {
        const testPos = pos.relative(direction, i);
        const wireData = wireStates[i];
        if (wireData !== null) {
          const testPosState = level.getBlockState(testPos);
          if (wire.is(testPosState) || hook.is(testPosState)) {
            const b = level.blockOf(wireData);
            level.setBlockAndUpdate(testPos, b.propByName.has('attached') ? b.with(wireData, 'attached', attached) : wireData);
          }
        }
      }
    }
  }

  tick(state, level, pos) {
    TripWireHookBlock.calculateState(level, pos, state, false, true, -1, null);
  }

  static notifyNeighbors(block, level, pos, direction) {
    const front = direction.opposite;
    level.updateNeighborsAt(pos, block);
    level.updateNeighborsAt(pos.relative(front), block);
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston) TripWireHookBlock.onRemoved(state, level, pos);
  }

  static onRemoved(state, level, pos) {
    const block = level.blockOf(state);
    const attached = block.get(state, 'attached');
    const powered = block.get(state, 'powered');
    if (attached || powered) TripWireHookBlock.calculateState(level, pos, state, true, false, -1, null);
    if (powered) TripWireHookBlock.notifyNeighbors(block, level, pos, block.get(state, 'facing'));
  }

  ownSignal(state) { return this.get(state, 'powered') ? 15 : 0; }
  getDirectSignal(state, level, pos, direction) {
    if (!this.get(state, 'powered')) return 0;
    return this.get(state, 'facing') === direction ? 15 : 0;
  }
  isSignalSource() { return true; }
}

export class TripWireBlock extends Block {
  get hook() { return this.registry.block('tripwire_hook'); }

  getStateForPlacement(state, level, pos) {
    let s = this.defaultBlockState();
    for (const [name, d] of Object.entries(WIRE_DIRS)) s = this.with(s, name, this.shouldConnectTo(level.getBlockState(pos.relative(d)), d));
    return s;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.isHorizontal()
      ? this.with(state, directionToNeighbour.name, this.shouldConnectTo(neighbourState, directionToNeighbour))
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  onPlace(state, level, pos, oldState) {
    if (level.blockOf(oldState) !== this) this.updateSource(level, pos, state);
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston) this.updateSource(level, pos, this.with(state, 'powered', true));
  }

  updateSource(level, pos, state) {
    const hook = this.hook;
    for (const direction of [SOUTH, WEST]) {
      for (let i = 1; i < 42; i++) {
        const testPos = pos.relative(direction, i);
        const block = level.getBlockState(testPos);
        if (hook.is(block)) {
          if (hook.get(block, 'facing') === direction.opposite) {
            TripWireHookBlock.calculateState(level, testPos, block, false, true, i, state);
          }
          break;
        }
        if (!this.is(block)) break;
      }
    }
  }

  /** Entities inside the string (M5). */
  entityInside(state, level, pos) {
    if (!this.get(state, 'powered') && !level.blockTicks.hasScheduledTick(pos, this)) this.checkPressed(level, pos, 1);
  }

  /** Simulator: a click acts like an entity passing through the string. */
  useWithoutItem(state, level, pos) {
    this.entityInside(state, level, pos);
    return true;
  }

  tick(state, level, pos) {
    if (this.get(level.getBlockState(pos), 'powered')) this.checkPressed(level, pos, this.entitiesInside(level, pos));
  }

  /** Entities in the string's box (M5): none until entities exist. */
  entitiesInside(level, pos) {
    return level.getEntities?.(null, { minX: pos.x, minY: pos.y, minZ: pos.z, maxX: pos.x + 1, maxY: pos.y + 0.5, maxZ: pos.z + 1 })?.length ?? 0;
  }

  checkPressed(level, pos, entityCount) {
    let state = level.getBlockState(pos);
    const wasPressed = this.get(state, 'powered');
    const shouldBePressed = entityCount > 0;
    if (shouldBePressed !== wasPressed) {
      state = this.with(state, 'powered', shouldBePressed);
      level.setBlockAndUpdate(pos, state);
      this.updateSource(level, pos, state);
    }
    if (shouldBePressed) level.scheduleTick(pos, this, 10);
    else if (wasPressed) level.scheduleTick(pos, this, 1);
  }

  shouldConnectTo(blockState, direction) {
    const hook = this.hook;
    return hook.is(blockState) ? hook.get(blockState, 'facing') === direction.opposite : this.is(blockState);
  }
}

// ---- daylight detector ------------------------------------------------------------------

export class DaylightDetectorBlockEntity extends BlockEntity {
  constructor(pos, blockState) { super(pos, blockState, 'DaylightDetectorBlock'); }

  /** DaylightDetectorBlock.tickEntity: every 20 game ticks. */
  tick(level) {
    if (level.gameTime % 20 === 0) DaylightDetectorBlock.updateSignalStrength(level.getBlockState(this.pos), level, this.pos);
  }
}

export class DaylightDetectorBlock extends Block {
  ownSignal(state) { return this.get(state, 'power'); }
  isSignalSource() { return true; }

  static updateSignalStrength(state, level, pos) {
    const block = level.blockOf(state);
    const f = Math.fround;
    let target = level.getEffectiveSkyBrightness(pos);
    let sunAngle = f(level.sunAngle() * f(Math.PI / 180));
    if (block.get(state, 'inverted')) {
      target = 15 - target;
    } else if (target > 0) {
      const offset = sunAngle < f(Math.PI) ? 0 : f(Math.PI * 2);
      sunAngle = f(sunAngle + f(f(offset - sunAngle) * f(0.2)));
      target = Math.round(f(target * Mth.cos(sunAngle)));
    }
    target = Mth.clamp(target, 0, 15);
    if (block.get(state, 'power') !== target) level.setBlockAndUpdate(pos, block.with(state, 'power', target));
  }

  useWithoutItem(state, level, pos) {
    const newState = this.registry.cycle(state, 'inverted');
    level.setBlock(pos, newState, UPDATE_CLIENTS);
    DaylightDetectorBlock.updateSignalStrength(newState, level, pos);
    return true;
  }

  newBlockEntity(pos, state) { return new DaylightDetectorBlockEntity(pos, state); }
}
