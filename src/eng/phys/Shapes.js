// Block collision shapes as VoxelShapes: the boxes dumped from the game
// (VoxelShape.toAabbs) are turned back into a cell grid (sorted coordinates per
// axis + which cells are full), so collision follows VoxelShape.collideX
// exactly: the first full cell along the movement decides, with vanilla's 1e-7
// tolerances. Shapes are used at a block position by adding the offset to the
// coordinates on access, like vanilla's moved shapes (same float rounding).

const EPS = 1.0e-7;

export class GridShape {
  /** @param {Float64Array|number[]} boxes flat [minX,minY,minZ,maxX,maxY,maxZ,...] */
  constructor(boxes) {
    this.boxes = boxes;
    const n = boxes.length / 6;
    this.empty = n === 0;
    const uniq = (a, b) => [...new Set(Array.from({ length: n }, (_, i) => [boxes[i * 6 + a], boxes[i * 6 + b]]).flat())].sort((p, q) => p - q);
    this.coords = { x: uniq(0, 3), y: uniq(1, 4), z: uniq(2, 5) };
    this.size = { x: Math.max(0, this.coords.x.length - 1), y: Math.max(0, this.coords.y.length - 1), z: Math.max(0, this.coords.z.length - 1) };
    const { x: sx, y: sy, z: sz } = this.size;
    this.full = new Uint8Array(sx * sy * sz);
    const cx = this.coords.x, cy = this.coords.y, cz = this.coords.z;
    for (let i = 0; i < n; i++) {
      const b = i * 6;
      for (let ix = 0; ix < sx; ix++) {
        if (cx[ix] < boxes[b] || cx[ix + 1] > boxes[b + 3]) continue;
        for (let iy = 0; iy < sy; iy++) {
          if (cy[iy] < boxes[b + 1] || cy[iy + 1] > boxes[b + 4]) continue;
          for (let iz = 0; iz < sz; iz++) {
            if (cz[iz] < boxes[b + 2] || cz[iz + 1] > boxes[b + 5]) continue;
            this.full[(ix * sy + iy) * sz + iz] = 1;
          }
        }
      }
    }
    // BlockState.hasLargeCollisionShape: the shape leaves the unit cube.
    this.large = !this.empty && (['x', 'y', 'z'].some(a => this.coords[a][0] < 0 || this.coords[a][this.coords[a].length - 1] > 1));
    this.isFullBlock = n === 1 && boxes[0] === 0 && boxes[1] === 0 && boxes[2] === 0 && boxes[3] === 1 && boxes[4] === 1 && boxes[5] === 1;
  }

  isFull(ix, iy, iz) {
    const { x: sx, y: sy, z: sz } = this.size;
    return ix >= 0 && iy >= 0 && iz >= 0 && ix < sx && iy < sy && iz < sz && this.full[(ix * sy + iy) * sz + iz] === 1;
  }

  /** VoxelShape.findIndex: (first i with value < coord(i) + off) - 1, over i in [0, size]. */
  findIndex(axis, off, value) {
    const c = this.coords[axis];
    let lo = 0, hi = c.length; // Mth.binarySearch(0, size + 1, ...)
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (value < c[mid] + off) hi = mid; else lo = mid + 1;
    }
    return lo - 1;
  }

  /**
   * VoxelShape.collide(axis, moving, distance) for this shape moved by (ox, oy, oz).
   * @returns {number} the allowed distance
   */
  collide(axis, moving, distance, ox, oy, oz) {
    if (this.empty) return distance;
    if (Math.abs(distance) < EPS) return 0;
    const off = { x: ox, y: oy, z: oz };
    const [b, c] = axis === 'x' ? ['y', 'z'] : axis === 'y' ? ['z', 'x'] : ['x', 'y'];
    const maxA = moving.max(axis), minA = moving.min(axis);
    const aMin = this.findIndex(axis, off[axis], minA + EPS);
    const aMax = this.findIndex(axis, off[axis], maxA - EPS);
    const bMin = Math.max(0, this.findIndex(b, off[b], moving.min(b) + EPS));
    const bMax = Math.min(this.size[b], this.findIndex(b, off[b], moving.max(b) - EPS) + 1);
    const cMin = Math.max(0, this.findIndex(c, off[c], moving.min(c) + EPS));
    const cMax = Math.min(this.size[c], this.findIndex(c, off[c], moving.max(c) - EPS) + 1);
    const aSize = this.size[axis];
    const coordA = this.coords[axis];
    const full = (ia, ib, ic) => {
      const idx = { [axis]: ia, [b]: ib, [c]: ic };
      return this.isFull(idx.x, idx.y, idx.z);
    };
    if (distance > 0) {
      for (let a = aMax + 1; a < aSize; a++) {
        for (let ib = bMin; ib < bMax; ib++) {
          for (let ic = cMin; ic < cMax; ic++) {
            if (full(a, ib, ic)) {
              const newDistance = coordA[a] + off[axis] - maxA;
              if (newDistance >= -EPS) distance = Math.min(distance, newDistance);
              return distance;
            }
          }
        }
      }
    } else if (distance < 0) {
      for (let a = aMin - 1; a >= 0; a--) {
        for (let ib = bMin; ib < bMax; ib++) {
          for (let ic = cMin; ic < cMax; ic++) {
            if (full(a, ib, ic)) {
              const newDistance = coordA[a + 1] + off[axis] - minA;
              if (newDistance <= EPS) distance = Math.max(distance, newDistance);
              return distance;
            }
          }
        }
      }
    }
    return distance;
  }

  /** Shapes.joinIsNotEmpty(shape.move(ox, oy, oz), box, AND): some box overlaps with positive volume. */
  intersectsBox(box, ox, oy, oz) {
    const bx = this.boxes;
    for (let i = 0; i < bx.length; i += 6) {
      if (box.minX < bx[i + 3] + ox && box.maxX > bx[i] + ox
        && box.minY < bx[i + 4] + oy && box.maxY > bx[i + 1] + oy
        && box.minZ < bx[i + 5] + oz && box.maxZ > bx[i + 2] + oz) return true;
    }
    return false;
  }

  /** VoxelShape.clip(from, to, pos) != null: does the segment hit this shape at block (px, py, pz)? */
  clipHits(from, to, px, py, pz) {
    if (this.empty) return false;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    if (dx * dx + dy * dy + dz * dz < EPS) return false;
    // test point 0.001 along the ray inside a full cell
    const tx = from.x + dx * 0.001, ty = from.y + dy * 0.001, tz = from.z + dz * 0.001;
    if (this.isFull(this.findIndex('x', 0, tx - px), this.findIndex('y', 0, ty - py), this.findIndex('z', 0, tz - pz))) return true;
    // AABB.clip over the boxes moved to the block
    const bx = this.boxes;
    const scale = [1.0];
    let hit = false;
    for (let i = 0; i < bx.length; i += 6) {
      if (clipBox(bx[i] + px, bx[i + 1] + py, bx[i + 2] + pz, bx[i + 3] + px, bx[i + 4] + py, bx[i + 5] + pz, from, scale, dx, dy, dz)) hit = true;
    }
    return hit;
  }
}

/** AABB.getDirection (one box): true when it shortened scale[0]. */
function clipBox(minX, minY, minZ, maxX, maxY, maxZ, from, scale, dx, dy, dz) {
  let hit = false;
  if (dx > EPS) hit = clipPoint(scale, dx, dy, dz, minX, minY, maxY, minZ, maxZ, from.x, from.y, from.z) || hit;
  else if (dx < -EPS) hit = clipPoint(scale, dx, dy, dz, maxX, minY, maxY, minZ, maxZ, from.x, from.y, from.z) || hit;
  if (dy > EPS) hit = clipPoint(scale, dy, dz, dx, minY, minZ, maxZ, minX, maxX, from.y, from.z, from.x) || hit;
  else if (dy < -EPS) hit = clipPoint(scale, dy, dz, dx, maxY, minZ, maxZ, minX, maxX, from.y, from.z, from.x) || hit;
  if (dz > EPS) hit = clipPoint(scale, dz, dx, dy, minZ, minX, maxX, minY, maxY, from.z, from.x, from.y) || hit;
  else if (dz < -EPS) hit = clipPoint(scale, dz, dx, dy, maxZ, minX, maxX, minY, maxY, from.z, from.x, from.y) || hit;
  return hit;
}

function clipPoint(scale, da, db, dc, point, minB, maxB, minC, maxC, fromA, fromB, fromC) {
  const s = (point - fromA) / da;
  const pb = fromB + s * db;
  const pc = fromC + s * dc;
  if (0 < s && s < scale[0] && minB - EPS < pb && pb < maxB + EPS && minC - EPS < pc && pc < maxC + EPS) {
    scale[0] = s;
    return true;
  }
  return false;
}

/** One GridShape per dumped shape, built on first use. */
export function shapeTable(registry) {
  if (!registry._gridShapes) registry._gridShapes = new Array(registry.shapes.length);
  return registry._gridShapes;
}

export function collisionShapeOf(registry, state) {
  const table = shapeTable(registry);
  const i = registry.collision[state] ?? 0;
  return (table[i] ??= new GridShape(registry.shapes[i]));
}

/**
 * The collision shape at a position: moving blocks (B36) ask their block
 * entity; with an `entity` (its CollisionContext), blocks whose shape depends
 * on who asks (scaffolding) use getEntityCollisionShape. Without one it is the
 * empty context, which the dumped shapes already are.
 */
export function collisionShapeAt(level, x, y, z, state, entity = null) {
  if (level.MOVING_PISTON.is(state)) {
    const be = level.blockEntityAt?.(x, y, z);
    if (be?.getCollisionShape) return be.getCollisionShape(level);
  }
  if (entity) {
    const block = level.blockOf(state);
    if (block.getEntityCollisionShape) return block.getEntityCollisionShape(state, level, x, y, z, entity);
  }
  return collisionShapeOf(level.registry, state);
}

// SupportType shapes projected onto a face: CENTER is Block.column(2, 0, 10),
// RIGID is the full block minus Block.column(12, 0, 16).
const CENTER_BOX = [7 / 16, 0, 7 / 16, 9 / 16, 10 / 16, 9 / 16];

/**
 * SupportType.isSupporting for a shape given as boxes (block-local, 6 numbers
 * per box): the face shape (VoxelShape.getFaceShape, the layer of the shape
 * at that face) must cover the support shape projected onto the face.
 */
export function boxesFaceSturdy(boxes, dir, support = 'FULL') {
  const a = dir.axis === 'x' ? 0 : dir.axis === 'y' ? 1 : 2;
  const u = a === 0 ? 1 : 0, v = a === 2 ? 1 : 2;
  const p = (dir.dx + dir.dy + dir.dz) > 0 ? 1 - 1e-7 : 1e-7;
  const rects = [];
  for (let i = 0; i < boxes.length; i += 6) {
    if (boxes[i + a] <= p && p < boxes[i + 3 + a]) rects.push([boxes[i + u], boxes[i + v], boxes[i + 3 + u], boxes[i + 3 + v]]);
  }
  if (!rects.length) return false;
  const covered = (u0, v0, u1, v1) => {
    const us = new Set([u0, u1]), vs = new Set([v0, v1]);
    for (const r of rects) {
      if (r[0] > u0 && r[0] < u1) us.add(r[0]);
      if (r[2] > u0 && r[2] < u1) us.add(r[2]);
      if (r[1] > v0 && r[1] < v1) vs.add(r[1]);
      if (r[3] > v0 && r[3] < v1) vs.add(r[3]);
    }
    const su = [...us].sort((x, y) => x - y), sv = [...vs].sort((x, y) => x - y);
    for (let i = 0; i + 1 < su.length; i++) for (let j = 0; j + 1 < sv.length; j++) {
      const cu = (su[i] + su[i + 1]) / 2, cv = (sv[j] + sv[j + 1]) / 2;
      if (!rects.some(r => r[0] <= cu && cu <= r[2] && r[1] <= cv && cv <= r[3])) return false;
    }
    return true;
  };
  if (support === 'CENTER') return covered(CENTER_BOX[u], CENTER_BOX[v], CENTER_BOX[3 + u], CENTER_BOX[3 + v]);
  if (support === 'RIGID' && a === 1) {
    const e = 2 / 16, f = 14 / 16;
    return covered(0, 0, 1, e) && covered(0, f, 1, 1) && covered(0, e, e, f) && covered(f, e, 1, f);
  }
  // FULL, or RIGID on a side face (the ring projects onto the whole face).
  return covered(0, 0, 1, 1);
}
