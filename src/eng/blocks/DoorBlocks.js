// Ports of DoorBlock, TrapDoorBlock and FenceGateBlock (26.3). Wooden,
// copper (all weathering stages and waxed) and iron variants share these
// classes; the dumped BlockSetType / WoodType says whether a hand can open it.
//
// Placement context (`ctx`, from Engine.placeItem): { face, look, click,
// replacing }, where click is the clicked point relative to the placed
// block's corner. Without ctx (Engine.place from code) the given state's
// facing/half/hinge are kept and only the world-dependent parts are fixed.
//
// Not simulated: copper weathering (random ticks), wind charges/explosions,
// waterlogging, sounds.

import { Block, UPDATE_CLIENTS, UPDATE_IMMEDIATE } from './Block.js';
import { UP, DOWN } from '../core/Direction.js';
import { horizontalDirection } from '../placement.js';

const canOpenByHand = block => block.fields?.type?.canOpenByHand ?? true;

export class DoorBlock extends Block {
  isOpen(state) { return this.get(state, 'open'); }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    const half = this.get(state, 'half');
    const lower = half === 'lower';
    if (directionToNeighbour.axis !== 'y' || lower !== (directionToNeighbour === UP)) {
      return lower && directionToNeighbour === DOWN && !this.canSurvive(state, level, pos)
        ? level.AIR
        : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
    }
    // The other half: copy its state (open, powered, hinge, facing), keep our half.
    const other = level.blockOf(neighbourState);
    return other.isA('DoorBlock') && other.get(neighbourState, 'half') !== half
      ? other.with(neighbourState, 'half', half)
      : level.AIR;
  }

  /** Returns null when the space above is taken (the door needs two blocks). */
  getStateForPlacement(state, level, pos, ctx) {
    const above = pos.above();
    if (!level.isInValidBounds(above) || !level.registry.canBeReplaced(level.getBlockState(above))) return null;
    const facing = ctx ? horizontalDirection(ctx.look) : this.get(state, 'facing');
    const powered = level.hasNeighborSignal(pos) || level.hasNeighborSignal(above);
    let s = this.with(this.defaultBlockState(), 'facing', facing);
    s = this.with(s, 'hinge', ctx ? this.getHinge(level, pos, facing, ctx.click) : this.get(state, 'hinge'));
    s = this.with(s, 'powered', powered);
    s = this.with(s, 'open', powered);
    return this.with(s, 'half', 'lower');
  }

  setPlacedBy(level, pos, state) {
    level.setBlockAndUpdate(pos.above(), this.with(state, 'half', 'upper'));
  }

  getHinge(level, pos, placeDirection, click = [0.5, 0.5, 0.5]) {
    const R = level.registry;
    const abovePos = pos.above();
    const leftDirection = placeDirection.getCounterClockWise();
    const leftPos = pos.relative(leftDirection);
    const leftState = level.getBlockState(leftPos);
    const leftAboveState = level.getBlockState(abovePos.relative(leftDirection));
    const rightDirection = placeDirection.getClockWise();
    const rightPos = pos.relative(rightDirection);
    const rightState = level.getBlockState(rightPos);
    const rightAboveState = level.getBlockState(abovePos.relative(rightDirection));
    const full = s => R.isCollisionShapeFullBlock(s);
    const solidBlockBalance = (full(leftState) ? -1 : 0) + (full(leftAboveState) ? -1 : 0)
      + (full(rightState) ? 1 : 0) + (full(rightAboveState) ? 1 : 0);
    const isLowerDoor = s => { const b = level.blockOf(s); return b.isA('DoorBlock') && b.get(s, 'half') === 'lower'; };
    const doorLeft = isLowerDoor(leftState);
    const doorRight = isLowerDoor(rightState);
    if ((!doorLeft || doorRight) && solidBlockBalance <= 0) {
      if ((!doorRight || doorLeft) && solidBlockBalance >= 0) {
        const stepX = placeDirection.dx, stepZ = placeDirection.dz;
        const [clickX, , clickZ] = click;
        return (stepX >= 0 || !(clickZ < 0.5)) && (stepX <= 0 || !(clickZ > 0.5))
          && (stepZ >= 0 || !(clickX > 0.5)) && (stepZ <= 0 || !(clickX < 0.5))
          ? 'left' : 'right';
      }
      return 'left';
    }
    return 'right';
  }

  useWithoutItem(state, level, pos) {
    if (!canOpenByHand(this)) return false;
    level.setBlock(pos, this.registry.cycle(state, 'open'), UPDATE_CLIENTS | UPDATE_IMMEDIATE);
    return true;
  }

  setOpen(level, state, pos, shouldOpen) {
    if (this.is(state) && this.get(state, 'open') !== shouldOpen) {
      level.setBlock(pos, this.with(state, 'open', shouldOpen), UPDATE_CLIENTS | UPDATE_IMMEDIATE);
    }
  }

  neighborChanged(state, level, pos, block) {
    const signal = level.hasNeighborSignal(pos)
      || level.hasNeighborSignal(pos.relative(this.get(state, 'half') === 'lower' ? UP : DOWN));
    // Updates from the same kind of door are ignored (the other half).
    if (block !== this && signal !== this.get(state, 'powered')) {
      level.setBlock(pos, this.with(this.with(state, 'powered', signal), 'open', signal), UPDATE_CLIENTS);
    }
  }

  canSurvive(state, level, pos) {
    const belowState = level.getBlockState(pos.below());
    return this.get(state, 'half') === 'lower'
      ? level.isFaceSturdy(belowState, pos.below(), UP, 'FULL')
      : this.is(belowState);
  }
}

export class TrapDoorBlock extends Block {
  /** Placement facing/half come from the click (see placement.js); power from the world. */
  getStateForPlacement(state, level, pos) {
    let s = this.with(state, 'waterlogged', false);
    if (level.hasNeighborSignal(pos)) s = this.with(this.with(s, 'open', true), 'powered', true);
    return s;
  }

  useWithoutItem(state, level, pos) {
    if (!canOpenByHand(this)) return false;
    this.toggle(state, level, pos);
    return true;
  }

  toggle(state, level, pos) {
    level.setBlock(pos, this.registry.cycle(state, 'open'), UPDATE_CLIENTS);
  }

  neighborChanged(state, level, pos) {
    const signal = level.hasNeighborSignal(pos);
    if (signal !== this.get(state, 'powered')) {
      if (this.get(state, 'open') !== signal) state = this.with(state, 'open', signal);
      level.setBlock(pos, this.with(state, 'powered', signal), UPDATE_CLIENTS);
    }
  }
}

export class FenceGateBlock extends Block {
  isWall(level, state) { return level.isInTag(state, 'walls'); }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (this.get(state, 'facing').getClockWise().axis !== directionToNeighbour.axis) {
      return super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
    }
    const inWall = this.isWall(level, neighbourState)
      || this.isWall(level, level.getBlockState(pos.relative(directionToNeighbour.opposite)));
    return this.with(state, 'in_wall', inWall);
  }

  getStateForPlacement(state, level, pos, ctx) {
    const isOpen = level.hasNeighborSignal(pos);
    const direction = ctx ? horizontalDirection(ctx.look) : this.get(state, 'facing');
    const axis = direction.axis;
    const inWall = (axis === 'z' && (this.isWall(level, level.getBlockState(pos.west())) || this.isWall(level, level.getBlockState(pos.east()))))
      || (axis === 'x' && (this.isWall(level, level.getBlockState(pos.north())) || this.isWall(level, level.getBlockState(pos.south()))));
    let s = this.with(this.defaultBlockState(), 'facing', direction);
    s = this.with(s, 'open', isOpen);
    s = this.with(s, 'powered', isOpen);
    return this.with(s, 'in_wall', inWall);
  }

  /** Opens away from the player: ctx.look is the player's look vector. */
  useWithoutItem(state, level, pos, ctx) {
    if (this.get(state, 'open')) {
      state = this.with(state, 'open', false);
    } else {
      if (ctx?.look) {
        const direction = horizontalDirection(ctx.look);
        if (this.get(state, 'facing') === direction.opposite) state = this.with(state, 'facing', direction);
      }
      state = this.with(state, 'open', true);
    }
    level.setBlock(pos, state, UPDATE_CLIENTS | UPDATE_IMMEDIATE);
    return true;
  }

  neighborChanged(state, level, pos) {
    const hasPower = level.hasNeighborSignal(pos);
    if (this.get(state, 'powered') !== hasPower) {
      level.setBlock(pos, this.with(this.with(state, 'powered', hasPower), 'open', hasPower), UPDATE_CLIENTS);
    }
  }
}
