// Alpline online, the core of a place built in the browser (demo/web/online/), run in Node against the fake services of
// tests/mock_stac.py. Called by tests/test_webbuild.py, which then compares what it wrote with the fake heights and
// with fpv3d/los.py:
//   node tests/test_webbuild.mjs <the viewer copy of a built demo> <mock port> <output folder>
// The aerial photo needs a real browser (canvas, image decoding): it is checked in the browser, not here.
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';

const [viewer, port, outDir] = process.argv.slice(2);
const { buildPlace } = await import(pathToFileURL(join(viewer, 'online', 'builder.js')).href);
const bases = { stac: `http://127.0.0.1:${port}/api/stac/v0.9`, ign: `http://127.0.0.1:${port}/ign`, swissPhoto: 'unused' };

const places = [
  { name: 'web-swiss', title: 'Swiss test', lat: 46.5486, lon: 7.0181, half: 600 },     // the fake swisstopo peak
  { name: 'web-france', title: 'French test', lat: 45.62, lon: 6.77, half: 600 },      // the fake IGN slope
];
for (const p of places) {
  const phases = new Set();
  const r = await buildPlace(p, { bases, onProgress: (ph) => phases.add(ph) });
  const d = join(outDir, p.name);
  mkdirSync(d, { recursive: true });
  for (const [f, body] of Object.entries(r.files)) writeFileSync(join(d, f), typeof body === 'string' ? body : Buffer.from(body));
  writeFileSync(join(d, 'phases.json'), JSON.stringify([...phases]));
  console.log(`${p.name}: ${r.meta.grid.cols} x ${r.meta.grid.rows} on ${r.meta.grid.crs}, ${r.meta.terrain_sources.map((s) => s.name)}`);
}
// outside Switzerland and France: a clear refusal, not an empty place
try {
  await buildPlace({ lat: 47.26, lon: 11.39, half: 300 }, { bases });
  console.log('outside: built (wrong)');
} catch (e) { writeFileSync(join(outDir, 'outside.txt'), e.message); }
