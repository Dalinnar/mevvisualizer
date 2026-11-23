// Inventory dialog for the redstone simulation. Works on any slot "target":
// a container in the world (hoppers moving items, droppers firing — shown
// live) or the player inventory (hotbar + main slots). Lets the user add items
// (64-stackable, 16-stackable or unstackable), set a slot, fill or clear.
//
// A target is { view() -> { title, size, slots, layout? }, setSlot(i, stack),
// add(stack) -> left over, clear(), label? }.
//
// Drag and drop: items from the picker onto a slot set that slot; a slot onto
// another slot moves the stack (merging same items, swapping different ones),
// also between the container and the player inventory shown under it. Hold
// Ctrl while dropping to copy instead of move. Drop a slot on the item picker
// to delete it.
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

/** Item durability bar (green to red), like the inventory one, for worn items. */
function durabilityBar(s) {
  if (!s.damage || !s.maxDamage) return '';
  const left = Math.max(0, 1 - s.damage / s.maxDamage);
  return `<span class="inv-durability"><span style="width:${Math.round(left * 100)}%;background:hsl(${Math.round(left * 120)},100%,50%)"></span></span>`;
}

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
    /** second grid: the player inventory under a container (null when showing the inventory itself) */
    this.player = null;
    /** current drag: { kind: 'item', id } | { kind: 'slot', grid, slot } */
    this.drag = null;
  }

  get isOpen() { return !!this.el?.open; }

  /** @param {any} target slot target (see top) @param {any} catalog item icons @param {{name:string,maxStackSize:number}[]} items */
  open(target, catalog, items, player = null) {
    if (this.target !== target) this.selectedSlot = 0;
    this.target = target;
    this.player = player && player !== target ? player : null;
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
    // Re-rendering removes the dragged element, which can cancel the drag.
    if (this.isOpen && !this.drag) this.renderSlots();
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
      <div class="inv-player" id="inv-player-wrap" hidden>
        <div class="inv-section-title">Inventory</div>
        <div class="inv-slots" id="inv-player" role="grid"></div>
      </div>
      <div class="inv-picker" id="inv-picker" title="Drag items onto slots. Drop a slot here to delete it.">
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
    this.bindDrag(el);
    $('inv-player').addEventListener('contextmenu', e => {
      const b = e.target.closest('[data-slot]');
      if (!b || !this.player) return;
      e.preventDefault();
      this.player.setSlot(Number(b.dataset.slot), null);
      this.renderSlots();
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

  // ---- drag and drop ----

  gridTarget(grid) { return grid === 'player' ? this.player : this.target; }

  maxOf(id) { return this.itemByName.get(id)?.maxStackSize ?? 64; }

  bindDrag(el) {
    el.addEventListener('dragstart', e => {
      const slotEl = e.target.closest?.('[data-slot]');
      const itemEl = e.target.closest?.('button[data-id]');
      if (slotEl) {
        const grid = slotEl.dataset.grid;
        if (!this.gridTarget(grid)?.view()?.slots[Number(slotEl.dataset.slot)]) { e.preventDefault(); return; }
        this.drag = { kind: 'slot', grid, slot: Number(slotEl.dataset.slot) };
      } else if (itemEl) {
        this.drag = { kind: 'item', id: itemEl.dataset.id };
      } else return;
      e.dataTransfer.setData('text/plain', JSON.stringify(this.drag)); // Firefox needs data to start a drag
      e.dataTransfer.effectAllowed = 'copyMove';
    });
    el.addEventListener('dragend', () => {
      this.drag = null;
      el.querySelectorAll('.drag-over').forEach(n => n.classList.remove('drag-over'));
      this.renderSlots();
    });
    el.addEventListener('dragover', e => {
      if (!this.drag) return;
      const slotEl = e.target.closest('[data-slot]');
      const picker = this.drag.kind === 'slot' ? e.target.closest('#inv-picker') : null;
      const over = slotEl || picker;
      if (!over) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.drag.kind === 'item' || e.ctrlKey ? 'copy' : 'move';
      el.querySelectorAll('.drag-over').forEach(n => { if (n !== over) n.classList.remove('drag-over'); });
      over.classList.add('drag-over');
    });
    el.addEventListener('dragleave', e => {
      const n = e.target.closest?.('.drag-over');
      if (n && !n.contains(e.relatedTarget)) n.classList.remove('drag-over');
    });
    el.addEventListener('drop', e => {
      if (!this.drag) return;
      e.preventDefault();
      const slotEl = e.target.closest('[data-slot]');
      if (slotEl) this.dropOn(slotEl.dataset.grid, Number(slotEl.dataset.slot), e.ctrlKey);
      else if (this.drag.kind === 'slot' && e.target.closest('#inv-picker')) this.gridTarget(this.drag.grid).setSlot(this.drag.slot, null);
      this.drag = null;
      this.renderSlots();
    });
  }

  /** Drop the dragged item or stack on a slot (see the file header for the rules). */
  dropOn(grid, slot, copy) {
    const d = this.drag;
    const dst = this.gridTarget(grid);
    if (!d || !dst) return;
    const cur = dst.view()?.slots[slot] ?? null;
    if (d.kind === 'item') {
      const count = Math.max(1, Math.trunc(Number(this.el.querySelector('#inv-count').value)) || 1);
      dst.setSlot(slot, { id: d.id, count: Math.min(count, this.maxOf(d.id)) });
      return;
    }
    const src = this.gridTarget(d.grid);
    if (src === dst && d.slot === slot) return;
    const s = src.view()?.slots[d.slot];
    if (!s) return;
    // stacks keep their components (durability, shulker box contents) when moved
    const with_ = (st, count) => ({ id: st.id, count, ...(st.components ? { components: st.components } : {}) });
    const sameComponents = JSON.stringify(cur?.components ?? null) === JSON.stringify(s.components ?? null);
    if (!cur) {
      dst.setSlot(slot, with_(s, s.count));
      if (!copy) src.setSlot(d.slot, null);
    } else if (cur.id === s.id && sameComponents) {
      const n = Math.min(s.count, this.maxOf(s.id) - cur.count);
      if (n > 0) {
        dst.setSlot(slot, with_(s, cur.count + n));
        if (!copy) src.setSlot(d.slot, s.count - n > 0 ? with_(s, s.count - n) : null);
      }
    } else if (copy) {
      dst.setSlot(slot, with_(s, s.count));
    } else {
      dst.setSlot(slot, with_(s, s.count));
      src.setSlot(d.slot, with_(cur, cur.count));
    }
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
      `<button type="button" draggable="true" data-id="${q.id}" title="${esc(q.title)}">${this.iconHtml(q.id)}<span>${q.label}</span></button>`).join('');
    this.renderSlots();
    this.renderResults();
    this.renderChosen();
  }

  renderSlots() {
    const c = this.target.view();
    const grid = this.el.querySelector('#inv-slots');
    this.el.querySelector('#inv-player-wrap').hidden = !this.player;
    if (!c) { grid.innerHTML = '<div class="materials-empty">This block is no longer a container.</div>'; return; }
    grid.style.setProperty('--cols', c.size === 5 ? 5 : c.size === 9 ? 3 : 9);
    this.el.querySelector('#inv-lock').hidden = !this.target.toggleSlot || !c.disabled;
    grid.innerHTML = this.gridHtml(c, 'main', true);
    if (this.player) {
      const pg = this.el.querySelector('#inv-player');
      pg.style.setProperty('--cols', 9);
      pg.innerHTML = this.gridHtml(this.player.view(), 'player', false);
    }
    this.setSummary();
  }

  /** Slots of one grid. Player inventories show main slots (9-35) on top and the hotbar (0-8) below, like the game. */
  gridHtml(c, gridKey, selectable) {
    const order = c.layout === 'player'
      ? [...Array.from({ length: 27 }, (_, i) => i + 9), ...Array.from({ length: 9 }, (_, i) => i)]
      : c.slots.map((_, i) => i);
    return order.map(i => {
      const s = c.slots[i];
      const hotbar = c.layout === 'player' && i < 9;
      const locked = !!c.disabled?.[i];
      const cls = ['inv-slot', locked && 'locked', selectable && i === this.selectedSlot && 'selected',
        hotbar && i === 0 && 'hotbar-first', hotbar && i === c.active && 'active'].filter(Boolean).join(' ');
      const title = s ? `${this.displayName(s.id)} × ${s.count} (stacks to ${s.max})${s.damage ? ` · durability ${s.maxDamage - s.damage}/${s.maxDamage}` : ''}` : locked ? `Slot ${i} (disabled)` : hotbar ? `Hotbar ${i + 1}` : `Slot ${i}`;
      return `
      <div class="${cls}" data-grid="${gridKey}" data-slot="${i}" role="gridcell"${s ? ' draggable="true"' : ''} title="${esc(title)}">
        ${s ? this.iconHtml(s.id) + (s.count > 1 ? `<span class="inv-count">${s.count}</span>` : '') + durabilityBar(s) : ''}
      </div>`;
    }).join('');
  }

  renderResults() {
    const f = this.filter, sf = this.stackFilter;
    const list = this.items.filter(i =>
      (sf === 'all' || String(i.maxStackSize) === sf)
      && (!f || i.name.includes(f) || this.displayName(i.name).toLowerCase().includes(f)));
    const shown = list.slice(0, 60);
    this.el.querySelector('#inv-results').innerHTML = shown.map(i =>
      `<button type="button" draggable="true" data-id="${i.name}" title="${esc(this.displayName(i.name))} (stacks to ${i.maxStackSize}). Drag onto a slot.">${this.iconHtml(i.name)}</button>`).join('')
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
