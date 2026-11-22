// Reproduces the iteration order of java.util.HashSet / HashMap.
//
// Vanilla iterates hash sets in a few order-sensitive places (redstone wire's
// update set, the piston's deleteAfterMove map). Their order depends on the
// keys' hashCode() and the table size, which is what makes dust
// "locational". This class implements the same table: power-of-two capacity
// (16 by default), load factor 0.75, hash spreading h ^ (h >>> 16), buckets
// keeping insertion order, and resizing that splits buckets in order.
//
// Not implemented: treeification of buckets with more than 8 entries (see
// docs/redstone-engine.md "Missing").

function spread(h) {
  return (h ^ (h >>> 16)) | 0;
}

export class JavaHashMap {
  /** @param {number} [initialCapacity] */
  constructor(initialCapacity = 16) {
    let cap = 1;
    while (cap < initialCapacity) cap <<= 1;
    this.table = new Array(cap).fill(null); // buckets: arrays of {hash, key, value}
    this.size = 0;
    this.threshold = (cap * 0.75) | 0;
  }

  /** @returns {{hash:number,key:any,value:any}|undefined} */
  _find(key, hash) {
    const bucket = this.table[hash & (this.table.length - 1)];
    if (!bucket) return undefined;
    for (const e of bucket) if (e.hash === hash && (e.key === key || e.key.equals(key))) return e;
    return undefined;
  }

  get(key) {
    return this._find(key, spread(key.hashCode()))?.value;
  }

  has(key) {
    return this._find(key, spread(key.hashCode())) !== undefined;
  }

  /** Returns the previous value (undefined if absent). */
  set(key, value) {
    const hash = spread(key.hashCode());
    const e = this._find(key, hash);
    if (e) { const old = e.value; e.value = value; return old; }
    const i = hash & (this.table.length - 1);
    (this.table[i] ??= []).push({ hash, key, value });
    if (++this.size > this.threshold) this._resize();
    return undefined;
  }

  delete(key) {
    const hash = spread(key.hashCode());
    const i = hash & (this.table.length - 1);
    const bucket = this.table[i];
    if (!bucket) return false;
    const j = bucket.findIndex(e => e.hash === hash && (e.key === key || e.key.equals(key)));
    if (j < 0) return false;
    bucket.splice(j, 1);
    if (!bucket.length) this.table[i] = null;
    this.size--;
    return true;
  }

  _resize() {
    const old = this.table, oldCap = old.length, cap = oldCap * 2;
    const table = new Array(cap).fill(null);
    for (let i = 0; i < oldCap; i++) {
      const bucket = old[i];
      if (!bucket) continue;
      const lo = [], hi = [];
      for (const e of bucket) ((e.hash & oldCap) === 0 ? lo : hi).push(e);
      if (lo.length) table[i] = lo;
      if (hi.length) table[i + oldCap] = hi;
    }
    this.table = table;
    this.threshold = (cap * 0.75) | 0;
  }

  *entries() {
    for (const bucket of this.table) if (bucket) for (const e of bucket) yield [e.key, e.value];
  }
  *keys() {
    for (const bucket of this.table) if (bucket) for (const e of bucket) yield e.key;
  }
  *values() {
    for (const bucket of this.table) if (bucket) for (const e of bucket) yield e.value;
  }
  [Symbol.iterator]() { return this.entries(); }
}

export class JavaHashSet {
  constructor(initialCapacity = 16) {
    this.map = new JavaHashMap(initialCapacity);
  }
  /** Returns true if the element was added. */
  add(key) { return this.map.set(key, true) === undefined; }
  has(key) { return this.map.has(key); }
  delete(key) { return this.map.delete(key); }
  get size() { return this.map.size; }
  [Symbol.iterator]() { return this.map.keys(); }
}
