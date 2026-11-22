// Ports of CrafterBlock (+ CrafterBlockEntity), AbstractFurnaceBlock
// (furnace, blast furnace, smoker) and BrewingStandBlock (+ block entities),
// 26.3, without recipes:
//
//  - Crafter: redstone trigger (4 gt tick on a rising edge), the triggered and
//    crafting states, disabled ("locked") slots, the vanilla slot-filling rule
//    for hoppers, comparator output (filled or disabled slots). Any non-empty
//    grid counts as a recipe: it takes one item from every slot. The crafted
//    item is not made (no recipe data), so nothing comes out.
//  - Furnaces (full port): vanilla smelting / blasting / smoking recipes and
//    fuel burn times from the game data, lit state, cook timer, speed
//    multiplier (blast furnace and smoker cook twice as fast and burn fuel
//    twice as fast), lava bucket leaves a bucket, hopper slot rules (input from
//    the top, fuel from the sides, output and empty buckets from the bottom),
//    comparator output. Experience is not tracked.
//  - Brewing stand: hopper slot rules (reagents from the top, bottles and blaze
//    powder from the sides, bottles out of the bottom), blaze powder refuels the
//    stand (20 uses), has_bottle states, comparator output. Nothing brews.

import { Block, UPDATE_CLIENTS, UPDATE_ALL } from './Block.js';
import { ContainerBlockEntity, getRedstoneSignalFromContainer } from '../blockentity/Containers.js';
import { ItemStack } from '../item/ItemStack.js';
import { UP, DOWN } from '../core/Direction.js';

function containerSignal(level, pos) {
  const be = level.getBlockEntity(pos);
  return be?.isContainer?.() ? getRedstoneSignalFromContainer(be) : 0;
}

// ---- crafter ------------------------------------------------------------------------

export class CrafterBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'CrafterBlock', 9, 'Crafter');
    /** 1 = disabled (locked) */
    this.slotStates = new Array(9).fill(0);
    this.triggered = false;
    this.craftingTicksRemaining = 0;
  }

  slotCanBeDisabled(slot) { return slot > -1 && slot < 9 && this.items[slot].isEmpty(); }

  setSlotState(slot, enabled) {
    if (this.slotCanBeDisabled(slot)) {
      this.slotStates[slot] = enabled ? 0 : 1;
      this.setChanged();
    }
  }

  isSlotDisabled(slot) { return slot >= 0 && slot < 9 ? this.slotStates[slot] === 1 : false; }

  canPlaceItem(slot, itemStack) {
    if (this.slotStates[slot] === 1) return false;
    const slotStack = this.items[slot];
    const currentStackSize = slotStack.getCount();
    if (currentStackSize >= slotStack.getMaxStackSize()) return false;
    return slotStack.isEmpty() ? true : !this.smallerStackExist(currentStackSize, slotStack, slot);
  }

  smallerStackExist(baseSize, baseItem, baseSlot) {
    for (let i = baseSlot + 1; i < 9; i++) {
      if (!this.isSlotDisabled(i)) {
        const slotStack = this.getItem(i);
        if (slotStack.isEmpty() || (slotStack.getCount() < baseSize && ItemStack.isSameItemSameComponents(slotStack, baseItem))) return true;
      }
    }
    return false;
  }

  setItem(slot, itemStack) {
    if (this.isSlotDisabled(slot)) this.setSlotState(slot, true);
    super.setItem(slot, itemStack);
  }

  setTriggered(value) { this.triggered = value; }

  /** CrafterBlockEntity.serverTick */
  tick(level) {
    const craftingTicksRemaining = this.craftingTicksRemaining - 1;
    if (craftingTicksRemaining >= 0) {
      this.craftingTicksRemaining = craftingTicksRemaining;
      if (craftingTicksRemaining === 0) {
        const state = level.getBlockState(this.pos);
        level.setBlockAndUpdate(this.pos, level.blockOf(state).with(state, 'crafting', false));
      }
    }
  }

  getRedstoneSignal() {
    let count = 0;
    for (let i = 0; i < 9; i++) if (!this.getItem(i).isEmpty() || this.isSlotDisabled(i)) count++;
    return count;
  }

  load(nbt) {
    super.load(nbt);
    this.craftingTicksRemaining = Number(nbt.crafting_ticks_remaining ?? 0);
    this.slotStates.fill(0);
    for (const i of nbt.disabled_slots ?? []) if (this.slotCanBeDisabled(Number(i))) this.slotStates[Number(i)] = 1;
    this.triggered = Number(nbt.triggered ?? 0) === 1;
  }

  save() {
    return {
      ...super.save(),
      crafting_ticks_remaining: this.craftingTicksRemaining,
      disabled_slots: this.slotStates.flatMap((v, i) => (v ? [i] : [])),
      triggered: this.triggered ? 1 : 0,
    };
  }
}

export class CrafterBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) {
    const be = level.getBlockEntity(pos);
    return be instanceof CrafterBlockEntity ? be.getRedstoneSignal() : 0;
  }

  neighborChanged(state, level, pos) {
    const shouldTrigger = level.hasNeighborSignal(pos);
    const isTriggered = this.get(state, 'triggered');
    const be = level.getBlockEntity(pos);
    if (shouldTrigger && !isTriggered) {
      level.scheduleTick(pos, this, 4);
      level.setBlock(pos, this.with(state, 'triggered', true), UPDATE_CLIENTS);
      if (be instanceof CrafterBlockEntity) be.setTriggered(true);
    } else if (!shouldTrigger && isTriggered) {
      level.setBlock(pos, this.with(this.with(state, 'triggered', false), 'crafting', false), UPDATE_CLIENTS);
      if (be instanceof CrafterBlockEntity) be.setTriggered(false);
    }
  }

  tick(state, level, pos) { this.dispenseFrom(state, level, pos); }

  /** CrafterBlock.dispenseFrom with "every non-empty grid is a recipe" and no product. */
  dispenseFrom(state, level, pos) {
    const be = level.getBlockEntity(pos);
    if (!(be instanceof CrafterBlockEntity)) return;
    if (be.isEmpty()) {
      level.onLevelEvent?.('crafter_fail', pos);
      return;
    }
    be.craftingTicksRemaining = 6;
    level.setBlock(pos, this.with(state, 'crafting', true), UPDATE_CLIENTS);
    for (const it of be.items) if (!it.isEmpty()) it.shrink(1);
    be.setChanged();
  }

  getStateForPlacement(state, level, pos) {
    return this.with(state, 'triggered', level.hasNeighborSignal(pos));
  }

  setPlacedBy(level, pos, state) {
    if (this.get(state, 'triggered')) level.scheduleTick(pos, this, 4);
  }

  affectNeighborsAfterRemoval(state, level, pos) { level.updateNeighbourForOutputSignal(pos, this); }

  newBlockEntity(pos, state) {
    const be = new CrafterBlockEntity(pos, state);
    be.setTriggered(this.get(state, 'triggered'));
    return be;
  }
}

// ---- furnaces ------------------------------------------------------------------------

const FURNACE_SLOTS_UP = [0], FURNACE_SLOTS_DOWN = [2, 1], FURNACE_SLOTS_SIDES = [1];

export class AbstractFurnaceBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState, typeBlockClass = 'AbstractFurnaceBlock', title = 'Furnace') {
    super(pos, blockState, typeBlockClass, 3, title);
    this.litTimeRemaining = 0;
    this.litTotalTime = 0;
    this.cookingTimer = 0;
    this.cookingTotalTime = 0;
    this.speedMultiplier = 1;
  }

  isValidBlockState(state) { return this.level.blockOf(state) === this.level.blockOf(this.blockState); }

  /** Recipe type of this furnace kind; blast furnaces and smokers are block/fast_cooking. */
  get kind() {
    const name = this.level.blockOf(this.blockState).name;
    return name === 'minecraft:blast_furnace' ? 'blasting' : name === 'minecraft:smoker' ? 'smoking' : 'smelting';
  }
  get fastCooking() { return this.kind !== 'smelting'; }

  /** RecipeManager.getRecipeFor (quickCheck): [result, count, cookingTime] or null. */
  getRecipeFor(ingredient) {
    if (ingredient.isEmpty()) return null;
    return this.level.registry.cooking[this.kind][ingredient.item.name] ?? null;
  }

  getBurnDuration(fuel) { return fuel.item?.fuel?.burnTime[this.fastCooking ? 1 : 0] ?? 0; }
  getSpeedMultiplier(fuel) { return fuel.item?.fuel ? Math.fround(fuel.item.fuel.speed[this.fastCooking ? 1 : 0]) : 1; }

  getTotalCookTime(recipe) {
    const cookingTime = recipe[2];
    return this.speedMultiplier > 0 ? Math.ceil(Math.fround(cookingTime / this.speedMultiplier)) : cookingTime;
  }

  isWorldly() { return true; }
  getSlotsForFace(direction) {
    return direction === DOWN ? FURNACE_SLOTS_DOWN : direction === UP ? FURNACE_SLOTS_UP : FURNACE_SLOTS_SIDES;
  }
  canPlaceItemThroughFace(slot, stack) { return this.canPlaceItem(slot, stack); }
  canTakeItemThroughFace(slot, stack, direction) {
    return direction === DOWN && slot === 1 ? !!stack.item?.tags?.has('furnace_fuel_bottom_takeable') : true;
  }

  canPlaceItem(slot, stack) {
    if (slot === 2) return false;
    if (slot !== 1) return true;
    const fuelSlot = this.items[1];
    return !!stack.item?.fuel || (stack.item?.name === 'minecraft:bucket' && fuelSlot.item?.name !== 'minecraft:bucket');
  }

  /** AbstractFurnaceBlockEntity.setItem: a new input item resets the cook timer. */
  setItem(slot, stack) {
    const oldStack = this.items[slot];
    const same = !stack.isEmpty() && ItemStack.isSameItemSameComponents(oldStack, stack);
    this.items[slot] = stack;
    stack.limitSize(this.getMaxStackSize(stack));
    if (slot === 0 && !same) {
      const recipe = this.getRecipeFor(stack);
      this.cookingTotalTime = recipe ? this.getTotalCookTime(recipe) : 200;
      this.cookingTimer = 0;
      this.setChanged();
    }
  }

  /** AbstractFurnaceBlockEntity.serverTick */
  tick(level) {
    let changed = false;
    let wasLit = false, isLit = false;
    if (this.litTimeRemaining > 0) {
      wasLit = true;
      this.litTimeRemaining--;
      isLit = this.litTimeRemaining > 0;
    }
    const fuel = this.items[1];
    const ingredient = this.items[0];
    const hasIngredient = !ingredient.isEmpty(), hasFuel = !fuel.isEmpty();
    if (isLit || (hasFuel && hasIngredient)) {
      if (hasIngredient) {
        const recipe = this.getRecipeFor(ingredient);
        if (recipe) {
          const maxStackSize = this.getMaxStackSize();
          const burnResult = new ItemStack(level.registry.items.get(recipe[0]), recipe[1]);
          if (!burnResult.isEmpty() && this.canBurn(maxStackSize, burnResult)) {
            if (!isLit) {
              const newLitTime = this.getBurnDuration(fuel);
              const newSpeedMultiplier = this.getSpeedMultiplier(fuel);
              this.litTimeRemaining = newLitTime;
              this.litTotalTime = newLitTime;
              this.speedMultiplier = newSpeedMultiplier;
              if (this.cookingTotalTime > 0 && this.cookingTimer < this.cookingTotalTime) {
                const completionRatio = Math.fround(this.cookingTimer / this.cookingTotalTime);
                this.cookingTotalTime = this.getTotalCookTime(recipe);
                this.cookingTimer = Math.ceil(Math.fround(completionRatio * this.cookingTotalTime));
              }
              if (newLitTime > 0) {
                this.consumeFuel(fuel);
                isLit = true;
                changed = true;
              }
            }
            if (isLit) {
              this.cookingTimer++;
              if (this.cookingTimer >= this.cookingTotalTime) {
                this.cookingTimer = 0;
                this.cookingTotalTime = this.getTotalCookTime(recipe);
                this.burn(ingredient, burnResult);
                changed = true;
              }
            } else {
              this.cookingTimer = 0;
            }
          } else {
            this.cookingTimer = 0;
          }
        }
      } else {
        this.cookingTimer = 0;
      }
    } else if (this.cookingTimer > 0) {
      this.cookingTimer = Math.min(Math.max(this.cookingTimer - 2, 0), this.cookingTotalTime);
    }
    if (wasLit !== isLit) {
      changed = true;
      const state = level.getBlockState(this.pos);
      level.setBlockAndUpdate(this.pos, level.blockOf(state).with(state, 'lit', isLit));
    }
    if (changed) this.setChanged();
  }

  canBurn(maxStackSize, burnResult) {
    const result = this.items[2];
    if (result.isEmpty()) return true;
    if (!ItemStack.isSameItemSameComponents(result, burnResult)) return false;
    return result.getCount() + burnResult.getCount() <= Math.min(maxStackSize, burnResult.getMaxStackSize());
  }

  burn(input, result) {
    const out = this.items[2];
    if (out.isEmpty()) this.items[2] = result.copy();
    else out.grow(result.getCount());
    if (input.item.name === 'minecraft:wet_sponge' && this.items[1].item?.name === 'minecraft:bucket') {
      this.items[1] = new ItemStack(this.level.registry.items.get('minecraft:water_bucket'), 1);
    }
    input.shrink(1);
    if (input.isEmpty()) this.items[0] = ItemStack.EMPTY;
  }

  /** consumeFuel: a lava bucket leaves its bucket in the fuel slot (dropped if the stack is not used up). */
  consumeFuel(fuel) {
    const remainder = fuel.item.remainder;
    let newFuel = fuel;
    fuel.shrink(1);
    if (remainder) {
      const r = new ItemStack(this.level.registry.items.get(remainder), 1);
      if (fuel.isEmpty()) newFuel = r;
      else this.level.onDrop?.(this.blockState, this.pos, r);
    }
    this.items[1] = newFuel.isEmpty() ? ItemStack.EMPTY : newFuel;
  }

  load(nbt) {
    super.load(nbt);
    this.cookingTimer = Number(nbt.cooking_time_spent ?? 0);
    this.cookingTotalTime = Number(nbt.cooking_total_time ?? 0);
    this.litTimeRemaining = Number(nbt.lit_time_remaining ?? 0);
    this.litTotalTime = Number(nbt.lit_total_time ?? 0);
    this.speedMultiplier = Math.fround(Number(nbt.speed_multiplier ?? 1));
  }

  save() {
    return {
      ...super.save(),
      cooking_time_spent: this.cookingTimer, cooking_total_time: this.cookingTotalTime,
      lit_time_remaining: this.litTimeRemaining, lit_total_time: this.litTotalTime,
      speed_multiplier: this.speedMultiplier,
    };
  }
}

export class AbstractFurnaceBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) { return containerSignal(level, pos); }
  affectNeighborsAfterRemoval(state, level, pos) { level.updateNeighbourForOutputSignal(pos, this); }
  newBlockEntity(pos, state) {
    const title = { 'minecraft:blast_furnace': 'Blast Furnace', 'minecraft:smoker': 'Smoker' }[this.name] ?? 'Furnace';
    return new AbstractFurnaceBlockEntity(pos, state, 'AbstractFurnaceBlock', title);
  }
}

// ---- brewing stand ------------------------------------------------------------------------

const BREWING_SLOTS_UP = [3], BREWING_SLOTS_DOWN = [0, 1, 2, 3], BREWING_SLOTS_SIDES = [0, 1, 2, 4];

export class BrewingStandBlockEntity extends ContainerBlockEntity {
  constructor(pos, blockState) {
    super(pos, blockState, 'BrewingStandBlock', 5, 'Brewing Stand');
    this.brewTime = 0;
    this.fuel = 0;
    this.lastPotionCount = null;
  }

  isWorldly() { return true; }
  getSlotsForFace(direction) {
    return direction === UP ? BREWING_SLOTS_UP : direction === DOWN ? BREWING_SLOTS_DOWN : BREWING_SLOTS_SIDES;
  }
  canPlaceItemThroughFace(slot, stack) { return this.canPlaceItem(slot, stack); }
  canTakeItemThroughFace(slot, stack) { return slot === 3 ? stack.item?.name === 'minecraft:glass_bottle' : true; }

  canPlaceItem(slot, stack) {
    if (slot === 4) return (stack.item?.brewingFuel ?? 0) > 0;
    if (slot === 3) return !!stack.item?.reagent;
    return !!stack.item?.potionInput && this.getItem(slot).isEmpty();
  }

  /** serverTick without recipes: refuels from blaze powder, never brews. */
  tick(level) {
    const fuel = this.items[4];
    const uses = fuel.item?.brewingFuel ?? 0;
    if (this.fuel <= 0 && uses > 0 && !fuel.isEmpty()) {
      this.fuel = uses;
      fuel.shrink(1);
      if (fuel.isEmpty()) this.items[4] = ItemStack.EMPTY;
      this.setChanged();
    }
    if (this.brewTime > 0) { // nothing is brewable
      this.brewTime = 0;
      this.setChanged();
    }
    const bits = [0, 1, 2].map(i => !this.items[i].isEmpty());
    if (!this.lastPotionCount || bits.some((b, i) => b !== this.lastPotionCount[i])) {
      this.lastPotionCount = bits;
      let state = level.getBlockState(this.pos);
      const block = level.blockOf(state);
      if (!block.isA('BrewingStandBlock')) return;
      bits.forEach((b, i) => { state = block.with(state, `has_bottle_${i}`, b); });
      level.setBlock(this.pos, state, UPDATE_CLIENTS);
    }
  }

  load(nbt) {
    super.load(nbt);
    this.brewTime = Number(nbt.BrewTime ?? 0);
    this.fuel = Number(nbt.Fuel ?? 0);
  }

  save() { return { ...super.save(), BrewTime: this.brewTime, Fuel: this.fuel }; }
}

export class BrewingStandBlock extends Block {
  hasAnalogOutputSignal() { return true; }
  getAnalogOutputSignal(state, level, pos) { return containerSignal(level, pos); }
  affectNeighborsAfterRemoval(state, level, pos) { level.updateNeighbourForOutputSignal(pos, this); }
  newBlockEntity(pos, state) { return new BrewingStandBlockEntity(pos, state); }
}
