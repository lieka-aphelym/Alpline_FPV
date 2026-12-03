// fpv3d — small text helpers shared by the pages. No three.js here, so the map page and the flat maps can load it.

/** a distance in words: "840 m", "1.25 km" (trim: "1.5 km" instead of "1.50 km", for map labels) */
export const fmtDist = (m, { trim = false } = {}) => {
  if (!(m >= 1000)) return `${Math.round(m)} m`;          // as before: a missing value reads "NaN m", not "NaN km"
  const km = (m / 1000).toFixed(2);
  return `${trim ? +km : km} km`;
};

/** a clean ASCII file name from what the user typed (the server checks it again) */
export const slugify = (s) => s.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9-]+/g, '_')
  .replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 60);

/** a title without emoji (file names and the launcher's fonts can't show them) */
export const noEmoji = (s) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/\s{2,}/g, ' ').trim();
