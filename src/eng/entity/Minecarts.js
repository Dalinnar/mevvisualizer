// Ports of AbstractMinecart with OldMinecartBehavior (the default; the new
// behaviour is behind the minecart_improvements experiment), and the minecart
// types (26.3): Minecart, MinecartChest, MinecartHopper, MinecartTNT,
// MinecartFurnace (+ AbstractMinecartContainer).
//
// On rails: slopes add 1/128 a tick, powered rails boost by 0.06 (or start a
// still cart away from a solid block) and unpowered ones brake, speed is capped
// at 0.4 a tick (furnace carts 0.2), carts slow down by 0.96 a tick (container
// carts by 0.98 + emptiness/1000), activator rails call activateMinecart,
// detector rails see the cart through entityInside. Off rails they fall and
// slide (x0.5 on the ground, x0.95 in the air). Carts push each other.
//
// Hopper carts pull from containers and pick up item entities; a destroyed
// cart drops itself as an item, container carts also spill their contents.
//
// Not simulated: riders (players/mobs), water, lava, portals.

import { Entity } from './Entity.js';
import { BlockPos } from '../core/BlockPos.js';
import { isRail } from '../blocks/RailBlocks.js';
import { ItemStack } from '../item/ItemStack.js';
import { getRedstoneSignalFromContainer } from '../blockentity/Containers.js';
import { suckInItems, addItemEntity } from '../blockentity/HopperBlockEntity.js';
import { spawnAtLocation, dropContents } from './ItemEntity.js';
import { explode } from '../level/Explosion.js';
import * as Mth from '../core/Mth.js';

const f = Math.fround;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const hdist = d => Math.sqrt(d[0] * d[0] + d[2] * d[2]);

/** AbstractMinecart.EXITS: [exit0, exit1] as [dx, dy, dz] per rail shape. */
const EXITS = {
  north_south: [[0, 0, -1], [0, 0, 1]],
  east_west: [[-1, 0, 0], [1, 0, 0]],
  ascending_east: [[-1, -1, 0], [1, 0, 0]],
  ascending_west: [[-1, 0, 0], [1, -1, 0]],
  ascending_north: [[0, 0, -1], [0, -1, 1]],
  ascending_south: [[0, -1, -1], [0, 0, 1]],
  south_east: [[0, 0, 1], [1, 0, 0]],
  south_west: [[0, 0, 1], [-1, 0, 0]],
  north_west: [[0, 0, -1], [-1, 0, 0]],
  north_east: [[0, 0, -1], [1, 0, 0]],
};

const railShape = (level, state) => level.blockOf(state).get(state, 'shape');

export class AbstractMinecart extends Entity {
  static classes = ['AbstractMinecart', 'VehicleEntity', 'Entity'];
  blocksBuilding() { return true; }

  constructor(level, type, x, y, z) {
    super(level, type, 0.98, 0.7);
    this.onRails = false;
    this.flipped = false;
    this.firstTick = true;
    this.damage = 0;
    this.hurtTime = 0;
    this.setInitialPos(x, y, z);
  }

  setInitialPos(x, y, z) {
    this.setPos(x, y, z);
    this.xo = x; this.yo = y; this.zo = z;
  }

  isPushable() { return true; }
  isRideable() { return false; }
  isFurnace() { return false; }
  isVehicle() { return false; } // no passengers

  getDefaultGravity() { return 0.04; }
  getAirDrag() { return f(0.95); }

  /** On rails the block speed factor is always 1. */
  getBlockSpeedFactor() {
    return this.level.isInTag(this.level.getBlockState(this.blockPosition), 'rails') ? 1 : super.getBlockSpeedFactor();
  }

  /** The block this cart displays (chest, hopper, TNT, furnace) or null. */
  getDisplayBlock() { return null; }
  /** AbstractMinecart.getDefaultDisplayOffset: how many pixels up the block sits (renderer only). */
  getDisplayOffset() { return 6; }

  tick() {
    if (this.hurtTime > 0) this.hurtTime--;
    if (this.damage > 0) this.damage = f(this.damage - 1);
    this.checkBelowWorld();
    if (this.removed) return;
    this.behaviorTick();
    this.firstTick = false;
  }

  // ---- OldMinecartBehavior ------------------------------------------------------------

  behaviorTick() {
    const level = this.level;
    this.applyGravity();
    const pos = this.getCurrentBlockPosOrRailBelow();
    const state = level.getBlockState(pos);
    const onRails = isRail(level, state);
    this.onRails = onRails;
    if (onRails) {
      this.moveAlongTrack();
      if (level.blockOf(state).name === 'minecraft:activator_rail') {
        this.activateMinecart(pos.x, pos.y, pos.z, level.blockOf(state).get(state, 'powered'));
      }
    } else {
      this.comeOffTrack();
    }
    this.applyEffectsFromBlocks();
    this.setXRot(0);
    const xDiff = this.xo - this.position[0];
    const zDiff = this.zo - this.position[2];
    if (xDiff * xDiff + zDiff * zDiff > 0.001) {
      this.setYRot(f(Mth.atan2(zDiff, xDiff) * 180 / Math.PI));
      if (this.flipped) this.setYRot(f(this.yRot + 180));
    }
    const rotDiff = Mth.wrapDegreesF(f(this.yRot - this.yRotO));
    if (rotDiff < -170 || rotDiff >= 170) {
      this.setYRot(f(this.yRot + 180));
      this.flipped = !this.flipped;
    }
    this.setXRot(f(this.xRot % 360));
    this.setYRot(f(this.yRot % 360));
    if (!this.removed) this.pushAndPickupEntities();
  }

  /** AbstractMinecart.getCurrentBlockPosOrRailBelow (old movement) */
  getCurrentBlockPosOrRailBelow() {
    const xt = Math.floor(this.position[0]), zt = Math.floor(this.position[2]);
    let yt = Math.floor(this.position[1]);
    if (this.level.isInTag(this.level.getStateAt(xt, yt - 1, zt), 'rails')) yt--;
    return new BlockPos(xt, yt, zt);
  }

  getMaxSpeed() { return 0.4; }
  getSlowdownFactor() { return this.isVehicle() ? 0.997 : 0.96; }

  activateMinecart(x, y, z, powered) {}

  comeOffTrack() {
    const maxSpeed = this.getMaxSpeed();
    const d = this.deltaMovement;
    this.setDeltaMovement(clamp(d[0], -maxSpeed, maxSpeed), d[1], clamp(d[2], -maxSpeed, maxSpeed));
    if (this.onGround) { const m = this.deltaMovement; this.setDeltaMovement(m[0] * 0.5, m[1] * 0.5, m[2] * 0.5); }
    this.move(this.deltaMovement);
    if (!this.onGround) { const m = this.deltaMovement, k = this.getAirDrag(); this.setDeltaMovement(m[0] * k, m[1] * k, m[2] * k); }
  }

  /** AbstractMinecart.move (old): Entity.move, then the block effects at the new position. */
  move(delta, moverType = 'self') {
    super.move(delta, moverType);
    this.applyEffectsFromBlocks();
  }

  /** AbstractMinecart.applyNaturalSlowdown */
  applyNaturalSlowdown(m) {
    const k = this.getSlowdownFactor();
    return [m[0] * k, 0 * m[1], m[2] * k];
  }

  isRedstoneConductor(pos) { return this.level.registry.isRedstoneConductor(this.level.getBlockState(pos)); }

  moveAlongTrack() {
    const level = this.level;
    const pos = this.getCurrentBlockPosOrRailBelow();
    const state = level.getBlockState(pos);
    this.fallDistance = 0;
    let x = this.position[0], y = this.position[1], z = this.position[2];
    const oldPos = this.getPos(x, y, z);
    y = pos.y;
    let powerTrack = false, haltTrack = false;
    const block = level.blockOf(state);
    if (block.name === 'minecraft:powered_rail') {
      powerTrack = block.get(state, 'powered');
      haltTrack = !powerTrack;
    }
    const slideSpeed = 0.0078125;
    let m = this.deltaMovement;
    const shape = railShape(level, state);
    switch (shape) {
      case 'ascending_east': this.setDeltaMovement(m[0] - slideSpeed, m[1], m[2]); y++; break;
      case 'ascending_west': this.setDeltaMovement(m[0] + slideSpeed, m[1], m[2]); y++; break;
      case 'ascending_north': this.setDeltaMovement(m[0], m[1], m[2] + slideSpeed); y++; break;
      case 'ascending_south': this.setDeltaMovement(m[0], m[1], m[2] - slideSpeed); y++; break;
    }
    m = this.deltaMovement;
    const [exit0, exit1] = EXITS[shape];
    let xD = exit1[0] - exit0[0];
    let zD = exit1[2] - exit0[2];
    const length = Math.sqrt(xD * xD + zD * zD);
    const flip = m[0] * xD + m[2] * zD;
    if (flip < 0) { xD = -xD; zD = -zD; }
    const pow = Math.min(2, hdist(m));
    this.setDeltaMovement(pow * xD / length, m[1], pow * zD / length);
    // (riders steering the cart: not simulated)
    if (haltTrack) {
      const speedLength = hdist(this.deltaMovement);
      if (speedLength < 0.03) this.setDeltaMovement(0, 0, 0);
      else { const d = this.deltaMovement; this.setDeltaMovement(d[0] * 0.5, d[1] * 0, d[2] * 0.5); }
    }
    const x0 = pos.x + 0.5 + exit0[0] * 0.5, z0 = pos.z + 0.5 + exit0[2] * 0.5;
    const x1 = pos.x + 0.5 + exit1[0] * 0.5, z1 = pos.z + 0.5 + exit1[2] * 0.5;
    xD = x1 - x0;
    zD = z1 - z0;
    let progress;
    if (xD === 0) progress = z - pos.z;
    else if (zD === 0) progress = x - pos.x;
    else progress = ((x - x0) * xD + (z - z0) * zD) * 2;
    x = x0 + xD * progress;
    z = z0 + zD * progress;
    this.setPos(x, y, z);
    const scale = this.isVehicle() ? 0.75 : 1;
    const maxSpeed = this.getMaxSpeed();
    m = this.deltaMovement;
    this.move([clamp(scale * m[0], -maxSpeed, maxSpeed), 0, clamp(scale * m[2], -maxSpeed, maxSpeed)]);
    if (this.removed) return;
    const fx = Math.floor(this.position[0]) - pos.x, fz = Math.floor(this.position[2]) - pos.z;
    if (exit0[1] !== 0 && fx === exit0[0] && fz === exit0[2]) {
      this.setPos(this.position[0], this.position[1] + exit0[1], this.position[2]);
    } else if (exit1[1] !== 0 && fx === exit1[0] && fz === exit1[2]) {
      this.setPos(this.position[0], this.position[1] + exit1[1], this.position[2]);
    }
    const slowed = this.applyNaturalSlowdown(this.deltaMovement);
    this.setDeltaMovement(slowed[0], slowed[1], slowed[2]);
    const newPos = this.getPos(this.position[0], this.position[1], this.position[2]);
    if (newPos !== null && oldPos !== null) {
      const speed = (oldPos[1] - newPos[1]) * 0.05;
      const v = this.deltaMovement;
      const otherPow = hdist(v);
      if (otherPow > 0) this.setDeltaMovement(v[0] * ((otherPow + speed) / otherPow), v[1], v[2] * ((otherPow + speed) / otherPow));
      this.setPos(this.position[0], newPos[1], this.position[2]);
    }
    const xn = Math.floor(this.position[0]), zn = Math.floor(this.position[2]);
    if (xn !== pos.x || zn !== pos.z) {
      const v = this.deltaMovement;
      const otherPow = hdist(v);
      this.setDeltaMovement(otherPow * (xn - pos.x), v[1], otherPow * (zn - pos.z));
    }
    if (powerTrack) {
      const v = this.deltaMovement;
      const speedLength = hdist(v);
      if (speedLength > 0.01) {
        this.setDeltaMovement(v[0] + v[0] / speedLength * 0.06, v[1], v[2] + v[2] / speedLength * 0.06);
      } else {
        let dx = v[0], dz = v[2];
        if (shape === 'east_west') {
          if (this.isRedstoneConductor(pos.west())) dx = 0.02;
          else if (this.isRedstoneConductor(pos.east())) dx = -0.02;
        } else {
          if (shape !== 'north_south') return;
          if (this.isRedstoneConductor(pos.north())) dz = 0.02;
          else if (this.isRedstoneConductor(pos.south())) dz = -0.02;
        }
        this.setDeltaMovement(dx, v[1], dz);
      }
    }
  }

  /** OldMinecartBehavior.getPos: the point on the rail at (x, z), or null off rails. */
  getPos(x, y, z) {
    const level = this.level;
    const xt = Math.floor(x), zt = Math.floor(z);
    let yt = Math.floor(y);
    if (level.isInTag(level.getStateAt(xt, yt - 1, zt), 'rails')) yt--;
    const state = level.getStateAt(xt, yt, zt);
    if (!isRail(level, state)) return null;
    const [exit0, exit1] = EXITS[railShape(level, state)];
    const x0 = xt + 0.5 + exit0[0] * 0.5, y0 = yt + 0.0625 + exit0[1] * 0.5, z0 = zt + 0.5 + exit0[2] * 0.5;
    const x1 = xt + 0.5 + exit1[0] * 0.5, y1 = yt + 0.0625 + exit1[1] * 0.5, z1 = zt + 0.5 + exit1[2] * 0.5;
    const xD = x1 - x0, yD = (y1 - y0) * 2, zD = z1 - z0;
    let progress;
    if (xD === 0) progress = z - zt;
    else if (zD === 0) progress = x - xt;
    else progress = ((x - x0) * xD + (z - z0) * zD) * 2;
    x = x0 + xD * progress;
    y = y0 + yD * progress;
    z = z0 + zD * progress;
    if (yD < 0) y++;
    else if (yD > 0) y += 0.5;
    return [x, y, z];
  }

  /** OldMinecartBehavior.pushAndPickupEntities: push touching minecarts (no riders here). */
  pushAndPickupEntities() {
    const hitbox = this.box.inflate(f(0.2), 0, f(0.2));
    for (const other of this.level.getEntities(this, hitbox)) {
      if (other.isPushable() && other.isA('AbstractMinecart')) other.pushEntity(this);
    }
  }

  /** AbstractMinecart.push(Entity): `entity` pushes this cart. */
  pushEntity(entity) {
    if (entity.noPhysics || this.noPhysics) return;
    let xa = entity.position[0] - this.position[0];
    let za = entity.position[2] - this.position[2];
    let dd = xa * xa + za * za;
    if (dd < f(1e-4)) return;
    dd = Math.sqrt(dd);
    xa /= dd; za /= dd;
    let pow = 1 / dd;
    if (pow > 1) pow = 1;
    xa *= pow; za *= pow;
    xa *= f(0.1); za *= f(0.1);
    xa *= 0.5; za *= 0.5;
    if (entity.isA('AbstractMinecart')) this.pushOtherMinecart(entity, xa, za);
    else { this.push(-xa, 0, -za); entity.push(xa / 4, 0, za / 4); }
  }

  pushOtherMinecart(other, xa, za) {
    let xo = other.position[0] - this.position[0], zo = other.position[2] - this.position[2];
    const len = Math.sqrt(xo * xo + zo * zo);
    if (len < f(1e-5)) { xo = 0; zo = 0; } else { xo /= len; zo /= len; }
    const rad = f(this.yRot * f(Math.PI / 180));
    let fx = Mth.cos(rad), fz = Mth.sin(rad);
    const flen = Math.sqrt(fx * fx + fz * fz);
    if (flen < f(1e-5)) { fx = 0; fz = 0; } else { fx /= flen; fz /= flen; }
    const dot = Math.abs(xo * fx + zo * fz);
    if (dot < f(0.8)) return;
    const m = this.deltaMovement, e = other.deltaMovement;
    if (other.isFurnace() && !this.isFurnace()) {
      this.setDeltaMovement(m[0] * 0.2, m[1], m[2] * 0.2);
      this.push(e[0] - xa, 0, e[2] - za);
      other.setDeltaMovement(e[0] * 0.95, e[1], e[2] * 0.95);
    } else if (!other.isFurnace() && this.isFurnace()) {
      other.setDeltaMovement(e[0] * 0.2, e[1], e[2] * 0.2);
      other.push(m[0] + xa, 0, m[2] + za);
      this.setDeltaMovement(m[0] * 0.95, m[1], m[2] * 0.95);
    } else {
      const xdd = (e[0] + m[0]) / 2, zdd = (e[2] + m[2]) / 2;
      this.setDeltaMovement(m[0] * 0.2, m[1], m[2] * 0.2);
      this.push(xdd - xa, 0, zdd - za);
      other.setDeltaMovement(e[0] * 0.2, e[1], e[2] * 0.2);
      other.push(xdd + xa, 0, zdd + za);
    }
  }

  /** VehicleEntity.hurtServer with explosion damage: more than 40 damage (x10) breaks the cart. */
  hurtByExplosion(explosion, damage) {
    if (this.removed) return;
    this.hurtTime = 10;
    this.damage = f(this.damage + f(damage * 10));
    if (this.damage > 40) this.destroy(true);
  }

  /** VehicleEntity.destroy: removed, and drops the cart as an item. */
  destroy() {
    this.discard();
    const item = this.level.registry.items.get(this.type);
    if (item) spawnAtLocation(this, new ItemStack(item, 1));
  }

  load(nbt) {
    if (Array.isArray(nbt.Motion)) this.setDeltaMovement(...nbt.Motion.map(Number));
    if (Array.isArray(nbt.Rotation)) { this.yRot = f(Number(nbt.Rotation[0])); this.xRot = f(Number(nbt.Rotation[1])); this.yRotO = this.yRot; }
    this.flipped = !!(nbt.FlippedRotation ?? false);
  }
}

export class Minecart extends AbstractMinecart {
  static classes = ['Minecart', 'AbstractMinecart', 'VehicleEntity', 'Entity'];
  constructor(level, x, y, z) { super(level, 'minecraft:minecart', x, y, z); }
  isRideable() { return true; }
}

/** AbstractMinecartContainer + ContainerEntity: a container hoppers and comparators (detector rails) use. */
export class AbstractMinecartContainer extends AbstractMinecart {
  static classes = ['AbstractMinecartContainer', 'AbstractMinecart', 'VehicleEntity', 'Entity'];

  constructor(level, type, x, y, z, size, title) {
    super(level, type, x, y, z);
    this.items = Array.from({ length: size }, () => ItemStack.EMPTY);
    this.title = title;
  }

  /** AbstractMinecartContainer.destroy: the cart item, then chestVehicleDestroyed spills the contents. */
  destroy() {
    super.destroy();
    dropContents(this.level, this.position[0], this.position[1], this.position[2], this);
  }

  isContainer() { return true; }
  getContainerSize() { return this.items.length; }
  getItem(slot) { return this.items[slot] ?? ItemStack.EMPTY; }
  isEmpty() { return this.items.every(s => s.isEmpty()); }
  getMaxStackSize(stack) { return stack ? Math.min(99, stack.getMaxStackSize()) : 99; }
  setItem(slot, stack) {
    this.items[slot] = stack;
    stack.limitSize(this.getMaxStackSize(stack));
  }
  removeItem(slot, count) {
    const s = this.items[slot];
    return s && !s.isEmpty() && count > 0 ? s.split(count) : ItemStack.EMPTY;
  }
  canPlaceItem() { return true; }
  canTakeItem() { return true; }
  setChanged() {}

  /** applyNaturalSlowdown: 0.98 plus 0.001 per level of emptiness (15 - comparator signal). */
  applyNaturalSlowdown(m) {
    const emptiness = 15 - getRedstoneSignalFromContainer(this);
    const keep = f(f(0.98) + f(emptiness * f(0.001)));
    return [m[0] * keep, 0 * m[1], m[2] * keep];
  }

  load(nbt) {
    super.load(nbt);
    this.items = this.items.map(() => ItemStack.EMPTY);
    for (const it of nbt.Items || []) {
      const slot = Number(it.Slot ?? 0) & 255;
      if (slot < this.items.length) this.items[slot] = ItemStack.fromNbt(this.level.registry, it);
    }
  }
}

export class MinecartChest extends AbstractMinecartContainer {
  static classes = ['MinecartChest', 'AbstractMinecartContainer', 'AbstractMinecart', 'VehicleEntity', 'Entity'];
  constructor(level, x, y, z) { super(level, 'minecraft:chest_minecart', x, y, z, 27, 'Minecart with Chest'); }
  getDisplayBlock() { return 'chest[facing=north]'; }
}

export class MinecartHopper extends AbstractMinecartContainer {
  static classes = ['MinecartHopper', 'AbstractMinecartContainer', 'AbstractMinecart', 'VehicleEntity', 'Entity'];
  constructor(level, x, y, z) {
    super(level, 'minecraft:hopper_minecart', x, y, z, 5, 'Minecart with Hopper');
    this.enabled = true;
    this.consumedItemThisFrame = false;
  }
  getDisplayBlock() { return 'hopper[facing=down]'; }
  getDisplayOffset() { return 1; }

  /** An activator rail disables it while powered. */
  activateMinecart(x, y, z, powered) { this.enabled = !powered; }

  // Hopper interface (HopperBlockEntity.suckInItems)
  getLevelX() { return this.position[0]; }
  getLevelY() { return this.position[1] + 0.5; }
  getLevelZ() { return this.position[2]; }
  isGridAligned() { return false; }

  tick() {
    this.consumedItemThisFrame = false;
    super.tick();
    this.tryConsumeItems();
  }

  tryConsumeItems() {
    if (!this.removed && this.enabled && !this.consumedItemThisFrame && this.suckInItems()) {
      this.consumedItemThisFrame = true;
    }
  }

  /** MinecartHopper.suckInItems: like a hopper, then any item entity touching the cart (inflated 0.25 sideways). */
  suckInItems() {
    if (suckInItems(this.level, this)) return true;
    for (const entity of this.level.getEntitiesOfClass('ItemEntity', this.box.inflate(0.25, 0, 0.25), e => !e.removed)) {
      if (addItemEntity(this, entity)) return true;
    }
    return false;
  }

  load(nbt) {
    super.load(nbt);
    this.enabled = nbt.Enabled == null ? true : !!nbt.Enabled;
  }
}

export class MinecartTNT extends AbstractMinecart {
  static classes = ['MinecartTNT', 'AbstractMinecart', 'VehicleEntity', 'Entity'];
  constructor(level, x, y, z) {
    super(level, 'minecraft:tnt_minecart', x, y, z);
    this.fuse = -1;
    this.explosionPowerBase = 4;
    this.explosionSpeedFactor = 1;
  }
  getDisplayBlock() { return 'tnt'; }
  isPrimed() { return this.fuse > -1; }

  tick() {
    super.tick();
    if (this.removed) return;
    if (this.fuse > 0) this.fuse--;
    else if (this.fuse === 0) this.explodeAt(hdist2(this.deltaMovement));
    if (!this.removed && this.horizontalCollision) {
      const speedSqr = hdist2(this.deltaMovement);
      if (speedSqr >= f(0.01)) this.explodeAt(speedSqr);
    }
  }

  explodeAt(speedSqr) {
    if (this.removed) return;
    const speed = Math.min(Math.sqrt(speedSqr), 5);
    const power = f(this.explosionPowerBase + this.explosionSpeedFactor * this.random.nextDouble() * 1.5 * speed);
    explode(this.level, this, this.position[0], this.position[1], this.position[2], power);
    this.discard();
  }

  causeFallDamage(fallDistance) {
    if (fallDistance >= 3) {
      const power = fallDistance / 10;
      this.explodeAt(power * power);
    }
    return false;
  }

  /** A powered activator rail primes it (fuse 80). */
  activateMinecart(x, y, z, powered) {
    if (powered && this.fuse < 0) this.primeFuse();
  }

  primeFuse() { this.fuse = 80; }

  /** Broken while moving (or by fire/explosion): primes with a random 0-38 fuse instead of dropping. */
  destroy() {
    if (this.fuse < 0) {
      this.primeFuse();
      this.fuse = this.random.nextInt(20) + this.random.nextInt(20);
    }
  }

  /** A primed TNT minecart does not break rails (or the block under a rail). */
  getBlockExplosionResistance(level, pos, state, resistance) {
    return this.isPrimed() && (level.isInTag(state, 'rails') || level.isInTag(level.getBlockState(pos.above()), 'rails')) ? 0 : resistance;
  }
  shouldBlockExplode(level, pos, state) {
    return !(this.isPrimed() && (level.isInTag(state, 'rails') || level.isInTag(level.getBlockState(pos.above()), 'rails')));
  }

  load(nbt) {
    super.load(nbt);
    this.fuse = Number(nbt.fuse ?? -1);
  }
}

export class MinecartFurnace extends AbstractMinecart {
  static classes = ['MinecartFurnace', 'AbstractMinecart', 'VehicleEntity', 'Entity'];
  constructor(level, x, y, z) {
    super(level, 'minecraft:furnace_minecart', x, y, z);
    this.fuel = 0;
    this.pushVec = [0, 0, 0];
  }
  isFurnace() { return true; }
  getDisplayBlock() { return `furnace[facing=north,lit=${this.fuel > 0}]`; }
  getMaxSpeed() { return super.getMaxSpeed() * 0.5; }

  tick() {
    super.tick();
    if (this.fuel > 0) this.fuel--;
    if (this.fuel <= 0) this.pushVec = [0, 0, 0];
  }

  applyNaturalSlowdown(m) {
    let n;
    const p = this.pushVec;
    if (p[0] * p[0] + p[1] * p[1] + p[2] * p[2] > 1e-7) {
      this.pushVec = this.calculateNewPushAlong(m);
      n = [m[0] * 0.8 + this.pushVec[0], 0 * m[1] + this.pushVec[1], m[2] * 0.8 + this.pushVec[2]];
    } else {
      n = [m[0] * 0.98, 0 * m[1], m[2] * 0.98];
    }
    return super.applyNaturalSlowdown(n);
  }

  /** Vec3.projectedOn(movement).normalize().scale(push.length()) */
  calculateNewPushAlong(m) {
    const p = this.pushVec;
    if (p[0] * p[0] + p[2] * p[2] > 1e-4 && m[0] * m[0] + m[2] * m[2] > 0.001) {
      const mm = m[0] * m[0] + m[1] * m[1] + m[2] * m[2];
      const k = (p[0] * m[0] + p[1] * m[1] + p[2] * m[2]) / mm;
      let px = m[0] * k, py = m[1] * k, pz = m[2] * k;
      const len = Math.sqrt(px * px + py * py + pz * pz);
      if (len < f(1e-5)) { px = py = pz = 0; } else { px /= len; py /= len; pz /= len; }
      const plen = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
      return [px * plen, py * plen, pz * plen];
    }
    return p;
  }

  /** MinecartFurnace.addFuel: coal or charcoal adds 3600 ticks (max 32000) and pushes away from the player. */
  addFuel(interactingPos, itemStack) {
    if (itemStack.item?.tags?.has('furnace_minecart_fuel') && this.fuel + 3600 <= 32000) {
      this.fuel += 3600;
      this.pushVec = [this.position[0] - interactingPos[0], 0, this.position[2] - interactingPos[2]];
      return true;
    }
    return false;
  }

  load(nbt) {
    super.load(nbt);
    this.pushVec = [Number(nbt.PushX ?? 0), 0, Number(nbt.PushZ ?? 0)];
    this.fuel = Number(nbt.Fuel ?? 0);
  }
}

function hdist2(d) { return d[0] * d[0] + d[2] * d[2]; }

/** Entity type / item id -> minecart class. */
export const MINECART_TYPES = {
  'minecraft:minecart': Minecart,
  'minecraft:chest_minecart': MinecartChest,
  'minecraft:hopper_minecart': MinecartHopper,
  'minecraft:tnt_minecart': MinecartTNT,
  'minecraft:furnace_minecart': MinecartFurnace,
};
