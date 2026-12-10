// Alpline online: a small GeoTIFF reader for the height files of swisstopo (swissALTI3D: one band of 32 bit floats,
// tiled 128 x 128, LZW). Only what those files use: classic TIFF, the first (full size) image, strips or tiles,
// no compression, LZW or Deflate, predictors 1 to 3. A whole library would be ten times the size for this one job.

const T = {
  W: 256, H: 257, BITS: 258, COMP: 259, STRIP_OFF: 273, SPP: 277, ROWS_STRIP: 278, STRIP_LEN: 279, PLANAR: 284,
  PRED: 317, TILE_W: 322, TILE_H: 323, TILE_OFF: 324, TILE_LEN: 325, FORMAT: 339,
  SCALE: 33550, TIE: 33922, NODATA: 42113,
};
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };

function readIfd(dv, off, le) {
  const n = dv.getUint16(off, le), tags = {};
  for (let i = 0; i < n; i++) {
    const p = off + 2 + i * 12, tag = dv.getUint16(p, le), type = dv.getUint16(p + 2, le), count = dv.getUint32(p + 4, le);
    const sz = (SIZE[type] || 1) * count, at = sz <= 4 ? p + 8 : dv.getUint32(p + 8, le);
    const v = [];
    if (type === 2) {                                   // ASCII
      let s = ''; for (let k = 0; k < count; k++) { const c = dv.getUint8(at + k); if (c) s += String.fromCharCode(c); }
      tags[tag] = s; continue;
    }
    for (let k = 0; k < count; k++) {
      const q = at + k * (SIZE[type] || 1);
      v.push(type === 3 ? dv.getUint16(q, le) : type === 4 ? dv.getUint32(q, le) : type === 12 ? dv.getFloat64(q, le)
        : type === 11 ? dv.getFloat32(q, le) : type === 16 ? Number(dv.getBigUint64(q, le)) : dv.getUint8(q));
    }
    tags[tag] = count === 1 ? v[0] : v;
  }
  return tags;
}

/** TIFF's LZW (most significant bit first, codes grow one entry early). */
export function lzw(src, expected) {
  const out = new Uint8Array(expected);
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), len = new Int32Array(4096);
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; len[i] = 1; }
  let next = 258, width = 9, bitPos = 0, o = 0, old = -1;
  const total = src.length * 8;
  const write = (code) => {                             // the string of `code`, written backwards from its end
    const l = len[code];
    if (o + l > out.length) return -1;
    let c = code;
    for (let k = l - 1; k >= 0; k--) { out[o + k] = suffix[c]; c = prefix[c]; }
    o += l;
    return out[o - l];
  };
  while (bitPos + width <= total) {
    let code = 0;
    for (let b = 0; b < width; b++, bitPos++) code = (code << 1) | ((src[bitPos >> 3] >> (7 - (bitPos & 7))) & 1);
    if (code === 257) break;                             // end of information
    if (code === 256) { next = 258; width = 9; old = -1; continue; }   // clear
    if (old < 0) { if (write(code) < 0) break; old = code; continue; }
    let first;
    if (code < next) {
      first = write(code); if (first < 0) break;
    } else {                                             // the code being defined right now: old string + its first byte
      const l = len[old];
      let c = old; const start = o;
      if (o + l + 1 > out.length) break;
      for (let k = l - 1; k >= 0; k--) { out[start + k] = suffix[c]; c = prefix[c]; }
      first = out[start]; out[start + l] = first; o += l + 1;
    }
    if (next < 4096) {
      prefix[next] = old; suffix[next] = first; len[next] = len[old] + 1; next++;
    }
    old = code;
    if (next + 1 >= 1 << width && width < 12) width++;
  }
  return out;
}

async function inflate(src) {
  const ds = new DecompressionStream('deflate');
  const buf = await new Response(new Blob([src]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

/** Undo the floating point predictor (3) on one block: bytes were split by significance, then differenced. */
function unpredictFloat(bytes, w, h, spp, le) {
  const bps = 4, row = w * spp * bps, out = new Uint8Array(bytes.length);
  for (let r = 0; r < h; r++) {
    const o = r * row;
    for (let i = 1; i < row; i++) bytes[o + i] = (bytes[o + i] + bytes[o + i - 1]) & 255;
    for (let i = 0; i < w * spp; i++) {
      for (let b = 0; b < bps; b++) {                    // planes are stored most significant first
        out[o + i * bps + (le ? bps - 1 - b : b)] = bytes[o + b * w * spp + i];
      }
    }
  }
  return out;
}

/** Read a single-band GeoTIFF. Returns { width, height, data: Float32Array, origin: [e, n], res: [rx, ry], nodata }. */
export async function readGeoTiff(buffer) {
  const dv = new DataView(buffer), u8 = new Uint8Array(buffer);
  const order = dv.getUint16(0, false);
  const le = order === 0x4949;
  if (!le && order !== 0x4d4d) throw new Error('not a TIFF file');
  if (dv.getUint16(2, le) !== 42) throw new Error('BigTIFF or not a TIFF file');
  const t = readIfd(dv, dv.getUint32(4, le), le);
  const w = t[T.W], h = t[T.H], bits = [].concat(t[T.BITS])[0], comp = t[T.COMP] || 1, pred = t[T.PRED] || 1;
  const fmt = [].concat(t[T.FORMAT] || 1)[0], spp = t[T.SPP] || 1;
  if (spp !== 1 && t[T.PLANAR] !== 2) throw new Error('only one band is read');
  const tiled = t[T.TILE_W] != null;
  const bw = tiled ? t[T.TILE_W] : w, bh = tiled ? t[T.TILE_H] : (t[T.ROWS_STRIP] || h);
  const offs = [].concat(tiled ? t[T.TILE_OFF] : t[T.STRIP_OFF]), lens = [].concat(tiled ? t[T.TILE_LEN] : t[T.STRIP_LEN]);
  const across = Math.ceil(w / bw), bpp = bits / 8;
  const data = new Float32Array(w * h);
  const get = fmt === 3 && bits === 32 ? (d, p) => d.getFloat32(p, le) : fmt === 3 && bits === 64 ? (d, p) => d.getFloat64(p, le)
    : bits === 16 ? (fmt === 2 ? (d, p) => d.getInt16(p, le) : (d, p) => d.getUint16(p, le))
      : bits === 32 ? (fmt === 2 ? (d, p) => d.getInt32(p, le) : (d, p) => d.getUint32(p, le)) : (d, p) => d.getUint8(p);
  const blocks = Math.ceil(h / bh) * across;
  for (let b = 0; b < blocks; b++) {
    const raw = u8.subarray(offs[b], offs[b] + lens[b]);
    const rowsHere = tiled ? bh : Math.min(bh, h - Math.floor(b / across) * bh);
    const need = bw * rowsHere * bpp;
    let px = comp === 1 ? raw.slice() : comp === 5 ? lzw(raw, need) : comp === 8 || comp === 32946 ? await inflate(raw) : null;
    if (!px) throw new Error(`TIFF compression ${comp} is not read here`);
    if (pred === 3) px = unpredictFloat(px, bw, rowsHere, 1, le);
    const pv = new DataView(px.buffer, px.byteOffset, px.byteLength);
    const c0 = (b % across) * bw, r0 = Math.floor(b / across) * bh;
    for (let r = 0; r < rowsHere && r0 + r < h; r++) {
      let prev = 0;
      for (let c = 0; c < bw; c++) {
        let v = get(pv, (r * bw + c) * bpp);
        if (pred === 2) { v += prev; prev = v; }
        if (c0 + c < w) data[(r0 + r) * w + c0 + c] = v;
      }
    }
  }
  const scale = t[T.SCALE] || [1, 1], tie = t[T.TIE] || [0, 0, 0, 0, 0, 0];
  const nodata = typeof t[T.NODATA] === 'string' && t[T.NODATA].trim() ? +t[T.NODATA] : null;
  return { width: w, height: h, data, origin: [tie[3] - tie[0] * scale[0], tie[4] + tie[1] * scale[1]], res: [scale[0], scale[1]], nodata };
}
