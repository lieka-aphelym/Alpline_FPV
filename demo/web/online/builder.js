// Alpline online: build a place in the browser, with no server. Lighter than the app on purpose (the owner's choice:
// "the app is fuller and heavier, the web a little less precise"):
//   heights   5 m (the app: 0.5 to 5 m), from swisstopo or IGN (sources.js)
//   photo     about 2 m (photo.js, browser only)
//   signal    the 3D blind-spot volumes on a 10 m grid, as the app (shadows.js); the viewer draws the shadow at any
//             height from them and follows radio edits
// Left out for now: the coarse surroundings (Copernicus refuses web pages), buildings, drone zones, roads, logs.
// The result is the same set of files as a scene built by fpv3d/scene.py, so the viewer opens it unchanged.
import { crsFor, toGrid, toWGS } from '../js/core/geo.js';
import { BASES, CREDITS, swissHeights, frenchHeights, inFrance } from './sources.js';
import { ceilings, heightAt, maxRangeM } from './shadows.js';

export const WEB = { res: 5, losRes: 10, antennaM: 1.8, halfSizes: [600, 1200, 2500], defaultHalf: 1200 };
// the radio links of a new place: the demo's (demo/rochers_de_naye.yaml), in the viewer's two link colours
export const LINKS = [
  { name: 'Video 5.8 GHz', freq_mhz: 5800, tx_power_dbm: 14, tx_gain_dbi: 2, rx_gain_dbi: 2, rx_sensitivity_dbm: -90, misc_losses_db: 3, fade_margin_db: 10, color: '#ff4fd8' },
  { name: 'Control 2.4 GHz', freq_mhz: 2400, tx_power_dbm: 20, tx_gain_dbi: 2, rx_gain_dbi: 2, rx_sensitivity_dbm: -105, misc_losses_db: 3, fade_margin_db: 10, color: '#33d0ff' },
];

/** The square of half side `half` m around a point, on the grid the app would use (LV95 near Switzerland, else UTM). */
/** Python's round(): halves go to the even number. Grid sizes must match fpv3d.geo.Grid's to the cell. */
export const pyRound = (v) => { const f = Math.floor(v), d = v - f; return d > 0.5 || (d === 0.5 && f % 2) ? f + 1 : f; };

export function gridAround(lat, lon, half, res = WEB.res) {
  const crs = crsFor(lat, lon), [e, n] = toGrid(lat, lon, crs);
  const g = { min_e: Math.floor((e - half) / res) * res, min_n: Math.floor((n - half) / res) * res,
    max_e: Math.ceil((e + half) / res) * res, max_n: Math.ceil((n + half) / res) * res, res, crs };
  g.cols = pyRound((g.max_e - g.min_e) / res); g.rows = pyRound((g.max_n - g.min_n) / res);
  return g;
}

/** Fill cells with no height by averaging their neighbours, as swisstopo.fill_holes. */
export function fillHoles(dem, g) {
  let left = 0;
  for (const v of dem) if (Number.isNaN(v)) left++;
  if (!left) return dem;
  if (left === dem.length) throw new Error('no heights here');
  const { rows, cols } = g;
  for (let it = 0; it < Math.max(rows, cols) && left; it++) {
    const prev = dem.slice();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c; if (!Number.isNaN(prev[i])) continue;
      let s = 0, k = 0;
      for (const j of [r > 0 ? i - cols : i, r < rows - 1 ? i + cols : i, c > 0 ? i - 1 : i, c < cols - 1 ? i + 1 : i]) {
        if (!Number.isNaN(prev[j])) { s += prev[j]; k++; }
      }
      if (k) { dem[i] = s / k; left--; }
    }
  }
  return dem;
}

const corners = (g) => [[g.min_e, g.min_n], [g.min_e, g.max_n], [g.max_e, g.min_n], [g.max_e, g.max_n],
  [(g.min_e + g.max_e) / 2, (g.min_n + g.max_n) / 2]].map(([e, n]) => toWGS(e, n, g.crs));

/** Heights on `grid`: swisstopo first on the Swiss grid, IGN for what is still missing where France is near. */
export async function heights(grid, opts = {}) {
  const N = grid.rows * grid.cols, used = [];
  const dem = new Float32Array(N).fill(NaN);
  const take = (acc) => { let got = 0; for (let i = 0; i < N; i++) if (Number.isNaN(dem[i]) && acc.cnt[i]) { dem[i] = acc.sum[i] / acc.cnt[i]; got++; } return got; };
  const missing = () => dem.some((v) => Number.isNaN(v));
  const stats = { files: 0, bytes: 0 };
  const add = (r) => { stats.files += r.files; stats.bytes += r.bytes; };
  if (grid.crs === 'EPSG:2056') {
    const acc = { sum: new Float64Array(N), cnt: new Uint32Array(N) };
    add(await swissHeights(grid, acc, opts));
    if (take(acc)) used.push({ name: 'swisstopo', credit: CREDITS.swisstopo });
  }
  if (missing() && corners(grid).some(([la, lo]) => inFrance(la, lo))) {
    const acc = { sum: new Float64Array(N), cnt: new Uint32Array(N) };
    add(await frenchHeights(grid, acc, opts));
    if (take(acc)) used.push({ name: 'ign_alti', credit: CREDITS.ign_alti });
  }
  if (!used.length) throw new Error('No heights here. Online, Alpline builds places in Switzerland and France; the app on a computer builds them anywhere.');
  fillHoles(dem, grid);
  return { dem, used, ...stats };
}

/**
 * Build a place. `where`: { lat, lon, half, title, name }. `opts`: { fetch, bases, signal, onProgress(phase, frac,
 * label), photo(grid, ctx) -> { blob, res, sources } | null, shadows(args) -> ceilings() result }.
 * Returns { name, files: { 'scene.json': string, 'terrain.f32': ArrayBuffer, 'shadow3d.bin': ArrayBuffer, 'ortho.jpg'?: Blob }, meta }.
 */
export async function buildPlace(where, opts = {}) {
  const { lat, lon } = where, half = where.half || WEB.defaultHalf;
  const say = (phase, frac, label) => opts.onProgress?.(phase, frac, label);
  const grid = gridAround(lat, lon, half);
  const base = { ...opts, bases: { ...BASES, ...(opts.bases || {}) } };
  say('heights', 0, `Heights ${grid.res} m, ${(grid.cols * grid.res / 1000).toFixed(1)} km a side`);
  let nFiles = 0;
  const h = await heights(grid, { ...base,
    onFile: (_, total) => say('heights', Math.min(0.95, ++nFiles / total), null),
    onWait: (who) => { nFiles = 0; say('heights', 0.02, `Heights ${grid.res} m from ${who}: its service can take up to a minute`); } });
  say('heights', 1, null);
  const dem = h.dem;
  let lo = Infinity, hi = -Infinity;
  for (const v of dem) { if (v < lo) lo = v; if (v > hi) hi = v; }

  const [pe, pn] = toGrid(lat, lon, grid.crs), px = pe - grid.min_e, py = pn - grid.min_n;
  const ground = heightAt(dem, grid, px, py);
  const pilot = { x: px, y: py, z: ground + WEB.antennaM, ground, e: pe, n: pn, source: 'chosen point' };

  let photo = null;
  if (opts.photo) {
    say('photo', 0, 'Aerial photo');
    try { photo = await opts.photo(grid, { lat, lon, signal: opts.signal, bases: base.bases, onProgress: (f) => say('photo', f, null) }); } catch (e) {
      if (opts.signal?.aborted) throw e;
      console.warn('photo', e); photo = null;                 // the relief colours stand in, as in the app
    }
  }

  say('shadows', 0, 'Signal shadows');
  const lres = Math.max(WEB.losRes, grid.res);
  const lgrid = { rows: pyRound((grid.max_n - grid.min_n) / lres), cols: pyRound((grid.max_e - grid.min_e) / lres), res: lres };
  const args = { dem, grid, src: [pilot.x, pilot.y, pilot.z], lgrid, link: LINKS[0] };
  const vol = await (opts.shadows ? opts.shadows(args, (f) => say('shadows', f, null)) : ceilings({ ...args, onProgress: (f) => say('shadows', f, null) }));

  const name = where.name || `web-${Date.now().toString(36)}`;
  const [clat, clon] = toWGS((grid.min_e + grid.max_e) / 2, (grid.min_n + grid.max_n) / 2, grid.crs);
  const meta = {
    version: 1, name, title: where.title || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    generated: new Date().toISOString().slice(0, 16).replace('T', ' '),
    built_in_browser: true,
    grid, center_wgs84: [clat, clon], surface: 'dtm',
    terrain_sources: h.used, ortho_sources: photo ? photo.sources : [],
    elevation: { min: lo, max: hi },
    terrain: 'terrain.f32', ortho: photo ? 'ortho.jpg' : null,
    pilot,
    links: LINKS.map((l) => ({ ...l, range_m: Math.round(maxRangeM(l)) })),
    primary_link: 0, fresnel_clearance: 0.6,
    los_layers: [],
    shadow3d: { file: 'shadow3d.bin', layers: vol.names, rows: vol.rows, cols: vol.cols, res: lres, scale: 0.1, inf: 65535,
      dtype: 'uint16', loss_offsets_db: vol.offsets, agl_grid: true, link: LINKS[0].name },
    geozones: null, corridor: null, tracks: [],
    buildings: { count: 0, disabled: true }, surround: null, detail: null, roads: null,
  };
  const files = { 'scene.json': JSON.stringify(meta, null, 1), 'terrain.f32': dem.buffer, 'shadow3d.bin': vol.data.buffer };
  if (photo) files['ortho.jpg'] = photo.blob;
  say('done', 1, 'Done');
  return { name, files, meta, downloaded: h.bytes + (photo?.bytes || 0) };
}
