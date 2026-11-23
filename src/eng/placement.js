// Player block placement (BlockItem.place + each block's getStateForPlacement)
// from a click context, like BlockPlaceContext:
//   face       the clicked face of the block that was clicked (Direction)
//   look       the player's look vector [x, y, z]
//   click      clicked point relative to the placed block's corner [x, y, z] (optional)
//   replacing  whether the clicked block itself is being replaced (optional)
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

  // Coral fans: standing on top, the wall fan on a side (StandingAndWallBlockItem, like torches).
  if (block.isA('BaseCoralFanBlock') && !block.isA('BaseCoralWallFanBlock')) {
    const wall = R.byName.get(block.name.replace(/_coral_fan$/, '_coral_wall_fan'));
    const out = [];
    for (const d of placeDirections(ctx)) {
      if (d === DOWN) out.push(def);
      else if (d.isHorizontal() && wall) out.push(wall.with(wall.defaultBlockState(), 'facing', d.opposite));
    }
    return out;
  }
  if (block.isA('BaseCoralWallFanBlock')) {
    return placeDirections(ctx).filter(d => d.isHorizontal()).map(d => set(def, 'facing', d.opposite));
  }

  // Bell: floor/ceiling on a top/bottom face; on a side, wall first, then floor, then ceiling.
  if (block.isA('BellBlock')) {
    const st = (attachment, facing) => set(set(def, 'attachment', attachment), 'facing', facing);
    if (ctx.face.axis === 'y') return [st(ctx.face === DOWN ? 'ceiling' : 'floor', horizontal)];
    const facing = ctx.face.opposite;
    return [st('single_wall', facing), st('floor', facing), st('ceiling', facing)];
  }

  // Tripwire hook: the nearest horizontal looking direction it can hang on.
  if (block.isA('TripWireHookBlock')) {
    return placeDirections(ctx).filter(d => d.isHorizontal()).map(d => set(def, 'facing', d.opposite));
  }

  // Crafter: front faces the player, top from the vertical look.
  if (block.isA('CrafterBlock')) {
    const front = nearest.opposite;
    const top = front === DOWN ? horizontal.opposite : front === UP ? horizontal : UP;
    return [set(def, 'orientation', `${front.name}_${top.name}`)];
  }

  // Levers, buttons (FaceAttachedHorizontalDirectionalBlock).
  if (has('face') && has('facing')) {
    return placeDirections(ctx).map(d => d.axis === 'y'
      ? set(set(def, 'face', d === UP ? 'ceiling' : 'floor'), 'facing', horizontal)
      : set(set(def, 'face', 'wall'), 'facing', d.opposite));
  }

  let s = def;
  if (block.isA('AnvilBlock')) {
    s = set(s, 'facing', horizontal.getClockWise()); // AnvilBlock.getStateForPlacement
  } else if (block.isA('DoorBlock') || block.isA('FenceGateBlock') || block.isA('DecoratedPotBlock')) {
    s = set(s, 'facing', horizontal); // getHorizontalDirection: the way the player looks
  } else if (block.isA('TrapDoorBlock')) {
    const clickY = ctx.click ? ctx.click[1] : 0.5;
    if (!ctx.replacing && ctx.face.isHorizontal()) {
      s = set(set(s, 'facing', ctx.face), 'half', clickY > 0.5 ? 'top' : 'bottom');
    } else {
      s = set(set(s, 'facing', horizontal.opposite), 'half', ctx.face === UP ? 'bottom' : 'top');
    }
  } else if (block.isA('DiodeBlock') || block.isA('ChestBlock') || block.isA('StairBlock')) {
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
  if (block.isA('BaseRailBlock')) s = set(s, 'shape', horizontal.axis === 'x' ? 'east_west' : 'north_south');
  if (has('axis')) s = set(s, 'axis', ctx.face.axis);
  if (block.isA('SlabBlock')) s = set(s, 'type', ctx.face === DOWN ? 'top' : 'bottom');
  if (has('half') && block.isA('StairBlock')) s = set(s, 'half', ctx.face === DOWN ? 'top' : 'bottom');
  return [s];
}
