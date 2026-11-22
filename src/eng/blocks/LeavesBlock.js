// Port of LeavesBlock (26.3): every leaf keeps `distance` = 1 + the smallest
// distance of its 6 neighbours (logs and other #prevents_nearby_leaf_decay
// blocks count as 0, non-leaves as 7). A shape update that could change it
// schedules a 1 gt tick, which sets the new distance with UPDATE_ALL, so a
// change spreads through connected leaves one block per game tick; observers
// see every step. Leaves at distance 7 that a player did not place decay on a
// random tick.
//
// Not simulated: waterlogging, drops (dropped items arrive with M5).

import { Block } from './Block.js';
import { DIRECTIONS } from '../core/Direction.js';

const MAX_DISTANCE = 7;

export class LeavesBlock extends Block {
  /** LeavesBlock.getOptionalDistanceAt: 0 for logs, the distance for leaves, none otherwise. */
  static getOptionalDistanceAt(level, state) {
    if (level.isInTag(state, 'prevents_nearby_leaf_decay')) return 0;
    const block = level.blockOf(state);
    return block.propByName.has('distance') ? block.get(state, 'distance') : null;
  }

  static getDistanceAt(level, state) {
    return LeavesBlock.getOptionalDistanceAt(level, state) ?? MAX_DISTANCE;
  }

  updateDistance(state, level, pos) {
    let newDistance = MAX_DISTANCE;
    for (const direction of DIRECTIONS) {
      newDistance = Math.min(newDistance, LeavesBlock.getDistanceAt(level, level.getBlockState(pos.relative(direction))) + 1);
      if (newDistance === 1) break;
    }
    return this.with(state, 'distance', newDistance);
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    const distanceFromNeighbor = LeavesBlock.getDistanceAt(level, neighbourState) + 1;
    if (distanceFromNeighbor !== 1 || this.get(state, 'distance') !== distanceFromNeighbor) {
      level.scheduleTick(pos, this, 1);
    }
    return state;
  }

  tick(state, level, pos) {
    level.setBlockAndUpdate(pos, this.updateDistance(state, level, pos));
  }

  decaying(state) {
    return !this.get(state, 'persistent') && this.get(state, 'distance') === MAX_DISTANCE;
  }

  randomTick(state, level, pos) {
    if (this.decaying(state)) {
      Block.dropResources(state, level, pos);
      level.removeBlock(pos, false);
    }
  }

  /** Player-placed leaves are persistent; the distance is computed from the neighbours. */
  getStateForPlacement(state, level, pos) {
    let s = this.with(this.defaultBlockState(), 'persistent', true);
    if (this.propByName.has('waterlogged')) s = this.with(s, 'waterlogged', false);
    return this.updateDistance(s, level, pos);
  }
}
