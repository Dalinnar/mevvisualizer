// Port of net.minecraft.world.entity.item.FallingBlockEntity (26.3).
//
// Created by FallingBlock.tick when the block below is free: the block is
// removed and this entity falls (gravity 0.04, drag 0.98). On the ground it
// places its block where it lands if that spot can be replaced and the block
// would not keep falling; otherwise it breaks (the item drop needs item
// entities, so it just disappears). Anvils hurt what they land on and can get
// damaged by the fall (5% + 5% per block fallen, after the first).
//
// Not simulated: concrete powder hardening mid-air through the fast-fall clip
// check, portals, block entity data.

import { Entity } from './Entity.js';

const f = Math.fround;

export class FallingBlockEntity extends Entity {
  static classes = ['FallingBlockEntity', 'Entity'];

  constructor(level, x, y, z, blockState) {
    super(level, 'minecraft:falling_block', 0.98, 0.98);
    this.blockState = blockState;
    this.time = 0;
    this.dropItem = true;
    this.cancelDrop = false;
    this.hurtEntities = false;
    this.fallDamageMax = 40;
    this.fallDamagePerDistance = 0;
    this.setPos(x, y, z);
    this.xo = x; this.yo = y; this.zo = z;
  }

  /** FallingBlockEntity.fall: replace the block with air (or its fluid) and start falling. */
  static fall(level, pos, state) {
    const R = level.registry;
    const b = level.blockOf(state);
    const s = b.propByName.has('waterlogged') ? b.with(state, 'waterlogged', false) : state;
    const entity = new FallingBlockEntity(level, pos.x + 0.5, pos.y, pos.z + 0.5, s);
    level.setBlockAndUpdate(pos, level.fluidLegacyBlock(state));
    level.addFreshEntity(entity);
    void R;
    return entity;
  }

  getDefaultGravity() { return 0.04; }
  blocksBuilding() { return true; }

  setHurtsEntities(damagePerDistance, damageMax) {
    this.hurtEntities = true;
    this.fallDamagePerDistance = f(damagePerDistance);
    this.fallDamageMax = damageMax;
  }

  tick() {
    const level = this.level, R = level.registry;
    if (R.isAir(this.blockState)) { this.discard(); return; }
    const block = level.blockOf(this.blockState);
    this.time++;
    this.applyGravity();
    this.move(this.deltaMovement);
    this.applyEffectsFromBlocks();
    if (!this.removed) {
      const pos = this.blockPosition;
      const isConcrete = block.isA('ConcretePowderBlock');
      // (the fast-fall clip through water sources, speed > 1, is not simulated)
      const isStuckInWater = isConcrete && level.getFluidState(pos).isWater();
      if (!this.onGround && !isStuckInWater) {
        if ((this.time > 100 && (pos.y <= level.minY || pos.y > level.maxY)) || this.time > 600) {
          this.dropAsItem(block, pos);
          this.discard();
        }
      } else {
        const currentState = level.getBlockState(pos);
        const d = this.deltaMovement;
        this.setDeltaMovement(d[0] * 0.7, d[1] * -0.5, d[2] * 0.7);
        if (!level.MOVING_PISTON.is(currentState)) {
          if (!this.cancelDrop) {
            const mayReplace = R.canBeReplaced(currentState);
            const wouldContinueFalling = FallingBlockEntity.isFree(level, level.getBlockState(pos.below())) && (!isConcrete || !isStuckInWater);
            const wouldSurvive = block.canSurvive(this.blockState, level, pos) && !wouldContinueFalling;
            if (mayReplace && wouldSurvive) {
              if (level.setBlockAndUpdate(pos, this.blockState)) {
                this.discard();
                block.onLand?.(level, pos, this.blockState, currentState, this);
              } else {
                this.discard();
                this.dropAsItem(block, pos);
              }
            } else {
              this.discard();
              this.dropAsItem(block, pos);
            }
          } else {
            this.discard();
          }
        }
      }
    }
    const k = this.getAirDrag();
    const m = this.deltaMovement;
    this.setDeltaMovement(m[0] * k, m[1] * k, m[2] * k);
  }

  /** The block would drop as an item (item entities are not simulated). */
  dropAsItem(block, pos) {
    if (this.dropItem) this.level.onDrop?.(this.blockState, pos);
  }

  /** FallingBlock.isFree: air, fire, liquids and replaceable blocks let blocks fall through. */
  static isFree(level, state) {
    const R = level.registry;
    return R.isAir(state) || level.isInTag(state, 'fire') || R.isLiquid(state) || R.canBeReplaced(state);
  }

  /**
   * FallingBlockEntity.causeFallDamage: anvils hurt living entities below (none
   * simulated) and may be damaged themselves: chipped, damaged, then broken.
   */
  causeFallDamage(fallDistance) {
    if (!this.hurtEntities) return false;
    const fallDistanceInt = Math.ceil(fallDistance - 1);
    if (fallDistanceInt < 0) return false;
    const damage = Math.min(Math.floor(fallDistanceInt * this.fallDamagePerDistance), this.fallDamageMax);
    const isAnvil = this.level.isInTag(this.blockState, 'anvil');
    if (isAnvil && damage > 0 && this.random.nextFloat() < f(f(0.05) + f(fallDistanceInt * f(0.05)))) {
      const next = damageAnvil(this.level, this.blockState);
      if (next === null) this.cancelDrop = true;
      else this.blockState = next;
    }
    return false;
  }

  load(nbt) {
    const R = this.level.registry;
    const bs = nbt.BlockState;
    if (bs) this.blockState = R.stateFromNbt(bs.Name, bs.Properties) ?? this.blockState;
    this.time = Number(nbt.Time ?? 0);
    this.hurtEntities = nbt.HurtEntities != null ? !!nbt.HurtEntities : this.level.isInTag(this.blockState, 'anvil');
    this.fallDamagePerDistance = f(Number(nbt.FallHurtAmount ?? 0));
    this.fallDamageMax = Number(nbt.FallHurtMax ?? 40);
    this.dropItem = nbt.DropItem == null ? true : !!nbt.DropItem;
    this.cancelDrop = !!nbt.CancelDrop;
    if (Array.isArray(nbt.Motion)) this.setDeltaMovement(...nbt.Motion.map(Number));
  }
}

/** AnvilBlock.damage: anvil -> chipped -> damaged -> null (broken). */
export function damageAnvil(level, state) {
  const R = level.registry;
  const name = level.blockOf(state).name;
  const next = name === 'minecraft:anvil' ? 'chipped_anvil' : name === 'minecraft:chipped_anvil' ? 'damaged_anvil' : null;
  if (!next) return null;
  const b = R.block(next);
  return b.with(b.defaultBlockState(), 'facing', level.blockOf(state).get(state, 'facing'));
}
