// fpv3d — the motion page's arithmetic, without the page (tested in viewer/test/cases.js): the orientation between
// two samples, the heading the camera follows, and the sentences about the motors and the flight.

/** the samples around second `t`: [index, next index, share of the way], kept inside the flight */
export function around(t, rate, n) {
  const x = Math.min(Math.max(t * rate, 0), n - 1), i = Math.floor(x);
  return [i, Math.min(i + 1, n - 1), x - i];
}

/** a value of a series at second `t` (null when the log has no such series) */
export function valueAt(series, t, rate) {
  if (!series) return null;
  const [i, j, f] = around(t, rate, series.length);
  return series[i] + (series[j] - series[i]) * f;
}

/** the turn between two quaternions [x, y, z, w], the short way round (q and -q are the same orientation) */
export function between(a, b, f) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d *= s;
  let ka = 1 - f, kb = f;
  if (d < 0.9995) {
    const th = Math.acos(d), k = Math.sin(th);
    ka = Math.sin((1 - f) * th) / k; kb = Math.sin(f * th) / k;
  }
  const q = a.map((v, i) => ka * v + kb * s * b[i]), n = Math.hypot(...q);
  return q.map((v) => v / n);
}

/** where the nose points, seen from above (radians, 0 = away from the camera, left is positive), or null when it
 *  points almost straight up or down: the camera then keeps its last heading */
export function heading([x, y, z, w]) {
  const fx = -2 * (x * z + w * y), fz = -(1 - 2 * (x * x + y * y));
  return Math.hypot(fx, fz) < 0.25 ? null : Math.atan2(-fx, -fz);
}

/** tilt from level in degrees: 0 = level, 180 = upside down */
export function tilt([x, , z]) {
  return Math.acos(Math.min(1, Math.max(-1, 1 - 2 * (x * x + z * z)))) * 180 / Math.PI;
}

export const MOTORS = ['rear right', 'front right', 'rear left', 'front left'];      // Betaflight's order, 1 to 4

/** what the motors' averages in calm flight say, or '' when the log is too short to tell */
export function balanceText(b) {
  if (!b) return '';
  const hi = b.indexOf(Math.max(...b)), lo = b.indexOf(Math.min(...b)), gap = b[hi] - b[lo];
  if (gap < 10) return `The four motors work about the same in calm flight (${Math.round(b[lo])} to ${Math.round(b[hi])} %).`;
  return `In calm flight the ${MOTORS[hi]} motor works at ${Math.round(b[hi])} % and the ${MOTORS[lo]} at ${Math.round(b[lo])} %. `
    + 'They should be close: check the propellers, a tilted or worn motor, and where the battery sits.';
}

/** "0:07.3" */
export function clock(s) {
  const t = Math.max(0, s), m = Math.floor(t / 60);
  return `${m}:${(Math.floor((t - m * 60) * 10) / 10).toFixed(1).padStart(4, '0')}`;
}

/** lowest and highest value of each of `cols` slices of a series from sample a to b: what a chart line needs */
export function envelope(series, a, b, cols) {
  const out = [];
  for (let c = 0; c < cols; c++) {
    const i0 = Math.floor(a + (b - a) * c / cols), i1 = Math.max(i0 + 1, Math.ceil(a + (b - a) * (c + 1) / cols));
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i < i1 && i < series.length; i++) { if (series[i] < lo) lo = series[i]; if (series[i] > hi) hi = series[i]; }
    out.push(lo === Infinity ? out.at(-1) || [0, 0] : [lo, hi]);
  }
  return out;
}
