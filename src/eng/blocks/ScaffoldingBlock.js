// Port of ScaffoldingBlock (26.3).
//
// Every placement and every neighbour shape update schedules a tick 1 gt
// later. On that tick the block recomputes its distance (0 on a sturdy block,
// the scaffolding below's distance, or 1 + the smallest horizontal neighbour's)
// and its bottom flag. A change is written with setBlockAndUpdate, so it sends
// shape updates (the next scaffolding re-ticks: distance changes travel one
// block per game tick) and observers see it. When the distance reaches 7 the
// block breaks (destroyBlock); one that was already at 7 falls instead, as a
// falling block entity.
//
// The collision shape depends on who asks: an entity standing above the block
// gets the top and the legs, an entity inside the bottom layer of a "bottom"
// scaffolding gets the bottom slab, others pass through. Without an entity
// (the empty context) it is the stable shape, which is also its support shape.
//
// Not simulated: waterlogging (no fluids), players climbing or sneaking.

import { Block } from './Block.js';
import { HORIZONTAL, UP } from '../core/Direction.js';
import { FallingBlockEntity } from '../entity/FallingBlockEntity.js';
import { GridShape, collisionShapeOf } from '../phys/Shapes.js';

export const STABILITY_MAX_DISTANCE = 7;
const f = Math.fround;
const SHAPE_UNSTABLE_BOTTOM = new GridShape(Float64Array.of(0, 0, 0, 1, 2 / 16, 1));
const SHAPE_EMPTY = new GridShape(new Float64Array(0));

export class ScaffoldingBlock extends Block {
  /** ScaffoldingBlock.getDistance */
  static getDistance(level, pos) {
    const below = pos.below();
    const belowState = level.getBlockState(below);
    let distance = STABILITY_MAX_DISTANCE;
    const block = level.blockOf(belowState);
    if (block.isA('ScaffoldingBlock')) {
      distance = block.get(belowState, 'distance');
    } else if (level.isFaceSturdy(belowState, below, UP)) {
      return 0;
    }
    for (const direction of HORIZONTAL) {
      const relativeState = level.getBlockState(pos.relative(direction));
      const b = level.blockOf(relativeState);
      if (b.isA('ScaffoldingBlock')) {
        distance = Math.min(distance, b.get(relativeState, 'distance') + 1);
        if (distance === 1) break;
      }
    }
    return distance;
  }

  isBottom(level, pos, distance) {
    return distance > 0 && !this.is(level.getBlockState(pos.below()));
  }

  getStateForPlacement(state, level, pos) {
    const distance = ScaffoldingBlock.getDistance(level, pos);
    return this.with(this.with(this.with(this.defaultBlockState(), 'waterlogged', false), 'distance', distance), 'bottom', this.isBottom(level, pos, distance));
  }

  onPlace(state, level, pos) {
    level.scheduleTick(pos, this, 1);
  }

  updateShape(state, level, pos) {
    level.scheduleTick(pos, this, 1);
    return state;
  }

  tick(state, level, pos) {
    const distance = ScaffoldingBlock.getDistance(level, pos);
    const newState = this.with(this.with(state, 'distance', distance), 'bottom', this.isBottom(level, pos, distance));
    if (distance === STABILITY_MAX_DISTANCE) {
      if (this.get(state, 'distance') === STABILITY_MAX_DISTANCE) FallingBlockEntity.fall(level, pos, newState);
      else level.destroyBlock(pos, true);
    } else if (state !== newState) {
      level.setBlockAndUpdate(pos, newState);
    }
  }

  canSurvive(state, level, pos) {
    return ScaffoldingBlock.getDistance(level, pos) < STABILITY_MAX_DISTANCE;
  }

  /**
   * ScaffoldingBlock.getCollisionShape with an entity's CollisionContext:
   * isAbove compares the entity's feet (getY) to the top of a shape, minus
   * 1.0E-5F. Our entities never sneak (isDescending is false).
   */
  getEntityCollisionShape(state, level, x, y, z, entity) {
    const bottom = entity.position[1];
    if (bottom > y + 1 - f(1e-5) && !entity.isDescending?.()) return collisionShapeOf(level.registry, state);
    return this.get(state, 'distance') !== 0 && this.get(state, 'bottom') && bottom > y + 0 - f(1e-5)
      ? SHAPE_UNSTABLE_BOTTOM
      : SHAPE_EMPTY;
  }
}
