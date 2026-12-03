// Alpline viewer: three modes and one settings page, in place of the five tabs (Map, Signal, Flights, Fly, Battery).
// Built after the field test of 29 Nov 2026, where the owner found the page scattered: settings were mixed with
// actions, "Fly" and "Follow" each meant several things, and the pack was chosen in four places.
//   1 PREPARE  can I fly here? video reach, no-fly zones, my setup, what the map shows
//   2 FLY      the field page (wide screens), the live connection and the training flight
//   3 REVIEW   the flights of this place, the replay and its readouts, the pack of that flight
//   SETTINGS   every setting, in one page, saved as it changes
// The mode is a class on <body> (data-mode) that the stylesheet lays out; panel sections carry data-tab="<mode>".
export const MODES = ['prepare', 'fly', 'review', 'settings'];
// the old tab names, still used by links from the launcher (?tab=fly) and the packs page
const OLD = { map: 'prepare', signal: 'prepare', fly: 'fly', flights: 'review', battery: 'review' };
const KEY = 'fpv3d:mode', SET_KEY = 'fpv3d:setSection';
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

export function initModes({ $, asked, onChange }) {
  const panel = $('panel'), body = $('pbody');
  const buttons = [...document.querySelectorAll('#modes [data-mode], #topbar [data-mode], #panel .rail [data-mode]')];
  let current = null;

  function show(mode, { keepOpen = false } = {}) {
    mode = OLD[mode] || mode;
    if (!MODES.includes(mode)) mode = 'prepare';
    if (mode === current && !keepOpen) {               // a second press on the phone folds the sheet down
      if (!matchMedia('(min-width: 1000px) and (min-height: 501px)').matches) toggle();
      return;
    }
    const before = current;
    current = mode;
    document.body.dataset.mode = mode;
    panel.classList.remove('collapsed');
    for (const b of buttons) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
    for (const el of document.querySelectorAll('#pbody [data-tab], #flights [data-tab]')) el.classList.toggle('tab-hidden', el.dataset.tab !== mode);
    $('settings').hidden = mode !== 'settings';
    body.scrollTop = 0;
    if (mode !== 'settings') save(KEY, mode);
    // battery.js still listens for its old tab: its charts draw only while they can be seen
    panel.dispatchEvent(new CustomEvent('tabchange', { detail: mode === 'review' ? 'battery' : mode }));
    onChange?.(mode, before);
    dispatchEvent(new Event('resize'));               // the 3D view takes its new size
  }
  function toggle(force) {
    const c = panel.classList.toggle('collapsed', force);
    panel.querySelector('.railCollapse')?.setAttribute('aria-expanded', String(!c));
  }
  for (const b of buttons) b.addEventListener('click', () => show(b.dataset.mode));
  panel.querySelector('.railCollapse')?.addEventListener('click', () => toggle());

  // F1, F2, F3 (and 1, 2, 3) change the mode; not while typing, nor during a training flight (it uses the keys)
  addEventListener('keydown', (e) => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.body.classList.contains('sim-on') || document.body.classList.contains('field-on') && /^[123]$/.test(e.key)) return;
    const i = { F1: 0, F2: 1, F3: 2, 1: 0, 2: 1, 3: 2 }[e.key];
    // 0: your places; never while flying live (leaving the page would drop the link to the radio)
    if (e.key === '0') { if (!document.body.classList.contains('live-on') && !document.body.classList.contains('field-on')) location.href = 'map.html'; return; }
    if (i == null) return;
    e.preventDefault();                                // F1 would open the browser's help
    show(MODES[i], { keepOpen: true });
  });

  // ---------------------------------------------------------------- the settings page: one section at a time
  const nav = [...document.querySelectorAll('#setNav [data-set]')];
  function section(name) {
    if (!nav.some((b) => b.dataset.set === name)) name = nav[0].dataset.set;
    for (const b of nav) { const on = b.dataset.set === name; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'true' : 'false'); }
    for (const s of document.querySelectorAll('#setBody > section')) s.hidden = s.dataset.set !== name;
    $('setBody').scrollTop = 0;
    save(SET_KEY, name);
  }
  for (const b of nav) b.onclick = () => section(b.dataset.set);
  section(load(SET_KEY) || 'warnings');

  show(asked || load(KEY) || 'prepare', { keepOpen: true });
  return { show, toggle, section, get current() { return current; } };
}

/** Short words next to each settings section's name: what is set there now. Refreshed on any change. */
export function settingsSummary($) {
  const v = (id) => $(id)?.value, on = (id) => $(id)?.checked;
  const put = (id, t) => { if ($(id)) $(id).textContent = t; };
  put('setBatSum', on('batWarnOn') ? `land at ${v('batWarnPct')} %` : 'off');
  put('setSimSum', $('simPreset')?.selectedOptions[0]?.textContent || '');
  put('setMapSum', $('groundMode')?.selectedOptions[0]?.textContent?.split(' (')[0] || '');
  put('setLookSum', document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  put('setLinkSum', [...document.querySelectorAll('#linkEdit select[data-preset]')].map((s) => s.selectedOptions[0]?.textContent.split(',')[0]).filter(Boolean).join(', '));
}

/** Move an element into `slot` whenever `home` (re)creates it: the link editor rebuilds its own markup. */
export function keepIn(home, selector, slot) {
  const move = () => { const el = home.querySelector(selector); if (el && el.parentNode !== slot) slot.replaceChildren(el); };
  new MutationObserver(move).observe(home, { childList: true, subtree: true });
  move();
}

/** On a wide screen `el` lives in `target` (the review list on the left); on a phone it goes back to its place. */
export function moveWide(el, target, wide = '(min-width: 1000px) and (min-height: 501px)') {
  if (!el || !target) return;
  const home = el.parentNode, next = el.nextSibling, mq = matchMedia(wide);
  const put = () => (mq.matches ? target.appendChild(el) : home.insertBefore(el, next));
  mq.addEventListener('change', put); put();
}
