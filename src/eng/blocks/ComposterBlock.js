// Port of ComposterBlock (26.3): fill levels 0-7, ready (8) 20 gt after
// reaching 7, comparator output = level, and the WorldlyContainerHolder
// containers hoppers and droppers use (input from above while level < 7,
// bone meal out of the bottom at level 8, nothing at level 7).
//
// Whether an item adds a layer comes from its minecraft:compostable component:
// always on an empty composter, otherwise random.nextInt(total) < weight
// (the weighted_list in data/minecraft/context_int_provider/compostable).
// The bone meal a player takes out would be an item entity (M5).

import { Block } from './Block.js';
import { ItemStack } from '../item/ItemStack.js';
import { UP, DOWN } from '../core/Direction.js';

const READY = 8;
const MAX_LEVEL = 7;

export class ComposterBlock extends Block {
  onPlace(state, level, pos) {
    if (this.get(state, 'level') === MAX_LEVEL) level.scheduleTick(pos, this, 20);
  }

  /** Player right-click holding a compostable item. @returns {boolean} whether it was used */
  useItemOn(itemStack, state, level, pos) {
    const fillLevel = this.get(state, 'level');
    const compostable = itemStack.item?.compost;
    if (fillLevel < READY && compostable) {
      if (fillLevel < MAX_LEVEL) {
        const newState = this.addLayer(state, level, pos, compostable);
        level.onLevelEvent?.('composter_fill', pos, newState !== state);
        itemStack.shrink(1);
      }
      return true;
    }
    return false;
  }

  useWithoutItem(state, level, pos) {
    if (this.get(state, 'level') === READY) {
      this.extractProduce(state, level, pos);
      return true;
    }
    return false;
  }

  /** ComposterBlock.extractProduce: drops one bone meal (an item entity, M5) and empties. */
  extractProduce(state, level, pos) {
    level.onDrop?.(state, pos, new ItemStack(level.registry.items.get('minecraft:bone_meal'), 1));
    return this.empty(state, level, pos);
  }

  empty(state, level, pos) {
    const newState = this.with(state, 'level', 0);
    level.setBlockAndUpdate(pos, newState);
    return newState;
  }

  addLayer(state, level, pos, compostable) {
    const fillLevel = this.get(state, 'level');
    const layersToAdd = compostLayers(compostable, fillLevel, level.random);
    if (layersToAdd > 0) {
      const newLevel = Math.min(MAX_LEVEL, Math.max(0, fillLevel + layersToAdd));
      const newState = this.with(state, 'level', newLevel);
      level.setBlockAndUpdate(pos, newState);
      if (newLevel === MAX_LEVEL) level.scheduleTick(pos, this, 20);
      return newState;
    }
    return state;
  }

  tick(state, level, pos) {
    if (this.get(state, 'level') === MAX_LEVEL) level.setBlockAndUpdate(pos, this.registry.cycle(state, 'level'));
  }

  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state) { return this.get(state, 'level'); }

  /** WorldlyContainerHolder.getContainer: a new container object on every call, like vanilla. */
  getWorldlyContainer(state, level, pos) {
    const contentLevel = this.get(state, 'level');
    if (contentLevel === READY) return new OutputContainer(this, state, level, pos, new ItemStack(level.registry.items.get('minecraft:bone_meal'), 1));
    return contentLevel < MAX_LEVEL ? new InputContainer(this, state, level, pos) : new EmptyContainer();
  }
}

/** Layers from the compostable number provider (see the file header). */
function compostLayers([weight, total], fillLevel, random) {
  if (total === 1) return weight; // constant provider, no random call
  if (fillLevel === 0) return 1; // number_dispatcher case: an empty composter always takes it
  return random.nextInt(total) < weight ? 1 : 0; // weighted_list: [1 → weight, 0 → rest]
}

/** SimpleContainer + WorldlyContainer, the parts hoppers and droppers use. */
class SimpleWorldlyContainer {
  constructor(size) { this.items = Array.from({ length: size }, () => ItemStack.EMPTY); }
  isContainer() { return true; }
  isWorldly() { return true; }
  getContainerSize() { return this.items.length; }
  getItem(slot) { return this.items[slot] ?? ItemStack.EMPTY; }
  isEmpty() { return this.items.every(s => s.isEmpty()); }
  getMaxStackSize(stack) { return stack ? Math.min(this.maxStack(), stack.getMaxStackSize()) : this.maxStack(); }
  maxStack() { return 99; }
  setItem(slot, stack) {
    this.items[slot] = stack;
    stack.limitSize(this.getMaxStackSize(stack));
    this.setChanged();
  }
  removeItem(slot, count) {
    const s = this.items[slot];
    const result = slot >= 0 && slot < this.items.length && s && !s.isEmpty() && count > 0 ? s.split(count) : ItemStack.EMPTY;
    if (!result.isEmpty()) this.setChanged();
    return result;
  }
  removeItemNoUpdate(slot) {
    const s = this.items[slot];
    this.items[slot] = ItemStack.EMPTY;
    return s;
  }
  canPlaceItem() { return true; }
  canTakeItem() { return true; }
  setChanged() {}
}

class EmptyContainer extends SimpleWorldlyContainer {
  constructor() { super(0); }
  getSlotsForFace() { return []; }
  canPlaceItemThroughFace() { return false; }
  canTakeItemThroughFace() { return false; }
}

class InputContainer extends SimpleWorldlyContainer {
  constructor(block, state, level, pos) {
    super(1);
    Object.assign(this, { block, state, level, pos, changed: false });
  }
  maxStack() { return 1; }
  getSlotsForFace(direction) { return direction === UP ? [0] : []; }
  canPlaceItemThroughFace(slot, itemStack, direction) {
    return !this.changed && direction === UP && !!itemStack.item?.compost;
  }
  canTakeItemThroughFace() { return false; }
  setChanged() {
    const contents = this.getItem(0);
    const compostable = contents.item?.compost;
    if (!contents.isEmpty() && compostable) {
      this.changed = true;
      const newState = this.block.addLayer(this.state, this.level, this.pos, compostable);
      this.level.onLevelEvent?.('composter_fill', this.pos, newState !== this.state);
      this.removeItemNoUpdate(0);
    }
  }
}

class OutputContainer extends SimpleWorldlyContainer {
  constructor(block, state, level, pos, contents) {
    super(1);
    this.items[0] = contents;
    Object.assign(this, { block, state, level, pos, changed: false });
  }
  maxStack() { return 1; }
  getSlotsForFace(direction) { return direction === DOWN ? [0] : []; }
  canPlaceItemThroughFace() { return false; }
  canTakeItemThroughFace(slot, itemStack, direction) {
    return !this.changed && direction === DOWN && itemStack.item?.name === 'minecraft:bone_meal';
  }
  setChanged() {
    this.block.empty(this.state, this.level, this.pos);
    this.changed = true;
  }
}
