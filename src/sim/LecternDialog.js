// Lectern screen for the redstone simulation (LecternMenu): previous / next
// page, jump to a page, take the book. A simulator extra replaces the book with
// a book and quill of N empty pages, which sets what the comparator can read
// (page / (pages - 1) * 14 + 1).
//
// A target is { view() -> { page, pageCount, signal, book } | null,
// setPage(n), take(), putBook(pages), label }.

export class LecternDialog {
  constructor() {
    this.el = null;
    this.target = null;
  }

  get isOpen() { return !!this.el?.open; }

  open(target) {
    this.target = target;
    this.build();
    if (!this.el.open) this.el.show();
    this.render();
  }

  close() { if (this.el?.open) this.el.close(); }

  /** Called on every simulation status update while open. */
  refresh() { if (this.isOpen) this.render(); }

  build() {
    if (this.el) return;
    const el = this.el = document.createElement('dialog');
    el.className = 'materials-dialog lectern-dialog';
    el.innerHTML = `
      <div class="materials-header">
        <div>
          <div class="materials-title">Lectern</div>
          <div class="materials-summary" id="lec-summary"></div>
        </div>
        <button class="materials-close" id="lec-close" title="Close (Esc)">✕</button>
      </div>
      <div class="lectern-body">
        <div class="lectern-pages">
          <button id="lec-prev" title="Previous page">◀</button>
          <label>Page <input id="lec-page" type="number" min="1" value="1"></label>
          <span id="lec-count"></span>
          <button id="lec-next" title="Next page">▶</button>
        </div>
        <div class="lectern-signal">Comparator: <strong id="lec-signal">0</strong></div>
        <div class="lectern-book">
          <label title="Put a book and quill with this many empty pages on the lectern (replaces the book)">
            Book with <input id="lec-pages" type="number" min="0" max="100" value="15"> pages
          </label>
          <button id="lec-put">Replace book</button>
        </div>
      </div>
      <div class="materials-footer">
        <button id="lec-take" title="Take the book into your inventory">Take book</button>
      </div>`;
    document.body.appendChild(el);
    const $ = id => el.querySelector('#' + id);
    this.$ = $;
    $('lec-close').addEventListener('click', () => this.close());
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.close(); } });
    const turn = n => { const v = this.target?.view(); if (v) { this.target.setPage(v.page + n); this.render(); } };
    $('lec-prev').addEventListener('click', () => turn(-1));
    $('lec-next').addEventListener('click', () => turn(1));
    $('lec-page').addEventListener('change', e => { this.target?.setPage((Number(e.target.value) || 1) - 1); this.render(); });
    $('lec-put').addEventListener('click', () => { this.target?.putBook(Number($('lec-pages').value) || 0); this.render(); });
    $('lec-take').addEventListener('click', () => { this.target?.take(); this.close(); });
  }

  render() {
    const v = this.target?.view();
    if (!v) { this.close(); return; }
    const $ = this.$;
    $('lec-summary').textContent = `${this.target.label ?? ''} · ${v.book.id.replace('minecraft:', '')}`;
    const pageInput = $('lec-page');
    if (document.activeElement !== pageInput) pageInput.value = String(Math.max(0, v.page) + 1);
    pageInput.max = String(Math.max(1, v.pageCount));
    $('lec-count').textContent = `of ${v.pageCount}`;
    $('lec-prev').disabled = v.page <= 0;
    $('lec-next').disabled = v.page >= v.pageCount - 1;
    $('lec-signal').textContent = String(v.signal);
  }
}
