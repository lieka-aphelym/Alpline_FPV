// Alpline online: the places built in this browser. They are kept in the browser's Cache Storage under the address
// the viewer reads them from (../scenes/<name>/<file>), and online/serve.js answers the viewer from there. Nothing leaves
// the device. A list (../scenes/web-index.json) says which ones exist.
export const CACHE = 'alpline-web-places';
const BASE = new URL('../scenes/', location.href);
const LIST = new URL('web-index.json', BASE).href;

const typeOf = (f) => (f.endsWith('.json') ? 'application/json' : f.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream');

export async function list() {
  try { const r = await (await caches.open(CACHE)).match(LIST); return r ? await r.json() : []; } catch { return []; }
}

export async function save(name, files, entry) {
  const c = await caches.open(CACHE);
  for (const [f, body] of Object.entries(files)) {
    await c.put(new URL(`${name}/${f}`, BASE).href, new Response(body, { headers: { 'Content-Type': typeOf(f) } }));
  }
  const all = (await list()).filter((p) => p.name !== name);
  all.unshift(entry);
  await c.put(LIST, new Response(JSON.stringify(all), { headers: { 'Content-Type': 'application/json' } }));
  try { await navigator.storage?.persist?.(); } catch { /* the browser decides */ }
}

export async function remove(name) {
  const c = await caches.open(CACHE), prefix = new URL(`${name}/`, BASE).href;
  for (const req of await c.keys()) if (req.url.startsWith(prefix)) await c.delete(req);
  const all = (await list()).filter((p) => p.name !== name);
  await c.put(LIST, new Response(JSON.stringify(all), { headers: { 'Content-Type': 'application/json' } }));
}

/** Can this browser keep places? (Cache Storage needs https or this computer.) */
export async function ready() {
  if (!window.caches) throw new Error('This browser cannot keep places here (no Cache Storage: the page must be on https).');
  await caches.open(CACHE);
}
