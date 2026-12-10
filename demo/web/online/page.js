// Alpline online: the build page. Choose a point (map, search or this device's position), a size, then build: the
// heights and photo come straight from swisstopo / IGN, the signal shadows are computed in a worker, the place is kept
// in this browser (store.js) and opens in FLY, the signal shadows on.
import { buildPlace, gridAround, WEB } from './builder.js';
import { makePhoto, photoRes } from './photo.js';
import { inFrance, inSwitzerland, covered } from './sources.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const fmt = (v, d = 5) => v.toFixed(d);
let point = null, ctl = null;

$('wbGet').href = window.ALPLINE_RELEASES || 'https://github.com/lieka-aphelym/Alpline_FPV/releases/latest';

// ---------------------------------------------------------------- map
const map = L.map('wbMap', { zoomControl: true, attributionControl: true }).setView([46.6, 6.9], 7);
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  { attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19, referrerPolicy: 'origin', className: 'darkTiles' });
const photo = L.layerGroup([
  L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
    { attribution: 'IGN BD ORTHO', maxZoom: 19 }),
  L.tileLayer('https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
    { attribution: '© swisstopo', maxZoom: 19, bounds: [[45.8, 5.95], [47.85, 10.5]] }),
]);
osm.addTo(map);
L.control.layers({ Map: osm, Photo: photo }, null, { position: 'topright' }).addTo(map);
let square = null, pin = null;

function drawArea() {
  if (!point) return;
  const half = +document.querySelector('input[name=wbSize]:checked').value;
  const dLat = half / 111320, dLon = half / (111320 * Math.cos(point.lat * Math.PI / 180));
  const b = [[point.lat - dLat, point.lon - dLon], [point.lat + dLat, point.lon + dLon]];
  square?.remove(); pin?.remove();
  square = L.rectangle(b, { color: '#ffd60a', weight: 2, fill: false, interactive: false }).addTo(map);
  pin = L.circleMarker([point.lat, point.lon], { radius: 6, color: '#000', weight: 2, fillColor: '#ffd60a', fillOpacity: 1 }).addTo(map);
  cost(half);
}

function cost(half) {
  const g = gridAround(point.lat, point.lon, half), km = (g.cols * g.res) / 1000;
  const swiss = g.crs === 'EPSG:2056' && inSwitzerland(point.lat, point.lon);
  const heightsMb = swiss ? (Math.ceil(km) + 1) ** 2 * 0.75 : ((km * 1000 / (g.res / 2)) ** 2 * 4) / 1e6;
  const pr = photoRes(g), tiles = ((km * 1000) / (pr * 256 * 0.7) + 1) ** 2;
  const mb = heightsMb + tiles * 0.02;
  $('wbCost').textContent = `${km.toFixed(1)} x ${km.toFixed(1)} km, heights ${g.res} m, photo ${pr} m. About ${Math.max(1, Math.round(mb))} MB to download.`;
}

function setPoint(lat, lon, title) {
  point = { lat, lon };
  $('wbPt').textContent = `${fmt(lat)} N  ${fmt(lon)} E`;
  const fr = inFrance(lat, lon), ch = inSwitzerland(lat, lon);
  $('wbSrc').textContent = ch && fr ? 'swisstopo and IGN (border)' : ch ? 'swisstopo (Switzerland)' : fr ? 'IGN (France)'
    : 'Not covered online: Switzerland and France only';
  $('wbSrc').classList.toggle('bad', !covered(lat, lon));
  $('wbGo').disabled = !covered(lat, lon);
  if (title && !$('wbName').dataset.typed) $('wbName').value = title;
  drawArea();
}
map.on('click', (e) => setPoint(e.latlng.lat, e.latlng.lng));
document.querySelectorAll('input[name=wbSize]').forEach((r) => r.addEventListener('change', drawArea));
$('wbName').addEventListener('input', () => { $('wbName').dataset.typed = $('wbName').value ? '1' : ''; });

// ---------------------------------------------------------------- search and position
function go(lat, lon, title, zoom = 14) { setPoint(lat, lon, title); map.setView([lat, lon], zoom); $('wbResults').hidden = true; }

async function search(q) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
  if (m) { go(+m[1], +m[2], ''); return; }
  const out = [];
  const tasks = [
    fetch(`https://api3.geo.admin.ch/rest/services/api/SearchServer?searchText=${encodeURIComponent(q)}&type=locations&limit=6&sr=4326`)
      .then((r) => r.json()).then((j) => (j.results || []).forEach((x) => out.push({
        title: (x.attrs.label || '').replace(/<[^>]+>/g, ''), lat: x.attrs.lat, lon: x.attrs.lon, from: 'swisstopo' }))),
    fetch(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(q)}&limit=6&index=poi,address`)
      .then((r) => r.json()).then((j) => (j.features || []).forEach((f) => out.push({
        title: f.properties.label || f.properties.name?.[0] || q, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], from: 'IGN' }))),
  ];
  await Promise.allSettled(tasks);
  const ul = $('wbResults');
  ul.innerHTML = '';
  // swisstopo's search always answers something (project notes, 16 Nov 2026): keep what shares a word with the query
  const plain = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const words = plain(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const fits = (r) => !words.length || words.some((w) => plain(r.title).includes(w));
  for (const r of out.filter((r) => covered(r.lat, r.lon) && fits(r)).slice(0, 10)) {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = '<span></span><small class="mono"></small>';
    b.firstChild.textContent = r.title; b.lastChild.textContent = `${r.from}  ${r.lat.toFixed(3)} ${r.lon.toFixed(3)}`;
    // a short name: "Sommet principal Rochers de Naye (VD) - Veytaux" becomes "Sommet principal Rochers de Naye"
    b.onclick = () => go(r.lat, r.lon, r.title.split(/,| \(| - /)[0].trim());
    li.append(b); ul.append(li);
  }
  if (!ul.children.length) ul.innerHTML = '<li class="hint">Nothing found in Switzerland or France.</li>';
  ul.hidden = false;
}
let timer = null;
$('wbQ').addEventListener('input', () => { clearTimeout(timer); const q = $('wbQ').value.trim(); if (q.length >= 3) timer = setTimeout(() => search(q), 350); });
$('wbQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); search($('wbQ').value.trim()); } });
$('wbHere').onclick = () => {
  if (!navigator.geolocation) { showErr('This browser does not give its position.'); return; }
  $('wbHere').disabled = true;
  navigator.geolocation.getCurrentPosition((p) => { $('wbHere').disabled = false; go(p.coords.latitude, p.coords.longitude, 'Here', 15); },
    (e) => { $('wbHere').disabled = false; showErr(`No position: ${e.message || 'refused'}.`); }, { enableHighAccuracy: true, timeout: 20000 });
};

// ---------------------------------------------------------------- build
function showErr(t) { $('wbErr').textContent = t; $('wbErr').hidden = !t; }
const PHASES = ['heights', 'photo', 'shadows'];
function phase(ph, f, label) {
  for (const p of PHASES.slice(0, Math.max(0, PHASES.indexOf(ph)))) {       // a step that went by is over (a photo may be skipped)
    const done = document.querySelector(`.ph[data-ph="${p}"]`);
    if (done && done.dataset.on !== 'done') { done.dataset.on = 'done'; done.querySelector('b').style.width = '100%'; done.querySelector('em').textContent = p === 'photo' && f === 0 ? '' : 'done'; }
  }
  const el = document.querySelector(`.ph[data-ph="${ph}"]`);
  if (el) { el.querySelector('b').style.width = `${Math.round(f * 100)}%`; el.dataset.on = f >= 1 ? 'done' : 'run'; el.querySelector('em').textContent = f >= 1 ? 'done' : `${Math.round(f * 100)} %`; }
  if (label) $('wbMsg').textContent = label;
}

function shadowsInWorker(args, onProgress) {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL('./shadow-worker.js', import.meta.url), { type: 'module' });
    ctl?.signal.addEventListener('abort', () => { w.terminate(); fail(new Error('stopped')); });
    w.onmessage = (e) => {
      if (e.data.progress != null) onProgress(e.data.progress);
      else if (e.data.done) { w.terminate(); ok(e.data.done); } else { w.terminate(); fail(new Error(e.data.error)); }
    };
    w.onerror = (e) => { w.terminate(); fail(new Error(e.message || 'the shadow worker failed')); };
    w.postMessage(args);
  });
}

$('wbGo').onclick = async () => {
  if (!point) return;
  showErr('');
  ctl = new AbortController();
  $('wbGo').disabled = true; $('wbProg').hidden = false;
  document.querySelectorAll('.ph').forEach((el) => { el.dataset.on = ''; el.querySelector('b').style.width = '0'; el.querySelector('em').textContent = ''; });
  window.alpBusy?.(true);
  const t0 = performance.now();
  try {
    await store.ready();
    const half = +document.querySelector('input[name=wbSize]:checked').value;
    const title = $('wbName').value.trim() || `${point.lat.toFixed(4)}, ${point.lon.toFixed(4)}`;
    const r = await buildPlace({ ...point, half, title }, { signal: ctl.signal, onProgress: phase, photo: makePhoto, shadows: shadowsInWorker });
    $('wbMsg').textContent = 'Keeping the place on this device…';
    await store.save(r.name, r.files, { name: r.name, title: r.meta.title, lat: point.lat, lon: point.lon, half,
      built: new Date().toISOString(), seconds: Math.round((performance.now() - t0) / 1000), mb: +(r.downloaded / 1e6).toFixed(1) });
    location.href = `index.html?scene=${encodeURIComponent(r.name)}&mode=fly`;
  } catch (e) {
    console.error(e);
    showErr(ctl.signal.aborted ? 'Stopped.' : `The place could not be built: ${e.message || e}`);
    $('wbGo').disabled = false; $('wbProg').hidden = true;
  } finally { window.alpBusy?.(false); }
};
$('wbStop').onclick = () => ctl?.abort();

// ---------------------------------------------------------------- places kept here
async function showMine() {
  const all = await store.list(), ul = $('wbMine');
  ul.innerHTML = all.length ? '' : '<li class="hint">None yet.</li>';
  for (const p of all) {
    const li = document.createElement('li');
    li.innerHTML = '<a></a><small class="mono"></small><button type="button" class="del" title="Remove from this device">remove</button>';
    li.querySelector('a').textContent = p.title;
    li.querySelector('a').href = `index.html?scene=${encodeURIComponent(p.name)}&mode=fly`;
    li.querySelector('small').textContent = `${p.lat.toFixed(4)} ${p.lon.toFixed(4)}  ${(2 * p.half / 1000).toFixed(1)} km  ${p.built.slice(0, 10)}`;
    li.querySelector('.del').onclick = async () => { await store.remove(p.name); showMine(); };
    ul.append(li);
  }
}
store.ready().catch(() => {}).then(showMine);
const asked = new URLSearchParams(location.search);
if (asked.get('lat') && asked.get('lon')) go(+asked.get('lat'), +asked.get('lon'), asked.get('title') || '');
export { WEB };
