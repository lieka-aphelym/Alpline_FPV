// Alpline online: the aerial photo of a place, from web-map tiles (SWISSIMAGE in Switzerland, IGN's BD ORTHO in France;
// the other one fills a tile the first does not have), laid on the scene's grid (LV95 or UTM) pixel by pixel.
// Browser only: it decodes JPEG tiles with createImageBitmap and writes the photo with a canvas.
import { toWGS } from '../js/core/geo.js';
import { BASES, CREDITS, inSwitzerland, getBytes, pool } from './sources.js';

const HALF_WORLD = 20037508.342789244;
const ign = (b) => `${b.ign}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal`
  + '&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg';

/** Photo resolution: the finest of 1, 2, 2.5, 4, 5 m that keeps the picture at 2048 pixels a side or less. */
export function photoRes(grid) {
  const span = Math.max(grid.max_e - grid.min_e, grid.max_n - grid.min_n);
  return [1, 2, 2.5, 4, 5, 10].find((v) => span / v <= 2048) || 10;
}

const merc = (lat, lon, z) => {                       // fractional tile x, y at zoom z
  const n = 2 ** z;
  return [(lon + 180) / 360 * n, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n];
};

export async function makePhoto(grid, { lat, lon, signal, bases = BASES, onProgress } = {}) {
  const res = photoRes(grid);
  const W = Math.round((grid.max_e - grid.min_e) / res), H = Math.round((grid.max_n - grid.min_n) / res);
  // the zoom whose pixels are at least as fine as `res` here (fpv3d/ign.py zoom_for), 19 at most
  const ground0 = 2 * HALF_WORLD / 256 * Math.cos(lat * Math.PI / 180);
  const z = Math.min(Math.max(Math.ceil(Math.log2(ground0 / res)), 12), 19);
  // where every 16th photo pixel falls in tile coordinates; in between, linear (well under a pixel off)
  const S = 16, gw = Math.ceil(W / S) + 1, gh = Math.ceil(H / S) + 1, gx = new Float64Array(gw * gh), gy = new Float64Array(gw * gh);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const [la, lo] = toWGS(grid.min_e + Math.min(i * S + 0.5, W) * res, grid.max_n - Math.min(j * S + 0.5, H) * res, grid.crs);
    const [tx, ty] = merc(la, lo, z);
    gx[j * gw + i] = tx; gy[j * gw + i] = ty;
    x0 = Math.min(x0, tx); y0 = Math.min(y0, ty); x1 = Math.max(x1, tx); y1 = Math.max(y1, ty);
  }
  const tx0 = Math.floor(x0), ty0 = Math.floor(y0), nx = Math.floor(x1) - tx0 + 1, ny = Math.floor(y1) - ty0 + 1;
  const first = inSwitzerland(lat, lon) ? 'swiss' : 'ign';
  const order = first === 'swiss' ? ['swiss', 'ign'] : ['ign', 'swiss'];
  const url = { swiss: bases.swissPhoto, ign: ign(bases) };
  const mosaic = new OffscreenCanvas(nx * 256, ny * 256), ctx = mosaic.getContext('2d');
  ctx.fillStyle = '#5d6b55'; ctx.fillRect(0, 0, mosaic.width, mosaic.height);
  const jobs = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) jobs.push([x, y]);
  const used = new Set();
  let done = 0, bytes = 0;
  await pool(jobs, 8, async ([x, y]) => {
    for (const who of order) {
      try {
        const b = await getBytes(url[who].replace('{z}', z).replace('{x}', tx0 + x).replace('{y}', ty0 + y), { signal, tries: 2, timeout: 30000 });
        const img = await createImageBitmap(new Blob([b], { type: 'image/jpeg' }));
        ctx.drawImage(img, x * 256, y * 256, 256, 256); img.close?.();
        used.add(who); bytes += b.length;
        break;
      } catch (e) { if (signal?.aborted) throw e; /* try the other provider, then leave the plain colour */ }
    }
    onProgress?.(0.9 * (++done / jobs.length));
  });
  if (!used.size) throw new Error('no aerial photo here');
  const src = ctx.getImageData(0, 0, mosaic.width, mosaic.height).data, MW = mosaic.width, MH = mosaic.height;
  const out = new ImageData(W, H), o = out.data;
  for (let r = 0; r < H; r++) {
    const j = Math.min(Math.floor(r / S), gh - 2), fy = (r - j * S) / S;
    for (let c = 0; c < W; c++) {
      const i = Math.min(Math.floor(c / S), gw - 2), fx = (c - i * S) / S, k = j * gw + i;
      const lerp2 = (g) => (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fy) + (g[k + gw] * (1 - fx) + g[k + gw + 1] * fx) * fy;
      // bilinear in the tile mosaic
      const mx = (lerp2(gx) - tx0) * 256 - 0.5, my = (lerp2(gy) - ty0) * 256 - 0.5;
      const ax = Math.min(Math.max(Math.floor(mx), 0), MW - 2), ay = Math.min(Math.max(Math.floor(my), 0), MH - 2);
      const ux = Math.min(Math.max(mx - ax, 0), 1), uy = Math.min(Math.max(my - ay, 0), 1);
      const p = (ay * MW + ax) * 4, q = p + MW * 4, d = (r * W + c) * 4;
      for (let ch = 0; ch < 3; ch++) {
        o[d + ch] = (src[p + ch] * (1 - ux) + src[p + 4 + ch] * ux) * (1 - uy) + (src[q + ch] * (1 - ux) + src[q + 4 + ch] * ux) * uy;
      }
      o[d + 3] = 255;
    }
  }
  const canvas = new OffscreenCanvas(W, H);
  canvas.getContext('2d').putImageData(out, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  onProgress?.(1);
  const sources = [...used].map((w) => (w === 'swiss' ? { name: 'swissimage', credit: CREDITS.swissimage } : { name: 'ign_photo', credit: CREDITS.ign_photo }));
  return { blob, res, sources, bytes };
}
