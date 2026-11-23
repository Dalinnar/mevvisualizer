// Port of HopperBlockEntity (26.3): cooldowns, push before pull, one item per
// transfer, slot order, the "skip a tick" rule between hoppers, and the static
// helpers droppers use (addItem / getContainerAt).
//
// With no container above, hoppers (and hopper minecarts) pick up item
// entities in the area above them, unless a full block covers the hopper.

import { ContainerBlockEntity } from './Containers.js';
import { ItemStack } from '../item/ItemStack.js';
import { DOWN } from '../core/Direction.js';
import { getBlockContainer } from './containerAccess.js';
import { AABB } from '../phys/AABB.js';
import { BlockPos } from '../core/BlockPos.js';

export const MOVE_ITEM_SPEED = 8;

export class HopperBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'HopperBlock', 5, 'Hopper');
    this.cooldownTime = -1;
    this.tickedGameTime = 0;
  }

  get facing() { return this.level.registry.getValue(this.blockState, 'facing'); }

  load(nbt) {
    super.load(nbt);
    this.cooldownTime = Number(nbt.TransferCooldown ?? -1);
  }

  save() { return { ...super.save(), TransferCooldown: this.cooldownTime }; }

  /** HopperBlockEntity.removeItem: ContainerHelper.removeItem, no setChanged (unlike other containers). */
  removeItem(slot, count) { return this.removeItemNoSideEffects(slot, count); }

  /** HopperBlockEntity.setItem: unlike other containers, no setChanged here. */
  setItem(slot, stack) {
    this.items[slot] = stack;
    stack.limitSize(this.getMaxStackSize(stack));
  }

  setCooldown(t) { this.cooldownTime = t; }
  isOnCooldown() { return this.cooldownTime > 0; }
  isOnCustomCooldown() { return this.cooldownTime > MOVE_ITEM_SPEED; }

  /** HopperBlockEntity.pushItemsTick */
  tick(level) {
    this.cooldownTime--;
    this.tickedGameTime = level.gameTime;
    if (!this.isOnCooldown()) {
      this.setCooldown(0);
      tryMoveItems(level, this.pos, this.blockState, this, () => suckInItems(level, this));
    }
  }

  inventoryFull() {
    for (const s of this.items) if (s.isEmpty() || s.getCount() !== s.getMaxStackSize()) return false;
    return true;
  }
}

function tryMoveItems(level, pos, state, entity, action) {
  if (!entity.isOnCooldown() && level.registry.getValue(state, 'enabled')) {
    let changed = false;
    if (!entity.isEmpty()) changed = ejectItems(level, pos, entity);
    if (!entity.inventoryFull()) changed = action() || changed;
    if (changed) {
      entity.setCooldown(MOVE_ITEM_SPEED);
      entity.setChanged(); // BlockEntity.setChanged(level, pos, state)
      return true;
    }
  }
  return false;
}

function ejectItems(level, pos, self) {
  const container = getContainerAt(level, pos.relative(self.facing));
  if (!container) return false;
  const direction = self.facing.opposite;
  if (isFullContainer(container, direction)) return false;
  for (let slot = 0; slot < self.getContainerSize(); slot++) {
    const itemStack = self.getItem(slot);
    if (!itemStack.isEmpty()) {
      const originalCount = itemStack.getCount();
      const result = addItem(self, container, self.removeItem(slot, 1), direction);
      if (result.isEmpty()) {
        container.setChanged();
        return true;
      }
      itemStack.setCount(originalCount);
      if (originalCount === 1) self.setItem(slot, itemStack);
    }
  }
  return false;
}

const flatSlots = new Map();
function getSlots(container, direction) {
  if (container.isWorldly?.()) return container.getSlotsForFace(direction);
  const size = container.getContainerSize();
  let s = flatSlots.get(size);
  if (!s) { s = Array.from({ length: size }, (_, i) => i); flatSlots.set(size, s); }
  return s;
}

function isFullContainer(container, direction) {
  for (const slot of getSlots(container, direction)) {
    const s = container.getItem(slot);
    if (s.getCount() < s.getMaxStackSize()) return false;
  }
  return true;
}

/** HopperBlockEntity.suckInItems (block containers only; item entities need M5). */
export function suckInItems(level, hopper) {
  const x = hopper.getLevelX ? hopper.getLevelX() : hopper.pos.x + 0.5;
  const y = hopper.getLevelY ? hopper.getLevelY() : hopper.pos.y + 0.5;
  const z = hopper.getLevelZ ? hopper.getLevelZ() : hopper.pos.z + 0.5;
  const pos = new BlockPos(Math.floor(x), Math.floor(y + 1), Math.floor(z));
  // getSourceContainer: the block above, or a container entity around (x, y + 1, z)
  const container = getContainerAtPoint(level, pos, level.getBlockState(pos), x, y + 1, z);
  if (container) {
    for (const slot of getSlots(container, DOWN)) {
      if (tryTakeInItemFromSlot(hopper, container, slot, DOWN)) return true;
    }
    return false;
  }
  // No container above: pick up item entities, unless a full block covers a grid-aligned hopper
  const isBlocked = (hopper.isGridAligned?.() ?? true)
    && level.registry.isCollisionShapeFullBlock(level.getBlockState(pos))
    && !level.isInTag(level.getBlockState(pos), 'does_not_block_hoppers');
  if (!isBlocked) {
    for (const entity of getItemsAtAndAbove(level, hopper)) {
      if (addItemEntity(hopper, entity)) return true;
    }
  }
  return false;
}

/** Hopper.SUCK_AABB: Block.column(16, 11, 32), from 11/16 up to the top of the block above. */
export const SUCK_AABB = new AABB(0, 11 / 16, 0, 1, 2, 1);

/** HopperBlockEntity.getItemsAtAndAbove */
export function getItemsAtAndAbove(level, hopper) {
  const x = hopper.getLevelX ? hopper.getLevelX() : hopper.pos.x + 0.5;
  const y = hopper.getLevelY ? hopper.getLevelY() : hopper.pos.y + 0.5;
  const z = hopper.getLevelZ ? hopper.getLevelZ() : hopper.pos.z + 0.5;
  return level.getEntitiesOfClass('ItemEntity', SUCK_AABB.move(x - 0.5, y - 0.5, z - 0.5), e => !e.removed);
}

/** HopperBlockEntity.addItem(container, itemEntity): takes as much of the item entity as fits. */
export function addItemEntity(container, entity) {
  let changed = false;
  const result = addItem(null, container, entity.getItem().copy(), null);
  if (result.isEmpty()) {
    changed = true;
    entity.setItem(ItemStack.EMPTY);
    entity.discard();
  } else {
    entity.setItem(result);
  }
  return changed;
}

/** HopperBlockEntity.entityInside: an item entity touching the suck area goes in right away. */
export function hopperEntityInside(level, pos, state, entity, hopper) {
  if (entity.isA('ItemEntity') && !entity.getItem().isEmpty()
    && entity.box.move(-pos.x, -pos.y, -pos.z).intersects(SUCK_AABB)) {
    tryMoveItems(level, pos, state, hopper, () => addItemEntity(hopper, entity));
  }
}

function tryTakeInItemFromSlot(hopper, container, slot, direction) {
  const itemStack = container.getItem(slot);
  if (!itemStack.isEmpty() && canTakeItemFromContainer(hopper, container, itemStack, slot, direction)) {
    const originalCount = itemStack.getCount();
    const result = addItem(container, hopper, container.removeItem(slot, 1), null);
    if (result.isEmpty()) {
      container.setChanged();
      return true;
    }
    itemStack.setCount(originalCount);
    if (originalCount === 1) container.setItem(slot, itemStack);
  }
  return false;
}

/** HopperBlockEntity.addItem(from, container, stack, direction): returns what is left. */
export function addItem(from, container, itemStack, direction) {
  if (container.isWorldly?.() && direction != null) {
    const slots = container.getSlotsForFace(direction);
    for (let i = 0; i < slots.length && !itemStack.isEmpty(); i++) itemStack = tryMoveInItem(from, container, itemStack, slots[i], direction);
  } else {
    const size = container.getContainerSize();
    for (let i = 0; i < size && !itemStack.isEmpty(); i++) itemStack = tryMoveInItem(from, container, itemStack, i, direction);
  }
  return itemStack;
}

function canPlaceItemInContainer(container, itemStack, slot, direction) {
  if (!container.canPlaceItem(slot, itemStack)) return false;
  return !(container.isWorldly?.() && !container.canPlaceItemThroughFace(slot, itemStack, direction));
}

function canTakeItemFromContainer(into, from, itemStack, slot, direction) {
  if (!from.canTakeItem(into, slot, itemStack)) return false;
  return !(from.isWorldly?.() && !from.canTakeItemThroughFace(slot, itemStack, direction));
}

function tryMoveInItem(from, container, itemStack, slot, direction) {
  const current = container.getItem(slot);
  if (canPlaceItemInContainer(container, itemStack, slot, direction)) {
    let success = false;
    const wasEmpty = container.isEmpty();
    if (current.isEmpty()) {
      container.setItem(slot, itemStack);
      itemStack = ItemStack.EMPTY;
      success = true;
    } else if (canMergeItems(current, itemStack)) {
      const space = itemStack.getMaxStackSize() - current.getCount();
      const count = Math.min(itemStack.getCount(), space);
      itemStack.shrink(count);
      current.grow(count);
      success = count > 0;
    }
    if (success) {
      if (wasEmpty && container instanceof HopperBlockEntity && !container.isOnCustomCooldown()) {
        let skipTickCount = 0;
        if (from instanceof HopperBlockEntity && container.tickedGameTime >= from.tickedGameTime) skipTickCount = 1;
        container.setCooldown(MOVE_ITEM_SPEED - skipTickCount);
      }
      container.setChanged();
    }
  }
  return itemStack;
}

function canMergeItems(a, b) {
  return a.getCount() <= a.getMaxStackSize() && ItemStack.isSameItemSameComponents(a, b);
}

/** HopperBlockEntity.getContainerAt: the block's container, else a container entity (minecart) in the block. */
export function getContainerAt(level, pos) {
  return getContainerAtPoint(level, pos, level.getBlockState(pos), pos.x + 0.5, pos.y + 0.5, pos.z + 0.5);
}

function getContainerAtPoint(level, pos, state, x, y, z) {
  return getBlockContainer(level, pos, state) ?? getEntityContainer(level, x, y, z);
}

/** HopperBlockEntity.getEntityContainer: a random container entity in the 1x1x1 box around the point. */
function getEntityContainer(level, x, y, z) {
  if (!level.entities?.size) return null;
  const entities = level.getEntities(null, new AABB(x - 0.5, y - 0.5, z - 0.5, x + 0.5, y + 0.5, z + 0.5), e => !!e.isContainer?.() && !e.removed);
  return entities.length ? entities[level.random.nextInt(entities.length)] : null;
}
