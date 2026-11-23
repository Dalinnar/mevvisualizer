// Ports of WallBlock, FenceBlock and IronBarsBlock (glass panes, iron bars),
// 26.3: their side connections are kept up to date through updateShape (and
// set on placement), so their collision boxes follow what is around them, also
// after pistons move them or their neighbours (B36 is not sturdy, so arms drop
// while a neighbour is moving and come back when it lands).

import { Block } from './Block.js';
import { NORTH, EAST, SOUTH, WEST, UP } from '../core/Direction.js';

const SIDES = [NORTH, EAST, SOUTH, WEST];

/** Block.isExceptionForConnection */
function isExceptionForConnection(level, state) {
  const block = level.blockOf(state);
  return block.isA('LeavesBlock') || ['minecraft:barrier', 'minecraft:carved_pumpkin', 'minecraft:jack_o_lantern', 'minecraft:melon', 'minecraft:pumpkin'].includes(block.name)
    || level.isInTag(state, 'shulker_boxes');
}

/** FenceGateBlock.connectsToDirection */
function gateConnects(level, state, direction) {
  const block = level.blockOf(state);
  return block.isA('FenceGateBlock') && block.get(state, 'facing').axis === direction.getClockWise().axis;
}

const sturdy = (level, state, pos, face) => level.isFaceSturdy(state, pos, face, 'FULL');

/** Fences and panes: one boolean property per side. */
class CrossCollisionConnecting extends Block {
  connectsTo(level, state, faceSolid, direction) { return false; }

  getStateForPlacement(state, level, pos) {
    let s = this.defaultBlockState();
    if (this.propByName.has('waterlogged')) s = this.with(s, 'waterlogged', false);
    for (const d of SIDES) {
      const n = level.getBlockState(pos.relative(d));
      s = this.with(s, d.name, this.connectsTo(level, n, sturdy(level, n, pos.relative(d), d.opposite), d.opposite));
    }
    return s;
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (!directionToNeighbour.isHorizontal()) return super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
    const opposite = directionToNeighbour.opposite;
    return this.with(state, directionToNeighbour.name, this.connectsTo(level, neighbourState, sturdy(level, neighbourState, neighbourPos, opposite), opposite));
  }
}

export class FenceBlock extends CrossCollisionConnecting {
  isSameFence(level, state) {
    return level.isInTag(state, 'fences') && level.isInTag(state, 'wooden_fences') === level.isInTag(this.defaultBlockState(), 'wooden_fences');
  }

  connectsTo(level, state, faceSolid, direction) {
    return (!isExceptionForConnection(level, state) && faceSolid) || this.isSameFence(level, state) || gateConnects(level, state, direction);
  }
}

export class IronBarsBlock extends CrossCollisionConnecting {
  /** IronBarsBlock.attachsTo */
  connectsTo(level, state, faceSolid) {
    return (!isExceptionForConnection(level, state) && faceSolid) || level.blockOf(state).isA('IronBarsBlock') || level.isInTag(state, 'walls');
  }
}

// WallBlock test shapes in pixels [minX, minZ, maxX, maxZ] (full height): the post and each arm.
const TEST_POST = [7, 7, 9, 9];
const TEST_WALL = { north: [7, 0, 9, 9], east: [7, 7, 16, 9], south: [7, 7, 9, 16], west: [0, 7, 9, 9] };

/**
 * isCovered(aboveShape.getFaceShape(DOWN), test): the parts of the block above
 * that touch its bottom face, seen from below, cover the test rectangle.
 */
function isCovered(boxes, [minX, minZ, maxX, maxZ]) {
  const rects = [];
  for (let i = 0; i < boxes.length; i += 6) {
    if (boxes[i + 1] <= 1e-7) rects.push([boxes[i] * 16, boxes[i + 2] * 16, boxes[i + 3] * 16, boxes[i + 5] * 16]);
  }
  if (!rects.length) return false;
  // cut the test rectangle along every rectangle edge and check each cell
  const xs = [...new Set([minX, maxX, ...rects.flatMap(r => [r[0], r[2]])])].filter(v => v >= minX && v <= maxX).sort((a, b) => a - b);
  const zs = [...new Set([minZ, maxZ, ...rects.flatMap(r => [r[1], r[3]])])].filter(v => v >= minZ && v <= maxZ).sort((a, b) => a - b);
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
      if (!rects.some(r => cx > r[0] - 1e-7 && cx < r[2] + 1e-7 && cz > r[1] - 1e-7 && cz < r[3] + 1e-7)) return false;
    }
  }
  return true;
}

export class WallBlock extends Block {
  connectsTo(level, state, faceSolid, direction) {
    return level.isInTag(state, 'walls') || (!isExceptionForConnection(level, state) && faceSolid)
      || level.blockOf(state).isA('IronBarsBlock') || gateConnects(level, state, direction);
  }

  isConnected(state, side) { return this.get(state, side) !== 'none'; }

  getStateForPlacement(state, level, pos) {
    const c = SIDES.map(d => {
      const n = level.getBlockState(pos.relative(d));
      return this.connectsTo(level, n, sturdy(level, n, pos.relative(d), d.opposite), d.opposite);
    });
    let s = this.defaultBlockState();
    if (this.propByName.has('waterlogged')) s = this.with(s, 'waterlogged', false);
    return this.updateWallShape(level, s, level.getBlockState(pos.above()), ...c);
  }

  updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState) {
    if (directionToNeighbour.name === 'down') return super.updateShape(state, level, pos, directionToNeighbour, neighbourPos, neighbourState);
    if (directionToNeighbour === UP) {
      return this.updateWallShape(level, state, neighbourState, ...SIDES.map(d => this.isConnected(state, d.name)));
    }
    const opposite = directionToNeighbour.opposite;
    const c = SIDES.map(d => (d === directionToNeighbour
      ? this.connectsTo(level, neighbourState, sturdy(level, neighbourState, neighbourPos, opposite), opposite)
      : this.isConnected(state, d.name)));
    return this.updateWallShape(level, state, level.getBlockState(pos.above()), ...c);
  }

  /** WallBlock.updateShape(level, state, topPos, topNeighbour, north, east, south, west) */
  updateWallShape(level, state, topNeighbour, north, east, south, west) {
    const aboveBoxes = level.registry.getCollisionBoxes(topNeighbour);
    let s = state;
    for (const [d, connected] of [[NORTH, north], [EAST, east], [SOUTH, south], [WEST, west]]) {
      s = this.with(s, d.name, connected ? (isCovered(aboveBoxes, TEST_WALL[d.name]) ? 'tall' : 'low') : 'none');
    }
    return this.with(s, 'up', this.shouldRaisePost(level, s, topNeighbour, aboveBoxes));
  }

  shouldRaisePost(level, state, topNeighbour, aboveBoxes) {
    const topBlock = level.blockOf(topNeighbour);
    if (topBlock.isA('WallBlock') && topBlock.get(topNeighbour, 'up')) return true;
    const n = this.get(state, 'north'), s = this.get(state, 'south'), e = this.get(state, 'east'), w = this.get(state, 'west');
    const southNone = s === 'none', westNone = w === 'none', eastNone = e === 'none', northNone = n === 'none';
    const hasCorner = (northNone && southNone && westNone && eastNone) || northNone !== southNone || westNone !== eastNone;
    if (hasCorner) return true;
    const hasHighWall = (n === 'tall' && s === 'tall') || (e === 'tall' && w === 'tall');
    return hasHighWall ? false : level.isInTag(topNeighbour, 'wall_post_override') || isCovered(aboveBoxes, TEST_POST);
  }
}
