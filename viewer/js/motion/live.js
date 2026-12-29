// fpv3d — the live view of a drone without GPS (a tiny whoop): the angle the radio receives, shown in 3D as it
// arrives, with the battery, the signal and the mode, and spoken warnings. Any number of screens can follow.
// Data: POST /api/live/start {scene: null, source: 'serial', port}, GET /api/live/state?turns=N (fpv3d/live.py).
import { esc } from '../core/esc.js';
import { getJSON, postJSON } from '../core/net.js';
import { createBatteryWatch } from '../battery/batwarn.js';
import { createLinkWatch } from '../drone/linkwatch.js';
import { createDrone } from './drone3d.js';
import { createPlayer, countOver, fromAngles, tilt, clock } from './pose.js';

const $ = (id) => document.getElementById(id);
const SCREEN = Math.random().toString(36).slice(2, 10), KEEP = 'fpv3d:motionlive';
const st = { on: false, started: null, turn: 0, over: null, overN: 0, vmin: null, amax: null, state: null, said: {}, level: '', wake: null, missed: 0 };
const player = createPlayer(), link = createLinkWatch(), whoop = createDrone($('view'), $('gl'));
// 20 mOhm a cell: these small packs sag much more than the 5 mOhm of a big one, and would sound empty at every push
const battery = createBatteryWatch({ irCell: 20, half: false });
const MODES = { ANGL: 'Angle', STAB: 'Angle', HOR: 'Horizon', ACRO: 'Acro', AIR: 'Air', '!FS!': 'Failsafe', '!ERR': 'Cannot arm', WAIT: 'Waiting', TURT: 'Turtle' };
const now = () => performance.now() / 1000;

// ------------------------------------------------------------------------------------------------ settings
try { const k = JSON.parse(localStorage.getItem(KEEP) || '{}'); if (k.cells) $('cells').value = k.cells; if (k.voice === false) $('voice').checked = false; } catch { /* private mode */ }
function settings() {
  battery.reset(); battery.set({ cells: +$('cells').value });
  try { localStorage.setItem(KEEP, JSON.stringify({ cells: +$('cells').value, voice: $('voice').checked })); } catch { /* private mode */ }
}
$('cells').addEventListener('change', settings); $('voice').addEventListener('change', settings);
settings();

function say(text) {
  if (!$('voice').checked || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = 1.1;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}
/** says a warning again only after `every` seconds */
function warn(key, text, every = 10) {
  if (st.said[key] && now() - st.said[key] < every) return;
  st.said[key] = now(); say(text);
}
function msg(text, bad) { $('msg').textContent = text; $('msg').className = bad ? 'bad' : 'muted'; }

// ------------------------------------------------------------------------------------------------ connecting
async function ports() {
  try {
    const r = await getJSON('/api/live/ports');
    $('port').innerHTML = r.ports.map((p) => `<option value="${esc(p.device)}">${esc(p.device)}, ${esc(p.description)}${p.likely ? ' (radio?)' : ''}</option>`).join('')
      || '<option value="">no serial port found</option>';
    $('connect').disabled = !r.ports.length;
    msg(r.error || (r.ports.some((p) => p.likely) ? '' : 'Plug the radio in and choose "USB Serial (VCP)" on its screen, then Refresh.'), !!r.error);
  } catch (e) { msg(`The ports could not be listed: ${e.message}. This page needs the Alpline app.`, true); }
}
$('refresh').addEventListener('click', ports);
$('connect').addEventListener('click', async () => {
  $('connect').disabled = true; msg('Connecting…');
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));       // sound needs a click first
  try { await postJSON('/api/live/start', { scene: null, source: 'serial', port: $('port').value }); } catch (e) { msg(e.message, true); }
  $('connect').disabled = false;
});
$('stop').addEventListener('click', async () => { try { await postJSON('/api/live/stop', {}); } catch (e) { msg(e.message, true); } });

async function awake(on) {
  try {
    if (on && 'wakeLock' in navigator && !st.wake) { st.wake = await navigator.wakeLock.request('screen'); st.wake.addEventListener('release', () => { st.wake = null; }); }
    if (!on && st.wake) await st.wake.release();
  } catch { st.wake = null; }                                       // not allowed here (a phone over http)
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && st.on) awake(true); });

function begin(j) {
  Object.assign(st, { on: true, started: j.started, turn: 0, over: countOver(), overN: 0, vmin: null, amax: null, said: {}, level: '' });
  player.reset(); battery.reset(); link.reset(); awake(true); msg('');
  $('setup').classList.add('hidden'); $('running').classList.remove('hidden');
  $('stop').classList.toggle('hidden', !!j.scene);                 // a flight of a place is ended on its own page
  $('source').textContent = j.scene ? `Following the live flight of ${j.scene}` : `${j.port || 'Radio'} connected`;
}
function end(j) {
  st.on = false; awake(false);
  $('running').classList.add('hidden'); $('setup').classList.remove('hidden');
  state('', 'Not connected', ''); ports().then(() => { if (j.error) msg(j.error, true); });
}

// ------------------------------------------------------------------------------------------------ what arrives
async function poll() {
  let j = null;
  try { j = await getJSON(`/api/live/state?since=1000000000&screen=${SCREEN}&turns=${st.turn}`); st.missed = 0; } catch { st.missed++; }
  if (j) {
    if (j.running && (!st.on || j.started !== st.started)) { begin(j); setTimeout(poll, 0); return; }     // asks again from the first angle
    if (!j.running && st.on) end(j);
    if (st.on) update(j);
  } else if (st.missed === 10) state('bad', 'No answer from Alpline', 'Is it still running, and is this device on its network?');
  setTimeout(poll, st.on ? 90 : 1000);
}

function update(j) {
  const L = j.latest;
  st.state = j;
  player.add(j.turns, now(), j.turn_every);
  for (const [n, , r, p, y] of j.turns) { st.turn = n; st.overN = st.over(tilt(fromAngles(r, p, y))); }
  if (L.voltage > 1) st.vmin = Math.min(st.vmin ?? 99, L.voltage);
  if (L.current != null) st.amax = Math.max(st.amax ?? 0, L.current);

  const heard = j.turn_age != null && j.turn_age < Math.max(2, 3 * (j.turn_every || 0));
  const lk = link.update(L, now()), bat = heard ? battery.update(L, performance.now()) : null, b = battery.status;
  if (bat) say(bat.text);
  const cell = heard && b ? b.cell : null, low = cell != null && cell < battery.cfg.low;
  if (j.reconnecting) state('bad', 'Radio unplugged', 'Trying to get it back.');
  else if (j.turn_age == null) state('wait', 'Waiting for the drone', j.open_for > 8 ? (j.bytes ? 'The radio answers, the drone does not: is it powered, with its telemetry on?'
    : 'Nothing comes from the radio: is it set to "USB Serial (VCP)" with "Telemetry mirror"?') : 'The radio is connected.');
  else if (!heard) { state('bad', 'Drone lost', `Nothing for ${Math.round(j.turn_age)} s.`); warn('lost', 'Signal lost', 15); }
  else if (low) state('bad', 'Battery low', `${cell.toFixed(1)} V a cell`);
  else if (lk.level === 'bad' || lk.level === 'weak') { state(lk.level === 'bad' ? 'bad' : 'warn', lk.text, lk.detail); warn(lk.level, lk.text); }
  else state('good', 'Live', '');

  const slow = heard && j.turn_every > 0.4;
  $('slow').classList.toggle('hidden', !slow);
  if (slow) $('slow').textContent = `The angle arrives only every ${j.turn_every.toFixed(1)} s, so quick moves are missed. In the radio's ExpressLRS menu, a Telem Ratio of 1:2 makes it about 8 times a second (the sticks are then sent less often).`;
  $('view').classList.toggle('stale', !heard);
  const m = String(L.mode ?? ''), off = m.endsWith('*'), name = m.replace(/\*$/, '');
  const tile = (k, v, sub, bad) => `<div class="${bad ? 'bad' : ''}"><span>${k}</span><b>${v ?? '–'}</b><i>${sub || ''}</i></div>`;
  $('tiles').innerHTML = [
    tile('Battery', L.voltage > 1 ? `${L.voltage.toFixed(1)} V` : null, st.vmin != null ? `lowest ${st.vmin.toFixed(1)} V` : '', low),
    tile('Current', L.current != null ? `${L.current.toFixed(1)} A` : null, L.mah != null ? `${Math.round(L.mah)} mAh used` : ''),
    tile('Signal', L.lq != null ? `${Math.round(L.lq)} %` : null, L.rssi1 != null ? `${Math.max(L.rssi1, L.rssi2 || -999)} dBm` : '', lk.level === 'bad' || lk.level === 'weak'),
    tile('Mode', m ? esc(MODES[name] || name) : null, m ? (off ? 'disarmed' : '') : ''),
    tile('Upside down', `${st.overN}x`, 'since connected'),
    tile('Connected', clock(j.age).replace(/\.\d$/, ''), st.amax != null ? `highest ${st.amax.toFixed(1)} A` : ''),
  ].join('');
}

function state(level, text, detail) {
  $('state').className = level; $('stateText').textContent = text; $('stateMore').textContent = detail;
}

// ------------------------------------------------------------------------------------------------ the drone
function frame() {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const q = st.on ? player.at(now()) : null;
  whoop.show(q || [0, 0, 0, 1], null, $('follow').checked);
  $('tilt').textContent = q ? `tilt ${Math.round(tilt(q))}°` : '';
  whoop.render();
}
new ResizeObserver(() => whoop.resize()).observe($('view'));
whoop.resize(); requestAnimationFrame(frame);
state('', 'Not connected', ''); ports(); poll();
