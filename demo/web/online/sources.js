// Alpline online: where the heights come from when a place is built in the browser. Only providers whose servers
// let a web page read them (checked 25 Nov and 10 Dec 2026, "Access-Control-Allow-Origin: *"):
//   Switzerland  swisstopo's swissALTI3D, 2 m GeoTIFF files per square kilometre, listed by its STAC catalogue
//   France       IGN's RGE ALTI, a WMS that cuts any box on any grid and answers 32 bit floats
// The same providers as fpv3d/swisstopo.py and fpv3d/ign.py, fetched the same way. Copernicus (worldwide) refuses
// web pages, so places elsewhere wait for a relay (step 3 of "Browser-only Alpline").
import { toWGS } from '../js/core/geo.js';

export const BASES = {
  stac: 'https://data.geo.admin.ch/api/stac/v0.9',
  ign: 'https://data.geopf.fr',
  swissPhoto: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
};
export const CREDITS = {
  swisstopo: '© swisstopo',
  ign_alti: 'IGN - RGE ALTI (1 m heights of France), Licence Ouverte / Open License 2.0 (Etalab)',
  ign_photo: 'IGN - BD ORTHO (aerial photo of France), Licence Ouverte / Open License 2.0 (Etalab)',
  swissimage: '© swisstopo (SWISSIMAGE)',
};

// France's outline (lon, lat), the same as fpv3d/ign.py: generous by a few km, except along the Swiss border
const MAINLAND = [[-5.3, 48.3], [-5.2, 48.9], [-1.9, 49.8], [1.3, 50.2], [1.5, 51.0], [2.5, 51.15], [3.2, 50.8],
  [4.2, 50.3], [4.9, 50.2], [5.8, 49.6], [6.4, 49.5], [7.6, 49.1], [8.25, 49.0], [7.6, 47.6], [7.0, 47.5],
  [6.68, 47.07], [6.12, 46.55], [5.96, 46.13], [6.20, 46.13], [6.21, 46.19], [6.30, 46.25], [6.32, 46.30],
  [6.80, 46.38], [6.78, 46.20], [6.88, 46.12], [6.95, 46.06], [6.99, 46.03], [7.04, 45.92], [6.86, 45.83],
  [6.80, 45.74], [6.88, 45.66], [7.13, 45.25], [6.75, 44.95], [6.95, 44.40], [7.70, 44.15], [7.55, 43.78],
  [7.7, 43.0], [4.0, 43.0], [3.3, 42.3], [1.7, 42.45], [-0.5, 42.75], [-1.8, 43.3], [-2.0, 43.5],
  [-1.6, 46.0], [-3.2, 47.0]];
// Switzerland, roughly (lon, lat): only to pick which photo to ask first; the heights ask swisstopo's catalogue
const SWISS = [[5.95, 46.13], [6.25, 46.0], [6.8, 45.95], [7.0, 45.85], [7.9, 45.9], [8.4, 46.3], [8.9, 45.85],
  [9.05, 45.82], [9.3, 46.35], [10.1, 46.2], [10.5, 46.5], [10.5, 46.95], [9.6, 47.06], [9.6, 47.55], [8.6, 47.82],
  [7.6, 47.6], [6.85, 47.4], [6.1, 46.95]];

function inside(lon, lat, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
export const inFrance = (lat, lon) => inside(lon, lat, MAINLAND) || (lat >= 41.3 && lat <= 43.1 && lon >= 8.5 && lon <= 9.6);
export const inSwitzerland = (lat, lon) => inside(lon, lat, SWISS);
/** Can the browser build here? Switzerland, France and their borders (the heights decide in the end). */
export const covered = (lat, lon) => inFrance(lat, lon) || inSwitzerland(lat, lon);

// ---------------------------------------------------------------- downloads

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** One download, retried on network trouble, 429 and 5xx; IGN's odd one-off 400 too (fpv3d/ign.py). 404 is not. */
export async function getBytes(url, { fetch = globalThis.fetch, tries = 3, timeout = 90000, retry400 = false, signal } = {}) {
  let last;
  for (let a = 0; a < tries; a++) {
    if (signal?.aborted) throw new Error('stopped');
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
    const stop = () => ctl.abort(); signal?.addEventListener('abort', stop);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
      last = Object.assign(new Error(`${new URL(url).host}: HTTP ${r.status}`), { status: r.status });
      if (r.status === 404 || (r.status < 500 && r.status !== 429 && !(retry400 && r.status === 400))) throw last;
    } catch (e) {
      if (e.status === 404 || (e.status && e.status < 500 && e.status !== 429 && !(retry400 && e.status === 400))) throw e;
      if (signal?.aborted) throw new Error('stopped');
      last = e.name === 'AbortError' ? new Error(`${new URL(url).host}: no answer after ${timeout / 1000} s`) : e;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
    if (a < tries - 1) await sleep([2000, 6000, 15000][a]);
  }
  throw last;
}

/** Run `fn` on every item, `n` at a time. */
export async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

// ---------------------------------------------------------------- putting heights on the grid

/** Average a raster (same grid system, cells at least as fine) into `acc` (sum and count per cell of `grid`). */
export function accumulate(acc, grid, r) {
  const { sum, cnt } = acc, [rx, ry] = r.res;
  for (let i = 0; i < r.height; i++) {
    const n = r.origin[1] - (i + 0.5) * ry, row = Math.floor((grid.max_n - n) / grid.res);
    if (row < 0 || row >= grid.rows) continue;
    for (let j = 0; j < r.width; j++) {
      const v = r.data[i * r.width + j];
      if (!(v > -1000) || v === r.nodata) continue;     // NaN, -9999 (swisstopo), -99999 (IGN)
      const e = r.origin[0] + (j + 0.5) * rx, col = Math.floor((e - grid.min_e) / grid.res);
      if (col < 0 || col >= grid.cols) continue;
      sum[row * grid.cols + col] += v; cnt[row * grid.cols + col]++;
    }
  }
}

/** swissALTI3D: the newest 2 m file of each square kilometre the grid touches. */
export async function swissHeights(grid, acc, { bases = BASES, fetch, signal, onFile } = {}) {
  const k0e = Math.floor(grid.min_e / 1000), k1e = Math.floor((grid.max_e - 1e-6) / 1000);
  const k0n = Math.floor(grid.min_n / 1000), k1n = Math.floor((grid.max_n - 1e-6) / 1000);
  const corners = [[grid.min_e, grid.min_n], [grid.min_e, grid.max_n], [grid.max_e, grid.min_n], [grid.max_e, grid.max_n]]
    .map(([e, n]) => toWGS(e, n, grid.crs));
  const lats = corners.map((c) => c[0]), lons = corners.map((c) => c[1]);
  const bbox = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)].map((v) => v.toFixed(6)).join(',');
  let url = `${bases.stac}/collections/ch.swisstopo.swissalti3d/items?bbox=${bbox}&limit=100`;
  const best = new Map();
  while (url) {
    const page = JSON.parse(new TextDecoder().decode(await getBytes(url, { fetch, signal })));
    for (const it of page.features || []) {
      const key = /_(\d{4}-\d{4})$/.exec(it.id)?.[1] || it.id;
      const dt = it.properties?.datetime || '';
      if (!best.has(key) || dt > (best.get(key).properties?.datetime || '')) best.set(key, it);
    }
    url = (page.links || []).find((l) => l.rel === 'next')?.href || null;
  }
  const jobs = [];
  for (let ke = k0e; ke <= k1e; ke++) for (let kn = k0n; kn <= k1n; kn++) {
    const it = best.get(`${ke}-${kn}`); if (!it) continue;
    const tifs = Object.values(it.assets || {}).filter((a) => /\.tif$/i.test(a.href))
      .map((a) => [+(a['eo:gsd'] ?? a.gsd ?? /_(\d+(?:\.\d+)?)_2056/.exec(a.href)?.[1] ?? 1), a]);
    const finer = tifs.filter(([g]) => g <= grid.res + 1e-9);
    const pick = finer.length ? finer.reduce((a, b) => (b[0] > a[0] ? b : a)) : tifs.reduce((a, b) => (b[0] < a[0] ? b : a), tifs[0]);
    if (pick) jobs.push(pick[1].href);
  }
  const { readGeoTiff } = await import('./tiff.js');
  let bytes = 0;
  await pool(jobs, 4, async (href) => {
    const b = await getBytes(href, { fetch, signal });
    bytes += b.length;
    accumulate(acc, grid, await readGeoTiff(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
    onFile?.(b.length, jobs.length);
  });
  return { files: jobs.length, bytes };
}

/** IGN RGE ALTI: the grid's box (+ one cell), asked at half the grid's cell size and averaged here. IGN thins coarser
 *  answers without smoothing (fine straight lines in the relief, fpv3d/ign.py): the average of 4 points softens them. */
export async function frenchHeights(grid, acc, { bases = BASES, fetch, signal, onFile, onWait } = {}) {
  const step = Math.max(1, grid.res / 2), CH = 1000;          // at most 1000 x 1000 points a request (4 MB)
  const pad = grid.res, e0 = grid.min_e - pad, n1 = grid.max_n + pad;
  const W = Math.ceil((grid.max_e + pad - e0) / step), H = Math.ceil((n1 - (grid.min_n - pad)) / step);
  const jobs = [];
  for (let y = 0; y < H; y += CH) for (let x = 0; x < W; x += CH) jobs.push([x, y, Math.min(CH, W - x), Math.min(CH, H - y)]);
  let bytes = 0;
  onWait?.('IGN');
  await pool(jobs, 2, async ([x, y, w, h]) => {
    const ox = e0 + x * step, oy = n1 - y * step;
    const url = `${bases.ign}/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES`
      + `&STYLES=&CRS=${grid.crs}&BBOX=${ox},${oy - h * step},${ox + w * step},${oy}&WIDTH=${w}&HEIGHT=${h}&FORMAT=image/x-bil;bits=32`;
    const b = await getBytes(url, { fetch, signal, retry400: true });
    if (b.length !== w * h * 4) throw new Error(`IGN heights: unexpected answer (${b.length} bytes)`);
    bytes += b.length;
    const data = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    accumulate(acc, grid, { width: w, height: h, data, origin: [ox, oy], res: [step, step], nodata: -99999 });
    onFile?.(b.length, jobs.length);
  });
  return { files: jobs.length, bytes };
}
