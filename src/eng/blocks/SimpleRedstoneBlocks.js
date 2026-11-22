// Ports of RedstoneLampBlock, PoweredBlock (redstone block), TargetBlock and
// the redstone part of NoteBlock (26.3).

import { Block, UPDATE_CLIENTS, UPDATE_KNOWN_SHAPE } from './Block.js';

export class RedstoneLampBlock extends Block {
  getStateForPlacement(state, level, pos) {
    return this.with(state, 'lit', level.hasNeighborSignal(pos));
  }

  neighborChanged(state, level, pos) {
    const isLit = this.get(state, 'lit');
    if (isLit !== level.hasNeighborSignal(pos)) {
      if (isLit) level.scheduleTick(pos, this, 4);
      else level.setBlock(pos, this.registry.cycle(state, 'lit'), UPDATE_CLIENTS);
    }
  }

  tick(state, level, pos) {
    if (this.get(state, 'lit') && !level.hasNeighborSignal(pos)) {
      level.setBlock(pos, this.registry.cycle(state, 'lit'), UPDATE_CLIENTS);
    }
  }
}

export class PoweredBlock extends Block {
  isSignalSource() { return true; }
  ownSignal() { return 15; }
}

export class TargetBlock extends Block {
  // Projectile hits need entities (M5). The tick and placement logic is ported.
  tick(state, level, pos) {
    if (this.get(state, 'power') !== 0) level.setBlockAndUpdate(pos, this.with(state, 'power', 0));
  }

  ownSignal(state) { return this.get(state, 'power'); }

  isSignalSource() { return true; }

  onPlace(state, level, pos, oldState) {
    if (!this.is(oldState)) {
      if (this.get(state, 'power') > 0 && !level.blockTicks.hasScheduledTick(pos, this)) {
        level.setBlock(pos, this.with(state, 'power', 0), UPDATE_CLIENTS | UPDATE_KNOWN_SHAPE);
      }
    }
  }
}

// NoteBlockInstrument values whose sound works with a block above.
const WORKS_ABOVE = new Set([
  'zombie', 'skeleton', 'creeper', 'dragon', 'wither_skeleton', 'piglin', 'custom_head',
]);

export class NoteBlock extends Block {
  /** NoteBlock.setInstrument: a mob head above wins, otherwise the block below decides. */
  setInstrument(level, pos, state) {
    const R = level.registry;
    const instrumentAbove = R.getInstrument(level.getBlockState(pos.above()));
    if (WORKS_ABOVE.has(instrumentAbove)) return this.with(state, 'instrument', instrumentAbove);
    const instrumentBelow = R.getInstrument(level.getBlockState(pos.below()));
    return this.with(state, 'instrument', WORKS_ABOVE.has(instrumentBelow) ? 'harp' : instrumentBelow);
  }

  getStateForPlacement(state, level, pos) {
    return this.setInstrument(level, pos, this.defaultBlockState());
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    return directionToNeighbour.axis === 'y'
      ? this.setInstrument(level, pos, state)
      : super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
  }

  neighborChanged(state, level, pos) {
    const signal = level.hasNeighborSignal(pos);
    if (signal !== this.get(state, 'powered')) {
      if (signal) this.playNote(state, level, pos);
      level.setBlockAndUpdate(pos, this.with(state, 'powered', signal));
    }
  }

  playNote(state, level, pos) {
    if (WORKS_ABOVE.has(this.get(state, 'instrument')) || level.registry.isAir(level.getBlockState(pos.above()))) {
      level.blockEvent(pos, this, 0, 0);
    }
  }

  useWithoutItem(state, level, pos) {
    state = this.registry.cycle(state, 'note');
    level.setBlockAndUpdate(pos, state);
    this.playNote(state, level, pos);
    return true;
  }

  triggerEvent(state, level, pos) {
    level.onLevelEvent?.('note', pos, { instrument: this.get(state, 'instrument'), note: this.get(state, 'note') });
    return true;
  }
}
