// Alpline viewer: the two flat map styles, drawn on a plain 2D canvas instead of the 3D terrain (design "Map styles",
// chosen by the owner after the field test of 29 Nov 2026). The laptop there had integrated graphics: the 3D view with
// its photo cost a lot of power and frame rate for what a pilot reads at a glance.
//   A  Tactical  black ground, white contours every 10 m (every 50 m thicker), green where the video reaches, magenta
//                where the terrain hides the drone, amber dashed no-fly zones, cyan flight, yellow drone
//   B  Sunlight  black on white for a screen in the sun; hidden ground hatched, so it reads without colour
// Both show the range rings, a scale, north, a coordinate grid, contour heights, summits, buildings, and roads and
// paths in a warm colour (no legend, as on a paper map). Around the area the coarse surroundings (surround.f32) are
// drawn in fainter lines, so moving the map never ends on an empty slab, and the map cannot be moved past them. Labels are placed one by one and a label that would cover another is left out.
// While a flat style is on, the 3D view is not drawn at all.
// Local coordinates as everywhere in the viewer: x east, y north, metres from the grid's south-west corner.
import { gridName } from '../core/geo.js';
import { TERRAIN_ENC, readTerrain } from './terrain_codec.js';

import { fmtDist as fmtDistLong } from '../core/format.js';
const fmtDist = (m) => fmtDistLong(m, { trim: true });
const MONO = '"JetBrains Mono", Consolas, monospace';
/** 2567123 -> "2 567 123": grid coordinates as a map prints them */
export const fmtCoord = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export const STYLES = {
  A: { name: 'Tactical', ground: '#000000', around: '#0c0c0c', outside: '#1a1a1a', edge: '#8a8a8a', line: 'rgba(255,255,255,.26)',
    index: 'rgba(255,255,255,.72)', label: '#ffffff', aroundLine: 'rgba(255,255,255,.14)', aroundIndex: 'rgba(255,255,255,.38)',
    grid: 'rgba(120,200,255,.22)', shade: [255, 255, 255], shadeBase: 0.07, shadeGain: 0.42, shadeMax: 0.24,
    building: 'rgba(255,255,255,.30)', buildingEdge: 'rgba(255,255,255,.6)', corridor: '#ffffff', road: '#d9b98a', path: '#c9a878',
    reach: [0, 200, 83, 0.32], hidden: [255, 43, 214, 0.42], zone: '#ffb000', zoneFill: null, track: '#00e5ff', cmp: '#ffffff',
    drone: '#ffea00', droneEdge: '#000', text: '#ffffff', ring: 'rgba(255,255,255,.75)', pilot: '#ffffff' },
  B: { name: 'Sunlight', ground: '#ffffff', around: '#f2f2f2', outside: '#d9d9d9', edge: '#555555', line: 'rgba(0,0,0,.28)',
    index: 'rgba(0,0,0,.72)', label: '#000000', aroundLine: 'rgba(0,0,0,.14)', aroundIndex: 'rgba(0,0,0,.36)',
    grid: 'rgba(13,71,161,.25)', shade: [0, 0, 0], shadeBase: 0.03, shadeGain: -0.5, shadeMax: 0.3,
    building: 'rgba(0,0,0,.35)', buildingEdge: 'rgba(0,0,0,.7)', corridor: '#000000', road: '#8d3a12', path: '#8d3a12',
    reach: [27, 94, 32, 0.24], hidden: [123, 31, 162, 0.85], hatch: true, zone: '#000000', zoneFill: 'rgba(230,81,0,.18)', track: '#0d47a1',
    cmp: '#000000', drone: '#000000', droneEdge: '#ffffff', text: '#000000', ring: 'rgba(0,0,0,.75)', pilot: '#000000' },
};

/** Contour segments of a height grid (marching squares), every `step` metres; every `index`-th level apart.
 *  `marks` holds a few places on the index lines to print their height: [x, y, angle, level] in grid cells. */
export function contourSegments(h, cols, rows, step, index = 5, markEvery = 9) {
  const thin = [], thick = [], marks = [];
  let n = 0;
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const i = r * cols + c, a = h[i], b = h[i + 1], d = h[i + cols], e = h[i + cols + 1];
    if (!(isFinite(a) && isFinite(b) && isFinite(d) && isFinite(e))) continue;
    const lo = Math.min(a, b, d, e), hi = Math.max(a, b, d, e);
    for (let lv = Math.ceil(lo / step) * step; lv <= hi; lv += step) {
      if (lv === lo && lv === hi) continue;
      // crossings on the four edges of the cell: top (a-b), right (b-e), bottom (d-e), left (a-d)
      const pts = [];
      const cut = (v0, v1, x0, y0, x1, y1) => {
        if ((v0 < lv) === (v1 < lv)) return;
        const f = (lv - v0) / (v1 - v0); pts.push(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f);
      };
      cut(a, b, c, r, c + 1, r); cut(b, e, c + 1, r, c + 1, r + 1); cut(d, e, c, r + 1, c + 1, r + 1); cut(a, d, c, r, c, r + 1);
      const isIndex = Math.round(lv / step) % index === 0, out = isIndex ? thick : thin;
      for (let k = 0; k + 3 < pts.length; k += 4) {
        out.push(pts[k], pts[k + 1], pts[k + 2], pts[k + 3]);
        if (isIndex && n++ % markEvery === 0) {
          marks.push((pts[k] + pts[k + 2]) / 2, (pts[k + 1] + pts[k + 3]) / 2, Math.atan2(pts[k + 3] - pts[k + 1], pts[k + 2] - pts[k]), lv);
        }
      }
    }
  }
  return { thin, thick, marks };
}

/** Smooth a height grid in place of the trees and the 0.5 m noise: `passes` box blurs of `radius` cells. */
export function smoothGrid(h, cols, rows, radius = 1, passes = 2) {
  let a = Float32Array.from(h), b = new Float32Array(h.length);
  for (let p = 0; p < passes; p++) for (const [n, m, step, stride] of [[cols, rows, 1, cols], [rows, cols, cols, 1]]) {
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {     // along rows, then along columns
      let sum = 0, cnt = 0;
      for (let d = -radius; d <= radius; d++) {
        const ii = i + d; if (ii < 0 || ii >= n) continue;
        const v = a[j * stride + ii * step]; if (isFinite(v)) { sum += v; cnt++; }
      }
      b[j * stride + i * step] = cnt ? sum / cnt : a[j * stride + i * step];
    }
    [a, b] = [b, a];
  }
  return a;
}

/** How steep the place is: the `q` share of its cells are gentler than this (metres up per metre across). */
export function steepness(h, cols, rows, cell, q = 0.9) {
  const out = [];
  for (let r = 1; r < rows - 1; r += 2) for (let c = 1; c < cols - 1; c += 2) {
    const i = r * cols + c, gx = (h[i + 1] - h[i - 1]) / (2 * cell), gy = (h[i + cols] - h[i - cols]) / (2 * cell);
    if (isFinite(gx) && isFinite(gy)) out.push(Math.hypot(gx, gy));
  }
  if (!out.length) return 0;
  out.sort((x, y) => x - y);
  return out[Math.min(out.length - 1, Math.floor(out.length * q))];
}

/** The contour interval for a zoom (`k` pixels a metre): lines at least `gap` pixels apart on the steep slopes,
 *  10 m when there is room. The index lines are every fifth: 50, 100, 250, 500 m. */
export const INTERVALS = [10, 20, 50, 100, 200];
export function contourInterval(slope, k, gap = 9) {
  const need = (gap * slope) / Math.max(k, 1e-6);
  return INTERVALS.find((v) => v >= need) || INTERVALS.at(-1);
}

/** Light on each cell from the north-west, 45 degrees up: 1 facing the light, 0 turned away; flat ground 0.71. */
export function hillshade(h, cols, rows, cell) {
  const out = new Float32Array(cols * rows), zen = Math.PI / 4, az = (315 * Math.PI) / 180;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const at = (rr, cc) => h[Math.min(rows - 1, Math.max(0, rr)) * cols + Math.min(cols - 1, Math.max(0, cc))];
    const dzdx = (at(r, c + 1) - at(r, c - 1)) / (2 * cell), dzdy = (at(r - 1, c) - at(r + 1, c)) / (2 * cell);   // y north
    const slope = Math.atan(Math.hypot(dzdx, dzdy)), aspect = Math.atan2(-dzdx, -dzdy);    // the way the slope faces
    const v = Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(az - aspect);
    out[r * cols + c] = isFinite(v) ? Math.max(0, v) : Math.cos(zen);
  }
  return out;
}

/** Summits: cells higher than everything within `radius` cells, standing at least `rise` m above that ring's lowest
 *  point, highest first, at most `count`. Returns [col, row, height] triples. */
export function spotHeights(h, cols, rows, radius = 12, rise = 25, count = 14) {
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const z = h[r * cols + c];
    if (!isFinite(z)) continue;
    let top = true, low = z;
    for (let dr = -radius; dr <= radius && top; dr++) {
      const rr = r + dr; if (rr < 0 || rr >= rows) { top = false; break; }      // not at the edge: may rise beyond it
      for (let dc = -radius; dc <= radius; dc++) {
        const cc = c + dc; if (cc < 0 || cc >= cols) { top = false; break; }
        if (!dr && !dc) continue;
        const v = h[rr * cols + cc];
        if (v > z || (v === z && (dr < 0 || (dr === 0 && dc < 0)))) { top = false; break; }  // a flat top counts once
        if (v < low) low = v;
      }
    }
    if (top && z - low >= rise) out.push([c, r, z]);
  }
  return out.sort((p, q) => q[2] - p[2]).slice(0, count);
}

/** Put a label's box [x, y, w, h] on the map unless it covers one already there; true when placed. */
export function placeLabel(taken, box) {
  const [x, y, w, h] = box;
  for (const [a, b, c, d] of taken) if (x < a + c && a < x + w && y < b + d && b < y + h) return false;
  taken.push(box);
  return true;
}

/** Keep the screen on the map: at most a thin margin (`slack` of the screen) past its edge, the map in the middle
 *  when it is smaller than the screen, and the zoom no wider than the whole of it. */
export function clampView(view, ext, w, h, slack = 0.08) {
  const kMin = Math.min(w / (ext.x1 - ext.x0), h / (ext.y1 - ext.y0)) * 0.8;
  const k = Math.max(view.k, kMin);
  const keep = (c, lo, hi, px) => {
    const half = px / 2 / k, pad = (px * slack) / k;
    return hi - lo + 2 * pad <= 2 * half ? (lo + hi) / 2 : Math.min(Math.max(c, lo + half - pad), hi - half + pad);
  };
  return { k, cx: keep(view.cx, ext.x0, ext.x1, w), cy: keep(view.cy, ext.y0, ext.y1, h) };
}

/** A round step for distance rings so that a few of them fit the view: 50 m, 100, 250, 500, 1 km, 2, 5. */
export function ringStep(spanM) {
  const steps = [50, 100, 250, 500, 1000, 2000, 5000, 10000];
  return steps.find((s) => spanM / s <= 8) || steps.at(-1);
}

export function createFlatMap({ S, $, demHeight, isActive }) {
  const box = document.createElement('div');
  box.id = 'flat'; box.hidden = true;
  box.innerHTML = '<canvas class="flatShade" aria-hidden="true"></canvas><canvas class="flatShade" aria-hidden="true"></canvas>'
    + '<canvas class="flatBase" aria-hidden="true"></canvas><canvas class="flatTop" aria-label="Flat map of the area" role="img"></canvas>'
    + '<div id="flatLegend" class="flatLegend"></div><div class="flatXY" hidden></div>';
  $('view').appendChild(box);
  const baseCv = box.querySelector('.flatBase'), cv = box.querySelector('.flatTop'), g = cv.getContext('2d');
  const [aroundCv, areaCv] = box.querySelectorAll('.flatShade');
  const xy = box.querySelector('.flatXY');
  const st = { style: null, cx: 0, cy: 0, k: 1, fitted: false, dirty: true, sig: '', cont: null, cov: null, covKey: '', hatch: null,
    around: null, houses: null, roads: null, peaks: null, bare: null, contLv: null, aroundLv: null, scene: 0 };

  // ---------------------------------------------------------------- the data drawn once per scene
  // grid cells (col, row from the north edge) of a height grid -> local metres, as Path2D for the thin and index lines
  function contourPaths(h, cols, rows, step, X, Y) {
    const seg = contourSegments(h, cols, rows, step, 5), toPath = (arr) => {
      const p = new Path2D();
      for (let i = 0; i < arr.length; i += 4) { p.moveTo(X(arr[i]), Y(arr[i + 1])); p.lineTo(X(arr[i + 2]), Y(arr[i + 3])); }
      return p;
    };
    const marks = [];
    for (let i = 0; i < seg.marks.length; i += 4) {
      // rows run south like the screen's y, so the angle in cells is already the angle on screen
      marks.push([X(seg.marks[i]), Y(seg.marks[i + 1]), seg.marks[i + 2], seg.marks[i + 3]]);
    }
    return { thin: toPath(seg.thin), thick: toPath(seg.thick), marks, step };
  }
  // A height grid made readable: smoothed (trees and the 0.5 m noise made the lines jagged), its steepness, contours
  // per interval made the first time a zoom needs them, and its relief shading per style.
  function relief(raw, cols, rows, cell, X, Y, box, minInterval = 10) {
    const h = smoothGrid(raw, cols, rows, Math.min(3, Math.max(1, Math.round(8 / cell))), 2);
    const rel = { h, cols, rows, cell, X, Y, box, minInterval, slope: steepness(h, cols, rows, cell), levels: new Map(), shades: {} };
    rel.at = (k) => {
      const v = Math.max(minInterval, contourInterval(rel.slope, k));
      if (!rel.levels.has(v)) rel.levels.set(v, contourPaths(h, cols, rows, v, X, Y));
      return rel.levels.get(v);
    };
    // the shading mixed into the ground colour already: one opaque picture instead of a fill and a see-through
    // picture on top, each over the whole screen (at 1920 x 1080 those passes were most of a second)
    rel.shade = (style, ground) => {
      const key = `${style}|${ground}`;
      if (rel.shades[key]) return rel.shades[key];
      const sty = STYLES[style], light = hillshade(h, cols, rows, cell), img = new ImageData(cols, rows);
      const bg = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16));
      for (let i = 0; i < light.length; i++) {
        const a = Math.min(sty.shadeMax, Math.max(0, sty.shadeBase + sty.shadeGain * (light[i] - Math.SQRT1_2)));
        img.data.set([0, 1, 2].map((j) => Math.round(bg[j] + (sty.shade[j] - bg[j]) * a)).concat(255), i * 4);
      }
      const c = document.createElement('canvas'); c.width = cols; c.height = rows; c.getContext('2d').putImageData(img, 0, 0);
      return (rel.shades[key] = c);
    };
    return rel;
  }
  // the area: from the bare ground when the scene has it (the surface model draws every tree into the lines)
  function contours() {
    if (st.cont || !S.dem || !S.view) return st.cont;
    const src = st.bare || { dem: S.dem, cols: S.view.cols, rows: S.view.rows, res: S.view.res };
    const f = Math.max(1, Math.ceil(Math.max(src.cols, src.rows) / 500));
    const cols = Math.floor((src.cols - 1) / f) + 1, rows = Math.floor((src.rows - 1) / f) + 1, h = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) h[r * cols + c] = src.dem[r * f * src.cols + c * f];
    const cell = src.res * f, X = (c) => (c + 0.5) * cell, Y = (r) => S.H - (r + 0.5) * cell;
    st.cont = relief(h, cols, rows, cell, X, Y, { x0: 0, y0: 0, x1: S.W, y1: S.H });
    // the few summits that stand out, well apart: within 400 m nothing higher, at least 40 m above their surroundings
    st.peaks = spotHeights(st.cont.h, cols, rows, Math.max(4, Math.round(400 / cell)), 40, 6).map(([c, r, z]) => [X(c), Y(r), z]);
    return st.cont;
  }
  async function loadBare(id) {
    const d = S.meta?.terrain_dtm;
    if (!d?.grid || S.view?.which === 'dtm') return;                       // none, or the one loaded already
    try {
      const step = Math.max(1, Math.ceil(Math.max(d.grid.cols, d.grid.rows) / 500));
      const r = await fetch(`/api/terrain?scene=${encodeURIComponent(S.meta.name)}&which=dtm&step=${step}&enc=${TERRAIN_ENC}`);
      if (!r.ok || !r.headers.get('X-Cols')) return;
      const cols = +r.headers.get('X-Cols'), rows = +r.headers.get('X-Rows'), dem = await readTerrain(r, cols);
      if (id !== st.scene) return;
      st.bare = { dem, cols, rows, res: d.grid.res * step }; st.cont = null; st.peaks = null; st.baseDirty = true; st.dirty = true;
    } catch { /* the loaded terrain, smoothed */ }
  }

  // the coarse ring of heights around the area (the 3D view's surroundings): contours only, fainter, every 50 m
  async function loadAround(id) {
    const m = S.meta?.surround, main = S.meta?.grid;
    if (!m?.file || !main) return;
    try {
      const r = await fetch(S.base + m.file);
      if (!r.ok) return;
      const full = new Float32Array(await r.arrayBuffer()), sg = m.grid;
      if (id !== st.scene || full.length < sg.cols * sg.rows) return;
      const f = Math.max(1, Math.ceil(Math.max(sg.cols, sg.rows) / 400));
      const cols = Math.floor((sg.cols - 1) / f) + 1, rows = Math.floor((sg.rows - 1) / f) + 1, h = new Float32Array(cols * rows);
      for (let rr = 0; rr < rows; rr++) for (let c = 0; c < cols; c++) h[rr * cols + c] = full[rr * f * sg.cols + c * f];
      const X = (c) => sg.min_e + (c * f + 0.5) * sg.res - main.min_e, Y = (rr) => sg.max_n - (rr * f + 0.5) * sg.res - main.min_n;
      const box = { x0: sg.min_e - main.min_e, y0: sg.min_n - main.min_n, x1: sg.max_e - main.min_e, y1: sg.max_n - main.min_n };
      st.around = { ...relief(h, cols, rows, sg.res * f, X, Y, box, 20), ...box };
      st.dirty = true; st.baseDirty = true;
    } catch { /* the area alone, as before */ }
  }

  // building footprints (OpenStreetMap, as in the 3D view)
  async function loadHouses(id) {
    const m = S.meta?.buildings;
    if (!m?.file) return;
    try {
      const data = await (await fetch(S.base + m.file)).json();
      if (id !== st.scene) return;
      const p = new Path2D();
      for (const b of data.items || []) {
        if (!b.p || b.p.length < 3) continue;
        b.p.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath();
      }
      st.houses = p; st.dirty = true; st.baseDirty = true;
    } catch { /* no buildings on the map */ }
  }

  // roads and paths (OpenStreetMap, no legend: they read as on any paper map). The server keeps them in the scene, and
  // fetches them once for a scene built before they existed.
  async function loadRoads(id) {
    const name = S.meta?.name; if (!name) return;
    let data = null;
    try { const r = await fetch(`/api/roads?scene=${encodeURIComponent(name)}`); if (r.ok) data = await r.json(); } catch { /* below */ }
    if (!data?.items?.length) { try { const r = await fetch(S.base + 'roads.json'); if (r.ok) data = await r.json(); } catch { /* none */ } }
    if (id !== st.scene || !data?.items?.length) return;
    const paths = { major: new Path2D(), road: new Path2D(), track: new Path2D(), path: new Path2D() };
    for (const it of data.items) {
      const p = paths[it.k]; if (!p || !it.p || it.p.length < 2) continue;
      it.p.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    }
    st.roads = paths; st.dirty = true; st.baseDirty = true;
  }

  // where the video reaches at the chosen height (green), where the terrain hides it (magenta), within the range
  function coverage(style) {
    const link = S.meta.links[S.meta.primary_link], range = link?.range_m || 0, agl = +$('losAgl')?.value || 30;
    const key = [style, range, agl, !!S.vol, S.terrainMat?.uniforms.uLos.value?.uuid].join('|');
    if (st.cov && st.covKey === key) return st.cov;
    const N = 260, M = Math.max(1, Math.round((N * S.H) / S.W)), P = S.meta.pilot;
    const img = new ImageData(N, M), sty = STYLES[style];
    let pix = null;                                         // scenes without the 3D volumes: the shadow layer's picture
    if (!S.vol?.ceilAt) {
      const im = S.terrainMat?.uniforms.uLos.value?.image;
      if (im && (im.width || im.naturalWidth)) {
        const c2 = document.createElement('canvas'); c2.width = N; c2.height = M;
        const g2 = c2.getContext('2d'); g2.drawImage(im, 0, 0, N, M); pix = g2.getImageData(0, 0, N, M).data;
      }
    }
    const hide = new Uint8Array(N * M);
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N) * S.W, y = S.H - ((j + 0.5) / M) * S.H, k = j * N + i;
      if (Math.hypot(x - P.x, y - P.y) > range) continue;
      let hidden;
      if (S.vol?.ceilAt) { const c = S.vol.ceilAt('los', x, y); if (c == null) continue; hidden = c > agl; }
      else if (pix) hidden = pix[k * 4 + 3] > 40;
      else continue;
      const col = hidden ? sty.hidden : sty.reach;
      if (hidden) hide[k] = 1;
      if (hidden && sty.hatch) continue;                  // B: hatched below, not filled
      img.data.set([col[0], col[1], col[2], Math.round(col[3] * 255)], k * 4);
    }
    const c = document.createElement('canvas'); c.width = N; c.height = M; c.getContext('2d').putImageData(img, 0, 0);
    let hatch = null;
    if (sty.hatch) {                                       // hidden ground as diagonal hatching, at 4x for sharp lines
      hatch = document.createElement('canvas'); hatch.width = N * 4; hatch.height = M * 4;
      const h = hatch.getContext('2d'), mask = new ImageData(N, M);
      for (let k = 0; k < N * M; k++) if (hide[k]) mask.data.set([0, 0, 0, 255], k * 4);
      const mc = document.createElement('canvas'); mc.width = N; mc.height = M; mc.getContext('2d').putImageData(mask, 0, 0);
      h.strokeStyle = `rgb(${sty.hidden.slice(0, 3).join(',')})`; h.lineWidth = 3;
      for (let d = -hatch.height; d < hatch.width; d += 9) { h.beginPath(); h.moveTo(d, hatch.height); h.lineTo(d + hatch.height, 0); h.stroke(); }
      h.globalCompositeOperation = 'destination-in'; h.imageSmoothingEnabled = false; h.drawImage(mc, 0, 0, hatch.width, hatch.height);
    }
    st.cov = { img: c, hatch }; st.covKey = key;
    return st.cov;
  }

  // ---------------------------------------------------------------- view
  const size = () => ({ w: box.clientWidth || 1, h: box.clientHeight || 1 });
  // how far the map goes: the surroundings when the scene has them, else the area
  const extent = () => st.around || { x0: 0, y0: 0, x1: S.W, y1: S.H };
  const keepOnMap = () => { const { w, h } = size(), v = clampView(st, extent(), w, h); st.k = v.k; st.cx = v.cx; st.cy = v.cy; };
  // a fit asked while the map is hidden (3D style, or a layout not drawn yet) waits until it can be measured
  const later = (what) => {
    st.lastFit = what; st.moved = false;
    if (box.hidden || !box.clientWidth) { st.pending = what; return true; }
    st.pending = null; return false;
  };
  // the part of the map not under the phone's bottom sheet: a fit centres there
  const seen = () => {
    const { h } = size(), pb = $('panel')?.getBoundingClientRect(), top = box.getBoundingClientRect().top;
    const sheet = pb && pb.left < 10 && pb.top > top + 80 && pb.width > box.clientWidth * 0.9 ? Math.max(120, pb.top - top) : h;
    return Math.min(h, sheet);
  };
  const place = (cx, cy, k) => { st.k = k; st.cx = cx; st.cy = cy - (size().h - seen()) / (2 * k); st.fitted = true; st.dirty = true; };
  function fit() {
    if (later('area')) return;
    const { w } = size(), h = seen();
    place(S.W / 2, S.H / 2, Math.min(w / S.W, h / S.H) * 0.94);
  }
  // a flight: the view takes in the whole flight and the pilot (never closer than 600 m across)
  function fitTrack() {
    const tr = S.track; if (!tr?.n) return;
    if (later('track')) return;
    const { w } = size(), h = seen(), P = S.meta.pilot;
    let x0 = P.x, x1 = P.x, y0 = P.y, y1 = P.y;
    for (let i = 0; i < tr.n; i++) { x0 = Math.min(x0, tr.x[i]); x1 = Math.max(x1, tr.x[i]); y0 = Math.min(y0, tr.y[i]); y1 = Math.max(y1, tr.y[i]); }
    const span = Math.max(x1 - x0, y1 - y0, 600) * 1.25;
    place((x0 + x1) / 2, (y0 + y1) / 2, Math.min(w, h) / span);
  }
  // flying: the pilot in the middle, about 2 km across (the whole area when it is smaller)
  function fitPilot() {
    if (later('pilot')) return;
    const { w } = size(), h = seen(), P = S.meta.pilot, span = Math.min(2000, Math.max(S.W, S.H));
    place(P.x, P.y, Math.min(w, h) / span);
  }
  const sx = (x) => (x - st.cx) * st.k + size().w / 2, sy = (y) => size().h / 2 - (y - st.cy) * st.k;
  const lx = (px) => (px - size().w / 2) / st.k + st.cx, ly = (py) => st.cy - (py - size().h / 2) / st.k;
  const inArea = (x, y) => x >= 0 && y >= 0 && x <= S.W && y <= S.H;

  function dronePos() {
    const live = document.body.classList.contains('live-on') && S.live?.dronePos?.();
    if (live) return { x: live.x + S.W / 2, y: -live.z + S.H / 2, hd: null };
    const tr = S.track; if (!tr || S.idx == null) return null;
    const i = S.idx, hd = tr.vx && Math.hypot(tr.vx[i], tr.vy[i]) > 0.5 ? Math.atan2(tr.vx[i], tr.vy[i]) : null;
    return { x: tr.x[i], y: tr.y[i], hd };
  }

  // The still layers (ground, contours, buildings, zones, flights) cost tens of milliseconds to draw: they are drawn
  // once into a picture half as wide again as the screen, centred where the view was. Moving the map within that margin,
  // the mouse readout and the drone only copy the picture and draw the light things on top; a zoom shows the old
  // picture scaled until the wheel rests, then draws it again sharp, with the contour interval that zoom needs.
  const BASE_MARGIN = 0.25;                                // of the screen, on each side
  const BASE_DPR = 1.25;                                   // the still picture's sharpness at most: labels on top stay sharp
  function zoneList() {
    return $('zonesOn')?.checked && S.zones ? S.zones.zones.filter((z) => $('zonesInactive')?.checked || isActive(z)) : [];
  }
  function base(w, h, dpr) {
    const sty = STYLES[st.style], BW = Math.round(w * (1 + 2 * BASE_MARGIN)), BH = Math.round(h * (1 + 2 * BASE_MARGIN));
    const c = baseCv;
    if (c.width !== Math.round(BW * dpr) || c.height !== Math.round(BH * dpr)) { c.width = Math.round(BW * dpr); c.height = Math.round(BH * dpr); }
    const g = c.getContext('2d'), k = st.k;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);                  // outside the map: the box's own colour shows through
    g.setTransform(dpr * k, 0, 0, -dpr * k, dpr * (BW / 2 - st.cx * k), dpr * (BH / 2 + st.cy * k));
    g.lineJoin = 'round';
    // the surroundings first, fainter: coarse heights, no signal data there
    const ar = st.around;
    if (ar) {
      const lv = ar.at(k);
      g.strokeStyle = sty.aroundLine; g.lineWidth = 1 / k; g.stroke(lv.thin);
      g.strokeStyle = sty.aroundIndex; g.lineWidth = 1.4 / k; g.stroke(lv.thick);
      st.aroundLv = lv;
    }
    const ct = contours();                                 // the ground and its shading are the layers below
    // where the video reaches (the ground layer of Prepare, "Where the video reaches")
    if ($('losOn')?.checked) {
      const cov = coverage(st.style);
      g.save(); g.scale(1, -1); g.imageSmoothingEnabled = true;
      g.drawImage(cov.img, 0, -S.H, S.W, S.H);
      if (cov.hatch) g.drawImage(cov.hatch, 0, -S.H, S.W, S.H);
      g.restore();
    }
    if (ct) {
      const lv = ct.at(k);
      g.strokeStyle = sty.line; g.lineWidth = 1 / k; g.stroke(lv.thin);
      g.strokeStyle = sty.index; g.lineWidth = 1.6 / k; g.stroke(lv.thick);
      st.contLv = lv;
    }
    // buildings, once they are more than a couple of pixels wide
    if (st.houses && k > 0.12) {
      g.fillStyle = sty.building; g.fill(st.houses);
      if (k > 0.5) { g.strokeStyle = sty.buildingEdge; g.lineWidth = 1 / k; g.stroke(st.houses); }
    }
    // roads over the contours: main roads always, small ones from 20 m a pixel, tracks and paths from 7 m a pixel
    const rd = st.roads;
    if (rd) {
      g.lineCap = 'round';
      const way = (p, color, px, dash) => { g.setLineDash(dash.map((v) => v / k)); g.strokeStyle = color; g.lineWidth = px / k; g.stroke(p); };
      if (k > 0.14) { way(rd.path, sty.path, 1.4, [1.5, 4]); way(rd.track, sty.path, 1.6, [7, 4]); }
      if (k > 0.05) way(rd.road, sty.road, k > 0.3 ? 2.6 : 1.8, []);
      way(rd.major, sty.road, k > 0.3 ? 4.5 : 3, []);
      g.setLineDash([]); g.lineCap = 'butt';
    }
    g.strokeStyle = sty.edge; g.lineWidth = 1.5 / k; g.strokeRect(0, 0, S.W, S.H);
    // the planned corridor, when the place has one
    const cor = S.meta.corridor;
    if (cor?.points?.length > 1) {
      g.beginPath(); cor.points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.setLineDash([2 / k, 5 / k]); g.strokeStyle = sty.corridor; g.lineWidth = 2 / k; g.stroke(); g.setLineDash([]);
    }
    // no-fly zones
    for (const z of zoneList()) {
      const p = new Path2D();
      for (const poly of z.polygons) { const ring = poly[0]; ring.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); }
      if (sty.zoneFill) { g.fillStyle = sty.zoneFill; g.fill(p); }
      g.setLineDash([10 / k, 6 / k]); g.strokeStyle = sty.zone; g.lineWidth = 3 / k; g.stroke(p); g.setLineDash([]);
    }
    // the compared flight, then the flight
    const line = (tr, color, width, dash) => {
      if (!tr?.n) return;
      g.beginPath(); for (let i = 0; i < tr.n; i++) (i ? g.lineTo(tr.x[i], tr.y[i]) : g.moveTo(tr.x[i], tr.y[i]));
      g.setLineDash(dash ? [8 / k, 6 / k] : []); g.strokeStyle = color; g.lineWidth = width / k; g.stroke(); g.setLineDash([]);
    };
    line(S.cmp, sty.cmp, 2, true);
    line(S.track, sty.track, 4, false);
    st.base = { canvas: c, k, cx: st.cx, cy: st.cy, w, h, dpr, BW, BH, style: st.style };
    st.baseDirty = false;
  }

  function draw() {
    const sty = STYLES[st.style], { w, h } = size(), dpr = Math.min(devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    if (st.pending === 'track' && S.track) fitTrack(); else if (st.pending === 'pilot') fitPilot(); else if (st.pending || !st.fitted) fit();
    const b = st.base, zooming = performance.now() - (st.wheelAt || 0) < 180, bdpr = Math.min(dpr, BASE_DPR);
    const stale = !b || st.baseDirty || b.w !== w || b.h !== h || b.dpr !== bdpr || b.style !== st.style
      || Math.abs(st.cx - b.cx) * st.k > w * BASE_MARGIN - 2 || Math.abs(st.cy - b.cy) * st.k > h * BASE_MARGIN - 2;
    if (stale || (b.k !== st.k && !zooming)) base(w, h, bdpr);
    else if (b.k !== st.k) setTimeout(() => { st.dirty = true; }, 200);   // sharp again once the wheel rests
    // the still picture is placed by the browser (a move costs nothing); this canvas only holds what is on top
    const bb = st.base, s = st.k / bb.k;
    const dx = sx(bb.cx) - (bb.BW / 2) * s, dy = sy(bb.cy) - (bb.BH / 2) * s;
    baseCv.style.width = `${bb.BW}px`; baseCv.style.height = `${bb.BH}px`;
    baseCv.style.transform = `translate(${dx}px, ${dy}px) scale(${s})`;
    box.style.background = sty.outside;
    layShade(aroundCv, st.around, sty.around); layShade(areaCv, st.cont, sty.ground);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const zones = zoneList();

    // screen space from here: grid, rings, marks, then the labels by importance (a label that would cover one
    // already placed is left out), scale and north
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.textBaseline = 'middle';
    const taken = [[w - 60, 0, 60, 80], [0, seen() - 56, 220, 56]];   // north arrow, scale bar, and the legend over the map
    if (!st.legendBox) {
      const lg = $('flatLegend'), lb = !lg.hidden && lg.getBoundingClientRect(), xb = box.getBoundingClientRect();
      st.legendBox = lb?.width ? [lb.left - xb.left, lb.top - xb.top, lb.width, lb.height] : [0, 0, 0, 0];
    }
    taken.push(st.legendBox);
    const gridStep = coordGrid(sty, w, h, taken);
    const P = S.meta.pilot, px = sx(P.x), py = sy(P.y);
    const rings = [];
    if ($('ringsOn')?.checked) {
      const span = Math.max(w, h) / st.k, step = ringStep(span);
      g.strokeStyle = sty.ring; g.lineWidth = 1.2; g.setLineDash([3, 5]);
      for (let r = step, n = 0; n < 8; r += step, n++) { g.beginPath(); g.arc(px, py, r * st.k, 0, Math.PI * 2); g.stroke(); rings.push(r); }
      g.setLineDash([]);
    }
    g.strokeStyle = sty.pilot; g.lineWidth = 3;
    g.beginPath(); g.moveTo(px - 14, py); g.lineTo(px + 14, py); g.moveTo(px, py - 14); g.lineTo(px, py + 14); g.stroke();
    const d = dronePos();
    if (d) {
      const x = sx(d.x), y = sy(d.y);
      taken.push([x - 18, y - 18, 36, 36]);
      g.save(); g.translate(x, y); g.rotate(d.hd ?? st.lastHd ?? 0); if (d.hd != null) st.lastHd = d.hd;
      g.beginPath(); g.moveTo(0, -17); g.lineTo(12, 12); g.lineTo(0, 6); g.lineTo(-12, 12); g.closePath();
      g.fillStyle = sty.drone; g.fill(); g.strokeStyle = sty.droneEdge; g.lineWidth = 2; g.stroke(); g.restore();
    }
    taken.push([px - 16, py - 16, 32, 32]);
    tag('PILOT', px + 12, py + 18, sty, taken, true);
    zoneLabels(zones, sty, w, h, taken);
    summits(sty, w, h, taken);
    contourLabels(sty, w, h, taken);
    g.font = `600 13px ${MONO}`; g.fillStyle = sty.text;
    for (const r of rings) {                                 // ring distances on the right of each ring, where free
      const t = fmtDist(r), tw = g.measureText(t).width, x = px + r * st.k + 6, y = py - 8;
      if (x > w - 10) continue;
      if (placeLabel(taken, [x - 2, y - 9, tw + 4, 18])) g.fillText(t, x, y);
    }
    // scale bar (bottom left, above the phone's sheet) and north (top right)
    const hb = seen();
    const sbM = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000].filter((m) => m * st.k <= w * 0.2).at(-1) || 10, sb = sbM * st.k;
    g.strokeStyle = sty.text; g.fillStyle = sty.text; g.lineWidth = 2;
    g.beginPath(); g.moveTo(20, hb - 30); g.lineTo(20 + sb, hb - 30); g.moveTo(20, hb - 36); g.lineTo(20, hb - 24); g.moveTo(20 + sb, hb - 36); g.lineTo(20 + sb, hb - 24); g.stroke();
    g.font = `600 13px ${MONO}`; g.fillText('0', 18, hb - 14); g.fillText(fmtDist(sbM), Math.max(20 + sb - 30, 34), hb - 14);
    g.save(); g.translate(w - 30, 40);
    g.beginPath(); g.moveTo(0, -20); g.lineTo(9, 8); g.lineTo(0, 3); g.lineTo(-9, 8); g.closePath(); g.fill();
    g.fillText('N', -5, 24); g.restore();
    st.gridStep = gridStep;
    st.dirty = false;
  }

  // a box with the text inside, cut out of the map; with `force` it is drawn even over another label
  function tag(text, x, y, sty, taken, force = false, color = sty.text, font = `600 13px ${MONO}`) {
    g.font = font;
    const tw = g.measureText(text).width, b = [x - 6, y - 12, tw + 12, 24];
    if (!placeLabel(taken, b)) { if (!force) return false; taken.push(b); }   // forced: still kept clear of later labels
    g.fillStyle = sty.ground; g.fillRect(...b);
    g.strokeStyle = color; g.lineWidth = 1; g.strokeRect(...b);
    g.fillStyle = color; g.fillText(text, x, y);
    return true;
  }

  // the grid's own coordinates (LV95 or UTM) every round number of metres, printed along the top and left edges
  function coordGrid(sty, w, h, taken) {
    const grid = S.meta.grid; if (!grid) return 0;
    const step = [100, 200, 500, 1000, 2000, 5000, 10000, 20000].find((s) => s * st.k >= 140) || 20000;
    const e0 = grid.min_e + lx(0), e1 = grid.min_e + lx(w), n0 = grid.min_n + ly(h), n1 = grid.min_n + ly(0);
    g.strokeStyle = sty.grid; g.lineWidth = 1; g.beginPath();
    const es = [], ns = [];
    for (let e = Math.ceil(e0 / step) * step; e <= e1; e += step) { const x = Math.round(sx(e - grid.min_e)) + 0.5; g.moveTo(x, 0); g.lineTo(x, h); es.push([e, x]); }
    for (let n = Math.ceil(n0 / step) * step; n <= n1; n += step) { const y = Math.round(sy(n - grid.min_n)) + 0.5; g.moveTo(0, y); g.lineTo(w, y); ns.push([n, y]); }
    g.stroke();
    const km = (v) => (step >= 1000 ? fmtCoord(v / 1000) : (v / 1000).toFixed(1).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
    g.font = `500 12px ${MONO}`;
    const label = (t, x, y) => {
      const tw = g.measureText(t).width, b = [x - 3, y - 9, tw + 6, 18];
      if (!placeLabel(taken, b)) return;
      g.fillStyle = sty.outside; g.globalAlpha = 0.85; g.fillRect(...b); g.globalAlpha = 1;
      g.fillStyle = sty.text; g.fillText(t, x, y);
    };
    for (const [e, x] of es) if (x > 40 && x < w - 120) label(km(e), x + 4, 12);
    for (const [n, y] of ns) if (y > 30 && y < h - 70) label(km(n), 6, y - 11);
    // which grid and unit, once, in the top left corner
    label(`${gridName(grid.crs)} km`, 6, 12);
    return step;
  }

  // a zone's name inside the part of it that is on screen; a name already shown is not repeated
  function zoneLabels(zones, sty, w, h, taken) {
    const seenNames = new Set();
    g.font = `700 13px ${MONO}`;
    for (const z of zones) {
      const name = String(z.name || z.info?.label || '').toUpperCase().slice(0, 32);
      if (!name || seenNames.has(name)) continue;
      // the corners of its outline that are on screen, else the middle of where its box meets the screen
      let n = 0, mx = 0, my = 0, bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const poly of z.polygons) for (const [x, y] of poly[0]) {
        const X = sx(x), Y = sy(y);
        bx0 = Math.min(bx0, X); bx1 = Math.max(bx1, X); by0 = Math.min(by0, Y); by1 = Math.max(by1, Y);
        if (X >= 0 && X <= w && Y >= 0 && Y <= h) { mx += X; my += Y; n++; }
      }
      if (bx1 < 0 || bx0 > w || by1 < 0 || by0 > h) continue;
      let cx = n ? mx / n : (Math.max(0, bx0) + Math.min(w, bx1)) / 2, cy = n ? my / n : (Math.max(0, by0) + Math.min(h, by1)) / 2;
      const tw = g.measureText(name).width;
      cx = Math.min(Math.max(cx - tw / 2, 12), w - tw - 70); cy = Math.min(Math.max(cy, 40), h - 70);
      const color = sty.zone === '#000000' ? sty.text : sty.zone;
      const tries = [[0, 0], [0, -28], [0, 28], [0, -56], [0, 56], [tw / 2 + 30, 0], [-tw / 2 - 30, 0], [tw / 2 + 30, 28], [-tw / 2 - 30, -28]];
      for (const [dx, dy] of tries) {
        const x = Math.min(Math.max(cx + dx, 12), w - tw - 24);
        if (tag(name, x, cy + dy, sty, taken, false, color, `700 13px ${MONO}`)) { seenNames.add(name); break; }
      }
    }
  }

  // summits: a small triangle and the height
  function summits(sty, w, h, taken) {
    if (!st.peaks) return;
    g.font = `600 12px ${MONO}`;
    for (const [x, y, z] of st.peaks) {
      const X = sx(x), Y = sy(y);
      if (X < 10 || X > w - 10 || Y < 10 || Y > h - 10) continue;
      const t = `${Math.round(z)}`, tw = g.measureText(t).width;
      if (!placeLabel(taken, [X - 7, Y - 9, tw + 20, 18])) continue;
      g.fillStyle = sty.text; g.beginPath(); g.moveTo(X, Y - 6); g.lineTo(X + 6, Y + 5); g.lineTo(X - 6, Y + 5); g.closePath(); g.fill();
      g.fillStyle = sty.ground; g.fillRect(X + 9, Y - 8, tw + 4, 16);
      g.fillStyle = sty.text; g.fillText(t, X + 11, Y);
    }
  }

  // heights on the index lines, turned along the line and kept upright: at most 10, one per 240 px
  function contourLabels(sty, w, h, taken) {
    const sets = [];
    if (st.contLv) sets.push([st.contLv.marks, sty.label, true]);
    if (st.aroundLv) sets.push([st.aroundLv.marks, sty.aroundIndex, false]);
    const cells = new Set(), done = new Map();
    g.font = `500 11px ${MONO}`;
    let n = 0;
    for (const [marks, color, inside] of sets) for (const [x, y, ang, lv] of marks) {
      if (n >= 10) return;
      if (inArea(x, y) !== inside) continue;                // the coarse lines only outside the area
      const X = sx(x), Y = sy(y);
      if (X < 30 || X > w - 30 || Y < 30 || Y > h - 30) continue;
      const cell = `${Math.floor(X / 240)},${Math.floor(Y / 240)}`;
      if (cells.has(cell)) continue;
      const same = done.get(lv) || [];                      // one height printed once per 450 px along its line
      if (same.some(([a, b]) => Math.hypot(a - X, b - Y) < 450)) continue;
      const t = String(lv), tw = g.measureText(t).width;
      if (!placeLabel(taken, [X - tw / 2 - 4, Y - tw / 2 - 4, tw + 8, tw + 8])) continue;
      cells.add(cell); n++; same.push([X, Y]); done.set(lv, same);
      let a = ang; if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI;
      g.save(); g.translate(X, Y); g.rotate(a);
      g.fillStyle = sty.ground; g.fillRect(-tw / 2 - 3, -7, tw + 6, 14);
      g.fillStyle = color; g.fillText(t, -tw / 2, 0.5);
      g.restore();
    }
  }

  // The ground with its relief shading: one small picture per height grid (a pixel a cell), stretched over its place
  // by the browser. Drawing it into the still picture cost most of a redraw (a pass over every pixel of the screen);
  // as its own layer it is never drawn again, only moved and scaled with the map.
  function layShade(el, rel, ground) {
    if (!rel) { el.hidden = true; return; }
    const key = `${st.scene}|${st.style}|${ground}|${rel.cols}x${rel.rows}`;
    if (el.dataset.key !== key) {
      const pic = rel.shade(st.style, ground);
      el.width = pic.width; el.height = pic.height; el.getContext('2d').drawImage(pic, 0, 0);
      el.style.width = `${pic.width}px`; el.style.height = `${pic.height}px`; el.dataset.key = key;
    }
    const b = rel.box, x = sx(b.x0), y = sy(b.y1);
    el.style.transform = `translate(${x}px, ${y}px) scale(${((b.x1 - b.x0) * st.k) / el.width}, ${((b.y1 - b.y0) * st.k) / el.height})`;
    el.hidden = false;
  }

  // where the mouse is: grid coordinates and, inside the area, the height (bottom right). A line of text, so the
  // mouse moving redraws nothing.
  function readout(p) {
    const grid = S.meta?.grid;
    if (!p || !grid) { xy.hidden = true; return; }
    const x = lx(p.x), y = ly(p.y), e = grid.min_e + x, n = grid.min_n + y;
    xy.textContent = `E ${fmtCoord(e)}   N ${fmtCoord(n)}${inArea(x, y) ? `   ${Math.round(demHeight(x, y))} m` : ''}`;
    xy.style.bottom = `${size().h - seen() + 22}px`;
    xy.hidden = false;
  }

  function legend() {
    if (!st.style) return;
    const sty = STYLES[st.style], rgb = (c) => `rgba(${c.join(',')})`;
    const items = [];
    if ($('losOn')?.checked) {
      items.push([`background:${rgb([...sty.reach.slice(0, 3), 0.9])}`, `video reaches (${+$('losAgl')?.value || 30} m up)`]);
      items.push([sty.hatch ? `background:repeating-linear-gradient(45deg,${rgb([...sty.hidden.slice(0, 3), 1])} 0 3px,#fff 3px 7px)` : `background:${rgb([...sty.hidden.slice(0, 3), 1])}`, 'hidden by terrain']);
    }
    if ($('zonesOn')?.checked && S.zones) items.push([`border:2px dashed ${sty.zone === '#000000' ? '#000' : sty.zone}`, 'no-fly zone']);
    if (S.track) items.push([`background:${sty.track}`, 'flight']);
    if (st.around) items.push([`background:${sty.around};border:1px solid ${sty.edge}`, 'around the area, coarse']);
    $('flatLegend').innerHTML = items.map(([css, t]) => `<span><i style="${css}"></i>${t}</span>`).join('');
    $('flatLegend').dataset.style = st.style;
    $('flatLegend').hidden = !items.length;
    st.legendBox = null; st.baseDirty = true;
  }

  // ---------------------------------------------------------------- moving the map: drag, wheel, double click
  let drag = null;
  cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, cx: st.cx, cy: st.cy, moved: false }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect();
    if (e.pointerType === 'mouse') readout({ x: e.clientX - r.left, y: e.clientY - r.top });
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    st.cx = drag.cx - dx / st.k; st.cy = drag.cy + dy / st.k; keepOnMap(); st.dirty = true; if (drag.moved) st.moved = true;
  });
  cv.addEventListener('pointerleave', () => readout(null));
  cv.addEventListener('pointerup', (e) => {
    const was = drag; drag = null;
    if (!was || was.moved) return;
    const r = cv.getBoundingClientRect(), x = lx(e.clientX - r.left), y = ly(e.clientY - r.top);   // a click: height and distance
    const pk = $('pick');
    if (!inArea(x, y)) { pk.classList.add('hidden'); return; }
    const hgt = demHeight(x, y), P = S.meta.pilot;
    if (S.pickHook) { const f = S.pickHook; S.pickHook = null; f({ x, y, h: hgt }); return; }   // live flight: pick on the map
    pk.innerHTML = `<b>${hgt.toFixed(0)} m</b>, ${fmtDist(Math.hypot(x - P.x, y - P.y, hgt - P.z))} from the pilot`;
    pk.style.left = `${e.clientX + 14}px`; pk.style.top = `${e.clientY + 10}px`; pk.classList.remove('hidden');
  });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, x = lx(mx), y = ly(my);
    st.k = Math.min(Math.max(st.k * Math.exp(-e.deltaY * 0.0015), 0.02), 40); st.moved = true;
    st.cx = x - (mx - size().w / 2) / st.k; st.cy = y + (my - size().h / 2) / st.k; keepOnMap(); st.wheelAt = performance.now(); st.dirty = true;
  }, { passive: false });
  cv.addEventListener('dblclick', fit);
  // a new size (a mode with other columns, the phone's sheet folding): fit again, unless the map was moved by hand
  new ResizeObserver(() => { st.dirty = true; st.legendBox = null; if (!st.moved && st.lastFit) st.pending = st.lastFit; }).observe(box);
  $('panel') && new ResizeObserver(() => { if (!st.moved && st.lastFit) { st.pending = st.lastFit; st.dirty = true; } }).observe($('panel'));
  addEventListener('change', () => { st.dirty = true; st.baseDirty = true; setTimeout(legend, 0); }, true);

  return {
    get on() { return !!st.style; },
    get style() { return st.style; },
    /** 'A', 'B' or null (the 3D view) */
    set(style) {
      st.style = STYLES[style] ? style : null;
      box.hidden = !st.style; box.dataset.style = st.style || '';
      if (st.style) { st.dirty = true; st.baseDirty = true; legend(); }
    },
    sceneLoaded() {
      st.cont = null; st.cov = null; st.around = null; st.houses = null; st.roads = null; st.peaks = null; st.bare = null;
      st.contLv = null; st.aroundLv = null; st.fitted = false; st.dirty = true; st.baseDirty = true;
      const id = ++st.scene;
      loadAround(id).then(() => { if (st.style) legend(); }); loadHouses(id); loadRoads(id); loadBare(id);
      if (st.style) legend();
    },
    changed() { st.dirty = true; st.baseDirty = true; if (st.style) legend(); },
    /** called every animation frame: draws only when something moved */
    frame() {
      if (!st.style || !S.meta || box.clientWidth === 0) return;
      const d = dronePos(), sig = d ? `${d.x.toFixed(1)},${d.y.toFixed(1)}` : '', t = `${S.track?.name || ''}|${S.cmp?.name || ''}`;
      if (t !== st.track) { if (S.track && document.body.dataset.mode === 'review') fitTrack(); legend(); }
      if (t !== st.track) st.baseDirty = true;
      if (sig !== st.sig || t !== st.track) { st.sig = sig; st.track = t; st.dirty = true; }
      if (st.dirty) draw();
    },
    fit, fitTrack, fitPilot,
  };
}
