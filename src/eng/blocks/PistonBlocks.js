// Ports of PistonBaseBlock, PistonStructureResolver, PistonHeadBlock and
// MovingPistonBlock (26.3). PistonMovingBlockEntity (B36) is in
// blockentity/PistonMovingBlockEntity.js.
//
// Entities (pushing mobs/items, slime bounce, honey) are not simulated yet.

import { Block, UPDATE_CLIENTS, UPDATE_KNOWN_SHAPE, UPDATE_INVISIBLE, UPDATE_MOVE_BY_PISTON, UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS, UPDATE_NEIGHBORS, UPDATE_SUPPRESS_DROPS } from './Block.js';
import { DOWN, UP, DIRECTIONS } from '../core/Direction.js';
import { JavaHashMap } from '../core/JavaHash.js';
import { PistonMovingBlockEntity } from '../blockentity/PistonMovingBlockEntity.js';

export const TRIGGER_EXTEND = 0;
export const TRIGGER_CONTRACT = 1;
export const TRIGGER_DROP = 2;
const MAX_PUSH_DEPTH = 12;

const F_276 = UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS | UPDATE_KNOWN_SHAPE | UPDATE_INVISIBLE; // 276
const F_324 = UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS | UPDATE_MOVE_BY_PISTON | UPDATE_INVISIBLE; // 324
const F_67 = UPDATE_MOVE_BY_PISTON | UPDATE_CLIENTS | UPDATE_NEIGHBORS; // 67
const F_18 = UPDATE_KNOWN_SHAPE | UPDATE_CLIENTS; // 18
const F_82 = UPDATE_MOVE_BY_PISTON | UPDATE_KNOWN_SHAPE | UPDATE_CLIENTS; // 82

const blocks = level => level.pistonBlocks ??= {
  PISTON: level.registry.block('piston'),
  STICKY_PISTON: level.registry.block('sticky_piston'),
  PISTON_HEAD: level.registry.block('piston_head'),
  MOVING_PISTON: level.registry.block('moving_piston'),
  SLIME_BLOCK: level.registry.block('slime_block'),
  HONEY_BLOCK: level.registry.block('honey_block'),
};

/** PistonBaseBlock.isPushable */
export function isPushable(state, level, pos, direction, allowDestroyable, connectionDirection) {
  const R = level.registry;
  const B = blocks(level);
  const minY = level.minY, maxY = level.maxY - 1;
  if (pos.y < minY || pos.y > maxY) return false; // world border: unlimited here
  if (R.isAir(state)) return true;
  if (direction === DOWN && pos.y === minY) return false;
  if (direction === UP && pos.y === maxY) return false;
  if (!B.PISTON.is(state) && !B.STICKY_PISTON.is(state)) {
    if (R.getDestroySpeed(state) === -1) return false;
    switch (R.getPistonPushReaction(state)) {
      case 'IMMOVEABLE': return false;
      case 'POPPED': return allowDestroyable;
      case 'PUSH': return direction === connectionDirection;
    }
  } else if (R.getValue(state, 'extended')) {
    return false;
  }
  return !R.hasBlockEntity(state);
}

export class PistonStructureResolver {
  constructor(level, pistonPos, direction, extending) {
    this.level = level;
    this.pistonPos = pistonPos;
    this.pistonDirection = direction;
    this.extending = extending;
    /** @type {import('../core/BlockPos.js').BlockPos[]} */
    this.toPush = [];
    this.toDestroy = [];
    if (extending) {
      this.pushDirection = direction;
      this.startPos = pistonPos.relative(direction);
    } else {
      this.pushDirection = direction.opposite;
      this.startPos = pistonPos.relative(direction, 2);
    }
  }

  indexOfPush(pos) {
    for (let i = 0; i < this.toPush.length; i++) if (this.toPush[i].equals(pos)) return i;
    return -1;
  }

  resolve() {
    const level = this.level;
    this.toPush.length = 0;
    this.toDestroy.length = 0;
    const nextState = level.getBlockState(this.startPos);
    if (!isPushable(nextState, level, this.startPos, this.pushDirection, false, this.pistonDirection)) {
      if (this.extending && level.registry.getPistonPushReaction(nextState) === 'POPPED') {
        this.toDestroy.push(this.startPos);
        return true;
      }
      return false;
    }
    if (!this.addBlockLine(this.startPos, this.pushDirection)) return false;
    for (let i = 0; i < this.toPush.length; i++) {
      const pos = this.toPush[i];
      if (this.isSticky(level.getBlockState(pos)) && !this.addBranchingBlocks(pos)) return false;
    }
    return true;
  }

  isSticky(state) {
    const B = blocks(this.level);
    return B.SLIME_BLOCK.is(state) || B.HONEY_BLOCK.is(state);
  }

  canStickToEachOther(state1, state2) {
    const B = blocks(this.level);
    if (B.HONEY_BLOCK.is(state1) && B.SLIME_BLOCK.is(state2)) return false;
    if (B.SLIME_BLOCK.is(state1) && B.HONEY_BLOCK.is(state2)) return false;
    return this.isSticky(state1) || this.isSticky(state2);
  }

  addBlockLine(start, direction) {
    const level = this.level, R = level.registry;
    let nextState = level.getBlockState(start);
    if (R.isAir(nextState)) return true;
    if (!isPushable(nextState, level, start, this.pushDirection, false, direction)) return true;
    if (start.equals(this.pistonPos)) return true;
    if (this.indexOfPush(start) >= 0) return true;

    let blockCount = 1;
    if (blockCount + this.toPush.length > MAX_PUSH_DEPTH) return false;
    while (this.isSticky(nextState)) {
      const pos = start.relative(this.pushDirection.opposite, blockCount);
      const previousState = nextState;
      nextState = level.getBlockState(pos);
      if (R.isAir(nextState)
        || !this.canStickToEachOther(previousState, nextState)
        || !isPushable(nextState, level, pos, this.pushDirection, false, this.pushDirection.opposite)
        || pos.equals(this.pistonPos)) {
        break;
      }
      if (++blockCount + this.toPush.length > MAX_PUSH_DEPTH) return false;
    }

    let blocksAdded = 0;
    for (let i = blockCount - 1; i >= 0; i--) {
      this.toPush.push(start.relative(this.pushDirection.opposite, i));
      blocksAdded++;
    }

    for (let i = 1; ; i++) {
      const pos = start.relative(this.pushDirection, i);
      const collisionPos = this.indexOfPush(pos);
      if (collisionPos > -1) {
        this.reorderListAtCollision(blocksAdded, collisionPos);
        for (let j = 0; j <= collisionPos + blocksAdded; j++) {
          const blockPos = this.toPush[j];
          if (this.isSticky(level.getBlockState(blockPos)) && !this.addBranchingBlocks(blockPos)) return false;
        }
        return true;
      }
      nextState = level.getBlockState(pos);
      if (R.isAir(nextState)) return true;
      if (!isPushable(nextState, level, pos, this.pushDirection, true, this.pushDirection) || pos.equals(this.pistonPos)) return false;
      if (R.getPistonPushReaction(nextState) === 'POPPED') {
        this.toDestroy.push(pos);
        return true;
      }
      if (this.toPush.length >= MAX_PUSH_DEPTH) return false;
      this.toPush.push(pos);
      blocksAdded++;
    }
  }

  reorderListAtCollision(blocksAdded, collisionPos) {
    const head = this.toPush.slice(0, collisionPos);
    const lastLineAdded = this.toPush.slice(this.toPush.length - blocksAdded);
    const collisionToLine = this.toPush.slice(collisionPos, this.toPush.length - blocksAdded);
    this.toPush = [...head, ...lastLineAdded, ...collisionToLine];
  }

  addBranchingBlocks(fromPos) {
    const level = this.level;
    const fromState = level.getBlockState(fromPos);
    for (const direction of DIRECTIONS) {
      if (direction.axis !== this.pushDirection.axis) {
        const neighbourPos = fromPos.relative(direction);
        const neighbourState = level.getBlockState(neighbourPos);
        if (this.canStickToEachOther(neighbourState, fromState) && !this.addBlockLine(neighbourPos, direction)) return false;
      }
    }
    return true;
  }
}

export class PistonBaseBlock extends Block {
  get isSticky() { return !!this.fields.isSticky; }

  setPlacedBy(level, pos, state) {
    this.checkIfExtend(level, pos, state);
  }

  neighborChanged(state, level, pos) {
    this.checkIfExtend(level, pos, state);
  }

  onPlace(state, level, pos, oldState) {
    if (!this.is(oldState) && level.getBlockEntity(pos) === null) this.checkIfExtend(level, pos, state);
  }

  checkIfExtend(level, pos, state) {
    const direction = this.get(state, 'facing');
    const extend = this.getNeighborSignal(level, pos, direction);
    if (extend && !this.get(state, 'extended')) {
      if (new PistonStructureResolver(level, pos, direction, true).resolve()) {
        level.blockEvent(pos, this, TRIGGER_EXTEND, direction.ordinal);
      }
    } else if (!extend && this.get(state, 'extended')) {
      const pushedPos = pos.relative(direction, 2);
      const pushedState = level.getBlockState(pushedPos);
      let event = TRIGGER_CONTRACT;
      if (blocks(level).MOVING_PISTON.is(pushedState) && level.registry.getValue(pushedState, 'facing') === direction) {
        const be = level.getBlockEntity(pushedPos);
        if (be instanceof PistonMovingBlockEntity && be.isExtending()
          && (be.getProgress(0) < 0.5 || level.gameTime === be.getLastTicked() || level.handlingTick)) {
          event = TRIGGER_DROP;
        }
      }
      level.blockEvent(pos, this, event, direction.ordinal);
    }
  }

  /** Includes quasi-connectivity: power sources around the block above count too. */
  getNeighborSignal(level, pos, pushDirection) {
    for (const direction of DIRECTIONS) {
      if (direction !== pushDirection && level.hasSignal(pos.relative(direction), direction)) return true;
    }
    if (level.hasSignal(pos, DOWN)) return true;
    const above = pos.above();
    for (const direction of DIRECTIONS) {
      if (direction !== DOWN && level.hasSignal(above.relative(direction), direction)) return true;
    }
    return false;
  }

  triggerEvent(state, level, pos, b0, b1) {
    const B = blocks(level);
    const direction = this.get(state, 'facing');
    const extendedState = this.with(state, 'extended', true);
    const extend = this.getNeighborSignal(level, pos, direction);
    if (extend && (b0 === TRIGGER_CONTRACT || b0 === TRIGGER_DROP)) {
      level.setBlock(pos, extendedState, UPDATE_CLIENTS);
      return false;
    }
    if (!extend && b0 === TRIGGER_EXTEND) return false;

    if (b0 === TRIGGER_EXTEND) {
      if (!this.moveBlocks(level, pos, direction, true)) return false;
      level.setBlock(pos, extendedState, F_67);
    } else if (b0 === TRIGGER_CONTRACT || b0 === TRIGGER_DROP) {
      const headBe = level.getBlockEntity(pos.relative(direction));
      if (headBe instanceof PistonMovingBlockEntity) headBe.finalTick();
      let movingPistonState = B.MOVING_PISTON.with(B.MOVING_PISTON.defaultBlockState(), 'facing', direction);
      movingPistonState = B.MOVING_PISTON.with(movingPistonState, 'type', this.isSticky ? 'sticky' : 'normal');
      level.setBlock(pos, movingPistonState, F_276);
      const baseState = this.with(this.defaultBlockState(), 'facing', DIRECTIONS[b1 & 7]);
      level.addAndRegisterBlockEntity(new PistonMovingBlockEntity(pos, movingPistonState, baseState, direction, false, true));
      level.updateNeighborsAt(pos, B.MOVING_PISTON);
      level.updateNeighbourShapes(movingPistonState, pos, UPDATE_CLIENTS);
      if (this.isSticky) {
        const twoPos = pos.offset(direction.dx * 2, direction.dy * 2, direction.dz * 2);
        const movingState = level.getBlockState(twoPos);
        let pistonPiece = false;
        if (B.MOVING_PISTON.is(movingState)) {
          const entity = level.getBlockEntity(twoPos);
          if (entity instanceof PistonMovingBlockEntity && entity.getDirection() === direction && entity.isExtending()) {
            entity.finalTick();
            pistonPiece = true;
          }
        }
        if (!pistonPiece) {
          const R = level.registry;
          if (b0 !== TRIGGER_CONTRACT
            || R.isAir(movingState)
            || !isPushable(movingState, level, twoPos, direction.opposite, false, direction)
            || (R.getPistonPushReaction(movingState) !== 'PUSH_PULL' && !B.PISTON.is(movingState) && !B.STICKY_PISTON.is(movingState))) {
            level.removeBlock(pos.relative(direction), false);
          } else {
            this.moveBlocks(level, pos, direction, false);
          }
        }
      } else {
        level.removeBlock(pos.relative(direction), false);
      }
    }
    return true;
  }

  moveBlocks(level, pistonPos, direction, extending) {
    const B = blocks(level);
    const AIR = level.AIR;
    const armPos = pistonPos.relative(direction);
    if (!extending && B.PISTON_HEAD.is(level.getBlockState(armPos))) level.setBlock(armPos, AIR, F_276);

    const resolver = new PistonStructureResolver(level, pistonPos, direction, extending);
    if (!resolver.resolve()) return false;

    // HashMap<BlockPos, BlockState>: iteration order is locational (see JavaHash).
    const deleteAfterMove = new JavaHashMap();
    const toPush = resolver.toPush;
    const toPushShapes = [];
    for (const pos of toPush) {
      const state = level.getBlockState(pos);
      toPushShapes.push(state);
      deleteAfterMove.set(pos, state);
    }
    const toDestroy = resolver.toDestroy;
    const toUpdate = new Array(toPush.length + toDestroy.length);
    const pushDirection = extending ? direction : direction.opposite;
    let updateIndex = 0;

    for (let i = toDestroy.length - 1; i >= 0; i--) {
      const pos = toDestroy[i];
      const state = level.getBlockState(pos);
      Block.dropResources(state, level, pos);
      level.setBlock(pos, AIR, F_18);
      toUpdate[updateIndex++] = state;
    }

    const moving = B.MOVING_PISTON.with(B.MOVING_PISTON.defaultBlockState(), 'facing', direction);
    for (let i = toPush.length - 1; i >= 0; i--) {
      let pos = toPush[i];
      const blockState = level.getBlockState(pos);
      pos = pos.relative(pushDirection);
      deleteAfterMove.delete(pos);
      level.setBlock(pos, moving, F_324);
      level.addAndRegisterBlockEntity(new PistonMovingBlockEntity(pos, moving, toPushShapes[i], direction, extending, false));
      toUpdate[updateIndex++] = blockState;
    }

    if (extending) {
      const type = this.isSticky ? 'sticky' : 'normal';
      const head = B.PISTON_HEAD.with(B.PISTON_HEAD.with(B.PISTON_HEAD.defaultBlockState(), 'facing', direction), 'type', type);
      const blockState = B.MOVING_PISTON.with(moving, 'type', type);
      deleteAfterMove.delete(armPos);
      level.setBlock(armPos, blockState, F_324);
      level.addAndRegisterBlockEntity(new PistonMovingBlockEntity(armPos, blockState, head, direction, true, true));
    }

    for (const pos of deleteAfterMove.keys()) level.setBlock(pos, AIR, F_82);
    for (const [pos, oldState] of deleteAfterMove.entries()) {
      level.blockOf(oldState).updateIndirectNeighbourShapes(oldState, level, pos, UPDATE_CLIENTS, 512);
      level.updateNeighbourShapes(AIR, pos, UPDATE_CLIENTS);
      level.blockOf(AIR).updateIndirectNeighbourShapes(AIR, level, pos, UPDATE_CLIENTS, 512);
    }

    updateIndex = 0;
    for (let i = toDestroy.length - 1; i >= 0; i--) {
      const state = toUpdate[updateIndex++];
      const pos = toDestroy[i];
      level.blockOf(state).affectNeighborsAfterRemoval(state, level, pos, false);
      level.blockOf(state).updateIndirectNeighbourShapes(state, level, pos, UPDATE_CLIENTS, 512);
      level.updateNeighborsAt(pos, level.blockOf(state));
    }
    for (let i = toPush.length - 1; i >= 0; i--) {
      level.updateNeighborsAt(toPush[i], level.blockOf(toUpdate[updateIndex++]));
    }
    if (extending) level.updateNeighborsAt(armPos, B.PISTON_HEAD);
    return true;
  }
}

export class PistonHeadBlock extends Block {
  isFittingBase(level, armState, potentialBase) {
    const B = blocks(level);
    const baseBlock = this.get(armState, 'type') === 'normal' ? B.PISTON : B.STICKY_PISTON;
    return baseBlock.is(potentialBase)
      && level.registry.getValue(potentialBase, 'extended')
      && level.registry.getValue(potentialBase, 'facing') === this.get(armState, 'facing');
  }

  affectNeighborsAfterRemoval(state, level, pos) {
    const basePos = pos.relative(this.get(state, 'facing').opposite);
    if (this.isFittingBase(level, state, level.getBlockState(basePos))) level.destroyBlock(basePos, true);
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.opposite === this.get(state, 'facing') && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  canSurvive(state, level, pos) {
    const base = level.getBlockState(pos.relative(this.get(state, 'facing').opposite));
    return this.isFittingBase(level, state, base)
      || (blocks(level).MOVING_PISTON.is(base) && level.registry.getValue(base, 'facing') === this.get(state, 'facing'));
  }

  neighborChanged(state, level, pos, block) {
    if (this.canSurvive(state, level, pos)) {
      level.neighborChanged(pos.relative(this.get(state, 'facing').opposite), block, null);
    }
  }
}

export class MovingPistonBlock extends Block {
  // newBlockEntity returns null: B36 block entities are only created by pistons.

  /** BaseEntityBlock.triggerEvent: forwards to the block entity (B36 has none). */
  triggerEvent() { return false; }

  /** Player breaking a B36 whose piston base is extended removes the base. */
  destroy(level, pos, state) {
    const relative = pos.relative(this.get(state, 'facing').opposite);
    const blockState = level.getBlockState(relative);
    if (level.blockOf(blockState) instanceof PistonBaseBlock && level.registry.getValue(blockState, 'extended')) {
      level.removeBlock(relative, false);
    }
  }
}

export { UPDATE_SUPPRESS_DROPS };
