// net.minecraft.world.phys.AABB (immutable axis-aligned box, doubles).

export class AABB {
  constructor(minX, minY, minZ, maxX, maxY, maxZ) {
    this.minX = Math.min(minX, maxX); this.minY = Math.min(minY, maxY); this.minZ = Math.min(minZ, maxZ);
    this.maxX = Math.max(minX, maxX); this.maxY = Math.max(minY, maxY); this.maxZ = Math.max(minZ, maxZ);
  }

  min(axis) { return axis === 'x' ? this.minX : axis === 'y' ? this.minY : this.minZ; }
  max(axis) { return axis === 'x' ? this.maxX : axis === 'y' ? this.maxY : this.maxZ; }

  move(dx, dy, dz) {
    return new AABB(this.minX + dx, this.minY + dy, this.minZ + dz, this.maxX + dx, this.maxY + dy, this.maxZ + dz);
  }

  /** AABB.expandTowards: grows only on the side of the movement. */
  expandTowards(dx, dy, dz) {
    let { minX, minY, minZ, maxX, maxY, maxZ } = this;
    if (dx < 0) minX += dx; else if (dx > 0) maxX += dx;
    if (dy < 0) minY += dy; else if (dy > 0) maxY += dy;
    if (dz < 0) minZ += dz; else if (dz > 0) maxZ += dz;
    return new AABB(minX, minY, minZ, maxX, maxY, maxZ);
  }

  inflate(x, y = x, z = x) {
    return new AABB(this.minX - x, this.minY - y, this.minZ - z, this.maxX + x, this.maxY + y, this.maxZ + z);
  }

  deflate(v) { return this.inflate(-v); }

  /** AABB.intersects (strict). */
  intersects(minX, minY, minZ, maxX, maxY, maxZ) {
    if (typeof minX === 'object') ({ minX, minY, minZ, maxX, maxY, maxZ } = minX);
    return this.minX < maxX && this.maxX > minX && this.minY < maxY && this.maxY > minY && this.minZ < maxZ && this.maxZ > minZ;
  }

  toString() { return `AABB[${this.minX}, ${this.minY}, ${this.minZ}] -> [${this.maxX}, ${this.maxY}, ${this.maxZ}]`; }
}
