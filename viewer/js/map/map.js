// fpv3d places page (design "Places and launcher", P1 and P2, chosen 30 Nov 2026):
//   list view  your places as a table, the chosen one's numbers and actions under it, on a dark map where each place
//              is a numbered square; the bar's 1 2 3 open the chosen place in that mode of the 3D viewer
//   new view   a new place (or an existing one to change) in three steps: where, terrain, radio; what it will cost
//              (download, what is already here, scene size) and the build button stay at the bottom
// The panel sits left of the map in the list and right of it while drawing a new place, as in the two designs.
// A location lives on a metric grid: Swiss LV95 in and around Switzerland, its UTM zone elsewhere (core/geo.js).
/* global L */
import { pressable } from '../core/tabs.js';
import { createBuildProgress } from './buildprog.js';
import { stripTiles, contextTiles, stripShapes, routeLength, stripArea, boxCells } from './corridor.js';
import { LITE } from '../core/env.js';
import { mountDrone } from '../core/drone.js';
import { esc } from '../core/esc.js';
import { toGrid, toWGS, crsFor, gridName, isSwiss } from '../core/geo.js';
import { shortDay, splitName, placeTitle, zoneDays, zoneWord, placeState } from './places.js';
import { slugify, noEmoji } from '../core/format.js';
const $ = (id) => document.getElementById(id);
const TILE = 1000;
const LV95 = 'EPSG:2056';
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

// a rectangle of the grid `crs` (metres) as map corners
const gridRect = (crs, e0, n0, e1, n1) => [toWGS(e0, n0, crs), toWGS(e1, n0, crs), toWGS(e1, n1, crs), toWGS(e0, n1, crs)];
const fmtLV = (e, n) => `${Math.round(e).toLocaleString('de-CH')} / ${Math.round(n).toLocaleString('de-CH')}`;
// 46.9511, 7.4386 -> "46.95110 N, 7.43860 E"
const fmtDeg = (lat, lon) => `${Math.abs(lat).toFixed(5)} ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(5)} ${lon >= 0 ? 'E' : 'W'}`;
const fmtDeg4 = (lat, lon) => `${Math.abs(lat).toFixed(4)} ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(4)} ${lon >= 0 ? 'E' : 'W'}`;
// ---------------------------------------------------------------- map and what it shows
const map = L.map('map', { preferCanvas: true, zoomControl: false }).setView([46.8, 8.2], 8);
L.control.zoom({ position: 'topleft' }).addTo(map);
// the scale sits in the position box, next to the coordinates (it keeps updating from there)
$('posBox').appendChild(L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map).getContainer());
const attr = '© <a href="https://www.swisstopo.admin.ch/">swisstopo</a>';
const wmts = (layer, ext, o = {}) => L.tileLayer(
  `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.${ext}`,
  { attribution: attr, maxZoom: 19, maxNativeZoom: layer.includes('swissimage') ? 19 : 18, minZoom: 6, ...o });
// OpenStreetMap's servers refuse browser requests that don't say which page they come from ("Access blocked"
// tiles). Our server asks browsers to send no referrer at all (the PIN link must never leak), so this layer alone
// sends the page's origin (http://localhost:8000/, never the path or the PIN).
const osm = (o = {}) => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  { attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19, referrerPolicy: 'origin', ...o });
const s2 = () => L.tileLayer('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
  { attribution: 'Sentinel-2 cloudless 2016 by <a href="https://cloudless.eox.at">EOX</a> (CC BY 4.0)', maxZoom: 19, maxNativeZoom: 14 });
// Three looks, each from swisstopo in Switzerland and from OpenStreetMap / the satellite mosaic elsewhere. Dark is the
// grey paper map turned negative (a filter on its tiles): calm, and the places and zones stand out on it.
const BASES = {
  dark: { swiss: wmts('ch.swisstopo.pixelkarte-grau', 'jpeg', { className: 'darkTiles' }), world: osm({ className: 'darkTiles' }) },
  light: { swiss: wmts('ch.swisstopo.pixelkarte-farbe', 'jpeg'), world: osm() },
  photo: { swiss: wmts('ch.swisstopo.swissimage', 'jpeg'), world: s2() },
};
const BASE_KEY = 'fpv3d:placesBase', ZONE_KEY = 'fpv3d:placesZones', CACHE_KEY = 'fpv3d:placesCache';
let baseStyle = BASES[load(BASE_KEY)] ? load(BASE_KEY) : 'dark', baseLayer = null, osmFailed = false;
const worldPhoto = s2();
function applyBase() {
  const c = map.getCenter().wrap(), swiss = isSwiss(crsFor(c.lat, c.lng)) && map.getZoom() >= 7;
  let l = BASES[baseStyle][swiss ? 'swiss' : 'world'];
  if (!swiss && osmFailed && baseStyle !== 'photo') l = worldPhoto;      // OpenStreetMap not answering: the satellite
  if (l !== baseLayer) { baseLayer?.remove(); l.addTo(map); l.bringToBack(); baseLayer = l; }
  $('lyrBase').querySelector('b').textContent = baseStyle;
}
map.on('moveend', applyBase);
let tileErrors = 0, osmErrors = 0;
for (const s of Object.values(BASES)) {
  s.swiss.on('tileerror', () => { if (++tileErrors === 6) msg('The base map is not loading (offline?): your places and the terrain here still show.', 'err'); });
  s.world.on('tileerror', () => {
    if (s.world.options.referrerPolicy && ++osmErrors === 6) { osmFailed = true; applyBase(); msg('OpenStreetMap is not loading: the satellite photo is shown instead.', 'err'); }
  });
}
const zonesL = L.tileLayer('https://wmts.geo.admin.ch/1.0.0/ch.bazl.einschraenkungen-drohnen/default/current/3857/{z}/{x}/{y}.png',
  { attribution: '© BAZL/FOCA', opacity: 0.5, maxZoom: 19, maxNativeZoom: 18, minZoom: 6, className: 'zoneTiles' });
let zonesOn = load(ZONE_KEY) !== 'off', cacheOn = load(CACHE_KEY) === 'on';
function applyLayers() {
  if (zonesOn) zonesL.addTo(map); else zonesL.remove();
  $('lyrZones').querySelector('b').textContent = zonesOn ? 'shown' : 'off';
  $('lyrCache').querySelector('b').textContent = cacheOn ? 'shown' : 'off';
  for (const [k, g] of Object.entries(groups)) {
    const cb = document.querySelector(`.lyr[data-l="${k}"]`);
    if ((k === 'locs' || cacheOn) && cb.checked) g.addTo(map); else g.remove();
  }
}
// on a phone the layer box opens from one button (places.css); the choice is not kept: it opens folded each time
$('lyrFold').onclick = () => {
  const open = $('layerBox').classList.toggle('open');
  $('lyrFold').setAttribute('aria-expanded', String(open)); $('lyrFold').querySelector('b').textContent = open ? '−' : '+';
  declutter();
};
// a phone's search field is narrow: a short hint that fits (the long one ended "Find a place, or a")
const phoneQ = matchMedia('(max-width: 760px)');
const searchHint = () => { $('search').placeholder = phoneQ.matches ? 'Find a place' : 'Find a place, or a position: 47.26 11.39'; };
phoneQ.addEventListener('change', searchHint); searchHint();
// the table's column heads stick under the list's own head, whatever its height (it takes two lines on a phone)
new ResizeObserver(() => $('listView').style.setProperty('--vhh', `${$('listView').querySelector('.vhead').offsetHeight}px`))
  .observe($('listView').querySelector('.vhead'));
$('lyrBase').onclick = () => { const o = Object.keys(BASES); baseStyle = o[(o.indexOf(baseStyle) + 1) % o.length]; save(BASE_KEY, baseStyle); applyBase(); };
$('lyrZones').onclick = () => { zonesOn = !zonesOn; save(ZONE_KEY, zonesOn ? 'on' : 'off'); applyLayers(); };
$('lyrCache').onclick = () => { cacheOn = !cacheOn; save(CACHE_KEY, cacheOn ? 'on' : 'off'); applyLayers(); };

// ---------------------------------------------------------------- layers: cache + locations
const groups = { lod_dtm: L.layerGroup(), lod_dsm: L.layerGroup(), lod_ortho: L.layerGroup(), raw: L.layerGroup(), locs: L.layerGroup() };
document.querySelectorAll('.lyr').forEach((cb) => { cb.onchange = () => { if (cb.checked && cb.dataset.l !== 'locs') cacheOn = true; applyLayers(); }; });
applyBase(); applyLayers();

const KIND_COL = { dtm: '#2ecc71', dsm: '#16a085', ortho: '#f1c40f' };
let STATE = null;
const cachedSet = {};   // `${crs}|${kind}|${res}` -> Set(keys), plus `raw|${kind}`

// The cached 1 km tiles of one source on one grid. Sets are kept per grid (`${crs}|${kind}|${res}`): tiles of
// several sources on the same grid (swisstopo and the worldwide model at the Swiss border) add up.
function drawLod(lod, crs, label, lodKeys) {
  for (const [kind, byRes] of Object.entries(lod || {})) {
    const finest = {};     // key -> finest res
    for (const [res, keys] of Object.entries(byRes)) {
      const id = `${crs}|${kind}|${+res}`;
      cachedSet[id] = new Set([...(cachedSet[id] || []), ...keys]);
      for (const k of keys) { finest[k] = Math.min(finest[k] ?? 1e9, +res); lodKeys?.add(k); }
    }
    for (const [k, r] of Object.entries(finest)) {
      const [e, n] = k.split('-').map((v) => +v * TILE);
      const all = Object.entries(byRes).filter(([, ks]) => ks.includes(k)).map(([rr]) => `${rr} m`).join(', ');
      const op = kind === 'ortho' ? 0.18 : Math.max(0.18, Math.min(0.6, 0.65 - Math.log2(r) * 0.12));   // finer: more opaque
      L.polygon(gridRect(crs, e, n, e + TILE, n + TILE), {
        color: KIND_COL[kind], weight: kind === 'ortho' ? 1 : 0.6, fillOpacity: kind === 'ortho' ? 0 : op,
        dashArray: kind === 'ortho' ? '3 3' : null, interactive: true,
      }).bindTooltip(`${kind.toUpperCase()} tile ${k}${label}<br>cached at ${all}`, { className: 'tip', sticky: true })
        .addTo(groups[`lod_${kind}`] || groups.lod_dtm);
    }
  }
}

function drawCache(inv, world = []) {
  Object.values(groups).forEach((g, i) => i < 4 && g.clearLayers());
  for (const k of Object.keys(cachedSet)) delete cachedSet[k];
  const lodKeys = new Set();
  drawLod(inv.lod, LV95, '', lodKeys);
  for (const w of world) drawLod(w.lod, w.crs, `, ${esc(w.label)}${isSwiss(w.crs) ? '' : `, ${gridName(w.crs)}`}`);
  for (const [kind, keys] of Object.entries(inv.raw || {})) {
    cachedSet[`raw|${kind}`] = new Set(keys);
    for (const k of keys) {
      if (lodKeys.has(k)) continue;
      const [e, n] = k.split('-').map((v) => +v * TILE);
      L.polygon(gridRect(LV95, e, n, e + TILE, n + TILE), { color: '#95a5a6', weight: 0.6, fillOpacity: 0.25 })
        .bindTooltip(`downloaded ${kind} tile ${k} (not resampled yet - next build does it offline)`, { className: 'tip', sticky: true })
        .addTo(groups.raw);
    }
  }
  const nDtm = new Set(Object.values(inv.lod?.dtm || {}).flat()).size, nDsm = new Set(Object.values(inv.lod?.dsm || {}).flat()).size;
  const nRaw = new Set(Object.values(inv.raw || {}).flat()).size;
  const nWorld = world.filter((w) => !isSwiss(w.crs) && w.lod.dtm).reduce((a, w) => a + new Set(Object.values(w.lod.dtm).flat()).size, 0);
  const rows = [['Bare ground', nDtm], ['Trees and buildings', nDsm], ['Downloads not prepared', nRaw]];
  if (nWorld) rows.push(['Outside Switzerland', nWorld]);
  $('cacheSummary').innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v.toLocaleString('de-CH')} km²</dd></div>`).join('');
}

// ---------------------------------------------------------------- your places: the table, the squares, the chosen one
const PICK_KEY = 'fpv3d:place';
let chosen = load(PICK_KEY);
const shapes = {};                         // name -> its square (or route strip) on the map
// a square place by its side, a route by its length
const areaWords = (l) => (l.corridor ? `${(l.corridor.length_m / 1000).toFixed(1)} km route` : `${+(2 * l.half_size_m / 1000).toFixed(1)} km`);

// The places' names over the map: a name that would cover another one, or lie under a box floating over the map, is
// hidden (its area, its pilot point and the list still show it; zoom in and it comes back). The chosen place goes
// first, then the built ones, then by number. On a phone the names of nearby places piled up into an unreadable stack
// (the owner's report after 1.4.0).
const labels = [];
function declutter() {
  const boxes = ['layerBox', 'bNew', 'mapHint', 'posBox'].map((id) => $(id))
    .concat([...document.querySelectorAll('.leaflet-control-zoom')])
    .filter((e) => e && e.offsetParent !== null).map((e) => e.getBoundingClientRect());
  const hits = (a, b) => a.left < b.right + 2 && b.left < a.right + 2 && a.top < b.bottom + 2 && b.top < a.bottom + 2;
  const kept = [];
  for (const it of [...labels].sort((a, b) => b.rank - a.rank || a.i - b.i)) {
    const el = it.m.getElement();
    if (!el) continue;
    el.style.visibility = '';
    const r = el.getBoundingClientRect();
    const free = !kept.some((k) => hits(r, k)) && !boxes.some((k) => hits(r, k));
    el.style.visibility = free ? '' : 'hidden';
    if (free) kept.push(r);
  }
}
map.on('zoomend moveend', declutter);
addEventListener('resize', () => setTimeout(declutter, 50));

function drawLocations(locs) {
  groups.locs.clearLayers();
  labels.length = 0;
  $('fRadio').innerHTML = '<option value="">defaults</option>' + locs.filter((l) => !l.error).map((l) => `<option value="${esc(l.name)}">${esc(l.title)}</option>`).join('');
  const built = locs.filter((l) => l.built).length;
  $('locCount').textContent = locs.length ? `${locs.length} place${locs.length === 1 ? '' : 's'}, ${built} built` : '';
  for (const k of Object.keys(shapes)) delete shapes[k];
  for (const l of locs) {
    if (l.error) continue;
    const crs = l.crs || LV95, [ce, cn] = toGrid(...l.center, crs), h = l.half_size_m, on = l.name === chosen;
    const col = on ? '#ffd23f' : l.built ? '#e8eee5' : '#a3ae9f';
    let poly, corner;
    if (l.corridor) {
      const pts = l.corridor.points.map((q) => toGrid(...q, crs));
      poly = L.featureGroup([L.polyline(l.corridor.points, { color: col, weight: on ? 3 : 2, dashArray: l.built ? null : '6 4' }),
        ...stripShapes(pts, l.corridor.width_m, 16).map((s) => L.polygon(s.map((q) => toWGS(...q, crs)), { stroke: false, fillColor: col, fillOpacity: on ? 0.12 : 0.05 }))]);
      corner = l.corridor.points[0];
    } else {
      const rect = gridRect(crs, ce - h, cn - h, ce + h, cn + h);
      poly = L.polygon(rect, { color: col, weight: on ? 3 : 2, fillColor: col, fillOpacity: on ? 0.1 : 0.02, dashArray: l.built ? null : '6 4' });
      corner = rect[3];                                    // north-west corner: the number goes above it
    }
    poly.bindTooltip(`<b>${esc(l.title)}</b><br>${areaWords(l)}, ${l.resolution_m} m${l.built ? '' : '<br>not built yet'}`, { className: 'tip', sticky: true });
    poly.addTo(groups.locs);
    shapes[l.name] = poly;
    const [num] = splitName(l.name);
    const label = L.marker(corner, { interactive: true, keyboard: false, icon: L.divIcon({ className: `locnum${on ? ' on' : ''}${l.built ? '' : ' nb'}`,
      html: `${esc(num)} ${esc(placeTitle(l))}`, iconSize: null, iconAnchor: [0, 22] }) }).on('click', (e) => { L.DomEvent.stop(e); if (isNew()) onMapClick(e); else choose(l.name, true); })
      .addTo(groups.locs);
    labels.push({ m: label, rank: (on ? 2 : 0) + (l.built ? 1 : 0), i: labels.length });
    L.marker(l.pilot, { icon: L.divIcon({ className: 'locpin', html: '', iconSize: [10, 10], iconAnchor: [5, 5] }), keyboard: false })
      .bindTooltip(`${esc(l.title)}: pilot${l.pilot_from_log ? ' (from the first log)' : ''}`, { className: 'tip' }).addTo(groups.locs)
      .on('click', (e) => { L.DomEvent.stop(e); if (isNew()) onMapClick(e); else choose(l.name, true); });
    // while drawing a new place, a click on another one places the pilot (or a route point) instead of choosing it
    poly.on('click', (e) => { L.DomEvent.stop(e); if (isNew()) onMapClick(e); else choose(l.name, true); });
  }
  drawTable();
  drawCard();
  requestAnimationFrame(declutter);
}

function drawTable() {
  const locs = STATE?.locations || [], q = $('locFilter').value.trim().toLowerCase(), tb = $('locList');
  tb.innerHTML = '';
  if (!locs.length) {                      // empty: a hovering drone and how to make the first place
    tb.innerHTML = '<tr class="empty"><td colspan="7"><span id="noLocDrone"></span> No places yet. Click the map where you fly, or <b>+ New place</b>.</td></tr>';
    mountDrone($('noLocDrone'), { size: 40 }).loop('hover');
    return;
  }
  for (const l of locs) {
    if (q && !`${l.name} ${l.title || ''}`.toLowerCase().includes(q)) continue;
    const [num, rest] = splitName(l.name), [st, sc] = placeState(l), b = l.brief || {};
    const tr = document.createElement('tr');
    tr.className = l.name === chosen ? 'on' : '';
    tr.tabIndex = 0;
    tr.innerHTML = l.error
      ? `<td>${esc(num)}</td><td colspan="5" title="${esc(l.error)}">${esc(l.file)}</td><td><span class="st bad">${st}</span></td>`
      : `<td>${esc(num)}</td><td class="t"><span>${esc(placeTitle(l))}</span></td><td>${areaWords(l)}</td><td>${l.resolution_m} m</td>`
        + `<td class="n">${l.built ? b.flights ?? 0 : ''}</td><td>${l.built ? (b.last_flown ? shortDay(b.last_flown) : 'never') : ''}</td>`
        + `<td><span class="st ${sc}">${st}</span></td>`;
    if (!l.error) {
      pressable(tr, () => choose(l.name, true));
      tr.ondblclick = () => { if (l.built) location.href = viewerLink(l.name, 'prepare'); else openNew(l); };
    }
    tb.appendChild(tr);
  }
}
$('locFilter').addEventListener('input', drawTable);

/** The 3D viewer in one mode, on one place (the chosen one when none is given) */
function viewerLink(name, mode) {
  return `index.html?${name ? `scene=${encodeURIComponent(name)}&` : ''}mode=${mode}`;
}
function chosenLoc() { return (STATE?.locations || []).find((l) => l.name === chosen && !l.error) || null; }

function choose(name, fly = false) {
  const again = name === chosen;
  chosen = name; save(PICK_KEY, name);
  const l = chosenLoc();
  if (fly && l && shapes[name]) map.fitBounds(shapes[name].getBounds(), { padding: [60, 60], maxZoom: 15 });
  if (STATE && !again) drawLocations(STATE.locations);       // the same row again: left as it is (a double click opens it)
}

// the bar's 1 2 3 and Settings open the chosen place (if built) in that mode
function updateModeLinks() {
  const l = chosenLoc(), name = l?.built ? l.name : null;
  document.querySelectorAll('#topbar [data-go]').forEach((a) => { a.href = viewerLink(name, a.dataset.go); });
}

function drawCard() {
  updateModeLinks();
  const card = $('placeCard'), l = chosenLoc();
  card.classList.toggle('hidden', !l);
  if (!l) { card.innerHTML = ''; return; }
  const [num, rest] = splitName(l.name), b = l.brief || {};
  const [zw, zs] = zoneWord(b.zone_kinds, b.zones), days = zoneDays(b.zones_fetched);
  const cell = (k, v, s = '', sub = '') => `<div><span class="lb">${k}</span><b data-s="${s}">${v}</b>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;
  const cells = l.built ? [
    cell('Video reaches', b.range_m ? `${(b.range_m / 1000).toFixed(1)} km` : '–'),
    cell('In sight 30 m', b.seen30 != null ? `${Math.round(b.seen30 * 100)} %` : '–'),
    cell('Zones', zw, zs, days == null ? '' : days <= 0 ? 'checked today' : `checked ${days} day${days === 1 ? '' : 's'} ago`),
    cell('Built', b.built ? shortDay(b.built) : '–', '', b.flights ? `${b.flights} flight${b.flights === 1 ? '' : 's'}` : 'no flight yet'),
  ] : [cell('State', 'not built', '', 'build it to see the signal'), cell('Area', areaWords(l)), cell('Detail', `${l.resolution_m} m`), cell('Ground', l.surface === 'dsm' ? 'with trees' : 'bare')];
  card.innerHTML = `<div class="ph"><h3>${esc(num)} ${esc(placeTitle(l))}</h3><span class="m">${fmtDeg4(...l.pilot)}</span>`
    + `${b.ground != null ? `<span class="m">pilot ${Math.round(b.ground)} m</span>` : ''}</div>`
    + `<div class="cells">${cells.join('')}</div>`
    + '<div class="acts">'
    + (l.built ? `<a class="btn primary" href="${esc(viewerLink(l.name, 'prepare'))}"><span class="k">1</span>Prepare</a>` : '<button type="button" class="btn primary" data-a="edit">Build it</button>')
    + (l.built ? '<button type="button" class="btn" data-a="edit">Edit and rebuild</button>' : '')
    + '<span class="grow"></span><button type="button" class="btn quiet" data-a="ren">Rename</button><button type="button" class="btn quiet" data-a="del">Delete</button></div>'
    + '<div class="cardbox"></div>';
  card.querySelectorAll('[data-a]').forEach((bt) => {
    bt.onclick = () => ({ edit: () => openNew(l), ren: () => openRename(l), del: () => openDelete(l) })[bt.dataset.a]();
  });
}

// ---------------------------------------------------------------- rename a place (clean ASCII file name + title)
function openRename(l) {
  const box = $('placeCard').querySelector('.cardbox');
  box.className = 'cardbox renbox';
  box.innerHTML = `<label class="row">Name <input class="rt"></label>
    <label class="row">File name <input class="rn" spellcheck="false"></label>
    <div class="acts"><button type="button" class="btn primary go">Rename</button><button type="button" class="btn quiet no">Cancel</button><span class="small m" role="status"></span></div>`;
  const rt = box.querySelector('.rt'), rn = box.querySelector('.rn'), m = box.querySelector('.m');
  rt.value = l.title; rn.value = l.name; rt.focus();
  rt.oninput = () => { if (!rn.dataset.touched) rn.value = slugify(rt.value); };
  rn.oninput = () => { rn.dataset.touched = '1'; };
  box.querySelector('.no').onclick = () => { box.innerHTML = ''; box.className = 'cardbox'; };
  box.querySelector('.go').onclick = async () => {
    const nn = slugify(rn.value);
    if (!nn) { m.textContent = 'file name is empty'; m.className = 'small m err'; return; }
    m.textContent = 'renaming…'; m.className = 'small m muted';
    try {
      const r = await fetch('/api/rename', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'location', old: l.name, new: nn, title: noEmoji(rt.value) }) });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || r.status);
      try {
        const lk = `fpv3d:links:${l.name}`;
        if (localStorage.getItem(lk) != null) { localStorage.setItem(`fpv3d:links:${j.name}`, localStorage.getItem(lk)); localStorage.removeItem(lk); }
      } catch { /* private mode */ }
      chosen = j.name; save(PICK_KEY, chosen);
      refresh();
    } catch (e) { m.textContent = e.message; m.className = 'small m err'; }
  };
}

// ---------------------------------------------------------------- delete / restore (kept in deleted/, undoable)
function locMsg(html, cls = '') { $('locMsg').innerHTML = html; $('locMsg').className = `small ${cls}`; }
function openDelete(l) {
  const box = $('placeCard').querySelector('.cardbox');
  box.className = 'cardbox renbox delbox';
  box.innerHTML = `<div class="tx">Delete <b>${esc(l.title)}</b>? Its location file${l.built ? ', 3D scene' : ''} and training flights
    move to the <code>deleted/</code> folder; you can restore them. Cached terrain and your own logs are kept.</div>
    <div class="acts"><button type="button" class="btn danger go">Delete</button><button type="button" class="btn quiet no">Cancel</button><span class="small m" role="status"></span></div>`;
  box.querySelector('.no').onclick = () => { box.innerHTML = ''; box.className = 'cardbox'; };
  box.querySelector('.go').onclick = async () => {
    const m = box.querySelector('.m'); m.textContent = 'deleting…';
    try {
      const r = await fetch('/api/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: l.name }) });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || r.status);
      locMsg(`Deleted “${esc(l.title)}”. <a href="#" id="undoDel">Undo</a>`, 'ok');
      $('undoDel').onclick = (e) => { e.preventDefault(); restore(j.folder); };
      chosen = null; save(PICK_KEY, '');
      refresh();
    } catch (e) { m.textContent = e.message; m.className = 'small m err'; }
  };
}
async function restore(folder) {
  try {
    const r = await fetch('/api/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder }) });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || r.status);
    locMsg(`Restored “${esc(j.title)}”.`, 'ok');
    refresh();
  } catch (e) { locMsg(e.message, 'err'); }
}
function drawBin(rows) {
  $('binBox').classList.toggle('hidden', !rows.length);
  $('binList').innerHTML = '';
  for (const d of rows) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="t">${esc(d.title || d.name)}</span><span class="badge">${(d.deleted || '').slice(5)}</span>`;
    const b = document.createElement('button'); b.className = 'btn quiet'; b.textContent = 'Restore'; b.title = 'Restore';
    b.onclick = () => restore(d.folder);
    li.appendChild(b); $('binList').appendChild(li);
  }
}

async function refresh() {
  try {
    STATE = await (await fetch('/api/state', { cache: 'no-store' })).json();
    if (chosen && !STATE.locations.some((l) => l.name === chosen)) chosen = null;
    drawCache(STATE.cache, STATE.cache_world || []); drawLocations(STATE.locations); drawBin(STATE.deleted || []); updatePreview();
    applyLayers();
  } catch (e) {
    msg('Cannot reach the Alpline server. Start Alpline (or: python -m fpv3d map).', 'err');
  }
}

// ---------------------------------------------------------------- the two views
const isNew = () => document.body.dataset.view === 'new';
function setView(v) {
  document.body.dataset.view = v;
  $('listView').classList.toggle('hidden', v !== 'list');
  $('newView').classList.toggle('hidden', v !== 'new');
  $('mapHint').classList.toggle('hidden', v !== 'new' || !!draft.center);
  $('pbody').scrollTop = 0;
}
/** the next free number in front of a new place's name */
function nextNumber() {
  const nums = (STATE?.locations || []).map((l) => +splitName(l.name)[0] || 0);
  return String(Math.max(0, ...nums) + 1).padStart(3, '0');
}
/** A new place (no argument) or an existing one to change and build again */
function openNew(l = null) {
  clearDraft();
  $('fName').dataset.touched = '';
  if (l) {
    loadIntoForm(l);
    const [num, rest] = splitName(l.name);
    $('newHead').textContent = l.built ? 'Rebuild' : 'Build';
    $('newNum').textContent = `${num} ${placeTitle(l)}`;
    $('fOverwrite').checked = true;
    if (shapes[l.name]) map.fitBounds(shapes[l.name].getBounds(), { padding: [60, 60], maxZoom: 15 });
  } else {
    $('newHead').textContent = 'New place'; $('newNum').textContent = nextNumber();
    $('fTitle').value = ''; $('fName').value = ''; $('fOverwrite').checked = false;
    $('oPilot').textContent = 'click the map'; $('oHeight').textContent = '–'; $('oArea').textContent = '–';
    setShape('square');
    msg('');
  }
  $('overBox').classList.toggle('hidden', !l);
  setView('new');
  updatePreview();
}
function clearDraft() {
  Object.assign(draft, { center: null, pilot: null, route: [], pilotAuto: true });
  for (const x of [pilotM, centerM, areaR, tilesL, routeL, routeMarks, cornersL]) x.remove();
  tilesL.clearLayers(); routeL.clearLayers(); routeMarks.clearLayers();
}
$('bNew').onclick = () => openNew();
$('bCancelNew').onclick = () => { clearDraft(); setView('list'); msg(''); };

// ---------------------------------------------------------------- draft place (pilot + area)
const draft = { center: null, pilot: null, shape: 'square', route: [], pilotAuto: true };
const routeL = L.layerGroup(), routeMarks = L.layerGroup(), cornersL = L.layerGroup();
const pilotM = L.marker([0, 0], { draggable: true, icon: L.divIcon({ className: 'tag tagpilot', html: 'pilot', iconSize: [48, 18], iconAnchor: [24, 25] }) });
const centerM = L.marker([0, 0], { draggable: true, icon: L.divIcon({ className: 'tag tagcenter', html: '+', iconSize: [18, 18], iconAnchor: [9, 9] }) });
const areaR = L.polygon([], { color: '#ffd23f', weight: 2.5, fillColor: '#ffd23f', fillOpacity: 0.05, interactive: false });
const tilesL = L.layerGroup();
pilotM.on('drag', () => { const p = pilotM.getLatLng(); draft.pilot = [p.lat, p.lng]; updatePreview(false); });
pilotM.on('dragend', () => updatePreview());
centerM.on('drag', () => { const p = centerM.getLatLng(); draft.center = [p.lat, p.lng]; updatePreview(false); });
centerM.on('dragend', () => updatePreview());
pilotM.on('dragstart', () => { draft.pilotAuto = false; });

// The four corners of the square: dragging one sets the size (the area stays centred), in the slider's 250 m steps.
const corners = [0, 1, 2, 3].map(() => L.marker([0, 0], { draggable: true, keyboard: false,
  icon: L.divIcon({ className: 'areacorner', html: '', iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(cornersL));
corners.forEach((m) => {
  m.on('drag', () => {
    const crs = draftCrs(), q = m.getLatLng(), [e, n] = toGrid(q.lat, q.lng, crs), [ce, cn] = toGrid(...draft.center, crs);
    const half = Math.min(6000, Math.max(250, Math.round(Math.max(Math.abs(e - ce), Math.abs(n - cn)) / 250) * 250));
    if (half !== +$('fHalf').value) { $('fHalf').value = half; updatePreview(false); }
  });
  m.on('dragend', () => updatePreview());
});

// the grid of the place being drawn: from the start of its route, else from its centre (as fpv3d/config.py does)
function draftCrs() {
  const p = draft.shape === 'route' && draft.route.length ? draft.route[0] : draft.center;
  return p ? crsFor(p[0], p[1]) : LV95;
}
// what is different about a place outside Switzerland, said once under the area
const abroadNote = (crs) => (isSwiss(crs) ? '' : '<span class="muted">Outside Switzerland: terrain from the worldwide 30 m model '
  + '(coarse; a finer detail only smooths it), satellite photo of about 10 m, no drone zones.</span>');
function routeCenter() {
  const crs = draftCrs(), pts = draft.route.map((q) => toGrid(...q, crs)), es = pts.map((q) => q[0]), ns = pts.map((q) => q[1]);
  return toWGS((Math.min(...es) + Math.max(...es)) / 2, (Math.min(...ns) + Math.max(...ns)) / 2, crs);
}
function setShape(s) {
  draft.shape = s;
  document.querySelectorAll('#shapePick button').forEach((b) => { b.classList.toggle('on', b.dataset.shape === s); b.setAttribute('aria-pressed', String(b.dataset.shape === s)); });
  document.querySelectorAll('#panel .sq').forEach((el) => el.classList.toggle('hidden', s !== 'square'));
  document.querySelectorAll('#panel .rt').forEach((el) => el.classList.toggle('hidden', s !== 'route'));
  document.querySelector(`input[name=cm][value=${s === 'route' ? 'route' : 'both'}]`).checked = true;
  if (s === 'square') { routeL.remove(); routeMarks.remove(); } else { areaR.remove(); centerM.remove(); cornersL.remove(); }
  drawRouteMarks();
  updatePreview();
}
document.querySelectorAll('#shapePick button').forEach((b) => { b.onclick = () => setShape(b.dataset.shape); });
function drawRouteMarks() {
  routeMarks.clearLayers();
  if (draft.shape !== 'route') return;
  routeMarks.addTo(map);
  draft.route.forEach((ll, i) => {
    const m = L.marker(ll, { draggable: true, icon: L.divIcon({ className: '', html: `<div class="rtpt ${i ? '' : 'first'}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] }) })
      .bindTooltip(i ? `point ${i + 1}` : 'start of the route', { className: 'tip' }).addTo(routeMarks);
    m.on('drag', () => {
      const q = m.getLatLng(); draft.route[i] = [q.lat, q.lng];
      if (i === 0 && draft.pilotAuto) draft.pilot = draft.route[0];
      draft.center = routeCenter(); updatePreview(false);
    });
    m.on('dragend', () => updatePreview());
  });
}
$('bUndoPt').onclick = () => { draft.route.pop(); if (!draft.route.length) { draft.pilotAuto = true; } else if (draft.pilotAuto) draft.pilot = draft.route[0]; draft.center = draft.route.length ? routeCenter() : null; drawRouteMarks(); updatePreview(); };
$('bClearRt').onclick = () => { draft.route = []; draft.pilotAuto = true; draft.center = null; routeL.clearLayers(); tilesL.clearLayers(); pilotM.remove(); drawRouteMarks(); updatePreview(); };
$('fWidth').addEventListener('input', () => updatePreview(false));

function drawingRoute() {
  return draft.shape === 'route' && isNew();
}
// a click on the map: in the list it starts a new place there; in a new place it sets the pilot and the area
map.on('click', onMapClick);
function onMapClick(e) {
  const w = e.latlng.wrap();                 // the map repeats east and west: bring the longitude back to -180..180
  const ll = [w.lat, w.lng];
  if (!isNew()) openNew();
  if (draft.shape === 'route') {
    draft.route.push(ll);
    if (draft.pilotAuto || !draft.pilot) draft.pilot = draft.route[0];
    drawRouteMarks();
    draft.center = draft.route.length ? routeCenter() : ll;
  } else {
    draft.pilot = ll; draft.center = ll;
  }
  $('mapHint').classList.add('hidden');
  updatePreview();
}

// Detail and ground: square buttons holding the value of a hidden field (the field is what the rest reads)
function segPick(seg, field) {
  $(seg).querySelectorAll('button').forEach((b) => {
    b.onclick = () => { $(field).value = b.dataset.v; $(field).dispatchEvent(new Event('input')); };
  });
}
segPick('resPick', 'fRes'); segPick('surfPick', 'fSurface');
function syncSegs() {
  for (const [seg, field] of [['resPick', 'fRes'], ['surfPick', 'fSurface']]) {
    $(seg).querySelectorAll('button').forEach((b) => { const on = +b.dataset.v === +$(field).value || b.dataset.v === $(field).value; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  }
}

const mbs = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} GB` : `${Math.round(v)} MB`);
let heightReq = 0;
async function updatePreview(full = true) {
  syncSegs();
  $('fHalfOut').textContent = `${(2 * +$('fHalf').value / 1000).toFixed(1)} × ${(2 * +$('fHalf').value / 1000).toFixed(1)} km`;
  $('fWidthOut').textContent = `${+$('fWidth').value} m, strip ${(2 * +$('fWidth').value / 1000).toFixed(1)} km`;
  stepNotes();
  if (draft.shape === 'route') { updateRoutePreview(); if (full && draft.pilot) pilotHeight(); return; }
  if (!draft.center) { for (const id of ['oDl', 'oReady', 'oScene']) $(id).textContent = '–'; $('oTiles').textContent = ''; $('oSize').textContent = ''; return; }
  const crs = draftCrs(), gn = gridName(crs);
  const h = +$('fHalf').value, [ce, cn] = toGrid(...draft.center, crs), [pe, pn] = toGrid(...draft.pilot, crs);
  pilotM.setLatLng(draft.pilot).addTo(map); centerM.setLatLng(draft.center).addTo(map);
  const rect = gridRect(crs, ce - h, cn - h, ce + h, cn + h);
  areaR.setLatLngs(rect).addTo(map);
  rect.forEach((q, i) => corners[i].setLatLng(q)); cornersL.addTo(map);
  const inside = Math.abs(pe - ce) <= h && Math.abs(pn - cn) <= h;
  $('oPilot').innerHTML = `${fmtDeg(...draft.pilot)}<span class="sub">${gn} ${fmtLV(pe, pn)}</span>`
    + (inside ? '' : '<span class="bad">outside the map area</span>');
  const km = (2 * h / 1000).toFixed(1);
  $('oArea').innerHTML = `${km} × ${km} km<span class="sub">centre ${gn} ${fmtLV(ce, cn)}</span>${abroadNote(crs)}`;

  // which 1 km tiles are needed, and how many are already cached at this detail
  const res = +$('fRes').value, kind = $('fSurface').value;
  const keys = [];
  for (let e = Math.floor((ce - h) / TILE); e < Math.ceil((ce + h) / TILE); e++)
    for (let n = Math.floor((cn - h) / TILE); n < Math.ceil((cn + h) / TILE); n++) keys.push(`${e}-${n}`);
  const { lod, raw } = cachedFor(crs, kind, res);
  const nLod = keys.filter((k) => lod.has(k)).length, nRaw = keys.filter((k) => !lod.has(k) && raw.has(k)).length;
  showCost(crs, keys.length, nLod, nRaw, kind, res);
  showSize(Math.pow(Math.round(2 * h / res) + 1, 2), kind);
  tilesL.clearLayers().addTo(map);
  for (const k of keys) {
    const [e, n] = k.split('-').map((v) => +v * TILE);
    const c = lod.has(k) ? '#2ecc71' : raw.has(k) ? '#95a5a6' : '#ff9f1a';
    L.polygon(gridRect(crs, e, n, e + TILE, n + TILE), { color: c, weight: 0.5, fill: false, interactive: false }).addTo(tilesL);
  }
  if (!full) return;
  pilotHeight();
}

// the three numbers of the build bar, and the details under them
function showCost(crs, total, nLod, nRaw, kind, res, extra = '') {
  const toDl = total - nLod - nRaw;
  const mb = kind === 'dsm' ? 30 : res < 2 ? 25 : 1.5;   // rough MB per raw tile
  $('oDl').textContent = !toDl ? 'nothing' : isSwiss(crs) ? `~${Math.round(toDl * mb)} MB` : `${toDl} km²`;
  $('oReady').textContent = `${nLod + nRaw} / ${total}`;          // km², like the figure beside it
  $('oTiles').innerHTML = `${total} km², <b>${nLod}</b> ready${nRaw ? `, ${nRaw} downloaded earlier` : ''}. ${downloadText(crs, toDl, kind, res)}${extra}`;
}

// which of a grid's tiles are ready (resampled) or only downloaded; raw downloads per tile exist for swisstopo only
function cachedFor(crs, kind, res) {
  return { lod: cachedSet[`${crs}|${kind}|${res}`] || new Set(), raw: (isSwiss(crs) && cachedSet[`raw|${kind}`]) || new Set() };
}
function downloadText(crs, toDl, kind, res) {
  if (!toDl) return 'Nothing to download.';
  if (!isSwiss(crs)) return `<b>${toDl}</b> to prepare (the worldwide model comes as one 20–50 MB file per degree square, downloaded once).`;
  const mb = kind === 'dsm' ? 30 : res < 2 ? 25 : 1.5;
  return `<b>${toDl}</b> to download (~${Math.round(toDl * mb)} MB).`;
}

// size of the scene and memory needed to build it (same rule as fpv3d/buildlock.py: 4 bytes a cell per terrain
// layer, a second layer for the surface model, about 6 layers of memory at the peak of the build)
function showSize(cells, kind) {
  const layer = cells * 4 / 1e6, scene = layer * (kind === 'dsm' ? 2 : 1) + 5, ram = layer * 6 / 1000;
  draft.est = { scene, ram };
  $('oScene').textContent = mbs(scene);
  $('oScene').dataset.s = ram > 8 ? 'bad' : ram > 4 ? 'warn' : '';
  $('oSize').innerHTML = `Building needs about ${ram.toFixed(1)} GB of memory.`
    + (ram > 8 ? '<span class="warnline">Very large: most PCs will run out of memory. Use a coarser detail or a smaller area.</span>'
      : ram > 4 ? '<span class="warnline">Large: the build will take long and may fail on a PC with 8 GB or less.</span>' : '');
}

// the short words on the right of each step's title, and a tick on a step that is complete
function stepNotes() {
  const t = $('fTitle').value.trim();
  const where = draft.shape === 'route' ? draft.route.length >= 2 : !!draft.center;
  $('s1note').textContent = where ? (t || 'name it') : 'click the map';
  $('step1').classList.toggle('done', where && !!t);
  $('s2note').textContent = `${draft.shape === 'route' ? `strip ${(2 * +$('fWidth').value / 1000).toFixed(1)} km` : $('fHalfOut').textContent}, ${$('fRes').value} m`;
  $('s3note').textContent = $('fRadio').selectedOptions[0]?.textContent || 'defaults';
}

function updateRoutePreview() {
  const w = +$('fWidth').value, res = +$('fRes').value, kind = $('fSurface').value;
  routeL.clearLayers().addTo(map); tilesL.clearLayers();
  if (draft.pilot) pilotM.setLatLng(draft.pilot).addTo(map);
  if (draft.route.length < 2) {
    $('oArea').textContent = draft.route.length ? 'add at least one more point' : 'click the map to add route points';
    for (const id of ['oDl', 'oReady', 'oScene']) $(id).textContent = '–';
    $('oTiles').textContent = ''; $('oSize').textContent = '';
    if (draft.pilot) $('oPilot').textContent = fmtDeg(...draft.pilot);
    return;
  }
  const crs = draftCrs();
  const pts = draft.route.map((q) => toGrid(...q, crs)), pil = draft.pilot ? toGrid(...draft.pilot, crs) : null;
  L.polyline(draft.route, { color: '#ffd23f', weight: 3, interactive: false }).addTo(routeL);
  for (const s of stripShapes(pts, w)) L.polygon(s.map((q) => toWGS(...q, crs)), { stroke: false, fillColor: '#ffd23f', fillOpacity: 0.08, interactive: false }).addTo(routeL);
  const keys = stripTiles(pts, w), ks = new Set(keys);
  const ctx = contextTiles(pts, w, pil).filter((k) => !ks.has(k));
  const { lod, raw } = cachedFor(crs, kind, res);
  const nLod = keys.filter((k) => lod.has(k)).length, nRaw = keys.filter((k) => !lod.has(k) && raw.has(k)).length;
  for (const k of keys) {
    const [e, n] = k.split('-').map((v) => +v * TILE);
    const c = lod.has(k) ? '#2ecc71' : raw.has(k) ? '#95a5a6' : '#ff9f1a';
    L.polygon(gridRect(crs, e, n, e + TILE, n + TILE), { color: c, weight: 0.6, fill: false, interactive: false }).addTo(tilesL);
  }
  for (const k of ctx) {
    const [e, n] = k.split('-').map((v) => +v * TILE);
    L.polygon(gridRect(crs, e, n, e + TILE, n + TILE), { color: '#9aa7b8', weight: 0.5, dashArray: '2 4', fill: false, interactive: false }).addTo(tilesL);
  }
  tilesL.addTo(map);
  const len = routeLength(pts), area = stripArea(pts, w);
  const es = pts.map((q) => q[0]), ns = pts.map((q) => q[1]);
  const sq = Math.pow(Math.max(Math.max(...es) - Math.min(...es), Math.max(...ns) - Math.min(...ns)) + 2 * w, 2) / 1e6;
  $('oArea').innerHTML = `route ${(len / 1000).toFixed(2)} km, strip about ${area.toFixed(1)} km²`
    + `<span class="sub">a square around it: ${sq.toFixed(0)} km²</span>${abroadNote(crs)}`;
  const cells = boxCells(pts, w, pil, res);
  showCost(crs, keys.length, nLod, nRaw, kind, res,
    (ctx.length ? `<span class="sub">+ ${ctx.length} km² coarse context between pilot and route (10 m, small)</span>` : '')
    + (cells > 150e6 ? `<span class="warnline">Large box (${Math.round(cells / 1e6)} M cells at ${res} m): choose a coarser detail or split the route.</span>` : ''));
  showSize(cells, kind);
  const [pe, pn] = pil || pts[0];
  $('oPilot').innerHTML = `${fmtDeg(...draft.pilot)}`
    + `<span class="sub">${gridName(crs)} ${fmtLV(pe, pn)}${draft.pilotAuto ? ', start of the route' : ''}</span>`;
}

async function pilotHeight() {
  const id = ++heightReq;
  $('oHeight').textContent = '…';
  try {
    const r = await (await fetch(`/api/height?lat=${draft.pilot[0]}&lon=${draft.pilot[1]}`)).json();
    if (id === heightReq) $('oHeight').innerHTML = r.height == null ? `<span class="muted">${r.source}</span>` : `${r.height.toFixed(0)} m <span class="muted">${r.source}</span>`;
  } catch { if (id === heightReq) $('oHeight').textContent = '–'; }
}
// default terrain detail of a new place: Full mode 2 m, Lite mode 5 m
$('fRes').value = LITE ? '5' : '2';
['fHalf', 'fRes', 'fSurface', 'fRadio'].forEach((id) => $(id).addEventListener('input', () => updatePreview(false)));
$('fRadio').addEventListener('change', () => updatePreview(false));

function loadIntoForm(l) {
  $('fName').value = l.name; $('fTitle').value = l.title; $('fHalf').value = Math.min(6000, l.half_size_m);
  if (l.corridor) {
    draft.route = l.corridor.points.map((q) => [...q]); $('fWidth').value = l.corridor.width_m; draft.pilotAuto = false;
  }
  $('fRes').value = String(l.resolution_m); $('fSurface').value = l.surface; $('fAnt').value = l.antenna_height_m;
  $('fRadio').value = l.name;
  draft.center = l.center; draft.pilot = l.pilot;
  setShape(l.corridor ? 'route' : 'square');
  msg(`Change what you need, then build: the file is rewritten under the same name, your radio settings are kept.`);
}

// ---------------------------------------------------------------- save / build
// a message goes under the build button while drawing a place, under the table otherwise
function msg(text, cls = '') { const m = isNew() ? $('msg') : $('locMsg'); m.textContent = text; m.className = `small ${cls}`; }
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
$('fTitle').addEventListener('input', () => { if (!$('fName').dataset.touched) $('fName').value = slug($('fTitle').value); stepNotes(); });
$('fName').addEventListener('input', () => { $('fName').dataset.touched = $('fName').value ? '1' : ''; });

async function saveLoc() {
  if (draft.shape === 'route' && draft.route.length < 2) { msg('Click at least 2 points for the route.', 'err'); return null; }
  if (!draft.center) { msg('Click on the map first, where you will stand.', 'err'); return null; }
  const name = $('fName').value.trim() || slug($('fTitle').value);
  if (!name) { msg('Give the place a name.', 'err'); $('fTitle').focus(); return null; }
  const body = {
    name, title: $('fTitle').value.trim() || name, center: draft.center, pilot: draft.pilot,
    half_size_m: +$('fHalf').value, resolution_m: +$('fRes').value, surface: $('fSurface').value,
    antenna_height_m: +$('fAnt').value, radio_from: $('fRadio').value || null, overwrite: $('fOverwrite').checked,
    corridor: draft.shape === 'route' ? { points: draft.route, width_m: +$('fWidth').value } : null,
  };
  const r = await fetch('/api/locations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) {
    if (d.exists) { $('overBox').classList.remove('hidden'); msg(`${d.error}: tick "Replace" below, or choose another name.`, 'err'); } else msg(d.error, 'err');
    return null;
  }
  msg(`Saved ${d.file}`, 'ok');
  chosen = d.name || name; save(PICK_KEY, chosen);
  await refresh(); return d.name || name;   // the server adds the number (015_name)
}

let PROG = null, BUILD_DRONE = null, buildCrs = LV95;      // the grid of the place being built (its tiles are drawn live)
async function build(name) {
  if (draft.est?.ram > 4 && !confirm(`This place needs about ${draft.est.ram.toFixed(1)} GB of memory to build and makes a ${Math.round(draft.est.scene)} MB scene. Build anyway?`)) return;
  const r = await fetch('/api/build', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
  const d = await r.json();
  if (!r.ok) { msg(d.error, 'err'); return; }
  buildCrs = (STATE?.locations || []).find((l) => l.name === name)?.crs || draftCrs();
  PROG ||= createBuildProgress({ map, toWGS: (e, n) => toWGS(e, n, buildCrs), el: { card: $('prog'), title: $('progTitle'), pct: $('progPct'), steps: $('progSteps'),
    bar: $('progBar'), now: $('progNow'), stats: $('progStats'), log: $('jobLog') } });
  PROG.start(`Building “${$('fTitle').value.trim() || name}”`);
  BUILD_DRONE ||= mountDrone($('progDrone'), { size: 34 });      // props spinning while it builds
  BUILD_DRONE.off(false); BUILD_DRONE.loop('props');
  tilesL.remove();                          // the live tiles replace the draft tile preview
  msg('');
  $('bBuild').disabled = $('bSave').disabled = true;
  $('progCancel').classList.remove('hidden'); $('progCancel').disabled = false;
  $('progCancel').onclick = async () => {
    $('progCancel').disabled = true;
    try { await fetch(`/api/jobs/${d.job}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch { /* finished meanwhile */ }
  };
  let since = 0;
  window.alpBusy?.(true);
  try { for (;;) {
    await new Promise((ok) => setTimeout(ok, 400));
    let j;
    try { j = await (await fetch(`/api/jobs/${d.job}?since=${since}`)).json(); } catch { continue; }
    since = j.events_total ?? since;
    PROG.update(j);
    if (j.status !== 'running') {
      $('bBuild').disabled = $('bSave').disabled = false; $('progCancel').classList.add('hidden');
      BUILD_DRONE.loop(null); BUILD_DRONE.off(j.status !== 'done');
      if (j.status === 'cancelled') { msg('Build cancelled. The place is saved; build it again any time.', 'err'); refresh(); break; }
      if (j.status === 'done') {
        msg('', 'ok');
        $('msg').innerHTML = `Built. <a class="btn primary" href="${esc(viewerLink(name, 'prepare'))}"><span class="k">1</span>Prepare</a>`
          + ' <button type="button" class="btn quiet" id="bBackList">Back to your places</button>';
        $('bBackList').onclick = () => { clearDraft(); setView('list'); };
      } else msg('Build failed: open “Technical details” above.', 'err');
      refresh(); break;
    }
  } } finally { window.alpBusy?.(false); }
}
function refreshAll(mode) {             // the logo spins until the job ends, however it ends
  window.alpBusy?.(true);
  return refreshAllJob(mode).finally(() => window.alpBusy?.(false));
}
async function refreshAllJob(mode) {
  const r = await fetch('/api/refresh-all', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, missing: $('fMissing').checked }) });
  const d = await r.json(), m = $('allMsg');
  if (!r.ok) { m.textContent = d.error; m.className = 'small err'; return; }
  const log = $('allLog'); log.classList.remove('hidden'); log.textContent = 'starting…';
  $('bRefreshAll').disabled = $('bZonesAll').disabled = $('bBldAll').disabled = true;
  m.textContent = mode === 'zones' ? 'Refreshing the drone zones of every place…' : mode === 'buildings' ? 'Adding 3D buildings where they are missing…' : 'Updating every place (terrain reused, your flights kept)…'; m.className = 'small';
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 800));
    const j = await (await fetch(`/api/jobs/${d.job}`)).json();
    log.textContent = j.lines.slice(-300).join('\n'); log.scrollTop = log.scrollHeight;
    if (j.status !== 'running') {
      $('bRefreshAll').disabled = $('bZonesAll').disabled = $('bBldAll').disabled = false;
      const failed = j.lines.filter((l) => /^(FAILED|\S+\s+FAILED)/.test(l.trim())).length;
      m.textContent = j.status === 'done' ? 'Every place is up to date.' : `Finished with ${failed || 'some'} error(s): see the log.`;
      m.className = `small ${j.status === 'done' ? 'ok' : 'err'}`;
      refresh(); break;
    }
  }
}
$('bRefreshAll').onclick = () => refreshAll('all');
$('bZonesAll').onclick = () => refreshAll('zones');
$('bBldAll').onclick = () => refreshAll('buildings');
$('bSave').onclick = saveLoc;
$('bBuild').onclick = async () => { const n = await saveLoc(); if (n) build(n); };

// ---------------------------------------------------------------- search
// The worldwide search is off until switched on: it sends what is typed to a second outside service (Photon).
const WORLD_KEY = 'fpv3d:worldsearch';
try { $('fWorldSearch').checked = localStorage.getItem(WORLD_KEY) === '1'; } catch { /* private mode */ }
$('fWorldSearch').onchange = () => {
  try { localStorage.setItem(WORLD_KEY, $('fWorldSearch').checked ? '1' : '0'); } catch { /* private mode */ }
  $('search').dispatchEvent(new Event('input'));          // search again with the new choice
};
let searchT = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchT);
  const q = $('search').value.trim();
  if (q.length < 2) { $('results').innerHTML = ''; return; }
  searchT = setTimeout(async () => {
    try {
      const world = $('fWorldSearch').checked;
      const res = await (await fetch(`/api/search?q=${encodeURIComponent(q)}${world ? '&world=1' : ''}`)).json();
      $('results').innerHTML = res.length ? '' : `<li class="muted">No match (or offline)${world ? '' : '. For places outside Switzerland, tick the box below or type a position (47.26 11.39).'}</li>`;
      for (const r of res) {
        const li = document.createElement('li'); li.textContent = r.label;
        pressable(li, () => {
          map.setView([r.lat, r.lon], 14);
          if (!isNew()) openNew();
          draft.center = [r.lat, r.lon]; draft.pilot = [r.lat, r.lon];
          if (!$('fTitle').value) { $('fTitle').value = r.label.split(/[,(]/)[0].trim(); $('fTitle').dispatchEvent(new Event('input')); }
          $('mapHint').classList.add('hidden');
          updatePreview(); $('results').innerHTML = ''; document.activeElement?.blur?.();   // the drop-down closes
        });
        $('results').appendChild(li);
      }
    } catch { $('results').innerHTML = '<li class="muted">search unavailable</li>'; }
  }, 300);
});

// ---------------------------------------------------------------- the position under the mouse, the ··· menu
const showPos = (lat, lon) => {
  const crs = crsFor(lat, lon), [e, n] = toGrid(lat, lon, crs);
  $('topCoords').textContent = `${fmtDeg4(lat, lon)}   ${gridName(crs)} ${fmtLV(e, n)}`;
};
const showCentre = () => { const c = map.getCenter().wrap(); showPos(c.lat, c.lng); };
map.on('mousemove', (e) => { const w = e.latlng.wrap(); showPos(w.lat, w.lng); });
map.on('mouseout', showCentre);
map.on('moveend', () => { if (!$('map').matches(':hover')) showCentre(); });
showCentre();
// theme.js puts the dark / light switch next to the name once the page is there: it belongs in the menu, as in the viewer
addEventListener('DOMContentLoaded', () => {
  const sw = document.querySelector('#topbar .themeSw'), mode = document.querySelector('#topbar small.lite');
  if (sw) $('themeSlot').appendChild(sw);
  if (mode) $('modeSlot').appendChild(mode);
});
document.addEventListener('click', (ev) => { if (!$('topMenu').contains(ev.target)) $('topMenu').open = false; });
$('topMenu').addEventListener('keydown', (ev) => {   // Esc closes the menu and goes back to its ··· button
  if (ev.key === 'Escape' && $('topMenu').open) { $('topMenu').open = false; $('topMenu').querySelector('summary').focus(); }
});
// the map's box changes when the view changes sides or the window turns: Leaflet has to measure it again
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe($('map'));
// keys, as in the viewer: 1 2 3 open the chosen place in that mode, N a new place, Esc back to the list
addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
  const go = { 1: 'prepare', 2: 'fly', 3: 'review', F1: 'prepare', F2: 'fly', F3: 'review' }[e.key];
  if (go) { e.preventDefault(); location.href = document.querySelector(`#topbar [data-go="${go}"]`).href; return; }
  if ((e.key === 'n' || e.key === 'N') && !isNew()) openNew();
  else if (e.key === 'Escape' && isNew() && !$('topMenu').open) $('bCancelNew').click();
});
setView('list');
updatePreview();
refresh();
