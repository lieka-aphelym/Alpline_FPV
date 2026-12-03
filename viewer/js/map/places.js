// fpv3d places page: the words the table and the place card use, kept apart from the map so that
// tests/test_warn.mjs can check them in Node (map.js needs Leaflet and a page).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-11-29' -> '29 Nov' this year, 'Nov 2025' before */
export function shortDay(iso, year = new Date().getFullYear()) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return y === year ? `${d} ${MONTHS[m - 1]}` : `${MONTHS[m - 1]} ${y}`;
}

/** '007_moleson' -> ['007', 'moleson']; 'test' -> ['', 'test'] */
export function splitName(name) {
  const m = /^(\d+)_(.+)$/.exec(name || '');
  return m ? [m[1], m[2]] : ['', name || ''];
}

/** A place's words without its number: a title that repeats the file name ('001_LAKE') reads 'LAKE' */
export function placeTitle(l) {
  const [num, rest] = splitName(l.name), t = (l.title || rest).trim();
  const m = num && new RegExp(`^${num}[_ ]+`).exec(t);
  return (m ? t.slice(m[0].length) : t).replace(/_/g, ' ');
}

/** Days since a zone copy was fetched ('2026-11-25 10:23'); null when none. Zones older than a week: refresh. */
export const zoneDays = (fetched, now = Date.now()) => (fetched ? Math.floor((now - Date.parse(fetched.replace(' ', 'T'))) / 864e5) : null);

/** What a place's zones mean for flying it, worst first: [words, state] with state ok / warn / bad. */
export function zoneWord(kinds = {}, count) {
  if (kinds.PROHIBITED) return [`${kinds.PROHIBITED} prohibited`, 'bad'];
  if (kinds.REQ_AUTHORISATION) return [`${kinds.REQ_AUTHORISATION} to ask`, 'warn'];
  if (kinds.CONDITIONAL) return [`${kinds.CONDITIONAL} with rules`, 'warn'];
  return count == null ? ['unknown', ''] : ['none', 'ok'];
}

/** The state word of a place in the table: built, zones old (over 7 days), not built, error. */
export function placeState(l, now = Date.now()) {
  if (l.error) return ['ERROR', 'bad'];
  if (!l.built) return ['NOT BUILT', ''];
  const days = zoneDays(l.brief?.zones_fetched, now);
  return days != null && days > 7 ? ['ZONES OLD', 'warn'] : ['BUILT', 'ok'];
}
