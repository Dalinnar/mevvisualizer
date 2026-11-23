// Ports of WebBlock (cobweb) and PowderSnowBlock (26.3): blocks that make
// entities inside them stuck. Entity.makeStuckInBlock stores a speed
// multiplier and resets the fall distance; the entity's next move is scaled
// by it and its motion is cleared (Entity.move).
//
// Cobweb: x0.25 sideways, x0.05 vertically. Powder snow: x0.9 sideways, x1.5
// vertically, for every entity that is not living. Its collision shape depends
// on the entity: falling blocks land on it like a full block, an entity that
// has fallen more than 2.5 blocks lands on a 0.9 tall shape, others sink in.
//
// Not simulated: the Weaving effect, entities walking on powder snow (leather
// boots, the walkable mobs), burning entities melting powder snow.

import { Block } from './Block.js';
import { GridShape } from '../phys/Shapes.js';

const f = Math.fround;
const COBWEB_SPEED = [0.25, f(0.05), 0.25];
const POWDER_SNOW_SPEED = [f(0.9), 1.5, f(0.9)];
/** PowderSnowBlock.FALLING_COLLISION_SHAPE: Shapes.box(0, 0, 0, 1, 0.9F, 1) */
const FALLING_COLLISION_SHAPE = new GridShape(Float64Array.of(0, 0, 0, 1, f(0.9), 1));
const EMPTY = new GridShape(new Float64Array(0));
const FULL = new GridShape(Float64Array.of(0, 0, 0, 1, 1, 1));

export class WebBlock extends Block {
  entityInside(state, level, pos, entity) {
    entity.makeStuckInBlock?.(state, COBWEB_SPEED);
  }
}

export class PowderSnowBlock extends Block {
  entityInside(state, level, pos, entity) {
    if (entity.isLiving()) return; // living entities: only once their feet are in it (none simulated)
    entity.makeStuckInBlock?.(state, POWDER_SNOW_SPEED);
    // The snowflake particles roll the level random while the entity moves sideways.
    const known = entity.deltaMovement; // getKnownMovement
    if ((known[0] !== 0 || known[2] !== 0) && level.random.nextBoolean()) {
      level.random.nextFloat();
      level.random.nextFloat();
    }
  }

  /** PowderSnowBlock.getCollisionShape with an entity's context. */
  getEntityCollisionShape(state, level, x, y, z, entity) {
    if (entity.fallDistance > 2.5) return FALLING_COLLISION_SHAPE;
    if (entity.isA('FallingBlockEntity')) return FULL; // its own full block shape
    return EMPTY;
  }
}
