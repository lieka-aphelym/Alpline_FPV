// fpv3d — the field page (design F1b, chosen after the field test of 29 Nov 2026: the data was too small, spread over
// several tabs, and it was not clear whether the radio was linked or the flight saved). One screen around the 3D view:
//   top     a bar of dated states: radio, recording, GPS, battery, drone on USB
//   right   six big readouts: distance, height, speed, flight time, control link, video line of sight
//   bottom  the warning in words, today's flights (live log saved? blackbox in Alpline?), the big buttons
// It opens by itself when a live flight connects and stays until [leave field page], so the blackbox download after
// landing happens here too, in a large box. Wide screens only; the phone keeps its own layout.
import { esc } from '../core/esc.js';

const KEY = 'fpv3d:fieldPage';                 // "off" = don't open by itself on connect
const GREEN = 'ok', RED = 'rec', AMBER = 'warn', OFF = 'off';
const RANKED = { ok: 'No warning', outside: 'Outside the map', blind: 'No line of sight', caution: 'Shadow ahead', urgent: 'Turn back', link: 'Signal weak' };

export function createFieldPage({ $, S, onEnd, onConnect, onFollow, onBlackbox }) {
  const root = document.createElement('div');
  root.id = 'field';
  root.innerHTML = `
  <div id="fdBar" role="status" aria-live="polite">
    ${['radio:Radio', 'rec:Recording', 'gps:GPS', 'bat:Battery', 'usb:Drone USB'].map((p) => {
      const [k, l] = p.split(':');
      return `<div class="fdBlk" id="fd_${k}" data-s="off"><span class="fdLb">${l}</span><b class="fdSt">–</b><span class="fdDt">–</span></div>`;
    }).join('')}
    <div class="fdBrand"><span class="fdSt fdStencil">ALPLINE</span><span class="fdDt" id="fdWhere"></span></div>
  </div>
  <aside id="fdSide" aria-label="Flight readouts">
    <div class="fdCell"><span class="fdLb">Distance</span><span><b class="fdBig" id="fdDist">–</b><i id="fdDistU">m</i></span><div class="fdTick"><div id="fdDistBar"></div></div></div>
    <div class="fdCell"><span class="fdLb">Height</span><span><b class="fdBig" id="fdHeight">–</b><i>m agl</i></span><div class="fdTick"><div id="fdHeightBar"></div></div></div>
    <div class="fdCell"><span class="fdLb">Speed</span><span><b class="fdBig" id="fdSpeed">–</b><i>km/h</i></span><div class="fdTick"><div id="fdSpeedBar"></div></div></div>
    <div class="fdCell"><span class="fdLb">Flight time</span><b class="fdBig fdTime" id="fdTime">–</b><span class="fdDt" id="fdClimb"></span></div>
    <div class="fdCell"><span class="fdLb">Control link</span><span><b class="fdBig" id="fdLq">–</b><i>% LQ</i></span><span class="fdDt" id="fdLink"></span></div>
    <div class="fdCell"><span class="fdLb">Video</span><b class="fdSt fdSight" id="fdSight">–</b><span class="fdDt" id="fdSightDt"></span></div>
  </aside>
  <div id="fdFoot">
    <div class="fdLeft">
      <div id="fdWarn" class="fdWarnRow" data-s="ok"><span class="fdLb">Predicted</span><b class="fdSt" id="fdWarnTxt">No warning</b><span class="fdDt" id="fdWarnDt">from the terrain model</span></div>
      <div id="fdMeas" class="fdWarnRow" data-s="off"><span class="fdLb">Measured</span><b class="fdSt" id="fdMeasTxt">No link data</b><span class="fdDt" id="fdMeasDt">the radio's link statistics</span></div>
      <div class="fdTable"><table><thead><tr><th>Today</th><th>Flight</th><th>Kind</th><th>State</th><th>Length</th><th>Max</th></tr></thead>
        <tbody id="fdToday"></tbody></table></div>
    </div>
    <div class="fdRight">
      <div class="fdPackRow"><label class="fdLb" for="fdPack">Pack</label><select id="fdPack" title="The pack in the drone: the flight is saved with it, and its battery warnings use it"></select>
        <a href="packs.html" target="_blank" rel="noopener" title="Register your packs (capacity, cells, chemistry) and see their health">Packs</a></div>
      <button id="fdMain" class="fdBtn"><span id="fdMainTxt">Connect radio</span><span class="fdKey">F10</span></button>
      <button id="fdBB" class="fdBtn" disabled><span>Download blackbox</span><span class="fdKey">B</span></button>
      <span class="fdDt" id="fdBBHint">Plug the drone in with USB once landed: this button lights up.</span>
      <div class="fdLinks">
        <button id="fdPanel" title="The radio's port, the source and the pilot point">Connection</button>
        <button id="fdSim" title="A training flight over this terrain, with the radio or the keyboard">Training</button>
        <button id="fdLeave" title="Leave the field page: back to the usual view; the flight goes on">Leave</button>
      </div>
    </div>
  </div>
  <div id="fdBBBox" class="hidden" role="dialog" aria-label="Blackbox download">
    <div class="fdBBHead"><b class="fdSt">Blackbox</b><span class="fdDt" id="fdBBWhat"></span><button id="fdBBClose" aria-label="Close the blackbox box">[close]</button></div>
    <div id="fdBBLog" class="fdBBLog"></div>
  </div>
  <div id="fdView" role="group" aria-label="What the view shows"><button type="button" data-v="map">Map</button><button type="button" data-v="3d">3D</button></div>`;
  document.body.append(root);

  // On a phone the field page hides the top bar, and with it the Map button: this switch over the view (design M1)
  // presses the same styles as Settings, so the choice is kept everywhere. Map goes back to the last flat style used.
  let lastFlat = 'A';
  const syncView = () => {
    const s = document.body.dataset.style;
    if (s === 'A' || s === 'B') lastFlat = s;
    root.querySelectorAll('#fdView button').forEach((b) => {
      const on = (b.dataset.v === '3d') === (s === 'C');
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  };
  $('fdView').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) document.querySelector(`#styleSeg button[data-v="${b.dataset.v === '3d' ? 'C' : lastFlat}"]`)?.click();
  };
  new MutationObserver(syncView).observe(document.body, { attributes: true, attributeFilter: ['data-style'] });
  syncView();

  const st = { on: false, live: false, drone: null, devTimer: null, start: null, elsewhere: null };
  const set = (k, s, word, detail) => {
    const el = $(`fd_${k}`); el.dataset.s = s;
    el.querySelector('.fdSt').textContent = word; el.querySelector('.fdDt').textContent = detail;
  };
  const bar = (id, v, max) => { $(id).style.width = `${Math.max(0, Math.min(100, (v / max) * 100))}%`; };

  function show(on) {
    st.on = on;
    document.body.classList.toggle('field-on', on);
    document.body.classList.remove('field-panel');
    dispatchEvent(new CustomEvent('fieldpage', { detail: on }));   // the modes follow: the field page is FLY
    clearInterval(st.devTimer);
    if (on) { devices(); st.devTimer = setInterval(devices, 4000); today(); idle(); packs(); }
    S.requestRender?.(400);
    dispatchEvent(new Event('resize'));                   // the 3D view takes its new size
  }
  function idle() {                                       // nothing from the radio (yet)
    if (st.live) return;
    const e = st.elsewhere;
    if (e) {                                              // the radio is already flying on another screen
      set('radio', AMBER, e.here ? '▲ Live elsewhere' : `▲ Live in ${e.scene || 'another place'}`,
        e.here ? `${e.label}, started on another screen` : 'open that place to follow it');
      set('rec', OFF, '□ Elsewhere', 'saved by the other screen');
      set('gps', OFF, '–', 'no data'); set('bat', OFF, '–', 'no data');
      $('fdMainTxt').textContent = e.here ? 'Follow this flight' : `Open ${e.scene || 'that place'}`;
      $('fdMain').dataset.s = 'go';
      return;
    }
    set('radio', OFF, '□ Not linked', `${$('livePort')?.value || 'no port picked'}, press Connect`);
    set('rec', OFF, '□ Not recording', $('liveSave')?.checked ? 'starts with the flight' : 'saving is off');
    set('gps', OFF, '–', 'no data'); set('bat', OFF, '–', 'no data');
    $('fdMainTxt').textContent = 'Connect radio';
    $('fdMain').dataset.s = 'go';
  }

  // ---------------------------------------------------------------- from the live flight
  function linked({ follow, label }) {
    st.live = true; st.follow = follow; st.start = null;
    $('fdMainTxt').textContent = follow ? 'Stop following' : 'End flight and save';
    $('fdMain').dataset.s = 'end';
    if (!st.on && !off()) show(true);
    $('fdWhere').textContent = [S.meta?.name, label].filter(Boolean).join(', ');
  }
  function unlinked() { st.live = false; idle(); today(); }
  // a flight another screen started (live.js asks the server every few seconds): {here, scene, label} or null
  function elsewhere(e) {
    const was = JSON.stringify(st.elsewhere);
    st.elsewhere = e || null;
    if (st.on && !st.live && JSON.stringify(st.elsewhere) !== was) idle();
  }
  function main() {
    const e = st.elsewhere;
    if (st.live) onEnd();
    else if (e?.here) onFollow();
    else if (e) location.href = `?scene=${encodeURIComponent(e.scene || '')}&mode=fly`;
    else onConnect();
  }
  function status({ frameAge, lost, sats, gpsAge, gpsEvery, points, csv, recording, follow, screens }) {
    if (!st.on) return;
    if (lost) set('radio', RED, '■ Signal lost', frameAge != null ? `nothing for ${Math.round(frameAge)} s` : 'no data');
    else if (frameAge == null) set('radio', AMBER, '▲ Waiting', 'radio open, no data yet');
    else set('radio', GREEN, '■ Linked', `last data ${frameAge.toFixed(1)} s ago${screens > 1 ? `, ${screens} screens` : ''}`);
    const file = csv ? csv.split(/[\\/]/).pop() : '';
    if (follow) set('rec', OFF, '□ Elsewhere', 'saved by the other screen');
    else if (recording) set('rec', RED, `● Rec ${points || 0} pts`, file ? `${file}${gpsAge != null ? `, ${gpsAge.toFixed(0)} s ago` : ''}` : 'no position yet');
    else set('rec', AMBER, '▲ Not saving', 'tick "save the flight" in settings');
    if (sats == null) set('gps', AMBER, '▲ No fix yet', gpsEvery ? `one position every ${gpsEvery.toFixed(1)} s` : 'waiting');
    else set('gps', sats >= 8 ? GREEN : sats > 0 ? AMBER : RED, `${sats >= 8 ? '■' : '▲'} ${sats} sats`,
      `${sats >= 8 ? 'rescue ok' : 'rescue needs 8'}${gpsEvery ? `, every ${gpsEvery.toFixed(1)} s` : ''}`);
  }
  function battery(b, mah, pack) {
    if (!st.on || !b) return;
    const low = b.cell < (b.low ?? 3.4) || (b.used ?? 0) >= 0.8;
    set('bat', low ? AMBER : GREEN, `${low ? '▲' : '■'} ${b.cell.toFixed(2)} V`,
      ['per cell', mah != null ? `${Math.round(mah)} mAh` : null, b.used != null ? `${Math.round(b.used * 100)} % used` : null, pack].filter(Boolean).join(', ') || `${b.cells}S`);
  }
  function values({ dist, agl, speed, climb, time, lq, rssi, power }) {
    if (!st.on) return;
    const km = dist >= 1000;
    $('fdDist').textContent = km ? (dist / 1000).toFixed(2) : Math.round(dist); $('fdDistU').textContent = km ? 'km' : 'm';
    $('fdHeight').textContent = Math.round(agl); $('fdSpeed').textContent = Math.round(speed);
    bar('fdDistBar', dist, 1000); bar('fdHeightBar', agl, 120); bar('fdSpeedBar', speed, 120);
    if (time) $('fdTime').textContent = time;
    $('fdClimb').textContent = climb != null ? `climb ${climb >= 0 ? '+' : ''}${climb.toFixed(1)} m/s` : '';
    $('fdLq').textContent = lq ?? '–';
    $('fdLq').dataset.s = lq == null ? '' : lq >= 80 ? 'ok' : lq >= 50 ? 'warn' : 'bad';
    $('fdLink').textContent = [rssi != null ? `${rssi} dBm` : null, power != null ? `${power} mW` : null].filter(Boolean).join(', ');
  }
  function measured(m) {                                  // the radio's own link statistics (linkwatch.js)
    if (!st.on || !m) return;
    const s = { good: 'ok', fading: 'warn', weak: 'bad', bad: 'bad', lost: 'bad', none: 'off' }[m.level] || 'off';
    $('fdMeas').dataset.s = s;
    $('fdMeasTxt').textContent = `${s === 'ok' ? '■' : s === 'off' ? '□' : '▲'} ${m.text}`;
    $('fdMeasDt').textContent = m.detail || '';
  }
  function clock(text) { if (st.on && text) $('fdTime').textContent = text; }
  function warning(r) {
    if (!st.on || !r) return;
    // a predicted shadow while the real link is good (calm warnings): said plainly, without alarm colours
    const s = r.level === 'ok' ? 'ok' : r.quiet ? 'quiet' : r.level === 'urgent' || r.level === 'blind' ? 'bad' : 'warn';
    $('fdWarn').dataset.s = s;
    $('fdWarnTxt').textContent = r.quiet ? '□ Predicted shadow, link good' : `${s === 'ok' ? '■' : '▲'} ${r.text || RANKED[r.level] || r.level}`;
    $('fdWarnDt').textContent = r.action || r.detail || '';
    const sight = r.quiet ? ['SHADOW', 'warn'] : r.level === 'blind' ? ['HIDDEN', 'bad'] : r.level === 'caution' || r.level === 'urgent' ? ['SHADOW', 'warn']
      : r.level === 'outside' ? ['OFF MAP', 'warn'] : r.detail === 'on the ground' ? ['ON GROUND', ''] : ['IN SIGHT', 'ok'];
    $('fdSight').textContent = sight[0]; $('fdSight').dataset.s = sight[1];
    $('fdSightDt').textContent = r.detail || '';
  }

  // ---------------------------------------------------------------- drone on USB (blackbox)
  async function devices() {
    let d = [];
    try { d = (await (await fetch('/api/devices')).json()).devices || []; } catch { /* server gone: keep the last */ return; }
    const drone = d.find((x) => x.kind === 'drone');
    st.drone = drone || null;
    if (drone) {
      const used = drone.flash_used, tot = drone.flash_total;
      set('usb', 'usb', `■ ${drone.board || 'Drone'} on ${drone.port}`,
        used != null && tot ? `blackbox ${(used / 2 ** 20).toFixed(1)} of ${(tot / 2 ** 20).toFixed(0)} MB${used ? '' : ' (empty)'}` : drone.firmware || '');
    } else set('usb', OFF, '□ Unplugged', st.live ? 'blackbox: after landing' : 'plug the drone in for its blackbox');
    $('fdBB').disabled = !drone;
    $('fdBBHint').textContent = drone ? `${drone.board || 'drone'} on ${drone.port}: ready to download.` : 'Plug the drone in with USB once landed: this button lights up.';
  }

  // ---------------------------------------------------------------- today's flights, from this location's logs
  function today() {
    const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const rows = (S.meta?.tracks || []).filter((t) => (t.name + (t.source || '')).includes(day)).map((t) => {
      const src = (t.source || '') + ' ' + t.name, m = src.match(/\d{4}-\d{2}-\d{2}_(\d{2})(\d{2})/);
      const live = /[\\/]live[\\/]|_live/.test(src), bb = /[\\/]blackbox[\\/]|_bb_|blackbox/.test(src);
      return { t: m ? `${m[1]}:${m[2]}` : '–', name: t.name, kind: live ? 'Live log' : bb ? 'Blackbox' : 'Log',
        dur: t.duration_s, max: t.max_dist_m };
    }).sort((a, b) => (a.t < b.t ? -1 : 1));
    const fmt = (s) => (s == null ? '–' : s >= 90 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);
    const now = st.live && !st.follow ? `<tr class="fdNow"><td>now</td><td>this flight</td><td>Live log</td><td data-s="rec">● recording</td><td>${esc($('fdTime').textContent)}</td><td>${esc($('fdDist').textContent)} ${esc($('fdDistU').textContent)}</td></tr>` : '';
    $('fdToday').innerHTML = now + (rows.length ? rows.reverse().map((r) => `<tr><td>${r.t}</td><td>${esc(r.name)}</td><td>${r.kind}</td>
      <td data-s="ok">■ ${r.kind === 'Blackbox' ? 'in Alpline' : 'saved'}</td><td>${fmt(r.dur)}</td><td>${r.max != null ? `${Math.round(r.max)} m` : '–'}</td></tr>`).join('')
      : `<tr><td colspan="6" class="fdNone">No flight saved today in this location yet.</td></tr>`);
  }

  // ---------------------------------------------------------------- buttons
  const off = () => { try { return localStorage.getItem(KEY) === 'off'; } catch { return false; } };
  $('fdLeave').onclick = () => { show(false); try { localStorage.setItem(KEY, 'off'); } catch { /* private window */ } };
  $('fdPanel').onclick = () => document.body.classList.toggle('field-panel');
  $('fdSim').onclick = () => { show(false); $('simStart')?.click(); };
  $('fdMain').onclick = main;
  $('fdBB').onclick = () => { $('fdBBBox').classList.remove('hidden'); onBlackbox(); };
  $('fdBBClose').onclick = () => $('fdBBBox').classList.add('hidden');
  // the pack: the same choice as the battery pack in Settings (that select stays the one the flight uses)
  const src = () => $('batWarnPack');
  function packs() {
    const s = src(); if (!s) return;
    $('fdPack').innerHTML = s.innerHTML; $('fdPack').value = s.value;
  }
  $('fdPack').onfocus = packs;
  $('fdPack').onchange = () => { const s = src(); if (!s) return; s.value = $('fdPack').value; s.dispatchEvent(new Event('change')); };
  src()?.addEventListener('change', () => { if ($('fdPack').value !== src().value) packs(); });
  addEventListener('keydown', (e) => {
    if (!st.on || e.target.closest?.('input, select, textarea')) return;
    if (e.key === 'F10') { e.preventDefault(); $('fdMain').click(); }
    else if ((e.key === 'b' || e.key === 'B') && !$('fdBB').disabled) $('fdBB').click();
  });

  return {
    show, linked, unlinked, elsewhere, status, battery, values, clock, warning, measured, today, devices,
    get on() { return st.on; },
    enter() { try { localStorage.removeItem(KEY); } catch { /* private window */ } show(true); },
    bbBox: () => (st.on ? $('fdBBLog') : null),           // the blackbox log goes here, large, while the page is on
  };
}
