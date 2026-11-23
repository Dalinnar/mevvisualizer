// "duper test 2" (a coral TNT duper with a minecart on a detector rail), decoded from the litematic.
const { makeEngine } = await import('../helpers.js');
const { loadRegionExtras } = await import('../../../src/eng/io/litematic.js');

const palette = [
  'air', 'slime_block', 'dead_tube_coral_wall_fan[facing=east,waterlogged=false]', 'tnt[unstable=false]',
  'cobblestone_wall[east=none,north=low,south=none,up=true,waterlogged=false,west=none]', 'white_wool',
  'sticky_piston[extended=true,facing=south]', 'piston_head[facing=south,short=false,type=sticky]',
  'detector_rail[powered=true,shape=north_south,waterlogged=false]', 'lever[face=floor,facing=west,powered=true]',
  'observer[facing=south,powered=false]',
];
const longs = [[49, 553648128], [275800144, 1074794752], [40960, 9437312]].map(([hi, lo]) => (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0));
const sx = 2, sy = 4, sz = 6, bits = 4;
const get = i => {
  const bit = i * bits, li = Math.floor(bit / 64), off = bit % 64;
  let v = longs[li] >> BigInt(off);
  if (off + bits > 64) v |= longs[li + 1] << BigInt(64 - off);
  return Number(v & 15n);
};
export function build(floor = true) {
  const e = makeEngine({ floor: [-4, 6, -4, 10] });
  // the schematic has its own blocks from y=0; drop the helper floor
  for (let x = -4; x <= 6; x++) for (let z = -4; z <= 10; z++) e.setRaw(x, 0, z, 'air');
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const p = palette[get((y * sz + z) * sx + x)];
    if (p !== 'air') e.setRaw(x, y, z, p);
  }
  loadRegionExtras(e, {
    Size: { x: 2, y: 4, z: -6 },
    Entities: [{ id: 'minecraft:minecart', Pos: [1.5, 2.0625, -0.5], Motion: [0, 0, 0], Rotation: [0, 0] }],
    PendingBlockTicks: [{ Block: 'minecraft:detector_rail', Priority: 0, SubTick: 0, Time: 1, x: 1, y: 2, z: 4 }],
  }, [0, 0, 0]);
  return e;
}
