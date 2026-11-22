// Immutable block position (net.minecraft.core.BlockPos).
//
// M1 favours a faithful port over speed: positions are small objects, like
// vanilla's. M6 (optimization) can replace hot paths with packed numbers.

export class BlockPos {
  constructor(x, y, z) {
    this.x = x | 0;
    this.y = y | 0;
    this.z = z | 0;
  }

  relative(dir, n = 1) {
    return new BlockPos(this.x + dir.dx * n, this.y + dir.dy * n, this.z + dir.dz * n);
  }
  offset(dx, dy, dz) { return new BlockPos(this.x + dx, this.y + dy, this.z + dz); }
  above(n = 1) { return new BlockPos(this.x, this.y + n, this.z); }
  below(n = 1) { return new BlockPos(this.x, this.y - n, this.z); }
  north() { return new BlockPos(this.x, this.y, this.z - 1); }
  south() { return new BlockPos(this.x, this.y, this.z + 1); }
  west() { return new BlockPos(this.x - 1, this.y, this.z); }
  east() { return new BlockPos(this.x + 1, this.y, this.z); }

  equals(o) { return o === this || (o && o.x === this.x && o.y === this.y && o.z === this.z); }

  /** Vec3i.hashCode(): (y + z * 31) * 31 + x, with Java int overflow. */
  hashCode() {
    return (Math.imul((this.y + Math.imul(this.z, 31)) | 0, 31) + this.x) | 0;
  }

  /** Key usable in JS Maps/Sets. */
  get key() { return posKey(this.x, this.y, this.z); }

  toString() { return `${this.x}, ${this.y}, ${this.z}`; }
}

// Unique integer key (exact in a double: 20 + 12 + 20 bits) for
// |x|,|z| < 2^19 and |y| < 2^11, far beyond any schematic.
export function posKey(x, y, z) {
  return ((x + 0x80000) * 0x1000 + (y + 0x800)) * 0x100000 + (z + 0x80000);
}
