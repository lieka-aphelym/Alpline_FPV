// fpv3d — small helpers for the panels.
/** make a non-button element (a list row, a name) work like a button: Tab reaches it, Enter and Space press it */
export function pressable(el, fn) {
  el.tabIndex = 0; el.setAttribute('role', 'button'); el.onclick = fn;
  el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn(e); } };
}
