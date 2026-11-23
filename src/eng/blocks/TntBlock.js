// Ports of TntBlock and the entity part of SlimeBlock (26.3).
//
// TNT primes (and turns into a PrimedTnt entity) when it gets a redstone
// signal, when placed already powered, when lit with flint and steel or a
// fire charge, and with a short random fuse when another explosion hits it.
// Unstable TNT primes when a (survival) player breaks it.

import { Block, UPDATE_ALL, UPDATE_IMMEDIATE } from './Block.js';
import { PrimedTnt } from '../entity/PrimedTnt.js';

export class TntBlock extends Block {
  onPlace(state, level, pos, oldState) {
    if (!this.is(oldState) && level.hasNeighborSignal(pos) && TntBlock.prime(level, pos)) level.removeBlock(pos, false);
  }

  neighborChanged(state, level, pos) {
    if (level.hasNeighborSignal(pos) && TntBlock.prime(level, pos)) level.removeBlock(pos, false);
  }

  /** TntBlock.wasExploded: a primed TNT with a short random fuse (10-29 gt). */
  wasExploded(level, pos) {
    const primed = new PrimedTnt(level, pos.x + 0.5, pos.y, pos.z + 0.5);
    primed.fuse = PrimedTnt.getRandomShortFuse(primed.fuse, level.random);
    level.addFreshEntity(primed);
  }

  static prime(level, pos) {
    level.addFreshEntity(new PrimedTnt(level, pos.x + 0.5, pos.y, pos.z + 0.5));
    return true;
  }

  /** Flint and steel or a fire charge (right-click with the item). */
  useItemOn(itemStack, state, level, pos) {
    const name = itemStack.item?.name;
    if (name !== 'minecraft:flint_and_steel' && name !== 'minecraft:fire_charge') return false;
    if (TntBlock.prime(level, pos)) level.setBlock(pos, level.AIR, UPDATE_ALL | UPDATE_IMMEDIATE);
    return true;
  }

  /** Simulator: a click lights it too (no flint and steel needed). */
  useWithoutItem(state, level, pos) {
    return this.useItemOn({ item: { name: 'minecraft:flint_and_steel' } }, state, level, pos);
  }

  /** Unstable TNT primes when broken (playerWillDestroy). */
  playerWillDestroy(level, pos, state) {
    if (this.get(state, 'unstable')) TntBlock.prime(level, pos);
  }
}

export class SlimeBlock extends Block {
  /** SlimeBlock.stepOn: slow, nearly flat movement loses speed. */
  stepOn(level, pos, state, entity) {
    const d = entity.deltaMovement;
    const absDeltaY = Math.abs(d[1]);
    if (absDeltaY < 0.1) {
      const scale = 0.4 + absDeltaY * 0.2;
      entity.setDeltaMovement(d[0] * scale, d[1], d[2] * scale);
    }
  }
}
