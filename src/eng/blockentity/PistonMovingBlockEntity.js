// Port of PistonMovingBlockEntity (block 36 / moving piston), 26.3.
// Entity pushing (moveCollidedEntities / moveStuckEntities) needs entities (M5).

import { BlockEntity } from './BlockEntity.js';
import { Block, UPDATE_ALL } from '../blocks/Block.js';
import { DIRECTIONS } from '../core/Direction.js';

const F_340 = 256 | 64 | 16 | 4; // skip BE side effects | moved by piston | known shape | invisible
const F_67 = 64 | 2 | 1;

export class PistonMovingBlockEntity extends BlockEntity {
  constructor(pos, blockState, movedState, direction, extending, isSourcePiston) {
    super(pos, blockState, 'MovingPistonBlock');
    this.movedState = movedState;
    this.direction = direction;
    this.extending = extending;
    this.isSourcePiston = isSourcePiston;
    this.progress = 0;
    this.progressO = 0;
    this.lastTicked = 0;
  }

  isExtending() { return this.extending; }
  getDirection() { return this.direction; }
  getMovedState() { return this.movedState; }
  getLastTicked() { return this.lastTicked; }

  getProgress(a) {
    if (a > 1) a = 1;
    return this.progressO + a * (this.progress - this.progressO);
  }

  /** Offset of the moved block from this position, in blocks (for rendering). */
  getOffset(a) {
    const p = this.getProgress(a);
    const e = this.extending ? p - 1 : 1 - p;
    return [this.direction.dx * e, this.direction.dy * e, this.direction.dz * e];
  }

  getMovementDirection() { return this.extending ? this.direction : this.direction.opposite; }
  getPushDirection() { return this.extending ? this.direction : this.direction.opposite; }

  finalTick() {
    const level = this.level;
    if (level && this.progressO < 1) {
      this.progress = 1;
      this.progressO = this.progress;
      level.removeBlockEntity(this.pos);
      this.setRemoved();
      if (level.MOVING_PISTON.is(level.getBlockState(this.pos))) {
        const newState = this.isSourcePiston ? level.AIR : Block.updateFromNeighbourShapes(this.movedState, level, this.pos);
        level.setBlock(this.pos, newState, UPDATE_ALL);
        level.neighborChanged(this.pos, level.blockOf(newState), null);
      }
    }
  }

  preRemoveSideEffects() {
    this.finalTick();
  }

  tick(level) {
    const pos = this.pos;
    this.lastTicked = level.gameTime;
    this.progressO = this.progress;
    if (this.progressO >= 1) {
      level.removeBlockEntity(pos);
      this.setRemoved();
      if (level.MOVING_PISTON.is(level.getBlockState(pos))) {
        let newState = Block.updateFromNeighbourShapes(this.movedState, level, pos);
        if (level.registry.isAir(newState)) {
          level.setBlock(pos, this.movedState, F_340);
          Block.updateOrDestroy(this.movedState, newState, level, pos, UPDATE_ALL);
        } else {
          if (level.registry.hasProperty(newState, 'waterlogged') && level.registry.getValue(newState, 'waterlogged')) {
            newState = level.registry.setValue(newState, 'waterlogged', false);
          }
          level.setBlock(pos, newState, F_67);
          level.neighborChanged(pos, level.blockOf(newState), null);
        }
      }
    } else {
      const newProgress = this.progress + 0.5;
      // moveCollidedEntities / moveStuckEntities: no entities yet.
      this.progress = newProgress;
      if (this.progress >= 1) this.progress = 1;
    }
  }

  /** Litematic / NBT: { blockState: {Name, Properties}, facing, progress, extending, source } */
  load(nbt) {
    const R = this.level.registry;
    const bs = nbt.blockState;
    this.movedState = bs ? (R.stateFromNbt(bs.Name, bs.Properties) ?? R.AIR) : R.AIR;
    this.direction = DIRECTIONS[Number(nbt.facing ?? 0)] ?? DIRECTIONS[0];
    this.progress = Number(nbt.progress ?? 0);
    this.progressO = this.progress;
    this.extending = !!Number(nbt.extending ?? 0);
    this.isSourcePiston = !!Number(nbt.source ?? 0);
  }

  save() {
    return {
      blockState: this.level.registry.stateToNbt(this.movedState),
      facing: this.direction.ordinal,
      progress: this.progressO,
      extending: this.extending,
      source: this.isSourcePiston,
    };
  }
}
