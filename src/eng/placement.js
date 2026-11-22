// Player block placement (BlockItem.place + each block's getStateForPlacement)
// from a click context, like BlockPlaceContext:
//   face       the clicked face of the block that was clicked (Direction)
//   look       the player's look vector [x, y, z]
// Blocks whose placement depends on the world (wire connections, lamp lit,
// repeater lock, note block instrument) fix their state afterwards in
// Block.getStateForPlacement, which Engine.place runs.

import { DIRECTIONS, UP, DOWN, NORTH, SOUTH, WEST, EAST } from './core/Direction.js';

/** Direction.orderedByNearest: the 6 directions sorted by how much the look vector points along them. */
export function nearestLookingDirections(look) {
  const [x, y, z] = look;
  return [...DIRECTIONS].sort((a, b) => (b.dx * x + b.dy * y + b.dz * z) - (a.dx * x + a.dy * y + a.dz * z));
}

/** BlockPlaceContext.getNearestLookingDirections: the clicked face's opposite first. */
function placeDirections(ctx) {
  const dirs = nearestLookingDirections(ctx.look).filter(d => d !== ctx.face.opposite);
  return [ctx.face.opposite, ...dirs];
}

export function horizontalDirection(look) {
  const [x, , z] = look;
  return Math.abs(x) > Math.abs(z) ? (x > 0 ? EAST : WEST) : (z > 0 ? SOUTH : NORTH);
}

/**
 * Candidate states for placing `block` at pos, best first (vanilla tries the
 * nearest-looking directions in order and keeps the first that can survive).
 */
export function placementCandidates(registry, block, ctx) {
  const R = registry;
  const def = block.defaultBlockState();
  const has = p => block.propByName.has(p);
  const set = (s, p, v) => (block.propByName.get(p)?.indexByRaw.has(typeof v === 'object' ? v.name : String(v)) ? block.with(s, p, v) : s);
  const look = ctx.look;
  const horizontal = horizontalDirection(look);
  const nearest = nearestLookingDirections(look)[0];

  // Torches: standing on top, wall variant on a side.
  if (block.isA('BaseTorchBlock') && !block.isA('WallTorchBlock') && !block.isA('RedstoneWallTorchBlock')) {
    const wall = R.byName.get(block.name.replace(/_torch$/, '_wall_torch'));
    const out = [];
    for (const d of placeDirections(ctx)) {
      if (d === DOWN) out.push(def);
      else if (d.isHorizontal() && wall) out.push(wall.with(wall.defaultBlockState(), 'facing', d.opposite));
    }
    return out;
  }

  // Levers, buttons (FaceAttachedHorizontalDirectionalBlock).
  if (has('face') && has('facing')) {
    return placeDirections(ctx).map(d => d.axis === 'y'
      ? set(set(def, 'face', d === UP ? 'ceiling' : 'floor'), 'facing', horizontal)
      : set(set(def, 'face', 'wall'), 'facing', d.opposite));
  }

  let s = def;
  if (block.isA('DiodeBlock') || block.isA('ChestBlock') || block.isA('StairBlock')) {
    s = set(s, 'facing', horizontal.opposite);
  } else if (block.isA('ObserverBlock')) {
    s = set(s, 'facing', nearest);
  } else if (block.isA('PistonBaseBlock') || block.isA('DispenserBlock') || block.isA('BarrelBlock')) {
    s = set(s, 'facing', nearest.opposite);
  } else if (block.isA('HopperBlock')) {
    const d = ctx.face.opposite;
    s = set(s, 'facing', d.axis === 'y' ? DOWN : d);
  } else if (has('facing')) {
    const values = block.propByName.get('facing').raw;
    s = set(s, 'facing', values.length === 6 ? nearest.opposite : horizontal.opposite);
  }
  if (has('axis')) s = set(s, 'axis', ctx.face.axis);
  if (block.isA('SlabBlock')) s = set(s, 'type', ctx.face === DOWN ? 'top' : 'bottom');
  if (has('half') && block.isA('StairBlock')) s = set(s, 'half', ctx.face === DOWN ? 'top' : 'bottom');
  return [s];
}
