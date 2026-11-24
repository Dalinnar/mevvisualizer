// Port of net.minecraft.world.entity.item.ItemEntity (26.3), plus the item
// spawning helpers that create them: DefaultDispenseItemBehavior.spawnItem,
// Containers.dropItemStack / dropContents and Entity.spawnAtLocation.
//
// Each tick: gravity 0.04, or in water / lava deeper than 0.1 it floats up
// (0.99 / 0.95 drag, +0.0005 up while slower than 0.06); currents push it
// twice per tick (baseTick and the end of tick). Lava burns it (4 damage a
// tick, 5 health) unless fire resistant (netherite). Pushed out of full blocks it is
// stuck in (moveTowardsClosestSpace), moves unless it is resting on the ground
// (then it only moves every 4th tick), drag 0.98 (times the friction of the
// block below on the ground), bounces at -0.5. It tries to merge with nearby
// items every 2 ticks while it changes block, every 40 otherwise; it despawns
// after 6000 ticks. Explosions destroy it (5 health), except nether stars.
//
// Not simulated: players picking items up.

import { Entity } from './Entity.js';
import { ItemStack } from '../item/ItemStack.js';
import { blockCollisions } from '../phys/Collision.js';
import { collisionShapeAt } from '../phys/Shapes.js';
import { BlockPos } from '../core/BlockPos.js';

const f = Math.fround;
const LIFETIME = 6000;
const INFINITE_PICKUP_DELAY = 32767;
const INFINITE_LIFETIME = -32768;

export class ItemEntity extends Entity {
  static classes = ['ItemEntity', 'Entity'];

  /**
   * new ItemEntity(level, x, y, z, stack[, dx, dy, dz]): without a movement it
   * gets the default random one (±0.1 sideways, 0.2 up) from its own random.
   */
  constructor(level, x, y, z, itemStack, dx, dy, dz) {
    super(level, 'minecraft:item', 0.25, 0.25);
    this.eyeHeight = f(0.2125);
    this.age = 0;
    this.pickupDelay = 0;
    this.health = 5;
    this.bobOffs = f(f(this.random.nextFloat() * f(Math.PI)) * 2);
    this.setYRot(f(this.random.nextFloat() * 360));
    this.setPos(x, y, z);
    this.xo = x; this.yo = y; this.zo = z;
    this.item = itemStack;
    if (dx === undefined) this.setDeltaMovement(this.random.nextDouble() * 0.2 - 0.1, 0.2, this.random.nextDouble() * 0.2 - 0.1);
    else this.setDeltaMovement(dx, dy, dz);
  }

  getItem() { return this.item; }
  setItem(itemStack) { this.item = itemStack; }
  getDefaultGravity() { return 0.04; }
  getBlockPosBelowThatAffectsMyMovement() { return this.getOnPos(f(0.999999)); }
  fireImmune() { return !this.item.canBeHurtBy('is_fire') || super.fireImmune(); }

  /** ItemEntity.hurtServer for fire / lava (damage type tag 'is_fire'). */
  hurtServer(damageTypeTag, damage) {
    if (this.removed || !this.item.canBeHurtBy(damageTypeTag)) return false;
    this.health = Math.trunc(this.health - damage);
    if (this.health <= 0) this.discard();
    return true;
  }

  /** ItemEntity.setFluidMovement */
  setFluidMovement(multiplier) {
    const m = this.deltaMovement;
    this.setDeltaMovement(m[0] * multiplier, m[1] + (m[1] < f(0.06) ? f(5e-4) : 0), m[2] * multiplier);
  }
  isAlive() { return !this.removed; }

  setDefaultPickUpDelay() { this.pickupDelay = 10; }
  setNeverPickUp() { this.pickupDelay = INFINITE_PICKUP_DELAY; }
  setUnlimitedLifetime() { this.age = INFINITE_LIFETIME; }

  tick() {
    if (this.item.isEmpty()) { this.discard(); return; }
    this.baseTick(); // super.tick()
    if (this.removed) return;
    if (this.pickupDelay > 0 && this.pickupDelay !== INFINITE_PICKUP_DELAY) this.pickupDelay--;
    this.xo = this.position[0]; this.yo = this.position[1]; this.zo = this.position[2];
    if (this.isInWater() && this.getFluidHeight('water') > f(0.1)) this.setFluidMovement(f(0.99));
    else if (this.isInLava() && this.getFluidHeight('lava') > f(0.1)) this.setFluidMovement(f(0.95));
    else this.applyGravity();
    this.noPhysics = !noCollision(this.level, this, this.box.deflate(1e-7));
    if (this.noPhysics) this.moveTowardsClosestSpace(this.position[0], (this.box.minY + this.box.maxY) / 2, this.position[2]);
    const d = this.deltaMovement;
    if (this.onGround && !(d[0] * d[0] + d[2] * d[2] > f(1e-5)) && (this.tickCount + this.id) % 4 !== 0) {
      this.applyEffectsFromBlocks(); // applyEffectsFromBlocksForLastMovements
    } else {
      this.move(this.deltaMovement);
      this.applyEffectsFromBlocks();
      const airDrag = this.getAirDrag();
      let groundFriction = airDrag;
      if (this.onGround) {
        const R = this.level.registry;
        groundFriction = f(airDrag * R.getFriction(this.level.getBlockState(this.getBlockPosBelowThatAffectsMyMovement())));
      }
      const m = this.deltaMovement;
      this.setDeltaMovement(m[0] * groundFriction, m[1] * airDrag, m[2] * groundFriction);
      if (this.onGround && this.deltaMovement[1] < 0) {
        const n = this.deltaMovement;
        this.setDeltaMovement(n[0], n[1] * -0.5, n[2]);
      }
    }
    const moved = Math.floor(this.xo) !== Math.floor(this.position[0])
      || Math.floor(this.yo) !== Math.floor(this.position[1])
      || Math.floor(this.zo) !== Math.floor(this.position[2]);
    const rate = moved ? 2 : 40;
    if (this.tickCount % rate === 0 && this.isMergable()) this.mergeWithNeighbours();
    if (this.age !== INFINITE_LIFETIME) this.age++;
    this.updateFluidInteraction();
    if (this.age >= LIFETIME) this.discard();
  }

  /** Entity.moveTowardsClosestSpace: pushed out of the full block it is in, toward the nearest open side. */
  moveTowardsClosestSpace(x, y, z) {
    const level = this.level;
    const pos = new BlockPos(Math.floor(x), Math.floor(y), Math.floor(z));
    const delta = { x: x - pos.x, y: y - pos.y, z: z - pos.z };
    let closestDirection = null;
    let closest = Number.MAX_VALUE;
    for (const [axis, step] of [['z', -1], ['z', 1], ['x', -1], ['x', 1], ['y', 1]]) {
      const np = pos.offset(axis === 'x' ? step : 0, axis === 'y' ? step : 0, axis === 'z' ? step : 0);
      const state = level.getBlockState(np);
      if (!collisionShapeAt(level, np.x, np.y, np.z, state).isFullBlock) {
        const dd = delta[axis];
        const oriented = step > 0 ? 1 - dd : dd;
        if (oriented < closest) { closest = oriented; closestDirection = [axis, step]; }
      }
    }
    if (!closestDirection) closestDirection = ['y', 1];
    const speed = f(f(this.random.nextFloat() * f(0.2)) + f(0.1));
    const [axis, step] = closestDirection;
    const s = this.deltaMovement.map(v => v * 0.75);
    if (axis === 'x') this.setDeltaMovement(step * speed, s[1], s[2]);
    else if (axis === 'y') this.setDeltaMovement(s[0], step * speed, s[2]);
    else this.setDeltaMovement(s[0], s[1], step * speed);
  }

  mergeWithNeighbours() {
    if (!this.isMergable()) return;
    const box = this.box.inflate(0.5, 0, 0.5);
    for (const entity of this.level.getEntitiesOfClass('ItemEntity', box, o => o !== this && o.isMergable())) {
      if (entity.isMergable()) {
        this.tryToMerge(entity);
        if (this.removed) break;
      }
    }
  }

  isMergable() {
    const item = this.item;
    return this.isAlive() && this.pickupDelay !== INFINITE_PICKUP_DELAY && this.age !== INFINITE_LIFETIME
      && this.age < LIFETIME && item.getCount() < item.getMaxStackSize();
  }

  tryToMerge(other) {
    const a = this.item, b = other.item;
    if (ItemEntity.areMergable(a, b)) {
      if (b.getCount() < a.getCount()) mergeEntities(this, a, other, b);
      else mergeEntities(other, b, this, a);
    }
  }

  static areMergable(a, b) {
    return b.getCount() + a.getCount() > b.getMaxStackSize() ? false : ItemStack.isSameItemSameComponents(a, b);
  }

  /** ItemEntity.hurtServer for explosions: 5 health; the damage always destroys it. */
  hurtByExplosion(explosion, damage) {
    if (this.removed || !this.item.canBeHurtBy('is_explosion')) return;
    this.health = Math.trunc(this.health - damage);
    if (this.health <= 0) this.discard();
  }

  /** Saved entity data (litematic Entities): Item, Age, PickupDelay, Health, Motion. An empty one goes on its first tick. */
  load(nbt) {
    const R = this.level.registry;
    if (nbt.Health != null) this.health = Number(nbt.Health);
    if (nbt.Age != null) this.age = Number(nbt.Age);
    if (nbt.PickupDelay != null) this.pickupDelay = Number(nbt.PickupDelay);
    this.item = nbt.Item ? ItemStack.fromNbt(R, nbt.Item) : ItemStack.EMPTY;
    if (Array.isArray(nbt.Motion)) this.setDeltaMovement(...nbt.Motion.map(Number));
  }
}

/** ItemEntity.merge(toItem, toStack, fromItem, fromStack) */
function mergeEntities(toItem, toStack, fromItem, fromStack) {
  const delta = Math.min(Math.min(toStack.getMaxStackSize(), 64) - toStack.getCount(), fromStack.getCount());
  const newToStack = toStack.copyWithCount(toStack.getCount() + delta);
  fromStack.shrink(delta);
  toItem.setItem(newToStack);
  toItem.pickupDelay = Math.max(toItem.pickupDelay, fromItem.pickupDelay);
  toItem.age = Math.min(toItem.age, fromItem.age);
  if (fromStack.isEmpty()) fromItem.discard();
}

/** CollisionGetter.noCollision(entity, box): no block collides with the box (entity colliders not simulated). */
function noCollision(level, entity, box) {
  return blockCollisions(level, box, entity).length === 0;
}

/** RandomSource.triangle */
const triangle = (random, mean, spread) => mean + spread * (random.nextDouble() - random.nextDouble());

/**
 * DefaultDispenseItemBehavior.spawnItem: a dispenser/dropper shoots the stack
 * from `position` (the dispense position) with some spread (accuracy 6).
 */
export function spawnItem(level, itemStack, accuracy, direction, position) {
  const spawnX = position[0];
  let spawnY = position[1];
  const spawnZ = position[2];
  spawnY -= direction.axis === 'y' ? 0.125 : 0.15625;
  const entity = new ItemEntity(level, spawnX, spawnY, spawnZ, itemStack);
  const random = level.random;
  const pow = random.nextDouble() * 0.1 + 0.2;
  entity.setDeltaMovement(
    triangle(random, direction.dx * pow, 0.0172275 * accuracy),
    triangle(random, 0.2, 0.0172275 * accuracy),
    triangle(random, direction.dz * pow, 0.0172275 * accuracy),
  );
  level.addFreshEntity(entity);
  return entity;
}

/** Containers.dropItemStack: the stack splits into items of 10-30 with a random spread. */
export function dropItemStack(level, x, y, z, itemStack) {
  const size = f(0.25), centerRange = 1 - size, halfSize = size / 2;
  const random = level.random;
  const xo = Math.floor(x) + random.nextDouble() * centerRange + halfSize;
  const yo = Math.floor(y) + random.nextDouble() * centerRange;
  const zo = Math.floor(z) + random.nextDouble() * centerRange + halfSize;
  while (!itemStack.isEmpty()) {
    const entity = new ItemEntity(level, xo, yo, zo, itemStack.split(random.nextInt(21) + 10));
    entity.setDeltaMovement(
      triangle(random, 0, 0.11485000171139836), triangle(random, 0.2, 0.11485000171139836), triangle(random, 0, 0.11485000171139836),
    );
    level.addFreshEntity(entity);
  }
}

/** Containers.dropContents: every slot of a container, at a block position or an entity's position. */
export function dropContents(level, x, y, z, container) {
  for (let i = 0; i < container.getContainerSize(); i++) dropItemStack(level, x, y, z, container.getItem(i));
}

/** Entity.spawnAtLocation: an item at the entity's position (default pickup delay). */
export function spawnAtLocation(entity, itemStack, yOffset = 0) {
  if (itemStack.isEmpty()) return null;
  const p = entity.position;
  const item = new ItemEntity(entity.level, p[0], p[1] + yOffset, p[2], itemStack);
  item.setDefaultPickUpDelay();
  entity.level.addFreshEntity(item);
  return item;
}
