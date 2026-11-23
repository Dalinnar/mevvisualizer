// Ports of DiodeBlock, RepeaterBlock and ComparatorBlock (26.3).

import { Block, UPDATE_CLIENTS } from './Block.js';
import { AABB } from '../phys/AABB.js';
import { DOWN, UP, DIRECTIONS } from '../core/Direction.js';
import { TickPriority } from '../level/LevelTicks.js';
import { ComparatorBlockEntity } from '../blockentity/BlockEntity.js';

export class DiodeBlock extends Block {
  canSurvive(state, level, pos) {
    const belowPos = pos.below();
    return this.canSurviveOn(level, belowPos, level.getBlockState(belowPos));
  }

  canSurviveOn(level, neighborPos, neighborState) {
    return level.isFaceSturdy(neighborState, neighborPos, UP, 'RIGID');
  }

  tick(state, level, pos) {
    if (!this.isLocked(level, pos, state)) {
      const on = this.get(state, 'powered');
      const shouldTurnOn = this.shouldTurnOn(level, pos, state);
      if (on && !shouldTurnOn) {
        level.setBlock(pos, this.with(state, 'powered', false), UPDATE_CLIENTS);
      } else if (!on) {
        level.setBlock(pos, this.with(state, 'powered', true), UPDATE_CLIENTS);
        if (!shouldTurnOn) level.scheduleTick(pos, this, this.getDelay(state), TickPriority.VERY_HIGH);
      }
    }
  }

  neighborChanged(state, level, pos, block, orientation, movedByPiston) {
    if (this.is(level.getBlockState(pos))) {
      if (this.canSurvive(state, level, pos)) {
        this.checkTickOnNeighbor(level, pos, state);
      } else {
        Block.dropResources(state, level, pos);
        level.removeBlock(pos, false);
        for (const direction of DIRECTIONS) level.updateNeighborsAt(pos.relative(direction), this);
      }
    }
  }

  checkTickOnNeighbor(level, pos, state) {
    if (!this.isLocked(level, pos, state)) {
      const on = this.get(state, 'powered');
      const shouldTurnOn = this.shouldTurnOn(level, pos, state);
      if (on !== shouldTurnOn && !level.blockTicks.willTickThisTick(pos, this)) {
        let priority = TickPriority.HIGH;
        if (this.shouldPrioritize(level, pos, state)) priority = TickPriority.EXTREMELY_HIGH;
        else if (on) priority = TickPriority.VERY_HIGH;
        level.scheduleTick(pos, this, this.getDelay(state), priority);
      }
    }
  }

  isLocked(level, pos, state) { return false; }

  shouldTurnOn(level, pos, state) {
    return this.getInputSignal(level, pos, state) > 0;
  }

  getInputSignal(level, pos, state) {
    const direction = this.get(state, 'facing');
    const targetPos = pos.relative(direction);
    const input = level.getSignal(targetPos, direction);
    if (input >= 15) return input;
    const targetState = level.getBlockState(targetPos);
    return Math.max(input, level.WIRE.is(targetState) ? level.registry.getValue(targetState, 'power') : 0);
  }

  getAlternateSignal(level, pos, state) {
    const direction = this.get(state, 'facing');
    const clockWise = direction.clockWise;
    const counterClockWise = direction.counterClockWise;
    const sideInputDiodesOnly = this.sideInputDiodesOnly();
    return Math.max(
      level.getControlInputSignal(pos.relative(clockWise), clockWise, sideInputDiodesOnly),
      level.getControlInputSignal(pos.relative(counterClockWise), counterClockWise, sideInputDiodesOnly),
    );
  }

  isSignalSource() { return true; }

  ownSignal(state, level, pos) {
    return this.get(state, 'powered') ? this.getOutputSignal(level, pos, state) : 0;
  }

  getDirectSignal(state, level, pos, direction) {
    return this.getSignal(state, level, pos, direction);
  }

  getSignal(state, level, pos, direction) {
    return this.get(state, 'facing') === direction ? this.ownSignal(state, level, pos) : 0;
  }

  setPlacedBy(level, pos, state) {
    if (this.shouldTurnOn(level, pos, state)) level.scheduleTick(pos, this, 1);
  }

  onPlace(state, level, pos, oldState, movedByPiston) {
    this.updateNeighborsInFront(level, pos, state);
  }

  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {
    if (!movedByPiston) this.updateNeighborsInFront(level, pos, state);
  }

  updateNeighborsInFront(level, pos, state) {
    const direction = this.get(state, 'facing');
    const oppositePos = pos.relative(direction.opposite);
    level.neighborChanged(oppositePos, this, null);
    level.updateNeighborsAtExceptFromFacing(oppositePos, this, direction, null);
  }

  sideInputDiodesOnly() { return false; }

  getOutputSignal(level, pos, state) { return 15; }

  shouldPrioritize(level, pos, state) {
    const direction = this.get(state, 'facing').opposite;
    const oppositeState = level.getBlockState(pos.relative(direction));
    const oppositeBlock = level.blockOf(oppositeState);
    return oppositeBlock.isA('DiodeBlock') && level.registry.getValue(oppositeState, 'facing') !== direction;
  }

  getDelay(state) { throw new Error('abstract'); }
}

export class RepeaterBlock extends DiodeBlock {
  getDelay(state) { return this.get(state, 'delay') * 2; }

  getStateForPlacement(state, level, pos) {
    return this.with(state, 'locked', this.isLocked(level, pos, state));
  }

  /** Right-click cycles the delay. */
  useWithoutItem(state, level, pos) {
    level.setBlockAndUpdate(pos, this.registry.cycle(state, 'delay'));
    return true;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (directionToNeighbour === DOWN && !this.canSurviveOn(level, neighbourPos, neighbourState)) return level.AIR;
    return directionToNeighbour.axis !== this.get(state, 'facing').axis
      ? this.with(state, 'locked', this.isLocked(level, pos, state))
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  shouldRedstoneWireConnectTo(state, level, pos, direction) {
    const repeaterDirection = this.get(state, 'facing');
    return repeaterDirection === direction || repeaterDirection.opposite === direction;
  }

  isLocked(level, pos, state) {
    return this.getAlternateSignal(level, pos, state) > 0;
  }

  sideInputDiodesOnly() { return true; }
}

export class ComparatorBlock extends DiodeBlock {
  getDelay() { return 2; }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour === DOWN && !this.canSurviveOn(level, neighbourPos, neighbourState)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  getOutputSignal(level, pos, state) {
    const be = level.getBlockEntity(pos);
    return be instanceof ComparatorBlockEntity ? be.getOutputSignal() : 0;
  }

  calculateOutputSignal(level, pos, state) {
    const inputSignal = this.getInputSignal(level, pos, state);
    if (inputSignal === 0) return 0;
    const alternateSignal = this.getAlternateSignal(level, pos, state);
    if (alternateSignal > inputSignal) return 0;
    return this.get(state, 'mode') === 'subtract' ? inputSignal - alternateSignal : inputSignal;
  }

  shouldTurnOn(level, pos, state) {
    const input = this.getInputSignal(level, pos, state);
    if (input === 0) return false;
    const sideInput = this.getAlternateSignal(level, pos, state);
    return input > sideInput ? true : input === sideInput && this.get(state, 'mode') === 'compare';
  }

  getInputSignal(level, pos, state) {
    let resultSignal = super.getInputSignal(level, pos, state);
    const direction = this.get(state, 'facing');
    let targetPos = pos.relative(direction);
    let targetState = level.getBlockState(targetPos);
    let targetBlock = level.blockOf(targetState);
    if (targetBlock.hasAnalogOutputSignal(targetState)) {
      resultSignal = targetBlock.getAnalogOutputSignal(targetState, level, targetPos, direction.opposite);
    } else if (resultSignal < 15 && level.isRedstoneConductor(targetState)) {
      targetPos = targetPos.relative(direction);
      targetState = level.getBlockState(targetPos);
      targetBlock = level.blockOf(targetState);
      const itemFrame = this.getItemFrame(level, direction, targetPos);
      const itemFrameOrBlockSignal = Math.max(
        itemFrame === null ? -Infinity : itemFrame.getAnalogOutput(),
        targetBlock.hasAnalogOutputSignal(targetState) ? targetBlock.getAnalogOutputSignal(targetState, level, targetPos, direction.opposite) : -Infinity,
      );
      if (itemFrameOrBlockSignal !== -Infinity) resultSignal = itemFrameOrBlockSignal;
    }
    return resultSignal;
  }

  /** ComparatorBlock.getItemFrame: the one item frame in that cell facing the comparator's way (none if several). */
  getItemFrame(level, direction, tPos) {
    const frames = level.getEntitiesOfClass('ItemFrame', new AABB(tPos.x, tPos.y, tPos.z, tPos.x + 1, tPos.y + 1, tPos.z + 1),
      e => e.getDirection() === direction);
    return frames.length === 1 ? frames[0] : null;
  }

  /** Right-click toggles compare/subtract. */
  useWithoutItem(state, level, pos) {
    state = this.registry.cycle(state, 'mode');
    level.setBlock(pos, state, UPDATE_CLIENTS);
    if (this.is(level.getBlockState(pos))) this.refreshOutputState(level, pos, state);
    return true;
  }

  checkTickOnNeighbor(level, pos, state) {
    if (!level.blockTicks.willTickThisTick(pos, this)) {
      const outputValue = this.calculateOutputSignal(level, pos, state);
      const be = level.getBlockEntity(pos);
      const oldValue = be instanceof ComparatorBlockEntity ? be.getOutputSignal() : 0;
      if (outputValue !== oldValue || this.get(state, 'powered') !== this.shouldTurnOn(level, pos, state)) {
        const priority = this.shouldPrioritize(level, pos, state) ? TickPriority.HIGH : TickPriority.NORMAL;
        level.scheduleTick(pos, this, 2, priority);
      }
    }
  }

  refreshOutputState(level, pos, state) {
    const outputValue = this.calculateOutputSignal(level, pos, state);
    const be = level.getBlockEntity(pos);
    let oldValue = 0;
    if (be instanceof ComparatorBlockEntity) {
      oldValue = be.getOutputSignal();
      be.setOutputSignal(outputValue);
    }
    if (oldValue !== outputValue || this.get(state, 'mode') === 'compare') {
      const sourceOn = this.shouldTurnOn(level, pos, state);
      const isOn = this.get(state, 'powered');
      if (isOn && !sourceOn) level.setBlock(pos, this.with(state, 'powered', false), UPDATE_CLIENTS);
      else if (!isOn && sourceOn) level.setBlock(pos, this.with(state, 'powered', true), UPDATE_CLIENTS);
      this.updateNeighborsInFront(level, pos, state);
    }
  }

  tick(state, level, pos) {
    this.refreshOutputState(level, pos, state);
  }

  triggerEvent(state, level, pos, b0, b1) {
    return false; // ComparatorBlockEntity has no block events
  }

  newBlockEntity(pos, state) {
    return new ComparatorBlockEntity(pos, state);
  }
}
