// The viewer's player inventory: 36 slots like the game (0-8 hotbar, 9-35
// main). Creative-style: placing a block does not use up the stack.
// Saved per browser so the hotbar survives reloads.

const KEY = 'mev-sim-inventory-v1';

const DEFAULT_HOTBAR = [
  'redstone', 'repeater', 'comparator', 'redstone_torch', 'lever',
  'stone_button', 'piston', 'sticky_piston', 'observer',
];
const DEFAULT_MAIN = [
  'redstone_block', 'redstone_lamp', 'hopper', 'chest', 'barrel', 'dropper', 'dispenser', 'note_block', 'target',
  'slime_block', 'honey_block', 'obsidian', 'stone', 'smooth_stone', 'white_concrete', 'glass', 'oak_button', 'shulker_box',
  'rail', 'powered_rail', 'detector_rail', 'activator_rail', 'composter', 'tnt', 'scaffolding',
  'oak_door', 'oak_trapdoor', 'oak_fence_gate',
];

export class PlayerInventory {
  /** @param {{name:string,maxStackSize:number}[]} items vanilla items (stack sizes) */
  constructor(items) {
    this.maxOf = new Map(items.map(i => [i.name, i.maxStackSize]));
    this.slots = new Array(36).fill(null);
    this.active = 0;
    this.onChange = null;
    if (!this.load()) {
      DEFAULT_HOTBAR.forEach((id, i) => this.slots[i] = this.stack('minecraft:' + id));
      DEFAULT_MAIN.forEach((id, i) => this.slots[9 + i] = this.stack('minecraft:' + id));
    }
  }

  stack(id, count, components = null) {
    if (!this.maxOf.has(id)) return null;
    const max = this.maxOf.get(id);
    const s = { id, count: Math.max(1, Math.min(count ?? max, max)), max };
    if (components) s.components = components;
    return s;
  }

  /** Item id in the selected hotbar slot, or null. */
  get selectedItem() { return this.slots[this.active]?.id ?? null; }

  select(i) {
    this.active = ((i % 9) + 9) % 9;
    this.changed();
  }

  /** Pick block: select the hotbar slot holding the item, or put it in the active slot. */
  pick(id) {
    const at = this.slots.slice(0, 9).findIndex(s => s?.id === id);
    if (at >= 0) this.active = at;
    else this.slots[this.active] = this.stack(id);
    this.changed();
  }

  // ---- slot target for ContainerDialog ----
  view() { return { title: 'Inventory', size: 36, slots: this.slots, layout: 'player', active: this.active }; }
  get label() { return 'creative: placing does not use items up'; }
  setSlot(i, s) { this.slots[i] = s ? this.stack(s.id, s.count, s.components) : null; this.changed(); }
  clear() { this.slots.fill(null); this.changed(); }
  add(s) {
    let left = s.count;
    const max = this.maxOf.get(s.id) ?? 64;
    const key = JSON.stringify(s.components ?? null);
    // hotbar first, then the main inventory, like picking up items; only identical stacks merge
    for (const i of [...Array(9).keys(), ...Array.from({ length: 27 }, (_, k) => k + 9)]) {
      if (left <= 0) break;
      const cur = this.slots[i];
      if (!cur) { const n = Math.min(left, max); this.slots[i] = this.stack(s.id, n, s.components); left -= n; }
      else if (cur.id === s.id && cur.count < max && JSON.stringify(cur.components ?? null) === key) {
        const n = Math.min(left, max - cur.count); cur.count += n; left -= n;
      }
    }
    this.changed();
    return left;
  }

  changed() {
    this.save();
    this.onChange?.();
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify({ slots: this.slots.map(s => s && (s.components ? [s.id, s.count, s.components] : [s.id, s.count])), active: this.active })); } catch { /* storage unavailable */ }
  }

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!Array.isArray(data.slots) || data.slots.length !== 36) return false;
      this.slots = data.slots.map(s => (s ? this.stack(s[0], s[1], s[2] ?? null) : null));
      this.active = Number(data.active) || 0;
      return true;
    } catch {
      return false;
    }
  }
}
