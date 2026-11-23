// Converts the BlockDump output (generated from the real Minecraft server, see
// docs/redstone-engine.md §3) into the compact registry data the engine loads.
//
//   node scripts/eng/gen-blocks.mjs <blockdata.json> [reports/blocks.json] [tags/block dir] [item components dir]
//
// The optional vanilla report is used to verify that state ids follow the
// mixed-radix layout the engine relies on. The tags dir is
// <decompiled>/data/minecraft/tags/block.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [dumpPath, reportPath, tagsDir, itemComponentsDir] = process.argv.slice(2);
if (!dumpPath) {
  console.error('usage: node scripts/eng/gen-blocks.mjs <blockdata.json> [reports/blocks.json] [data/minecraft/tags/block] [reports/minecraft/components/item]');
  process.exit(1);
}

const dump = JSON.parse(readFileSync(dumpPath, 'utf8'));

// Record fields come out of Java as "Type[a=1, b=true, sound=…]": keep the
// simple scalar entries only.
function cleanField(v) {
  if (typeof v !== 'string') return v;
  const m = /^(\w+)\[(.*)\]$/s.exec(v);
  if (!m) return v;
  const out = { $type: m[1] };
  for (const part of m[2].split(/,\s*(?=\w+=)/)) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim(), raw = part.slice(eq + 1).trim();
    if (raw === 'true' || raw === 'false') out[key] = raw === 'true';
    else if (/^-?\d+(\.\d+)?$/.test(raw)) out[key] = Number(raw);
    else if (/^[\w:.-]+$/.test(raw)) out[key] = raw;
  }
  return out;
}

const blocks = dump.blocks.map(b => {
  const first = b.states[0];
  b.states.forEach((s, i) => {
    if (s !== first + i) throw new Error(`non-contiguous states for ${b.name}`);
  });
  const fields = {};
  for (const [k, v] of Object.entries(b.fields)) fields[k.slice(k.indexOf('.') + 1)] = cleanField(v);
  return {
    name: b.name,
    classes: b.classes.filter(c => c !== 'BlockBehaviour'),
    firstState: first,
    stateCount: b.states.length,
    defaultState: b.defaultState,
    properties: b.properties, // [[name, ...values]] in vanilla order
    ...(Object.keys(fields).length ? { fields } : {}),
    // [explosionResistance, friction, speedFactor, jumpFactor, bounceRestitution]
    ...(b.physics ? { physics: b.physics } : {}),
  };
});

if (reportPath) {
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  let bad = 0;
  for (const b of blocks) {
    for (const s of report[b.name].states) {
      let idx = 0;
      for (const [n, ...vals] of b.properties) idx = idx * vals.length + vals.indexOf(s.properties[n]);
      if (b.firstState + idx !== s.id) bad++;
    }
  }
  if (bad) throw new Error(`${bad} states do not follow the mixed-radix layout`);
  console.log('verified state id layout against vanilla report');
}

// Block tags, resolved (nested #tags expanded) to block ids.
const tags = {};
if (tagsDir) {
  const idByName = new Map(blocks.map((b, i) => [b.name, i]));
  const raw = {};
  (function walk(dir, prefix) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name), prefix + e.name + '/');
      else if (e.name.endsWith('.json')) raw[prefix + e.name.slice(0, -5)] = JSON.parse(readFileSync(join(dir, e.name), 'utf8')).values;
    }
  })(tagsDir, '');
  const resolved = new Map();
  const resolveTag = (name, stack = []) => {
    if (resolved.has(name)) return resolved.get(name);
    if (stack.includes(name)) throw new Error(`tag cycle ${stack.join(' > ')}`);
    const set = new Set();
    for (const v of raw[name] || []) {
      const id = typeof v === 'string' ? v : v.id;
      if (id.startsWith('#')) for (const b of resolveTag(id.slice(1).replace(/^minecraft:/, ''), [...stack, name])) set.add(b);
      else if (idByName.has(id)) set.add(idByName.get(id));
    }
    resolved.set(name, set);
    return set;
  };
  for (const name of Object.keys(raw).sort()) tags[name] = [...resolveTag(name)].sort((a, b) => a - b);
  console.log(`resolved ${Object.keys(tags).length} block tags`);
}

// Items: [name, maxStackSize, placed block id or -1, extras?]. Stack sizes and
// components come from the vanilla component report
// (generated/reports/minecraft/components/item); the rest from data/minecraft.
// extras (only the keys that apply):
//   compost: [weight, total]  a layer is added when random.nextInt(total) < weight
//            (weighted_list in context_int_provider/compostable/*), always on an empty composter
//   song: [comparatorOutput, lengthInTicks]  jukebox_playable (jukebox_song/*.json)
//   maxDamage: durability (max_damage); damageResistant: damage type tag it resists (is_explosion, is_fire)
//   fuel: [burnTime, burnTimeFast, speed, speedFast]  minecraft:cooking_fuel, evaluated
//            for a normal furnace and for a fast_cooking block (blast furnace, smoker)
//   remainder: id  crafting remainder (lava bucket -> bucket; from Items.java craftRemainder)
//   brewingFuel: uses   has minecraft:brewing_fuel
//   reagent: 1     a brewing reagent (recipe/brewing/*.json)
//   potionInput: 1 a brewing input (recipe inputs + #brewing_potion_inputs)
//   itemTags: [...] the few item tags the engine reads
const items = [];
const dataDir = tagsDir ? join(tagsDir, '..', '..') : null;
const readData = rel => JSON.parse(readFileSync(join(dataDir, rel), 'utf8'));
const compostCache = new Map();
function compostOf(ref) {
  if (compostCache.has(ref)) return compostCache.get(ref);
  if (!dataDir) throw new Error('compostable providers need the data dir (pass the tags/block dir)');
  const j = readData(join('context_int_provider', ref.replace('minecraft:', '') + '.json'));
  let out;
  if (typeof j === 'number') out = [j > 0 ? 1 : 0, 1];
  else if (j.type === 'minecraft:number_dispatcher' && j.default?.type === 'minecraft:weighted_list') {
    const dist = j.default.distribution;
    if (dist.length !== 2 || dist[0].data !== 1 || dist[1].data !== 0) throw new Error(`unexpected compost distribution in ${ref}`);
    out = [dist[0].weight, dist[0].weight + dist[1].weight];
  } else throw new Error(`unsupported compostable provider ${ref}`);
  compostCache.set(ref, out);
  return out;
}
function intProvider(ref) {
  const j = readData(join('context_int_provider', ref.replace('minecraft:', '') + '.json'));
  if (typeof j !== 'number') throw new Error(`unsupported int provider ${ref}`);
  return j;
}
// ContextIntProvider / ContextFloatProvider: constants, references, div (int
// division) and the block/fast_cooking condition, evaluated for one block kind.
function evalProvider(node, kind, fast) {
  if (typeof node === 'number') return node;
  if (typeof node === 'string') return evalProvider(readData(join(`context_${kind}_provider`, node.replace('minecraft:', '') + '.json')), kind, fast);
  if (node.type === 'minecraft:div') {
    const l = evalProvider(node.left, kind, fast), r = evalProvider(node.right, kind, fast);
    return kind === 'int' ? Math.trunc(l / r) : Math.fround(l / r);
  }
  if (node.type === 'minecraft:conditional') {
    if (node.condition !== 'minecraft:block/fast_cooking') throw new Error(`unsupported condition ${node.condition}`);
    return evalProvider(fast ? node.on_true : node.on_false, kind, fast);
  }
  throw new Error(`unsupported provider ${JSON.stringify(node)}`);
}
// Item.Properties.craftRemainder in Items.java (not a data component).
const CRAFT_REMAINDERS = {
  'minecraft:water_bucket': 'minecraft:bucket', 'minecraft:lava_bucket': 'minecraft:bucket', 'minecraft:milk_bucket': 'minecraft:bucket',
  'minecraft:dragon_breath': 'minecraft:glass_bottle', 'minecraft:honey_bottle': 'minecraft:glass_bottle',
};
function songOf(ref) {
  const j = readData(join('jukebox_song', ref.replace('minecraft:', '') + '.json'));
  // JukeboxSong.lengthInTicks = Mth.ceil(lengthInSeconds * 20.0F)
  return [j.comparator_output, Math.ceil(Math.fround(Math.fround(j.length_in_seconds) * 20))];
}
// Item tags (resolved recursively).
const itemTagCache = new Map();
function itemTag(name) {
  name = name.replace(/^#/, '').replace('minecraft:', '');
  if (itemTagCache.has(name)) return itemTagCache.get(name);
  const set = new Set();
  itemTagCache.set(name, set);
  for (const v of readData(join('tags', 'item', name + '.json')).values) {
    const id = typeof v === 'string' ? v : v.id;
    if (id.startsWith('#')) for (const x of itemTag(id)) set.add(x); else set.add(id);
  }
  return set;
}
const itemsOf = ref => (Array.isArray(ref) ? ref : [ref]).flatMap(r => (r.startsWith('#') ? [...itemTag(r)] : [r]));
const ENGINE_ITEM_TAGS = ['furnace_fuel_bottom_takeable', 'brewing_potion_inputs', 'furnace_minecart_fuel'];
const reagents = new Set(), potionInputs = new Set();
if (dataDir) {
  for (const f of readdirSync(join(dataDir, 'recipe', 'brewing'))) {
    const r = readData(join('recipe', 'brewing', f));
    if (r.type !== 'minecraft:brewing') continue;
    for (const id of itemsOf(r.reagent.item ?? r.reagent)) reagents.add(id);
    for (const id of itemsOf(r.input.item ?? r.input)) potionInputs.add(id);
  }
  for (const id of itemTag('brewing_potion_inputs')) potionInputs.add(id);
  console.log(`brewing: ${reagents.size} reagents, ${potionInputs.size} potion inputs`);
}
if (dump.items) {
  const blockIdByName = new Map(blocks.map((b, i) => [b.name, i]));
  for (const [name, placed] of dump.items) {
    let max = 64;
    const extras = {};
    if (itemComponentsDir) {
      const j = JSON.parse(readFileSync(join(itemComponentsDir, name.replace('minecraft:', '') + '.json'), 'utf8'));
      const c = j.components || j;
      max = c['minecraft:max_stack_size'] ?? 1;
      if (c['minecraft:compostable']) extras.compost = compostOf(c['minecraft:compostable'].layers);
      if (c['minecraft:jukebox_playable']) extras.song = songOf(c['minecraft:jukebox_playable']);
      const fuel = c['minecraft:cooking_fuel'];
      if (fuel) {
        extras.fuel = [
          evalProvider(fuel.burn_time, 'int', false), evalProvider(fuel.burn_time, 'int', true),
          evalProvider(fuel.speed_multiplier ?? 1, 'float', false), evalProvider(fuel.speed_multiplier ?? 1, 'float', true),
        ];
      }
      if (c['minecraft:brewing_fuel']) extras.brewingFuel = intProvider(c['minecraft:brewing_fuel'].uses);
      if (c['minecraft:max_damage'] && !c['minecraft:unbreakable']) extras.maxDamage = c['minecraft:max_damage'];
      if (c['minecraft:damage_resistant']) extras.damageResistant = String(c['minecraft:damage_resistant'].types).replace('#minecraft:', '');
    }
    if (CRAFT_REMAINDERS[name]) extras.remainder = CRAFT_REMAINDERS[name];
    if (reagents.has(name)) extras.reagent = 1;
    if (potionInputs.has(name)) extras.potionInput = 1;
    if (dataDir) {
      const t = ENGINE_ITEM_TAGS.filter(tag => itemTag(tag).has(name));
      if (t.length) extras.itemTags = t;
    }
    const row = [name, max, placed ? blockIdByName.get(placed) ?? -1 : -1];
    if (Object.keys(extras).length) row.push(extras);
    items.push(row);
  }
  console.log(`items: ${items.length}${itemComponentsDir ? '' : ' (no component report: stack sizes default to 64)'}`);
}

// Cooking recipes: { smelting|blasting|smoking: { inputItem: [resultId, count, cookingTime] } }.
// The first recipe (by file name) wins for an input, like RecipeMap iteration.
const cooking = { smelting: {}, blasting: {}, smoking: {} };
if (dataDir) {
  for (const f of readdirSync(join(dataDir, 'recipe')).filter(f => f.endsWith('.json')).sort()) {
    const r = readData(join('recipe', f));
    const type = r.type?.replace('minecraft:', '');
    if (!(type in cooking)) continue;
    const result = [r.result.id, r.result.count ?? 1, r.cookingtime ?? 200];
    for (const id of itemsOf(r.ingredient)) if (!(id in cooking[type])) cooking[type][id] = result;
  }
  console.log(`cooking recipes: ${Object.entries(cooking).map(([k, v]) => `${k} ${Object.keys(v).length}`).join(', ')}`);
}

const out = {
  version: dump.version,
  items,
  cooking,
  tags,
  directions: dump.directions,
  supportTypes: dump.supportTypes,
  pushReactions: dump.pushReactions,
  instruments: dump.instruments,
  blocks,
  flags: dump.states.flags,
  sturdy: dump.states.sturdy,
  pushReaction: dump.states.pushReaction,
  hardness: dump.states.hardness,
  lightEmission: dump.states.lightEmission,
  instrument: dump.states.instrument,
  // collision shape per state: index into shapes; each shape is a flat list of boxes
  // [minX, minY, minZ, maxX, maxY, maxZ, ...] (VoxelShape.toAabbs, empty CollisionContext)
  collision: dump.states.collision,
  // outline shape per state (getShape: what the player targets), index into the same shapes
  outline: dump.states.outline,
  shapes: dump.states.shapes,
};

const target = resolve(here, '../../src/eng/data/blocks.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(out));
console.log(`wrote ${target}: ${blocks.length} blocks, ${out.flags.length} states (${dump.version})`);
