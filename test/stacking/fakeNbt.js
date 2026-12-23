import { bitsForPalette } from '../../src/region.js';

// The page gets deepslate from a CDN; these stand in for the tags used here.
export class Num { constructor(v) { this.value = v; } toJson() { return this.value; } }
export class List {
  constructor(items) { this.items = items; }
  get length() { return this.items.length; }
  get(i) { return this.items[i]; }
  map(fn) { return this.items.map(fn); }
}
class LongArray extends List { constructor(items) { super(items.map(v => ({ value: v }))); } }
class Compound {
  constructor() { this.m = new Map(); }
  keys() { return this.m.keys(); }
  has(k) { return this.m.has(k); }
  get(k) { return this.m.get(k); }
  set(k, v) { this.m.set(k, v); return this; }
  toJson() { return this; }
  static fromJson(c) { return clone(c); }
}
function clone(tag) {
  if (tag instanceof Compound) {
    const out = new Compound();
    for (const k of tag.keys()) out.set(k, clone(tag.get(k)));
    return out;
  }
  return tag instanceof Num ? new Num(tag.value) : tag;
}
class File { constructor(name, root) { this.name = name; this.root = root; } }
globalThis.deepslate = { NbtCompound: Compound, NbtList: List, NbtLongArray: LongArray, NbtString: Num, NbtFile: File };

export const compound = obj => Object.entries(obj).reduce((c, [k, v]) => c.set(k, v), new Compound());
const vec = v => compound({ x: new Num(v[0]), y: new Num(v[1]), z: new Num(v[2]) });

// `ids` in x, then z, then y order.
export function region(pos, size, names, ids, extra = {}) {
  const nbits = bitsForPalette(names.length);
  let bits = 0n;
  ids.forEach((id, i) => { bits |= BigInt(id) << BigInt(i * nbits); });
  const longs = [];
  for (let i = 0; i < Math.ceil(ids.length * nbits / 64); i++) {
    longs.push([1n, 0n].map(half => Number(BigInt.asIntN(32, bits >> (BigInt(i) * 64n + half * 32n)))));
  }
  return compound({
    Position: vec(pos), Size: vec(size),
    BlockStatePalette: new List(names.map(n => compound({ Name: new Num(n) }))),
    BlockStates: new LongArray(longs), ...extra,
  });
}
export const file = regions => new File('', compound({
  Metadata: compound({ RegionCount: new Num(1), EnclosingSize: vec([0, 0, 0]) }), Regions: compound(regions),
}));
