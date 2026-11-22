// Writes small redstone litematics used to try the simulation in the viewer.
//
//   node test/eng/fixtures/make-fixtures.mjs
//
// Produces test/eng/fixtures/redstone-demo.litematic: a lever driving dust,
// a repeater line, a lamp, an inverter, an observer clock and a comparator.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

// ---- minimal big-endian NBT writer ----
const T = { END: 0, BYTE: 1, INT: 3, LONG: 4, STRING: 8, LIST: 9, COMPOUND: 10, LONG_ARRAY: 12 };
const byte = v => ({ t: T.BYTE, v });
class W {
  constructor() { this.parts = []; }
  u8(v) { this.parts.push(Buffer.from([v & 255])); }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32BE(v); this.parts.push(b); }
  i64(v) { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt.asIntN(64, BigInt(v))); this.parts.push(b); }
  str(s) { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); this.parts.push(l, b); }
  buf() { return Buffer.concat(this.parts); }
}
const int = v => ({ t: T.INT, v });
const long = v => ({ t: T.LONG, v });
const str = v => ({ t: T.STRING, v });
const list = (et, v) => ({ t: T.LIST, et, v });
const comp = v => ({ t: T.COMPOUND, v });
const longArr = v => ({ t: T.LONG_ARRAY, v });

function payload(w, tag) {
  switch (tag.t) {
    case T.BYTE: w.u8(tag.v); break;
    case T.INT: w.i32(tag.v); break;
    case T.LONG: w.i64(tag.v); break;
    case T.STRING: w.str(tag.v); break;
    case T.LIST: w.u8(tag.v.length ? tag.et : T.END); w.i32(tag.v.length); for (const e of tag.v) payload(w, e); break;
    case T.COMPOUND:
      for (const [k, e] of Object.entries(tag.v)) { w.u8(e.t); w.str(k); payload(w, e); }
      w.u8(T.END);
      break;
    case T.LONG_ARRAY: w.i32(tag.v.length); for (const x of tag.v) w.i64(x); break;
  }
}
function writeNbt(root) {
  const w = new W();
  w.u8(T.COMPOUND); w.str(''); payload(w, root);
  return gzipSync(w.buf());
}

// ---- litematic region builder ----
function makeLitematic(name, size, blocks, pendingTicks = [], tileEntities = []) {
  const [sx, sy, sz] = size;
  const palette = ['minecraft:air'];
  const index = new Map([['minecraft:air', 0]]);
  const cells = new Array(sx * sy * sz).fill(0);
  for (const [x, y, z, state] of blocks) {
    let i = index.get(state);
    if (i === undefined) { i = palette.length; palette.push(state); index.set(state, i); }
    cells[(y * sz + z) * sx + x] = i;
  }
  const bits = Math.max(2, Math.ceil(Math.log2(palette.length)));
  const longs = new Array(Math.ceil(cells.length * bits / 64)).fill(0n);
  cells.forEach((v, i) => {
    const bit = i * bits, li = Math.floor(bit / 64), off = bit % 64;
    longs[li] |= (BigInt(v) << BigInt(off)) & 0xFFFFFFFFFFFFFFFFn;
    if (off + bits > 64) longs[li + 1] |= BigInt(v) >> BigInt(64 - off);
  });
  const paletteNbt = palette.map(s => {
    const m = /^([^[]+)(?:\[(.*)\])?$/.exec(s);
    const entry = { Name: str(m[1]) };
    if (m[2]) entry.Properties = comp(Object.fromEntries(m[2].split(',').map(kv => kv.split('=')).map(([k, v]) => [k, str(v)])));
    return comp(entry);
  });
  const vec = (x, y, z) => comp({ x: int(x), y: int(y), z: int(z) });
  const now = Date.now();
  return writeNbt(comp({
    MinecraftDataVersion: int(4671),
    Version: int(7),
    Metadata: comp({
      Name: str(name), Author: str('mevrenderer'), Description: str(''),
      EnclosingSize: vec(sx, sy, sz), RegionCount: int(1),
      TotalBlocks: int(blocks.filter(b => b[3] !== 'minecraft:air').length), TotalVolume: int(sx * sy * sz),
      TimeCreated: long(now), TimeModified: long(now),
    }),
    Regions: comp({
      [name]: comp({
        Position: vec(0, 0, 0), Size: vec(sx, sy, sz),
        BlockStatePalette: list(T.COMPOUND, paletteNbt),
        BlockStates: longArr(longs),
        TileEntities: list(T.COMPOUND, tileEntities.map(([x, y, z, id, items]) => comp({
          id: str(id), x: int(x), y: int(y), z: int(z),
          Items: list(T.COMPOUND, items.map(([slot, item, count]) => comp({ Slot: byte(slot), id: str(item), count: int(count) }))),
        }))),
        Entities: list(T.COMPOUND, []),
        PendingBlockTicks: list(T.COMPOUND, pendingTicks.map(([x, y, z, block, time], i) => comp({
          Block: str(block), Priority: int(0), SubTick: long(i), Time: int(time), x: int(x), y: int(y), z: int(z),
        }))),
        PendingFluidTicks: list(T.COMPOUND, []),
      }),
    }),
  }));
}

// ---- the demo circuit ----
const blocks = [];
const W_ = 16, D_ = 17;
for (let x = 0; x < W_; x++) for (let z = 0; z < D_; z++) blocks.push([x, 0, z, 'minecraft:smooth_stone']);
const at = (x, y, z, s) => blocks.push([x, y, z, s.includes(':') ? s : 'minecraft:' + s]);

// Row z=1: lever -> dust -> repeater (4 ticks) -> dust -> lamp
at(0, 1, 1, 'lever[face=floor,facing=east,powered=false]');
at(1, 1, 1, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(2, 1, 1, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(3, 1, 1, 'repeater[facing=west,delay=4,locked=false,powered=false]');
at(4, 1, 1, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(5, 1, 1, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(6, 1, 1, 'redstone_lamp[lit=false]');
// Inverter: block + torch after the lamp row
at(7, 1, 1, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(8, 1, 1, 'stone');
at(9, 1, 1, 'redstone_wall_torch[facing=east,lit=true]');
at(10, 1, 1, 'redstone_wire[east=side,west=side,north=none,south=none,power=15]');
at(11, 1, 1, 'redstone_lamp[lit=true]');

// Row z=4: observer clock (two observers facing each other) driving a lamp line
// Started by a saved pending tick on the first observer (powered, ticks in 2 gt).
at(2, 1, 4, 'observer[facing=east,powered=true]');
at(3, 1, 4, 'observer[facing=west,powered=false]');
at(4, 1, 4, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(5, 1, 4, 'redstone_lamp[lit=false]');
at(1, 1, 4, 'redstone_lamp[lit=false]');

// Row z=7: button -> comparator (subtract) with a side input
at(0, 1, 7, 'stone_button[face=floor,facing=east,powered=false]');
at(1, 1, 7, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(2, 1, 7, 'comparator[facing=west,mode=compare,powered=false]');
at(3, 1, 7, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(4, 1, 7, 'note_block[instrument=harp,note=0,powered=false]');
at(2, 1, 8, 'redstone_wire[east=none,west=none,north=side,south=side,power=0]');
at(3, 1, 8, 'lever[face=floor,facing=north,powered=false]');

// Row z=10: lever -> sticky piston pushing a slime block carrying a stone and a lamp
at(0, 1, 10, 'lever[face=floor,facing=east,powered=false]');
at(1, 1, 10, 'sticky_piston[facing=east,extended=false]');
at(2, 1, 10, 'slime_block');
at(2, 2, 10, 'stone');
at(2, 1, 11, 'redstone_lamp[lit=false]');
// Row z=12: button -> piston pushing a line of 12 blocks (the push limit)
at(0, 1, 12, 'stone_button[face=floor,facing=east,powered=false]');
at(1, 1, 12, 'piston[facing=east,extended=false]');
for (let x = 2; x <= 13; x++) at(x, 1, 12, x % 2 ? 'white_wool' : 'orange_wool');

// Row z=15: barrel (filled) -> hopper -> hopper -> chest -> comparator -> dust -> lamp;
// a lever on the second hopper locks it.
at(0, 2, 15, 'barrel[facing=up,open=false]');
at(0, 1, 15, 'hopper[enabled=true,facing=east]');
at(1, 1, 15, 'hopper[enabled=true,facing=east]');
at(1, 1, 16, 'lever[face=floor,facing=south,powered=false]');
at(2, 1, 15, 'chest[facing=north,type=single,waterlogged=false]');
at(3, 1, 15, 'comparator[facing=west,mode=compare,powered=false]');
at(4, 1, 15, 'redstone_wire[east=side,west=side,north=none,south=none,power=0]');
at(5, 1, 15, 'redstone_lamp[lit=false]');
const tileEntities = [
  [0, 2, 15, 'minecraft:barrel', [[0, 'minecraft:stone', 64], [1, 'minecraft:ender_pearl', 16], [2, 'minecraft:iron_shovel', 1], [3, 'minecraft:redstone', 64]]],
];

const out = new URL('./redstone-demo.litematic', import.meta.url);
writeFileSync(out, makeLitematic('redstone-demo', [W_, 3, D_], blocks, [[2, 1, 4, 'minecraft:observer', 2]], tileEntities));
console.log('wrote', out.pathname);
