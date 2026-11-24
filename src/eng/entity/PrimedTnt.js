// Port of net.minecraft.world.entity.item.PrimedTnt (26.3).
//
// Spawned at the block's bottom centre with a small random sideways push
// (angle from the level random) and 0.2 up, fuse 80. Each tick: gravity 0.04,
// move, block effects, drag 0.98 (and 0.7 / -0.5 on the ground), then the fuse
// counts down; at 0 it is removed and explodes with power 4 at
// y + 0.98 * 0.0625, else fluid currents push it. In water its explosion
// breaks no blocks (the water around the centre has resistance 100).

import { Entity } from './Entity.js';
import { explode } from '../level/Explosion.js';

const f = Math.fround;
export const DEFAULT_FUSE_TIME = 80;

export class PrimedTnt extends Entity {
  static classes = ['PrimedTnt', 'Entity'];

  /**
   * @param {any} level
   * @param {number} x @param {number} y @param {number} z
   * @param {{ random?: boolean }} [options] random: false spawns it with no sideways push (loading saved entities)
   */
  constructor(level, x, y, z, { random = true } = {}) {
    super(level, 'minecraft:tnt', 0.98, 0.98);
    this.setPos(x, y, z);
    if (random) {
      const rot = level.random.nextDouble() * f(Math.PI * 2);
      this.setDeltaMovement(-Math.sin(rot) * 0.02, f(0.2), -Math.cos(rot) * 0.02);
    }
    this.fuse = DEFAULT_FUSE_TIME;
    this.explosionPower = 4;
    this.xo = x; this.yo = y; this.zo = z;
  }

  getDefaultGravity() { return 0.04; }
  blocksBuilding() { return true; }

  /** PrimedTnt.getRandomShortFuse (TNT hit by an explosion). */
  static getRandomShortFuse(fuse, random) {
    return random.nextInt(Math.max(1, Math.trunc(fuse / 4))) + Math.trunc(fuse / 8);
  }

  tick() {
    this.applyGravity();
    this.move(this.deltaMovement);
    this.applyEffectsFromBlocks();
    const drag = this.getAirDrag();
    let [dx, dy, dz] = this.deltaMovement;
    this.setDeltaMovement(dx * drag, dy * drag, dz * drag);
    if (this.onGround) {
      [dx, dy, dz] = this.deltaMovement;
      this.setDeltaMovement(dx * 0.7, dy * -0.5, dz * 0.7);
    }
    const fuse = this.fuse - 1;
    this.fuse = fuse;
    if (fuse <= 0) {
      this.discard();
      this.explode();
    } else {
      this.updateFluidInteraction(); // water currents carry TNT
    }
  }

  explode() {
    explode(this.level, this, this.position[0], this.getYAt(0.0625), this.position[2], this.explosionPower);
  }

  /** The explosion knockback origin of primed TNT is its position, not its eyes. */
  eyePosition() { return this.position; }

  /** Saved entity data (litematic Entities): fuse, Motion. */
  load(nbt) {
    if (nbt.fuse != null) this.fuse = Number(nbt.fuse);
    if (Array.isArray(nbt.Motion)) this.setDeltaMovement(...nbt.Motion.map(Number));
    if (nbt.explosion_power != null) this.explosionPower = Math.min(128, Math.max(0, Number(nbt.explosion_power)));
  }
}
