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

/** the attitude Betaflight sends to the radio (degrees: roll right +, nose down +, heading clockwise) as a quaternion
 *  in the page's axes. Betaflight turns by the heading first, then the pitch, then the roll. */
export function fromAngles(roll, pitch, yaw) {
  const k = Math.PI / 360, sr = Math.sin(roll * k), cr = Math.cos(roll * k), sp = Math.sin(pitch * k), cp = Math.cos(pitch * k),
    sy = Math.sin(-yaw * k), cy = Math.cos(-yaw * k);
  const x = sr * cp * cy - cr * sp * sy, y = cr * sp * cy + sr * cp * sy, z = cr * cp * sy - sr * sp * cy, w = cr * cp * cy + sr * sp * sy;
  return [-y, z, -x, w];                                            // x forward, y left, z up  ->  x right, y up, z back
}

/** counts how often the drone went upside down: past 120 degrees, and back under 60 before the next one counts */
export function countOver() {
  let over = false, n = 0;
  return (deg) => { if (!over && deg > 120) { over = true; n++; } else if (over && deg < 60) over = false; return n; };
}

/** Plays angles that arrive unevenly at an even pace, a little late. add() takes the server's [number, second, roll,
 *  pitch, yaw]; at(now) gives the attitude for this moment, or null before the first one. Times in seconds. */
export function createPlayer() {
  let list = [], shift = null, late = 0.25;
  return {
    get late() { return late; },
    reset() { list = []; shift = null; late = 0.25; },
    add(turns, now, every) {
      for (const [, t, r, p, y] of turns) list.push({ t, q: fromAngles(r, p, y) });
      if (list.length > 60) list = list.slice(-60);
      if (!turns.length) return;
      const s = now - turns.at(-1)[1];                               // this page's clock against the server's
      shift = shift === null || s < shift ? s : shift + (s - shift) * 0.01;      // the quickest answer is the truest
      if (every) late += (Math.min(1.3, Math.max(0.2, every * 1.3 + 0.1)) - late) * 0.1;
    },
    at(now) {
      if (!list.length) return null;
      const t = now - shift - late;
      let i = list.length - 1;
      while (i > 0 && list[i].t > t) i--;
      const a = list[i], b = list[i + 1];
      return b && t > a.t ? between(a.q, b.q, (t - a.t) / (b.t - a.t)) : a.q;
    },
  };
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
