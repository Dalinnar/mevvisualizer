// Port of ItemFrame / GlowItemFrame with the parts of HangingEntity and
// BlockAttachedEntity they use (26.3).
//
// A frame hangs in the block cell `pos`, on the face of the block behind it
// (pos - direction); it can face any of the 6 directions. Comparators read
// it through a conductor block: comparator -> solid block -> a frame on the
// far side of that block facing away from the comparator. The output is 0
// when empty, else rotation + 1 (1-8). Changing the item or rotating it
// notifies comparators (updateNeighbourForOutputSignal from the frame's cell);
// placing or breaking an empty frame does not.
//
// Every 100 ticks a frame checks it can still hang there (the block behind
// is solid, or a repeater/comparator for a wall frame, and nothing with a
// collision shape is in its own space); if not it pops off and drops. Any
// movement (a piston pushing it, an explosion's push) breaks it too, so pistons
// pop frames in their way at once.
//
// The player is in creative mode, like the rest of the simulator: hitting a frame
// takes the item out (it is not dropped), hitting an empty frame breaks it
// without drops. Explosions break it and drop the frame and its item.
// Maps (filled_map) are not simulated.

import { Entity } from './Entity.js';
import { ItemEntity } from './ItemEntity.js';
import { ItemStack } from '../item/ItemStack.js';
import { AABB } from '../phys/AABB.js';
import { BlockPos } from '../core/BlockPos.js';
import { blockCollisions } from '../phys/Collision.js';
import { DIRECTIONS, DOWN } from '../core/Direction.js';

const f = Math.fround;
const NUM_ROTATIONS = 8;
const CHECK_INTERVAL = 100;
/** Direction.get2DDataValue */
const DATA_2D = { south: 0, west: 1, north: 2, east: 3 };

/** DiodeBlock.isDiode: repeaters and comparators */
const isDiode = (level, state) => level.blockOf(state).isA('DiodeBlock');

export class ItemFrame extends Entity {
  static classes = ['ItemFrame', 'HangingEntity', 'BlockAttachedEntity', 'Entity'];

  /**
   * @param {any} level
   * @param {BlockPos} pos the cell the frame hangs in
   * @param {import('../core/Direction.js').Direction} direction the way it faces (the clicked face)
   */
  constructor(level, pos, direction, type = 'minecraft:item_frame') {
    super(level, type, 0.5, 0.5);
    this.pos = pos;
    this.item = ItemStack.EMPTY;
    this.rotation = 0;
    this.dropChance = 1;
    this.fixed = false;
    this.invisible = false;
    this.ticksSinceLastCheck = 0;
    this.direction = DOWN;
    this.setDirection(direction);
  }

  getDirection() { return this.direction; }
  getPos() { return this.pos; }

  /** ItemFrame.setDirection: horizontal frames turn around Y, floor/ceiling ones tilt. */
  setDirection(direction) {
    this.direction = direction;
    if (direction.isHorizontal()) {
      this.setXRot(0);
      this.setYRot(DATA_2D[direction.name] * 90);
    } else {
      this.setXRot(-90 * (direction.dy > 0 ? 1 : -1));
      this.setYRot(0);
    }
    this.yRotO = this.yRot;
    this.recalculateBoundingBox();
  }

  /** HangingEntity.recalculateBoundingBox: the entity sits at the centre of its box. */
  recalculateBoundingBox() {
    const box = this.createBoundingBox(this.pos, this.direction, this.hasFramedMap());
    this.setPosRaw((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, (box.minZ + box.maxZ) / 2);
    this.box = box;
  }

  /** 3/4 x 3/4 (a whole block face with a map), 1/16 thick, against the block behind. */
  createBoundingBox(pos, direction, hasFramedMap) {
    const shift = 0.46875;
    const cx = pos.x + 0.5 - direction.dx * shift, cy = pos.y + 0.5 - direction.dy * shift, cz = pos.z + 0.5 - direction.dz * shift;
    const width = hasFramedMap ? 1 : 0.75, height = hasFramedMap ? 1 : 0.75;
    const xs = direction.axis === 'x' ? 0.0625 : width;
    const ys = direction.axis === 'y' ? 0.0625 : height;
    const zs = direction.axis === 'z' ? 0.0625 : width;
    return new AABB(cx - xs / 2, cy - ys / 2, cz - zs / 2, cx + xs / 2, cy + ys / 2, cz + zs / 2);
  }

  getPopBox() { return this.createBoundingBox(this.pos, this.direction, false); }

  // ---- BlockAttachedEntity -------------------------------------------------------------

  tick() {
    this.checkBelowWorld();
    if (this.ticksSinceLastCheck++ >= CHECK_INTERVAL) {
      this.ticksSinceLastCheck = 0;
      if (!this.removed && !this.survives()) {
        this.discard();
        this.dropItem(null);
      }
    }
  }

  /** ItemFrame.survives */
  survives() {
    if (this.fixed) return true;
    if (this.hasLevelCollision(this.getPopBox())) return false;
    const state = this.level.getBlockState(this.pos.relative(this.direction.opposite));
    const R = this.level.registry;
    return R.isSolid(state) || (this.direction.isHorizontal() && isDiode(this.level, state)) ? this.canCoexist(true) : false;
  }

  /** HangingEntity.hasLevelCollision: a block with a collision shape in the frame's space (the world border is not modelled). */
  hasLevelCollision(popBox) {
    return blockCollisions(this.level, popBox, this).length > 0;
  }

  /** HangingEntity.canCoexist: no other hanging entity facing the same way overlaps it (or none of the same type at all). */
  canCoexist(allowIntersectingSameType) {
    return this.level.getEntities(null, this.getPopBox(), e => {
      if (!e.isA('HangingEntity') || e === this) return false;
      const intersectsSameType = !allowIntersectingSameType && e.type === this.type;
      return intersectsSameType || e.getDirection() === this.direction;
    }).length === 0;
  }

  /** BlockAttachedEntity.move / ItemFrame.move: any movement breaks it (pistons, explosions). */
  move(delta) {
    if (this.fixed) return;
    if (!this.removed && delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2] > 0) {
      this.kill();
      this.dropItem(null);
    }
  }

  push(x, y, z) {
    if (this.fixed) return;
    if (!this.removed && x * x + y * y + z * z > 0) {
      this.kill();
      this.dropItem(null);
    }
  }

  /** A frame does not take part in collisions or the piston's slime launch; its own move() breaks it. */
  setDeltaMovement() {}
  applyEffectsFromBlocks() {}

  kill() { this.discard(); }

  /** ItemFrame.hurtServer with explosion damage: no item-only drop, the frame breaks and drops everything. */
  hurtByExplosion() {
    if (this.fixed || this.removed) return;
    this.kill();
    this.dropItem(null);
  }

  /**
   * A creative player hits the frame (ItemFrame.hurtServer from a player attack):
   * the item comes out without dropping, or an empty frame breaks without drops.
   */
  attackByPlayer() {
    if (this.fixed || this.removed) return false;
    if (!this.item.isEmpty()) {
      this.dropItemWith(true, false);
      return true;
    }
    this.kill();
    this.dropItemWith(true, true);
    return true;
  }

  /** BlockAttachedEntity.dropItem(level, causedBy): the frame and its item. */
  dropItem(causedBy) { this.dropItemWith(!!causedBy?.creative, true); }

  /** ItemFrame.dropItem(level, causedBy, withFrame); `creative` = caused by a player with infinite materials. */
  dropItemWith(creative, withFrame) {
    if (this.fixed) return;
    const itemStack = this.item;
    this.setItem(ItemStack.EMPTY);
    if (creative) return;
    if (withFrame) this.spawnAtLocation(this.getFrameItemStack());
    if (!itemStack.isEmpty() && this.random.nextFloat() < this.dropChance) this.spawnAtLocation(itemStack.copy());
  }

  /** HangingEntity.spawnAtLocation: a little out from the wall. */
  spawnAtLocation(itemStack) {
    const step = f(0.15);
    const entity = new ItemEntity(this.level,
      this.position[0] + f(this.direction.dx * step), this.position[1], this.position[2] + f(this.direction.dz * step), itemStack);
    entity.setDefaultPickUpDelay();
    this.level.addFreshEntity(entity);
    return entity;
  }

  getFrameItemStack() {
    return new ItemStack(this.level.registry.items.get('minecraft:item_frame'), 1);
  }

  // ---- the framed item -------------------------------------------------------------------

  getItem() { return this.item; }

  hasFramedMap() { return this.item.components?.['minecraft:map_id'] != null; }

  setItem(itemStack, updateNeighbours = true) {
    if (!itemStack.isEmpty()) itemStack = itemStack.copyWithCount(1);
    this.item = itemStack;
    this.recalculateBoundingBox();
    if (updateNeighbours && this.pos) this.level.updateNeighbourForOutputSignal(this.pos, this.level.blockOf(this.level.AIR));
  }

  getRotation() { return this.rotation; }

  setRotation(rotation, updateNeighbours = true) {
    this.rotation = rotation % NUM_ROTATIONS;
    if (updateNeighbours && this.pos) this.level.updateNeighbourForOutputSignal(this.pos, this.level.blockOf(this.level.AIR));
  }

  /**
   * ItemFrame.interact (player right-click): an empty frame takes the held item
   * (a creative player keeps it), a full one turns its item by 45 degrees.
   * @returns {boolean} whether it reacted
   */
  interact(heldStack) {
    if (this.fixed) return false;
    if (this.item.isEmpty()) {
      if (heldStack && !heldStack.isEmpty() && !this.removed) {
        this.setItem(heldStack);
        return true;
      }
      return false;
    }
    this.setRotation(this.rotation + 1);
    return true;
  }

  getAnalogOutput() { return this.item.isEmpty() ? 0 : (this.rotation % NUM_ROTATIONS) + 1; }

  /** Middle click: the framed item, or the frame itself. */
  getPickResult() { return this.item.isEmpty() ? this.getFrameItemStack() : this.item.copy(); }

  /** ItemFrame.readAdditionalSaveData (Facing is a 3D data value; the cell comes from the position). */
  load(nbt) {
    const R = this.level.registry;
    if (nbt.Facing != null) {
      const facing = DIRECTIONS[Number(nbt.Facing)] ?? DOWN;
      // HangingEntity: the cell is where the box centre sits, pushed back out from the wall
      const p = this.position;
      const shift = 0.46875;
      this.pos = new BlockPos(Math.floor(p[0] + facing.dx * shift), Math.floor(p[1] + facing.dy * shift), Math.floor(p[2] + facing.dz * shift));
      this.setDirection(facing);
    }
    this.setItem(nbt.Item ? ItemStack.fromNbt(R, nbt.Item) : ItemStack.EMPTY, false);
    this.setRotation(Number(nbt.ItemRotation ?? 0), false);
    this.dropChance = Number(nbt.ItemDropChance ?? 1);
    this.invisible = !!Number(nbt.Invisible ?? 0);
    this.fixed = !!Number(nbt.Fixed ?? 0);
  }
}

export class GlowItemFrame extends ItemFrame {
  static classes = ['GlowItemFrame', ...ItemFrame.classes];

  constructor(level, pos, direction) { super(level, pos, direction, 'minecraft:glow_item_frame'); }

  getFrameItemStack() {
    return new ItemStack(this.level.registry.items.get('minecraft:glow_item_frame'), 1);
  }
}

export const ITEM_FRAME_TYPES = { 'minecraft:item_frame': ItemFrame, 'minecraft:glow_item_frame': GlowItemFrame };

/**
 * HangingEntityItem.useOn for item frames: a frame in the cell in front of
 * the clicked face, facing out of it, if it can hang there.
 * @returns {ItemFrame|null}
 */
export function placeItemFrame(level, itemName, clickedPos, clickedFace) {
  const Type = ITEM_FRAME_TYPES[itemName];
  if (!Type) return null;
  const pos = clickedPos.relative(clickedFace);
  if (!level.isInValidBounds(pos)) return null;
  const frame = new Type(level, pos, clickedFace);
  if (!frame.survives()) return null;
  level.addFreshEntity(frame);
  return frame;
}
