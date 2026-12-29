// fpv3d — the motion page: a blackbox flight without GPS (a tiny whoop) replayed in 3D: the drone as it turned, the
// push of each motor, the sticks, and the rotation, motors, battery and signal over time.
// Data: GET /api/motion/files, file?id= (reads the log the first time), flight?id=&n= (fpv3d/motion.py).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { esc } from '../core/esc.js';
import { getJSON } from '../core/net.js';
import { COL, fit } from '../battery/batchart.js';
import { around, valueAt, between, heading, tilt, balanceText, clock, envelope } from './pose.js';

const $ = (id) => document.getElementById(id);
const st = { files: [], open: null, busy: false, n: 0, d: null, t: 0, playing: false, speed: 1, last: 0, yaw: 0, seq: 0 };
const MOTOR_COL = ['#ff8a5c', '#4cc9f0', '#b388ff', '#3ddc84'];      // rear right, front right, rear left, front left
const AXIS_COL = ['#ff8a5c', '#4cc9f0', '#b388ff'];                  // roll, pitch, yaw

// ------------------------------------------------------------------------------------------------ the list of logs
const day = (d) => { const m = /^(\d{4}-\d\d-\d\d)_(\d\d)(\d\d)/.exec(d); return m ? `${m[1]}  ${m[2]}:${m[3]}` : d; };
const q = (o) => new URLSearchParams(o).toString();

function drawList() {
  if (!st.files.length) {
    $('logs').innerHTML = '<p class="muted">No blackbox saved yet. Plug the drone in, open a place, then <b>3 Review</b>, <b>Blackbox (USB)</b>.</p>';
    return;
  }
  $('logs').innerHTML = st.files.map((f, i) => `<div class="moLog ${f.id === st.open ? 'on' : ''}">
      <b>${esc(f.craft || 'Unnamed drone')}</b><span class="when">${esc(day(f.day))}  ${esc(f.file)}  ${(f.bytes / 1e6).toFixed(1)} MB</span>
      ${f.flights ? (f.flights.length ? f.flights.map((x) => `<button class="moFl ${f.id === st.open && x.n === st.n ? 'on' : ''}" data-f="${i}" data-n="${x.n}">
        <span>#${x.n}</span><span>${clock(x.seconds)}</span><span>${x.volts_min ? `${x.volts_min.toFixed(2)} V` : ''}</span></button>`).join('')
    : '<span class="muted">No flight long enough in this log.</span>')
    : `<button data-read="${i}" ${st.busy ? 'disabled' : ''}>${st.busy === f.id ? 'Reading…' : 'Read this log'}</button>`}</div>`).join('');
  $('logs').querySelectorAll('[data-read]').forEach((b) => b.addEventListener('click', () => readLog(st.files[b.dataset.read])));
  $('logs').querySelectorAll('[data-n]').forEach((b) => b.addEventListener('click', () => openFlight(st.files[b.dataset.f].id, +b.dataset.n)));
}

function hint(text, bad) {
  $('hintText').textContent = text; $('hintText').className = bad ? 'bad' : 'muted';
  $('hint').classList.toggle('hidden', !text);
}

async function readLog(f) {
  st.busy = f.id; drawList();
  hint(`Reading ${f.file}: about 4 seconds for each minute of flight, only this once.`);
  try {
    f.flights = (await getJSON(`/api/motion/file?${q({ id: f.id })}`)).flights;
    hint(f.flights.length ? '' : 'No flight long enough in this log.');
  } catch (e) { hint(`This log could not be read: ${e.message}`, true); }
  st.busy = false; drawList();
  if (f.flights?.length) await openFlight(f.id, f.flights.reduce((a, b) => (b.seconds > a.seconds ? b : a)).n);
}

async function openFlight(id, n) {
  const seq = ++st.seq;
  play(false);
  let d;
  try { d = await getJSON(`/api/motion/flight?${q({ id, n })}`); } catch (e) { hint(`This flight could not be opened: ${e.message}`, true); return; }
  if (seq !== st.seq) return;                                       // another flight was picked meanwhile
  Object.assign(st, { open: id, n, d, t: 0, yaw: heading(d.q[0]) ?? 0 });
  history.replaceState(null, '', `?${q({ log: id, n })}`);
  hint(''); $('stage').classList.remove('hidden');
  drawList(); drawFacts(); resize(); show();
}

// ------------------------------------------------------------------------------------------------ the drone in 3D
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, alpha: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
const orbit = new OrbitControls(camera, $('gl'));
orbit.enablePan = false; orbit.minDistance = 3; orbit.maxDistance = 14;
camera.position.set(0, 2.6, 5.6);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445044, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 6, 4); scene.add(sun);
const world = new THREE.Group();                                    // turned against the nose when the camera follows it
scene.add(world);
const grid = new THREE.GridHelper(16, 16, 0x7d8a78, 0x4b5648); grid.position.y = -1.9; world.add(grid);

const drone = new THREE.Group(); world.add(drone);
const push = [];                                                    // one column per motor: its height is the motor's work
(function build() {
  const mat = (c, o) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o });
  const frame = mat(0xb9c4b4), dark = mat(0x3a423a), nose = mat(0xffd23f);
  const box = (w, h, l, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m); b.position.set(x, y, z); drone.add(b); return b; };
  box(0.62, 0.16, 0.95, dark, 0, 0, 0);
  box(0.44, 0.24, 1.0, frame, 0, -0.2, 0.05);                       // the battery, underneath
  box(0.36, 0.34, 0.42, nose, 0, 0.24, -0.24).rotation.x = -0.35;   // the camera's canopy: yellow is the front
  [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([x, z], m) => {     // Betaflight's order: 1 rear right … 4 front left
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.055, 10, 40), z < 0 ? nose : frame);
    ring.rotation.x = Math.PI / 2; ring.position.set(x * 0.78, 0, z * 0.78); drone.add(ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 32), new THREE.MeshBasicMaterial({ color: MOTOR_COL[m], transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    disc.rotation.x = -Math.PI / 2; disc.position.copy(ring.position); drone.add(disc);
    const arm = box(0.1, 0.07, 0.9, dark, x * 0.42, 0, z * 0.42); arm.rotation.y = Math.atan2(x, z);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1, 12).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: MOTOR_COL[m] }));
    col.position.copy(ring.position); drone.add(col); push.push(col);
  });
}());

function resize() {
  const w = $('view').clientWidth, h = $('view').clientHeight;
  if (!w || !h) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  drawCharts();
}

// ------------------------------------------------------------------------------------------------ the charts
let base = null;                                                    // the charts without the cursor
const M = { l: 44, r: 12 };

function lanes(d) {
  const out = [{ name: 'rotation, °/s', keys: ['roll', 'pitch', 'yaw'], cols: AXIS_COL, s: d.gyro, sym: true }];
  if (d.motors) out.push({ name: 'motors, %', keys: ['1 rear right', '2 front right', '3 rear left', '4 front left'], cols: MOTOR_COL, s: d.motors, lo: 0, hi: 100 });
  if (d.volts) out.push({ name: 'battery, V', keys: [], cols: [COL.volt], s: [d.volts] });
  if (d.amps) out.push({ name: 'current, A', keys: [], cols: [COL.cur], s: [d.amps], lo: 0 });
  if (d.signal) out.push({ name: 'signal, %', keys: [], cols: [COL.good], s: [d.signal], lo: 0, hi: 100 });
  return out;
}

function drawCharts() {
  const d = st.d;
  if (!d) return;
  const L = lanes(d), { g, w, h } = fit($('charts')), H = h / L.length;
  L.forEach((ln, k) => {
    const y0 = k * H + 18, y1 = (k + 1) * H - 6;
    const env = ln.s.map((s) => envelope(s, 0, d.n, Math.max(50, Math.min(Math.round(w - M.l - M.r), d.n))));
    let lo = ln.lo ?? Math.min(...env.flat().map((e) => e[0])), hi = ln.hi ?? Math.max(...env.flat().map((e) => e[1]));
    if (ln.sym) { hi = Math.max(50, hi, -lo); lo = -hi; }
    if (hi - lo < 0.5) hi = lo + 0.5;
    const y = (v) => y1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * (y1 - y0);
    g.strokeStyle = COL.grid; g.lineWidth = 1;
    g.beginPath(); [lo, (lo + hi) / 2, hi].forEach((v) => { g.moveTo(M.l, y(v)); g.lineTo(w - M.r, y(v)); }); g.stroke();
    g.fillStyle = COL.text; g.font = '12px ui-monospace, Consolas, monospace'; g.textAlign = 'right';
    const f = (v) => (hi - lo < 8 ? v.toFixed(1) : String(Math.round(v)));
    g.fillText(f(hi), M.l - 6, y0 + 5); g.fillText(f(lo), M.l - 6, y1 + 3);
    g.textAlign = 'left'; g.fillText(ln.name, M.l, y0 - 5);
    let kx = M.l + g.measureText(ln.name).width + 18;
    ln.keys.forEach((full, i) => { const name = w < 560 ? full.replace(/ (\w)\w* (\w)\w*/, (_, a, b) => ` ${a}${b}`.toUpperCase()) : full; g.fillStyle = ln.cols[i]; g.fillText(name, kx, y0 - 5); kx += g.measureText(name).width + 14; });
    env.forEach((e, i) => {
      g.strokeStyle = ln.cols[i]; g.lineWidth = 1.2; g.beginPath();
      e.forEach(([a, b], c) => { const x = M.l + (c + 0.5) / e.length * (w - M.l - M.r); if (c) g.lineTo(x, y(a)); else g.moveTo(x, y(a)); g.lineTo(x, y(b)); });
      g.stroke();
    });
  });
  base = g.getImageData(0, 0, $('charts').width, $('charts').height);
  cursor();
}

function cursor() {
  if (!base) return;
  const cv = $('charts'), g = cv.getContext('2d'), w = cv.clientWidth, k = cv.width / w;
  g.putImageData(base, 0, 0);
  const x = M.l + st.t / st.d.facts.seconds * (w - M.l - M.r);
  g.save(); g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = COL.fg; g.fillRect(Math.min(x, w - M.r) - 0.75, 0, 1.5, cv.clientHeight); g.restore();
}

// ------------------------------------------------------------------------------------------------ one moment
function show() {
  const d = st.d;
  if (!d) return;
  const [i, j, f] = around(st.t, d.rate, d.n), qn = between(d.q[i], d.q[j], f);
  drone.quaternion.set(...qn);
  st.yaw = heading(qn) ?? st.yaw;
  world.rotation.y = $('follow').checked ? -st.yaw : 0;
  const mo = d.motors ? d.motors.map((s) => valueAt(s, st.t, d.rate)) : [0, 0, 0, 0];
  push.forEach((c, m) => { c.visible = !!d.motors; c.scale.y = Math.max(0.02, mo[m] / 100 * 1.6); });
  $('sticks').classList.toggle('hidden', !d.sticks);
  if (d.sticks) {                                                   // mode 2: throttle and yaw left, pitch and roll right
    const [r, p, y, t] = d.sticks.map((s) => valueAt(s, st.t, d.rate)), at = (v) => 30 + 25 * Math.min(1, Math.max(-1, v));
    $('stL').setAttribute('cx', at(y)); $('stL').setAttribute('cy', at(1 - 2 * t));
    $('stR').setAttribute('cx', at(r)); $('stR').setAttribute('cy', at(-p));
  }
  const v = valueAt(d.volts, st.t, d.rate), a = valueAt(d.amps, st.t, d.rate), s = valueAt(d.signal, st.t, d.rate), g = valueAt(d.g, st.t, d.rate);
  $('now').textContent = [`tilt    ${Math.round(tilt(qn))}°`, g != null && `force   ${g.toFixed(1)} g`, v != null && `battery ${v.toFixed(2)} V`,
    a != null && `current ${a.toFixed(1)} A`, s != null && `signal  ${Math.round(s)} %`].filter(Boolean).join('\n');
  $('clock').textContent = clock(st.t);
  $('seek').value = Math.round(st.t / d.facts.seconds * 1000);
  $('seek').setAttribute('aria-valuetext', clock(st.t));
  cursor();
}

function drawFacts() {
  const f = st.d.facts, cell = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  $('facts').innerHTML = [cell('Length', clock(f.seconds)), cell('Fastest turn', `${f.fastest} °/s`), cell('Upside down', `${f.upside_s.toFixed(1)} s`),
    f.volts_min != null && cell('Lowest battery', `${f.volts_min.toFixed(2)} V`), f.amps_max != null && cell('Highest current', `${f.amps_max.toFixed(1)} A`),
    f.signal_min != null && cell('Weakest signal', `${Math.round(f.signal_min)} %`)].filter(Boolean).join('');
  $('balance').textContent = balanceText(f.balance);
  $('balance').classList.toggle('look', !!f.balance && Math.max(...f.balance) - Math.min(...f.balance) >= 10);
  $('marks').innerHTML = f.events.map((e, i) => `<button data-e="${i}">${clock(e.t)}  ${esc(e.text)}</button>`).join('');
  $('marks').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => go(f.events[b.dataset.e].t - 0.5)));
}

// ------------------------------------------------------------------------------------------------ playing
function go(t) { if (st.d) { st.t = Math.min(Math.max(t, 0), st.d.facts.seconds); show(); } }
function play(on) {
  if (on && st.t >= st.d.facts.seconds - 0.05) st.t = 0;
  st.playing = on; st.last = performance.now(); $('play').textContent = on ? 'Pause' : 'Play';
}
function frame(now) {
  requestAnimationFrame(frame);
  if (!st.d || document.hidden) { st.last = now; return; }
  if (st.playing) {
    go(st.t + Math.min(0.25, Math.max(0, now - st.last) / 1000) * st.speed);
    if (st.t >= st.d.facts.seconds) play(false);
  }
  st.last = now;
  orbit.update(); renderer.render(scene, camera);
}

$('play').addEventListener('click', () => play(!st.playing));
$('seek').addEventListener('input', () => go($('seek').value / 1000 * st.d.facts.seconds));
$('follow').addEventListener('change', show);
document.querySelectorAll('.speeds button').forEach((b) => b.addEventListener('click', () => {
  st.speed = +b.dataset.s; document.querySelectorAll('.speeds button').forEach((x) => x.classList.toggle('on', x === b));
}));
const jump = (e) => { const r = $('charts').getBoundingClientRect(); go((e.clientX - r.left - M.l) / (r.width - M.l - M.r) * st.d.facts.seconds); };
$('charts').addEventListener('pointerdown', (e) => { $('charts').setPointerCapture(e.pointerId); jump(e); });
$('charts').addEventListener('pointermove', (e) => { if (e.buttons) jump(e); });
addEventListener('keydown', (e) => {
  if (!st.d || /^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(document.activeElement?.tagName)) return;
  if (e.key === ' ') { e.preventDefault(); play(!st.playing); }
  if (e.key === 'ArrowLeft') go(st.t - 1);
  if (e.key === 'ArrowRight') go(st.t + 1);
});
new ResizeObserver(resize).observe($('view'));
new MutationObserver(drawCharts).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
requestAnimationFrame(frame);

(async () => {
  try { st.files = await getJSON('/api/motion/files'); } catch (e) {
    $('logs').innerHTML = ''; hint(`The saved logs could not be listed: ${e.message}. This page needs the Alpline app.`, true); return;
  }
  drawList();
  const want = new URLSearchParams(location.search), f = st.files.find((x) => x.id === want.get('log'));
  if (f?.flights?.some((x) => x.n === +want.get('n'))) await openFlight(f.id, +want.get('n'));
  else if (!st.files.length) hint('');
})();
