// Inventory dialog for the redstone simulation. Works on any slot "target":
// a container in the world (hoppers moving items, droppers firing — shown
// live) or the player inventory (hotbar + main slots). Lets the user add items
// (64-stackable, 16-stackable or unstackable), set a slot, fill or clear.
//
// A target is { view() -> { title, size, slots, layout? }, setSlot(i, stack),
// add(stack) -> left over, clear(), label? }.
//
// Uses the item icons of the material list (materials.js catalog); stack sizes
// come from the engine (vanilla 26.3 data).

import { materialIconStyle } from '../materials.js';

const QUICK = [
  { id: 'minecraft:stone', label: '64', title: '64-stackable (stone)' },
  { id: 'minecraft:ender_pearl', label: '16', title: '16-stackable (ender pearl)' },
  { id: 'minecraft:iron_shovel', label: '1', title: 'Unstackable (iron shovel)' },
];

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class ContainerDialog {
  constructor() {
    this.el = null;
    this.target = null;
    this.catalog = null;
    this.items = [];
    this.selectedSlot = 0;
    this.chosen = QUICK[0].id;
    this.filter = '';
    this.stackFilter = 'all';
  }

  get isOpen() { return !!this.el?.open; }

  /** @param {any} target slot target (see top) @param {any} catalog item icons @param {{name:string,maxStackSize:number}[]} items */
  open(target, catalog, items) {
    if (this.target !== target) this.selectedSlot = 0;
    this.target = target;
    this.catalog = catalog;
    this.items = items;
    this.itemByName = new Map(this.items.map(i => [i.name, i]));
    this.build();
    // Non-modal: the simulation controls stay usable while watching items move.
    if (!this.el.open) this.el.show();
    this.render();
  }

  close() {
    if (this.el?.open) this.el.close();
  }

  /** Called on every simulation status update while open. */
  refresh() {
    if (this.isOpen) this.renderSlots();
  }

  build() {
    if (this.el) return;
    const el = this.el = document.createElement('dialog');
    el.className = 'materials-dialog inv-dialog';
    el.innerHTML = `
      <div class="materials-header">
        <div>
          <div class="materials-title" id="inv-title">Container</div>
          <div class="materials-summary" id="inv-summary"></div>
        </div>
        <button class="materials-close" id="inv-close" title="Close (Esc)">✕</button>
      </div>
      <div class="inv-slots" id="inv-slots" role="grid"></div>
      <div class="inv-picker">
        <div class="inv-quick" id="inv-quick"></div>
        <div class="materials-toolbar">
          <input id="inv-search" type="search" placeholder="Search items…" autocomplete="off">
          <select id="inv-stack" title="Filter by stack size">
            <option value="all">All stack sizes</option>
            <option value="64">64-stackable</option>
            <option value="16">16-stackable</option>
            <option value="1">Unstackable</option>
          </select>
        </div>
        <div class="inv-results" id="inv-results"></div>
        <div class="inv-chosen">
          <span id="inv-chosen-icon" class="materials-icon"></span>
          <span id="inv-chosen-name" class="inv-chosen-name"></span>
          <label>× <input id="inv-count" type="number" min="1" value="64"></label>
        </div>
      </div>
      <div class="materials-footer inv-actions">
        <button id="inv-set" title="Put the chosen item in the selected slot">Set slot</button>
        <button id="inv-add" title="Add to the first slots that fit">Add</button>
        <button id="inv-fill" title="Fill every slot with full stacks">Fill all</button>
        <button id="inv-clear-slot" title="Empty the selected slot">Empty slot</button>
        <button id="inv-lock" title="Disable / enable the selected slot (crafter: only empty slots can be disabled)" hidden>Lock slot</button>
        <button id="inv-clear" class="btn-quiet-danger" title="Empty the whole container">Clear all</button>
      </div>`;
    document.body.appendChild(el);

    const $ = id => el.querySelector('#' + id);
    $('inv-close').addEventListener('click', () => this.close());
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.close(); } });
    $('inv-search').addEventListener('input', e => { this.filter = e.target.value.trim().toLowerCase(); this.renderResults(); });
    $('inv-stack').addEventListener('change', e => { this.stackFilter = e.target.value; this.renderResults(); });
    $('inv-quick').addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (b) this.choose(b.dataset.id);
    });
    $('inv-results').addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (b) this.choose(b.dataset.id);
    });
    $('inv-slots').addEventListener('click', e => {
      const b = e.target.closest('[data-slot]');
      if (!b) return;
      this.selectedSlot = Number(b.dataset.slot);
      this.renderSlots();
    });
    $('inv-slots').addEventListener('contextmenu', e => {
      const b = e.target.closest('[data-slot]');
      if (!b) return;
      e.preventDefault();
      this.target.setSlot(Number(b.dataset.slot), null);
      this.renderSlots();
    });
    const count = () => Math.max(1, Math.trunc(Number($('inv-count').value)) || 1);
    $('inv-set').addEventListener('click', () => {
      const max = this.itemByName.get(this.chosen)?.maxStackSize ?? 64;
      this.target.setSlot(this.selectedSlot, { id: this.chosen, count: Math.min(count(), max) });
      this.renderSlots();
    });
    $('inv-add').addEventListener('click', () => {
      const left = this.target.add({ id: this.chosen, count: count() });
      this.setSummary(left ? `${left} did not fit` : '');
      this.renderSlots();
    });
    $('inv-fill').addEventListener('click', () => {
      const c = this.target.view();
      const max = this.itemByName.get(this.chosen)?.maxStackSize ?? 64;
      this.target.clear();
      this.target.add({ id: this.chosen, count: max * c.size });
      this.renderSlots();
    });
    $('inv-clear-slot').addEventListener('click', () => {
      this.target.setSlot(this.selectedSlot, null);
      this.renderSlots();
    });
    $('inv-lock').addEventListener('click', () => {
      if (this.selectedSlot == null || !this.target.toggleSlot) return;
      this.target.toggleSlot(this.selectedSlot);
      this.renderSlots();
    });
    $('inv-clear').addEventListener('click', () => {
      this.target.clear();
      this.renderSlots();
    });
  }

  choose(id) {
    this.chosen = id;
    const max = this.itemByName.get(id)?.maxStackSize ?? 64;
    this.el.querySelector('#inv-count').value = max;
    this.renderChosen();
  }

  iconStyle(id) {
    const entry = this.catalog?.byId.get(id.replace('minecraft:', ''));
    return entry ? materialIconStyle({ atlasIndex: entry.i }, this.catalog) : null;
  }

  displayName(id) {
    return this.catalog?.byId.get(id.replace('minecraft:', ''))?.d ?? id.replace('minecraft:', '').replace(/_/g, ' ');
  }

  iconHtml(id) {
    const style = this.iconStyle(id);
    return `<span class="materials-icon${style ? '' : ' missing'}"${style ? ` style='${style}'` : ''}></span>`;
  }

  setSummary(extra) {
    const c = this.target.view();
    const used = c ? c.slots.filter(Boolean).length : 0;
    const parts = [this.target.label, `${used}/${c?.size ?? 0} slots used`, extra].filter(Boolean);
    this.el.querySelector('#inv-summary').textContent = parts.join(' · ');
  }

  render() {
    const c = this.target.view();
    this.el.querySelector('#inv-title').textContent = c?.title ?? 'Container';
    this.el.querySelector('#inv-quick').innerHTML = QUICK.map(q =>
      `<button type="button" data-id="${q.id}" title="${esc(q.title)}">${this.iconHtml(q.id)}<span>${q.label}</span></button>`).join('');
    this.renderSlots();
    this.renderResults();
    this.renderChosen();
  }

  renderSlots() {
    const c = this.target.view();
    const grid = this.el.querySelector('#inv-slots');
    if (!c) { grid.innerHTML = '<div class="materials-empty">This block is no longer a container.</div>'; return; }
    grid.style.setProperty('--cols', c.size === 5 ? 5 : c.size === 9 ? 3 : 9);
    // Player inventory: main slots (9-35) on top, the hotbar (0-8) below, like the game.
    const order = c.layout === 'player'
      ? [...Array.from({ length: 27 }, (_, i) => i + 9), ...Array.from({ length: 9 }, (_, i) => i)]
      : c.slots.map((_, i) => i);
    this.el.querySelector('#inv-lock').hidden = !this.target.toggleSlot || !c.disabled;
    grid.innerHTML = order.map(i => {
      const s = c.slots[i];
      const hotbar = c.layout === 'player' && i < 9;
      const locked = !!c.disabled?.[i];
      return `
      <div class="inv-slot${locked ? ' locked' : ''}${i === this.selectedSlot ? ' selected' : ''}${hotbar && i === 0 ? ' hotbar-first' : ''}${hotbar && i === c.active ? ' active' : ''}" data-slot="${i}" role="gridcell"
        title="${s ? esc(`${this.displayName(s.id)} × ${s.count} (stacks to ${s.max})`) : locked ? `Slot ${i} (disabled)` : hotbar ? `Hotbar ${i + 1}` : `Slot ${i}`}">
        ${s ? this.iconHtml(s.id) + (s.count > 1 ? `<span class="inv-count">${s.count}</span>` : '') : ''}
      </div>`;
    }).join('');
    this.setSummary();
  }

  renderResults() {
    const f = this.filter, sf = this.stackFilter;
    const list = this.items.filter(i =>
      (sf === 'all' || String(i.maxStackSize) === sf)
      && (!f || i.name.includes(f) || this.displayName(i.name).toLowerCase().includes(f)));
    const shown = list.slice(0, 60);
    this.el.querySelector('#inv-results').innerHTML = shown.map(i =>
      `<button type="button" data-id="${i.name}" title="${esc(this.displayName(i.name))} (stacks to ${i.maxStackSize})">${this.iconHtml(i.name)}</button>`).join('')
      + (list.length > shown.length ? `<span class="inv-more">+${list.length - shown.length} more, refine the search</span>` : '')
      + (!list.length ? '<span class="inv-more">No items match.</span>' : '');
  }

  renderChosen() {
    const style = this.iconStyle(this.chosen);
    const icon = this.el.querySelector('#inv-chosen-icon');
    icon.className = 'materials-icon' + (style ? '' : ' missing');
    icon.setAttribute('style', style || '');
    const max = this.itemByName.get(this.chosen)?.maxStackSize ?? 64;
    this.el.querySelector('#inv-chosen-name').textContent = `${this.displayName(this.chosen)} · stacks to ${max}`;
  }
}
