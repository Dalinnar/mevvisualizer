// Port of ServerExplosion (26.3) for TNT: DESTROY_WITH_DECAY, no fire.
//
//  1. calculateExplodedPositions: 1352 rays from the 16^3 cube surface, each
//     with power radius * (0.7 + random * 0.6), stepping 0.3 and losing 0.225
//     per step plus (resistance + 0.3) * 0.3 in every non-air block. Positions
//     are collected in a Java HashSet (its order matters for step 3).
//  2. hurtEntities: entities within 2 * radius get knockback
//     (1 - distance) * exposure, exposure = share of sample points with a
//     clear line to the centre (getSeenPercent).
//  3. interactWithBlocks: the positions are shuffled with the level random and
//     each block's onExplosionHit runs: removed (TNT primes with a short fuse).
//
// Drops are not spawned yet (item entities). Fluids only count through the
// blocks that hold them (water/lava resistance 100).

import { BlockPos } from '../core/BlockPos.js';
import { JavaHashSet } from '../core/JavaHash.js';
import { AABB } from '../phys/AABB.js';
import { clipHits } from '../phys/Collision.js';

const f = Math.fround;
const FLUID_RESISTANCE = 100; // Fluids.WATER / LAVA explosion resistance

/**
 * Level.explode for a TNT-style explosion.
 * @returns {{ blocks: BlockPos[] }} the exploded positions (after the shuffle)
 */
export function explode(level, source, x, y, z, radius) {
  radius = f(radius);
  const explosion = { level, source, center: [x, y, z], radius };
  const toBlow = calculateExplodedPositions(explosion);
  hurtEntities(explosion);
  interactWithBlocks(explosion, toBlow);
  level.onExplosion?.(explosion, toBlow);
  return { blocks: toBlow };
}

/** ExplosionDamageCalculator.getBlockExplosionResistance (null = no resistance: air without fluid). */
function blockExplosionResistance(level, state) {
  const R = level.registry;
  const hasFluid = R.hasFluid(state);
  if (R.isAir(state) && !hasFluid) return null;
  return Math.max(f(R.getExplosionResistance(state)), hasFluid ? FLUID_RESISTANCE : 0);
}

function calculateExplodedPositions(explosion) {
  const { level, center, radius, source } = explosion;
  const toBlowSet = new JavaHashSet();
  for (let xx = 0; xx < 16; xx++) {
    for (let yy = 0; yy < 16; yy++) {
      for (let zz = 0; zz < 16; zz++) {
        if (!(xx === 0 || xx === 15 || yy === 0 || yy === 15 || zz === 0 || zz === 15)) continue;
        let xd = f(f(f(xx / f(15)) * 2) - 1);
        let yd = f(f(f(yy / f(15)) * 2) - 1);
        let zd = f(f(f(zz / f(15)) * 2) - 1);
        const d = Math.sqrt(xd * xd + yd * yd + zd * zd);
        xd /= d; yd /= d; zd /= d;
        let remainingPower = f(radius * f(f(0.7) + f(level.random.nextFloat() * f(0.6))));
        let xp = center[0], yp = center[1], zp = center[2];
        for (; remainingPower > 0; remainingPower = f(remainingPower - f(0.22500001))) {
          const pos = new BlockPos(Math.floor(xp), Math.floor(yp), Math.floor(zp));
          if (!level.isInValidBounds(pos)) break;
          const state = level.getBlockState(pos);
          let resistance = blockExplosionResistance(level, state);
          // EntityBasedExplosionDamageCalculator: the source entity may change it (primed TNT minecarts spare rails)
          if (resistance !== null && source?.getBlockExplosionResistance) resistance = source.getBlockExplosionResistance(level, pos, state, resistance);
          if (resistance !== null) remainingPower = f(remainingPower - f(f(resistance + f(0.3)) * f(0.3)));
          if (remainingPower > 0 && (source?.shouldBlockExplode?.(level, pos, state, remainingPower) ?? true)) toBlowSet.add(pos);
          xp += xd * f(0.3);
          yp += yd * f(0.3);
          zp += zd * f(0.3);
        }
      }
    }
  }
  return [...toBlowSet];
}

/** ServerExplosion.getSeenPercent */
export function getSeenPercent(level, center, entity) {
  const bb = entity.getBoundingBox();
  const xs = 1 / ((bb.maxX - bb.minX) * 2 + 1);
  const ys = 1 / ((bb.maxY - bb.minY) * 2 + 1);
  const zs = 1 / ((bb.maxZ - bb.minZ) * 2 + 1);
  const xOffset = (1 - Math.floor(1 / xs) * xs) / 2;
  const zOffset = (1 - Math.floor(1 / zs) * zs) / 2;
  if (xs < 0 || ys < 0 || zs < 0) return 0;
  let hits = 0, count = 0;
  const to = { x: center[0], y: center[1], z: center[2] };
  for (let xx = 0; xx <= 1; xx += xs) {
    for (let yy = 0; yy <= 1; yy += ys) {
      for (let zz = 0; zz <= 1; zz += zs) {
        const x = bb.minX + xx * (bb.maxX - bb.minX);
        const y = bb.minY + yy * (bb.maxY - bb.minY);
        const z = bb.minZ + zz * (bb.maxZ - bb.minZ);
        if (!clipHits(level, { x: x + xOffset, y, z: z + zOffset }, to, entity)) hits++;
        count++;
      }
    }
  }
  return f(hits / count);
}

function hurtEntities(explosion) {
  const { level, source, center, radius } = explosion;
  if (radius < f(1e-5)) return;
  const doubleRadius = f(radius * 2);
  const x0 = Math.floor(center[0] - doubleRadius - 1), x1 = Math.floor(center[0] + doubleRadius + 1);
  const y0 = Math.floor(center[1] - doubleRadius - 1), y1 = Math.floor(center[1] + doubleRadius + 1);
  const z0 = Math.floor(center[2] - doubleRadius - 1), z1 = Math.floor(center[2] + doubleRadius + 1);
  for (const entity of level.getEntities(source, new AABB(x0, y0, z0, x1, y1, z1))) {
    const dist = Math.sqrt(entity.distanceToSqr(center[0], center[1], center[2])) / doubleRadius;
    if (dist > 1) continue;
    // PrimedTnt uses its position, other entities their eyes
    const origin = entity.eyePosition();
    let dx = origin[0] - center[0], dy = origin[1] - center[1], dz = origin[2] - center[2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < f(1e-5)) { dx = dy = dz = 0; } else { dx /= len; dy /= len; dz /= len; }
    const knockbackMultiplier = 1;
    const exposure = getSeenPercent(level, center, entity);
    // ExplosionDamageCalculator.getEntityDamageAmount (vehicles break, other entities ignore it)
    const pow = (1 - dist) * exposure;
    entity.hurtByExplosion?.(explosion, f((pow * pow + pow) / 2 * 7 * doubleRadius + 1));
    const knockbackPower = (1 - dist) * exposure * knockbackMultiplier * (1 - 0);
    entity.push(dx * knockbackPower, dy * knockbackPower, dz * knockbackPower);
  }
}

function interactWithBlocks(explosion, targetBlocks) {
  const level = explosion.level;
  // Util.shuffle
  for (let i = targetBlocks.length; i > 1; i--) {
    const j = level.random.nextInt(i);
    const t = targetBlocks[i - 1]; targetBlocks[i - 1] = targetBlocks[j]; targetBlocks[j] = t;
  }
  for (const pos of targetBlocks) {
    const state = level.getBlockState(pos);
    level.blockOf(state).onExplosionHit(state, level, pos, explosion);
  }
}
