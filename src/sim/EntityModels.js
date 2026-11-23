// Entity models for the simulation view, built in the chunk mesher's vertex
// format (pos3 color3 tex2 texLimit4 normal3) with their texture pasted into
// the block atlas (see resources.js ENTITY_TEXTURES).
//
// Minecart: vanilla MinecartModel (64x32 texture) - a 20x16x2 floor and four
// 16x8x2 sides - with ModelPart.Cube's UV layout, placed like
// AbstractMinecartRenderer: translate(0, 0.375, 0), rotate Y by 180 - yaw,
// scale(-1, -1, 1). The carried block is drawn by the caller with
// minecartContentsMatrix (3/4 size, displayOffset pixels up).

const FPV = 15;

// ---- 3x4 affine matrices, row-major: x' = m0 x + m1 y + m2 z + m3 ... ----
export const mat = {
  identity: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
  translate: (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z],
  scale: (x, y = x, z = x) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0],
  rotX: a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; },
  rotY: a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; },
  rotZ: a => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; },
  /** a * b (apply b first) */
  mul(a, b) {
    const r = new Array(12);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 4; j++) {
        r[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0);
      }
    }
    return r;
  },
  chain(...ms) { return ms.reduce((acc, m) => mat.mul(acc, m)); },
  apply: (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]],
};

const DEG = Math.PI / 180;

/** MinecartModel.createBodyLayer: [texU, texV, box [x, y, z, w, h, d], pose offset, pose rotation XYZ] */
const MINECART_PARTS = [
  [0, 10, [-10, -8, -1, 20, 16, 2], [0, 4, 0], [Math.PI / 2, 0, 0]], // bottom
  [0, 0, [-8, -9, -1, 16, 8, 2], [-9, 4, 0], [0, Math.PI * 3 / 2, 0]], // front
  [0, 0, [-8, -9, -1, 16, 8, 2], [9, 4, 0], [0, Math.PI / 2, 0]], // back
  [0, 0, [-8, -9, -1, 16, 8, 2], [0, 4, -7], [0, Math.PI, 0]], // left
  [0, 0, [-8, -9, -1, 16, 8, 2], [0, 4, 7], [0, 0, 0]], // right
];

/** The cart's model-to-world transform (AbstractMinecartRenderer). */
function cartMatrix(x, y, z, yRot) {
  return mat.chain(mat.translate(x, y + 0.375, z), mat.rotY((180 - yRot) * DEG));
}

/**
 * Minecart body mesh in world coordinates (Float32Array, FPV floats per vertex,
 * 4 vertices per quad, every face both ways so culling does not matter).
 * @param {{x:number,y:number,width:number,height:number,atlasSize:number}} tex the texture's place in the atlas
 */
export function minecartMesh(tex, x, y, z, yRot) {
  const world = mat.chain(cartMatrix(x, y, z, yRot), mat.scale(-1, -1, 1));
  const out = [];
  for (const [u, v, box, offset, rot] of MINECART_PARTS) {
    // PartPose: translate(offset / 16) then rotate Z, Y, X (rotationZYX)
    const part = mat.chain(world, mat.scale(1 / 16), mat.translate(...offset), mat.rotZ(rot[2]), mat.rotY(rot[1]), mat.rotX(rot[0]));
    addCube(out, part, tex, u, v, box);
  }
  return new Float32Array(out);
}

/** Matrix for the block a minecart carries (chest, hopper, TNT, furnace): 3/4 size, displayOffset px up. */
export function minecartContentsMatrix(x, y, z, yRot, displayOffset) {
  return mat.chain(
    cartMatrix(x, y, z, yRot),
    mat.scale(0.75),
    mat.translate(-0.5, (displayOffset - 8) / 16, 0.5),
    mat.rotY(90 * DEG),
  );
}

/**
 * ChestModel.createDoubleBodyLeftLayer / RightLayer: one half of a double
 * chest, 15 px wide, meeting its partner at the seam, with half the lock.
 * In model space the chest faces south (+z); ChestRenderer turns it by
 * -facing.toYRot() around the block centre. Returns template vertices in
 * block space (0..1). `uv` = [u0, v0, u1, v1] of the 64x64 double chest
 * texture (entity/chest/<name>_left or _right) in the atlas.
 */
export function doubleChestHalfData(uv, type, facing) {
  const atlasSize = 64 / (uv[2] - uv[0]); // texels -> atlas units (square texture, square atlas)
  const tex = { x: uv[0] * atlasSize, y: uv[1] * atlasSize, atlasSize };
  const yRot = { south: 0, west: 90, north: 180, east: 270 }[facing] ?? 0;
  const m = mat.chain(mat.translate(0.5, 0.5, 0.5), mat.rotY(-yRot * DEG), mat.translate(-0.5, -0.5, -0.5), mat.scale(1 / 16));
  const left = type === 'left';
  const x0 = left ? 0 : 1, lockX = left ? 0 : 15;
  const out = [];
  addCube(out, m, tex, 0, 19, [x0, 0, 1, 15, 10, 14]); // bottom
  addCube(out, m, tex, 0, 0, [x0, 9, 1, 15, 5, 14]); // lid (offset 0, 9, 1)
  addCube(out, m, tex, 0, 0, [lockX, 7, 15, 1, 4, 1]); // lock (offset 0, 9, 1)
  return new Float32Array(out);
}

/**
 * A dropped flat item (item/generated model): a square sprite `size` blocks
 * wide, standing on (x, y, z) and turned `spin` radians around Y, drawn both
 * ways. `uv` = [u0, v0, u1, v1] of the texture in the atlas.
 */
export function itemSpriteMesh(uv, x, y, z, spin, size = 0.5) {
  const m = mat.chain(mat.translate(x, y, z), mat.rotY(spin));
  const h = size / 2;
  const p = [[h, 0, 0], [-h, 0, 0], [-h, size, 0], [h, size, 0]].map(q => mat.apply(m, ...q));
  const [u0, v0, u1, v1] = uv;
  const t = [[u1, v1], [u0, v1], [u0, v0], [u1, v0]];
  const lim = [Math.min(u0, u1), Math.min(v0, v1), Math.max(u0, u1), Math.max(v0, v1)];
  const n = normal(p[0], p[1], p[2]);
  const out = [];
  quad(out, p, t, lim, n);
  quad(out, [p[1], p[0], p[3], p[2]], [t[0], t[1], t[2], t[3]], lim, [-n[0], -n[1], -n[2]]);
  return new Float32Array(out);
}

/** A dropped block item: the block at 1/4 size standing on (x, y, z), turned `spin` radians. */
export function itemBlockMatrix(x, y, z, spin) {
  return mat.chain(mat.translate(x, y, z), mat.rotY(spin), mat.scale(0.25), mat.translate(-0.5, 0, -0.5));
}

/**
 * ItemFrameRenderer: the frame model (block/item_frame, 0..1 block space)
 * turned to face `direction` around the centre of the frame's cell
 * (horizontal: Y by 180 - toYRot; floor/ceiling: X by -90 * step, Y by 180).
 */
export function itemFrameMatrix(x, y, z, direction) {
  const yRot = { south: 0, west: 90, north: 180, east: 270 }[direction];
  const [xr, yr] = yRot === undefined ? [-90 * (direction === 'up' ? 1 : -1), 180] : [0, 180 - yRot];
  return mat.chain(mat.translate(x + 0.5, y + 0.5, z + 0.5), mat.rotX(xr * DEG), mat.rotY(yr * DEG));
}

/** The frame model itself: itemFrameMatrix, then the block model's (-0.5, -0.5, -0.5). */
export function itemFrameModelMatrix(frame) {
  return mat.chain(frame, mat.translate(-0.5, -0.5, -0.5));
}

/**
 * Where the framed item goes: 7/16 back towards the wall, turned rotation * 45
 * degrees around the frame's normal, half size (ItemDisplayContext.FIXED of
 * item/generated turns it 180 degrees; block/block shrinks it to 0.5 again).
 */
export function framedItemMatrix(frame, rotation, isBlock) {
  const base = mat.chain(frame, mat.translate(0, 0, 0.4375), mat.rotZ(rotation * 45 * DEG), mat.scale(0.5));
  return isBlock ? mat.chain(base, mat.scale(0.5), mat.translate(-0.5, -0.5, -0.5)) : mat.chain(base, mat.rotY(Math.PI));
}

/** A flat item sprite: the unit square centred on the origin in the XY plane, through `m`, drawn both ways. */
export function spriteMesh(uv, m) {
  const p = [[0.5, -0.5, 0], [-0.5, -0.5, 0], [-0.5, 0.5, 0], [0.5, 0.5, 0]].map(q => mat.apply(m, ...q));
  const [u0, v0, u1, v1] = uv;
  // readable from +z, like the south face of item/generated (u grows with x)
  const t = [[u1, v1], [u0, v1], [u0, v0], [u1, v0]];
  const lim = [Math.min(u0, u1), Math.min(v0, v1), Math.max(u0, u1), Math.max(v0, v1)];
  const n = normal(p[0], p[1], p[2]);
  const out = [];
  quad(out, p, t, lim, n);
  quad(out, [p[1], p[0], p[3], p[2]], [t[1], t[0], t[3], t[2]], lim, [-n[0], -n[1], -n[2]]);
  return new Float32Array(out);
}

/**
 * ModelPart.Cube: 8 corners and 6 faces with the vanilla box UV layout.
 * Polygon UVs: vertex 0 -> (u1, v0), 1 -> (u0, v0), 2 -> (u0, v1), 3 -> (u1, v1).
 */
function addCube(out, m, tex, u, v, [x0, y0, z0, w, h, d]) {
  const x1 = x0 + w, y1 = y0 + h, z1 = z0 + d;
  const c = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], // vertex, vertex1, vertex2, vertex3
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], // vertex4 .. vertex7
  ].map(p => mat.apply(m, ...p));
  const faces = [
    [[5, 1, 2, 6], u + d + w, v + d, u + d + w + d, v + d + h], // east
    [[0, 4, 7, 3], u, v + d, u + d, v + d + h], // west
    [[5, 4, 0, 1], u + d, v, u + d + w, v + d], // down
    [[2, 3, 7, 6], u + d + w, v + d, u + d + w + w, v], // up
    [[1, 0, 3, 2], u + d, v + d, u + d + w, v + d + h], // north
    [[4, 5, 6, 7], u + d + w + d, v + d, u + d + w + d + w, v + d + h], // south
  ];
  const s = tex.atlasSize;
  for (const [idx, u0, v0, u1, v1] of faces) {
    const uv = [[u1, v0], [u0, v0], [u0, v1], [u1, v1]].map(([a, b]) => [(tex.x + a) / s, (tex.y + b) / s]);
    const lim = [(tex.x + Math.min(u0, u1)) / s, (tex.y + Math.min(v0, v1)) / s, (tex.x + Math.max(u0, u1)) / s, (tex.y + Math.max(v0, v1)) / s];
    const p = idx.map(i => c[i]);
    const n = normal(p[0], p[1], p[2]);
    quad(out, p, uv, lim, n);
    quad(out, [p[3], p[2], p[1], p[0]], [uv[3], uv[2], uv[1], uv[0]], lim, [-n[0], -n[1], -n[2]]);
  }
}

function normal(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function quad(out, p, uv, lim, n) {
  for (let i = 0; i < 4; i++) {
    out.push(p[i][0], p[i][1], p[i][2], 1, 1, 1, uv[i][0], uv[i][1], lim[0], lim[1], lim[2], lim[3], n[0], n[1], n[2]);
  }
}

export { FPV };
