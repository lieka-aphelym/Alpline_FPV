// Alpline online: computes the blind-spot volumes (shadows.js) away from the page, which keeps drawing meanwhile.
import { ceilings } from './shadows.js';

self.onmessage = (e) => {
  try {
    let last = 0;
    const r = ceilings({ ...e.data, onProgress: (f) => { if (f - last > 0.02 || f === 1) { last = f; self.postMessage({ progress: f }); } } });
    self.postMessage({ done: r }, [r.data.buffer]);
  } catch (err) { self.postMessage({ error: String(err?.message || err) }); }
};
