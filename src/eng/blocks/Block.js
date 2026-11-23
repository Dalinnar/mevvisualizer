// Port of net.minecraft.world.level.block.Block / BlockBehaviour defaults.
//
// One instance per registered block; it is both the block's identity (what
// vanilla passes around as `Block`) and its behaviour. States are integers;
// every method receives the state explicitly, like vanilla's BlockBehaviour.
//
// Methods keep vanilla names and argument order (minus the unused ones), so
// porting a block is mostly a transliteration of its Java class.

import { DOWN, UP, NORTH, SOUTH, WEST, EAST } from '../core/Direction.js';

/** BlockBehaviour.UPDATE_SHAPE_ORDER */
export const UPDATE_SHAPE_ORDER = Object.freeze([WEST, EAST, NORTH, SOUTH, DOWN, UP]);

// Block.UPDATE_* flags
export const UPDATE_NEIGHBORS = 1;
export const UPDATE_CLIENTS = 2;
export const UPDATE_INVISIBLE = 4;
export const UPDATE_IMMEDIATE = 8;
export const UPDATE_KNOWN_SHAPE = 16;
export const UPDATE_SUPPRESS_DROPS = 32;
export const UPDATE_MOVE_BY_PISTON = 64;
export const UPDATE_SKIP_SHAPE_UPDATE_ON_WIRE = 128;
export const UPDATE_SKIP_BLOCK_ENTITY_SIDEEFFECTS = 256;
export const UPDATE_SKIP_ON_PLACE = 512;
export const UPDATE_ALL = 3;
export const UPDATE_LIMIT = 512;

export class Block {
  /**
   * @param {any} info block definition built by Registry
   * @param {import('../registry/Registry.js').Registry} registry
   */
  constructor(info, registry) {
    Object.assign(this, info);
    this.registry = registry;
  }

  /** The state of this block with every property at its default. */
  defaultBlockState() { return this.defaultStateId; }

  /** Vanilla `state.is(block)`. */
  is(state) { return this.registry.stateToBlock[state] === this.id; }

  /** Vanilla `instanceof SomeBlockClass`, by Java class name. */
  isA(className) { return this.classes.includes(className); }

  // Property access for states of this block (vanilla getValue / setValue).
  get(state, prop) {
    const p = this.propByName.get(prop);
    if (!p) throw new Error(`${this.name} has no property ${prop}`);
    return p.values[Math.floor((state - this.firstState) / p.stride) % p.count];
  }
  with(state, prop, value) {
    const p = this.propByName.get(prop);
    if (!p) throw new Error(`${this.name} has no property ${prop}`);
    const cur = Math.floor((state - this.firstState) / p.stride) % p.count;
    return state + (p.indexOf(value) - cur) * p.stride;
  }

  toString() { return this.name; }

  // ---- BlockBehaviour defaults ---------------------------------------------

  /** @returns {number} new state (or AIR to break) */
  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) { return state; }
  neighborChanged(state, level, pos, block, orientation, movedByPiston) {}
  onPlace(state, level, pos, oldState, movedByPiston) {}
  affectNeighborsAfterRemoval(state, level, pos, movedByPiston) {}
  updateIndirectNeighbourShapes(state, level, pos, updateFlags, updateLimit) {}
  tick(state, level, pos) {}
  /** BlockBehaviour.randomTick (only called for states the game marks as randomly ticking). */
  randomTick(state, level, pos) {}
  /** @returns {boolean} */
  triggerEvent(state, level, pos, b0, b1) { return false; }
  canSurvive(state, level, pos) { return true; }

  /** Unported blocks fall back to the flag dumped from the game. */
  isSignalSource(state) { return this.registry.staticSignalSource(state); }
  shouldRedstoneWireConnectTo(state, level, pos, direction) { return this.isSignalSource(state) && direction != null; }
  getSignal(state, level, pos, direction) { return this.ownSignal(state, level, pos); }
  ownSignal(state, level, pos) { return 0; }
  getDirectSignal(state, level, pos, direction) { return 0; }
  hasAnalogOutputSignal(state) { return this.registry.hasAnalogOutputSignal(state); }
  getAnalogOutputSignal(state, level, pos, direction) { return 0; }
  shouldChangedStateKeepBlockEntity(oldState) { return false; }

  /**
   * BlockBehaviour.onExplosionHit (DESTROY / DESTROY_WITH_DECAY): the block is
   * removed (drops would be item entities, not simulated yet), then wasExploded.
   */
  onExplosionHit(state, level, pos, explosion) {
    if (!level.registry.isAir(state)) {
      level.setBlockAndUpdate(pos, level.AIR);
      this.wasExploded(level, pos, explosion);
    }
  }
  wasExploded(level, pos, explosion) {}

  /** @returns {any|null} a block entity for this block, or null */
  newBlockEntity(pos, state) { return null; }

  /**
   * Player right-click without an item. ctx: { look } (the player's look vector), may be absent.
   * @returns {boolean} whether something happened
   */
  useWithoutItem(state, level, pos, ctx) { return false; }

  /**
   * Player placement. Vanilla derives the state from the click context; here
   * the caller gives the intended state (facing etc.) and blocks fix up the
   * parts that depend on the world (wire connections, lamp lit, repeater lock).
   * `ctx` ({ face, look, click, replacing }) is there when a player placed it
   * (Engine.placeItem). Returning null cancels the placement.
   */
  getStateForPlacement(state, level, pos, ctx) { return state; }
  setPlacedBy(level, pos, state) {}

  // ---- Block statics ------------------------------------------------------

  /** Block.updateFromNeighbourShapes */
  static updateFromNeighbourShapes(state, level, pos) {
    let newState = state;
    for (const direction of UPDATE_SHAPE_ORDER) {
      const neighbourPos = pos.relative(direction);
      newState = level.blockOf(newState).updateShape(newState, level, pos, direction, neighbourPos, level.getBlockState(neighbourPos));
    }
    return newState;
  }

  /** Block.updateOrDestroy */
  static updateOrDestroy(blockState, newState, level, blockPos, updateFlags, updateLimit = UPDATE_LIMIT) {
    if (newState !== blockState) {
      if (level.registry.isAir(newState)) {
        level.destroyBlock(blockPos, (updateFlags & UPDATE_SUPPRESS_DROPS) === 0, null, updateLimit);
      } else {
        level.setBlock(blockPos, newState, updateFlags & ~UPDATE_SUPPRESS_DROPS, updateLimit);
      }
    }
  }

  /** Block.dropResources. Item drops arrive with items/entities (M3/M5). */
  static dropResources(state, level, pos) {
    level.onDrop?.(state, pos);
  }

  /** Block.canSupportCenter */
  static canSupportCenter(level, belowPos, direction) {
    const state = level.getBlockState(belowPos);
    if (direction === DOWN && level.isInTag(state, 'unstable_bottom_center')) return false;
    return level.isFaceSturdy(state, belowPos, direction, 'CENTER');
  }
}
