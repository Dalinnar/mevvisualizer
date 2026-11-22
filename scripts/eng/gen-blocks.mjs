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

// Items: [name, maxStackSize, placed block id or -1]. Stack sizes come from the
// vanilla component report (generated/reports/minecraft/components/item).
const items = [];
if (dump.items) {
  const blockIdByName = new Map(blocks.map((b, i) => [b.name, i]));
  for (const [name, placed] of dump.items) {
    let max = 64;
    if (itemComponentsDir) {
      const j = JSON.parse(readFileSync(join(itemComponentsDir, name.replace('minecraft:', '') + '.json'), 'utf8'));
      max = (j.components || j)['minecraft:max_stack_size'] ?? 1;
    }
    items.push([name, max, placed ? blockIdByName.get(placed) ?? -1 : -1]);
  }
  console.log(`items: ${items.length}${itemComponentsDir ? '' : ' (no component report: stack sizes default to 64)'}`);
}

const out = {
  version: dump.version,
  items,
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
};

const target = resolve(here, '../../src/eng/data/blocks.json');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(out));
console.log(`wrote ${target}: ${blocks.length} blocks, ${out.flags.length} states (${dump.version})`);
