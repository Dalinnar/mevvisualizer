// Container block entities (26.3): BaseContainerBlockEntity and the simple
// containers (chest, barrel, shulker box, dispenser/dropper), plus
// CompoundContainer for double chests.

import { BlockEntity } from './BlockEntity.js';
import { ItemStack } from '../item/ItemStack.js';
import { dropContents } from '../entity/ItemEntity.js';

/** Container.getMaxStackSize() */
export const DEFAULT_MAX_STACK = 99;

export class ContainerBlockEntity extends BlockEntity {
  /** @param {string} typeBlockClass @param {number} size @param {string} title */
  constructor(pos, blockState, typeBlockClass, size, title) {
    super(pos, blockState, typeBlockClass);
    this.items = Array.from({ length: size }, () => ItemStack.EMPTY);
    this.title = title;
  }

  isContainer() { return true; }
  getContainerSize() { return this.items.length; }
  getItem(slot) { return this.items[slot] ?? ItemStack.EMPTY; }
  isEmpty() { return this.items.every(s => s.isEmpty()); }
  getMaxStackSize(stack) { return stack ? Math.min(DEFAULT_MAX_STACK, stack.getMaxStackSize()) : DEFAULT_MAX_STACK; }

  /** BlockEntity.preRemoveSideEffects: a container spills its items when the block is removed. */
  preRemoveSideEffects(pos) {
    if (this.level) dropContents(this.level, pos.x, pos.y, pos.z, this);
  }

  /** BaseContainerBlockEntity.setItem (notifies comparators via setChanged) */
  setItem(slot, stack) {
    this.items[slot] = stack;
    stack.limitSize(this.getMaxStackSize(stack));
    this.setChanged();
  }

  /**
   * BaseContainerBlockEntity.removeItem: ContainerHelper.removeItem, then
   * setChanged when something was taken. A hopper that fails to pull an item
   * still takes it out and puts it back, so each attempt makes comparators
   * next to the container re-check (and compare-mode comparators update the
   * block in front of them): a known BUD source.
   */
  removeItem(slot, count) {
    const result = this.removeItemNoSideEffects(slot, count);
    if (!result.isEmpty()) this.setChanged();
    return result;
  }

  /** ContainerHelper.removeItem */
  removeItemNoSideEffects(slot, count) {
    const s = this.items[slot];
    return slot >= 0 && slot < this.items.length && s && !s.isEmpty() && count > 0 ? s.split(count) : ItemStack.EMPTY;
  }

  canPlaceItem(slot, stack) { return true; }
  canTakeItem(into, slot, stack) { return true; }

  /** BlockEntity.setChanged: comparators next to it re-read the container. */
  setChanged() {
    const level = this.level;
    if (level && !level.registry.isAir(this.blockState)) {
      level.updateNeighbourForOutputSignal(this.pos, level.blockOf(this.blockState));
    }
  }

  /** Litematic / NBT: { Items: [{ Slot, id, count }] } */
  load(nbt) {
    this.items = this.items.map(() => ItemStack.EMPTY);
    for (const it of nbt.Items || []) {
      const slot = Number(it.Slot ?? 0) & 255;
      if (slot < this.items.length) this.items[slot] = ItemStack.fromNbt(this.level.registry, it);
    }
  }

  /**
   * BlockEntity.applyComponentsFromItemStack: a placed container item (e.g. a
   * shulker box) brings its minecraft:container contents [{ slot, item }].
   */
  applyComponentsFromItemStack(stack) {
    const contents = stack.components?.['minecraft:container'];
    if (!Array.isArray(contents)) return;
    for (const { slot, item } of contents) {
      const s = Number(slot ?? 0);
      if (s >= 0 && s < this.items.length) this.items[s] = ItemStack.fromNbt(this.level.registry, item);
    }
    this.setChanged(); // BlockItem.updateBlockEntityComponents
  }

  save() {
    const Items = [];
    this.items.forEach((s, i) => { if (!s.isEmpty()) Items.push({ Slot: i, ...s.toNbt() }); });
    return { Items };
  }
}

export class ChestBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState, typeBlockClass = 'ChestBlock') { super(pos, blockState, typeBlockClass, 27, 'Chest'); }
  // A trapped-chest block entity is not valid on a normal chest and vice versa.
  isValidBlockState(state) {
    const block = this.level.blockOf(state);
    const trapped = block.isA('TrappedChestBlock');
    return block.isA('ChestBlock') && trapped === (this.typeBlockClass === 'TrappedChestBlock');
  }
}

export class BarrelBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) { super(pos, blockState, 'BarrelBlock', 27, 'Barrel'); }
}

export class ShulkerBoxBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) { super(pos, blockState, 'ShulkerBoxBlock', 27, 'Shulker Box'); }
  /** The items stay in the shulker box (they go with its drop). */
  preRemoveSideEffects() {}
  // WorldlyContainer
  isWorldly() { return true; }
  getSlotsForFace() { return SHULKER_SLOTS; }
  canPlaceItemThroughFace(slot, stack) {
    return !(stack.item?.block && stack.item.block.isA('ShulkerBoxBlock'));
  }
  canTakeItemThroughFace() { return true; }
}
const SHULKER_SLOTS = Array.from({ length: 27 }, (_, i) => i);

export class DispenserBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState, typeBlockClass = 'DispenserBlock') {
    super(pos, blockState, typeBlockClass, 9, typeBlockClass === 'DropperBlock' ? 'Dropper' : 'Dispenser');
  }
  isValidBlockState(state) {
    const block = this.level.blockOf(state);
    return this.typeBlockClass === 'DropperBlock' ? block.isA('DropperBlock') : block.isA('DispenserBlock') && !block.isA('DropperBlock');
  }

  /** DispenserBlockEntity.insertItem: merges into matching stacks or empty slots, returns what did not fit. */
  insertItem(itemStack) {
    const maxStackSize = this.getMaxStackSize(itemStack);
    for (let i = 0; i < this.items.length; i++) {
      const target = this.items[i];
      if (target.isEmpty() || ItemStack.isSameItemSameComponents(itemStack, target)) {
        const transferCount = Math.min(itemStack.getCount(), maxStackSize - target.getCount());
        if (transferCount > 0) {
          if (target.isEmpty()) this.setItem(i, itemStack.split(transferCount));
          else { itemStack.shrink(transferCount); target.grow(transferCount); }
        }
        if (itemStack.isEmpty()) break;
      }
    }
    return itemStack;
  }

  /** Reservoir sampling over non-empty slots with the level random. */
  getRandomSlot(random) {
    let replaceSlot = -1;
    let replaceOdds = 1;
    for (let i = 0; i < this.items.length; i++) {
      if (!this.items[i].isEmpty() && random.nextInt(replaceOdds++) === 0) replaceSlot = i;
    }
    return replaceSlot;
  }
}

/** CompoundContainer: a double chest seen as 54 slots (first half, then second). */
export class CompoundContainer {
  constructor(container1, container2) {
    this.container1 = container1;
    this.container2 = container2;
  }
  isContainer() { return true; }
  /** Both chests' slots, first half then second (a read-only view: write with setItem). */
  get items() { return [...this.container1.items, ...this.container2.items]; }
  get title() { return 'Large Chest'; }
  getContainerSize() { return this.container1.getContainerSize() + this.container2.getContainerSize(); }
  isEmpty() { return this.container1.isEmpty() && this.container2.isEmpty(); }
  contains(c) { return this.container1 === c || this.container2 === c; }
  _split(slot) {
    const n = this.container1.getContainerSize();
    return slot >= n ? [this.container2, slot - n] : [this.container1, slot];
  }
  getItem(slot) { const [c, s] = this._split(slot); return c.getItem(s); }
  setItem(slot, stack) { const [c, s] = this._split(slot); c.setItem(s, stack); }
  removeItem(slot, count) { const [c, s] = this._split(slot); return c.removeItem(s, count); }
  getMaxStackSize(stack) { return this.container1.getMaxStackSize(stack); }
  canPlaceItem(slot, stack) { const [c, s] = this._split(slot); return c.canPlaceItem(s, stack); }
  canTakeItem(into, slot, stack) { const [c, s] = this._split(slot); return c.canTakeItem(into, s, stack); }
  setChanged() { this.container1.setChanged(); this.container2.setChanged(); }
}

/** AbstractContainerMenu.getRedstoneSignalFromContainer */
export function getRedstoneSignalFromContainer(container) {
  if (!container) return 0;
  let totalPercent = 0;
  const size = container.getContainerSize();
  for (let i = 0; i < size; i++) {
    const stack = container.getItem(i);
    if (!stack.isEmpty()) totalPercent = Math.fround(totalPercent + Math.fround(stack.getCount() / container.getMaxStackSize(stack)));
  }
  totalPercent = Math.fround(totalPercent / size);
  // Mth.lerpDiscrete(alpha, 0, 15)
  return Math.floor(Math.fround(totalPercent * 14)) + (totalPercent > 0 ? 1 : 0);
}
