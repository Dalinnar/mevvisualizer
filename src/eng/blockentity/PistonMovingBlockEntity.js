// Port of PistonMovingBlockEntity (block 36 / moving piston), 26.3: the
// moving block, its collision shape while it moves, and pushing entities
// (moveCollidedEntities: push, slime launches; moveStuckEntities: honey drags).

import { BlockEntity } from './BlockEntity.js';
import { Block, UPDATE_ALL } from '../blocks/Block.js';
import { DIRECTIONS } from '../core/Direction.js';
import { AABB } from '../phys/AABB.js';
import { GridShape } from '../phys/Shapes.js';

const f = Math.fround;

/** AABB.minmax: the box around both. */
function minmax(a, b) {
  return new AABB(Math.min(a.minX, b.minX), Math.min(a.minY, b.minY), Math.min(a.minZ, b.minZ), Math.max(a.maxX, b.maxX), Math.max(a.maxY, b.maxY), Math.max(a.maxZ, b.maxZ));
}

/** PistonMath.getMovementArea */
function getMovementArea(aabb, direction, amount) {
  const delta = amount * (direction.dx + direction.dy + direction.dz);
  const min = Math.min(delta, 0), max = Math.max(delta, 0);
  switch (direction.name) {
    case 'west': return new AABB(aabb.minX + min, aabb.minY, aabb.minZ, aabb.minX + max, aabb.maxY, aabb.maxZ);
    case 'east': return new AABB(aabb.maxX + min, aabb.minY, aabb.minZ, aabb.maxX + max, aabb.maxY, aabb.maxZ);
    case 'down': return new AABB(aabb.minX, aabb.minY + min, aabb.minZ, aabb.maxX, aabb.minY + max, aabb.maxZ);
    case 'north': return new AABB(aabb.minX, aabb.minY, aabb.minZ + min, aabb.maxX, aabb.maxY, aabb.minZ + max);
    case 'south': return new AABB(aabb.minX, aabb.minY, aabb.maxZ + min, aabb.maxX, aabb.maxY, aabb.maxZ + max);
    default: return new AABB(aabb.minX, aabb.maxY + min, aabb.minZ, aabb.maxX, aabb.maxY + max, aabb.maxZ); // up
  }
}

/** PistonMovingBlockEntity.getMovement: how far `aabb` must move to leave `outside` along the movement. */
function getMovement(outside, movement, aabb) {
  switch (movement.name) {
    case 'east': return outside.maxX - aabb.minX;
    case 'west': return aabb.maxX - outside.minX;
    case 'down': return aabb.maxY - outside.minY;
    case 'south': return outside.maxZ - aabb.minZ;
    case 'north': return aabb.maxZ - outside.minZ;
    default: return outside.maxY - aabb.minY; // up
  }
}

/** moveEntityByPiston: Entity.move(MoverType.PISTON) with blocks moving that way ignored (NOCLIP). */
function moveEntityByPiston(level, pistonDirection, entity, delta, movement) {
  level.pistonNoClip = pistonDirection;
  try {
    entity.move([delta * movement.dx, delta * movement.dy, delta * movement.dz], 'piston');
    entity.applyEffectsFromBlocks();
  } finally {
    level.pistonNoClip = null;
  }
}

/** fixEntityWithinPistonBase: push an entity caught in a retracting piston's base back out. */
function fixEntityWithinPistonBase(level, pos, entity, direction, deltaProgress) {
  const entityAabb = entity.getBoundingBox();
  const box = new AABB(pos.x, pos.y, pos.z, pos.x + 1, pos.y + 1, pos.z + 1);
  if (entityAabb.intersects(box)) {
    const opposite = direction.opposite;
    let delta = getMovement(box, opposite, entityAabb) + 0.01;
    const inter = new AABB(Math.max(entityAabb.minX, box.minX), Math.max(entityAabb.minY, box.minY), Math.max(entityAabb.minZ, box.minZ),
      Math.min(entityAabb.maxX, box.maxX), Math.min(entityAabb.maxY, box.maxY), Math.min(entityAabb.maxZ, box.maxZ));
    const deltaIntersected = getMovement(box, opposite, inter) + 0.01;
    if (Math.abs(delta - deltaIntersected) < 0.01) {
      delta = Math.min(delta, deltaProgress) + 0.01;
      moveEntityByPiston(level, direction, entity, delta, opposite);
    }
  }
}


const F_340 = 256 | 64 | 16 | 4; // skip BE side effects | moved by piston | known shape | invisible
const F_67 = 64 | 2 | 1;

export class PistonMovingBlockEntity extends BlockEntity {
  constructor(pos, blockState, movedState, direction, extending, isSourcePiston) {
    super(pos, blockState, 'MovingPistonBlock');
    this.movedState = movedState;
    this.direction = direction;
    this.extending = extending;
    this.isSourcePiston = isSourcePiston;
    this.progress = 0;
    this.progressO = 0;
    this.lastTicked = 0;
  }

  isExtending() { return this.extending; }
  getDirection() { return this.direction; }
  getMovedState() { return this.movedState; }
  getLastTicked() { return this.lastTicked; }

  getProgress(a) {
    if (a > 1) a = 1;
    return this.progressO + a * (this.progress - this.progressO);
  }

  /** Offset of the moved block from this position, in blocks (for rendering). */
  getOffset(a) {
    const p = this.getProgress(a);
    const e = this.extending ? p - 1 : 1 - p;
    return [this.direction.dx * e, this.direction.dy * e, this.direction.dz * e];
  }

  getMovementDirection() { return this.extending ? this.direction : this.direction.opposite; }
  getPushDirection() { return this.extending ? this.direction : this.direction.opposite; }

  finalTick() {
    const level = this.level;
    if (level && this.progressO < 1) {
      this.progress = 1;
      this.progressO = this.progress;
      level.removeBlockEntity(this.pos);
      this.setRemoved();
      if (level.MOVING_PISTON.is(level.getBlockState(this.pos))) {
        const newState = this.isSourcePiston ? level.AIR : Block.updateFromNeighbourShapes(this.movedState, level, this.pos);
        level.setBlock(this.pos, newState, UPDATE_ALL);
        level.neighborChanged(this.pos, level.blockOf(newState), null);
      }
    }
  }

  preRemoveSideEffects() {
    this.finalTick();
  }

  tick(level) {
    const pos = this.pos;
    this.lastTicked = level.gameTime;
    this.progressO = this.progress;
    if (this.progressO >= 1) {
      level.removeBlockEntity(pos);
      this.setRemoved();
      if (level.MOVING_PISTON.is(level.getBlockState(pos))) {
        let newState = Block.updateFromNeighbourShapes(this.movedState, level, pos);
        if (level.registry.isAir(newState)) {
          level.setBlock(pos, this.movedState, F_340);
          Block.updateOrDestroy(this.movedState, newState, level, pos, UPDATE_ALL);
        } else {
          if (level.registry.hasProperty(newState, 'waterlogged') && level.registry.getValue(newState, 'waterlogged')) {
            newState = level.registry.setValue(newState, 'waterlogged', false);
          }
          level.setBlock(pos, newState, F_67);
          level.neighborChanged(pos, level.blockOf(newState), null);
        }
      }
    } else {
      const newProgress = f(this.progress + 0.5);
      if (level.entities?.size) {
        this.moveCollidedEntities(level, newProgress);
        this.moveStuckEntities(level, newProgress);
      }
      this.progress = newProgress;
      if (this.progress >= 1) this.progress = 1;
    }
  }

  // ---- collision and entity pushing (26.3) ----------------------------------------------

  getExtendedProgress(progress) { return this.extending ? f(progress - 1) : f(1 - progress); }

  /** getCollisionRelatedBlockState: a retracting piston's head, otherwise the moved block. */
  getCollisionRelatedBlockState() {
    const level = this.level, R = level.registry;
    const movedBlock = level.blockOf(this.movedState);
    if (!this.extending && this.isSourcePiston && movedBlock.isA('PistonBaseBlock')) {
      const head = R.block('piston_head');
      let s = head.with(head.defaultBlockState(), 'short', this.progress > 0.25);
      s = head.with(s, 'type', movedBlock.name === 'minecraft:sticky_piston' ? 'sticky' : 'normal');
      return head.with(s, 'facing', movedBlock.get(this.movedState, 'facing'));
    }
    return this.movedState;
  }

  /**
   * PistonMovingBlockEntity.getCollisionShape: the moved block (or head) at its
   * current offset, plus an extended piston base while it retracts. Blocks moving
   * in the direction an entity is being pushed (NOCLIP) are ignored while moving.
   */
  getCollisionShape(level) {
    return new GridShape(this.getCollisionBoxes(level));
  }

  /** The boxes of getCollisionShape (block-local, 6 numbers per box). */
  getCollisionBoxes(level) {
    const R = level.registry;
    const boxes = [];
    const movedBlock = level.blockOf(this.movedState);
    if (!this.extending && this.isSourcePiston && movedBlock.isA('PistonBaseBlock')) {
      boxes.push(...R.getCollisionBoxes(movedBlock.with(this.movedState, 'extended', true)));
    }
    if (!(this.progress < 1 && level.pistonNoClip === this.getMovementDirection())) {
      let state;
      if (this.isSourcePiston) {
        const head = R.block('piston_head');
        state = head.with(head.with(head.defaultBlockState(), 'facing', this.direction), 'short', this.extending !== (f(1 - this.progress) < 0.25));
      } else {
        state = this.movedState;
      }
      const e = this.getExtendedProgress(this.progress);
      const dx = this.direction.dx * e, dy = this.direction.dy * e, dz = this.direction.dz * e;
      const b = R.getCollisionBoxes(state);
      for (let i = 0; i < b.length; i += 6) boxes.push(b[i] + dx, b[i + 1] + dy, b[i + 2] + dz, b[i + 3] + dx, b[i + 4] + dy, b[i + 5] + dz);
    }
    return Float64Array.from(boxes);
  }

  /** moveByPositionAndProgress */
  moveByPositionAndProgress(box) {
    const p = this.getExtendedProgress(this.progress);
    return box.move(this.pos.x + p * this.direction.dx, this.pos.y + p * this.direction.dy, this.pos.z + p * this.direction.dz);
  }

  moveCollidedEntities(level, newProgress) {
    const movement = this.getMovementDirection();
    const deltaProgress = newProgress - this.progress;
    const boxes = level.registry.getCollisionBoxes(this.getCollisionRelatedBlockState());
    if (!boxes.length) return;
    const shapeAabbs = [];
    let bounds = null;
    for (let i = 0; i < boxes.length; i += 6) {
      const b = new AABB(boxes[i], boxes[i + 1], boxes[i + 2], boxes[i + 3], boxes[i + 4], boxes[i + 5]);
      shapeAabbs.push(b);
      bounds = bounds ? minmax(bounds, b) : b;
    }
    const aabb = this.moveByPositionAndProgress(bounds);
    const entities = level.getEntities(null, minmax(getMovementArea(aabb, movement, deltaProgress), aabb));
    if (!entities.length) return;
    const causeBounce = level.blockOf(this.movedState).name === 'minecraft:slime_block';
    for (const entity of entities) {
      if (entity.getPistonPushReaction() === 'IGNORE') continue;
      if (causeBounce) {
        const d = entity.deltaMovement.slice();
        if (movement.axis === 'x') d[0] = movement.dx;
        else if (movement.axis === 'y') d[1] = movement.dy;
        else d[2] = movement.dz;
        entity.setDeltaMovement(d[0], d[1], d[2]);
      }
      let delta = 0;
      for (const shapeAabb of shapeAabbs) {
        const movingAABB = getMovementArea(this.moveByPositionAndProgress(shapeAabb), movement, deltaProgress);
        const entityAabb = entity.getBoundingBox();
        if (movingAABB.intersects(entityAabb)) {
          delta = Math.max(delta, getMovement(movingAABB, movement, entityAabb));
          if (delta >= deltaProgress) break;
        }
      }
      if (!(delta <= 0)) {
        delta = Math.min(delta, deltaProgress) + 0.01;
        moveEntityByPiston(level, movement, entity, delta, movement);
        if (!this.extending && this.isSourcePiston) fixEntityWithinPistonBase(level, this.pos, entity, movement, deltaProgress);
      }
    }
  }

  /** Honey blocks carry the entities standing on them sideways. */
  moveStuckEntities(level, newProgress) {
    if (level.blockOf(this.movedState).name !== 'minecraft:honey_block') return;
    const movement = this.getMovementDirection();
    if (!movement.isHorizontal()) return;
    const b = level.registry.getCollisionBoxes(this.movedState);
    let stickyTop = 0;
    for (let i = 4; i < b.length; i += 6) stickyTop = Math.max(stickyTop, b[i]);
    const aabb = this.moveByPositionAndProgress(new AABB(0, stickyTop, 0, 1, 1.5000010000000001, 1));
    const deltaProgress = newProgress - this.progress;
    const pos = this.pos;
    const stuck = level.getEntities(null, aabb, e => e.getPistonPushReaction() === 'PUSH_PULL' && e.onGround
      && (e.isSupportedBy(pos) || (e.x >= aabb.minX && e.x <= aabb.maxX && e.z >= aabb.minZ && e.z <= aabb.maxZ)));
    for (const entity of stuck) moveEntityByPiston(level, movement, entity, deltaProgress, movement);
  }

  /** Litematic / NBT: { blockState: {Name, Properties}, facing, progress, extending, source } */
  load(nbt) {
    const R = this.level.registry;
    const bs = nbt.blockState;
    this.movedState = bs ? (R.stateFromNbt(bs.Name, bs.Properties) ?? R.AIR) : R.AIR;
    this.direction = DIRECTIONS[Number(nbt.facing ?? 0)] ?? DIRECTIONS[0];
    this.progress = Number(nbt.progress ?? 0);
    this.progressO = this.progress;
    this.extending = !!Number(nbt.extending ?? 0);
    this.isSourcePiston = !!Number(nbt.source ?? 0);
  }

  save() {
    return {
      blockState: this.level.registry.stateToNbt(this.movedState),
      facing: this.direction.ordinal,
      progress: this.progressO,
      extending: this.extending,
      source: this.isSourcePiston,
    };
  }
}
