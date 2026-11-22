// Port of net.minecraft.core.Direction (ordinal order matters: it is the
// iteration order of Direction.values() everywhere in vanilla).

export class Direction {
  constructor(ordinal, name, axis, dx, dy, dz) {
    this.ordinal = ordinal;
    this.name = name;
    this.axis = axis; // 'x' | 'y' | 'z'
    this.dx = dx; this.dy = dy; this.dz = dz;
    /** @type {Direction} */ this.opposite = null;
    /** @type {Direction} */ this.clockWise = null;        // horizontal only
    /** @type {Direction} */ this.counterClockWise = null; // horizontal only
  }
  getOpposite() { return this.opposite; }
  getClockWise() { return this.clockWise; }
  getCounterClockWise() { return this.counterClockWise; }
  getAxis() { return this.axis; }
  isHorizontal() { return this.axis !== 'y'; }
  toString() { return this.name; }
}

export const DOWN = new Direction(0, 'down', 'y', 0, -1, 0);
export const UP = new Direction(1, 'up', 'y', 0, 1, 0);
export const NORTH = new Direction(2, 'north', 'z', 0, 0, -1);
export const SOUTH = new Direction(3, 'south', 'z', 0, 0, 1);
export const WEST = new Direction(4, 'west', 'x', -1, 0, 0);
export const EAST = new Direction(5, 'east', 'x', 1, 0, 0);

DOWN.opposite = UP; UP.opposite = DOWN;
NORTH.opposite = SOUTH; SOUTH.opposite = NORTH;
WEST.opposite = EAST; EAST.opposite = WEST;
NORTH.clockWise = EAST; EAST.clockWise = SOUTH; SOUTH.clockWise = WEST; WEST.clockWise = NORTH;
NORTH.counterClockWise = WEST; WEST.counterClockWise = SOUTH; SOUTH.counterClockWise = EAST; EAST.counterClockWise = NORTH;

/** Direction.values() */
export const DIRECTIONS = Object.freeze([DOWN, UP, NORTH, SOUTH, WEST, EAST]);
/** Direction.Plane.HORIZONTAL */
export const HORIZONTAL = Object.freeze([NORTH, EAST, SOUTH, WEST]);
/** Direction.Plane.VERTICAL */
export const VERTICAL = Object.freeze([UP, DOWN]);

const BY_NAME = new Map(DIRECTIONS.map(d => [d.name, d]));
/** @returns {Direction} */
export function directionByName(name) {
  return BY_NAME.get(name);
}
