// Blocks that matter to redstone through their comparator output (26.3):
// cauldrons, cake / candle cake, respawn anchor, end portal frame, beehive /
// bee nest, jukebox (+ block entity), decorated pot (+ block entity).
//
// Player interactions use Block.useItemOn(itemStack, ...) (right-click with
// the hotbar item) and useWithoutItem (click). Not simulated: rain/dripstone
// filling cauldrons, bees, respawn anchors exploding, end portals opening,
// dropped items (bone meal, discs, ...) until item entities exist.

import { Block, UPDATE_CLIENTS, UPDATE_ALL } from './Block.js';
import { ContainerBlockEntity, getRedstoneSignalFromContainer } from '../blockentity/Containers.js';
import { ItemStack } from '../item/ItemStack.js';
import { ItemEntity } from '../entity/ItemEntity.js';

const itemName = stack => stack?.item?.name ?? null;

// ---- cauldrons -------------------------------------------------------------------

/**
 * AbstractCauldronBlock + CauldronInteraction (buckets and bottles only).
 * Water/powder snow cauldrons are LayeredCauldronBlock (level 1-3), lava is
 * LavaCauldronBlock (output 3), the empty cauldron outputs 0.
 */
export class AbstractCauldronBlock extends Block {
  hasAnalogOutputSignal() { return true; }

  useItemOn(itemStack, state, level, pos) {
    const R = this.registry;
    const name = itemName(itemStack);
    const set = s => { level.setBlockAndUpdate(pos, s); return true; };
    const layered = (block, lvl) => R.block(block).with(R.block(block).defaultBlockState(), 'level', lvl);
    const here = this.name;
    // Filling with a bucket works on every cauldron (CauldronInteraction FILL_*).
    if (name === 'minecraft:water_bucket') return set(layered('water_cauldron', 3));
    if (name === 'minecraft:lava_bucket') return set(R.block('lava_cauldron').defaultBlockState());
    if (name === 'minecraft:powder_snow_bucket') return set(layered('powder_snow_cauldron', 3));
    const empty = R.block('cauldron').defaultBlockState();
    if (name === 'minecraft:bucket') {
      if (here === 'minecraft:lava_cauldron') return set(empty);
      if (this.propByName.has('level') && this.get(state, 'level') === 3) return set(empty);
      return false;
    }
    if (name === 'minecraft:potion') { // a water bottle
      if (here === 'minecraft:cauldron') return set(layered('water_cauldron', 1));
      if (here === 'minecraft:water_cauldron' && this.get(state, 'level') < 3) return set(this.with(state, 'level', this.get(state, 'level') + 1));
      return false;
    }
    if (name === 'minecraft:glass_bottle' && here === 'minecraft:water_cauldron') {
      LayeredCauldronBlock.lowerFillLevel(state, level, pos);
      return true;
    }
    return false;
  }
}

export class CauldronBlock extends AbstractCauldronBlock {
  getAnalogOutputSignal() { return 0; }
}

export class LayeredCauldronBlock extends AbstractCauldronBlock {
  getAnalogOutputSignal(state) { return this.get(state, 'level'); }

  static lowerFillLevel(state, level, pos) {
    const block = level.blockOf(state);
    const newLevel = block.get(state, 'level') - 1;
    const newState = newLevel === 0 ? level.registry.block('cauldron').defaultBlockState() : block.with(state, 'level', newLevel);
    level.setBlockAndUpdate(pos, newState);
  }
}

export class LavaCauldronBlock extends AbstractCauldronBlock {
  getAnalogOutputSignal() { return 3; }
}

// ---- cake ---------------------------------------------------------------------------

export const FULL_CAKE_SIGNAL = 14;

export class CakeBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state) { return CakeBlock.getOutputSignal(this.get(state, 'bites')); }
  static getOutputSignal(bites) { return (7 - bites) * 2; }

  /** A player eats a slice (always hungry here). */
  useWithoutItem(state, level, pos) {
    const bites = this.get(state, 'bites');
    if (bites < 6) level.setBlockAndUpdate(pos, this.with(state, 'bites', bites + 1));
    else level.removeBlock(pos, false);
    return true;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.name === 'down' && !this.canSurvive(state, level, pos)
      ? level.AIR
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  canSurvive(state, level, pos) { return level.registry.isSolid(level.getBlockState(pos.below())); }
}

export class CandleCakeBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal() { return FULL_CAKE_SIGNAL; }
}

// ---- respawn anchor ------------------------------------------------------------------

export class RespawnAnchorBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state) { return RespawnAnchorBlock.getScaledChargeLevel(state, this, 15); }

  static getScaledChargeLevel(state, block, maximum) {
    return Math.floor(Math.fround(Math.fround(block.get(state, 'charges') / 4) * maximum));
  }

  /** Right-click with glowstone adds a charge (up to 4). */
  useItemOn(itemStack, state, level, pos) {
    if (itemName(itemStack) === 'minecraft:glowstone' && this.get(state, 'charges') < 4) {
      RespawnAnchorBlock.charge(level, pos, state);
      return true;
    }
    return false;
  }

  static charge(level, pos, state) {
    const block = level.blockOf(state);
    level.setBlockAndUpdate(pos, block.with(state, 'charges', block.get(state, 'charges') + 1));
  }
}

// ---- end portal frame -------------------------------------------------------------------

export class EndPortalFrameBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state) { return this.get(state, 'eye') ? 15 : 0; }

  /** EnderEyeItem.useOn: insert an eye (the portal itself is not built). */
  useItemOn(itemStack, state, level, pos) {
    if (itemName(itemStack) !== 'minecraft:ender_eye' || this.get(state, 'eye')) return false;
    level.setBlock(pos, this.with(state, 'eye', true), UPDATE_CLIENTS);
    level.updateNeighbourForOutputSignal(pos, this);
    return true;
  }
}

// ---- beehive -------------------------------------------------------------------------

export class BeehiveBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state) { return this.get(state, 'honey_level'); }

  /** Shears or a glass bottle at honey level 5 empty it (bees are not simulated). */
  useItemOn(itemStack, state, level, pos) {
    const name = itemName(itemStack);
    if (this.get(state, 'honey_level') >= 5 && (name === 'minecraft:shears' || name === 'minecraft:glass_bottle')) {
      level.setBlock(pos, this.with(state, 'honey_level', 0), UPDATE_ALL);
      return true;
    }
    return false;
  }
}

// ---- jukebox ---------------------------------------------------------------------------

/** JukeboxBlockEntity + JukeboxSongPlayer. A single-item container for hoppers. */
export class JukeboxBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'JukeboxBlock', 1, 'Jukebox');
    /** @type {{comparatorOutput:number,lengthInTicks:number}|null} */
    this.song = null;
    this.ticksSinceSongStarted = 0;
  }

  getTheItem() { return this.items[0]; }
  isPlaying() { return this.song !== null; }

  /** JukeboxBlockEntity.preRemoveSideEffects -> popOutTheItem: the disc pops out above the block. */
  preRemoveSideEffects(pos) {
    const level = this.level, stack = this.getTheItem();
    if (!level || stack.isEmpty()) return;
    this.items[0] = ItemStack.EMPTY;
    const random = level.random;
    const x = pos.x + 0.5 + Math.fround(Math.fround(random.nextFloat() - 0.5) * Math.fround(0.7));
    const z = pos.z + 0.5 + Math.fround(Math.fround(random.nextFloat() - 0.5) * Math.fround(0.7));
    const entity = new ItemEntity(level, x, pos.y + 1.01, z, stack.copy());
    entity.setDefaultPickUpDelay();
    level.addFreshEntity(entity);
  }
  getMaxStackSize() { return 1; }

  getComparatorOutput() { return this.getTheItem().item?.song?.comparatorOutput ?? 0; }

  canPlaceItem(slot, stack) { return !!stack.item?.song && this.getItem(slot).isEmpty(); }
  /** canTakeItem: only into a container with an empty slot. */
  canTakeItem(into) {
    for (let i = 0; i < into.getContainerSize(); i++) if (into.getItem(i).isEmpty()) return true;
    return false;
  }

  // ContainerSingleItem
  setItem(slot, stack) { if (slot === 0) this.setTheItem(stack); }
  removeItem(slot, count) { return slot !== 0 ? ItemStack.EMPTY : this.splitTheItem(count); }
  splitTheItem() {
    const retrieved = this.items[0];
    this.setTheItem(ItemStack.EMPTY);
    return retrieved;
  }

  setTheItem(stack) {
    this.items[0] = stack;
    const inserted = !stack.isEmpty();
    this.notifyItemChangedInJukebox(inserted);
    if (inserted && stack.item?.song) this.play(stack.item.song);
    else this.stop();
  }

  notifyItemChangedInJukebox(wasInserted) {
    const level = this.level;
    if (level && level.getBlockState(this.pos) === this.blockState) {
      const block = level.blockOf(this.blockState);
      level.setBlock(this.pos, block.with(this.blockState, 'has_record', wasInserted), UPDATE_CLIENTS);
    }
  }

  play(song) {
    this.song = song;
    this.ticksSinceSongStarted = 0;
    this.onSongChanged();
  }

  stop() {
    if (this.song !== null) {
      this.song = null;
      this.ticksSinceSongStarted = 0;
      this.onSongChanged();
    }
  }

  onSongChanged() {
    this.level.updateNeighborsAt(this.pos, this.level.blockOf(this.blockState));
    this.setChanged();
  }

  /** JukeboxBlock.getTicker: only while has_record. Song ends 20 ticks after its length. */
  tick(level) {
    const block = level.blockOf(this.blockState);
    if (!block.get(this.blockState, 'has_record')) return;
    if (this.song !== null) {
      if (this.ticksSinceSongStarted >= this.song.lengthInTicks + 20) this.stop();
      else this.ticksSinceSongStarted++;
    }
  }

  /** The disc would drop as an item entity (M5). */
  popOutTheItem() {
    if (this.getTheItem().isEmpty()) return;
    const stack = this.getTheItem();
    this.splitTheItem(1);
    this.level.onDrop?.(this.blockState, this.pos, stack);
    this.onSongChanged();
  }

  load(nbt) {
    this.items[0] = nbt.RecordItem ? ItemStack.fromNbt(this.level.registry, nbt.RecordItem) : ItemStack.EMPTY;
    const song = this.items[0].item?.song;
    const t = Number(nbt.ticks_since_song_started ?? NaN);
    if (song && !Number.isNaN(t) && !(t >= song.lengthInTicks + 20)) {
      this.song = song;
      this.ticksSinceSongStarted = t;
    }
  }

  save() {
    const out = {};
    if (!this.items[0].isEmpty()) out.RecordItem = this.items[0].toNbt();
    if (this.song) out.ticks_since_song_started = this.ticksSinceSongStarted;
    return out;
  }
}

export class JukeboxBlock extends Block {
  useWithoutItem(state, level, pos) {
    const be = level.getBlockEntity(pos);
    if (this.get(state, 'has_record') && be instanceof JukeboxBlockEntity) {
      be.popOutTheItem();
      return true;
    }
    return false;
  }

  /** Right-click with a music disc inserts it (JukeboxPlayable.tryInsertIntoJukebox). */
  useItemOn(itemStack, state, level, pos) {
    if (this.get(state, 'has_record') || !itemStack.item?.song) return false;
    const be = level.getBlockEntity(pos);
    if (!(be instanceof JukeboxBlockEntity)) return false;
    be.setTheItem(itemStack.split(1));
    return true;
  }

  affectNeighborsAfterRemoval(state, level, pos) { level.updateNeighbourForOutputSignal(pos, this); }

  isSignalSource() { return true; }
  ownSignal(state, level, pos) {
    const be = level.getBlockEntity(pos);
    return be instanceof JukeboxBlockEntity && be.isPlaying() ? 15 : 0;
  }

  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) {
    const be = level.getBlockEntity(pos);
    return be instanceof JukeboxBlockEntity ? be.getComparatorOutput() : 0;
  }

  newBlockEntity(pos, state) { return new JukeboxBlockEntity(pos, state); }
}

// ---- decorated pot --------------------------------------------------------------------------

/** DecoratedPotBlockEntity: one stack (up to 99 or the item's max), hoppers can fill and empty it. */
export class DecoratedPotBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) { super(pos, blockState, 'DecoratedPotBlock', 1, 'Decorated Pot'); }

  // ContainerSingleItem: setTheItem does not call setChanged (the callers do).
  setItem(slot, stack) { if (slot === 0) this.items[0] = stack; }
  removeItem(slot, count) {
    if (slot !== 0) return ItemStack.EMPTY;
    const result = this.items[0].split(count);
    if (this.items[0].isEmpty()) this.items[0] = ItemStack.EMPTY;
    return result;
  }

  load(nbt) {
    this.items[0] = nbt.item ? ItemStack.fromNbt(this.level.registry, nbt.item) : ItemStack.EMPTY;
  }

  save() { return this.items[0].isEmpty() ? {} : { item: this.items[0].toNbt() }; }
}

export class DecoratedPotBlock extends Block {
  /** Right-click with an item puts one in (same item, below its max stack). */
  useItemOn(itemStack, state, level, pos) {
    const pot = level.getBlockEntity(pos);
    if (!(pot instanceof DecoratedPotBlockEntity)) return false;
    const potItem = pot.items[0];
    if (!itemStack.isEmpty() && (potItem.isEmpty()
      || (ItemStack.isSameItemSameComponents(potItem, itemStack) && potItem.getCount() < potItem.getMaxStackSize()))) {
      const one = itemStack.split(1);
      if (pot.isEmpty()) pot.items[0] = one;
      else potItem.grow(1);
      pot.setChanged();
      return true;
    }
    return false;
  }

  affectNeighborsAfterRemoval(state, level, pos) { level.updateNeighbourForOutputSignal(pos, this); }

  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) {
    const be = level.getBlockEntity(pos);
    return be?.isContainer?.() ? getRedstoneSignalFromContainer(be) : 0;
  }

  newBlockEntity(pos, state) { return new DecoratedPotBlockEntity(pos, state); }
}
