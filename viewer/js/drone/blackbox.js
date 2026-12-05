// Review (and the field page): Blackbox (USB). Starts `fpv3d blackbox` on the server (POST /api/blackbox) and shows its
// progress lines; flights added to this location are loaded right away, others get a link to their location.
import { esc } from '../core/esc.js';
import { askPacks } from '../battery/battery.js';

export function initBlackbox({ S, $, onAdded }) {
  const btn = $('bbGet');
  if (!btn) return;
  initErase($);
  let box = $('bbLog');
  const show = (lines, status) => {
    box.classList.remove('hidden');
    box.innerHTML = lines.filter((l) => !l.startsWith('ADDED ') && !l.startsWith('BATTERY ')).map((l) => {
      const cls = /→ added|^done: [1-9]/.test(l) ? 'ok' : /^(No |The |error|Traceback)|could not|failed/i.test(l) ? 'bad' : '';
      return `<div class="${cls}">${esc(l)}</div>`;
    }).join('') + (status === 'running' ? '<div class="muted">…</div>' : '');
    box.scrollTop = box.scrollHeight;
  };
  btn.onclick = async () => {
    box = S.field?.bbBox() || $('bbLog');         // the field page shows it large; the Review column otherwise
    btn.disabled = true; window.alpBusy?.(true);
    show(['starting…'], 'running');
    try {
      const r = await fetch('/api/blackbox', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene: S.meta.name, only_here: $('bbHere').checked }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
      let k;
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 700));
        k = await (await fetch(`/api/jobs/${j.job}`)).json();
        show(k.lines || [], k.status);
        if (k.status !== 'running') break;
      }
      const added = (k.lines || []).filter((l) => l.startsWith('ADDED ')).map((l) => l.split(' ').slice(1));
      const here = added.filter(([scene]) => scene === S.meta.name);
      const other = [...new Set(added.filter(([scene]) => scene !== S.meta.name).map(([scene]) => scene))];
      if (other.length) {
        box.insertAdjacentHTML('beforeend', `<div>open ${other.map((n) => `<a href="?scene=${encodeURIComponent(n)}">${esc(n)}</a>`).join(', ')} to see the other flights</div>`);
      }
      if (here.length) await onAdded(`tracks/${here.at(-1)[1]}.json`);
      const bats = (k.lines || []).filter((l) => l.startsWith('BATTERY ')).map((l) => l.slice(8).trim());
      if (bats.length) await askPacks(box, bats);
    } catch (e) {
      show([`could not start: ${e.message}`], 'failed');
    } finally { btn.disabled = false; window.alpBusy?.(false); }
  };
}

// Erase the drone's blackbox: step 1 asks the server whether the last download copied all of it and shows what goes,
// step 2 erases exactly that size (the server refuses if it changed in between). Alpline never erases by itself.
function initErase($) {
  const btn = $('bbErase'), box = $('bbEraseBox');
  if (!btn || !box) return;
  const mb = (n) => `${(n / 2 ** 20).toFixed(1)} MB`;
  const close = () => { box.classList.add('hidden'); box.innerHTML = ''; btn.disabled = false; };
  btn.onclick = async () => {
    btn.disabled = true; box.classList.remove('hidden'); box.textContent = 'Checking the drone…';
    let c;
    try { c = await (await fetch('/api/blackbox/erase', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: 'check' }) })).json(); } catch (e) { c = { ok: false, reason: `no answer (${e.message})` }; }
    if (!c.ok) {
      box.innerHTML = `<p class="bad">${esc(c.reason || c.error || 'Not possible now.')}</p><div class="row"><button type="button" class="btn" id="bbErNo">Close</button></div>`;
      $('bbErNo').onclick = close;
      return;
    }
    box.innerHTML = `<p><b>Erase the blackbox on the drone?</b> This deletes the ${mb(c.used)} of flight logs on ${esc(c.board || 'the drone')}.
      Alpline copied all of it on ${esc(c.when || '?')} (<code>logs/blackbox/${esc(c.folder || '')}</code>): your flights stay here,
      but the drone's own copy cannot be brought back.</p>
      <div class="row"><button type="button" class="btn danger" id="bbErGo">Erase ${mb(c.used)}</button><button type="button" class="btn" id="bbErNo">Cancel</button></div>`;
    $('bbErNo').onclick = close;
    $('bbErGo').onclick = async () => {
      $('bbErGo').disabled = true; $('bbErNo').disabled = true; window.alpBusy?.(true);
      const tone = (x) => (/^done:/.test(x) ? 'ok' : /^(No |The |error|Traceback)/i.test(x) ? 'bad' : '');
      const lines = (l, run) => { box.innerHTML = l.map((x) => `<div class="${tone(x)}">${esc(x)}</div>`).join('')
        + (run ? '<div class="muted">…</div>' : ''); };
      try {
        const r = await fetch('/api/blackbox/erase', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ step: 'erase', used: c.used }) });
        const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
        let k;
        for (;;) {
          await new Promise((ok) => setTimeout(ok, 1000));
          k = await (await fetch(`/api/jobs/${j.job}`)).json();
          lines(k.lines || [], k.status === 'running');
          if (k.status !== 'running') break;
        }
      } catch (e) { lines([`error: ${e.message}`], false); }
      box.insertAdjacentHTML('beforeend', '<div class="row"><button type="button" class="btn" id="bbErNo">Close</button></div>');
      $('bbErNo').onclick = close;
      window.alpBusy?.(false);
    };
  };
}
