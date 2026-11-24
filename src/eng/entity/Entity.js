// Port of the parts of net.minecraft.world.entity.Entity that non-living
// entities need (26.3): position and bounding box, delta movement, gravity,
// Entity.move (block collision, onGround, collision flags, bounce, block speed
// factor), the supporting block, stepOn and entityInside effects.
//
// Fluids (EntityFluidInteraction): water and lava currents push the entity,
// fluid heights decide floating; lava sets it on fire and hurts it, water
// puts the fire out (fire damage every 20 ticks out of lava).
//
// Not ported yet: entity-entity collision, step-up (maxUpStep is 0 for the
// entities we have), portals, fire blocks, being stuck in berries,
// and the step-by-step inside-block walk (entityInside is applied to the blocks
// the final box touches).

import { AABB } from '../phys/AABB.js';
import { collideBoundingBox, findSupportingBlock } from '../phys/Collision.js';
import { BlockPos } from '../core/BlockPos.js';
import { JavaRandom } from '../core/JavaRandom.js';
import { SOUTH, WEST, NORTH, EAST } from '../core/Direction.js';
import { getFluidState, getFlow, normalize } from '../level/Fluids.js';

/** Direction.from2DDataValue order */
const BY_2D = [SOUTH, WEST, NORTH, EAST];

const f = Math.fround;
/** Mth.equal: |a - b| < 1.0E-5F */
const mthEqual = (a, b) => Math.abs(b - a) < f(1e-5);

export class Entity {
  /** Java class chain names for isA (instanceof by name); subclasses extend it. */
  static classes = ['Entity'];

  /**
   * @param {any} level
   * @param {string} type entity type id, e.g. 'minecraft:tnt'
   * @param {number} width EntityDimensions width (float)
   * @param {number} height EntityDimensions height (float)
   */
  constructor(level, type, width, height) {
    this.level = level;
    this.type = type;
    this.id = ++level.entityCounter; // Entity.ENTITY_COUNTER
    this.width = f(width);
    this.height = f(height);
    this.position = [0, 0, 0];
    this.xo = 0; this.yo = 0; this.zo = 0;
    this.deltaMovement = [0, 0, 0];
    this.box = new AABB(0, 0, 0, 0, 0, 0);
    this.blockPosition = new BlockPos(0, 0, 0);
    this.onGround = false;
    this.horizontalCollision = false;
    this.verticalCollision = false;
    this.verticalCollisionBelow = false;
    this.minorHorizontalCollision = false;
    /** Optional<BlockPos>: null = empty */
    this.mainSupportingBlockPos = null;
    this.onGroundNoBlocks = false;
    this.fallDistance = 0;
    /** Entity.stuckSpeedMultiplier: null = Vec3.ZERO */
    this.stuckSpeedMultiplier = null;
    this.tickCount = 0;
    this.removed = false;
    this.noPhysics = false;
    this.sectionKey = null;
    this.pistonDeltas = [0, 0, 0];
    this.pistonDeltasGameTime = -1;
    this.yRot = 0; this.yRotO = 0; this.xRot = 0;
    /** EntityType eye height (default 85% of the height) */
    this.eyeHeight = f(this.height * 0.85);
    /** Entity.random: every entity has its own (seeded from the id here, so runs repeat) */
    this.random = new JavaRandom(BigInt(this.id) * 0x9E3779B97F4A7C15n);
    this.firstTick = true;
    this.wasTouchingWater = false;
    /** EntityFluidInteraction trackers: highest fluid height per fluid type id */
    this.fluidTrackers = new Map();
    this.fluidCurrents = null;
    /** Entity.remainingFireTicks starts at -getFireImmuneTicks() */
    this.remainingFireTicks = -1;
  }

  // ---- fluids and fire ----------------------------------------------------------------

  isPushedByFluid() { return true; }
  fireImmune() { return false; }
  isOnFire() { return !this.fireImmune() && this.remainingFireTicks > 0; }
  /** Entity.hurtServer: only entities with health react (items). */
  hurtServer(damageTypeTag, damage) { return false; }

  /** Entity.getFluidInteractionBox */
  getFluidInteractionBox() { return this.box.deflate(0.001); }

  /** Height of the fluid ('water' / 'lava') above the bottom of the box, from the last update. */
  getFluidHeight(kind) {
    let height = 0;
    for (const t of this.fluidTrackers.values()) if (t.kind === kind && t.height > height) height = t.height;
    return height;
  }
  isInWater() { return this.wasTouchingWater; }
  isInLava() { return !this.firstTick && this.getFluidHeight('lava') > 0; }

  /** EntityFluidInteraction.update: fluid heights and the currents of the fluids the box is in. */
  updateFluidTrackers(ignoreCurrent) {
    // Tracker.reset: a tracker that saw no fluid last time is dropped
    for (const [id, t] of this.fluidTrackers) {
      if (t.height === 0) this.fluidTrackers.delete(id); else t.height = 0;
    }
    const currents = { water: { height: 0, acc: [0, 0, 0], count: 0 }, lava: { height: 0, acc: [0, 0, 0], count: 0 } };
    this.fluidCurrents = currents;
    const box = this.getFluidInteractionBox();
    const x0 = Math.floor(box.minX), y0 = Math.floor(box.minY), z0 = Math.floor(box.minZ);
    const x1 = Math.ceil(box.maxX) - 1, y1 = Math.ceil(box.maxY) - 1, z1 = Math.ceil(box.maxZ) - 1;
    const entityY = this.box.minY;
    const level = this.level;
    let lastType = null, tracker = null, current = null;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const pos = new BlockPos(x, y, z);
          const fs = getFluidState(level, pos);
          if (fs.isEmpty()) continue;
          const fluidTop = y + fs.getHeight(level, pos);
          if (fluidTop < box.minY) continue;
          if (fs.type !== lastType) {
            lastType = fs.type;
            tracker = this.fluidTrackers.get(fs.type.id);
            if (!tracker) this.fluidTrackers.set(fs.type.id, (tracker = { kind: fs.type.kind, height: 0 }));
            if (!ignoreCurrent) current = currents[fs.type.kind];
          }
          tracker.height = Math.max(fluidTop - entityY, tracker.height);
          if (current) {
            let flow = getFlow(level, pos, fs);
            current.height = Math.max(tracker.height, current.height);
            if (current.height < 0.4) flow = flow.map(v => v * current.height);
            current.acc = [current.acc[0] + flow[0], current.acc[1] + flow[1], current.acc[2] + flow[2]];
            current.count++;
          }
        }
      }
    }
    return lastType !== null;
  }

  /** EntityFluidInteraction.CurrentAccumulator.applyTo (non-player: the normalized sum). */
  applyCurrent(kind, scale) {
    const c = this.fluidCurrents?.[kind];
    if (!c || c.count === 0) return;
    const a = c.acc;
    if (a[0] * a[0] + a[1] * a[1] + a[2] * a[2] < f(1e-5)) return;
    let impulse = normalize(a).map(v => v * scale);
    const old = this.deltaMovement;
    if (Math.abs(old[0]) < 0.003 && Math.abs(old[2]) < 0.003
      && Math.sqrt(impulse[0] * impulse[0] + impulse[1] * impulse[1] + impulse[2] * impulse[2]) < 0.0045000000000000005) {
      impulse = normalize(impulse).map(v => v * 0.0045000000000000005);
    }
    this.setDeltaMovement(old[0] + impulse[0], old[1] + impulse[1], old[2] + impulse[2]);
  }

  /** Entity.updateFluidInteraction */
  updateFluidInteraction() {
    const pushed = this.isPushedByFluid();
    const inAnyFluid = this.updateFluidTrackers(!pushed);
    const inWater = this.getFluidHeight('water') > 0;
    const inLava = this.getFluidHeight('lava') > 0;
    if (inWater) this.fallDistance = 0;
    this.wasTouchingWater = inWater;
    if (pushed) {
      if (inWater) this.applyCurrent('water', 0.014);
      if (inLava) this.applyCurrent('lava', 0.0023333333333333335);
    }
    return inAnyFluid;
  }

  /** Entity.baseTick (the parts non-living entities need). */
  baseTick() {
    this.updateFluidInteraction();
    if (this.remainingFireTicks > 0) {
      if (this.fireImmune()) {
        this.clearFire();
      } else {
        if (this.remainingFireTicks % 20 === 0 && !this.isInLava()) this.hurtServer('is_fire', 1); // onFire
        this.remainingFireTicks--;
      }
    }
    if (this.isInLava()) this.fallDistance = f(this.fallDistance * 0.5);
    this.checkBelowWorld();
    this.firstTick = false;
  }

  clearFire() { this.remainingFireTicks = Math.min(0, this.remainingFireTicks); }
  /** Entity.igniteForTicks */
  igniteForTicks(ticks) { if (this.remainingFireTicks < ticks) this.remainingFireTicks = ticks; }
  lavaIgnite() { if (!this.fireImmune()) this.igniteForTicks(300); }
  lavaHurt() { if (!this.fireImmune()) this.hurtServer('is_fire', 4); }

  /** instanceof by vanilla class name, e.g. isA('AbstractMinecart'). */
  isA(name) { return this.constructor.classes.includes(name); }

  isPushable() { return false; }

  /** Entity.checkBelowWorld (from baseTick): more than 64 blocks under the bottom of the world it is removed. */
  checkBelowWorld() {
    if (this.position[1] < this.level.minY - 64) this.onBelowWorld();
  }

  onBelowWorld() { this.discard(); }

  /** Entity.makeStuckInBlock: the next move is multiplied by speedMultiplier ([x, y, z]); resets the fall distance. */
  makeStuckInBlock(state, speedMultiplier) {
    this.fallDistance = 0;
    this.stuckSpeedMultiplier = speedMultiplier;
  }

  /** Entity.blocksBuilding: blocks cannot be placed into it (TNT, falling blocks, minecarts, mobs). */
  blocksBuilding() { return false; }

  /** Entity.getEyePosition */
  eyePosition() { return [this.position[0], this.position[1] + this.eyeHeight, this.position[2]]; }

  /** Entity.getDirection: Direction.fromYRot(yRot) */
  getDirection() { return BY_2D[Math.floor(this.yRot / 90 + 0.5) & 3]; }

  setYRot(v) { if (Number.isFinite(v)) this.yRot = f(v); }
  setXRot(v) { if (Number.isFinite(v)) this.xRot = f(v); }

  /** Block.fallOn default -> Entity.causeFallDamage (only TNT minecarts react). */
  causeFallDamage(fallDistance) { return false; }

  get x() { return this.position[0]; }
  get y() { return this.position[1]; }
  get z() { return this.position[2]; }

  getBoundingBox() { return this.box; }

  /** EntityDimensions.makeBoundingBox: width/2 as a float. */
  makeBoundingBox(x, y, z) {
    const w = f(this.width / 2);
    return new AABB(x - w, y, z - w, x + w, y + this.height, z + w);
  }

  setPos(x, y, z) {
    this.setPosRaw(x, y, z);
    this.box = this.makeBoundingBox(x, y, z);
  }

  setPosRaw(x, y, z) {
    const p = this.position;
    if (p[0] !== x || p[1] !== y || p[2] !== z) {
      this.position = [x, y, z];
      const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
      if (fx !== this.blockPosition.x || fy !== this.blockPosition.y || fz !== this.blockPosition.z) {
        this.blockPosition = new BlockPos(fx, fy, fz);
      }
      this.level.entities?.onMove(this);
    }
  }

  setDeltaMovement(x, y, z) {
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) this.deltaMovement = [x, y, z];
  }

  /** Entity.push (used by explosions). */
  push(x, y, z) {
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      const d = this.deltaMovement;
      this.setDeltaMovement(d[0] + x, d[1] + y, d[2] + z);
    }
  }

  getDefaultGravity() { return 0; }
  getGravity() { return this.getDefaultGravity(); }
  applyGravity() {
    const g = this.getGravity();
    if (g !== 0) { const d = this.deltaMovement; this.setDeltaMovement(d[0], d[1] - g, d[2]); }
  }
  getAirDrag() { return f(0.98); }
  getEntityBounciness() { return 0; }
  isSuppressingBounce() { return false; }
  isLiving() { return false; }

  /** Entity.getY(progress) */
  getYAt(progress) { return this.position[1] + this.height * progress; }

  distanceToSqr(x, y, z) {
    const dx = this.position[0] - x, dy = this.position[1] - y, dz = this.position[2] - z;
    return dx * dx + dy * dy + dz * dz;
  }

  /** ServerLevel.tickNonPassenger -> Entity.commonTick */
  commonTick() {
    this.xo = this.position[0]; this.yo = this.position[1]; this.zo = this.position[2];
    this.yRotO = this.yRot;
    this.tickCount++;
  }

  tick() {}

  discard() {
    if (this.removed) return;
    this.removed = true;
    this.level.removeEntity(this);
  }

  // ---- movement ---------------------------------------------------------------------

  /** Entity.getPistonPushReaction: every entity can be pushed and pulled (honey). */
  getPistonPushReaction() { return 'PUSH_PULL'; }

  isSupportedBy(pos) {
    const m = this.mainSupportingBlockPos;
    return !!m && m.x === pos.x && m.y === pos.y && m.z === pos.z;
  }

  /** Entity.limitPistonMovement: pistons move an entity at most 0.51 per axis per game tick. */
  limitPistonMovement(vec) {
    if (vec[0] * vec[0] + vec[1] * vec[1] + vec[2] * vec[2] <= 1e-7) return vec;
    const time = this.level.gameTime;
    if (time !== this.pistonDeltasGameTime) { this.pistonDeltas = [0, 0, 0]; this.pistonDeltasGameTime = time; }
    for (let i = 0; i < 3; i++) {
      if (vec[i] !== 0) {
        const v = Math.min(0.51, Math.max(-0.51, vec[i] + this.pistonDeltas[i]));
        const a = v - this.pistonDeltas[i];
        this.pistonDeltas[i] = v;
        if (Math.abs(a) <= f(1e-5)) return [0, 0, 0];
        const out = [0, 0, 0];
        out[i] = a;
        return out;
      }
    }
    return [0, 0, 0];
  }

  /** Entity.move(moverType, delta) for a server-side, non-player entity; moverType 'self' or 'piston'. */
  move(delta, moverType = 'self') {
    if (this.noPhysics) {
      this.setPos(this.position[0] + delta[0], this.position[1] + delta[1], this.position[2] + delta[2]);
      this.horizontalCollision = this.verticalCollision = this.verticalCollisionBelow = this.minorHorizontalCollision = false;
      return;
    }
    if (moverType === 'piston') {
      delta = this.limitPistonMovement(delta);
      if (delta[0] === 0 && delta[1] === 0 && delta[2] === 0) return;
    }
    // stuck in a cobweb / powder snow (makeStuckInBlock last tick): the move is scaled and the motion cleared
    const stuck = this.stuckSpeedMultiplier;
    if (stuck && stuck[0] * stuck[0] + stuck[1] * stuck[1] + stuck[2] * stuck[2] > 1e-7) {
      if (moverType !== 'piston') delta = [delta[0] * stuck[0], delta[1] * stuck[1], delta[2] * stuck[2]];
      this.stuckSpeedMultiplier = null;
      this.setDeltaMovement(0, 0, 0);
    }
    const movement = this.collide(delta);
    const movementLength = movement[0] * movement[0] + movement[1] * movement[1] + movement[2] * movement[2];
    const deltaLength = delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2];
    if (movementLength > 1e-7 || deltaLength - movementLength < 1e-7) {
      // (fall distance reset by clipping to a fall-damage-resetting block: not needed yet)
      this.setPos(this.position[0] + movement[0], this.position[1] + movement[1], this.position[2] + movement[2]);
    }
    const xCollision = !mthEqual(delta[0], movement[0]);
    const zCollision = !mthEqual(delta[2], movement[2]);
    this.horizontalCollision = xCollision || zCollision;
    const movedVertically = Math.abs(delta[1]) > 0;
    // isLocalInstanceAuthoritative() is true for server entities
    this.verticalCollision = delta[1] !== movement[1];
    this.verticalCollisionBelow = this.verticalCollision && delta[1] < 0;
    this.setOnGroundWithMovement(this.verticalCollisionBelow, this.horizontalCollision, movement);
    this.minorHorizontalCollision = false;

    const effectPos = this.getOnPosLegacy();
    const effectState = this.level.getBlockState(effectPos);
    this.checkFallDamage(movement[1], this.onGround, effectState, effectPos);
    if (this.removed) return;
    if ((movedVertically && this.verticalCollision) || this.horizontalCollision) {
      this.restituteMovementAfterCollisions(effectState, xCollision, zCollision, movement);
    }
    const speed = this.getBlockSpeedFactor();
    const d = this.deltaMovement;
    this.setDeltaMovement(d[0] * speed, d[1], d[2] * speed);
  }

  /** Entity.collide (no step-up: maxUpStep is 0 for the entities we have). */
  collide(movement) {
    if (movement[0] === 0 && movement[1] === 0 && movement[2] === 0) return movement.slice();
    return collideBoundingBox(this.level, movement, this.box, this);
  }

  setOnGroundWithMovement(onGround, horizontalCollision, movement) {
    this.onGround = onGround;
    this.horizontalCollision = horizontalCollision;
    this.checkSupportingBlock(onGround, movement);
  }

  checkSupportingBlock(onGround, movement) {
    if (onGround) {
      const b = this.box;
      const testArea = new AABB(b.minX, b.minY - 1e-6, b.minZ, b.maxX, b.minY, b.maxZ);
      let supportingBlock = findSupportingBlock(this.level, this.position, testArea, this);
      if (supportingBlock !== null || this.onGroundNoBlocks) {
        this.mainSupportingBlockPos = supportingBlock;
      } else if (movement) {
        supportingBlock = findSupportingBlock(this.level, this.position, testArea.move(-movement[0], 0, -movement[2]), this);
        this.mainSupportingBlockPos = supportingBlock;
      }
      this.onGroundNoBlocks = supportingBlock === null;
    } else {
      this.onGroundNoBlocks = false;
      this.mainSupportingBlockPos = null;
    }
  }

  getOnPosLegacy() { return this.getOnPos(f(0.2)); }
  getBlockPosBelowThatAffectsMyMovement() { return this.getOnPos(f(0.500001)); }

  getOnPos(offset) {
    const main = this.mainSupportingBlockPos;
    if (main) {
      const pos = new BlockPos(main.x, main.y, main.z);
      if (!(offset > f(1e-5))) return pos;
      const below = this.level.getBlockState(pos);
      const L = this.level;
      const fenceLike = (offset <= 0.5 && L.isInTag(below, 'fences')) || L.isInTag(below, 'walls') || L.blockOf(below).isA('FenceGateBlock');
      return fenceLike ? pos : new BlockPos(pos.x, Math.floor(this.position[1] - offset), pos.z);
    }
    return new BlockPos(Math.floor(this.position[0]), Math.floor(this.position[1] - offset), Math.floor(this.position[2]));
  }

  checkFallDamage(ya, onGround, onState, pos) {
    if (ya < 0) this.fallDistance -= f(ya);
    if (onGround) {
      if (this.fallDistance > 0) {
        const block = this.level.blockOf(onState);
        if (block.fallOn) block.fallOn(this.level, onState, pos, this, this.fallDistance);
        else this.causeFallDamage(this.fallDistance);
      }
      this.fallDistance = 0;
    }
  }

  restituteMovementAfterCollisions(effectState, xCollision, zCollision, movement) {
    let restitution = this.isSuppressingBounce() ? 0 : this.getEntityBounciness();
    const cur = this.deltaMovement;
    const after = cur.slice();
    if (xCollision) after[0] = -cur[0] * restitution;
    if (zCollision) after[2] = -cur[2] * restitution;
    if (this.verticalCollision) {
      if (this.verticalCollisionBelow) {
        const R = this.level.registry;
        restitution = !(-cur[1] <= this.getGravity()) && !this.isSuppressingBounce() && !this.level.isInTag(effectState, 'suppresses_bounce')
          ? Math.max(restitution, this.getBlockBounciness(effectState, R))
          : 0;
      }
      let gravityCompensation, effectiveDrag;
      if (restitution > 0) {
        const portionWithMovement = movement[1] / cur[1];
        gravityCompensation = portionWithMovement * this.getGravity();
        effectiveDrag = 1 + portionWithMovement * (this.getAirDrag() - 1); // Mth.lerp(portion, 1, airDrag)
      } else {
        gravityCompensation = 0;
        effectiveDrag = 1;
      }
      after[1] = (gravityCompensation - cur[1]) * effectiveDrag * restitution;
    }
    this.setDeltaMovement(after[0], after[1], after[2]);
  }

  getBlockBounciness(state, R) {
    let b = f(R.getBounceRestitution(state));
    if (!this.isLiving()) b = f(b * f(0.8));
    return b;
  }

  /** Entity.getBlockSpeedFactor (water and bubble columns keep their own factor). */
  getBlockSpeedFactor() {
    const R = this.level.registry;
    const state = this.level.getBlockState(this.blockPosition);
    const here = R.getSpeedFactor(state);
    const name = this.level.blockOf(state).name;
    if (name === 'minecraft:water' || name === 'minecraft:bubble_column') return here;
    return here === 1 ? R.getSpeedFactor(this.level.getBlockState(this.getBlockPosBelowThatAffectsMyMovement())) : here;
  }

  /**
   * Entity.applyEffectsFromBlocks: stepOn the block below, entityInside the
   * blocks touched, then the fluids touched (lava: ignite then hurt; water:
   * extinguish), applied in InsideBlockEffectType order.
   */
  applyEffectsFromBlocks() {
    const L = this.level;
    if (this.removed || this.noPhysics) return;
    const previousFireTicks = this.remainingFireTicks;
    let lava = false, water = false;
    if (this.onGround) {
      const pos = this.getOnPosLegacy();
      const state = L.getBlockState(pos);
      L.blockOf(state).stepOn?.(L, pos, state, this);
    }
    const b = this.box.deflate(1e-5);
    for (let x = Math.floor(b.minX); x <= Math.floor(b.maxX); x++) {
      for (let y = Math.floor(b.minY); y <= Math.floor(b.maxY); y++) {
        for (let z = Math.floor(b.minZ); z <= Math.floor(b.maxZ); z++) {
          const pos = new BlockPos(x, y, z);
          const state = L.getBlockState(pos);
          if (L.registry.isAir(state)) continue;
          L.blockOf(state).entityInside?.(state, L, pos, this);
          if (this.removed) return;
          if (L.registry.hasFluid(state)) {
            const fs = getFluidState(L, pos);
            if (b.minY <= y + fs.getHeight(L, pos)) { if (fs.isLava()) lava = true; else water = true; }
          }
        }
      }
    }
    if (lava) { this.lavaIgnite(); if (!this.removed) this.lavaHurt(); }
    if (water && !this.removed) this.clearFire();
    const wasIgnitedThisTick = this.remainingFireTicks > previousFireTicks;
    if (!this.isOnFire() && !wasIgnitedThisTick) this.remainingFireTicks = -1;
  }
}
