// "seamless automatic floor anvil by Dich", decoded by hand from the pasted litematic JSON.
const { makeEngine } = await import('../helpers.js');
const { BlockPos } = await import('../../../src/eng/core/BlockPos.js');
const { loadRegionExtras } = await import('../../../src/eng/io/litematic.js');

const palette = [
  'air', 'observer[facing=east]', 'observer[facing=up]', 'observer[facing=south]', 'observer[facing=north]', 'observer[facing=west]',
  'cyan_concrete', 'observer[facing=down]', 'repeater[delay=2,facing=north]', 'sticky_piston[facing=up,extended=false]',
  'repeater[delay=1,facing=south]', 'repeater[delay=4,facing=west]', 'redstone_wire[east=none,south=side,north=side,west=none,power=0]',
  'furnace[lit=false,facing=east]', 'target[power=0]', 'slime_block', 'redstone_torch[lit=true]', 'glass', 'dropper[triggered=false,facing=east]',
  'oak_door[hinge=right,half=lower,powered=false,facing=west,open=false]', 'piston[facing=east,extended=true]',
  'piston_head[facing=east,short=false,type=normal]', 'piston_head[facing=north,short=false,type=normal]',
  'repeater[delay=1,powered=true,facing=west]', 'piston[facing=north,extended=true]', 'note_block[note=0,powered=false,instrument=basedrum]',
  'oak_door[hinge=right,half=upper,powered=false,facing=west,open=false]', 'anvil[facing=north]', 'sticky_piston[facing=down,extended=false]',
  'piston[facing=up,extended=false]', 'comparator[mode=compare,powered=false,facing=east]', 'repeater[delay=3,facing=north]',
  'redstone_wall_torch[lit=true,facing=east]', 'composter[level=1]', 'piston[facing=down,extended=false]', 'redstone_torch[lit=false]',
  'sticky_piston[facing=north,extended=false]', 'hopper[facing=down,enabled=true]', 'barrel[facing=up,open=false]',
  'comparator[mode=compare,powered=true,facing=west]', 'sticky_piston[facing=east,extended=false]',
];
const raw = [[1359151168, -1072680831], [-1979678144, 544245268], [247608, -796125007], [1073761568, -2147412992], [107509314, 1634834005],
  [500456448, 27648], [126222336, 7147520], [268566912, 1844445208], [6389868, -1879047664], [814181488, 139270], [1231814673, -1809554542],
  [42100632, 856068199], [1636178017, -2037362688], [-1073741824, 409044504], [0, 6]];
const longs = raw.map(([hi, lo]) => (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0));
export const sx = 3, sy = 13, sz = 4;
const bits = 6;
const get = i => {
  const bit = i * bits, li = Math.floor(bit / 64), off = bit % 64;
  let v = longs[li] >> BigInt(off);
  if (off + bits > 64) v |= longs[li + 1] << BigInt(64 - off);
  return Number(v & 63n);
};
export function build() {
  const e = makeEngine({ floor: [-4, 8, -4, 8] });
  for (let x = -4; x <= 8; x++) for (let z = -4; z <= 8; z++) e.setRaw(x, 0, z, 'air');
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const p = palette[get((y * sz + z) * sx + x)];
    if (p !== 'air') e.setRaw(x, y, z, p);
  }
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    if (e.registry.hasBlockEntity(e.getState(x, y, z))) e.level.getBlockEntity(new BlockPos(x, y, z));
  }
  loadRegionExtras(e, {
    Size: { x: -3, y: 13, z: 4 },
    TileEntities: [
      { id: 'minecraft:barrel', x: 0, y: 10, z: 1, Items: [{ Slot: 0, id: 'minecraft:blaze_rod', Count: 1 }] },
      { id: 'minecraft:hopper', x: 0, y: 9, z: 1, TransferCooldown: 0, Items: [0, 1, 2, 3, 4].map(Slot => ({ Slot, id: 'minecraft:coal', Count: 1 })) },
      { id: 'minecraft:comparator', x: 1, y: 10, z: 1, OutputSignal: 1 },
      { id: 'minecraft:comparator', x: 1, y: 6, z: 0, OutputSignal: 0 },
    ],
    PendingBlockTicks: [{ Block: 'minecraft:comparator', Priority: 0, SubTick: 4508, Time: 2, x: 1, y: 10, z: 1 }],
  }, [0, 0, 0]);
  return e;
}
