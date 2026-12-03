// fpv3d — where the live drone is between two GPS positions, and how it moves to the next one.
// Radio telemetry can bring a GPS position only every ~3 s (ELRS at a low telemetry ratio: the field test of
// 29 Nov 2026 had 2.9 s). Going straight on the last heading and then jumping to the next fix made the drone hop by
// tens of metres in every turn. Now the path follows the turn the last two fixes show, and a new fix is reached by a
// short glide from where the drone is drawn, not by a jump. Pure functions: tests/test_warn.mjs checks them in Node.

const D2R = Math.PI / 180;
export const MAX_TURN = 60;          // deg/s: faster than this between two fixes is noise or a flip, not a turn
export const GLIDE_MS = 700;         // a new fix is reached in this time
export const NO_GLIDE_M = 300;       // farther than this (reconnect, a bad fix): jump, a glide would cross the map

// turn rate (deg/s, + = clockwise seen from above) between two fixes {t, heading, speed}; 0 when it cannot be told
export function turnRate(prev, cur) {
  if (!prev || !cur || prev.speed < 3 || cur.speed < 3) return 0;      // slow: the GPS heading wanders
  const dt = cur.t - prev.t;
  if (!(dt > 0.05 && dt <= 6)) return 0;
  const dh = ((cur.heading - prev.heading + 540) % 360) - 180;
  return Math.max(-MAX_TURN, Math.min(MAX_TURN, dh / dt));
}

// position t seconds after fix c {x, y, z, heading (deg from north), speed (m/s), vz}, turning at omega deg/s
export function predict(c, t, omega = 0) {
  const h0 = c.heading * D2R, v = c.speed, z = c.z + (c.vz || 0) * t;
  if (Math.abs(omega) < 0.5) {
    return { x: c.x + v * Math.sin(h0) * t, y: c.y + v * Math.cos(h0) * t, z, heading: c.heading };
  }
  const w = omega * D2R, h1 = h0 + w * t;                 // constant speed on a circle
  return { x: c.x + (v / w) * (Math.cos(h0) - Math.cos(h1)), y: c.y + (v / w) * (Math.sin(h1) - Math.sin(h0)), z,
    heading: ((c.heading + omega * t) % 360 + 360) % 360 };
}

// how much of the gap between the drawn drone and the new fix is still left, ms after the fix came (1 -> 0, eased)
export function glideLeft(ms) {
  const k = Math.min(1, Math.max(0, ms / GLIDE_MS));
  return (1 - k) * (1 - k) * (1 + 2 * k);                // smoothstep, reversed: no jerk at either end
}
