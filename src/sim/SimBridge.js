// Connects the redstone engine (src/eng, DOM-free) to the viewer.
//
// The engine owns the simulated world. After every batch of ticks the bridge
// copies the changed blocks into the renderer's StructureBuilder and marks the
// affected render chunks for rebuilding, then asks the camera for a redraw.

import { Engine } from '../eng/Engine.js';
import { loadFromStructureBuilder, loadRegionExtras } from '../eng/io/litematic.js';
import { PistonMovingBlockEntity } from '../eng/blockentity/PistonMovingBlockEntity.js';
import { DaylightDetectorBlockEntity } from '../eng/blocks/MiscRedstoneBlocks.js';
import { PrimedTnt } from '../eng/entity/PrimedTnt.js';
import {
  minecartMesh, minecartContentsMatrix, itemSpriteMesh, itemBlockMatrix,
  itemFrameMatrix, itemFrameModelMatrix, framedItemMatrix, spriteMesh,
} from './EntityModels.js';

const num = tag => Number(tag?.value ?? tag);

/** World position of a litematic region's minimum corner (negative sizes grow toward -axis). */
function regionOrigin(region) {
  const size = region.get('Size'), pos = region.get('Position');
  const o = [];
  for (const axis of ['x', 'y', 'z']) {
    const s = num(size.get(axis)), p = num(pos.get(axis));
    o.push(p + (s >= 0 ? 0 : s + 1));
  }
  return o;
}

let enginePromise = null;
/** Loads the engine data once per page; each structure gets a fresh Engine on the same registry. */
async function newEngine() {
  enginePromise ??= Engine.load();
  const base = await enginePromise;
  return new Engine(base.registry);
}

export class SimBridge {
  /**
   * @param {import('../structure.js').StructureBuilder} builder
   * @param {any} regions deepslate NbtCompound of the litematic's Regions (or null)
   * @param {any} renderer FastStructureRenderer
   * @param {() => void} redraw
   */
  static async create(builder, regions, renderer, redraw, offset = [0, 0, 0]) {
    const engine = await newEngine();
    // Simulated world position = schematic position + offset (the Litematica
    // placement origin). Dust update order depends on absolute coordinates.
    const [ox, oy, oz] = offset;
    loadFromStructureBuilder(engine, builder, offset);
    let blockEntities = 0, ticks = 0, entities = 0;
    if (regions) {
      for (const name of regions.keys()) {
        const region = regions.get(name);
        try {
          const [rx, ry, rz] = regionOrigin(region);
          const r = loadRegionExtras(engine, region, [rx + ox, ry + oy, rz + oz]);
          blockEntities += r.blockEntities;
          ticks += r.ticks;
          entities += r.entities ?? 0;
        } catch (e) {
          console.warn(`[sim] could not read tile entities / ticks of region ${name}`, e);
        }
      }
    }
    engine.drainChanges(); // loading is not a change
    const bridge = new SimBridge(engine, builder, renderer, redraw, offset);
    // B36 blocks saved mid-move: hide the static cell, draw the moving block.
    const b36 = [];
    for (const be of engine.level.blockEntitiesOf(PistonMovingBlockEntity)) {
      builder.setBlockAt(be.pos.x - ox, be.pos.y - oy, be.pos.z - oz, 0);
      b36.push([be.pos.x - ox, be.pos.y - oy, be.pos.z - oz]);
    }
    if (b36.length) renderer.invalidateBlocks(b36);
    bridge.updateMovingBlocks();
    bridge.loadInfo = { blockEntities, ticks, entities, unknown: [...engine.unknownBlocks.entries()] };
    bridge._daylight = bridge.hasDaylightDetector();
    return bridge;
  }

  constructor(engine, builder, renderer, redraw, offset = [0, 0, 0]) {
    this.engine = engine;
    /** engine coordinates = builder coordinates + offset */
    this.offset = offset;
    this.builder = builder;
    this.renderer = renderer;
    this.redraw = redraw;
    this.tps = 20;
    this.playing = false;
    this.lastStep = null;
    this.onStatus = null;
    this._raf = null;
    this._acc = 0;
    this._last = 0;
    /** engine state id -> builder palette index */
    this.paletteOf = new Map();
    this.movingCount = 0;
  }

  // ---- controls ---------------------------------------------------------------

  play() {
    if (this.playing) return;
    this.playing = true;
    this._acc = 0;
    this._last = performance.now();
    const frame = now => {
      if (!this.playing) return;
      this._acc += (now - this._last) * this.tps / 1000;
      this._last = now;
      const start = performance.now();
      let n = 0;
      // Run the ticks that are due, within a time budget so the page stays responsive.
      while (this._acc >= 1 && performance.now() - start < 12) {
        this.engine.tick();
        this._acc -= 1;
        n++;
      }
      if (this._acc > 5) this._acc = 0; // fell behind: drop instead of spiralling
      if (n) { this.lastStep = null; this.sync(); }
      else if (this.movingCount) { this.updateMovingBlocks(); this.redraw(); } // smooth piston motion between ticks
      this._raf = requestAnimationFrame(frame);
    };
    this._raf = requestAnimationFrame(frame);
    this.status();
  }

  pause() {
    this.playing = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
    this.status();
  }

  setTps(tps) {
    this.tps = Math.max(0.5, Math.min(1000, tps));
    this.status();
  }

  /** One full game tick. */
  stepTick() {
    this.engine.tick();
    this.lastStep = null;
    this.sync();
  }

  /** One microstep: a phase boundary, one scheduled tick or one block event. */
  stepMicro() {
    this.lastStep = this.engine.step();
    this.sync();
    return this.lastStep;
  }

  /**
   * Player click on a block (viewer/builder coordinates); look = view direction,
   * face = clicked Direction, click = clicked point (viewer coords).
   */
  use(x, y, z, look = null, face = null, click = null) {
    const [ox, oy, oz] = this.offset;
    const engineClick = click && [click[0] + ox, click[1] + oy, click[2] + oz];
    const ok = this.engine.use(x + ox, y + oy, z + oz, look, face, engineClick);
    this.sync();
    return ok;
  }

  // Containers (viewer coordinates). Edits act like a player changing the
  // inventory: comparators next to the container are notified.
  _e(x, y, z) { const [ox, oy, oz] = this.offset; return [x + ox, y + oy, z + oz]; }
  isContainer(x, y, z) { return !!this.engine.containerAt(...this._e(x, y, z)); }
  getContainer(x, y, z) { return this.engine.getContainer(...this._e(x, y, z)); }
  setContainerSlot(x, y, z, slot, stack) { const r = this.engine.setContainerSlot(...this._e(x, y, z), slot, stack); this.sync(); return r; }
  addToContainer(x, y, z, stack) { const r = this.engine.addToContainer(...this._e(x, y, z), stack); this.sync(); return r; }
  toggleContainerSlot(x, y, z, slot) { const r = this.engine.toggleContainerSlot(...this._e(x, y, z), slot); this.sync(); return r; }
  clearContainer(x, y, z) { const r = this.engine.clearContainer(...this._e(x, y, z)); this.sync(); return r; }

  /**
   * Player places an item against `face` of the block at viewer coords; `click`
   * is the clicked point in viewer coords. Returns viewer coords or null.
   */
  placeItem(x, y, z, face, itemId, look, click = null, opts = {}) {
    const [ox, oy, oz] = this.offset;
    const engineClick = click && [click[0] + ox, click[1] + oy, click[2] + oz];
    const at = this.engine.placeItem(x + ox, y + oy, z + oz, face, itemId, look, engineClick, opts);
    this.sync();
    return at && [at.x - ox, at.y - oy, at.z - oz];
  }

  /**
   * The block a right-click would place (viewer coords), for the ghost
   * preview: { pos: [x, y, z], p } with p a builder palette index, or null.
   */
  previewPlacement(x, y, z, face, itemId, look, click = null, opts = {}) {
    const [ox, oy, oz] = this.offset;
    const engineClick = click && [click[0] + ox, click[1] + oy, click[2] + oz];
    const r = this.engine.previewPlacement(x + ox, y + oy, z + oz, face, itemId, look, engineClick, opts);
    if (!r) return null;
    const p = this.paletteIndex(r.state);
    return p ? { pos: [r.x - ox, r.y - oy, r.z - oz], p } : null;
  }

  /** Player breaks a block (viewer coords). */
  /** onPickUp(slot): a broken shulker box with items, for the player's inventory; returns what did not fit. */
  destroy(x, y, z, onPickUp = null) {
    const r = this.engine.destroy(...this._e(x, y, z), onPickUp);
    this.sync();
    return r;
  }

  itemForBlock(x, y, z) { return this.engine.itemForBlock(...this._e(x, y, z)); }

  // Entities the player clicks (item frames). Ray origin in viewer coords.
  /** The nearest item frame along the ray within maxT: { id, t, type, item, rotation } or null. */
  pickEntity(origin, dir, maxT = Infinity) { return this.engine.pickEntity(this._e(...origin), dir, maxT); }
  /** Right-click with the held stack ({ id, components } or null). */
  interactEntity(id, stack) { const r = this.engine.interactEntity(id, stack); this.sync(); return r; }
  /** Left-click (creative): the frame's item comes out, or an empty frame breaks. */
  attackEntity(id) { const r = this.engine.attackEntity(id); this.sync(); return r; }
  entityPickResult(id) { return this.engine.entityPickResult(id); }

  // Lecterns (viewer coords).
  getLectern(x, y, z) { return this.engine.getLectern(...this._e(x, y, z)); }
  setLecternPage(x, y, z, page) { const r = this.engine.setLecternPage(...this._e(x, y, z), page); this.sync(); return r; }
  takeLecternBook(x, y, z) { const r = this.engine.takeLecternBook(...this._e(x, y, z)); this.sync(); return r; }
  putLecternBook(x, y, z, pages) { const r = this.engine.putLecternBook(...this._e(x, y, z), pages); this.sync(); return r; }

  /** Outline boxes of the block at viewer coords (BlockState.getShape: what a click can hit). */
  outlineAt(x, y, z) {
    const [ex, ey, ez] = this._e(x, y, z);
    return this.engine.registry.getOutlineBoxes(this.engine.getState(ex, ey, ez));
  }

  /** Whether the world has a daylight detector (the viewer then shows a time-of-day control). */
  hasDaylightDetector() {
    return this.engine.level.blockEntitiesOf(DaylightDetectorBlockEntity).length > 0;
  }

  /** Time of day (0-23999, 6000 = noon) and whether it advances while playing. */
  get dayTime() { return this.engine.level.dayTime; }
  setDayTime(t, cycle = this.engine.level.daylightCycle) {
    const level = this.engine.level;
    level.dayTime = ((Math.round(t) % 24000) + 24000) % 24000;
    level.daylightCycle = cycle;
    this.status();
  }

  isUsable(x, y, z) {
    const [ox, oy, oz] = this.offset;
    return this.engine.isUsable(x + ox, y + oy, z + oz);
  }

  dispose() {
    this.pause();
    this.onStatus = null;
    this.renderer.setDynamicBlocks([]);
  }

  // ---- syncing -----------------------------------------------------------------

  /**
   * How a dropped item is drawn: { uv } for a flat item (its item model's
   * layer0 texture), { state } for a block item (the block at 1/4 size), or
   * null when there is nothing to draw. Cached per item.
   */
  itemLook(stack) {
    const item = stack.item;
    if (!item) return null;
    this.itemLooks ??= new Map();
    if (this.itemLooks.has(item)) return this.itemLooks.get(item);
    let look = null;
    const res = this.renderer.mesher?.resources;
    const model = res?.getBlockModel?.('minecraft:item/' + item.name.replace('minecraft:', ''));
    let layer0 = model?.textures?.layer0;
    if (typeof layer0 === 'string' && !layer0.startsWith('#')) {
      if (!layer0.includes(':')) layer0 = 'minecraft:' + layer0;
      const uv = res.getTextureUV(layer0);
      if (uv) look = { uv };
    }
    if (!look && item.block) look = { state: item.block.defaultBlockState() };
    if (!res) return look; // resources not loaded yet: do not cache
    this.itemLooks.set(item, look);
    return look;
  }

  paletteIndex(state) {
    let p = this.paletteOf.get(state);
    if (p === undefined) {
      const R = this.engine.registry;
      // B36 cells stay empty: the moved block is drawn by updateMovingBlocks.
      p = R.isAir(state) || this.engine.level.MOVING_PISTON.is(state) ? 0 : this.builder.internState(R.stateToNbt(state));
      this.paletteOf.set(state, p);
    }
    return p;
  }

  /** Fraction of the way to the next tick, for interpolating piston motion. */
  partialTick() {
    return this.playing ? Math.min(1, Math.max(0, this._acc)) : 1;
  }

  /**
   * Draws blocks moved by pistons at their interpolated positions, following
   * vanilla's PistonHeadRenderer: a retracting piston shows its base
   * (extended) in place and the head sliding back.
   */
  updateMovingBlocks() {
    const level = this.engine.level, R = this.engine.registry;
    const a = this.partialTick();
    const view = this.renderer.mainView;
    const out = [];
    const [ox, oy, oz] = this.offset;
    const add = (state, x, y, z) => {
      x -= ox; y -= oy; z -= oz;
      if (y + 0.5 < view.lo || y - 0.5 > view.hi) return;
      out.push({ p: this.paletteIndex(state), x, y, z });
    };
    const head = R.block('piston_head');
    for (const be of level.blockEntitiesOf(PistonMovingBlockEntity)) {
      if (be.removed) continue;
      const [dx, dy, dz] = be.getOffset(a);
      const { x, y, z } = be.pos;
      const moved = be.movedState;
      const movedBlock = level.blockOf(moved);
      const progress = be.getProgress(a);
      if (be.isSourcePiston && head.is(moved)) {
        add(R.setValue(moved, 'short', progress <= 0.5), x + dx, y + dy, z + dz);
      } else if (be.isSourcePiston && !be.extending && movedBlock.isA('PistonBaseBlock')) {
        let h = R.setValue(head.defaultBlockState(), 'facing', R.getValue(moved, 'facing'));
        h = R.setValue(h, 'type', movedBlock.name === 'minecraft:sticky_piston' ? 'sticky' : 'normal');
        h = R.setValue(h, 'short', progress >= 0.5);
        add(h, x + dx, y + dy, z + dz);
        add(R.setValue(moved, 'extended', true), x, y, z);
      } else {
        add(moved, x + dx, y + dy, z + dz);
      }
    }
    // Entities. Primed TNT: a TNT block, white every other 5 ticks (the fuse flash).
    // Minecarts: their block (chest, hopper, TNT, furnace) or a thin plate for an empty cart.
    const tnt = this.engine.state('tnt'), flash = this.engine.state('white_concrete');
    const cartFloor = this.engine.state('iron_trapdoor[half=bottom,open=false,facing=north]');
    const display = new Map();
    let still = 0; // entries that never move (item frames)
    for (const e of level.entities.all()) {
      if (e.removed) continue;
      const ex = e.xo + (e.x - e.xo) * a, ey = e.yo + (e.y - e.yo) * a, ez = e.zo + (e.z - e.zo) * a;
      if (e.isA('FallingBlockEntity')) {
        add(e.blockState, ex - 0.5, ey, ez - 0.5);
      } else if (e.isA('ItemEntity')) {
        // ItemEntityRenderer: bobs (sin((age + partial) / 10 + bobOffs) * 0.1 + 0.1) and spins ((age + partial) / 20 + bobOffs)
        if (ey + 0.5 < view.lo || ey > view.hi) continue;
        const look = this.itemLook(e.getItem());
        if (!look) continue;
        const age = e.age + a;
        const bob = Math.sin(age / 10 + e.bobOffs) * 0.1 + 0.1;
        const spin = age / 20 + e.bobOffs;
        const wx = ex - ox, wy = ey - oy + bob, wz = ez - oz;
        if (look.uv) out.push({ mesh: itemSpriteMesh(look.uv, wx, wy, wz, spin) });
        else out.push({ p: this.paletteIndex(look.state), matrix: itemBlockMatrix(wx, wy, wz, spin) });
      } else if (e.isA('ItemFrame')) {
        // ItemFrameRenderer: the frame model (block/item_frame, or the map variant) and the item, half size
        const { x, y, z } = e.pos;
        if (y < view.lo || y > view.hi) continue;
        const frame = itemFrameMatrix(x - ox, y - oy, z - oz, e.getDirection().name);
        if (!e.invisible) {
          const map = e.hasFramedMap() ? 'true' : 'false';
          const p = this.builder.internState({ Name: e.type, Properties: { map } });
          out.push({ p, matrix: itemFrameModelMatrix(frame) });
          still++;
        }
        const look = e.getItem().isEmpty() ? null : this.itemLook(e.getItem());
        if (look?.uv) out.push({ mesh: spriteMesh(look.uv, framedItemMatrix(frame, e.getRotation(), false)) });
        else if (look) out.push({ p: this.paletteIndex(look.state), matrix: framedItemMatrix(frame, e.getRotation(), true) });
        if (look) still++;
      } else if (e instanceof PrimedTnt) {
        add(Math.floor(e.fuse / 5) % 2 === 0 ? flash : tnt, ex - 0.5, ey, ez - 0.5);
      } else if (e.isA('AbstractMinecart')) {
        const block = e.getDisplayBlock();
        let state = null;
        if (block) {
          if (!display.has(block)) display.set(block, this.engine.state(block));
          state = display.get(block);
          if (e.isPrimed?.() && Math.floor(e.fuse / 5) % 2 === 0) state = flash;
        }
        const tex = this.renderer.mesher?.resources?.getEntityTexture?.('minecart');
        if (!tex) { add(state ?? cartFloor, ex - 0.5, ey, ez - 0.5); continue; } // texture not loaded: stand-in
        if (ey + 0.5 < view.lo || ey - 0.5 > view.hi) continue;
        // yaw interpolated the short way round, like the renderer's rotLerp
        const yaw = e.yRotO + (((e.yRot - e.yRotO) % 360 + 540) % 360 - 180) * a;
        const wx = ex - ox, wy = ey - oy, wz = ez - oz;
        out.push({ mesh: minecartMesh(tex, wx, wy, wz, yaw) });
        if (state) out.push({ p: this.paletteIndex(state), matrix: minecartContentsMatrix(wx, wy, wz, yaw, e.getDisplayOffset()) });
      }
    }
    this.movingCount = out.length - still;
    if (out.length || this._hadMoving) this.renderer.setDynamicBlocks(out);
    this._hadMoving = out.length > 0;
  }

  /** Copies engine changes into the builder and re-meshes what they touch. */
  sync() {
    const changes = this.engine.drainChanges();
    if (changes.length) {
      const positions = [];
      const [ox, oy, oz] = this.offset;
      for (const { pos, state } of changes) {
        const x = pos.x - ox, y = pos.y - oy, z = pos.z - oz;
        this.builder.setBlockAt(x, y, z, this.paletteIndex(state));
        positions.push([x, y, z]);
      }
      this.renderer.invalidateBlocks(positions);
      this._daylight = this.hasDaylightDetector();
    }
    const hadEntities = this._hadMoving;
    this.updateMovingBlocks();
    // entities drawn before or now (e.g. a frame just got its item or broke) need a redraw too
    if (changes.length || this.movingCount || this._hadMoving || hadEntities) this.redraw();
    this.status();
    return changes.length;
  }

  status() {
    this.onStatus?.({
      gameTime: this.engine.gameTime,
      playing: this.playing,
      tps: this.tps,
      midTick: this.engine.midTick,
      lastStep: this.lastStep,
      pendingTicks: this.engine.level.blockTicks.count(),
      dayTime: this.engine.level.dayTime,
      entities: this.engine.level.entities.size,
      daylightCycle: this.engine.level.daylightCycle,
      hasDaylight: !!this._daylight,
    });
  }
}
