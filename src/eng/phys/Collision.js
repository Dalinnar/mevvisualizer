// Collision queries against the block world (26.3):
//  - blockCollisions: BlockCollisions (Cursor3D order, outer ring only for
//    large shapes / moving pistons, only shapes that overlap the box)
//  - collideBoundingBox / collideWithShapes: Entity.collideBoundingBox
//    (axis order Direction.axisStepOrder, Shapes.collide)
//  - findSupportingBlock: CollisionGetter.findSupportingBlock
//  - clipHits: BlockGetter.clip with ClipContext.Block.COLLIDER, as a hit/miss
//
// Entity colliders (boats, shulkers, minecarts) and the world border are not
// included yet. Moving blocks (B36) use their block entity's shape. Passing
// the moving `entity` gives its CollisionContext (scaffolding depends on it).

import { AABB } from './AABB.js';
import { collisionShapeOf, collisionShapeAt } from './Shapes.js';

const floor = Math.floor;

/** Blocks registered with BlockBehaviour.Properties.dynamicShape() (Blocks.java, 26.3). */
const DYNAMIC_SHAPE = new Set([
  'minecraft:moving_piston', 'minecraft:bamboo', 'minecraft:scaffolding', 'minecraft:powder_snow',
  'minecraft:pointed_dripstone', 'minecraft:sulfur_spike', 'minecraft:firefly_bush',
]);

/** Every { shape, x, y, z } whose collision shape overlaps `box`, in vanilla order. */
export function blockCollisions(level, box, entity = null) {
  const out = [];
  const x0 = floor(box.minX - 1e-7) - 1, x1 = floor(box.maxX + 1e-7) + 1;
  const y0 = floor(box.minY - 1e-7) - 1, y1 = floor(box.maxY + 1e-7) + 1;
  const z0 = floor(box.minZ - 1e-7) - 1, z1 = floor(box.maxZ + 1e-7) + 1;
  const R = level.registry;
  const movingPiston = level.MOVING_PISTON;
  // Cursor3D: x fastest, then y, then z
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const type = (x === x0 || x === x1 ? 1 : 0) + (y === y0 || y === y1 ? 1 : 0) + (z === z0 || z === z1 ? 1 : 0);
        if (type === 3) continue;
        const state = level.getStateAt(x, y, z);
        if (R.isAir(state)) continue;
        // hasLargeCollisionShape: the static shape leaves the unit cube, or the block has a
        // dynamic shape (no shape cache: always true), like moving blocks (B36)
        if (type === 1 && !collisionShapeOf(R, state).large && !DYNAMIC_SHAPE.has(level.blockOf(state).name)) continue;
        if (type === 2 && !movingPiston.is(state)) continue;
        const shape = collisionShapeAt(level, x, y, z, state, entity);
        if (shape.isFullBlock) {
          if (box.intersects(x, y, z, x + 1, y + 1, z + 1)) out.push({ shape, x, y, z });
        } else if (!shape.empty && shape.intersectsBox(box, x, y, z)) {
          out.push({ shape, x, y, z });
        }
      }
    }
  }
  return out;
}

/** Direction.axisStepOrder: Y first, then the axis with the larger movement (X on ties). */
export function axisStepOrder(dx, dz) {
  return Math.abs(dx) < Math.abs(dz) ? ['y', 'z', 'x'] : ['y', 'x', 'z'];
}

/** Shapes.collide over a list of colliders. */
export function collideShapes(axis, moving, colliders, distance) {
  for (const c of colliders) {
    if (Math.abs(distance) < 1e-7) return 0;
    distance = c.shape.collide(axis, moving, distance, c.x, c.y, c.z);
  }
  return distance;
}

/** Entity.collideWithShapes: resolve the movement axis by axis. Returns [dx, dy, dz]. */
export function collideWithShapes(movement, box, colliders) {
  if (!colliders.length) return movement.slice();
  const resolved = { x: 0, y: 0, z: 0 };
  const m = { x: movement[0], y: movement[1], z: movement[2] };
  for (const axis of axisStepOrder(m.x, m.z)) {
    const axisMovement = m[axis];
    if (axisMovement !== 0) {
      resolved[axis] = collideShapes(axis, box.move(resolved.x, resolved.y, resolved.z), colliders, axisMovement);
    }
  }
  return [resolved.x, resolved.y, resolved.z];
}

/** Entity.collideBoundingBox (block colliders only). */
export function collideBoundingBox(level, movement, box, entity = null) {
  const colliders = blockCollisions(level, box.expandTowards(movement[0], movement[1], movement[2]), entity);
  return collideWithShapes(movement, box, colliders);
}

/** CollisionGetter.findSupportingBlock: the colliding block closest to the entity's position. */
export function findSupportingBlock(level, position, box, entity = null) {
  let main = null, mainDistance = Number.MAX_VALUE;
  for (const c of blockCollisions(level, box, entity)) {
    const dx = c.x + 0.5 - position[0], dy = c.y + 0.5 - position[1], dz = c.z + 0.5 - position[2];
    const distance = dx * dx + dy * dy + dz * dz;
    if (distance < mainDistance || (distance === mainDistance && (main === null || compareVec3i(main, c) < 0))) {
      main = { x: c.x, y: c.y, z: c.z };
      mainDistance = distance;
    }
  }
  return main;
}

/** Vec3i.compareTo: y, then z, then x. */
function compareVec3i(a, b) {
  if (a.y !== b.y) return a.y - b.y;
  return a.z !== b.z ? a.z - b.z : a.x - b.x;
}

const lerp = (t, a, b) => a + t * (b - a);
const frac = v => v - floor(v);
const sign = v => (v === 0 ? 0 : v > 0 ? 1 : -1);

/**
 * BlockGetter.clip(from, to) with collision shapes and no fluids, reduced to
 * "did it hit a block" (what explosion exposure needs). BlockGetter.traverseBlocks.
 */
export function clipHits(level, from, to, entity = null) {
  if (from.x === to.x && from.y === to.y && from.z === to.z) return false;
  const R = level.registry;
  const test = (x, y, z) => {
    const state = level.getStateAt(x, y, z);
    if (R.isAir(state)) return false;
    return collisionShapeAt(level, x, y, z, state, entity).clipHits(from, to, x, y, z);
  };
  const toX = lerp(-1e-7, to.x, from.x), toY = lerp(-1e-7, to.y, from.y), toZ = lerp(-1e-7, to.z, from.z);
  const fromX = lerp(-1e-7, from.x, to.x), fromY = lerp(-1e-7, from.y, to.y), fromZ = lerp(-1e-7, from.z, to.z);
  let bx = floor(fromX), by = floor(fromY), bz = floor(fromZ);
  if (test(bx, by, bz)) return true;
  const dx = toX - fromX, dy = toY - fromY, dz = toZ - fromZ;
  const sx = sign(dx), sy = sign(dy), sz = sign(dz);
  const tdx = sx === 0 ? Number.MAX_VALUE : sx / dx;
  const tdy = sy === 0 ? Number.MAX_VALUE : sy / dy;
  const tdz = sz === 0 ? Number.MAX_VALUE : sz / dz;
  let tx = tdx * (sx > 0 ? 1 - frac(fromX) : frac(fromX));
  let ty = tdy * (sy > 0 ? 1 - frac(fromY) : frac(fromY));
  let tz = tdz * (sz > 0 ? 1 - frac(fromZ) : frac(fromZ));
  while (tx <= 1 || ty <= 1 || tz <= 1) {
    if (tx < ty) {
      if (tx < tz) { bx += sx; tx += tdx; } else { bz += sz; tz += tdz; }
    } else if (ty < tz) { by += sy; ty += tdy; } else { bz += sz; tz += tdz; }
    if (test(bx, by, bz)) return true;
  }
  return false;
}

export { AABB };
