// Port of the parts of net.minecraft.world.item.ItemStack that containers use.
//
// An item is a registry entry { name, maxStackSize, block }. Components are
// kept as an opaque plain object: only equality matters here
// (isSameItemSameComponents) plus `minecraft:max_stack_size`.

export class ItemStack {
  /**
   * @param {{name:string,maxStackSize:number,block:any}|null} item
   * @param {number} count
   * @param {object|null} components
   */
  constructor(item, count = 1, components = null) {
    this.item = item;
    this.count = item ? count : 0;
    this.components = components && Object.keys(components).length ? components : null;
    this._componentsKey = this.components ? stableKey(this.components) : '';
  }

  static get EMPTY() { return EMPTY; }

  isEmpty() { return this === EMPTY || !this.item || this.count <= 0; }

  getItem() { return this.item; }
  getCount() { return this.isEmpty() ? 0 : this.count; }
  // The shared EMPTY stack ignores writes, like vanilla's.
  setCount(n) { if (this !== EMPTY) this.count = n; }
  grow(n) { if (this !== EMPTY) this.count += n; }
  shrink(n) { if (this !== EMPTY) this.count -= n; }

  getMaxStackSize() {
    const override = this.components?.['minecraft:max_stack_size'];
    return override !== undefined ? Number(override) : (this.item?.maxStackSize ?? 64);
  }

  isStackable() { return this.getMaxStackSize() > 1; }

  /** Sets (or with null/undefined removes) a component, keeping the equality key up to date. */
  setComponent(key, value) {
    if (this === EMPTY) return;
    const c = { ...(this.components ?? {}) };
    if (value == null) delete c[key];
    else c[key] = value;
    this.components = Object.keys(c).length ? c : null;
    this._componentsKey = this.components ? stableKey(this.components) : '';
  }

  // ---- durability (max_damage / damage / unbreakable components) ----
  getMaxDamage() {
    const override = this.components?.['minecraft:max_damage'];
    return override !== undefined ? Number(override) : (this.item?.maxDamage ?? 0);
  }

  isDamageableItem() { return this.getMaxDamage() > 0 && !this.components?.['minecraft:unbreakable']; }

  getDamageValue() {
    return Math.min(Math.max(Number(this.components?.['minecraft:damage'] ?? 0), 0), this.getMaxDamage());
  }

  /** ItemStack.setDamageValue: clamped to [0, max]; 0 is the default, so the component is dropped. */
  setDamageValue(value) {
    const v = Math.min(Math.max(value, 0), this.getMaxDamage());
    this.setComponent('minecraft:damage', v === 0 ? null : v);
  }

  isBroken() { return this.isDamageableItem() && this.getDamageValue() >= this.getMaxDamage(); }

  /**
   * ItemStack.hurtAndBreak without a player: no enchantments are simulated
   * (Unbreaking would roll the level random), so the damage is `amount`.
   * A broken item is used up (the stack shrinks by one).
   */
  hurtAndBreak(amount) {
    if (!this.isDamageableItem() || amount === 0) return;
    this.setDamageValue(this.getDamageValue() + amount);
    if (this.isBroken()) this.shrink(1);
  }

  /** ItemStack.canBeHurtBy: the damage_resistant component lists the damage type tag it resists. */
  canBeHurtBy(damageTypeTag) { return this.item?.damageResistant !== damageTypeTag; }

  /** Takes `amount` items off into a new stack (ItemStack.split). */
  split(amount) {
    const n = Math.min(amount, this.getCount());
    const out = this.copyWithCount(n);
    this.shrink(n);
    return out;
  }

  copy() { return this.isEmpty() ? EMPTY : new ItemStack(this.item, this.count, this.components && structuredClone(this.components)); }

  copyWithCount(n) {
    if (this.isEmpty()) return EMPTY;
    const c = this.copy();
    c.setCount(n);
    return c;
  }

  limitSize(max) {
    if (!this.isEmpty() && this.count > max) this.setCount(max);
  }

  static isSameItem(a, b) { return a.item === b.item; }

  static isSameItemSameComponents(a, b) {
    if (a.item !== b.item) return false;
    if (a.isEmpty() && b.isEmpty()) return true;
    return a._componentsKey === b._componentsKey;
  }

  toString() { return this.isEmpty() ? 'empty' : `${this.count} ${this.item.name}`; }

  /** Litematic / NBT item: { id, count | Count, components | tag }. */
  static fromNbt(registry, nbt) {
    if (!nbt || !nbt.id) return EMPTY;
    const item = registry.items.get(nbt.id) ?? registry.items.get('minecraft:' + nbt.id);
    if (!item) return EMPTY;
    const count = Number(nbt.count ?? nbt.Count ?? 1);
    return new ItemStack(item, count, nbt.components ?? (nbt.tag ? { 'minecraft:custom_data': nbt.tag } : null));
  }

  toNbt() {
    const out = { id: this.item.name, count: this.count };
    if (this.components) out.components = this.components;
    return out;
  }
}

const EMPTY = new ItemStack(null, 0);

function stableKey(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableKey).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableKey(v[k])).join(',') + '}';
}
