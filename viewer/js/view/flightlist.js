// Alpline viewer, Review mode: the flights of this place as a real list instead of file names in a drop-down.
// Grouped by day (newest first), one row per flight: the time, a readable name, what it came from (LIVE: the radio's
// log during the flight, BLACKBOX: the drone's own log, SIM: a training flight), its length and its farthest point.
// A live log and a blackbox log of the same flight (started within 3 minutes) share one row; the header then lets
// you pick which of the two is shown. The hidden #trackPick stays the one source of truth for the chosen flight.
import { esc } from '../core/esc.js';
// the same as trackmath.js, which needs three.js: this file stays testable without a browser
const fmtTime = (s) => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
import { fmtDist } from '../core/format.js';

const STAMP = /(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})/;
// a day without a time, as people name their own files: "2026-11-29_vol1", "NIMBUS_20261004_flight2"
const DAY_ONLY = /(?<!\d)(20\d{2})-?(\d{2})-?(\d{2})(?!\d)/;
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const TAG = { live: 'LIVE', blackbox: 'BLACKBOX', sim: 'SIM', log: 'LOG' };
// the header says it in words; a plain log file says nothing (its file name follows on the same line)
const KIND_WORDS = { live: 'live log', blackbox: 'blackbox', sim: 'training flight' };

/** What a flight is, from its name and the file it came from. */
export function flightKind(t) {
  const s = `${t.source || ''} ${t.name}`;
  if (/_sim_|^sim_|[\\/]sim[\\/]/.test(s)) return 'sim';
  if (/[\\/]live[\\/]|_live(_|$)/.test(s)) return 'live';           // also "2026-11-29_vol1_live", named by hand
  if (/[\\/]blackbox[\\/]|_bb_|_blackbox(_|$)/.test(s)) return 'blackbox';
  return 'log';
}

/** When it flew: from the date and time in its name ("…_2026-11-29_1445"), else the day alone ("2026-11-29_vol1",
 *  "…_20261004_…", marked noTime), else null. */
export function flightWhen(t) {
  const m = STAMP.exec(t.name) || STAMP.exec(t.source || '');
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const d = DAY_ONLY.exec(t.name) || DAY_ONLY.exec(t.source || '');
  if (!d || +d[2] < 1 || +d[2] > 12 || +d[3] < 1 || +d[3] > 31) return null;
  const w = new Date(+d[1], +d[2] - 1, +d[3]);
  w.noTime = true;
  return w;
}

/** A readable name: the owner's own words stay; an automatic name ("001_lake_live_2026-11-29_1445") becomes "".
 *  The date leaves the name too: the list and the header show it on their own. */
export function flightLabel(t, scene) {
  let s = t.name.replace(STAMP, '').replace(new RegExp(DAY_ONLY.source, 'g'), '').replace(/^_+/, '')
    .replace(new RegExp(`^${scene}_?`), '').replace(/^\d{3}_[a-z0-9]+_?/, '');
  s = s.replace(/(^|_)(live|bb|sim|replay|blackbox|\d{2})(?=_|$)/g, '_').replace(/_+/g, ' ').trim();
  return s;
}

/** Days, newest first; in each the flights in time order, live and blackbox logs of one flight together. */
export function groupFlights(tracks, scene) {
  const items = tracks.map((t) => ({ t, kind: flightKind(t), when: flightWhen(t), label: flightLabel(t, scene) }));
  const rows = [];
  for (const it of items.sort((a, b) => (a.when?.getTime() ?? 0) - (b.when?.getTime() ?? 0))) {
    // two times: within 3 minutes. A day without a time pairs by its name on that day: "vol1_live" with
    // "vol1_blackbox", not with "vol2_live"; the row then takes the time the other log knows
    const near = (r) => (it.when.noTime || r.when.noTime
      ? r.when.toDateString() === it.when.toDateString() && !!r.label && r.label === it.label
      : Math.abs(r.when - it.when) <= 180e3);
    const pair = it.when && (it.kind === 'live' || it.kind === 'blackbox')
      && rows.find((r) => r.when && near(r) && !r.parts.some((p) => p.kind === it.kind)
        && r.parts.every((p) => p.kind === 'live' || p.kind === 'blackbox'));
    if (pair) {
      pair.parts.push(it); if (!pair.label) pair.label = it.label;
      if (pair.when.noTime && !it.when.noTime) pair.when = it.when;
      continue;
    }
    rows.push({ when: it.when, parts: [it], label: it.label });
  }
  rows.sort((a, b) => (a.when?.getTime() ?? 0) - (b.when?.getTime() ?? 0));
  const days = new Map();
  for (const r of rows) {
    const k = r.when ? r.when.toDateString() : 'undated';
    if (!days.has(k)) days.set(k, { key: k, date: r.when, rows: [] });
    days.get(k).rows.push(r);
  }
  for (const d of days.values()) {                    // "Flight 1, 2, 3" in the day's order where there is no name
    let n = 0;
    for (const r of d.rows) { n++; r.n = n; r.parts.sort((a, b) => (a.kind === 'blackbox' ? -1 : b.kind === 'blackbox' ? 1 : 0)); }
  }
  return [...days.values()].sort((a, b) => (b.date?.getTime() ?? -1) - (a.date?.getTime() ?? -1));
}

export function initFlightList({ S, $ }) {
  const open = new Set();                             // older days unfolded by hand
  const pick = (file) => { const s = $('trackPick'); s.value = file; s.dispatchEvent(new Event('change')); };
  const fmtLen = (s) => (s == null ? '' : s >= 90 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);
  const time = (d) => (d && !d.noTime ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '–');

  function render() {
    const tracks = S.meta?.tracks || [], kind = $('flKind').value;
    const days = groupFlights(tracks.filter((t) => !kind || flightKind(t) === kind), S.meta?.name || '');
    $('flCount').textContent = `${tracks.length} here`;
    const cur = $('trackPick').value;
    if (!tracks.length) {
      $('flightList').innerHTML = '<p class="tx flEmpty">No flight yet. Record one live in Fly, fly a training flight, or download the blackbox below.</p>';
      return;
    }
    $('flightList').innerHTML = days.map((d, i) => {
      const folded = i > 0 && !open.has(d.key) && !d.rows.some((r) => r.parts.some((p) => p.t.file === cur));
      const head = `<button type="button" class="flDay" data-day="${esc(d.key)}" aria-expanded="${!folded}">
        <span>${d.date ? esc(DAY.format(d.date)) : 'No date'}</span><span>${d.rows.length} flight${d.rows.length > 1 ? 's' : ''}</span></button>`;
      if (folded) return head;
      return head + d.rows.map((r) => {
        const main = r.parts[0].t, on = r.parts.some((p) => p.t.file === cur);
        const name = r.label ? r.label.replace(/^./, (c) => c.toUpperCase()) : `Flight ${r.n}`;
        const tags = r.parts.map((p) => `<span class="tag" data-k="${p.kind}">${TAG[p.kind]}</span>`).join('');
        const pack = main.pack_name ? `<span>${esc(main.pack_name)}</span>` : '';
        return `<button type="button" class="fl${on ? ' on' : ''}" role="option" aria-selected="${on}" data-file="${esc(main.file)}">
          <span class="t">${time(r.when)}</span><span class="nm">${esc(name)}</span>
          <span class="meta">${tags}<span>${fmtLen(main.duration_s)}</span><span>${main.max_dist_m != null ? fmtDist(main.max_dist_m) : ''}</span>${pack}</span></button>`;
      }).join('');
    }).join('');
    $('flightList').querySelectorAll('button.fl').forEach((b) => { b.onclick = () => pick(b.dataset.file); });
    $('flightList').querySelectorAll('button.flDay').forEach((b) => {
      b.onclick = () => { const k = b.dataset.day; if (open.has(k)) open.delete(k); else open.add(k); render(); };
    });
  }

  // the chosen flight: its header, the six readouts, and which log of it (live or blackbox) is shown
  function header() {
    const file = $('trackPick').value, tracks = S.meta?.tracks || [];
    const tm = tracks.find((t) => t.file === file);
    $('trkDelBtn').disabled = !tm;
    if (!tm) {
      $('rvName').textContent = tracks.length ? 'No flight chosen' : 'No flight yet';
      $('rvMeta').textContent = tracks.length ? 'Pick one in the list to replay it.' : '';
      $('rvCells').innerHTML = ''; $('rvParts').classList.add('hidden');
      return;
    }
    const days = groupFlights(tracks, S.meta.name), row = days.flatMap((d) => d.rows).find((r) => r.parts.some((p) => p.t.file === file));
    const when = row?.when || flightWhen(tm);          // the row's: a live log named with a day takes the blackbox's time
    $('rvName').textContent = row?.label ? row.label.replace(/^./, (c) => c.toUpperCase()) : row ? `Flight ${row.n}` : tm.name;
    // one grey line under the name: the day, the time, what it came from, and the file it was read from
    const kinds = (row?.parts || []).map((p) => KIND_WORDS[p.kind]).filter(Boolean);
    $('rvMeta').innerHTML = [when ? DAY.format(when) : null, when && !when.noTime ? time(when) : null, kinds.join(' and ')]
      .filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('') + `<span class="file">${esc(tm.name)}</span>`;
    const parts = row?.parts || [];
    $('rvParts').classList.toggle('hidden', parts.length < 2);
    $('rvParts').innerHTML = parts.map((p) => `<button type="button" data-file="${esc(p.t.file)}" class="${p.t.file === file ? 'on' : ''}" aria-pressed="${p.t.file === file}">${p.kind === 'live' ? 'Live log' : 'Blackbox'}</button>`).join('');
    $('rvParts').querySelectorAll('button').forEach((b) => { b.onclick = () => pick(b.dataset.file); });
    cells(tm);
  }
  function cells(tm) {
    const tr = S.track && S.trackFile === tm.file ? S.track : null;
    const fin = (a) => (a || []).filter((v) => v != null && isFinite(v));
    const speed = tr?.speed?.length ? Math.max(...fin(tr.speed)) : null;
    const cell = fin(tr?.cell_v), low = cell.length ? Math.min(...cell) : null;
    const sight = tm.no_los_pct != null ? Math.round(100 - tm.no_los_pct) : null;
    const km = tm.max_dist_m >= 1000;
    const c = [
      ['Length', tm.duration_s != null ? fmtTime(tm.duration_s) : '–', ''],
      ['Farthest', tm.max_dist_m == null ? '–' : km ? (tm.max_dist_m / 1000).toFixed(2) : Math.round(tm.max_dist_m), km ? 'km' : 'm'],
      ['Highest', tm.max_agl_m ?? '–', 'm agl'],
      ['Time in sight', sight ?? '–', '%', sight == null ? '' : sight >= 95 ? 'ok' : sight >= 75 ? 'warn' : 'bad'],
      ['Top speed', speed != null ? Math.round(speed) : '–', 'km/h'],
      ['Lowest cell', low != null ? low.toFixed(2) : '–', 'V', low == null ? '' : low >= 3.5 ? '' : low >= 3.3 ? 'warn' : 'bad'],
    ];
    $('rvCells').innerHTML = c.map(([l, v, u, s]) => `<div class="cell"><span class="lb">${l}</span><span><b class="num"${s ? ` data-s="${s}"` : ''}>${esc(String(v))}</b>${v === '–' ? '' : `<i>${u}</i>`}</span></div>`).join('');
  }

  // delete: the flight moves to deleted/ on the server; the list and the scene refresh
  $('trkDelBtn').onclick = () => { $('trkDel').classList.toggle('hidden'); $('trkRen').classList.add('hidden'); $('trkDelMsg').textContent = ''; };
  $('trkDelCancel').onclick = () => $('trkDel').classList.add('hidden');
  $('rvCmpBtn').onclick = () => {
    const box = $('rvCmp'), on = box.classList.toggle('hidden') === false;
    $('rvCmpBtn').setAttribute('aria-expanded', String(on)); $('rvCmpBtn').classList.toggle('on', on);
  };
  $('flKind').onchange = render;

  return {
    render() { render(); header(); },
    header, cells,
    async remove(refreshTracks) {
      const name = S.track?.name; if (!name) return;
      $('trkDelMsg').textContent = 'deleting…';
      try {
        const r = await fetch('/api/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scene: S.meta.name, flight: name }) });
        let j = {}; try { j = await r.json(); } catch { /* not the Alpline server */ }
        if (!r.ok || j.error) throw new Error(j.error || `server answered ${r.status}`);
        $('trkDel').classList.add('hidden');
        await refreshTracks('');
      } catch (e) { $('trkDelMsg').textContent = e.message; }
    },
  };
}
