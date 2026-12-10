// Alpline online: the 3D blind-spot volumes ("ceilings") of a place, computed in the browser. A line-by-line port of
// los_ceilings in fpv3d/los.py (same walk, same chunks, same knife-edge model), so a place built here shows the same
// signal shadows as one built by the app on the same heights. For every map column it finds the height above ground
// below which the drone is out of sight (los), has its Fresnel zone blocked (fresnel), or loses the signal with the
// link budget changed by d dB (loss, loss-9 ... loss+21: the viewer follows radio edits by interpolating).
// Runs in a worker (shadow-worker.js) so the page stays responsive; pure maths, no browser API, so Node tests it.

const EARTH_R = 6371000, C = 299792458;

export function fsplDb(d, freqMhz) { return 20 * Math.log10(Math.max(d, 1) / 1000) + 20 * Math.log10(freqMhz) + 32.44; }
export function allowedPathLossDb(l) {
  return l.tx_power_dbm + l.tx_gain_dbi + l.rx_gain_dbi - l.misc_losses_db - l.rx_sensitivity_dbm - l.fade_margin_db;
}
export function maxRangeM(l) { return 10 ** ((allowedPathLossDb(l) - 20 * Math.log10(l.freq_mhz) - 32.44) / 20) * 1000; }

// F (clearance / Fresnel radius) at which the single knife-edge loss equals `db` (np.interp over 4000 points)
const KV = new Float64Array(4000), KJ = new Float64Array(4000);
for (let i = 0; i < 4000; i++) {
  const v = -0.78 + (60.78 * i) / 3999;
  KV[i] = v; KJ[i] = 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1);
}
export function knifeEdgeInverse(db) {
  if (db <= KJ[0]) return -KV[0] / Math.SQRT2;
  if (db >= KJ[3999]) return -KV[3999] / Math.SQRT2;
  let lo = 0, hi = 3999;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (KJ[m] <= db) lo = m; else hi = m; }
  const t = (db - KJ[lo]) / (KJ[hi] - KJ[lo]);
  return -(KV[lo] + (KV[hi] - KV[lo]) * t) / Math.SQRT2;
}

/** Bilinear ground height at local x (east), y (north) on a row-major grid (row 0 = north), as Terrain.height. */
export function heightAt(dem, g, x, y) {
  let c = x / g.res - 0.5, r = (g.max_n - g.min_n - y) / g.res - 0.5;
  c = Math.min(Math.max(c, 0), g.cols - 1.000001); r = Math.min(Math.max(r, 0), g.rows - 1.000001);
  const c0 = Math.trunc(c), r0 = Math.trunc(r), fc = c - c0, fr = r - r0, i = r0 * g.cols + c0;
  const top = dem[i] + (dem[i + 1] - dem[i]) * fc, bot = dem[i + g.cols] + (dem[i + g.cols + 1] - dem[i + g.cols]) * fc;
  return top + (bot - top) * fr;
}

/**
 * dem: Float32Array on `grid`; src: [x, y, z] of the antenna (local metres); lgrid: { rows, cols, res } of the
 * volumes (same box as grid); link: the primary link. Returns { names, rows, cols, data: Uint16Array } in the
 * layout of shadow3d.bin (decimetres, 65535 = the whole column is blind).
 */
export function ceilings({ dem, grid, src, lgrid, link, kFactor = 4 / 3, fresnelClearance = 0.6,
  offsets = [-9, -6, -3, 0, 3, 6, 9, 12, 15, 18, 21], chunk = 32768, onProgress }) {
  const offs = [...new Set([...offsets, 0])].sort((a, b) => a - b);
  const names = ['los', 'fresnel', 'loss', ...offs.filter((d) => d !== 0).map((d) => `loss${d > 0 ? '+' : ''}${d}`)];
  const lossIdx = offs.map((d) => (d === 0 ? 2 : names.indexOf(`loss${d > 0 ? '+' : ''}${d}`)));
  const N = lgrid.rows * lgrid.cols, H = grid.max_n - grid.min_n, res = grid.res, ncols = grid.cols, nrows = grid.rows;
  const [sx, sy, sz] = src, lam = C / (link.freq_mhz * 1e6), kR2 = 2 * kFactor * EARTH_R, budget = allowedPathLossDb(link);
  const tx = new Float64Array(N), ty = new Float64Array(N), hd = new Float64Array(N), gt = new Float64Array(N);
  for (let r = 0, k = 0; r < lgrid.rows; r++) for (let c = 0; c < lgrid.cols; c++, k++) {
    tx[k] = (c + 0.5) * lgrid.res; ty[k] = H - (r + 0.5) * lgrid.res;
    hd[k] = Math.hypot(tx[k] - sx, ty[k] - sy); gt[k] = heightAt(dem, grid, tx[k], ty[k]);
  }
  const L = offs.length, fl = new Float64Array(N * L);          // required Fresnel ratio per offset (Infinity = never)
  for (let k = 0; k < N; k++) {
    const f = fsplDb(hd[k], link.freq_mhz);
    for (let j = 0; j < L; j++) { const a = budget + offs[j] - f; fl[k * L + j] = a > 0 ? knifeEdgeInverse(Math.max(a, 1e-3)) : Infinity; }
  }
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => hd[a] - hd[b]);
  const out = new Uint16Array(names.length * N);
  const enc = (v) => (Number.isFinite(v) ? Math.min(Math.max(Math.round(v * 10), 0), 65534) : 65535);
  const sLs = new Float64Array(L), flf = new Float64Array(L);
  for (let a = 0; a < N; a += chunk) {
    const end = Math.min(a + chunk, N);
    const n = Math.min(Math.max(Math.ceil(hd[order[end - 1]] / (0.8 * res)), 16), 4000);
    for (let q = a; q < end; q++) {
      const k = order[q], h = hd[k], hs = Math.max(h, 1e-3), dx = tx[k] - sx, dy = ty[k] - sy;
      const skip = Math.min((1.5 * res) / hs, 0.45);
      let sLos = -Infinity, sFr = -Infinity;
      for (let j = 0; j < L; j++) { sLs[j] = -Infinity; const f = fl[k * L + j]; flf[j] = Number.isFinite(f) ? f : 0; }
      const i0 = Math.max(1, Math.floor(skip * n) - 1), i1 = Math.min(n - 1, Math.ceil((1 - skip) * n) + 1);
      for (let i = i0; i <= i1; i++) {
        const t = i / n;
        if (!(t > skip && t < 1 - skip)) continue;
        const col = Math.min(Math.max(Math.trunc((sx + dx * t) / res), 0), ncols - 1);
        const row = Math.min(Math.max(Math.trunc((H - (sy + dy * t)) / res), 0), nrows - 1);
        const d1 = h * t, d2 = h - d1;
        const obst = dem[row * ncols + col] + (d1 * d2) / kR2 - sz;
        const r1 = Math.sqrt(Math.max((lam * d1 * d2) / hs, 1e-6));
        const w = 1 / Math.max(d1, 1e-3);
        const o = obst * w, rw = r1 * w;
        if (o > sLos) sLos = o;
        const fr = o + fresnelClearance * rw; if (fr > sFr) sFr = fr;
        for (let j = 0; j < L; j++) { const v = o + flf[j] * rw; if (v > sLs[j]) sLs[j] = v; }
      }
      const ceil = (s) => Math.max(sz + (Number.isFinite(s) ? s : -1e3) * h - gt[k], 0);
      out[k] = enc(ceil(sLos));
      out[N + k] = enc(ceil(sFr));
      for (let j = 0; j < L; j++) out[lossIdx[j] * N + k] = enc(Number.isFinite(fl[k * L + j]) ? ceil(sLs[j]) : Infinity);
    }
    onProgress?.(end / N);
  }
  return { names, rows: lgrid.rows, cols: lgrid.cols, data: out, offsets: offs };
}
