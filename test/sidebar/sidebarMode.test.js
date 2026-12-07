import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectMode, sidebarLayout } from '../../src/sidebarMode.js';

const mode = query => detectMode(new URLSearchParams(query));

test('the URL decides the mode', () => {
  assert.equal(mode(''), 'workbench');
  assert.equal(mode('?tutorial=true'), 'workbench');
  assert.equal(mode('?ext_link=&config='), 'workbench');
  assert.equal(mode('?ext_link=a.litematic'), 'viewer');
  assert.equal(mode('?ext_link=a.litematic&config=abc'), 'stack');
  assert.equal(mode('?config=abc'), 'stack');
});

test('with no file only the drop area shows, or nothing while it loads', () => {
  for (const m of ['viewer', 'stack', 'workbench']) {
    const empty = sidebarLayout(m, false);
    assert.deepEqual(empty.order, ['file-drop-area']);
    assert.ok(!empty.hidden.has('file-drop-area'));
    assert.ok(empty.hidden.has('file-actions') && empty.hidden.has('view-section'));
    assert.ok(sidebarLayout(m, false, true).hidden.has('file-drop-area'));
    assert.equal(empty.autoHide, false);
  }
});

test('viewer offers no editing', () => {
  const l = sidebarLayout('viewer', true);
  for (const id of ['file-drop-area', 'add-litematic', 'clear-button', 'size-section', 'stacking-section',
    'region-edit-controls', 'advanced-section', 'view-edit', 'version-controls']) {
    assert.ok(l.hidden.has(id), id);
  }
  for (const id of ['file-card', 'file-actions', 'viewer-layers-btn', 'sim-section', 'view-section', 'edit-mode-btn']) {
    assert.ok(!l.hidden.has(id), id);
  }
  assert.equal(l.autoHide, true);
});

test('stack puts size and download first and the setup under Advanced', () => {
  const l = sidebarLayout('stack', true);
  assert.deepEqual(l.order.slice(0, 4), ['file-card', 'size-section', 'file-actions', 'advanced-section']);
  assert.deepEqual(l.inAdvanced, ['stacking-section', 'region-edit-controls', 'view-edit', 'version-controls']);
  for (const id of l.inAdvanced) assert.ok(!l.hidden.has(id), id);
  assert.ok(l.hidden.has('add-litematic') && l.hidden.has('clear-button'));
  assert.equal(l.open['advanced-section'], false);
  assert.equal(l.autoHide, false);
});

test('workbench shows every tool', () => {
  const l = sidebarLayout('workbench', true);
  for (const id of ['add-litematic', 'clear-button', 'size-section', 'stacking-section',
    'region-edit-controls', 'sim-section', 'view-edit', 'version-controls']) {
    assert.ok(!l.hidden.has(id), id);
  }
  assert.deepEqual(l.inAdvanced, []);
  assert.equal(l.autoHide, false);
});

test('every id the layout uses is in index.html', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const m of ['viewer', 'stack', 'workbench']) {
    const l = sidebarLayout(m, true);
    for (const id of [...l.order, ...l.hidden, ...l.inAdvanced, 'advanced-body', 'view-body']) {
      assert.ok(html.includes(`id="${id}"`), id);
    }
  }
});
