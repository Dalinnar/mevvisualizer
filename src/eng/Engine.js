// Public entry point of the redstone engine.
//
//   const engine = await Engine.load();          // browser (fetches data/blocks.json)
//   const engine = Engine.fromData(json);        // node / tests
//   engine.place(0, 0, 0, 'lever[face=floor]');
//   engine.use(0, 0, 0);                         // player right-click
//   engine.tick();                               // one game tick
//   for (const c of engine.drainChanges()) …     // what changed, for renderers
//
// Stepping: tickSteps() yields after every phase and after every single
// scheduled tick / block event, so a viewer can step one "microtick" at a time.

import { Registry } from './registry/Registry.js';
import { makeBlock } from './blocks/index.js';
import { Level } from './level/Level.js';
import { BlockPos } from './core/BlockPos.js';
import { Block, UPDATE_ALL, UPDATE_IMMEDIATE } from './blocks/Block.js';
import { ItemStack } from './item/ItemStack.js';
import { placementCandidates, horizontalDirection } from './placement.js';
import { ScaffoldingBlock, STABILITY_MAX_DISTANCE } from './blocks/ScaffoldingBlock.js';
import { UP } from './core/Direction.js';
import { MINECART_TYPES } from './entity/Minecarts.js';
import { AABB } from './phys/AABB.js';
import { dropItemStack } from './entity/ItemEntity.js';
import { placeItemFrame, ITEM_FRAME_TYPES } from './entity/ItemFrame.js';
import { LecternBlockEntity, LecternBlock } from './blocks/LecternBlock.js';
import { growCrop } from './blocks/SaplingBlocks.js';
import { bucketFluid, emptyContents, pickupBlock, hasPickableFluid } from './item/BucketItem.js';
import { WATER, isLiquidBlockContainer } from './level/Fluids.js';

/**
 * A container slot as the viewer sees it: { id, count, max }, plus the item's
 * components (kept when the stack is moved) and durability when it is worn.
 */
function slotView(s) {
  const v = { id: s.item.name, count: s.getCount(), max: s.getMaxStackSize() };
  if (s.components) v.components = structuredClone(s.components);
  if (s.isDamageableItem() && s.getDamageValue() > 0) { v.damage = s.getDamageValue(); v.maxDamage = s.getMaxDamage(); }
  return v;
}

/** Ray vs AABB (slab method): the entry distance, or null when it misses. */
function rayBox(o, d, b) {
  let t0 = 0, t1 = Infinity;
  const mins = [b.minX, b.minY, b.minZ], maxs = [b.maxX, b.maxY, b.maxZ];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < mins[i] || o[i] > maxs[i]) return null;
      continue;
    }
    let a = (mins[i] - o[i]) / d[i], c = (maxs[i] - o[i]) / d[i];
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  return t0;
}

export class Engine {
  /** @param {any} data parsed src/eng/data/blocks.json */
  static fromData(data, options) {
    return new Engine(new Registry(data, makeBlock), options);
  }

  /** Browser loader. */
  static async load(url = new URL('./data/blocks.json', import.meta.url), options) {
    const data = await fetch(url).then(r => {
      if (!r.ok) throw new Error(`failed to load engine data: ${r.status}`);
      return r.json();
    });
    return Engine.fromData(data, options);
  }

  constructor(registry, options = {}) {
    this.registry = registry;
    this.level = new Level(registry, options);
    /** active tick generator while stepping mid-tick */
    this.current = null;
    /** player actions waiting for the end of the current tick */
    this.pendingActions = [];
    /** palette entries the engine did not know (name -> count) */
    this.unknownBlocks = new Map();
  }

  get gameTime() { return this.level.gameTime; }

  /** True while a tick is partially stepped. */
  get midTick() { return this.current !== null; }

  // ---- world access ---------------------------------------------------------

  state(str) { return this.registry.parseState(str); }

  getState(x, y, z) { return this.level.getStateAt(x, y, z); }

  getStateString(x, y, z) { return this.registry.stateToString(this.getState(x, y, z)); }

  /** Raw write: no updates (loading). */
  setRaw(x, y, z, state) {
    if (typeof state === 'string') state = this.state(state);
    this.level.setStateRaw(x, y, z, state);
  }

  /**
   * Place a block like a player (BlockItem.place: getStateForPlacement,
   * setBlock with flags 11, setPlacedBy). The given state supplies facing etc.
   * Pass { raw: true } to set the exact state with plain UPDATE_ALL instead.
   */
  place(x, y, z, state, { raw = false, ctx } = {}) {
    if (typeof state === 'string') state = this.state(state);
    const pos = new BlockPos(x, y, z);
    const level = this.level;
    if (raw) return level.setBlock(pos, state, UPDATE_ALL);
    const block = level.blockOf(state);
    state = this.placementState(state, pos, ctx);
    if (state == null) return false;
    if (!level.setBlock(pos, state, UPDATE_ALL | UPDATE_IMMEDIATE)) return false;
    const placed = level.getBlockState(pos);
    if (block.is(placed)) block.setPlacedBy(level, pos, placed);
    return true;
  }

  /** The state a player placement of `state` at pos ends up as (getStateForPlacement + waterlogging), or null. */
  placementState(state, pos, ctx) {
    const level = this.level;
    state = level.blockOf(state).getStateForPlacement(state, level, pos, ctx);
    if (state == null) return null;
    // SimpleWaterloggedBlock placement: waterlogged in a water source
    if (this.registry.hasProperty(state, 'waterlogged')) state = this.registry.setValue(state, 'waterlogged', level.getFluidState(pos).is(WATER));
    return state;
  }

  /**
   * What placeItem would place, without changing the world (the viewer's
   * ghost block): { x, y, z, state } or null when the click would use the
   * clicked block instead (levers, containers, ... unless sneaking), the item
   * is not a block, or nothing fits. Scaffolding has no preview.
   */
  previewPlacement(x, y, z, face, itemId, look, click = null, { sneaking = false } = {}) {
    const item = this.registry.items.get(itemId.includes(':') ? itemId : 'minecraft:' + itemId);
    const block = item?.block;
    if (!block || block.isA('ScaffoldingBlock')) return null;
    const R = this.registry, level = this.level;
    let pos = new BlockPos(x, y, z);
    const clicked = level.getBlockState(pos);
    if (this.minecartAt(x, y, z)?.addFuel) return null;
    if (!sneaking && (level.blockOf(clicked).useItemOn || this.isUsable(x, y, z))) return null;
    const replacing = R.canBeReplaced(clicked) && !R.isAir(clicked);
    if (!replacing) pos = pos.relative(face);
    if (!level.isInValidBounds(pos) || !R.canBeReplaced(level.getBlockState(pos))) return null;
    const rel = click ? [click[0] - pos.x, click[1] - pos.y, click[2] - pos.z] : [0.5, 0.5, 0.5];
    const ctx = { face, look, click: rel, replacing, sneaking };
    for (const candidate of placementCandidates(R, block, ctx)) {
      if (!level.blockOf(candidate).canSurvive(candidate, level, pos)) continue;
      const state = this.placementState(candidate, pos, ctx);
      return state == null ? null : { x: pos.x, y: pos.y, z: pos.z, state };
    }
    return null;
  }

  /**
   * Player places an item by clicking `face` of the block at (x, y, z), looking
   * along `look` ([x, y, z]). `click` is the clicked point in world
   * coordinates (optional; door hinges and trapdoor halves use it). Like
   * vanilla: a replaceable clicked block is replaced, otherwise the block goes
   * next to the clicked face; the first candidate state that can survive is used.
   * The order is MultiPlayerGameMode.useItemOn: unless the player sneaks (an
   * item in hand then skips the block), the clicked block reacts first
   * (Block.useItemOn, e.g. composting, then useWithoutItem: levers, buttons,
   * repeaters...); only if it does nothing is the item used (placed).
   * @returns {{x:number,y:number,z:number,used?:boolean}|null} where it was placed
   */
  placeItem(x, y, z, face, itemId, look, click = null, { sneaking = false, components = null } = {}) {
    const item = this.registry.items.get(itemId.includes(':') ? itemId : 'minecraft:' + itemId);
    if (!item) return null;
    const R = this.registry, level = this.level;
    let pos = new BlockPos(x, y, z);
    const clicked = level.getBlockState(pos);
    // A minecart in the clicked block: furnace carts take fuel (pushed away from the player).
    const cart = this.minecartAt(x, y, z);
    if (cart?.addFuel) {
      const p = cart.position, l = look ?? [0, 0, 0];
      if (cart.addFuel([p[0] - l[0], p[1], p[2] - l[2]], new ItemStack(item, 1))) return { x, y, z, used: true };
    }
    // The clicked block first: Block.useItemOn (only blocks that port it react), then useWithoutItem.
    const clickedBlock = level.blockOf(clicked);
    if (!sneaking) {
      if (clickedBlock.useItemOn?.(new ItemStack(item, 1, components && structuredClone(components)), clicked, level, pos)) return { x, y, z, used: true };
      if (this.isUsable(x, y, z) && this.use(x, y, z, look, face, click)) return { x, y, z, used: true };
    }
    // BucketItem.use: pick up the fluid in front of the clicked face (or drain the clicked block), or empty the bucket
    if (item.name === 'minecraft:bucket' || item.name === 'minecraft:powder_snow_bucket' || bucketFluid(item.name)) {
      return this.useBucket(item.name, pos, face, sneaking);
    }
    // BoneMealItem.useOn: bone meal on a sapling, propagule or azalea (growWaterPlant is not simulated).
    if (item.name === 'minecraft:bone_meal') {
      if (!growCrop(new ItemStack(item, 1), level, pos)) return null;
      level.onLevelEvent?.('bone_meal_use', pos);
      return { x, y, z, used: true };
    }
    // HangingEntityItem.useOn: an item frame hangs on the clicked face.
    if (ITEM_FRAME_TYPES[item.name]) {
      const frame = placeItemFrame(level, item.name, pos, face);
      return frame ? { x: frame.pos.x, y: frame.pos.y, z: frame.pos.z, used: true } : null;
    }
    // MinecartItem.useOn: a minecart item on a rail spawns the cart.
    const Cart = MINECART_TYPES[item.name];
    if (Cart) {
      if (!level.isInTag(clicked, 'rails')) return null;
      const b = level.blockOf(clicked);
      const shape = b.isA('BaseRailBlock') ? b.get(clicked, 'shape') : 'north_south';
      const offset = shape.startsWith('ascending_') ? 0.5 : 0;
      level.addFreshEntity(new Cart(level, x + 0.5, y + 0.0625 + offset, z + 0.5));
      return { x, y, z, used: true };
    }
    const block = item.block;
    if (!block) return null;
    if (block.isA('ScaffoldingBlock')) return this.placeScaffolding(block, pos, face, look, sneaking);
    const replacing = R.canBeReplaced(clicked) && !R.isAir(clicked);
    if (!replacing) pos = pos.relative(face);
    const target = level.getBlockState(pos);
    if (!R.canBeReplaced(target) || !level.isInValidBounds(pos)) return null;
    const rel = click ? [click[0] - pos.x, click[1] - pos.y, click[2] - pos.z] : [0.5, 0.5, 0.5];
    const ctx = { face, look, click: rel, replacing, sneaking };
    for (const candidate of placementCandidates(R, block, ctx)) {
      const b = level.blockOf(candidate);
      if (!b.canSurvive(candidate, level, pos)) continue;
      if (this.place(pos.x, pos.y, pos.z, candidate, { ctx })) {
        // BlockItem.updateBlockEntityComponents: e.g. a shulker box item brings its contents
        if (components) this.level.getBlockEntity(pos)?.applyComponentsFromItemStack?.(new ItemStack(item, 1, structuredClone(components)));
        return { x: pos.x, y: pos.y, z: pos.z };
      }
      return null;
    }
    return null;
  }

  /**
   * BucketItem.use for a player (creative: the bucket is not used up). The
   * empty bucket's ray stops at fluid sources (ClipContext.Fluid.SOURCE_ONLY):
   * the source in front of the clicked face, else the clicked block itself
   * (a waterlogged block is drained). A filled bucket goes into the clicked
   * block when it is waterloggable (water only), else in front of the face.
   * @returns {{x:number,y:number,z:number,used:true,item?:string}|null} item: the filled bucket
   */
  useBucket(itemName, pos, face, sneaking = false) {
    const level = this.level;
    if (itemName === 'minecraft:bucket') {
      for (const p of [pos.relative(face), pos]) {
        if (!hasPickableFluid(level, p) && !(p === pos && level.registry.hasFluid(level.getBlockState(p)))) continue;
        const filled = pickupBlock(level, p, level.getBlockState(p));
        if (filled) return { x: p.x, y: p.y, z: p.z, used: true, item: filled };
        return null;
      }
      return null;
    }
    const clicked = level.getBlockState(pos);
    const placePos = isLiquidBlockContainer(level, clicked) && bucketFluid(itemName) === WATER ? pos : pos.relative(face);
    if (!emptyContents(level, itemName, placePos, { pos, face }, { sneaking, creative: true })) return null;
    return { x: placePos.x, y: placePos.y, z: placePos.z, used: true, item: 'minecraft:bucket' };
  }

  /**
   * ScaffoldingBlockItem.updatePlacementContext:
   * clicking scaffolding replaces nothing; the new one goes on top of the
   * column, or (clicking the top face) up to 7 blocks out in the direction
   * the player faces, past the scaffolding already there. Elsewhere it needs a
   * distance below 7 where it goes. It does not need to survive (mustSurvive
   * is false): one placed at distance 7 falls on its first tick.
   */
  placeScaffolding(block, pos, face, look, sneaking = false) {
    const R = this.registry, level = this.level;
    const clicked = level.getBlockState(pos);
    let target = null;
    if (!block.is(clicked)) {
      if (!(R.canBeReplaced(clicked) && !R.isAir(clicked))) pos = pos.relative(face);
      if (!R.canBeReplaced(level.getBlockState(pos)) || !level.isInValidBounds(pos)) return null;
      if (ScaffoldingBlock.getDistance(level, pos) === STABILITY_MAX_DISTANCE) return null;
      target = pos;
    } else {
      // sneaking: out along the clicked face; otherwise up, or the way the player faces when clicking the top
      const direction = sneaking ? face : face === UP ? horizontalDirection(look ?? [0, 0, 1]) : UP;
      let horizontalDistance = 0;
      let p = pos.relative(direction);
      while (horizontalDistance < 7) {
        if (!level.isInValidBounds(p)) break;
        const s = level.getBlockState(p);
        if (!block.is(s)) {
          if (R.canBeReplaced(s)) target = p;
          break;
        }
        p = p.relative(direction);
        if (direction.isHorizontal()) horizontalDistance++;
      }
      if (!target) return null;
    }
    return this.place(target.x, target.y, target.z, block.defaultBlockState()) ? { x: target.x, y: target.y, z: target.z } : null;
  }

  /** The item a block drops/picks as (pick block), or null. */
  itemForBlock(x, y, z) {
    const block = this.level.blockOf(this.getState(x, y, z));
    if (!this.blockItems) {
      this.blockItems = new Map();
      for (const it of this.registry.items.values()) if (it.block && !this.blockItems.has(it.block)) this.blockItems.set(it.block, it.name);
      // wall variants pick as their standing item
      for (const b of this.registry.blocks) {
        if (!this.blockItems.has(b) && b.name.includes('_wall_')) {
          const standing = this.registry.byName.get(b.name.replace('_wall_', '_'));
          if (standing && this.blockItems.has(standing)) this.blockItems.set(b, this.blockItems.get(standing));
        }
      }
      this.blockItems.set(this.registry.block('redstone_wire'), 'minecraft:redstone');
    }
    return this.blockItems.get(block) ?? null;
  }

  /** The first minecart touching the block cell (x, y, z), or null. */
  minecartAt(x, y, z) {
    return this.level.getEntitiesOfClass('AbstractMinecart', new AABB(x, y, z, x + 1, y + 1, z + 1))[0] ?? null;
  }

  /** Break a block (Level.destroyBlock). A minecart in the cell is broken first (it would drop as an item). */
  destroy(x, y, z, onPickUp = null) {
    const cart = this.minecartAt(x, y, z);
    if (cart) { cart.discard(); return true; }
    const pos = new BlockPos(x, y, z);
    const state = this.level.getBlockState(pos);
    const block = this.level.blockOf(state);
    // Simulator: a shulker box with items goes to the player as an item that keeps
    // its contents (onPickUp(slot) returns how many did not fit; those drop).
    let pickup = null;
    if (onPickUp && block.isA('ShulkerBoxBlock')) pickup = this.shulkerBoxItem(pos);
    block.playerWillDestroy?.(this.level, pos, state);
    const destroyed = this.level.destroyBlock(pos, true);
    if (destroyed && pickup) {
      const left = onPickUp(slotView(pickup));
      if (left > 0) dropItemStack(this.level, x, y, z, pickup);
    }
    return destroyed;
  }

  /**
   * The item a shulker box block becomes, with its contents in the
   * minecraft:container component ([{ slot, item }]), or null when it is
   * empty. The block entity is emptied.
   */
  shulkerBoxItem(pos) {
    const be = this.level.getBlockEntity(pos);
    if (!be?.items || be.isEmpty()) return null;
    const item = this.itemForBlock(pos.x, pos.y, pos.z);
    if (!item) return null;
    const container = [];
    be.items.forEach((s, slot) => { if (!s.isEmpty()) container.push({ slot, item: s.toNbt() }); });
    be.items = be.items.map(() => ItemStack.EMPTY);
    return new ItemStack(this.registry.items.get(item), 1, { 'minecraft:container': container });
  }

  /**
   * Player right-click without an item. Runs between ticks like vanilla player
   * input; if a tick is being stepped, it waits until that tick finishes.
   * `look` is the player's look vector (fence gates open away from the player);
   * `face` the clicked face and `click` the clicked point in world coordinates
   * (bells check where they were hit). All optional.
   * @returns {boolean} whether the block reacted
   */
  use(x, y, z, look = null, face = null, click = null) {
    if (this.current) {
      this.pendingActions.push(() => this.use(x, y, z, look, face, click));
      return true;
    }
    const pos = new BlockPos(x, y, z);
    const state = this.level.getBlockState(pos);
    const ctx = look || face ? { look, face, click: click && [click[0] - x, click[1] - y, click[2] - z] } : null;
    return this.level.blockOf(state).useWithoutItem(state, this.level, pos, ctx);
  }

  /** Whether right-clicking this block does something in the engine. */
  isUsable(x, y, z) {
    return this.level.blockOf(this.getState(x, y, z)).useWithoutItem !== Block.prototype.useWithoutItem;
  }

  /** Runs a player action now, or after the tick being stepped (player input is handled between ticks). */
  playerAction(fn) {
    if (this.current) { this.pendingActions.push(fn); return true; }
    return fn();
  }

  // ---- entities the player can click (item frames) ------------------------------------

  entityById(id) {
    for (const e of this.level.entities.all()) if (e.id === id && !e.removed) return e;
    return null;
  }

  /**
   * The nearest item frame along a ray (origin and normalized dir in engine
   * coordinates) closer than maxT: { id, t, type, item, rotation } or null.
   */
  pickEntity(origin, dir, maxT = Infinity) {
    let best = null;
    for (const e of this.level.entities.all()) {
      if (e.removed || !e.isA('ItemFrame')) continue;
      const t = rayBox(origin, dir, e.getBoundingBox());
      if (t !== null && t <= maxT && (!best || t < best.t)) best = { entity: e, t };
    }
    return best && { id: best.entity.id, t: best.t, ...this.entityView(best.entity) };
  }

  entityView(e) {
    const item = e.getItem?.();
    return { type: e.type, item: item && !item.isEmpty() ? slotView(item) : null, rotation: e.getRotation?.() ?? 0 };
  }

  /** Player right-click on an entity holding `stack` ({ id, components } or null): frames take the item or rotate it. */
  interactEntity(id, stack = null) {
    return this.playerAction(() => {
      const e = this.entityById(id);
      return !!e?.interact?.(stack ? this.makeStack({ ...stack, count: 1 }) : ItemStack.EMPTY);
    });
  }

  /** Player left-click on an entity (creative): a frame loses its item, an empty frame breaks. */
  attackEntity(id) {
    return this.playerAction(() => !!this.entityById(id)?.attackByPlayer?.());
  }

  /** Middle click on an entity: the item it picks as (slot view), or null. */
  entityPickResult(id) {
    const s = this.entityById(id)?.getPickResult?.();
    return s && !s.isEmpty() ? slotView(s) : null;
  }

  // ---- lecterns ------------------------------------------------------------------------

  lecternAt(x, y, z) {
    const be = this.level.blockEntityAt(x, y, z);
    return be instanceof LecternBlockEntity ? be : null;
  }

  /** { book, page, pageCount, signal } of a lectern holding a book, else null. */
  getLectern(x, y, z) {
    const be = this.lecternAt(x, y, z);
    if (!be || be.getBook().isEmpty()) return null;
    const state = this.getState(x, y, z);
    return {
      book: slotView(be.getBook()), page: be.getPage(), pageCount: be.pageCount,
      signal: this.level.blockOf(state).getAnalogOutputSignal(state, this.level, be.pos),
    };
  }

  /** LecternMenu page buttons: turn to a page (clamped; a change pulses the lectern). */
  setLecternPage(x, y, z, page) {
    return this.playerAction(() => {
      const be = this.lecternAt(x, y, z);
      if (!be) return false;
      be.setPage(page);
      return true;
    });
  }

  /** LecternMenu "take book": the book's slot view (for the player's inventory), or null. */
  takeLecternBook(x, y, z) {
    if (this.current) this.tick(); // finish the stepped tick first: the book is needed now
    const be = this.lecternAt(x, y, z);
    if (!be || be.getBook().isEmpty()) return null;
    return slotView(be.removeBook());
  }

  /**
   * Puts a book and quill with `pages` empty pages on the lectern, replacing
   * the book there (as if the player took it, wrote it and put it back).
   */
  putLecternBook(x, y, z, pages) {
    return this.playerAction(() => {
      const be = this.lecternAt(x, y, z);
      if (!be) return false;
      if (!be.getBook().isEmpty()) be.removeBook();
      const n = Math.max(0, Math.min(100, Math.floor(pages)));
      const content = { pages: Array.from({ length: n }, () => ({ raw: '' })) };
      const book = this.makeStack({ id: 'minecraft:writable_book', count: 1, components: { 'minecraft:writable_book_content': content } });
      return LecternBlock.tryPlaceBook(this.level, be.pos, this.level.getBlockState(be.pos), book);
    });
  }

  // ---- containers & items ------------------------------------------------------

  /** Every item: [{ name, maxStackSize }]. */
  itemList() {
    return [...this.registry.items.values()].filter(i => i.name !== 'minecraft:air').map(i => ({ name: i.name, maxStackSize: i.maxStackSize }));
  }

  /** The container block entity at a position (single chest half for chests), else a container minecart there, or null. */
  containerAt(x, y, z) {
    const pos = new BlockPos(x, y, z);
    const be = this.level.getBlockEntity(pos);
    if (be?.isContainer?.()) {
      // a double chest opens as one 54-slot container (ChestBlock.getContainer)
      const state = this.level.getBlockState(pos), block = this.level.blockOf(state);
      if (block.isA('ChestBlock')) return block.getContainer(state, this.level, pos, true) ?? be;
      return be;
    }
    const cart = this.minecartAt(x, y, z);
    return cart?.isContainer?.() ? cart : null;
  }

  /** { title, size, slots: [{ id, count, max } | null] } for the UI, or null. */
  getContainer(x, y, z) {
    const c = this.containerAt(x, y, z);
    if (!c) return null;
    const out = {
      title: c.title,
      size: c.getContainerSize(),
      slots: c.items.map(s => (s.isEmpty() ? null : slotView(s))),
    };
    if (c.isSlotDisabled) out.disabled = c.items.map((_, i) => c.isSlotDisabled(i));
    return out;
  }

  /** Crafter: disable an empty slot or enable a disabled one (like clicking it in the crafter screen). */
  toggleContainerSlot(x, y, z, slot) {
    const c = this.containerAt(x, y, z);
    if (!c?.setSlotState) return false;
    c.setSlotState(slot, c.isSlotDisabled(slot));
    return true;
  }

  /** Sets one slot like a player would (comparators are notified). stack: { id, count } or null. */
  setContainerSlot(x, y, z, slot, stack) {
    const c = this.containerAt(x, y, z);
    if (!c || slot < 0 || slot >= c.getContainerSize()) return false;
    c.setItem(slot, this.makeStack(stack));
    c.setChanged();
    return true;
  }

  /** Adds items into the first slots that fit; returns how many did not fit. */
  addToContainer(x, y, z, stack) {
    const c = this.containerAt(x, y, z);
    if (!c) return stack?.count ?? 0;
    let rest = this.makeStack(stack);
    for (let i = 0; i < c.getContainerSize() && !rest.isEmpty(); i++) {
      const cur = c.getItem(i);
      const max = c.getMaxStackSize(rest);
      if (cur.isEmpty()) {
        const n = Math.min(rest.getCount(), max);
        c.setItem(i, rest.split(n));
      } else if (ItemStack.isSameItemSameComponents(cur, rest) && cur.getCount() < max) {
        const n = Math.min(rest.getCount(), max - cur.getCount());
        cur.grow(n);
        rest.shrink(n);
      }
    }
    c.setChanged();
    return rest.getCount();
  }

  clearContainer(x, y, z) {
    const c = this.containerAt(x, y, z);
    if (!c) return false;
    if (c.setTheItem) c.setTheItem(ItemStack.EMPTY); // single-item containers (jukebox: stops the song)
    else for (const part of c.container1 ? [c.container1, c.container2] : [c]) part.items.fill(ItemStack.EMPTY);
    c.setChanged();
    return true;
  }

  makeStack(stack) {
    if (!stack || !stack.count) return ItemStack.EMPTY;
    const id = stack.id.includes(':') ? stack.id : 'minecraft:' + stack.id;
    const item = this.registry.items.get(id);
    if (!item) throw new Error(`unknown item ${stack.id}`);
    return new ItemStack(item, stack.count, stack.components ? structuredClone(stack.components) : null);
  }

  // ---- ticking --------------------------------------------------------------------

  /**
   * One game tick as a generator, in ServerLevel.tick order. Yields
   * { phase, pos?, block?, … } after each phase and each tick/event it runs.
   */
  *tickSteps() {
    const L = this.level;
    L.handlingTick = true;
    L.gameTime++; // ServerLevel.tickTime runs before the scheduled ticks
    if (L.daylightCycle) L.dayTime++;
    yield { phase: 'start', time: L.gameTime };

    L.blockTicks.collect(L.gameTime, 65536);
    let t;
    while ((t = L.blockTicks.runNext((pos, block) => this.tickBlock(pos, block)))) {
      yield { phase: 'blockTick', pos: t.pos, block: t.type.name, priority: t.priority };
    }
    L.blockTicks.cleanup();

    yield { phase: 'blockTicksDone' };

    L.fluidTicks.collect(L.gameTime, 65536);
    while ((t = L.fluidTicks.runNext((pos, fluid) => L.tickFluid(pos, fluid)))) {
      yield { phase: 'fluidTick', pos: t.pos, fluid: t.type.name };
    }
    L.fluidTicks.cleanup();
    // Raids and spawning are not simulated.
    yield { phase: 'fluidTicksDone' };

    L.tickRandomBlocks(); // chunkSource.tick -> tickChunks
    yield { phase: 'randomTicksDone' };

    let e;
    while ((e = L.runNextBlockEvent())) {
      yield { phase: 'blockEvent', pos: e.pos, block: e.block.name, b0: e.b0, b1: e.b1 };
    }
    L.handlingTick = false; // ServerLevel.tick: cleared right after the block events
    yield { phase: 'blockEventsDone' };

    L.tickEntities();
    yield { phase: 'entitiesDone' };

    L.tickBlockEntities();
    yield { phase: 'blockEntitiesDone' };
  }

  tickBlock(pos, block) {
    const state = this.level.getBlockState(pos);
    if (block.is(state)) block.tick(state, this.level, pos);
  }

  /** Runs one full game tick (finishing a partially stepped tick first). */
  tick() {
    if (this.current) {
      while (!this.current.next().done);
      this._endTick();
      return;
    }
    const gen = this.tickSteps();
    while (!gen.next().done);
    this._runPendingActions();
  }

  ticks(n) {
    for (let i = 0; i < n; i++) this.tick();
  }

  /**
   * Advances to the next step (phase boundary, scheduled tick or block event).
   * Starts a new game tick when none is in progress.
   * @returns the step info, or { phase: 'end', time } when the tick finished
   */
  step() {
    if (!this.current) this.current = this.tickSteps();
    const r = this.current.next();
    if (r.done) {
      this._endTick();
      return { phase: 'end', time: this.level.gameTime };
    }
    return r.value;
  }

  _endTick() {
    this.current = null;
    this._runPendingActions();
  }

  _runPendingActions() {
    const actions = this.pendingActions;
    this.pendingActions = [];
    for (const a of actions) a();
  }

  // ---- change feed ------------------------------------------------------------------

  /** [{ pos, oldState, state }] for every block whose state changed since the last call. */
  drainChanges() { return this.level.drainChanges(); }

  /** Pending scheduled ticks in execution order. */
  pendingTicks() {
    const L = this.level;
    return [
      ...L.blockTicks.pending().map(t => ({ pos: t.pos, block: t.type.name, inTicks: t.triggerTick - L.gameTime, priority: t.priority })),
      ...L.fluidTicks.pending().map(t => ({ pos: t.pos, fluid: t.type.name, inTicks: t.triggerTick - L.gameTime, priority: t.priority })),
    ];
  }
}
