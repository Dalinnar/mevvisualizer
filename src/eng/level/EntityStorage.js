// Entities in the level: the tick list and the section storage (26.3).
//
// Tick order (EntityTickList): an insertion-ordered map by entity id, so
// entities tick in the order they were added. An entity added while the list
// is being iterated is not ticked that tick (vanilla copies the map); removed
// ones are skipped through isRemoved().
//
// Lookups (getEntities): sections of 16^3 blocks, visited like
// EntitySectionStorage.forEachAccessibleNonEmptySection: x from low to high,
// then the sections of that x in SectionPos.asLong order (z, then y, both as
// unsigned bit fields, so negative coordinates come after positive ones),
// entities of a section in the order they entered it. The search box is grown
// by 2 blocks sideways and 4 down when picking sections (entities can stick out
// of their section). This order is locational.

const sectionCoord = v => Math.floor(v) >> 4;
const key = (sx, sy, sz) => `${sx},${sy},${sz}`;

export class EntityStorage {
  constructor() {
    /** id -> entity, insertion order = tick order */
    this.tickList = new Map();
    /** section key -> { sx, sy, sz, entities: [] } */
    this.sections = new Map();
    /** sx -> Set of section keys (for the per-x walk) */
    this.byX = new Map();
  }

  get size() { return this.tickList.size; }

  /** Entities to tick this tick (a snapshot: additions wait for the next tick). */
  tickSnapshot() { return [...this.tickList.values()]; }

  all() { return this.tickList.values(); }

  add(entity) {
    this.tickList.set(entity.id, entity);
    this.addToSection(entity);
  }

  remove(entity) {
    this.tickList.delete(entity.id);
    this.removeFromSection(entity);
  }

  sectionKeyOf(entity) {
    const [x, y, z] = entity.position;
    return key(sectionCoord(x), sectionCoord(y), sectionCoord(z));
  }

  addToSection(entity) {
    const k = this.sectionKeyOf(entity);
    let s = this.sections.get(k);
    if (!s) {
      const [x, y, z] = entity.position;
      s = { sx: sectionCoord(x), sy: sectionCoord(y), sz: sectionCoord(z), entities: [] };
      this.sections.set(k, s);
      let set = this.byX.get(s.sx);
      if (!set) this.byX.set(s.sx, (set = new Set()));
      set.add(k);
    }
    s.entities.push(entity);
    entity.sectionKey = k;
  }

  removeFromSection(entity) {
    const k = entity.sectionKey;
    const s = k && this.sections.get(k);
    if (!s) return;
    const i = s.entities.indexOf(entity);
    if (i >= 0) s.entities.splice(i, 1);
    if (!s.entities.length) { // removeSectionIfEmpty
      this.sections.delete(k);
      this.byX.get(s.sx)?.delete(k);
    }
    entity.sectionKey = null;
  }

  /** EntityCallback.onMove: an entity that crossed into another section moves to the end of that section's list. */
  onMove(entity) {
    if (entity.sectionKey === null || entity.removed) return;
    if (this.sectionKeyOf(entity) !== entity.sectionKey) {
      this.removeFromSection(entity);
      this.addToSection(entity);
    }
  }

  /**
   * Level.getEntities(except, box, predicate): entities whose bounding box
   * intersects `box`, in section order.
   */
  getEntities(except, box, predicate = null) {
    const out = [];
    const xMin = sectionCoord(box.minX - 2), yMin = sectionCoord(box.minY - 4), zMin = sectionCoord(box.minZ - 2);
    const xMax = sectionCoord(box.maxX + 2), yMax = sectionCoord(box.maxY + 0), zMax = sectionCoord(box.maxZ + 2);
    for (let x = xMin; x <= xMax; x++) {
      const keys = this.byX.get(x);
      if (!keys?.size) continue;
      const list = [...keys].map(k => this.sections.get(k))
        .sort((a, b) => ((a.sz & 0x3fffff) - (b.sz & 0x3fffff)) || ((a.sy & 0xfffff) - (b.sy & 0xfffff)));
      for (const s of list) {
        if (s.sy < yMin || s.sy > yMax || s.sz < zMin || s.sz > zMax) continue;
        for (const e of s.entities) {
          if (e === except || e.removed) continue;
          if (e.getBoundingBox().intersects(box) && (!predicate || predicate(e))) out.push(e);
        }
      }
    }
    return out;
  }
}
