// Block/state registry built from src/eng/data/blocks.json (generated from the
// real game, see docs/redstone-engine.md §3).
//
// A block state is a plain integer: vanilla's global state id. Within one block
// the ids form a mixed-radix number over the properties (vanilla order, last
// property fastest), so reading or changing a property is arithmetic.

import { directionByName } from '../core/Direction.js';

// Per-state flag bits written by BlockDump.java.
export const F_AIR = 1 << 0;
export const F_CONDUCTOR = 1 << 1;
export const F_SIGNAL_SOURCE = 1 << 2;
export const F_ANALOG = 1 << 3;
export const F_BLOCK_ENTITY = 1 << 4;
export const F_REPLACEABLE = 1 << 5;
export const F_SOLID = 1 << 6;
export const F_COLLISION = 1 << 7;
export const F_LIQUID = 1 << 8;
export const F_FULL_COLLISION = 1 << 9;
export const F_SOLID_RENDER = 1 << 10;
export const F_CAN_OCCLUDE = 1 << 11;
export const F_RANDOM_TICKING = 1 << 12;
export const F_HAS_FLUID = 1 << 13;
export const F_SUFFOCATING = 1 << 14;
export const F_FLUID_SOURCE = 1 << 15;

// Property values become JS values: booleans, integers, Direction objects for
// `facing`, strings for everything else (wire sides, modes, axes, …).
function parseValue(propName, raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+$/.test(raw)) return Number(raw);
  if (propName === 'facing') return directionByName(raw) ?? raw;
  return raw;
}

function valueToString(v) {
  return typeof v === 'object' && v !== null ? v.name : String(v);
}

export class Property {
  constructor(name, rawValues, stride) {
    this.name = name;
    this.raw = rawValues;
    this.values = rawValues.map(r => parseValue(name, r));
    this.count = rawValues.length;
    this.stride = stride;
    this.indexByRaw = new Map(rawValues.map((r, i) => [r, i]));
  }
  indexOf(value) {
    const i = this.indexByRaw.get(valueToString(value));
    if (i === undefined) throw new Error(`invalid value ${valueToString(value)} for property ${this.name}`);
    return i;
  }
}

export class Registry {
  /**
   * @param {any} data parsed blocks.json
   * @param {(def: any, registry: Registry) => any} makeBlock builds the block object
   *   (behaviour instance) for one block definition
   */
  constructor(data, makeBlock) {
    this.version = data.version;
    this.supportTypes = data.supportTypes;
    this.pushReactions = data.pushReactions;
    this.flags = Int32Array.from(data.flags);
    this.sturdy = Int32Array.from(data.sturdy);
    this.pushReaction = Uint8Array.from(data.pushReaction);
    this.hardness = Float32Array.from(data.hardness);
    this.lightEmission = Uint8Array.from(data.lightEmission);
    this.instruments = data.instruments || [];
    this.instrument = Uint8Array.from(data.instrument || []);
    /** collision shape index per state; shapes[i] = flat boxes [minX,minY,minZ,maxX,maxY,maxZ,...] */
    this.collision = Uint16Array.from(data.collision || []);
    /** outline (targeting) shape index per state, into the same shapes table */
    this.outline = Uint16Array.from(data.outline || data.collision || []);
    this.shapes = (data.shapes || [[]]).map(a => Float64Array.from(a));
    this.stateCount = this.flags.length;
    this.stateToBlock = new Uint16Array(this.stateCount);
    /** @type {any[]} */
    this.blocks = [];
    /** @type {Map<string, any>} */
    this.byName = new Map();

    data.blocks.forEach((def, id) => {
      const props = [];
      let stride = 1;
      for (let i = def.properties.length - 1; i >= 0; i--) {
        const [name, ...values] = def.properties[i];
        props[i] = new Property(name, values, stride);
        stride *= values.length;
      }
      const info = {
        id,
        name: def.name,
        classes: def.classes,
        firstState: def.firstState,
        stateCount: def.stateCount,
        defaultStateId: def.defaultState,
        properties: props,
        propByName: new Map(props.map(p => [p.name, p])),
        fields: def.fields || {},
        /** [explosionResistance, friction, speedFactor, jumpFactor, bounceRestitution] */
        physics: def.physics || null,
      };
      this.stateToBlock.fill(id, def.firstState, def.firstState + def.stateCount);
      const block = makeBlock(info, this);
      this.blocks.push(block);
      this.byName.set(def.name, block);
    });

    /** @type {Map<string, Set<number>>} block tag (no namespace) -> block ids */
    this.tags = new Map(Object.entries(data.tags || {}).map(([k, ids]) => [k, new Set(ids)]));

    /** @type {Map<string, {name:string, maxStackSize:number, block:any}>} */
    /** cooking recipes: { smelting|blasting|smoking: { input: [result, count, cookingTime] } } */
    this.cooking = data.cooking ?? { smelting: {}, blasting: {}, smoking: {} };
    this.items = new Map();
    for (const [name, maxStackSize, blockId, extras = {}] of data.items || []) {
      // extras (see scripts/eng/gen-blocks.mjs): compost [weight, total], song
      // [comparatorOutput, lengthInTicks], fuel, brewingFuel (uses), reagent, potionInput, itemTags, maxDamage, damageResistant
      this.items.set(name, {
        name, maxStackSize, block: blockId >= 0 ? this.blocks[blockId] : null,
        compost: extras.compost ?? null,
        song: extras.song ? { comparatorOutput: extras.song[0], lengthInTicks: extras.song[1] } : null,
        /** cooking_fuel: { burnTime: [normal, fast], speed: [normal, fast] } or null */
        fuel: extras.fuel ? { burnTime: [extras.fuel[0], extras.fuel[1]], speed: [extras.fuel[2], extras.fuel[3]] } : null,
        remainder: extras.remainder ?? null,
        brewingFuel: extras.brewingFuel ?? 0,
        reagent: !!extras.reagent,
        potionInput: !!extras.potionInput,
        tags: new Set(extras.itemTags ?? []),
        /** durability (max_damage component), 0 = not damageable */
        maxDamage: extras.maxDamage ?? 0,
        /** damage_resistant: the damage type tag it ignores ('is_explosion', 'is_fire') or null */
        damageResistant: extras.damageResistant ?? null,
      });
    }

    this.AIR = this.byName.get('minecraft:air').defaultStateId;
    this.VOID_AIR = this.byName.get('minecraft:void_air').defaultStateId;
  }

  /** The block (behaviour object) of a state. */
  blockOf(state) {
    return this.blocks[this.stateToBlock[state]];
  }

  block(name) {
    const b = this.byName.get(name.includes(':') ? name : 'minecraft:' + name);
    if (!b) throw new Error(`unknown block ${name}`);
    return b;
  }

  getValue(state, propName) {
    const block = this.blocks[this.stateToBlock[state]];
    const p = block.propByName.get(propName);
    if (!p) throw new Error(`${block.name} has no property ${propName}`);
    return p.values[Math.floor((state - block.firstState) / p.stride) % p.count];
  }

  hasProperty(state, propName) {
    return this.blocks[this.stateToBlock[state]].propByName.has(propName);
  }

  setValue(state, propName, value) {
    const block = this.blocks[this.stateToBlock[state]];
    const p = block.propByName.get(propName);
    if (!p) throw new Error(`${block.name} has no property ${propName}`);
    const cur = Math.floor((state - block.firstState) / p.stride) % p.count;
    return state + (p.indexOf(value) - cur) * p.stride;
  }

  /** BlockState.cycle: next value of a property, wrapping around. */
  cycle(state, propName) {
    const block = this.blocks[this.stateToBlock[state]];
    const p = block.propByName.get(propName);
    const cur = Math.floor((state - block.firstState) / p.stride) % p.count;
    return state + (((cur + 1) % p.count) - cur) * p.stride;
  }

  /** State id from a litematic/NBT palette entry ({Name, Properties}); null if unknown. */
  stateFromNbt(name, properties) {
    const block = this.byName.get(name);
    if (!block) return null;
    let state = block.defaultStateId;
    if (properties) {
      for (const [k, v] of Object.entries(properties)) {
        const p = block.propByName.get(k);
        if (!p) continue;
        const i = p.indexByRaw.get(String(v));
        if (i === undefined) continue;
        const cur = Math.floor((state - block.firstState) / p.stride) % p.count;
        state += (i - cur) * p.stride;
      }
    }
    return state;
  }

  /** { Name, Properties } for a state (Properties null when the block has none). */
  stateToNbt(state) {
    const block = this.blockOf(state);
    if (!block.properties.length) return { Name: block.name, Properties: null };
    const props = {};
    for (const p of block.properties) props[p.name] = p.raw[Math.floor((state - block.firstState) / p.stride) % p.count];
    return { Name: block.name, Properties: props };
  }

  stateToString(state) {
    const { Name, Properties } = this.stateToNbt(state);
    return Properties ? `${Name}[${Object.entries(Properties).map(([k, v]) => `${k}=${v}`).join(',')}]` : Name;
  }

  /** Parses "minecraft:repeater[facing=east,delay=2]" (namespace optional). */
  parseState(str) {
    const m = /^([\w:./-]+)(?:\[(.*)\])?$/.exec(str.trim());
    if (!m) throw new Error(`bad state string ${str}`);
    const name = m[1].includes(':') ? m[1] : 'minecraft:' + m[1];
    const props = {};
    if (m[2]) for (const kv of m[2].split(',')) { const [k, v] = kv.split('='); props[k.trim()] = v.trim(); }
    const s = this.stateFromNbt(name, props);
    if (s === null) throw new Error(`unknown block ${name}`);
    return s;
  }

  /** state.is(BlockTags.X), tag name without namespace (e.g. 'unstable_bottom_center'). */
  isInTag(state, tag) {
    const set = this.tags.get(tag);
    if (!set) throw new Error(`unknown block tag ${tag}`);
    return set.has(this.stateToBlock[state]);
  }

  // --- static per-state data (dumped from the game with an empty world) ---
  isAir(state) { return (this.flags[state] & F_AIR) !== 0; }
  isRedstoneConductor(state) { return (this.flags[state] & F_CONDUCTOR) !== 0; }
  hasBlockEntity(state) { return (this.flags[state] & F_BLOCK_ENTITY) !== 0; }
  hasAnalogOutputSignal(state) { return (this.flags[state] & F_ANALOG) !== 0; }
  canBeReplaced(state) { return (this.flags[state] & F_REPLACEABLE) !== 0; }
  isSolid(state) { return (this.flags[state] & F_SOLID) !== 0; }
  isCollisionShapeFullBlock(state) { return (this.flags[state] & F_FULL_COLLISION) !== 0; }
  isLiquid(state) { return (this.flags[state] & F_LIQUID) !== 0; }
  isSolidRender(state) { return (this.flags[state] & F_SOLID_RENDER) !== 0; }
  isRandomlyTicking(state) { return (this.flags[state] & F_RANDOM_TICKING) !== 0; }
  hasFluid(state) { return (this.flags[state] & F_HAS_FLUID) !== 0; }
  /** FluidState.isSource of the state's fluid (water/lava source, waterlogged blocks) */
  isFluidSource(state) { return (this.flags[state] & F_FLUID_SOURCE) !== 0; }
  /** Static signal-source flag from the dump. Use Block.isSignalSource for the live value. */
  staticSignalSource(state) { return (this.flags[state] & F_SIGNAL_SOURCE) !== 0; }
  /** @param {'FULL'|'CENTER'|'RIGID'} support */
  isFaceSturdy(state, dir, support = 'FULL') {
    const t = support === 'FULL' ? 0 : support === 'CENTER' ? 1 : 2;
    return (this.sturdy[state] & (1 << (dir.ordinal * 3 + t))) !== 0;
  }
  getPistonPushReaction(state) { return this.pushReactions[this.pushReaction[state]]; }
  getDestroySpeed(state) { return this.hardness[state]; }

  /** Collision boxes of a state (block-local, flat Float64Array of 6 numbers per box). */
  getCollisionBoxes(state) { return this.shapes[this.collision[state]] ?? this.shapes[0]; }
  /** Outline boxes of a state (BlockState.getShape: what the player can click), same format. */
  getOutlineBoxes(state) { return this.shapes[this.outline[state]] ?? this.shapes[0]; }

  // Block properties (BlockBehaviour.Properties): [explosionResistance, friction, speedFactor, jumpFactor, bounceRestitution]
  getExplosionResistance(state) { return this.blockOf(state).physics?.[0] ?? 0; }
  getFriction(state) { return this.blockOf(state).physics?.[1] ?? 0.6; }
  getSpeedFactor(state) { return this.blockOf(state).physics?.[2] ?? 1; }
  getJumpFactor(state) { return this.blockOf(state).physics?.[3] ?? 1; }
  getBounceRestitution(state) { return this.blockOf(state).physics?.[4] ?? 0; }
  /** BlockState.instrument(): the note block instrument this block gives. */
  getInstrument(state) { return this.instruments[this.instrument[state]] ?? 'harp'; }
}
