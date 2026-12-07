// What the sidebar shows depends on how the page was opened:
//   viewer    ?ext_link=             look at the build, no editing
//   stack     ?config= (+ ext_link)  resize the stacked build and download it
//   workbench no file parameters     every tool

export function detectMode(params) {
  if (params.get('config')) return 'stack';
  if (params.get('ext_link')) return 'viewer';
  return 'workbench';
}

// Everything the layout places, in the order the HTML has it.
const ITEMS = [
  'file-drop-area', 'file-card', 'size-section', 'file-actions', 'viewer-layers-btn',
  'build-heading', 'stacking-section', 'region-edit-controls', 'advanced-section',
  'explore-heading', 'sim-section', 'view-section', 'edit-mode-btn',
];

// Parts that are not top-level items but can still be hidden on their own.
const PARTS = ['add-litematic', 'clear-button', 'view-edit', 'version-controls'];

const ORDERS = {
  viewer: ['file-card', 'file-actions', 'viewer-layers-btn', 'sim-section', 'view-section', 'edit-mode-btn'],
  stack: ['file-card', 'size-section', 'file-actions', 'advanced-section', 'sim-section', 'view-section'],
  workbench: ['file-card', 'file-actions', 'build-heading', 'size-section', 'stacking-section',
    'region-edit-controls', 'explore-heading', 'sim-section', 'view-section'],
};

const HIDDEN_PARTS = {
  viewer: ['add-litematic', 'clear-button', 'view-edit', 'version-controls'],
  stack: ['add-litematic', 'clear-button'],
  workbench: [],
};

// Sections moved inside "Advanced" in stack mode.
const ADVANCED = ['stacking-section', 'region-edit-controls', 'view-edit', 'version-controls'];

// Whether each collapsible section starts open.
const OPEN = {
  'size-section': true,
  'stacking-section': true,
  'region-edit-controls': false,
  'advanced-section': false,
  'sim-section': false,
  'view-section': false,
};

/**
 * The sidebar for a mode. `loading` means a file from the URL is on its way,
 * so the drop area is not offered in the meantime.
 */
export function sidebarLayout(mode, hasFile, loading = false) {
  const inAdvanced = mode === 'stack' ? ADVANCED : [];
  const order = hasFile ? ORDERS[mode] : (loading ? [] : ['file-drop-area']);
  const shown = new Set(order);
  if (hasFile) inAdvanced.forEach(id => shown.add(id));

  const hidden = new Set(ITEMS.filter(id => !shown.has(id)));
  if (hasFile) HIDDEN_PARTS[mode].forEach(id => hidden.add(id));
  else PARTS.forEach(id => hidden.add(id));

  return {
    mode,
    key: `${mode}:${hasFile}:${loading}`,
    order,
    hidden,
    inAdvanced,
    open: OPEN,
    autoHide: mode === 'viewer' && hasFile,
  };
}

/**
 * Applies a layout to the page. Does nothing when it is already applied, so
 * rebuilds keep the sections the user opened and the focused input.
 */
export function applySidebarLayout(layout, doc = document) {
  if (doc.body.dataset.uiKey === layout.key) return;
  doc.body.dataset.uiKey = layout.key;
  doc.body.dataset.ui = layout.mode;

  const el = id => doc.getElementById(id);
  const panel = el('controls-panel');
  for (const id of layout.order) panel.append(el(id));

  if (layout.inAdvanced.length) {
    for (const id of layout.inAdvanced) el('advanced-body').append(el(id));
  } else {
    el('view-body').append(el('view-edit'), el('version-controls'));
  }

  for (const id of [...ITEMS, ...PARTS]) el(id).hidden = layout.hidden.has(id);
  for (const [id, open] of Object.entries(layout.open)) el(id).open = open;
}
