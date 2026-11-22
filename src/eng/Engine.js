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
  place(x, y, z, state, { raw = false } = {}) {
    if (typeof state === 'string') state = this.state(state);
    const pos = new BlockPos(x, y, z);
    const level = this.level;
    if (raw) return level.setBlock(pos, state, UPDATE_ALL);
    const block = level.blockOf(state);
    state = block.getStateForPlacement(state, level, pos);
    if (!level.setBlock(pos, state, UPDATE_ALL | UPDATE_IMMEDIATE)) return false;
    const placed = level.getBlockState(pos);
    if (block.is(placed)) block.setPlacedBy(level, pos, placed);
    return true;
  }

  /** Break a block (Level.destroyBlock). */
  destroy(x, y, z) {
    return this.level.destroyBlock(new BlockPos(x, y, z), true);
  }

  /**
   * Player right-click without an item. Runs between ticks like vanilla player
   * input; if a tick is being stepped, it waits until that tick finishes.
   * @returns {boolean} whether the block reacted
   */
  use(x, y, z) {
    if (this.current) {
      this.pendingActions.push(() => this.use(x, y, z));
      return true;
    }
    const pos = new BlockPos(x, y, z);
    const state = this.level.getBlockState(pos);
    return this.level.blockOf(state).useWithoutItem(state, this.level, pos);
  }

  /** Whether right-clicking this block does something in the engine. */
  isUsable(x, y, z) {
    return this.level.blockOf(this.getState(x, y, z)).useWithoutItem !== Block.prototype.useWithoutItem;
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
    yield { phase: 'start', time: L.gameTime };

    L.blockTicks.collect(L.gameTime, 65536);
    let t;
    while ((t = L.blockTicks.runNext((pos, block) => this.tickBlock(pos, block)))) {
      yield { phase: 'blockTick', pos: t.pos, block: t.type.name, priority: t.priority };
    }
    L.blockTicks.cleanup();

    // Fluids, raids, random ticks and spawning are not simulated yet.
    yield { phase: 'blockTicksDone' };

    let e;
    while ((e = L.runNextBlockEvent())) {
      yield { phase: 'blockEvent', pos: e.pos, block: e.block.name, b0: e.b0, b1: e.b1 };
    }
    L.handlingTick = false; // ServerLevel.tick: cleared right after the block events
    yield { phase: 'blockEventsDone' };

    // Entities: not simulated yet.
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
    return this.level.blockTicks.pending().map(t => ({
      pos: t.pos, block: t.type.name, inTicks: t.triggerTick - this.level.gameTime, priority: t.priority,
    }));
  }
}
