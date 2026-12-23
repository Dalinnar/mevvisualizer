import { InteractiveCanvas } from './camera.js';
import { create3DBlocks } from './region.js';
import { loadBlockData, ResourceLoader } from './resources.js';
import { StructureBuilder } from './structure.js';
import { openMaterialsDialog, loadItemCatalog, computeMaterialsFromCounts, decorateMaterials, materialIconStyle, describeStacks } from './materials.js';
import { DoubleRangeSlider } from './slider.js';
import { detectMode, sidebarLayout, applySidebarLayout } from './sidebarMode.js';
import { FastStructureRenderer } from './chunkMesher.js';
import { SimBridge } from './sim/SimBridge.js';
import { ContainerDialog } from './sim/ContainerDialog.js';
import { LecternDialog } from './sim/LecternDialog.js';
import { PlayerInventory } from './sim/PlayerInventory.js';
import { DIRECTIONS as SIM_DIRECTIONS } from './eng/core/Direction.js';
const { Mesh, Quad, Vertex, Vector, ShaderProgram } = deepslate;
const { mat4: mat4Pick, vec4: vec4Pick } = glMatrix;
import { localToWorld, nbtNum, cloneRegionWithPosition } from './validate.js';
import { mergeLitematics } from './mergeLitematic.js';
import { analyzeRegions, describeSuggestion, suggestStacking } from './autoStack.js';
import { joinRegions } from './joinRegions.js';
import { mergeStackedRegions } from './mergeStackedRegions.js';
import { planClusters, stackClusters, getRegionWorlds, encodeStackConfig, decodeStackConfig } from './manualStack.js';

// Region names come from the uploaded file, so escape them before they go
// anywhere near innerHTML.
function esc(str) {
  return String(str).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Fill colors for the cluster Region / Step / Cap highlights in the 3D view
// (match the REGION / STEP / CAP tags in the panel, see style.css).
const REGION_COLOR = [0.95, 0.3, 0.3];
const STEP_COLOR = [0.25, 0.75, 0.35];
const CAP_COLOR = [0.25, 0.55, 1];

// Distinct colors (RGB, 0-1) cycled across regions for their outline boxes.
const REGION_BOX_COLORS = [
  [1, 0.25, 0.25], [0.25, 1, 0.35], [0.3, 0.55, 1], [1, 0.85, 0.2],
  [1, 0.3, 1], [0.25, 1, 1], [1, 0.6, 0.15], [0.65, 0.35, 1],
];

// Simple unlit, alpha-blended shader used to paint the translucent gray
// highlight over a selected region's faces. (Blending is already enabled
// globally by deepslate's Renderer.initialize().)
const vsSelect = `
  attribute vec4 vertPos;
  attribute vec3 vertColor;

  uniform mat4 mView;
  uniform mat4 mProj;

  varying highp vec3 vColor;

  void main(void) {
    gl_Position = mProj * mView * vertPos;
    vColor = vertColor;
  }
`;
// Tutorial (layer by layer) mode: how strongly the layers below the current
// one show through, and the outline color around the current layer.
const GHOST_ALPHA = 0.3;
const LAYER_OUTLINE_COLOR = [0.5, 1, 0];

const fsSelect = `
  precision highp float;
  varying highp vec3 vColor;

  void main(void) {
    gl_FragColor = vec4(vColor, 0.35);
  }
`;

// Builds one line-cube mesh per region (in the structure's local coordinate
// space) so region boundaries can be drawn through the same shader pipeline
// as the grid. Called once per structure build, not per animation frame.
function buildRegionMeshes(gl, builder) {
  const boundsByRegion = builder.getRegionBoundsLocal();
  return Object.entries(boundsByRegion).map(([name, { min, max }], i) => {
    const color = REGION_BOX_COLORS[i % REGION_BOX_COLORS.length];
    const mesh = new Mesh()
      .addLineCube(min[0], min[1], min[2], max[0] + 1, max[1] + 1, max[2] + 1, color)
      .rebuild(gl, { pos: true, color: true });
    return { name, color, mesh };
  });
}

// Builds a filled (quads) box mesh spanning [min, max], used to paint the
// translucent selection highlight over a region's faces.
function buildBoxFillMesh(gl, min, max, color) {
  const [x1, y1, z1] = min;
  const [x2, y2, z2] = max;
  const P = (x, y, z) => new Vector(x, y, z);
  const quads = [
    Quad.fromPoints(P(x1, y1, z1), P(x2, y1, z1), P(x2, y2, z1), P(x1, y2, z1)), // -Z face
    Quad.fromPoints(P(x1, y1, z2), P(x1, y2, z2), P(x2, y2, z2), P(x2, y1, z2)), // +Z face
    Quad.fromPoints(P(x1, y1, z1), P(x1, y2, z1), P(x1, y2, z2), P(x1, y1, z2)), // -X face
    Quad.fromPoints(P(x2, y1, z1), P(x2, y1, z2), P(x2, y2, z2), P(x2, y2, z1)), // +X face
    Quad.fromPoints(P(x1, y1, z1), P(x2, y1, z1), P(x2, y1, z2), P(x1, y1, z2)), // -Y face
    Quad.fromPoints(P(x1, y2, z1), P(x1, y2, z2), P(x2, y2, z2), P(x2, y2, z1)), // +Y face
  ].map(q => q.setColor(color));
  return new Mesh(quads, []).rebuild(gl, { pos: true, color: true });
}

// Builds an arrow (shaft + pyramid head) from `from` to `to`, two points that
// differ along `axis` only.
function buildArrowMesh(gl, from, to, axis, color) {
  const dir = Math.sign(to[axis] - from[axis]);
  const length = Math.abs(to[axis] - from[axis]);
  const head = Math.min(length / 2, 3), r = Math.min(0.35, length / 10), headR = head * 0.45;
  const [u, v] = [0, 1, 2].filter(i => i !== axis);
  const point = (along, du, dv) => {
    const p = [...from];
    p[axis] += along * dir; p[u] += du; p[v] += dv;
    return new Vector(...p);
  };
  const ring = (along, s) => [[-s, -s], [s, -s], [s, s], [-s, s]].map(([a, b]) => point(along, a, b));
  const sides = (a, b) => a.map((p, i) => Quad.fromPoints(p, a[(i + 1) % 4], b[(i + 1) % 4], b[i]));
  const neck = length - head;
  const quads = [
    Quad.fromPoints(...ring(0, r)), ...sides(ring(0, r), ring(neck, r)),
    Quad.fromPoints(...ring(neck, headR)), ...sides(ring(neck, headR), ring(length, 0)),
  ].map(q => q.setColor(color));
  return new Mesh(quads, []).rebuild(gl, { pos: true, color: true });
}

// Unprojects a click position (in CSS pixels) into a ray, in the same local
// coordinate space the structure/region boxes are drawn in.
function screenPointToRay(canvas, clientX, clientY, viewMatrix, projMatrix) {
  const rect = canvas.getBoundingClientRect();
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;

  const viewProj = mat4Pick.create();
  mat4Pick.multiply(viewProj, projMatrix, viewMatrix);
  const invViewProj = mat4Pick.create();
  mat4Pick.invert(invViewProj, viewProj);

  const unproject = ndcZ => {
    const v = vec4Pick.fromValues(ndcX, ndcY, ndcZ, 1);
    vec4Pick.transformMat4(v, v, invViewProj);
    if (v[3] !== 0) {
      v[0] /= v[3]; v[1] /= v[3]; v[2] /= v[3];
    }
    return [v[0], v[1], v[2]];
  };

  const near = unproject(-1);
  const far = unproject(1);
  const dir = [far[0] - near[0], far[1] - near[1], far[2] - near[2]];
  const len = Math.hypot(...dir) || 1;
  return { origin: near, dir: dir.map(d => d / len) };
}

// Ray vs axis-aligned bounding box (slab method). Returns the entry t, or
// null if the ray misses the box or the box is entirely behind the origin.
function rayIntersectsAABB(origin, dir, min, max) {
  let tmin = -Infinity, tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    const o = origin[i], d = dir[i];
    if (Math.abs(d) < 1e-9) {
      if (o < min[i] || o > max[i]) return null;
      continue;
    }
    let t1 = (min[i] - o) / d;
    let t2 = (max[i] - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmax < 0 ? null : Math.max(tmin, 0);
}

// First non-empty block along a click ray (voxel DDA). The ray is in the
// renderer's local space (world minus `origin`); only blocks with world Y in
// [lo, hi] count, so hidden layers can't be clicked. Returns the block's
// world coords, the clicked face normal, the ray direction and the clicked
// point (world coords), or null.
// Nearest hit of a ray (o + t * dir) on a block's outline boxes (block-local, 6
// numbers per box) placed at cell: { t, axis } of the entered face, or null.
function rayHitBoxes(o, dir, boxes, cell) {
  let best = null;
  for (let b = 0; b < boxes.length; b += 6) {
    let tmin = -Infinity, tmax = Infinity, axis = 0;
    let miss = false;
    for (let i = 0; i < 3; i++) {
      const lo = cell[i] + boxes[b + i], hi = cell[i] + boxes[b + 3 + i], d = dir[i];
      if (Math.abs(d) < 1e-12) {
        if (o[i] < lo || o[i] > hi) { miss = true; break; }
        continue;
      }
      let t1 = (lo - o[i]) / d, t2 = (hi - o[i]) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      if (t1 > tmin) { tmin = t1; axis = i; }
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) { miss = true; break; }
    }
    if (!miss && tmin >= 0 && (!best || tmin < best.t)) best = { t: tmin, axis };
  }
  return best;
}

// shapeOf(x, y, z) (optional): the outline boxes of the block there, so a click
// passes over the empty parts of small blocks (a comparator in front of a
// container); without it, or when it returns null, every block is a full cube.
function pickBlockAt(canvas, clientX, clientY, viewMatrix, projMatrix, builder, origin, lo, hi, shapeOf = null) {
  if (!viewMatrix) return null;
  const { origin: o, dir } = screenPointToRay(canvas, clientX, clientY, viewMatrix, projMatrix);
  const b = builder.getActualBounds();
  const min = [b.minX - origin[0], b.minY - origin[1], b.minZ - origin[2]];
  const max = [b.maxX - origin[0] + 1, b.maxY - origin[1] + 1, b.maxZ - origin[2] + 1];
  const t0 = rayIntersectsAABB(o, dir, min, max);
  if (t0 === null) return null;
  // Face through which the ray enters the bounding box (for a hit in the first cell).
  let axis = 0, best = -Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dir[i]) < 1e-12) continue;
    const t = ((dir[i] > 0 ? min[i] : max[i]) - o[i]) / dir[i];
    if (t > best) { best = t; axis = i; }
  }
  const p = [o[0] + dir[0] * (t0 + 1e-4), o[1] + dir[1] * (t0 + 1e-4), o[2] + dir[2] * (t0 + 1e-4)];
  const cell = p.map(Math.floor);
  const step = dir.map(d => (d > 0 ? 1 : -1));
  const tDelta = dir.map(d => (Math.abs(d) < 1e-12 ? Infinity : Math.abs(1 / d)));
  const tMax = dir.map((d, i) => {
    if (Math.abs(d) < 1e-12) return Infinity;
    const next = d > 0 ? cell[i] + 1 : cell[i];
    return (next - p[i]) / d;
  });
  const maxSteps = (max[0] - min[0]) + (max[1] - min[1]) + (max[2] - min[2]) + 3;
  let tEnter = 0; // ray parameter (from p) where it entered the current cell
  for (let s = 0; s < maxSteps; s++) {
    const wx = cell[0] + origin[0], wy = cell[1] + origin[1], wz = cell[2] + origin[2];
    const boxes = wy >= lo && wy <= hi && builder.getBlock(wx, wy, wz) ? (shapeOf?.(wx, wy, wz) ?? true) : null;
    if (boxes && boxes !== true) {
      const h = rayHitBoxes(o, dir, boxes, cell);
      if (h) {
        const face = [0, 0, 0];
        face[h.axis] = dir[h.axis] > 0 ? -1 : 1;
        const at = o.map((v, i) => v + dir[i] * h.t + origin[i]);
        return { hit: [wx, wy, wz], face, dir, at };
      }
    } else if (boxes) {
      const face = [0, 0, 0];
      face[axis] = -step[axis];
      // Clicked point in world coordinates, on the entered face of the cell.
      const at = p.map((v, i) => v + dir[i] * tEnter + origin[i]);
      at[axis] = cell[axis] + origin[axis] + (step[axis] > 0 ? 0 : 1);
      return { hit: [wx, wy, wz], face, dir, at };
    }
    axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
    cell[axis] += step[axis];
    tEnter = tMax[axis];
    tMax[axis] += tDelta[axis];
    if (cell[axis] < min[axis] - 1 || cell[axis] > max[axis]) return null;
  }
  return null;
}

// Finds the name of the region whose box is closest along the ray cast from
// a click position, or null if the click didn't hit any region.
function pickRegionAt(canvas, clientX, clientY, viewMatrix, projMatrix, boundsByRegion) {
  if (!viewMatrix) return null;
  const { origin, dir } = screenPointToRay(canvas, clientX, clientY, viewMatrix, projMatrix);

  let closestName = null;
  let closestT = Infinity;
  for (const [name, { min, max }] of Object.entries(boundsByRegion)) {
    const boxMax = [max[0] + 1, max[1] + 1, max[2] + 1];
    const t = rayIntersectsAABB(origin, dir, min, boxMax);
    if (t !== null && t < closestT) {
      closestT = t;
      closestName = name;
    }
  }
  return closestName;
}


function createProgressDisplay() {
  const div = document.createElement('div');
  div.id = 'progress-display';
  div.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: rgba(0,0,0,0.9);
    color: #0f0;
    padding: 20px 40px;
    border-radius: 8px;
    font-family: monospace;
    font-size: 14px;
    z-index: 1000;
  `;
  document.body.appendChild(div);
  return div;
}

// Computes an orbit-camera distance (from InteractiveCanvas's `center`) that
// guarantees the whole structure's bounding sphere stays inside the frame,
// no matter how the camera is rotated around that center. Using the sphere
// (rather than fitting the box for the current rotation only) means the fit
// stays valid as the user drags to look around, instead of only being
// correct for the angle it was computed at.
//
// Matches deepslate's Renderer.getPerspective(): 70° vertical FOV, aspect
// from the canvas's rendered (CSS) size, near/far 0.1/500.
function computeFitViewDist(bounds, canvas, marginFactor = 1.1) {
  const dx = bounds.maxX - bounds.minX;
  const dy = bounds.maxY - bounds.minY;
  const dz = bounds.maxZ - bounds.minZ;
  const radius = 0.5 * Math.hypot(dx, dy, dz);

  const width = canvas.clientWidth || canvas.width || 1;
  const height = canvas.clientHeight || canvas.height || 1;
  const aspect = width / height;

  const vFov = 70 * Math.PI / 180;
  const hFov = 2 * Math.atan(aspect * Math.tan(vFov / 2));
  // Whichever axis (horizontal or vertical) has the narrower FOV is the one
  // that would clip the sphere first, so fit against that one.
  const limitingHalfAngle = Math.min(vFov, hFov) / 2;

  if (radius <= 0 || !Number.isFinite(radius)) return 4;

  const dist = radius / Math.sin(limitingHalfAngle);
  return Math.max(dist * marginFactor, 2);
}

function syncVersionInput(nbt) {
  const root = nbt.root ?? nbt;
  document.getElementById('version-override').value = root.get('Version').value;
  document.getElementById('version-controls').style.display = 'block';
}

// Orthographic view presets as camera pitch (x) / yaw (y), in radians. The
// name is the side the camera sits on: "north" looks at the structure from
// the -Z side, "east" from the +X side, and so on.
const VIEW_PRESETS = {
  top:    { x:  Math.PI / 2, y: 0 },
  bottom: { x: -Math.PI / 2, y: 0 },
  north:  { x: 0, y:  Math.PI },
  south:  { x: 0, y: 0 },
  east:   { x: 0, y: -Math.PI / 2 },
  west:   { x: 0, y:  Math.PI / 2 },
  iso:    { x: Math.atan(1 / Math.SQRT2), y: -Math.PI / 4 },
};

function matchViewPreset(x, y) {
  const TAU = Math.PI * 2, EPS = 0.02;
  const angDiff = (a, b) => {
    let d = (a - b) % TAU;
    if (d > Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    return Math.abs(d);
  };
  for (const [name, p] of Object.entries(VIEW_PRESETS)) {
    if (Math.abs(x - p.x) < EPS && angDiff(y, p.y) < EPS) return name;
  }
  return null;
}

async function init() {
  // How the page was opened decides the sidebar; applied before the block
  // assets load so a viewer link never flashes the editing tools.
  let uiMode = detectMode(new URLSearchParams(window.location.search));
  let extLinkPending = !!new URLSearchParams(window.location.search).get('ext_link');
  applySidebarLayout(sidebarLayout(uiMode, false, extLinkPending));

  const blockData = await loadBlockData();
  const resourceLoader = new ResourceLoader();
  let showGrid = true;
  let showRegionBoxes = true;
  // Red/green/blue tint over cluster regions; off by default.
  let showClusterHighlight = false;

  const canvas = document.getElementById('structure-display');
  const gl = canvas.getContext('webgl');
  const progressDisplay = document.getElementById('progress-display') || createProgressDisplay();

  // Shader used only for the translucent region-selection highlight.
  const selectionShaderProgram = new ShaderProgram(gl, vsSelect, fsSelect).getProgram();

  await resourceLoader.load(blockData, ({ stage, percent }) => {
    progressDisplay.textContent = `${stage} ${percent}%`;
  });
  progressDisplay.style.display = 'none';

  const resources = resourceLoader.getResources();
  // ?tutorial=true (also 1/yes) opens the first structure in layer mode.
  let tutorialFromUrl = ['true', '1', 'yes'].includes(
    (new URLSearchParams(window.location.search).get('tutorial') || '').toLowerCase());

  let currentStructure = null, currentRenderer = null, currentCamera = null,
    currentBuilder = null, slider = null, originalBuffer = null, originalNbt = null, lastStackedNbt = null,
    currentRegionMeshes = [],
    selectedRegionName = null, selectionMesh = null, markerMeshes = [],
    // Axes the size card lets the user edit (see updateEnclosingSizeDisplay).
    sizeEditable = [],
    // Stacking clusters: [{ regions: [{ name, role: 'region'|'step'|'cap' }] }],
    // the one new regions get added to, and the role of every region in the
    // last stacked result (copies included) for the 3D highlights.
    clusters = [], activeCluster = 0, lastRoles = null, lastStepGroups = [],
    currentExtLink = null,
    // File name shown for / used to name downloads of what is loaded (several joined files: "a+b.litematic").
    loadedSourceName = '',
    // The root NBT compound backing whatever is currently on screen (post
    // stack if any, otherwise the original) — kept in sync so
    // the keyboard region-editing controls (move/delete) always mutate the
    // exact Regions compound that's actually being rendered.
    currentActiveRoot = null,
    // True once a move/delete has happened since the last save (or load).
    // Stacking always re-derives from originalBuffer, so moves
    // are invisible to them until "Save Region Edits" bakes the current
    // layout back into originalBuffer/originalNbt.
    hasUnsavedRegionEdits = false,
    // True while the "C" clone GUI overlay is open. Kept separate from the
    // GUI element's own visibility so the keydown handler can toggle it
    // without querying the DOM every keystroke.
    cloneGuiOpen = false,
    // Names picked so far while merging regions ("M"), null when not merging.
    mergePick = null, mergeMeshes = [],
    // Open auto-detect suggestion ({ regions, flip, suggestion }) and its 3D preview.
    autoDetect = null, autoMeshes = [], autoArrows = [],
    // Redstone simulation (src/eng via src/sim) for the structure on screen,
    // and the Regions compound it was built from.
    simBridge = null, currentRegions = null,
    // Inventory dialog for containers while simulating (created on first use),
    // and the player's inventory/hotbar (created when a simulation starts).
    containerDialog = null, lecternDialog = null, playerInventory = null;

  // Lays the sidebar out for the current mode (see sidebarMode.js).
  function refreshSidebar() {
    const layout = sidebarLayout(uiMode, !!currentBuilder, extLinkPending);
    applySidebarLayout(layout);
    if (layout.autoHide) window.mevPanel?.armAutoHide();
  }

  // Name and author from the litematic's Metadata ('' when missing).
  function readMeta() {
    const meta = currentActiveRoot?.get?.('Metadata') ?? originalNbt?.root?.get?.('Metadata');
    const str = key => { const t = meta?.get?.(key); return (t?.getAsString?.() ?? t?.value ?? '').toString().trim(); };
    return { name: str('Name'), author: str('Author') };
  }

  function updateFileCard(w, h, d) {
    const { name, author } = readMeta();
    document.getElementById('file-card-name').textContent = name || getSourceBaseName();
    document.getElementById('file-card-author').textContent = author ? `by ${author}` : '';
    document.getElementById('file-card-size').textContent = `${w} × ${h} × ${d} blocks`;
  }

  document.getElementById('viewer-layers-btn').addEventListener('click', e => {
    e.currentTarget.blur();
    document.getElementById('tutorial-toggle').click();
  });
  document.getElementById('edit-mode-btn').addEventListener('click', () => {
    uiMode = 'workbench';
    refreshSidebar();
  });

  function updateSaveEditsButton() {
    const btn = document.getElementById('save-region-edits');
    const status = document.getElementById('region-edit-status');
    btn.disabled = !hasUnsavedRegionEdits;
    status.textContent = hasUnsavedRegionEdits
      ? 'Unsaved edits — stacking ignores them until you save.'
      : '';
  }

  // Selects (or, if regionName is null/unmatched, deselects) a region: logs
  // it and rebuilds the small translucent highlight mesh for it. Not run
  // per-frame — only when the selection actually changes via a click.
  function selectRegion(regionName) {
    // The clone GUI's offsets/defaults are specific to whatever was selected
    // when it opened, so swapping the selection (clicking another region)
    // closes it rather than leaving it silently targeting the old one.
    if (cloneGuiOpen && regionName !== selectedRegionName) closeCloneGui();

    selectedRegionName = regionName;
    updateSelectionHud(regionName);

    if (!regionName || !currentBuilder) {
      selectionMesh = null;
      updateManualStatus();
      currentCamera?.redraw();
      return;
    }

    console.log('Selected region:', regionName);

    const { min, max } = currentBuilder.getRegionBoundsLocal()[regionName];
    const boxMax = [max[0] + 1, max[1] + 1, max[2] + 1];
    selectionMesh = buildBoxFillMesh(gl, min, boxMax, [0.55, 0.55, 0.55]);
    updateManualStatus();
    currentCamera?.redraw();
  }

  // Shows the "◄►▲▼ move · H/Y up/down · C clone · Del delete" HUD over the
  // canvas whenever a region is selected, and hides it on deselect. Purely
  // informational — doesn't itself bind any keys.
  function updateSelectionHud(regionName) {
    const hud = document.getElementById('selection-hud');
    if (!regionName) {
      hud.classList.add('hidden');
      return;
    }
    document.getElementById('selection-hud-name').textContent = regionName;
    const b = currentBuilder?.getRegionBoundsLocal()[regionName];
    document.getElementById('selection-hud-size').textContent = b
      ? ['X', 'Y', 'Z'].map((axis, i) => `${axis} ${b.max[i] - b.min[i] + 1}`).join(' × ') + ' blocks'
      : '';
    hud.classList.remove('hidden');
  }

  // ── Region editing (keyboard move/delete) ───────────────────────────────────

  function readRegionVec(entry, tag) {
    const v = entry.get(tag);
    return { x: nbtNum(v.get("x")), y: nbtNum(v.get("y")), z: nbtNum(v.get("z")) };
  }

  function nudgeRegionPosition(entry, dx, dy, dz) {
    const pos = entry.get("Position");
    for (const [axis, delta] of [['x', dx], ['y', dy], ['z', dz]]) {
      if (!delta) continue;
      const node = pos.get(axis);
      const next = nbtNum(node) + delta;
      node.value !== undefined ? (node.value = next) : pos.set(axis, next);
    }
  }

  // Downloads a JSON listing every region on screen (unsaved moves included):
  // its name, the min corner of its box and its size in blocks, sorted by
  // position so neighbours end up next to each other.
  function exportRegionsJson() {
    const regions = currentActiveRoot?.get("Regions");
    if (!regions) return alert("No structure loaded!");

    const list = [...regions.keys()].map(name => {
      const entry = regions.get(name);
      const pos = readRegionVec(entry, "Position"), size = readRegionVec(entry, "Size");
      // A negative size grows towards -axis and still includes the Position
      // block (same as region.js, which is what gets drawn).
      const min = a => pos[a] + (size[a] >= 0 ? 0 : size[a] + 1);
      return {
        name,
        position: { x: min('x'), y: min('y'), z: min('z') },
        size: { x: Math.abs(size.x), y: Math.abs(size.y), z: Math.abs(size.z) },
      };
    });
    list.sort((a, b) => a.position.y - b.position.y || a.position.z - b.position.z
      || a.position.x - b.position.x || a.name.localeCompare(b.name));

    const json = JSON.stringify({ file: getSourceFileName(), regions: list }, null, 2);
    saveFile(new Blob([json], { type: 'application/json' }), `${getSourceBaseName()}_regions.json`);
  }

  // Recomputes EnclosingSize from the actual bounding box of every remaining
  // region (same math as manualStackMulti's patch step), so a downloaded
  // litematic stays consistent after moving/deleting regions via keyboard.
  function recomputeEnclosingSize(root) {
    const regions = root.get("Regions");
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const name of regions.keys()) {
      const entry = regions.get(name);
      const { bounds: b } = localToWorld(readRegionVec(entry, "Position"), readRegionVec(entry, "Size"));
      minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX);
      minY = Math.min(minY, b.minY); maxY = Math.max(maxY, b.maxY);
      minZ = Math.min(minZ, b.minZ); maxZ = Math.max(maxZ, b.maxZ);
    }
    if (!isFinite(minX)) return; // no regions left

    const enclosing = root.get("Metadata").get("EnclosingSize");
    const setAxis = (axis, val) => {
      const node = enclosing.get(axis);
      node.value !== undefined ? (node.value = val) : enclosing.set(axis, val);
    };
    setAxis('x', maxX - minX + 1);
    setAxis('y', maxY - minY + 1);
    setAxis('z', maxZ - minZ + 1);
  }

  // Rebuilds the 3D view from currentActiveRoot's current Regions (after a
  // move/delete), re-selecting the same region afterward if it still exists
  // so the highlight and further nudges keep working without re-clicking.
  async function rerenderCurrentRegions() {
    if (!currentActiveRoot) return;
    const regions = currentActiveRoot.get("Regions");
    const stillSelected = selectedRegionName && regions.has(selectedRegionName) ? selectedRegionName : null;

    const { w, h, d } = getEnclosing(currentActiveRoot);
    updateEnclosingSizeDisplay(w, h, d, sizeEditable); // edits can change the size
    const builder = new StructureBuilder(w, h, d);
    await buildAndRender(builder, regions, w, h, d);

    if (stillSelected && !mergePick) selectRegion(stillSelected);
  }

  function moveSelectedRegion(dx, dy, dz) {
    if (!selectedRegionName || !currentActiveRoot) return;
    const regions = currentActiveRoot.get("Regions");
    const entry = regions.get(selectedRegionName);
    if (!entry) return;
    nudgeRegionPosition(entry, dx, dy, dz);
    recomputeEnclosingSize(currentActiveRoot);
    hasUnsavedRegionEdits = true;
    updateSaveEditsButton();
    debouncedRegionRerender();
  }

  function deleteSelectedRegion() {
    if (!selectedRegionName || !currentActiveRoot) return;
    const regions = currentActiveRoot.get("Regions");
    if (!regions.has(selectedRegionName)) return;
    if (regions.size <= 1) {
      alert("Can't delete the last remaining region.");
      return;
    }
    regions.delete(selectedRegionName);
    recomputeEnclosingSize(currentActiveRoot);
    selectedRegionName = null;
    selectionMesh = null;
    updateSelectionHud(null);
    hasUnsavedRegionEdits = true;
    updateSaveEditsButton();
    closeCloneGui();
    rerenderCurrentRegions();
  }

  // ── Region cloning ("C" GUI) ─────────────────────────────────────────────────
  // Picks the first unused "<baseName>_clone", "<baseName>_clone2", ... name
  // so repeated cloning (including cloning a clone) never collides with an
  // existing region.
  function uniqueCloneName(regions, baseName) {
    let name = `${baseName}_clone`;
    let n = 1;
    while (regions.has(name)) {
      n += 1;
      name = `${baseName}_clone${n}`;
    }
    return name;
  }

  // Opens the transparent clone overlay for the currently selected region,
  // pre-filling the X offset with the region's own width so the default
  // clone lands fully clear of the original instead of overlapping it.
  function openCloneGui() {
    if (!selectedRegionName || !currentActiveRoot) return;
    const regions = currentActiveRoot.get("Regions");
    const entry = regions.get(selectedRegionName);
    if (!entry) return;

    const size = readRegionVec(entry, "Size");
    document.getElementById('clone-gui-target-name').textContent = selectedRegionName;
    document.getElementById('clone-offset-x').value = Math.abs(size.x) || 1;
    document.getElementById('clone-offset-y').value = 0;
    document.getElementById('clone-offset-z').value = 0;

    document.getElementById('clone-gui').classList.remove('hidden');
    cloneGuiOpen = true;

    const xInput = document.getElementById('clone-offset-x');
    xInput.focus();
    xInput.select();
  }

  function closeCloneGui() {
    document.getElementById('clone-gui').classList.add('hidden');
    cloneGuiOpen = false;
  }

  // Duplicates the selected region at Position + (dx, dy, dz), gives it a
  // fresh unique name, and selects the new copy. Like moves/deletes, this is
  // an on-screen edit only until "Save Region Edits" bakes it into
  // originalBuffer/originalNbt.
  function performClone() {
    if (!selectedRegionName || !currentActiveRoot) return;
    const regions = currentActiveRoot.get("Regions");
    const entry = regions.get(selectedRegionName);
    if (!entry) return;

    const dx = parseInt(document.getElementById('clone-offset-x').value, 10) || 0;
    const dy = parseInt(document.getElementById('clone-offset-y').value, 10) || 0;
    const dz = parseInt(document.getElementById('clone-offset-z').value, 10) || 0;

    const pos = readRegionVec(entry, "Position");
    const newPos = { x: pos.x + dx, y: pos.y + dy, z: pos.z + dz };
    const newName = uniqueCloneName(regions, selectedRegionName);

    regions.set(newName, cloneRegionWithPosition(entry, newPos));
    recomputeEnclosingSize(currentActiveRoot);
    hasUnsavedRegionEdits = true;
    updateSaveEditsButton();

    closeCloneGui();
    selectedRegionName = newName; // rerenderCurrentRegions re-selects whatever this points at
    rerenderCurrentRegions();
  }

  // ── Region merging ("M") ─────────────────────────────────────────────────────
  // M starts picking (with the selected region already in), clicks add or
  // remove regions, and M / Enter joins them. Like the other edits it changes
  // only what is on screen until "Save Region Edits".
  function startMergePick() {
    if (!currentActiveRoot || !currentBuilder || simBridge || uiMode === 'viewer') return;
    const first = selectedRegionName;
    if (first) selectRegion(null);
    mergePick = first ? [first] : [];
    refreshMergePick();
  }

  function stopMergePick() {
    if (!mergePick) return;
    mergePick = null;
    refreshMergePick();
  }

  function toggleMergePick(name) {
    if (!name) return;
    mergePick = mergePick.includes(name) ? mergePick.filter(n => n !== name) : [...mergePick, name];
    refreshMergePick();
  }

  // Updates the merge HUD and the highlight of the picked regions.
  function refreshMergePick() {
    const bounds = currentBuilder?.getRegionBoundsLocal() ?? {};
    if (mergePick) mergePick = mergePick.filter(n => bounds[n]);
    const picked = (mergePick ?? []).map(n => bounds[n]);
    mergeMeshes = picked.map(b => buildBoxFillMesh(gl, b.min, b.max.map(v => v + 1), [0.95, 0.65, 0.15]));
    document.getElementById('merge-hud').classList.toggle('hidden', !mergePick);

    if (mergePick) {
      document.getElementById('merge-hud-names').textContent = picked.length
        ? `${picked.length} picked: ${mergePick.join(', ')}`
        : 'Click the regions to merge';
      document.getElementById('merge-confirm').disabled = picked.length < 2;

      // The merged region is a box, so it can end up over regions left out.
      const covered = picked.length < 2 ? [] : Object.keys(bounds).filter(n => !mergePick.includes(n) &&
        [0, 1, 2].every(i => bounds[n].min[i] <= Math.max(...picked.map(b => b.max[i])) &&
          bounds[n].max[i] >= Math.min(...picked.map(b => b.min[i]))));
      const warning = document.getElementById('merge-hud-warning');
      warning.hidden = !covered.length;
      warning.textContent = `The merged box also covers ${covered.length > 3 ? `${covered.length} other regions` : covered.join(', ')}`;
    }
    currentCamera?.redraw();
  }

  function performMerge() {
    if (!mergePick || mergePick.length < 2) return;
    const regions = currentActiveRoot.get("Regions");
    const keep = mergePick[0]; // the first one picked gives the name
    // File order, so overlapping blocks end up as they are drawn now.
    const names = [...regions.keys()].filter(n => mergePick.includes(n));
    let joined;
    try {
      joined = joinRegions(names.map(n => regions.get(n)));
    } catch (err) {
      console.error(err);
      alert(`Could not merge the regions: ${err.message}`);
      return;
    }
    stopMergePick();
    names.filter(n => n !== keep).forEach(n => regions.delete(n));
    regions.set(keep, joined);
    recomputeEnclosingSize(currentActiveRoot);
    hasUnsavedRegionEdits = true;
    updateSaveEditsButton();
    selectedRegionName = keep; // rerenderCurrentRegions re-selects it
    rerenderCurrentRegions();
  }

  // Bakes whatever is currently on screen (with any keyboard moves/deletes
  // applied) into a fresh originalBuffer/originalNbt, via a write()+read()
  // round trip through the *same* NbtFile settings (name/compression/
  // littleEndian/bedrockHeader) the upload already had. This is the "reload
  // the litematic" step: from this point on, stacking and the Download button all treat the edited layout as the new base,
  // exactly as if it had been uploaded that way to begin with.
  async function saveRegionEditsAsOriginal() {
    if (!currentActiveRoot || !originalNbt) return;

    const rebuilt = new deepslate.NbtFile(
      originalNbt.name, currentActiveRoot, originalNbt.compression,
      originalNbt.littleEndian, originalNbt.bedrockHeader
    );
    const bytes = rebuilt.write();
    originalBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    originalNbt = deepslate.NbtFile.read(new Uint8Array(originalBuffer));

    // Drop cluster entries for regions that no longer exist (e.g. one was
    // just deleted), and clusters left empty by that.
    const remainingNames = new Set(originalNbt.root.get('Regions').keys());
    clusters = clusters
      .map(c => ({ regions: c.regions.filter(r => remainingNames.has(r.name)) }))
      .filter(c => c.regions.length);
    activeCluster = Math.min(activeCluster, Math.max(0, clusters.length - 1));
    renderClusterList();

    hasUnsavedRegionEdits = false;
    updateSaveEditsButton();
    selectedRegionName = null;
    selectionMesh = null;
    updateSelectionHud(null);
    currentExtLink = null; // baked edits no longer match the original source URL
    clearConfigFromUrl();

    syncVersionInput(originalNbt);
    updateManualStatus();

    if (hasStackableCluster()) {
      await applyManualStack();
    } else {
      await renderStructure(originalNbt);
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  const getEnclosing = (root) => {
    const enc = root.get("Metadata").get("EnclosingSize");
    const n = k => Math.abs(Number(enc.get(k).value ?? enc.get(k)));
    return { w: n("x"), h: n("y"), d: n("z") };
  };

  // ── Size probing ───────────────────────────────────────────────────────────
  // Stacking grows the structure linearly, so to turn a wanted size back into
  // a cycle count we measure the size at two settings and interpolate.
  // Results are cached per loaded file (originalBuffer never changes until a
  // new file is loaded or edits are saved, which swaps the buffer).
  const probeCache = new WeakMap();
  const readEnclosing = root => {
    const enc = root.get("Metadata").get("EnclosingSize");
    const n = k => Math.abs(Number(enc.get(k).value ?? enc.get(k)));
    return { x: n('x'), y: n('y'), z: n('z') };
  };
  function memoProbe(key, compute) {
    let cache = probeCache.get(originalBuffer);
    if (!cache) { cache = new Map(); probeCache.set(originalBuffer, cache); }
    if (!cache.has(key)) cache.set(key, compute());
    return cache.get(key);
  }
  const parseOriginal = () => deepslate.NbtFile.read(new Uint8Array(originalBuffer));

  function probeManualSize(cycles, gap = readClusterGap()) {
    // Clusters and gap are part of the key: the same file gives different
    // sizes when they change.
    const key = `m|${cycles}|${gap}|${readAddCycles()}|${JSON.stringify(clusters)}`;
    return memoProbe(key, () => {
      const plans = planClusters(getOriginalRegionWorlds(), clusters, cycles, gap, readAddCycles());
      return readEnclosing(stackClusters(parseOriginal(), plans).nbt.root);
    });
  }

  // Describes which size axes are editable, so the size card can render them
  // as steppers with a short "what this does" note: every axis a cluster
  // grows along changes Cycles; an axis clusters sit side by side on (and
  // don't grow along) changes the Cluster gap.
  function describeEditableAxes(plans) {
    const ok = (plans || []).filter(p => p.ok);
    const out = [];
    try {
      const growthAxes = [...new Set(ok.flatMap(p => p.growthAxes))];
      if (growthAxes.length) {
        const s1 = probeManualSize(1), s2 = probeManualSize(2);
        for (const axis of growthAxes) {
          const per = s2[axis] - s1[axis];
          out.push({ axis, role: 'cycle', note: per > 0 ? `+${per} per cycle` : 'cycles' });
        }
      }
      const gapAxes = [...new Set(ok.flatMap(p => p.gapSides))].filter(a => !growthAxes.includes(a));
      if (gapAxes.length) {
        const cycles = readCycles();
        const g0 = probeManualSize(cycles, 0), g1 = probeManualSize(cycles, 1);
        for (const axis of gapAxes) {
          const per = g1[axis] - g0[axis];
          if (per > 0) out.push({ axis, role: 'gap', note: `+${per} per gap block` });
        }
      }
    } catch (err) {
      console.error('Failed to describe editable axes:', err);
    }
    return out;
  }

  // Renders the size card: one cell per axis (X / Y / Z). Axes that stacking
  // can change get −/+ buttons and an editable field with a note saying what
  // moving them does; the rest are read-only. Typing a size and pressing
  // Enter (or leaving the field) finds the cycle count (or cluster gap) that
  // gets closest to it.
  function updateEnclosingSizeDisplay(w, h, d, editable = []) {
    sizeEditable = editable;
    const container = document.getElementById('enclosing-size-display');
    const dims = { x: w, y: h, z: d };
    const byAxis = Object.fromEntries(editable.map(e => [e.axis, e]));

    // One row per axis: tag · value (or −/input/+ when editable) · note.
    container.innerHTML = ['x', 'y', 'z'].map(axis => {
      const e = byAxis[axis];
      const tag = `<span class="size-axis-tag axis-${axis}">${axis.toUpperCase()}</span>`;
      if (!e) {
        return `<div class="size-row">${tag}<span class="size-value">${dims[axis]}</span><span class="size-note">fixed</span></div>`;
      }
      return `<div class="size-row editable">${tag}
        <div class="size-field">
          <button type="button" class="size-step" data-axis="${axis}" data-delta="-1" title="One less">−</button>
          <input type="number" min="1" step="1" class="size-axis-input size-axis-editable" data-axis="${axis}" value="${dims[axis]}">
          <button type="button" class="size-step" data-axis="${axis}" data-delta="1" title="One more">+</button>
        </div>
        <span class="size-note">${esc(e.note)}</span></div>`;
    }).join('');

    // −/+ move the underlying control (Cycles or Cluster gap) by one unit.
    const controlFor = axis => document.getElementById(byAxis[axis]?.role === 'gap' ? 'cluster-gap' : 'stack-count');
    container.querySelectorAll('.size-step').forEach(btn => btn.addEventListener('click', () => {
      stepNumberInput(controlFor(btn.dataset.axis), parseInt(btn.dataset.delta, 10));
    }));

    container.querySelectorAll('input.size-axis-editable').forEach(input => {
      const axis = input.dataset.axis;
      let committing = false;
      const commit = async () => {
        if (committing) return;
        committing = true;
        const target = Math.max(1, parseInt(input.value, 10) || 1);
        if (target !== dims[axis]) {
          if (byAxis[axis]?.role === 'gap') await applyTargetGapSize(target, axis);
          else await applyTargetCycleSize(target, axis);
        }
        committing = false;
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      input.addEventListener('blur', commit);
    });
  }

  // Bumps a number input by `delta` (respecting its min) and fires the same
  // 'change' event a typed edit would, so all existing listeners run.
  function stepNumberInput(input, delta) {
    if (!input) return;
    const min = input.min !== '' ? Number(input.min) : -Infinity;
    const next = Math.max(min, (parseInt(input.value, 10) || 0) + delta);
    if (String(next) === input.value) return;
    input.value = next;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Finds the cycle count (the Cycles field) whose resulting size along
  // `axis` is closest to the target (growth is linear per cycle), applies
  // it, and re-renders.
  async function applyTargetCycleSize(targetSize, axis) {
    if (!originalBuffer || !hasStackableCluster()) return;

    let size1, size2;
    try {
      size1 = probeManualSize(1)[axis];
      size2 = probeManualSize(2)[axis];
    } catch (err) {
      console.error('Failed to probe size for target cycles:', err);
      return;
    }

    const perCycle = size2 - size1;
    const needed = perCycle > 0
      ? Math.max(1, Math.round(1 + (targetSize - size1) / perCycle))
      : 1;

    document.getElementById('stack-count').value = needed;
    renderClusterList();
    await applyManualStack();
  }

  // Finds the cluster gap whose resulting size along `axis` is closest to
  // the target (each gap block adds a fixed amount), applies it, re-renders.
  async function applyTargetGapSize(targetSize, axis) {
    if (!originalBuffer || !hasStackableCluster()) return;

    let size0, size1;
    try {
      const cycles = readCycles();
      size0 = probeManualSize(cycles, 0)[axis];
      size1 = probeManualSize(cycles, 1)[axis];
    } catch (err) {
      console.error('Failed to probe size for target gap:', err);
      return;
    }

    const perGap = size1 - size0;
    const needed = perGap > 0 ? Math.max(0, Math.round((targetSize - size0) / perGap)) : 0;

    document.getElementById('cluster-gap').value = needed;
    renderClusterList();
    await applyManualStack();
  }

  function rebuildWithYRange(minY, maxY) {
    if (!currentBuilder || tutorial.active) return;
    if (currentRenderer) {
      // Only the chunks the new range cuts through get rebuilt.
      currentRenderer.mainView.setYRange(minY, maxY);
      currentCamera?.redraw();
    }
  }

  // ── Tutorial mode (layer by layer) ─────────────────────────────────────────
  // Shows one Y layer at a time so people can build along: the current layer
  // renders normally, the layer(s) below it as a translucent ghost (a second
  // second Y-filtered view of the same meshes, drawn with constant-alpha blending), and a card lists
  // the materials that layer needs. Layers are world Y values of the blocks
  // currently on screen, so it follows stacking and region edits too.
  const tutorial = {
    active: false,
    layer: null,           // world Y of the current layer
    ghostMode: 'previous', // 'previous' | 'all' | 'none'
    follow: true,          // camera moves up/down with the current layer
    followedY: null,       // local Y the camera was last moved to (null = not yet)
  };
  // The ghost is a second Y-filtered view of the current renderer's meshes.
  let ghostView = null, ghostVisible = false, layerOutlineMesh = null, itemCatalog = null,
    cameraFollowAnim = null;

  // Smoothly moves the camera's orbit center to local height `targetY`,
  // keeping rotation, zoom and X/Z (so a WASD pan or chosen angle stays).
  function animateCameraCenterY(targetY, duration = 250) {
    if (cameraFollowAnim) cancelAnimationFrame(cameraFollowAnim);
    if (!currentCamera) return;
    const startY = currentCamera.center[1];
    if (Math.abs(targetY - startY) < 1e-3) return;
    const t0 = performance.now();
    const step = now => {
      const cam = currentCamera;
      if (!cam) { cameraFollowAnim = null; return; }
      const t = Math.min(1, (now - t0) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      cam.center[1] = startY + (targetY - startY) * e;
      cam.render();
      cameraFollowAnim = t < 1 ? requestAnimationFrame(step) : null;
    };
    cameraFollowAnim = requestAnimationFrame(step);
  }

  // Keeps the camera on the current layer: the first time it's centered on
  // the layer; after that it moves by however many layers were stepped, so
  // if the person nudged the view up or down that offset is kept.
  function followTutorialLayer(localY) {
    if (!tutorial.follow || !currentCamera) return;
    const target = tutorial.followedY === null
      ? localY + 0.5
      : (cameraFollowAnim ? currentTargetY : currentCamera.center[1]) + (localY - tutorial.followedY);
    tutorial.followedY = localY;
    currentTargetY = target;
    animateCameraCenterY(target);
  }
  // Where an in-flight follow animation is heading, so quick repeated steps
  // add up instead of starting from a half-way position.
  let currentTargetY = 0;
  // Block-state counts of one world Y layer of the current builder.
  function countsAtLayer(y) {
    return currentBuilder.getLayerCounts(y);
  }

  function enterTutorial() {
    if (!currentBuilder) return alert('Load a litematic first!');
    tutorial.active = true;
    document.body.classList.add('tutorial-active');
    document.getElementById('tutorial-bar').classList.remove('hidden');
    document.getElementById('tutorial-materials').classList.remove('hidden');
    document.getElementById('tutorial-toggle').classList.add('active');
    applyTutorialLayer();
  }

  function exitTutorial() {
    if (!tutorial.active) return;
    tutorial.active = false;
    tutorial.followedY = null;
    ghostVisible = false;
    layerOutlineMesh = null;
    document.body.classList.remove('tutorial-active');
    document.getElementById('tutorial-bar').classList.add('hidden');
    document.getElementById('tutorial-materials').classList.add('hidden');
    document.getElementById('tutorial-toggle').classList.remove('active');
    ghostView?.dispose();
    // Back to whatever the Y slider was showing.
    if (currentBuilder && slider) rebuildWithYRange(slider.currentMin, slider.currentMax);
    else {
      currentRenderer?.mainView.setYRange(-Infinity, Infinity);
      currentCamera?.redraw();
    }
  }

  function stepTutorial(delta) {
    if (!tutorial.active || !currentBuilder) return;
    tutorial.layer += delta;
    applyTutorialLayer();
  }

  function gotoTutorialLayer(which) {
    if (!tutorial.active || !currentBuilder) return;
    const { minY, maxY } = currentBuilder.getActualBounds();
    tutorial.layer = which === 'first' ? minY : maxY;
    applyTutorialLayer();
  }

  // Rebuilds the current-layer structure, the ghost below it, the layer
  // outline, the step bar and the materials card for tutorial.layer.
  function applyTutorialLayer() {
    if (!tutorial.active || !currentBuilder || !currentRenderer) return;
    const { minY, maxY, minX, maxX, minZ, maxZ } = currentBuilder.getActualBounds();
    const y = tutorial.layer = Math.max(minY, Math.min(maxY, tutorial.layer ?? minY));

    currentRenderer.mainView.setYRange(y, y);

    ghostVisible = tutorial.ghostMode !== 'none' && y > minY;
    if (ghostVisible) {
      const from = tutorial.ghostMode === 'all' ? -Infinity : y - 1;
      if (!ghostView || ghostView.mesher !== currentRenderer.mesher) ghostView = currentRenderer.createView();
      ghostView.setYRange(from, y - 1);
    }

    const ly = y - minY;
    layerOutlineMesh = new Mesh()
      .addLineCube(0, ly, 0, maxX - minX + 1, ly + 1, maxZ - minZ + 1, LAYER_OUTLINE_COLOR)
      .rebuild(gl, { pos: true, color: true });

    document.getElementById('tutorial-layer-num').textContent = ly + 1;
    document.getElementById('tutorial-layer-total').textContent = maxY - minY + 1;
    document.getElementById('tutorial-layer-y').textContent = `Y ${y}`;
    document.getElementById('tutorial-prev').disabled = document.getElementById('tutorial-first').disabled = y <= minY;
    document.getElementById('tutorial-next').disabled = document.getElementById('tutorial-last').disabled = y >= maxY;

    renderLayerMaterials();
    followTutorialLayer(ly);
    currentCamera?.redraw();
  }

  // Fills the "This layer" card with the items the current layer needs
  // (same block -> item rules and icons as the full material list).
  function renderLayerMaterials() {
    if (!tutorial.active || !currentBuilder) return;
    const rows = decorateMaterials(computeMaterialsFromCounts(countsAtLayer(tutorial.layer)), itemCatalog);
    const total = rows.reduce((sum, r) => sum + r.count, 0);
    document.getElementById('tutorial-materials-summary').textContent = rows.length
      ? `${rows.length} type${rows.length === 1 ? '' : 's'} · ${total.toLocaleString()} item${total === 1 ? '' : 's'}`
      : '';

    const list = document.getElementById('tutorial-materials-list');
    if (!rows.length) {
      list.innerHTML = '<div class="tutorial-mat-empty">Nothing to place on this layer.</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const r of rows) {
      const el = document.createElement('div');
      el.className = 'tutorial-mat-row';
      el.title = `minecraft:${r.id}`;
      const style = materialIconStyle(r, itemCatalog);
      el.innerHTML = `
        <span class="materials-icon${style ? '' : ' missing'}"${style ? ` style='${style}'` : ''}></span>
        <span class="tutorial-mat-name">${esc(r.name)}</span>
        <span class="tutorial-mat-qty">
          <span class="tutorial-mat-count">${r.count.toLocaleString()}</span>
          ${r.count > r.stackSize ? `<span class="tutorial-mat-stacks">${esc(describeStacks(r.count, r.stackSize))}</span>` : ''}
        </span>`;
      frag.appendChild(el);
    }
    list.replaceChildren(frag);
  }

  document.getElementById('tutorial-toggle').addEventListener('click', e => {
    e.currentTarget.blur();
    tutorial.active ? exitTutorial() : enterTutorial();
  });
  for (const [id, fn] of [
    ['tutorial-prev', () => stepTutorial(-1)], ['tutorial-next', () => stepTutorial(1)],
    ['tutorial-first', () => gotoTutorialLayer('first')], ['tutorial-last', () => gotoTutorialLayer('last')],
    ['tutorial-exit', exitTutorial],
  ]) {
    document.getElementById(id).addEventListener('click', e => { e.currentTarget.blur(); fn(); });
  }
  document.getElementById('tutorial-ghost').addEventListener('change', e => {
    tutorial.ghostMode = e.target.value;
    e.target.blur();
    applyTutorialLayer();
  });
  document.getElementById('tutorial-follow').addEventListener('click', e => {
    e.currentTarget.blur();
    tutorial.follow = !tutorial.follow;
    e.currentTarget.classList.toggle('active', tutorial.follow);
    // Turning it back on re-centers on the current layer.
    tutorial.followedY = null;
    if (tutorial.follow) applyTutorialLayer();
  });
  document.getElementById('tutorial-materials-header').addEventListener('click', e => {
    e.currentTarget.blur();
    document.getElementById('tutorial-materials').classList.toggle('collapsed');
  });

  // ── Cluster stacking ───────────────────────────────────────────────────────

  // World-space info for every region of the *original* file (what stacking
  // actually operates on), memoized per loaded file.
  function getOriginalRegionWorlds() {
    return memoProbe('regionWorlds', () => getRegionWorlds(parseOriginal()));
  }

  const clusterName = i => (i < 26 ? String.fromCharCode(65 + i) : `C${i + 1}`);
  const readCycles = () => Math.max(1, parseInt(document.getElementById('stack-count').value, 10) || 1);
  const readClusterGap = () => Math.max(0, parseInt(document.getElementById('cluster-gap').value, 10) || 0);
  // "Keep existing steps": cycles are added to the Steps the file already has.
  const readAddCycles = () => document.getElementById('stack-add-cycles').checked;
  const ROLE_ORDER = ['region', 'step', 'cap'];
  const ROLE_COLOR = { region: REGION_COLOR, step: STEP_COLOR, cap: CAP_COLOR };

  // Plans for the saved clusters (see planClusters), or null without a file.
  function currentPlans() {
    if (!originalBuffer || !clusters.length) return null;
    try {
      return planClusters(getOriginalRegionWorlds(), clusters, readCycles(), readClusterGap(), readAddCycles());
    } catch (err) {
      console.error('Failed to plan clusters:', err);
      return null;
    }
  }
  function hasStackableCluster() {
    return !!currentPlans()?.some(p => p.ok);
  }

  // Adds the selected region to the active cluster with `role` (creating
  // cluster A if there's none yet). A region belongs to one cluster with one
  // role, so it's taken out of wherever it was before.
  async function addSelectedToCluster(role) {
    const name = selectedRegionName;
    if (!name || !originalBuffer) return;
    const status = document.getElementById('manual-status');
    if (!getOriginalRegionWorlds()[name]) {
      status.textContent = `"${name}" is a generated copy, not an original region. Pick an original one.`;
      return;
    }
    if (!clusters.length) { clusters.push({ regions: [] }); activeCluster = 0; }
    for (const c of clusters) c.regions = c.regions.filter(r => r.name !== name);
    clusters[activeCluster].regions.push({ name, role });
    status.textContent = '';
    await clustersChanged();
  }

  // Refreshes the panel and the 3D view after any change to the clusters:
  // stacks when at least one cluster is complete, otherwise shows the plain
  // structure (only re-rendering if a stacked result is on screen).
  async function clustersChanged() {
    closeAutoDetect();
    renderClusterList();
    updateManualStatus();
    if (!originalBuffer) return;
    if (hasStackableCluster()) {
      await applyManualStack();
      return;
    }
    if (clusters.length) syncConfigToUrl(); else clearConfigFromUrl();
    if (lastStackedNbt) await renderStructure(parseOriginal());
  }

  // ── Auto-detect ──────────────────────────────────────────────────────────────
  // Suggests clusters for the original file (see autoStack.js) and previews
  // them; nothing changes until Apply.
  async function startAutoDetect() {
    if (!originalBuffer) return;
    if (hasUnsavedRegionEdits) {
      alert('Save the region edits first: auto-detect works on the saved layout.');
      return;
    }
    // The suggestion is about the unstacked file, so that is what it shows on.
    if (lastStackedNbt) await renderStructure(parseOriginal());
    stopMergePick();
    if (selectedRegionName) selectRegion(null);
    try {
      autoDetect = { regions: analyzeRegions(parseOriginal()), flip: false };
      updateAutoDetect();
    } catch (err) {
      console.error(err);
      closeAutoDetect();
      alert(`Auto-detect failed: ${err.message}`);
    }
  }

  function updateAutoDetect() {
    const s = suggestStacking(autoDetect.regions, parseOriginal, { flip: autoDetect.flip });
    autoDetect.suggestion = s;

    document.getElementById('auto-detect-summary').textContent = s.found
      ? describeSuggestion(s)
      : 'No repeating pattern found. Tag regions by hand.';
    document.getElementById('auto-detect-arms').innerHTML = s.arms.map(a =>
      `<li><b class="t-step">${esc(a.steps.join(' + '))}</b> → <b class="t-cap">${esc(a.caps.join(' + '))}</b> · stride ${a.stride} · ${a.dir > 0 ? '+' : '−'}${a.axis.toUpperCase()}</li>`).join('');
    const notes = [
      ...s.problems.map(text => ['problem', `✕ ${text}`]),
      ...s.warnings.map(text => ['', `⚠ ${text}`]),
      ...(s.ok && clusters.length ? [['', 'Applying replaces the current clusters.']] : []),
    ];
    document.getElementById('auto-detect-notes').innerHTML = notes.map(([cls, text]) => `<li class="${cls}">${esc(text)}</li>`).join('');
    document.getElementById('auto-detect-apply').hidden = !s.ok;
    document.getElementById('auto-detect-flip').hidden = !s.canFlip;
    document.getElementById('auto-detect-panel').hidden = false;

    const bounds = currentBuilder.getRegionBoundsLocal();
    autoMeshes = [];
    autoArrows = [];
    for (const a of s.arms) {
      for (const [names, color] of [[a.steps, STEP_COLOR], [a.caps, CAP_COLOR]]) {
        for (const b of names.map(n => bounds[n])) autoMeshes.push(buildBoxFillMesh(gl, b.min, b.max.map(v => v + 1), color));
      }
      // From the middle of the Step to past the Cap.
      const axis = 'xyz'.indexOf(a.axis);
      const steps = a.steps.map(n => bounds[n]), caps = a.caps.map(n => bounds[n]);
      const from = [0, 1, 2].map(i =>
        (Math.min(...steps.map(b => b.min[i])) + Math.max(...steps.map(b => b.max[i])) + 1) / 2);
      const to = [...from];
      to[axis] = a.dir > 0 ? Math.max(...caps.map(b => b.max[axis])) + 5 : Math.min(...caps.map(b => b.min[axis])) - 4;
      autoArrows.push(buildArrowMesh(gl, from, to, axis, [1, 0.85, 0.1]));
    }
    currentCamera?.redraw();
  }

  function closeAutoDetect() {
    autoDetect = null;
    autoMeshes = [];
    autoArrows = [];
    document.getElementById('auto-detect-panel').hidden = true;
    currentCamera?.redraw();
  }

  async function applyAutoDetect() {
    if (!autoDetect?.suggestion.ok) return;
    clusters = autoDetect.suggestion.clusters;
    activeCluster = 0;
    document.getElementById('stack-count').value = 1;
    document.getElementById('cluster-gap').value = 0;
    document.getElementById('stack-add-cycles').checked = true;
    await clustersChanged();
  }

  // Paints every cluster region in the 3D view by role: Region red, Step
  // green, Cap blue. On a stacked result the Step copies are painted too.
  function rebuildMarkerMeshes() {
    markerMeshes = [];
    if (currentBuilder) {
      const bounds = currentBuilder.getRegionBoundsLocal();
      const roles = {};
      clusters.forEach((c, i) => c.regions.forEach(r => { roles[r.name] = { cluster: i, role: r.role }; }));
      if (lastStackedNbt && lastRoles) Object.assign(roles, lastRoles);
      for (const [name, { role }] of Object.entries(roles)) {
        const b = bounds[name];
        if (!b) continue;
        markerMeshes.push(buildBoxFillMesh(gl, b.min, [b.max[0] + 1, b.max[1] + 1, b.max[2] + 1], ROLE_COLOR[role]));
      }
    }
    currentCamera?.redraw();
  }

  // One card per cluster: its regions grouped by role (each removable), how
  // it grows and what pushed it. Clicking a card makes it the active one.
  function renderClusterList() {
    const container = document.getElementById('manual-config-list');
    container.innerHTML = '';
    if (!clusters.length) return;

    const plans = currentPlans();

    clusters.forEach((cluster, i) => {
      const plan = plans?.[i];
      const lines = [];
      if (!cluster.regions.length) {
        lines.push('<div class="pair-meta">Empty: select a region and add it.</div>');
      } else {
        for (const role of ROLE_ORDER) {
          for (const r of cluster.regions.filter(r => r.role === role)) {
            lines.push(`<div class="pair-line"><span class="slot-tag ${role}">${role.toUpperCase()}</span>` +
              `<span class="pair-name">${esc(r.name)}</span>` +
              `<button type="button" class="icon-btn cluster-remove-region" data-cluster="${i}" data-name="${esc(r.name)}" title="Take out of the cluster">✕</button></div>`);
          }
        }
        let meta = '…';
        if (plan && !plan.ok) {
          meta = `⚠️ ${plan.error}`;
        } else if (plan) {
          // One part per arm, e.g. "grows +X · step 16 ×4" and "grows −X · step 16 ×4".
          const parts = plan.arms.map(arm =>
            `grows ${arm.dir > 0 ? '+' : '−'}${arm.axis.toUpperCase()} · step ${arm.stride} ×${arm.count}` +
            (arm.capGap ? ` (${arm.capGap}-block gap kept)` : ''));
          const pushes = Object.entries(plan.pushedBy).map(([key, { by, amount }]) => key.startsWith('gap ')
            ? `${amount} ${key.slice(4)} (gap after ${clusterName(by)})`
            : `${amount} ${key} (by ${clusterName(by)})`);
          if (pushes.length) parts.push(`pushed ${pushes.join(', ')}`);
          meta = parts.join(' · ') + plan.warnings.map(w => ` · ⚠️ ${w}`).join('');
        }
        lines.push(`<div class="pair-meta">${esc(meta)}</div>`);
      }

      const card = document.createElement('div');
      card.className = 'pair-card cluster-card' + (i === activeCluster ? ' active' : '') + (plan && !plan.ok ? ' pair-card-error' : '');
      card.dataset.cluster = i;
      card.title = i === activeCluster ? 'New regions are added to this cluster' : 'Click to add new regions to this cluster';
      card.innerHTML = `
        <span class="pair-index">${clusterName(i)}</span>
        <div class="pair-body">${lines.join('')}</div>
        <button type="button" data-cluster="${i}" class="cluster-remove icon-btn" title="Delete this cluster">✕</button>
      `;
      container.appendChild(card);
    });
  }

  document.getElementById('manual-config-list').addEventListener('click', async e => {
    const removeRegion = e.target.closest('.cluster-remove-region');
    const removeCluster = e.target.closest('.cluster-remove');
    const card = e.target.closest('.cluster-card');
    if (removeRegion) {
      const c = clusters[parseInt(removeRegion.dataset.cluster, 10)];
      if (c) c.regions = c.regions.filter(r => r.name !== removeRegion.dataset.name);
      await clustersChanged();
    } else if (removeCluster) {
      const i = parseInt(removeCluster.dataset.cluster, 10);
      clusters.splice(i, 1);
      if (activeCluster >= i) activeCluster = Math.max(0, activeCluster - 1);
      await clustersChanged();
    } else if (card) {
      activeCluster = parseInt(card.dataset.cluster, 10);
      renderClusterList();
      updateManualStatus();
    }
  });

  // Refreshes everything in the panel that depends on the selection or the
  // clusters: the selected-region line, the add buttons (panel and 3D HUD),
  // which cluster they add to, the Copy button and the 3D highlights.
  function updateManualStatus() {
    const sel = selectedRegionName;
    const canSelect = document.getElementById('toggle-region-select')?.checked;
    document.getElementById('manual-selected-name').textContent = sel
      || (canSelect ? 'click a region in the 3D view' : 'click here, then click a region in the 3D view');
    document.getElementById('manual-selected').classList.toggle('empty', !sel);

    const target = clusterName(clusters.length ? activeCluster : 0);
    document.getElementById('cluster-add-label').textContent =
      clusters.length ? `Add to cluster ${target} as` : 'Add to a new cluster A as';
    document.getElementById('hud-cluster-label').textContent = `→ ${target}`;
    for (const id of ['add-as-region', 'add-as-step', 'add-as-cap', 'hud-add-region', 'hud-add-step', 'hud-add-cap']) {
      document.getElementById(id).disabled = !sel;
    }

    const copyBtn = document.getElementById('manual-copy-link');
    copyBtn.disabled = !clusters.length;
    copyBtn.title = 'Copy the encoded stacking config (clusters, cycles and cluster gap)';

    rebuildMarkerMeshes();
  }

  // Stacks the original structure with the current clusters, cycles and
  // cluster gap (see planClusters / stackClusters) and renders the result.
  async function applyManualStack() {
    if (!originalBuffer) return;
    const plans = currentPlans();
    if (!plans?.some(p => p.ok)) return;

    progressDisplay.style.display = 'block';
    progressDisplay.textContent = 'Stacking clusters...';

    let result;
    try {
      result = stackClusters(parseOriginal(), plans);
    } catch (err) {
      console.error(err);
      progressDisplay.style.display = 'none';
      document.getElementById('manual-status').textContent = err.message;
      return;
    }

    // Per-cluster details are on each card; this line is for edit warnings.
    document.getElementById('manual-status').textContent = hasUnsavedRegionEdits
      ? 'Heads up: stacking uses the layout from the last save, not your unsaved edits.'
      : '';

    renderClusterList();
    syncConfigToUrl();

    lastStackedNbt = result.nbt;
    lastRoles = result.roles;
    lastStepGroups = result.stepGroups;

    const root = result.nbt.root || result.nbt;
    currentActiveRoot = root;
    const { w, h, d } = getEnclosing(root);
    updateEnclosingSizeDisplay(w, h, d, describeEditableAxes(plans));

    const builder = new StructureBuilder(w, h, d);
    await buildAndRender(builder, root.get("Regions"), w, h, d);
  }

  // Copies the encoded stacking config (the same string used for the URL's
  // `config` parameter) to the clipboard.
  function copyManualStackingConfig() {
    if (!clusters.length) {
      alert('Make a cluster first.');
      return;
    }

    syncConfigToUrl();
    const config = encodeStackConfig(clusters, readCycles(), readClusterGap(), readAddCycles(), Object.keys(getOriginalRegionWorlds()));

    const copy = navigator.clipboard?.writeText(config) ?? Promise.reject();
    copy.then(() => {
      alert('Stacking config copied to clipboard!');
    }).catch(() => {
      prompt('Copy this stacking config:', config);
    });
  }

  // If the URL has a `config` parameter, restores it onto whatever file was
  // just loaded (regardless of whether it came from ?ext_link= or a manual
  // upload) and applies it immediately. Returns true if a config was found
  // and applied, false otherwise — callers should render the plain structure
  // when this returns false.
  async function restoreManualConfigFromUrl() {
    const configParam = new URLSearchParams(window.location.search).get('config');
    const decoded = configParam ? decodeStackConfig(configParam, Object.keys(getOriginalRegionWorlds())) : null;
    if (configParam && !decoded) {
      console.warn('Failed to parse manual stacking config from URL; showing the plain structure.');
      // A broken link must not leave the stacking layout with nothing to stack.
      if (uiMode === 'stack') uiMode = currentExtLink ? 'viewer' : 'workbench';
    }
    if (!decoded) return false;

    clusters = decoded.clusters;
    activeCluster = 0;
    document.getElementById('stack-count').value = decoded.cycles;
    document.getElementById('cluster-gap').value = decoded.gap;
    document.getElementById('stack-add-cycles').checked = decoded.add;
    renderClusterList();
    updateManualStatus();
    if (!hasStackableCluster()) return false;
    await applyManualStack();
    return true;
  }

  // Keeps the address bar's `config` parameter (and `ext_link`, if known) in
  // sync with the currently-applied manual stacking configuration, without
  // adding browser history entries. Called automatically every time a
  // manual stack is (re-)applied.
  function syncConfigToUrl() {
    if (!clusters.length) return;

    const config = encodeStackConfig(clusters, readCycles(), readClusterGap(), readAddCycles(), Object.keys(getOriginalRegionWorlds()));

    const url = new URL(window.location.href);
    url.searchParams.set('config', config);
    if (currentExtLink) url.searchParams.set('ext_link', currentExtLink);
    window.history.replaceState({}, '', url.toString());
  }

  // Removes the `config` parameter from the address bar (e.g. once all
  // saved pairs are cleared).
  function clearConfigFromUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('config');
    window.history.replaceState({}, '', url.toString());
  }

  function saveFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), { href: url, download: filename }).click();
    URL.revokeObjectURL(url);
  }

  function downloadLitematic(nbtFile, filename = 'stacked.litematic') {
    try {
      const versionInput = document.getElementById('version-override');
      const versionOverride = versionInput?.value ? parseInt(versionInput.value) : null;

      console.log(nbtFile.root.get("Version"))

      if (versionOverride !== null && !isNaN(versionOverride)) {
        const root = nbtFile.root ?? nbtFile;

        

        root.set('Version', new deepslate.NbtInt(versionOverride));
      }

      nbtFile.compression = 'gzip';
      saveFile(new Blob([nbtFile.write()], { type: 'application/octet-stream' }), filename);
    } catch (err) {
      console.error(err);
      alert("Failed to export litematic.");
    }
  }

  // Wraps a deepslate renderer's prepareDraw (every draw path goes through
  // it: structure, grid, region boxes, selection, tutorial ghost) to:
  //  - re-sync the GL viewport and perspective matrix when the canvas size
  //    changed. deepslate only sets them in its constructor, so after a
  //    window/iframe resize the view kept drawing at the old size.
  //  - swap in the orthographic projection while the camera is in ortho mode.
  function patchPrepareDraw(renderer) {
    const basePrepareDraw = renderer.prepareDraw.bind(renderer);
    renderer.prepareDraw = view => {
      const c = gl.canvas;
      if (c.width !== renderer._vpW || c.height !== renderer._vpH) {
        renderer.setViewport(0, 0, c.width, c.height); // also recomputes projMatrix
        renderer._vpW = c.width;
        renderer._vpH = c.height;
        renderer._far = null; // setViewport reset projMatrix to deepslate's
      }
      // deepslate's perspective has a fixed 500-block far plane, which cut
      // big builds in half; stretch it to the structure's size and zoom.
      // Stored on the renderer so click-picking unprojects with the same one.
      if (currentCamera) {
        const far = Math.max(500, currentCamera.viewDist + currentCamera.depthRadius * 2 + 50);
        if (far !== renderer._far || canvasAspect() !== renderer._aspect) {
          renderer._far = far;
          renderer._aspect = canvasAspect();
          renderer.projMatrix = mat4Pick.perspective(mat4Pick.create(), 70 * Math.PI / 180,
            renderer._aspect, Math.max(0.1, far / 50000), far);
        }
      }
      basePrepareDraw(view);
      const cam = currentCamera;
      if (!cam || !cam.ortho) return;
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      const loc = program && gl.getUniformLocation(program, 'mProj');
      if (loc) gl.uniformMatrix4fv(loc, false, cam.getOrthoProjection(canvasAspect()));
    };
  }

  // Incremented by every buildAndRender call, so an older build that is
  // still decoding regions (e.g. the stack count changed again meanwhile)
  // stops instead of replacing the newer result.
  let buildGeneration = 0;
  // True from a build until the first frame with every chunk meshed.
  let pendingReadySignal = false;
  const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

  async function buildAndRender(builder, regions, w, h, d) {
    const generation = ++buildGeneration;
    // A rebuilt structure (new file, stacking, region edits) starts unsimulated.
    stopSimulation();
    const regionNames = Array.from(regions.keys());
    for (let i = 0; i < regionNames.length; i++) {
      const label = `Processing region ${i + 1}/${regionNames.length}`;
      progressDisplay.textContent = `${label}...`;
      await yieldToBrowser();
      if (generation !== buildGeneration) return;
      const regionData = create3DBlocks(regions.get(regionNames[i]));
      // Decode in time slices so huge regions don't freeze the page.
      let sliceStart = performance.now();
      for (const done of builder.addRegionBlocksSteps(regionNames[i], regionData)) {
        if (performance.now() - sliceStart > 30) {
          progressDisplay.textContent = `${label}... ${Math.round(done * 100)}%`;
          await yieldToBrowser();
          if (generation !== buildGeneration) return;
          sliceStart = performance.now();
        }
      }
    }

    progressDisplay.textContent = `Building meshes... (${builder.blockCount.toLocaleString()} blocks)`;
    // Meshes are built progressively while drawing (see chunkMesher.js).
    const renderer = new FastStructureRenderer(gl, builder, resources);

    // Orthographic support: deepslate hard-codes a perspective projection, so
    // after its prepareDraw() has uploaded that one, overwrite the active
    // program's mProj uniform with an orthographic matrix while the camera
    // is in ortho mode. Every draw path (structure, grid, region boxes,
    // selection) goes through prepareDraw, so they all pick this up.
    patchPrepareDraw(renderer);

    const bounds = builder.getActualBounds();
    const center = ['x', 'y', 'z'].map(k => (bounds[`min${k.toUpperCase()}`] + bounds[`max${k.toUpperCase()}`]) / 2);
    // Only used when there's no previous camera to inherit from (first
    // load of a structure) — see prevCameraState below. A user's manual
    // zoom/pan is never overridden by this.
    const fitViewDist = computeFitViewDist(bounds, canvas);

    // Carry the previous camera's rotation/zoom/position forward instead of
    // resetting to defaults every time this runs (e.g. on every stack-count
    // change). Only fall back to the freshly-computed center/default zoom
    // when there's no prior camera to inherit from (first load).
    const prevCameraState = currentCamera ? {
      xRotation: currentCamera.xRotation,
      yRotation: currentCamera.yRotation,
      viewDist: currentCamera.viewDist,
      center: currentCamera.center,
      ortho: currentCamera.ortho,
    } : null;

    currentCamera?.destroy();
    // Free the previous structure's GPU buffers (stacking rebuilds often).
    currentRenderer?.dispose?.();
    ghostView = null;
    currentBuilder = builder;
    currentStructure = null;
    currentRenderer = renderer;
    currentRegions = regions;
    updateFileCard(w, h, d);
    refreshSidebar();

    // Built once here (not inside the render callback), so region boxes are
    // reused across every frame instead of being rebuilt each render.
    currentRegionMeshes = buildRegionMeshes(gl, builder);
    selectedRegionName = null;
    selectionMesh = null;
    updateSelectionHud(null);
    if (mergePick) refreshMergePick();
    closeAutoDetect();

    currentCamera = new InteractiveCanvas(canvas, view => {
      renderer.setFocus(currentCamera ? currentCamera.center : center);
      let { missing, total, rebuilding = 0 } = renderer.drawStructure(view);
      if (tutorial.active && ghostVisible && ghostView) {
        // Layers below, semi-translucent: a depth-only pass first so only the
        // nearest ghost surface shows, then a color pass that mixes it with
        // whatever is behind it at a fixed opacity.
        gl.colorMask(false, false, false, false);
        const ghost = renderer.drawStructure(view, ghostView);
        gl.colorMask(true, true, true, true);
        gl.blendColor(0, 0, 0, GHOST_ALPHA);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
        renderer.drawStructure(view, ghostView);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        missing += ghost.missing;
        rebuilding += ghost.rebuilding || 0;
        total += ghost.total;
      }
      // Keep drawing frames until every chunk in view has been meshed.
      // Chunks only being rebuilt after a live (simulation) change still show
      // their previous mesh, so they don't count as loading progress.
      if (missing > 0) {
        if (missing > rebuilding) {
          progressDisplay.style.display = 'block';
          progressDisplay.textContent = `Building meshes... ${Math.floor(100 * (total - missing) / Math.max(1, total))}%`;
        }
        currentCamera?.redraw();
      } else if (pendingReadySignal) {
        pendingReadySignal = false;
        progressDisplay.style.display = 'none';
        // Signal that a frame reflecting the current structure/camera is
        // fully on screen (see docs/headless-render.md).
        requestAnimationFrame(() => {
          window.mevRendererReady = true;
          window.dispatchEvent(new CustomEvent('mev-render-complete'));
        });
      } else if (progressDisplay.style.display !== 'none' && progressDisplay.textContent.startsWith('Building meshes')) {
        progressDisplay.style.display = 'none';
      }
      if (showGrid) {
        renderer.drawGrid(view);
      }
      if (showRegionBoxes && currentRegionMeshes.length) {
        // Same pipeline drawGrid() uses: one shader/prepare pass, then draw
        // each region's mesh (mirrors how drawStructure batches its meshes).
        renderer.setShader(renderer.gridShaderProgram);
        renderer.prepareDraw(view);
        currentRegionMeshes.forEach(({ mesh }) => renderer.drawMesh(mesh, { pos: true, color: true }));
      }
      if (tutorial.active && layerOutlineMesh) {
        renderer.setShader(renderer.gridShaderProgram);
        renderer.prepareDraw(view);
        renderer.drawMesh(layerOutlineMesh, { pos: true, color: true });
      }
      if (showClusterHighlight && markerMeshes.length) {
        // Blue (Step) / orange (Cap) highlights for the pair being built.
        renderer.setShader(selectionShaderProgram);
        renderer.prepareDraw(view);
        gl.disable(gl.CULL_FACE);
        markerMeshes.forEach(m => renderer.drawMesh(m, { pos: true, color: true }));
        gl.enable(gl.CULL_FACE);
      }
      if (mergeMeshes.length || autoMeshes.length) {
        renderer.setShader(selectionShaderProgram);
        renderer.prepareDraw(view);
        gl.disable(gl.CULL_FACE);
        [...mergeMeshes, ...autoMeshes].forEach(m => renderer.drawMesh(m, { pos: true, color: true }));
        // Arrows show through the blocks around them.
        gl.disable(gl.DEPTH_TEST);
        autoArrows.forEach(m => renderer.drawMesh(m, { pos: true, color: true }));
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
      }
      if (selectionMesh) {
        // Translucent gray fill over the selected region's faces. Cull face
        // is disabled for this draw so both sides of each box face render.
        renderer.setShader(selectionShaderProgram);
        renderer.prepareDraw(view);
        gl.disable(gl.CULL_FACE);
        renderer.drawMesh(selectionMesh, { pos: true, color: true });
        gl.enable(gl.CULL_FACE);
      }
      drawSimCursor(renderer, view);
    }, prevCameraState ? prevCameraState.center : center, prevCameraState ? prevCameraState.viewDist : fitViewDist, (clientX, clientY, viewMatrix, event) => {
      // While simulating, a left click breaks the block under it (right click
      // uses / places, see the contextmenu handler); regions are never selected.
      if (simBridge) { simClick(clientX, clientY, viewMatrix); return; }
      // Region selection by click is opt-in (View > Select regions by clicking),
      // so ordinary clicks don't keep selecting (e.g. the only region).
      // Merging always picks.
      if (!mergePick && !document.getElementById('toggle-region-select')?.checked) return;
      const boundsByRegion = currentBuilder.getRegionBoundsLocal();
      const regionName = pickRegionAt(canvas, clientX, clientY, viewMatrix, getActiveProjMatrix(), boundsByRegion);
      if (mergePick) toggleMergePick(regionName); else selectRegion(regionName);
    });

    // Rotation isn't a constructor param, so restore it post-construction.
    // Safe to do synchronously: the constructor's own redraw() is deferred
    // via requestAnimationFrame, so this runs before the first render.
    if (prevCameraState) {
      currentCamera.xRotation = prevCameraState.xRotation;
      currentCamera.yRotation = prevCameraState.yRotation;
      currentCamera.ortho = !!prevCameraState.ortho;
    }
    currentCamera.depthRadius = 0.5 * Math.hypot(
      bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ);
    currentCamera.onViewChange = updateViewToolbar;
    updateViewToolbar();
    updateManualStatus(); // also rebuilds the Step/Cap highlights for the new builder

    // Exposed so index.html's window-resize handler (and any external
    // driver, e.g. a headless screenshot script) can force a redraw after
    // resizing the canvas — see the `resize` listener in index.html.
    window.mevRenderer = currentCamera;

    if (!slider) {
      slider = new DoubleRangeSlider('slider-container', {
        min: Math.floor(bounds.minY), max: Math.floor(bounds.maxY),
        currentMin: Math.floor(bounds.minY), currentMax: Math.floor(bounds.maxY),
        onChange: (minY, maxY) => rebuildWithYRange(minY, maxY)
      });
    } else {
      slider.setRange(Math.floor(bounds.minY), Math.floor(bounds.maxY));
    }

    document.getElementById('slider-container').classList.add('active');

    // Stay in layer mode across rebuilds (stacking changes, region edits),
    // on the same Y if it still exists. ?tutorial=true opens in layer mode.
    if (tutorial.active) applyTutorialLayer();
    else if (tutorialFromUrl) { tutorialFromUrl = false; enterTutorial(); }

    // mevRendererReady / 'mev-render-complete' fire from the render callback
    // once the first frame with every chunk meshed is on screen.
    pendingReadySignal = true;
    currentCamera.redraw();
  }

  // ── Main render entry point ────────────────────────────────────────────────
  // Renders an unstacked structure (stacked results go through applyManualStack).
  async function renderStructure(nbt) {
    // Cleared here and set once buildAndRender finishes below — a headless
    // screenshot tool can poll/await window.mevRendererReady (or listen for
    // the 'mev-render-complete' event) instead of guessing a fixed delay.
    // See docs/headless-render.md.
    window.mevRendererReady = false;
    progressDisplay.style.display = 'block';
    progressDisplay.textContent = 'Loading structure...';

    const root = nbt.root || nbt;
    lastStackedNbt = null;
    currentActiveRoot = root;

    const { w, h, d } = getEnclosing(root);
    // Always show the size; only stacked renders have editable axes.
    updateEnclosingSizeDisplay(w, h, d, []);

    const builder = new StructureBuilder(w, h, d);
    await buildAndRender(builder, root.get("Regions"), w, h, d);
  }

  // ── Fetch from external URL (with allorigins fallback) ────────────────────
  async function fetchExternalFile(url) {
    // First attempt: direct fetch
    try {
      progressDisplay.style.display = 'block';
      progressDisplay.textContent = 'Fetching file...';
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.arrayBuffer();
    } catch (directErr) {
      console.warn('Direct fetch failed, trying allorigins...', directErr);
    }

    // Second attempt: allorigins proxy
    try {
      progressDisplay.textContent = 'Fetching via proxy...';
      const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
      const response = await fetch(proxyUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.arrayBuffer();
    } catch (proxyErr) {
      console.warn('Allorigins fetch failed.', proxyErr);
    }

    // Both failed
    progressDisplay.style.display = 'none';
    alert(
      `Failed to fetch the file from the provided URL.\n\n` +
      `Both direct and proxy attempts failed.\n\n` +
      `Please add the file manually using the file input.`
    );
    return null;
  }

  // ── Load from ?ext_link= URL parameter ────────────────────────────────────
  async function loadFromExtLink() {
    const params = new URLSearchParams(window.location.search);
    const extLink = params.get('ext_link');
    if (!extLink) return;

    currentExtLink = extLink;
    loadedSourceName = '';

    const buffer = await fetchExternalFile(extLink);
    if (!buffer) return;

    originalBuffer = buffer;

    progressDisplay.style.display = 'block';
    progressDisplay.textContent = 'Parsing NBT...';
    const nbt = deepslate.NbtFile.read(new Uint8Array(originalBuffer));
    originalNbt = nbt;
    syncVersionInput(nbt);
    hasUnsavedRegionEdits = false;
    updateSaveEditsButton();

    // A `config` parameter means a manual stacking configuration should be
    // restored onto this file — regardless of whether it came via ?ext_link=
    // or a manual upload (see the file-input handler below for the other case).
    if (await restoreManualConfigFromUrl()) return;

    await renderStructure(nbt);
  }

  // ── Event listeners ────────────────────────────────────────────────────────

  // Collapses a rapid burst of calls (e.g. holding down the stack-count
  // spinner arrows) into a single trailing call, instead of doing a full
  // rebuild for every intermediate value.
  function debounce(fn, delayMs) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delayMs);
    };
  }
  // Movement is applied immediately (so held/repeated keys accumulate
  // correctly) but the expensive full rebuild is debounced.
  const debouncedRegionRerender = debounce(rerenderCurrentRegions, 100);

  // ── Keyboard controls for the selected region ──────────────────────────────
  // Arrow keys nudge the selection on the horizontal (X/Z) plane, "h"/"y"
  // nudge it up/down on the vertical (Y) axis, and Delete (the "Supr" key)
  // removes it. Remap by editing REGION_MOVE_KEYS below.
  const REGION_MOVE_KEYS = {
    ArrowLeft: ['x', -1], ArrowRight: ['x', 1],
    ArrowUp: ['z', -1], ArrowDown: ['z', 1],
    h: ['y', 1], H: ['y', 1],   // "h" raises the region
    y: ['y', -1], Y: ['y', -1], // "y" lowers the region
  };

  document.addEventListener('keydown', e => {
    // Escape always closes the clone GUI, even while an offset input is
    // focused (checked before the input-tag bailout below).
    if (cloneGuiOpen && e.key === 'Escape') {
      e.preventDefault();
      closeCloneGui();
      return;
    }

    // Don't hijack typing in the stack-count/version/size/clone-offset
    // number inputs — except Enter inside a clone-offset input, which
    // confirms the clone instead of doing nothing.
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (cloneGuiOpen && e.key === 'Enter' && document.activeElement.closest('#clone-gui')) {
        e.preventDefault();
        performClone();
      }
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (mergePick && e.key === 'Escape') { e.preventDefault(); stopMergePick(); return; }
      if (e.key === 'm' || e.key === 'M' || (mergePick && e.key === 'Enter')) {
        e.preventDefault();
        if (e.repeat) return;
        if (!mergePick) startMergePick();
        else if (mergePick.length > 1) performMerge();
        else if (e.key !== 'Enter') stopMergePick();
        return;
      }
    }

    // Layer mode: Page Up / ] next layer, Page Down / [ previous,
    // Home / End first / last, Esc leaves (when no region is selected).
    if (tutorial.active) {
      const step = { PageUp: 1, ']': 1, PageDown: -1, '[': -1 }[e.key];
      if (step) { e.preventDefault(); stepTutorial(step); return; }
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        gotoTutorialLayer(e.key === 'Home' ? 'first' : 'last');
        return;
      }
      if (e.key === 'Escape' && !selectedRegionName) { e.preventDefault(); exitTutorial(); return; }
    }

    if (!selectedRegionName) return;

    if (e.key === 'c' || e.key === 'C') {
      e.preventDefault();
      cloneGuiOpen ? closeCloneGui() : openCloneGui();
      return;
    }

    if (e.key === 'Delete') {
      e.preventDefault();
      deleteSelectedRegion();
      return;
    }

    const binding = REGION_MOVE_KEYS[e.key];
    if (!binding) return;
    e.preventDefault();
    const [axis, delta] = binding;
    moveSelectedRegion(axis === 'x' ? delta : 0, axis === 'y' ? delta : 0, axis === 'z' ? delta : 0);
  });

  // Cycles and Cluster gap both re-stack with the current clusters.
  const onStackSettingChange = async () => {
    renderClusterList();
    if (hasStackableCluster()) await applyManualStack();
  };
  document.getElementById('stack-count').addEventListener('change', onStackSettingChange);
  document.getElementById('cluster-gap').addEventListener('change', onStackSettingChange);
  document.getElementById('stack-add-cycles').addEventListener('change', onStackSettingChange);

  // −/+ buttons next to number inputs (Cycles, Cluster gap): data-step-target
  // names the input, data-delta the amount.
  document.querySelectorAll('[data-step-target]').forEach(btn => btn.addEventListener('click', () => {
    stepNumberInput(document.getElementById(btn.dataset.stepTarget), parseInt(btn.dataset.delta, 10));
    btn.blur();
  }));

  // Region / Step / Cap: add the selected region to the active cluster, from
  // the panel or the quick buttons in the 3D HUD.
  for (const role of ['region', 'step', 'cap']) {
    for (const id of [`add-as-${role}`, `hud-add-${role}`]) {
      document.getElementById(id).addEventListener('click', e => { e.currentTarget.blur(); addSelectedToCluster(role); });
    }
  }
  document.getElementById('add-cluster').addEventListener('click', e => {
    e.currentTarget.blur();
    clusters.push({ regions: [] });
    activeCluster = clusters.length - 1;
    renderClusterList();
    updateManualStatus();
  });
  document.getElementById('auto-detect').addEventListener('click', e => { e.currentTarget.blur(); startAutoDetect(); });
  document.getElementById('auto-detect-apply').addEventListener('click', () => applyAutoDetect());
  document.getElementById('auto-detect-flip').addEventListener('click', () => { autoDetect.flip = !autoDetect.flip; updateAutoDetect(); });
  document.getElementById('auto-detect-cancel').addEventListener('click', async () => {
    closeAutoDetect();
    if (hasStackableCluster()) await applyManualStack(); // back to the stacked view
  });
  document.getElementById('manual-clear-configs').addEventListener('click', async () => {
    clusters = [];
    activeCluster = 0;
    document.getElementById('manual-status').textContent = '';
    await clustersChanged();
  });
  document.getElementById('manual-copy-link').addEventListener('click', () => copyManualStackingConfig());
  document.getElementById('save-region-edits').addEventListener('click', () => saveRegionEditsAsOriginal());
  document.getElementById('export-regions-json').addEventListener('click', () => exportRegionsJson());

  document.getElementById('clone-confirm').addEventListener('click', () => performClone());
  document.getElementById('clone-cancel').addEventListener('click', () => closeCloneGui());
  document.getElementById('merge-confirm').addEventListener('click', e => { e.currentTarget.blur(); performMerge(); });
  document.getElementById('merge-cancel').addEventListener('click', e => { e.currentTarget.blur(); stopMergePick(); });

  // ── Redstone simulation ────────────────────────────────────────────────────
  const simEls = {
    enable: document.getElementById('sim-enable'),
    controls: document.getElementById('sim-controls'),
    play: document.getElementById('sim-play'),
    step: document.getElementById('sim-step'),
    micro: document.getElementById('sim-micro'),
    tps: document.getElementById('sim-tps'),
    status: document.getElementById('sim-status'),
    lastStep: document.getElementById('sim-last-step'),
    loadInfo: document.getElementById('sim-load-info'),
    origin: ['x', 'y', 'z'].map(a => document.getElementById(`sim-origin-${a}`)),
    reset: document.getElementById('sim-reset'),
    daylight: document.getElementById('sim-daylight'),
    dayTime: document.getElementById('sim-daytime'),
    dayTimeLabel: document.getElementById('sim-daytime-label'),
    dayCycle: document.getElementById('sim-daycycle'),
  };
  const simOrigin = () => simEls.origin.map(i => Math.trunc(Number(i.value)) || 0);

  function describeStep(s) {
    if (!s) return '';
    const at = s.pos ? ` @ ${s.pos.x} ${s.pos.y} ${s.pos.z}` : '';
    const name = s.block ? ` ${s.block.replace('minecraft:', '')}` : '';
    switch (s.phase) {
      case 'start': return `tick ${s.time} started`;
      case 'blockTick': return `scheduled tick${name}${at} (priority ${s.priority})`;
      case 'blockTicksDone': return 'scheduled ticks done';
      case 'fluidTick': return `fluid tick ${s.fluid.replace('minecraft:', '')}${at}`;
      case 'fluidTicksDone': return 'fluid ticks done';
      case 'randomTicksDone': return 'random ticks done';
      case 'blockEvent': return `block event${name}${at} (${s.b0}, ${s.b1})`;
      case 'blockEventsDone': return 'block events done';
      case 'entitiesDone': return 'entities done';
      case 'blockEntitiesDone': return 'block entities done';
      case 'end': return `tick ${s.time} finished`;
      default: return s.phase;
    }
  }

  function renderSimStatus(st) {
    simEls.play.textContent = st.playing ? '⏸ Pause' : '▶ Play';
    simEls.play.classList.toggle('active', st.playing);
    simEls.status.textContent = `Game tick ${st.gameTime}${st.midTick ? ' (mid-tick)' : ''} · ${st.pendingTicks} scheduled${st.entities ? ` · ${st.entities} entities` : ''}`;
    simEls.lastStep.textContent = describeStep(st.lastStep);
    simEls.daylight.hidden = !st.hasDaylight;
    if (st.hasDaylight) {
      if (document.activeElement !== simEls.dayTime) simEls.dayTime.value = st.dayTime;
      simEls.dayCycle.checked = st.daylightCycle;
      simEls.dayTimeLabel.textContent = describeDayTime(st.dayTime);
    }
  }

  // 0 = 6:00, 6000 = noon, like the game's clock.
  function describeDayTime(t) {
    const minutes = Math.floor(((t + 6000) % 24000) * 60 / 1000);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0'), mm = String(minutes % 60).padStart(2, '0');
    return `${t} (${hh}:${mm})`;
  }
  simEls.dayTime.addEventListener('input', () => simBridge?.setDayTime(Number(simEls.dayTime.value)));
  simEls.dayCycle.addEventListener('change', () => simBridge?.setDayTime(simBridge.dayTime, simEls.dayCycle.checked));

  async function startSimulation() {
    if (!currentBuilder || !currentRenderer) return;
    simEls.status.textContent = 'Loading engine…';
    simEls.controls.style.display = '';
    try {
      const bridge = await SimBridge.create(currentBuilder, currentRegions, currentRenderer, () => currentCamera?.redraw(), simOrigin());
      // The structure may have been rebuilt or the toggle flipped while loading.
      if (!simEls.enable.checked || bridge.builder !== currentBuilder) { bridge.dispose(); return; }
      simBridge = bridge;
      if (selectedRegionName) selectRegion(null); // clicks now use blocks, not regions
      stopMergePick();
      // For headless drivers and the console, like window.mevRenderer.
      window.mevSim = simBridge;
      simBridge.setTps(Number(simEls.tps.value) || 20);
      simBridge.onStatus = st => { renderSimStatus(st); containerDialog?.refresh(); lecternDialog?.refresh(); };
      if (!playerInventory) {
        playerInventory = new PlayerInventory(simBridge.engine.itemList());
        playerInventory.onChange = () => { renderHotbar(); containerDialog?.refresh(); };
      }
      document.getElementById('sim-hotbar').hidden = false;
      renderHotbar();
      const { blockEntities, ticks, entities, unknown } = simBridge.loadInfo;
      const parts = [`Loaded ${blockEntities} block entities, ${ticks} pending ticks${entities ? `, ${entities} entities` : ''}.`];
      if (unknown.length) parts.push(`Unknown blocks (treated as air): ${unknown.map(([n]) => n.replace('minecraft:', '')).join(', ')}`);
      simEls.loadInfo.textContent = parts.join(' ');
      simBridge.status();
    } catch (e) {
      console.error('[sim] failed to start', e);
      simEls.status.textContent = `Simulation failed to start: ${e.message}`;
      simEls.enable.checked = false;
    }
  }

  // Reads the DOM directly: buildAndRender may call this before simEls exists.
  function stopSimulation() {
    containerDialog?.close();
    lecternDialog?.close();
    const hotbar = document.getElementById('sim-hotbar');
    if (hotbar) hotbar.hidden = true;
    clearSimCursor();
    simMouse = null;
    simBridge?.dispose();
    simBridge = null;
    window.mevSim = null;
    const enable = document.getElementById('sim-enable');
    if (enable) enable.checked = false;
    const controls = document.getElementById('sim-controls');
    if (controls) controls.style.display = 'none';
    const info = document.getElementById('sim-load-info');
    if (info) info.textContent = '';
  }

  function openContainerDialog(pos) {
    containerDialog ??= new ContainerDialog();
    const [x, y, z] = pos;
    containerDialog.open({
      view: () => simBridge?.getContainer(x, y, z) ?? null,
      setSlot: (i, stack) => simBridge?.setContainerSlot(x, y, z, i, stack),
      add: stack => simBridge?.addToContainer(x, y, z, stack) ?? stack.count,
      clear: () => simBridge?.clearContainer(x, y, z),
      toggleSlot: i => simBridge?.toggleContainerSlot(x, y, z, i),
      label: `${x} ${y} ${z}`,
    }, itemCatalog, simBridge.engine.itemList(), playerInventory);
  }

  function openLecternDialog(pos) {
    lecternDialog ??= new LecternDialog();
    const [x, y, z] = pos;
    lecternDialog.open({
      view: () => simBridge?.getLectern(x, y, z) ?? null,
      setPage: page => simBridge?.setLecternPage(x, y, z, page),
      take: () => { const book = simBridge?.takeLecternBook(x, y, z); if (book) playerInventory?.add(book); },
      putBook: pages => simBridge?.putLecternBook(x, y, z, pages),
      label: `${x} ${y} ${z}`,
    });
  }

  function openInventory() {
    if (!simBridge || !playerInventory) return;
    containerDialog ??= new ContainerDialog();
    if (containerDialog.isOpen && containerDialog.target === playerInventory) { containerDialog.close(); return; }
    containerDialog.open(playerInventory, itemCatalog, simBridge.engine.itemList());
  }

  function hotbarIcon(id) {
    const entry = itemCatalog?.byId.get(id.replace('minecraft:', ''));
    const style = entry ? materialIconStyle({ atlasIndex: entry.i }, itemCatalog) : null;
    return `<span class="materials-icon${style ? '' : ' missing'}"${style ? ` style='${style}'` : ''}></span>`;
  }

  function renderHotbar() {
    if (!playerInventory) return;
    const slots = document.getElementById('sim-hotbar-slots');
    slots.innerHTML = playerInventory.slots.slice(0, 9).map((s, i) => `
      <button type="button" class="hotbar-slot${i === playerInventory.active ? ' active' : ''}" data-hotbar="${i}"
        title="${s ? esc(itemCatalog?.byId.get(s.id.replace('minecraft:', ''))?.d ?? s.id) : 'empty'} (${i + 1})">
        ${s ? hotbarIcon(s.id) + (s.count > 1 ? `<span class="inv-count">${s.count}</span>` : '') : ''}
        <span class="hotbar-key">${i + 1}</span>
      </button>`).join('');
    const sel = playerInventory.slots[playerInventory.active];
    document.getElementById('sim-hotbar-name').textContent = sel
      ? (itemCatalog?.byId.get(sel.id.replace('minecraft:', ''))?.d ?? sel.id.replace('minecraft:', '')) : '';
  }

  document.getElementById('sim-hotbar-slots').addEventListener('click', e => {
    const b = e.target.closest('[data-hotbar]');
    if (b) playerInventory?.select(Number(b.dataset.hotbar));
  });

  // Left click breaks (simClick), right click uses / places, middle click picks the block.
  // outline boxes of the simulated block, so clicks reach blocks behind small ones
  const simOutline = (x, y, z) => simBridge?.outlineAt(x, y, z) ?? null;
  const faceDirection = n => SIM_DIRECTIONS.find(d => d.dx === n[0] && d.dy === n[1] && d.dz === n[2]);
  function simPick(e) {
    if (!simBridge || !currentCamera?.lastViewMatrix) return null;
    const view = currentRenderer.mainView;
    return pickBlockAt(canvas, e.clientX, e.clientY, currentCamera.lastViewMatrix, getActiveProjMatrix(),
      currentBuilder, currentRenderer.mesher.origin, view.lo, view.hi, simOutline);
  }
  // Entities under the cursor (item frames), when nearer than the block hit:
  // the ray in viewer coordinates, cut off at the block's hit point.
  function simEntityPick(clientX, clientY, viewMatrix, blockPick) {
    if (!simBridge || !viewMatrix) return null;
    const { origin: o, dir } = screenPointToRay(canvas, clientX, clientY, viewMatrix, getActiveProjMatrix());
    const mo = currentRenderer.mesher.origin;
    const origin = [o[0] + mo[0], o[1] + mo[1], o[2] + mo[2]];
    const maxT = blockPick ? Math.hypot(...blockPick.at.map((v, i) => v - origin[i])) : Infinity;
    return simBridge.pickEntity(origin, dir, maxT);
  }
  // ── Simulation cursor ─────────────────────────────────────────────────────
  // While simulating, the block under the mouse gets a dark outline of its
  // shape (what a left click breaks / a right click uses), and with a block
  // in hand a translucent ghost shows what a right click would place there
  // (Engine.previewPlacement: same rules as placing). Recomputed every frame,
  // so it follows the camera, the hotbar and blocks changing under it.
  var SIM_OUTLINE_COLOR = [0.05, 0.05, 0.05];
  var simMouse = null, simCursorFrame = 0, simOutlineMesh = null, simOutlineKey = null, simGhostKey = null; // var: stopSimulation (above) may run first
  const requestCursorRedraw = () => {
    if (!simCursorFrame) simCursorFrame = requestAnimationFrame(() => { simCursorFrame = 0; currentCamera?.redraw(); });
  };
  canvas.addEventListener('mousemove', e => {
    if (!simBridge) return;
    simMouse = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
    requestCursorRedraw();
  });
  canvas.addEventListener('mouseleave', () => {
    if (!simMouse) return;
    simMouse = null;
    requestCursorRedraw();
  });
  // Shift (sneak) changes what a right click does: refresh the ghost.
  for (const type of ['keydown', 'keyup']) {
    document.addEventListener(type, e => {
      if (e.key !== 'Shift' || !simMouse || simMouse.shift === (type === 'keydown')) return;
      simMouse.shift = type === 'keydown';
      requestCursorRedraw();
    });
  }
  function clearSimCursor(renderer = currentRenderer) {
    simOutlineMesh = null;
    simOutlineKey = simGhostKey = null;
    renderer?.setGhostBlocks?.([]);
  }
  // Picks the block under the mouse with `viewMatrix` (the frame being drawn)
  // and refreshes the outline mesh and the ghost block when they change.
  function updateSimCursor(renderer, viewMatrix) {
    let pick = null, ghost = null;
    if (simBridge && simMouse && viewMatrix) {
      const view = renderer.mainView;
      pick = pickBlockAt(canvas, simMouse.x, simMouse.y, viewMatrix, getActiveProjMatrix(),
        currentBuilder, renderer.mesher.origin, view.lo, view.hi, simOutline);
      if (pick && simEntityPick(simMouse.x, simMouse.y, viewMatrix, pick)) pick = null; // an item frame in front
      const item = pick && playerInventory?.selectedItem;
      if (item) {
        ghost = simBridge.previewPlacement(...pick.hit, faceDirection(pick.face), item, pick.dir, pick.at, { sneaking: simMouse.shift });
      }
    }
    // outline: the block's outline boxes, slightly enlarged (vanilla draws it 0.002 out)
    const boxes = pick ? simOutline(...pick.hit) : null;
    const outlineKey = pick ? `${pick.hit}` : null;
    if (outlineKey !== simOutlineKey || (pick && boxes !== simOutlineMesh?.boxes)) {
      simOutlineKey = outlineKey;
      simOutlineMesh = null;
      if (pick) {
        const [ox, oy, oz] = renderer.mesher.origin;
        const [x, y, z] = pick.hit;
        const list = boxes && boxes.length ? boxes : [0, 0, 0, 1, 1, 1];
        const e = 0.002;
        const mesh = new Mesh();
        for (let i = 0; i < list.length; i += 6) {
          mesh.addLineCube(
            x - ox + list[i] - e, y - oy + list[i + 1] - e, z - oz + list[i + 2] - e,
            x - ox + list[i + 3] + e, y - oy + list[i + 4] + e, z - oz + list[i + 5] + e, SIM_OUTLINE_COLOR);
        }
        simOutlineMesh = { mesh: mesh.rebuild(gl, { pos: true, color: true }), boxes };
      }
    }
    const ghostKey = ghost ? `${ghost.pos}|${ghost.p}` : null;
    if (ghostKey !== simGhostKey) {
      simGhostKey = ghostKey;
      renderer.setGhostBlocks(ghost ? [{ p: ghost.p, x: ghost.pos[0], y: ghost.pos[1], z: ghost.pos[2] }] : []);
    }
  }
  function drawSimCursor(renderer, viewMatrix) {
    if (!simBridge) return;
    updateSimCursor(renderer, viewMatrix);
    if (simOutlineMesh) {
      renderer.setShader(renderer.gridShaderProgram);
      renderer.prepareDraw(viewMatrix);
      renderer.drawMesh(simOutlineMesh.mesh, { pos: true, color: true });
    }
    renderer.drawGhost(viewMatrix);
  }

  // Right-click, in vanilla's order: the clicked block first (open a container,
  // flip a lever, ...), then the held item is placed. Shift+right-click with an
  // item skips the block (place against a lever or chest); with an empty hand
  // it still uses the block, like vanilla.
  canvas.addEventListener('contextmenu', e => {
    if (!simBridge) return;
    e.preventDefault();
    simUse(e);
  });
  function simUse(e) {
    const pick = simPick(e);
    // an item frame in front: it takes the held item, or turns its own
    const entity = simEntityPick(e.clientX, e.clientY, currentCamera?.lastViewMatrix, pick);
    if (entity) {
      const held = playerInventory?.slots[playerInventory.active];
      simBridge.interactEntity(entity.id, held ? { id: held.id, components: held.components ?? null } : null);
      return;
    }
    if (!pick) return;
    const hit = pick.hit, face = faceDirection(pick.face);
    const item = playerInventory?.selectedItem;
    const sneaking = e.shiftKey && !!item;
    if (!sneaking && simBridge.isContainer(...hit)) { openContainerDialog(hit); return; }
    if (!sneaking && simBridge.getLectern(...hit)) { openLecternDialog(hit); return; }
    if (item) simBridge.placeItem(...hit, face, item, pick.dir, pick.at, { sneaking, components: playerInventory.slots[playerInventory.active]?.components ?? null });
    else if (simBridge.isUsable(...hit)) simBridge.use(...hit, pick.dir, face, pick.at);
  }
  canvas.addEventListener('mousedown', e => { if (simBridge && e.button === 1) e.preventDefault(); }); // no autoscroll
  canvas.addEventListener('auxclick', e => {
    if (!simBridge || e.button !== 1) return;
    e.preventDefault();
    simPickItem(e);
  });
  function simPickItem(e) {
    const pick = simPick(e);
    const entity = simEntityPick(e.clientX, e.clientY, currentCamera?.lastViewMatrix, pick);
    const item = entity ? simBridge.entityPickResult(entity.id)?.id : pick && simBridge.itemForBlock(...pick.hit);
    if (item) playerInventory?.pick(item);
  }

  // Left click (without dragging) in the 3D view while simulating: break the
  // block, like creative mode.
  function simClick(clientX, clientY, viewMatrix) {
    const view = currentRenderer.mainView;
    const pick = pickBlockAt(canvas, clientX, clientY, viewMatrix, getActiveProjMatrix(),
      currentBuilder, currentRenderer.mesher.origin, view.lo, view.hi, simOutline);
    const entity = simEntityPick(clientX, clientY, viewMatrix, pick);
    if (entity) { simBridge.attackEntity(entity.id); return true; }
    if (!pick) return false;
    simBridge.destroy(...pick.hit, stack => playerInventory?.add(stack) ?? stack.count);
    return true;
  }

  simEls.enable.addEventListener('change', () => {
    if (simEls.enable.checked) startSimulation();
    else stopSimulation();
  });
  simEls.play.addEventListener('click', () => {
    if (!simBridge) return;
    simBridge.playing ? simBridge.pause() : simBridge.play();
  });
  simEls.step.addEventListener('click', () => { simBridge?.pause(); simBridge?.stepTick(); });
  simEls.micro.addEventListener('click', () => { simBridge?.pause(); simBridge?.stepMicro(); });
  simEls.tps.addEventListener('change', () => simBridge?.setTps(Number(simEls.tps.value) || 20));
  // Restart the simulation from the schematic's own blocks (the simulation
  // edits the builder in place, so the structure is rebuilt first).
  async function resetSimulation() {
    if (!simBridge) return;
    await rerenderCurrentRegions(); // buildAndRender stops the simulation
    simEls.enable.checked = true;
    await startSimulation();
  }
  simEls.reset.addEventListener('click', resetSimulation);
  // A new world position is a different (locational) world: restart.
  for (const input of simEls.origin) input.addEventListener('change', resetSimulation);
  document.addEventListener('keydown', e => {
    if (!simBridge) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key >= '1' && e.key <= '9') { e.preventDefault(); playerInventory?.select(Number(e.key) - 1); return; }
    if (e.key === 'e' || e.key === 'E') { e.preventDefault(); openInventory(); return; }
    if (e.key === 'p' || e.key === 'P') { e.preventDefault(); simEls.play.click(); }
    else if (e.key === '.') { e.preventDefault(); simEls.step.click(); }
    else if (e.key === ',') { e.preventDefault(); simEls.micro.click(); }
  });

  // ── Orthographic view toolbar ──────────────────────────────────────────────
  function canvasAspect() {
    return (canvas.clientWidth || canvas.width || 1) / (canvas.clientHeight || canvas.height || 1);
  }

  // Projection currently on screen, so click-picking unprojects correctly in
  // both perspective and orthographic mode.
  function getActiveProjMatrix() {
    if (currentCamera?.ortho) return currentCamera.getOrthoProjection(canvasAspect());
    return currentRenderer.projMatrix;
  }

  function updateViewToolbar() {
    const bar = document.getElementById('view-toolbar');
    if (!bar) return;
    const ortho = !!currentCamera?.ortho;
    const active = ortho ? matchViewPreset(currentCamera.xRotation, currentCamera.yRotation) : null;
    bar.querySelectorAll('button[data-view]').forEach(b =>
      b.classList.toggle('active', b.dataset.view === active));
    bar.querySelectorAll('button[data-projection]').forEach(b =>
      b.classList.toggle('active', (b.dataset.projection === 'orthographic') === ortho));
  }

  document.getElementById('view-toolbar')?.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn || !currentCamera) return;
    if (btn.dataset.projection) {
      currentCamera.ortho = btn.dataset.projection === 'orthographic';
      currentCamera.redraw();
      updateViewToolbar();
    } else if (btn.dataset.view && VIEW_PRESETS[btn.dataset.view]) {
      const p = VIEW_PRESETS[btn.dataset.view];
      currentCamera.ortho = true;
      // The camera is still at the old angle until the animation runs, so
      // highlight the clicked preset right away, then re-check at the end.
      updateViewToolbar();
      e.currentTarget.querySelectorAll('button[data-view]').forEach(b => b.classList.toggle('active', b === btn));
      currentCamera.animateTo(p.x, p.y, undefined, updateViewToolbar);
    }
    // Drop focus so Space/Shift (camera up/down) don't re-trigger the button.
    btn.blur();
  });

  document.getElementById('clear-button').addEventListener('click', () => {
    exitTutorial();
    tutorial.layer = null;
    currentCamera?.destroy();
    buildGeneration++; // abandon a build that is still decoding
    pendingReadySignal = false;
    progressDisplay.style.display = 'none';
    currentRenderer?.dispose?.();
    ghostView = null;
    gl?.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    currentStructure = currentRenderer = currentCamera = currentBuilder = null;
    originalBuffer = lastStackedNbt = null;
    originalNbt = null;
    currentRegionMeshes = [];
    selectedRegionName = null;
    selectionMesh = null;
    markerMeshes = [];
    stopMergePick();
    closeAutoDetect();
    sizeEditable = [];
    updateSelectionHud(null);
    clusters = [];
    activeCluster = 0;
    lastRoles = null;
    currentExtLink = null;
    currentActiveRoot = null;
    hasUnsavedRegionEdits = false;
    updateSaveEditsButton();
    closeCloneGui();
    stopSimulation();
    currentRegions = null;
    refreshSidebar();
    renderClusterList();
    updateManualStatus();
    clearConfigFromUrl();
    document.getElementById('enclosing-size-display').innerHTML = '';
    document.getElementById('slider-container').classList.remove('active');
    document.getElementById('file-input').value = '';
    loadedSourceName = '';
    document.getElementById('stack-count').value = 1;
    document.getElementById('cluster-gap').value = 0;
    document.getElementById('stack-add-cycles').checked = false;
    document.getElementById('version-controls').style.display = 'none';
    document.getElementById('version-override').value = '';
    document.getElementById('manual-status').textContent = '';
  });

  // Name of the loaded litematic: the uploaded file's name, or the last path
  // segment of the ?ext_link= URL. Empty string if neither is known.
  function getSourceFileName() {
    if (loadedSourceName) return loadedSourceName;
    const uploaded = document.getElementById('file-input').files[0]?.name;
    if (uploaded) return uploaded;
    if (!currentExtLink) return '';
    try {
      return decodeURIComponent(currentExtLink.split(/[?#]/)[0].split('/').pop() || '');
    } catch {
      return currentExtLink.split(/[?#]/)[0].split('/').pop() || '';
    }
  }

  // Source file name without its .litematic extension, for building download names.
  function getSourceBaseName() {
    return getSourceFileName().replace(/\.litematic$/i, '').trim() || 'structure';
  }

  document.getElementById('download-materials').addEventListener('click', () => {
    if (!currentBuilder) return alert("No structure loaded!");
    const { name, author } = readMeta();
    const b = currentBuilder.getActualBounds();
    const fileName = getSourceFileName();
    openMaterialsDialog(currentBuilder, {
      name,
      author,
      fileName,
      size: [b.maxX - b.minX + 1, b.maxY - b.minY + 1, b.maxZ - b.minZ + 1],
    });
  });

  // Warm the item catalog in the background so icons are ready on first open.
  loadItemCatalog().then(catalog => {
    itemCatalog = catalog;
    renderLayerMaterials(); // upgrade the layer card to icons if it's open
  });

  document.getElementById('toggle-grid').addEventListener('change', (e) => {
    showGrid = e.target.checked;
    currentCamera?.redraw(); // force re-render
  });

  document.getElementById('toggle-region-boxes').addEventListener('change', (e) => {
    showRegionBoxes = e.target.checked;
    currentCamera?.redraw(); // force re-render
  });

  // Region click-selection: off by default. Turning it off drops the current
  // selection; opening "Edit regions" or clicking the stacking "Selected" box
  // turns it on, since both are used by clicking regions.
  const regionSelectToggle = document.getElementById('toggle-region-select');
  function setRegionSelect(on) {
    if (regionSelectToggle.checked === on) return;
    regionSelectToggle.checked = on;
    regionSelectToggle.dispatchEvent(new Event('change'));
  }
  regionSelectToggle.addEventListener('change', () => {
    if (!regionSelectToggle.checked && selectedRegionName) selectRegion(null);
    else updateManualStatus();
  });
  document.getElementById('region-edit-controls').addEventListener('toggle', e => {
    if (e.currentTarget.open) setRegionSelect(true);
  });
  document.getElementById('manual-selected').addEventListener('click', () => setRegionSelect(true));

  document.getElementById('toggle-cluster-highlight').addEventListener('change', (e) => {
    showClusterHighlight = e.target.checked;
    currentCamera?.redraw(); // force re-render
  });

  document.getElementById('download-litematic').addEventListener('click', () => {
    // The viewer cannot edit, so it hands out the file exactly as it came.
    if (uiMode === 'viewer' && originalBuffer) {
      saveFile(new Blob([originalBuffer]), `${getSourceBaseName()}.litematic`);
      return;
    }

    // Stacking produces its own dedicated NbtFile in
    // lastStackedNbt — prefer that when present. Otherwise, fall back to
    // whatever's actually on screen (the original load, or any moves/
    // deletes/clones applied to it) by wrapping currentActiveRoot in a
    // fresh NbtFile using the original upload's file settings, the same
    // way saveRegionEditsAsOriginal() does.
    const nbtToDownload = lastStackedNbt ?? (currentActiveRoot && originalNbt
      ? new deepslate.NbtFile(
          originalNbt.name, currentActiveRoot, originalNbt.compression,
          originalNbt.littleEndian, originalNbt.bedrockHeader
        )
      : null);

    if (!nbtToDownload) return alert("Load a litematic first!");

    const base = getSourceBaseName();

    if (!lastStackedNbt) {
      downloadLitematic(nbtToDownload, `${base}_edited.litematic`);
      return;
    }

    // Only the saved file is joined; on screen the Steps stay separate regions.
    let stacked = nbtToDownload;
    if (document.getElementById('merge-stacked-regions').checked) {
      try {
        stacked = mergeStackedRegions(nbtToDownload, lastStepGroups);
      } catch (err) {
        console.error(err);
        alert('Could not merge the stacked regions; saving them separately.');
      }
    }

    const gap = readClusterGap();
    downloadLitematic(stacked, `${base}_stack${readCycles()}x${gap ? `_gap${gap}` : ''}.litematic`);
  });

  // ── Loading and joining litematics ───────────────────────────────────────
  const stripExt = n => n.replace(/\.litematic$/i, '');

  /** Reads and parses the files: [{ nbt, name }] (name without the extension). */
  async function readLitematics(fileList) {
    const out = [];
    for (const file of fileList) {
      progressDisplay.textContent = `Reading ${file.name}...`;
      const buffer = await file.arrayBuffer();
      try {
        out.push({ nbt: deepslate.NbtFile.read(new Uint8Array(buffer)), name: stripExt(file.name) });
      } catch (err) {
        console.error(err);
        alert(`Could not read ${file.name}: ${err.message}`);
      }
    }
    return out;
  }

  /**
   * Joins parsed litematics into one (the first is the base, the others go
   * next to it along +X) and returns the written bytes, or null on failure.
   */
  function joinLitematics(parsed) {
    progressDisplay.textContent = `Joining ${parsed.length} litematics...`;
    try {
      const { nbt, warnings } = mergeLitematics(parsed, { gap: 1 });
      if (warnings.length) alert(warnings.join('\n'));
      const bytes = nbt.write();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    } catch (err) {
      console.error(err);
      alert(`Could not join the litematics: ${err.message}`);
      return null;
    }
  }

  // "Add litematic": the new files' regions join the loaded litematic (with
  // any unsaved region moves), placed next to it; the result becomes the new
  // original, like "Save Region Edits". With nothing loaded it is a normal load.
  document.getElementById('add-litematic').addEventListener('click', () => document.getElementById('add-file-input').click());
  document.getElementById('add-file-input').addEventListener('change', async e => {
    const fileList = [...e.target.files];
    e.target.value = '';
    if (!fileList.length) return;
    if (!originalBuffer) {
      const dt = new DataTransfer();
      for (const f of fileList) dt.items.add(f);
      const input = document.getElementById('file-input');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
      return;
    }
    progressDisplay.style.display = 'block';
    const added = await readLitematics(fileList);
    if (!added.length) { progressDisplay.style.display = 'none'; return; }
    const baseNbt = hasUnsavedRegionEdits && !lastStackedNbt && currentActiveRoot
      ? new deepslate.NbtFile(originalNbt.name, currentActiveRoot, originalNbt.compression, originalNbt.littleEndian, originalNbt.bedrockHeader)
      : deepslate.NbtFile.read(new Uint8Array(originalBuffer));
    const buffer = joinLitematics([{ nbt: baseNbt, name: stripExt(getSourceFileName()) || 'structure' }, ...added]);
    if (!buffer) { progressDisplay.style.display = 'none'; return; }
    originalBuffer = buffer;
    originalNbt = deepslate.NbtFile.read(new Uint8Array(originalBuffer));
    loadedSourceName = [stripExt(getSourceFileName()) || 'structure', ...added.map(a => a.name)].join('+') + '.litematic';

    hasUnsavedRegionEdits = false;
    updateSaveEditsButton();
    selectedRegionName = null;
    selectionMesh = null;
    updateSelectionHud(null);
    currentExtLink = null; // the joined file no longer matches the original source URL
    clearConfigFromUrl();
    syncVersionInput(originalNbt);
    updateManualStatus();
    if (hasStackableCluster()) await applyManualStack();
    else await renderStructure(originalNbt);
  });

  document.getElementById('file-input').addEventListener('change', async e => {
    const fileList = [...e.target.files];
    if (!fileList.length) return;

    progressDisplay.style.display = 'block';
    progressDisplay.textContent = 'Reading file...';
    if (fileList.length === 1) {
      originalBuffer = await fileList[0].arrayBuffer();
      loadedSourceName = fileList[0].name;
    } else {
      // Several files: joined into one litematic with all their regions.
      const parsed = await readLitematics(fileList);
      if (!parsed.length) { progressDisplay.style.display = 'none'; return; }
      const buffer = parsed.length > 1 ? joinLitematics(parsed) : await fileList[0].arrayBuffer();
      if (!buffer) { progressDisplay.style.display = 'none'; return; }
      originalBuffer = buffer;
      loadedSourceName = parsed.map(p => p.name).join('+') + '.litematic';
    }

    progressDisplay.textContent = 'Parsing NBT...';
    const nbt = deepslate.NbtFile.read(new Uint8Array(originalBuffer));
    originalNbt = nbt;
    syncVersionInput(nbt); // ← add this
    currentExtLink = null; // manually-uploaded files have no shareable source URL
    updateManualStatus();
    hasUnsavedRegionEdits = false;
    updateSaveEditsButton();

    // If the URL already carries a manual stacking `config` (e.g. the page
    // was opened via a shared link but the litematic itself had to be
    // uploaded manually), restore and apply it onto this file too.
    if (await restoreManualConfigFromUrl()) return;

    await renderStructure(nbt);
  });

  // ── Auto-load from URL param if present ───────────────────────────────────
  try {
    await loadFromExtLink();
  } finally {
    // If it failed, this brings back the drop area to add the file by hand.
    extLinkPending = false;
    refreshSidebar();
  }
}

init();