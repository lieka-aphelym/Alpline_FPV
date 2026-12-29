// fpv3d: automated checks for the pilot warnings (warn.js) and the small pure helpers (radio range, file names).
// No browser, no 3D, no sound card: the scene, the clock, the speech and the audio are fakes, so every case is the
// same each time. Runs two ways:
//   python tests/run_all.py            (uses Node when it is installed)
//   http://localhost:8000/viewer/test/  (any browser, while the server runs)
import { createWarner } from '../js/drone/warn.js';
import { linkBudget, rangeFor, presetIndex, presetKind, presetValues, PRESETS, fsplDb } from '../js/view/links.js';
import { slugify, noEmoji } from '../js/view/rename.js';
import { telName } from '../js/view/hud.js';
import { createBatteryWatch } from '../js/battery/batwarn.js';
import { turnRate, predict, glideLeft, GLIDE_MS } from '../js/drone/glide.js';
import { createLinkWatch } from '../js/drone/linkwatch.js';
import { around, between, heading, tilt, balanceText, clock, envelope, fromAngles, countOver, createPlayer } from '../js/motion/pose.js';
import { flightKind, flightLabel, flightWhen, groupFlights } from '../js/view/flightlist.js';
import { shortDay, splitName, placeTitle, zoneDays, zoneWord, placeState } from '../js/map/places.js';
import { contourSegments, ringStep, spotHeights, placeLabel, clampView, fmtCoord, smoothGrid, steepness, contourInterval, hillshade } from '../js/view/flatmap.js';

// ------------------------------------------------------------ fakes
// Terrain flat at 1000 m. The scene is 2000 x 2000 m. East of x = 1000 a hill blocks the view: no line of sight
// below 30 m above ground (from x = 1500: below 200 m, too high to climb, so the warning must say turn).
const GROUND = 1000;
const ceilAt = (_k, x) => (x >= 1500 ? 200 : x >= 1000 ? 30 : 0);
function fakeScene({ vol = true } = {}) {
  return { S: { W: 2000, H: 2000, vol: vol ? { ceilAt } : null }, demHeight: () => GROUND };
}
function installFakes() {
  const g = globalThis, saved = {}, rec = { tones: [], spoken: [], clock: 10000 };
  const put = (k, v) => { saved[k] = Object.getOwnPropertyDescriptor(g, k); Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  const store = new Map();
  put('localStorage', { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) });
  put('performance', { now: () => rec.clock });
  class Param { constructor() { this.value = 0; } setValueAtTime(v) { this.first ??= v; this.value = v; } linearRampToValueAtTime() {} exponentialRampToValueAtTime() {} }
  class Node_ { connect(x) { return x; } }
  put('AudioContext', class {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = new Node_(); }
    createOscillator() { const o = new Node_(); o.type = 'sine'; o.frequency = new Param(); o.start = () => rec.tones.push({ f: o.frequency.first, type: o.type }); o.stop = () => {}; return o; }
    createGain() { const n = new Node_(); n.gain = new Param(); return n; }
    createStereoPanner() { const n = new Node_(); n.pan = new Param(); return n; }
  });
  put('SpeechSynthesisUtterance', class { constructor(t) { this.text = t; } });
  put('speechSynthesis', { speak: (u) => rec.spoken.push(u.text), cancel: () => {}, getVoices: () => [] });
  if (typeof g.window === 'undefined') put('window', g);
  rec.restore = () => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; } };
  return rec;
}
// which command sound a tone belongs to (first note of each sound in warn.js)
const SOUND_OF = (t) => (t.f === 450 ? 'climb' : t.f === 1500 ? 'turn' : t.f === 950 ? 'back' : t.f === 150 ? 'blind'
  : t.f === 330 ? 'weak' : t.f === 420 ? 'lost' : t.f === 880 && t.type === 'sine' ? 'clear' : t.f === 1046 ? 'battery'
  : t.f === 1320 || t.f === 784 || t.f === 523 ? null : `?${t.f}`);
const sounds = (rec) => rec.tones.map(SOUND_OF).filter(Boolean);

// drone states (x east, y north, z AMSL, velocity m/s, heading deg)
const st = (o) => ({ x: 500, y: 1000, z: GROUND + 50, vx: 0, vy: 0, vz: 0, heading: 90, ...o });
const east = (x, speed, agl = 20) => st({ x, z: GROUND + agl, vx: speed, heading: 90 });

// ------------------------------------------------------------ cases
const CASES = [];
const test = (name, fn) => CASES.push({ name, fn });
function eq(a, b, what = '') { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function ok(c, what) { if (!c) throw new Error(what); }

// the base model: no tolerance, not calm (the cases below check the geometry and the sounds as such);
// the calm behaviour of the field test has its own cases further down
function warner(mode = 'mixed', opts = {}) {
  const { S, demHeight } = fakeScene(opts);
  const w = createWarner({ S, demHeight, el: null });
  w.cfg.mode = mode; w.cfg.tolerance = opts.tolerance ?? 0; w.cfg.calm = opts.calm ?? false;
  return w;
}

// --- what the warning says (evaluate)
test('no 3D shadow data: never warns, says why', () => {
  const r = warner('mixed', { vol: false }).evaluate(st({}));
  eq(r.level, 'ok'); ok(/no 3D shadow/.test(r.detail), 'detail should explain');
});
test('on the ground: quiet', () => eq(warner().evaluate(st({ z: GROUND + 1 })).level, 'ok'));
test('hovering in sight: ok', () => eq(warner().evaluate(st({})).level, 'ok'));
test('outside the map is never "in sight"', () => {
  const r = warner().evaluate(st({ x: -50 }));
  eq(r.level, 'outside'); eq(r.action, 'Turn back to the map');
});
test('no line of sight now, small climb: "climb N" rounded up to 5 with the margin', () => {
  const r = warner().evaluate(st({ x: 1200, z: GROUND + 20 }));      // 10 m below the 30 m ceiling, +5 margin
  eq(r.level, 'blind'); eq(r.climb, 15); eq(r.action, 'Climb 15'); eq(r.text, 'No line of sight, climb 15');
});
test('no line of sight, too high to climb: a turn with a clock direction', () => {
  const r = warner().evaluate(st({ x: 1600, z: GROUND + 20, vx: 10, heading: 90 }));
  eq(r.level, 'blind'); ok(r.climb > 60, 'climb > 60');
  ok(/^(Turn|Bear) (left|right)$|^Turn back$/.test(r.action), `turn action, got ${r.action}`);
  ok(r.clock == null || (r.clock >= 1 && r.clock <= 12), 'clock 1..12');
});
test('blind zone in ~3 s: caution, climb ahead of time', () => {
  const r = warner().evaluate(east(940, 20));                          // reaches x = 1000 after 3 s
  eq(r.level, 'caution'); eq(r.action, 'Climb 15'); ok(Math.abs(r.tShadow - 3) < 0.3, `tShadow ${r.tShadow}`);
});
test('blind zone in ~1.5 s: urgent, "now"', () => {
  const r = warner().evaluate(east(970, 20));
  eq(r.level, 'urgent'); eq(r.short, 'Climb 15 now'); ok(/close/.test(r.text), 'says close');
});
test('blind zone beyond the look-ahead: no warning yet', () => eq(warner().evaluate(east(800, 20)).level, 'ok'));
test('flying away from the hill: ok', () => eq(warner().evaluate(st({ x: 950, z: GROUND + 20, vx: -20, heading: 270 })).level, 'ok'));
test('weak link (LQ 60): "Signal weak"; very weak (LQ 40): turn back', () => {
  const w = warner();
  eq(w.evaluate(st({ lq: 60 })).level, 'link');
  const r = w.evaluate(st({ lq: 40 }));
  eq(r.level, 'urgent'); eq(r.action, 'Turn back');
});
test('no line of sight wins over a weak link', () => eq(warner().evaluate(st({ x: 1200, z: GROUND + 20, lq: 40 })).level, 'blind'));
test('the look-ahead setting is used', () => {
  const w = warner(); w.cfg.lookahead = 2;
  eq(w.evaluate(east(940, 20)).level, 'ok');
});

// --- what the pilot hears (update + tick)
function fly(rec, w, states, ms = 100) {           // feed states every `ms`, tick the sound loop like live.js does
  for (const s of states) { rec.clock += ms; w.update(s); w.tick(rec.clock); }
}
const repeat = (s, n) => Array.from({ length: n }, () => s);
test('mixed: the sentence once, then the climb sound repeats, "Climb" after three sounds', (rec) => {
  const w = warner('mixed');
  fly(rec, w, repeat(east(940, 20), 1));
  eq(rec.spoken, ['Blind zone ahead, climb 15'], 'first');
  fly(rec, w, repeat(st({ x: 1200, z: GROUND + 20 }), 60));   // stay below the line of sight for 6 s
  ok(rec.spoken.filter((t) => t.startsWith('No line of sight')).length === 1, `sentence once: ${rec.spoken}`);
  ok(sounds(rec).filter((n) => n === 'climb').length >= 3, `climb sounds: ${sounds(rec)}`);
  ok(rec.spoken.includes('Climb'), `spoken "Climb" after 3 sounds: ${rec.spoken}`);
});
test('sounds only: never speaks, plays the climb sound right away', (rec) => {
  const w = warner('sounds');
  fly(rec, w, repeat(east(940, 20), 30));
  eq(rec.spoken, []); ok(sounds(rec)[0] === 'climb', `first sound ${sounds(rec)[0]}`);
});
test('back in sight after a warning: the "clear" sound', (rec) => {
  const w = warner('sounds');
  fly(rec, w, [east(940, 20)]);
  fly(rec, w, [st({})]);
  eq(sounds(rec).at(-1), 'clear');
});
test('a muted group stays silent: no sound and no voice for it', (rec) => {
  const w = warner('mixed'); w.setMuted('climb', true);
  fly(rec, w, repeat(east(940, 20), 30));
  eq(rec.spoken, []); ok(!sounds(rec).includes('climb'), 'no climb sound');
});
test('mode off: nothing at all', (rec) => {
  const w = warner('off');
  fly(rec, w, repeat(st({ x: 1200, z: GROUND + 20 }), 30));
  eq(rec.spoken, []); eq(sounds(rec), []);
});
test('telemetry lost: the long tone (even with everything else muted)', (rec) => {
  const w = warner('sounds'); ['climb', 'turns', 'back', 'blind', 'weak', 'clear'].forEach((g) => w.setMuted(g, true));
  w.lost('no telemetry');
  eq(sounds(rec), ['lost']); eq(w.level, 'lost');
});
test('settings are saved and come back', () => {
  const w = warner('sounds'); w.setMuted('turns', true); w.setScreen('compact');
  const { S, demHeight } = fakeScene();
  const w2 = createWarner({ S, demHeight, el: null });
  eq(w2.cfg.muted, ['turns']); eq(w2.cfg.screen, 'compact');
});
test('a flight never starts silent without saying so', () => {
  const w = warner('sounds'); w.setMuted('climb', true); w.setScreen('off');
  const out = w.silentSummary();
  ok(out.some((t) => /no voice/.test(t)) && out.some((t) => /climb/.test(t)) && out.some((t) => /no warning box/.test(t)), out.join(' | '));
  w.cfg.mode = 'off';
  ok(w.silentSummary()[0].includes('all warning sounds'), 'off is reported');
});
test('broken saved settings fall back to safe defaults', () => {
  localStorage.setItem('fpv3d:warn', JSON.stringify({ mode: 'loud', muted: 'x', screen: 'huge' }));
  const { S, demHeight } = fakeScene();
  const w = createWarner({ S, demHeight, el: null });
  eq([w.cfg.mode, w.cfg.muted, w.cfg.screen], ['mixed', [], 'full']);
});

// --- calm (default since the field test: the link held at LQ 100 % down to 18-25 m below the line of sight)
function calmWarner() {
  const { S, demHeight } = fakeScene();
  const w = createWarner({ S, demHeight, el: null });       // defaults: tolerance 20 m, calm
  w.cfg.mode = 'mixed';
  return w;
}
test('calm: 10 m below the line of sight is fine (the signal goes through 20 m)', () => {
  const w = calmWarner();
  eq([w.cfg.tolerance, w.cfg.calm], [20, true]);
  eq(w.evaluate(east(1100, 0.5, 20)).level, 'ok');          // needs 30 m there, flying at 20
  eq(w.evaluate(east(1600, 0.5, 20)).level, 'blind');       // needs 200 m: far too deep
});
test('calm: a predicted shadow while the real link is good: screen only, no sound', (rec) => {
  const w = calmWarner();
  const r = w.update({ ...east(1600, 0.5, 20), lq: 100 });
  eq([r.level, r.quiet], ['blind', true]); ok(/real link good/.test(r.detail), r.detail);
  for (let i = 0; i < 20; i++) { rec.clock += 500; w.tick(rec.clock); }
  eq(rec.spoken, []); eq(sounds(rec), []);
});
test('calm: the real link drops in the shadow: it speaks', (rec) => {
  const w = calmWarner();
  w.update({ ...east(1600, 0.5, 20), lq: 100 });
  rec.clock += 1000;
  const r = w.update({ ...east(1600, 0.5, 20), lq: 60 });
  eq(r.quiet, undefined); ok(rec.spoken.length === 1 && /No line of sight/.test(rec.spoken[0]), rec.spoken.join(' | '));
});
test('calm: flown with a good link deeper than the setting, the signal is trusted that deep', () => {
  const w = calmWarner();
  eq(w.evaluate(east(1100, 0.5, 5)).level, 'blind');        // 25 m below, setting 20
  w.update({ ...east(1100, 0.5, 5), lq: 95 });              // ... but the real link is fine there
  eq(w.tolerance.used, 25); eq(w.evaluate(east(1100, 0.5, 5)).level, 'ok');
  w.stop(); eq(w.tolerance.used, 20);                       // the next flight starts from the setting again
});
test('calm: in and out of the same shadow within 20 s is announced once, "clear" once', (rec) => {
  const w = calmWarner();
  w.update(east(1600, 0.5, 20)); rec.clock += 2000;        // simulator: no link quality, so it is heard
  w.update(east(500, 0.5, 20)); rec.clock += 3000;         // clear
  w.update(east(1600, 0.5, 20)); rec.clock += 2000;        // back in, 5 s later
  w.update(east(500, 0.5, 20));
  eq(rec.spoken.filter((t) => /No line of sight/.test(t)).length, 1);
  eq(sounds(rec).filter((s) => s === 'clear').length, 1);
});

// --- measured set: the radio's link statistics (linkwatch.js)
test('measured link: good, fading after 2 s under 90 %, weak, bad', () => {
  const lw = createLinkWatch();
  eq(lw.update({ lq: 100, snr: 10, rssi1: -77, rssi2: -81, tx_power: 10 }, 0).level, 'good');
  eq(lw.update({ lq: 85, snr: 4 }, 1).level, 'good');          // one dip is not news
  eq(lw.update({ lq: 84, snr: 4 }, 3.1).level, 'fading');
  eq(lw.update({ lq: 65 }, 4).level, 'weak');
  const b = lw.update({ lq: 40, snr: -4, tx_power: 500, down_lq: 30 }, 5);
  eq(b.level, 'bad'); ok(/telemetry LQ 30/.test(b.detail), b.detail);
  eq(lw.update({ lq: 100 }, 6).level, 'good');
});
test('measured link: low SNR only counts when the transmitter is out of power headroom', () => {
  const lw = createLinkWatch();
  eq(lw.update({ lq: 100, snr: 1, tx_power: 10 }, 0).level, 'good');   // the field test: SNR 1 dB at 10 mW, LQ 100 %
  eq(lw.update({ lq: 100, snr: 2, tx_power: 250 }, 1).level, 'fading');
  eq(lw.update(null, 2).level, 'none');
  eq(lw.silent(4).level, 'lost');
});

// --- battery (live telemetry)
const pack6 = (o = {}) => createBatteryWatch({ cells: 6, capacity: 1300, landPct: 80, low: 3.3, ...o });
test('battery: cells from the first voltage (Betaflight rule) when no pack is chosen', () => {
  for (const [v, n] of [[25.2, 6], [22.0, 6], [16.8, 4], [12.6, 3], [18.0, 5]]) {
    const w = createBatteryWatch(); w.update({ voltage: v, current: 0.5, mah: 0 }, 0); eq(w.cells, n);
  }
});
test('battery: half pack once, then land at 80 % with the mAh, repeated every 30 s', () => {
  const w = pack6(), said = [];
  for (let t = 0, mah = 0; t <= 400000; t += 1000, mah += 3) {
    const ev = w.update({ voltage: 6 * 3.8, current: 20, mah }, t);
    if (ev) said.push([Math.round(t / 1000), ev.text]);
  }
  eq(said[0], [217, 'Half pack']);
  eq(said[1], [347, 'Land now, 1041 milliamp hours']);
  eq(said[2], [377, 'Land now']);
  eq(said.filter(([, x]) => x === 'Half pack').length, 1);
});
test('battery: a short sag is not low; 2 s under the level is, repeated every 20 s', () => {
  const w = pack6();
  ok(w.update({ voltage: 6 * 3.25, current: 60, mah: 100 }, 0) === null, 'first moment');
  ok(w.update({ voltage: 6 * 3.6, current: 10, mah: 100 }, 1500) === null, 'recovered');
  ok(w.update({ voltage: 6 * 3.25, current: 60, mah: 110 }, 3000) === null, 'new dip');
  eq(w.update({ voltage: 6 * 3.25, current: 60, mah: 120 }, 5100)?.text, 'Battery low, land');
  ok(w.update({ voltage: 6 * 3.25, current: 60, mah: 130 }, 10000) === null, 'not again so soon');
  eq(w.update({ voltage: 6 * 3.25, current: 60, mah: 140 }, 25200)?.kind, 'low');
});
test('battery: critical when the resting voltage is under 3.4 V/cell', () => {
  const w = pack6({ irCell: 5 });
  ok(w.update({ voltage: 6 * 3.35, current: 2, mah: null }, 0) === null, 'needs 1 s');
  const ev = w.update({ voltage: 6 * 3.35, current: 2, mah: 900 }, 1200);
  eq([ev?.kind, ev?.text], ['critical', 'Battery critical, land now']);
});
test('battery: Li-ion levels: 3.1 V/cell is fine, under 2.9 V under load is low', () => {
  const li = pack6({ low: 2.9, critRest: 3.1, chemistry: 'liion' }), po = pack6();
  let liSaid = null, poSaid = null;
  for (let t = 0; t <= 3000; t += 500) { liSaid ||= li.update({ voltage: 6 * 3.1, current: 10, mah: null }, t); poSaid ||= po.update({ voltage: 6 * 3.1, current: 10, mah: null }, t); }
  ok(liSaid === null, 'Li-ion at 3.1 V: nothing'); eq(poSaid?.kind, 'critical');
  let low = null; for (let t = 10000; t <= 13000; t += 500) low ||= li.update({ voltage: 6 * 2.85, current: 30, mah: null }, t);
  eq(low?.kind, 'low');
});
test('battery: no capacity -> no mAh warnings; off -> nothing; no voltage -> nothing', () => {
  const w = createBatteryWatch({ cells: 6 });
  ok(w.update({ voltage: 22, current: 10, mah: 5000 }, 0) === null, 'no capacity');
  ok(pack6({ on: false }).update({ voltage: 18, current: 10, mah: 1200 }, 0) === null, 'off');
  ok(pack6().update({ voltage: null, current: 10, mah: 1200 }, 0) === null, 'no voltage');
});
test('battery: the warner speaks it after its sound; muted group stays silent', (rec) => {
  const { S, demHeight } = fakeScene();
  const w = createWarner({ S, demHeight, el: null });
  w.bat.set({ cells: 6, capacity: 1300 });
  w.battery({ voltage: 22.8, current: 15, mah: 700 }, 0);
  eq(sounds(rec), ['battery']);
  rec.tones.length = 0; w.setMuted('battery', true);
  ok(w.battery({ voltage: 22.8, current: 15, mah: 1100 }, 50000)?.kind === 'land', 'still reported');
  eq(sounds(rec), []);
});

// --- radio range, file names, info box
test('radio: range grows 2x for +6 dB, and matches free-space loss', () => {
  const l = { tx_power_dbm: 14, tx_gain_dbi: 2, rx_gain_dbi: 2, misc_losses_db: 1, rx_sensitivity_dbm: -90, fade_margin_db: 10 };
  const b = linkBudget(l), r = rangeFor(b, 5800);
  ok(Math.abs(fsplDb(r, 5800) - b) < 1e-6, 'fspl(range) = budget');
  const r2 = rangeFor(linkBudget({ ...l, tx_gain_dbi: 8 }), 5800);
  ok(Math.abs(r2 / r - 2) < 0.01, `ratio ${r2 / r}`);
});
test('radio: presets are recognised by band', () => {
  eq([presetKind(5800), presetKind(2400), presetKind(868), presetKind(1300)], ['video', 'ctl24', 'ctl900', 'other']);
  eq(presetIndex({ freq_mhz: 5800, tx_power_dbm: 10 * Math.log10(500), tx_gain_dbi: 2, rx_gain_dbi: 8 }), 4);
  eq(presetIndex({ freq_mhz: 5800, tx_power_dbm: 20, tx_gain_dbi: 7, rx_gain_dbi: 7 }), -1);
});
test('radio: a digital system reaches the range its maker gives, and is recognised again', () => {
  for (const pr of PRESETS.video.filter((x) => x.km)) {
    const v = presetValues(pr, 5800, 'video').values, km = rangeFor(linkBudget(v), 5800) / 1000;
    ok(Math.abs(km - pr.km) / pr.km < 0.05, `${pr.label}: ${km.toFixed(2)} km, rated ${pr.km} km`);
    eq(presetIndex({ freq_mhz: 5800, ...v }), PRESETS.video.indexOf(pr), pr.label);
  }
  const o4 = PRESETS.video.find((x) => x.label?.startsWith('DJI O4 Air Unit, CE'));
  ok(rangeFor(linkBudget(presetValues(o4, 5800, 'video').values), 5800) > 5 * rangeFor(linkBudget(presetValues(PRESETS.video[0], 5800, 'video').values), 5800),
    'the O4 reaches far beyond 25 mW analog');
});
test('file names: clean ASCII, no emoji', () => {
  eq(slugify('Vol au Säntis #2 🚁'), 'vol_au_santis_2');
  eq(noEmoji('Col 🏔️  du Pillon'), 'Col du Pillon');
});
test('live drone between two GPS fixes: follows the turn, glides to the next fix', () => {
  // 20 m/s heading north, then 2.9 s later heading east: a quarter turn, as the field test's 2.9 s telemetry had
  const a = { t: 0, heading: 0, speed: 20 }, b = { t: 2.9, heading: 90, speed: 20 };
  ok(Math.abs(turnRate(a, b) - 31.03) < 0.1, `turn ${turnRate(a, b)}`);
  eq(turnRate({ ...a, heading: 350 }, { ...b, heading: 10 }) > 0, true, 'through north: a small right turn');
  eq(turnRate({ ...a, speed: 1 }, b), 0, 'slow: no turn from a wandering heading');
  eq(turnRate(a, { ...b, t: 20 }), 0, 'fixes too far apart');
  eq(turnRate(a, { ...b, heading: 270, t: 1 }), -60, 'capped');
  const c = { x: 0, y: 0, z: 100, heading: 0, speed: 20, vz: 1 };
  const s = predict(c, 2, 0);
  ok(Math.abs(s.x) < 1e-9 && Math.abs(s.y - 40) < 1e-9 && s.z === 102, 'straight on: 40 m north, 2 m up');
  const q = predict(c, 3, 30);                            // 90 deg right at 30 deg/s: radius 20/(pi/6) = 38.2 m
  ok(Math.abs(q.x - 38.2) < 0.1 && Math.abs(q.y - 38.2) < 0.1 && Math.abs(q.heading - 90) < 1e-9, `turn: ${q.x}, ${q.y}`);
  const l = predict(c, 3, -30);
  ok(Math.abs(l.x + 38.2) < 0.1 && Math.abs(l.y - 38.2) < 0.1, 'left turn mirrors it');
  eq(glideLeft(0), 1); eq(glideLeft(GLIDE_MS), 0); eq(glideLeft(-5), 1); eq(glideLeft(5000), 0);
  ok(Math.abs(glideLeft(GLIDE_MS / 2) - 0.5) < 1e-9, 'half way at half time');
});
test('info box: simulator columns hidden, known columns named', () => {
  eq(telName('RQly_%'), 'Control LQ|%'); eq(telName('LQ_sim_Video_5_8'), null); eq(telName('my_col'), 'my col');
});

test('review list: kinds, readable names, one row for the live and blackbox logs of one flight', () => {
  const T = (name, source = '', dur = 60) => ({ name, source, file: `tracks/${name}.json`, duration_s: dur, max_dist_m: 100 });
  eq(flightKind(T('001_lake_live_2026-11-29_1445')), 'live'); eq(flightKind(T('001_lake_bb_2026-11-29_1446')), 'blackbox');
  eq(flightKind(T('001_lake_sim_2026-10-12_1010')), 'sim'); eq(flightKind(T('east_ridge')), 'log');
  eq(flightLabel(T('001_lake_live_2026-11-29_1445'), '001_lake'), '', 'an automatic name says nothing');
  eq(flightLabel(T('001_lake_live_2026-11-29_1517_rescue'), '001_lake'), 'rescue', "the owner's word stays");
  const days = groupFlights([T('001_lake_live_2026-11-29_1445'), T('001_lake_bb_2026-11-29_1446'), T('001_lake_live_2026-11-29_1546'),
    T('001_lake_sim_2026-10-12_1010')], '001_lake');
  eq(days.length, 2, 'two days'); eq(days[0].rows.length, 2, 'the live and blackbox logs of 14:45 share a row');
  eq(days[0].rows[0].parts.map((p) => p.kind).join(','), 'blackbox,live', 'the blackbox first'); eq(days[0].rows[1].n, 2);
  ok(days[0].date > days[1].date, 'newest day first');
});
test('flight list: a day without a time is read, and leaves the name (polish list F4)', () => {
  const T = (name) => ({ name, file: `tracks/${name}.json` });
  eq(flightLabel(T('2026-11-29_vol1_live'), '001_lake'), 'vol1', 'the date is shown apart, not in the name');
  eq(flightLabel(T('NIMBUS_20261004_flight2_full_10hz'), '001_lake'), 'NIMBUS flight2 full 10hz');
  const w = flightWhen(T('NIMBUS_20261004_flight2_full_10hz'));
  ok(w && w.noTime && w.getMonth() === 9 && w.getDate() === 4, 'a compact day: 4 October, no time');
  eq(flightWhen(T('east_ridge_12345678')), null, 'not a date: month 56');
  const days = groupFlights([T('2026-11-29_vol1_live'), T('2026-11-29_vol1_blackbox'), T('2026-11-29_vol2_live')], '001_lake');
  eq(days.length, 1, 'one day');
  eq(days[0].rows.map((r) => r.label).join(','), 'vol1,vol2', 'vol1 live and blackbox share a row, vol2 stays apart');
});
test('flat map: contour lines every step, the index lines apart, rings that fit', () => {
  // a plane rising 1 m per cell to the east, 4 x 3 cells from 0 to 30 m: lines at 10 and 20 m, the 0 and 30 m edges touch
  const h = new Float32Array([0, 10, 20, 30, 0, 10, 20, 30, 0, 10, 20, 30]);
  const c = contourSegments(h, 4, 3, 5, 2);
  ok(c.thin.length > 0 && c.thick.length > 0, `segments ${c.thin.length} ${c.thick.length}`);
  eq(c.thin.length % 4, 0); ok(c.thick.every((v, i) => i % 2 || Number.isInteger(v)), '10 and 20 m (index) fall on the grid');
  eq(ringStep(2000), 250); eq(ringStep(300), 50); eq(ringStep(40000), 5000);
  ok(c.marks.length > 0 && c.marks.length % 4 === 0, 'heights to print on the index lines');
  eq(c.marks[3] % 10, 0, 'a mark carries its level'); eq(Math.round(Math.abs(c.marks[2]) * 100), 157, 'a north-south line stands upright');
});
test('flat map: summits, labels that never cover each other, a view that stays on the map', () => {
  // two hills on a 30 x 30 grid: 200 m at (8, 8), 150 m at (22, 20); a bump of 5 m is not a summit
  const n = 30, h = new Float32Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    h[r * n + c] = Math.max(200 - 20 * Math.hypot(c - 8, r - 8), 150 - 20 * Math.hypot(c - 22, r - 20), 0) + (c === 2 && r === 27 ? 5 : 0);
  }
  const p = spotHeights(h, n, n, 4, 25, 10);
  eq(p.length, 2, `two summits ${JSON.stringify(p)}`); eq(p[0].slice(0, 2).join(), '8,8', 'the highest first'); eq(p[1][2], 150);
  const taken = [];
  ok(placeLabel(taken, [0, 0, 100, 20]), 'first label placed');
  ok(!placeLabel(taken, [90, 10, 50, 20]), 'an overlapping one is left out');
  ok(placeLabel(taken, [100, 0, 40, 20]), 'touching is fine'); eq(taken.length, 2);
  const ext = { x0: -1000, y0: -1000, x1: 3000, y1: 2000 };
  const v = clampView({ k: 1, cx: 9000, cy: -5000 }, ext, 800, 600);
  eq(v.cx, 2664, 'the screen stays on the map, a thin margin past the east edge'); eq(v.cy, -748, '(south)');
  eq(clampView({ k: 0.16, cx: 9000, cy: 0 }, ext, 800, 600).cx, 1000, 'zoomed out: the map in the middle');
  eq(+clampView({ k: 0.001, cx: 0, cy: 0 }, ext, 800, 600).k.toFixed(3), 0.16, 'no wider than the whole map');
  eq(fmtCoord(2567123.4), '2 567 123');
});
test('flat map: smoothed heights, an interval that follows zoom and slope, light from the north-west', () => {
  // a slope rising 1 m per metre to the east on 10 m cells, with a 6 m tree on one cell
  const n = 20, h = new Float32Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) h[r * n + c] = c * 10 + (r === 10 && c === 10 ? 6 : 0);
  const sm = smoothGrid(h, n, n, 1, 2);
  ok(Math.abs(sm[10 * n + 10] - 100) < 2, `the tree mostly gone ${sm[10 * n + 10]}`);
  ok(Math.abs(sm[5 * n + 5] - 50) < 1e-3, 'an even slope stays as it was');
  ok(Math.abs(steepness(sm, n, n, 10) - 1) < 0.05, 'one metre up per metre across');
  eq(contourInterval(1, 1), 10, 'close in: every 10 m'); eq(contourInterval(1, 0.5), 20); eq(contourInterval(1, 0.1), 100);
  eq(contourInterval(0.05, 0.1), 10, 'gentle ground keeps 10 m further out');
  const flat = hillshade(new Float32Array(9), 3, 3, 10);
  ok(Math.abs(flat[4] - Math.SQRT1_2) < 1e-6, 'flat ground: 0.71');
  const west = new Float32Array(9).map((_, i) => (i % 3) * 10), east = new Float32Array(9).map((_, i) => -(i % 3) * 10);   // rising east: faces west
  ok(hillshade(west, 3, 3, 10)[4] > hillshade(east, 3, 3, 10)[4], 'a slope facing west is lit more than one facing east');
});
test('places page: names, days, zones and the state of each place', () => {
  eq(splitName('007_pilatus').join('|'), '007|pilatus'); eq(splitName('test').join('|'), '|test');
  eq(placeTitle({ name: '001_lake', title: '001_LAKE' }), 'LAKE', 'a title that repeats the number reads without it');
  eq(placeTitle({ name: '002_naye', title: 'Rochers de Naye' }), 'Rochers de Naye');
  eq(shortDay('2026-11-29', 2026), '29 Nov'); eq(shortDay('2025-03-02', 2026), 'Mar 2025'); eq(shortDay(null), '');
  const now = Date.parse('2026-11-30T12:00');
  eq(zoneDays('2026-11-25 10:23', now), 5); eq(zoneDays(null, now), null);
  eq(zoneWord({ REQ_AUTHORISATION: 1, CONDITIONAL: 2 }, 3).join('|'), '1 to ask|warn', 'the worst kind first');
  eq(zoneWord({ PROHIBITED: 2 }, 2)[1], 'bad'); eq(zoneWord({}, 0).join('|'), 'none|ok'); eq(zoneWord({}, undefined)[0], 'unknown');
  eq(placeState({ built: true, brief: { zones_fetched: '2026-11-25 10:23' } }, now)[0], 'BUILT');
  eq(placeState({ built: true, brief: { zones_fetched: '2026-11-10 10:23' } }, now)[0], 'ZONES OLD', 'over a week: refresh before flying');
  eq(placeState({ built: false }, now)[0], 'NOT BUILT'); eq(placeState({ error: 'bad yaml' }, now)[1], 'bad');
});

test('motion page: orientation, heading and words', () => {
  const near = (a, b, what) => ok(Math.abs(a - b) < 1e-3, `${what}: ${a} is not ${b}`);
  const yaw = (d) => [0, Math.sin(d * Math.PI / 360), 0, Math.cos(d * Math.PI / 360)], roll = (d) => [0, 0, -Math.sin(d * Math.PI / 360), Math.cos(d * Math.PI / 360)];
  near(heading(between(yaw(0), yaw(90), 0.5)) * 180 / Math.PI, 45, 'half of a left turn');
  near(tilt(between(roll(0), roll(80).map((v) => -v), 0.5)), 40, 'the short way, even with the opposite sign');
  near(tilt(roll(180)), 180, 'upside down'); near(tilt(yaw(120)), 0, 'turning flat is not a tilt');
  eq(heading([Math.SQRT1_2, 0, 0, Math.SQRT1_2]), null, 'nose straight up: no heading');
  eq(around(99, 100, 50), [49, 49, 0], 'after the end'); eq(around(-1, 100, 50), [0, 1, 0]);
  eq(clock(67.34), '1:07.3'); eq(clock(59.99), '0:59.9');
  ok(/front left motor works at 53 % and the rear left at 35 %/.test(balanceText([43, 47, 35, 53])), 'names the two motors');
  ok(/about the same/.test(balanceText([40, 41, 39, 43])), 'an even drone'); eq(balanceText(null), '');
  eq(envelope([1, 5, 2, 9, 0, 3], 0, 6, 3), [[1, 5], [2, 9], [0, 3]], 'a short peak is kept');
});

test('motion live: angles from the radio, an even pace, turns counted once', () => {
  const near = (a, b, what, e = 1e-3) => ok(Math.abs(a - b) < e, `${what}: ${a} is not ${b}`);
  const turn = ([x, y, z, w], [a, b, c]) => {                        // a vector turned by a quaternion
    const t = [2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)];
    return [a + w * t[0] + y * t[2] - z * t[1], b + w * t[1] + z * t[0] - x * t[2], c + w * t[2] + x * t[1] - y * t[0]];
  };
  const nose = [0, 0, -1], right = [1, 0, 0];
  near(turn(fromAngles(90, 0, 0), right)[1], -1, 'roll right: the right side points down');
  near(turn(fromAngles(0, 90, 0), nose)[1], -1, 'nose down: the nose points down');
  near(turn(fromAngles(0, 0, 90), nose)[0], 1, 'heading east: the nose points right');
  const both = fromAngles(30, 40, 120);
  near(turn(both, nose)[1], -Math.sin(40 * Math.PI / 180), 'the pitch is the slope of the nose, whatever the roll');
  near(heading(both) * 180 / Math.PI, -120, 'and the heading stays the heading');
  near(tilt(fromAngles(180, 0, 77)), 180, 'upside down', 0.01);
  const n = countOver(); [0, 130, 110, 130, 50, 170, 0].forEach(n); eq(n(0), 2, 'a wobble is not a second turn');
  const p = createPlayer(); eq(p.at(5), null, 'nothing before the first angle');
  p.add([[1, 10, 0, 0, 0]], 100); p.add([[2, 10.1, 40, 0, 0]], 100.1);
  near(tilt(p.at(100.05 + p.late)), 20, 'half-way between two angles'); near(tilt(p.at(200)), 40, 'then it keeps the last one');
  p.add([[3, 10.2, 40, 0, 0]], 100.9); near(tilt(p.at(100.05 + p.late)), 20, 'one late answer hardly moves the clock', 5);
  for (let i = 0; i < 80; i++) p.add([[4 + i, 11 + i, 0, 0, 0]], 101 + i, 1); ok(p.late > 1.1, 'a slow radio is played later, not in jumps');
});

// ------------------------------------------------------------ runner
export async function runAll(log = console.log) {
  let passed = 0; const failed = [];
  for (const c of CASES) {
    const rec = installFakes();
    try { await c.fn(rec); passed++; log(`  ok    ${c.name}`); }
    catch (e) { failed.push(c.name); log(`  FAIL  ${c.name}\n        ${e.message}`); }
    finally { rec.restore(); }
  }
  log(`${passed} passed, ${failed.length} failed`);
  return { passed, failed };
}
