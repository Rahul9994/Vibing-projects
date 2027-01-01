// Small things every part of the viewer shares: DOM helpers, saved settings, the note data,
// one event bus and one animation loop.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, k) => a + (b - a) * k;
// Same easing speed at any frame rate (60, 144, 165 Hz...).
export const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));

export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

// ------------------------------------------------------------------ saved on this device

export const store = {
  get(k) { try { return localStorage.getItem('jarvis-' + k) || ''; } catch { return ''; } },
  set(k, v) { try { if (v) localStorage.setItem('jarvis-' + k, v); else localStorage.removeItem('jarvis-' + k); } catch { /* private mode */ } },
};
export const prefs = {
  get(k, fallback) { const v = store.get(k); return v === '' ? fallback : v === '1'; },
  set(k, v) { store.set(k, v ? '1' : '0'); },
};

// ------------------------------------------------------------------ events

const bus = new EventTarget();
export const on = (name, fn) => bus.addEventListener(name, (e) => fn(e.detail));
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));

// ------------------------------------------------------------------ one loop for everything

const jobs = new Set();
let last = 0;
let fpsFrames = 0;
let fpsSince = 0;
export const perf = { fps: 0 };
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
  last = now;
  fpsFrames++;
  if (now - fpsSince >= 1000) {
    perf.fps = Math.round((fpsFrames * 1000) / (now - fpsSince));
    fpsFrames = 0; fpsSince = now;
    emit('second', perf.fps);
  }
  for (const job of jobs) job(dt, now / 1000);
  requestAnimationFrame(loop);
}
requestAnimationFrame((now) => { last = fpsSince = now; loop(now); });
export const everyFrame = (fn) => { jobs.add(fn); return () => jobs.delete(fn); };

// ------------------------------------------------------------------ the notes

const PALETTE = ['#4cc9f0', '#ffd166', '#f72585', '#06d6a0', '#b388ff', '#ff8c42', '#72efdd', '#ff5d73', '#9ef01a', '#7b8cff', '#f4a261', '#48bfe3'];
const bundled = typeof GRAPH !== 'undefined' ? GRAPH : { nodes: [], links: [] };

export const data = { nodes: bundled.nodes, links: bundled.links };
const groups = [...new Set(data.nodes.map((n) => n.group))].sort();
export function groupColor(g) {
  if (!groups.includes(g)) groups.push(g);
  return PALETTE[groups.indexOf(g) % PALETTE.length];
}
export const groupCounts = () => {
  const counts = new Map();
  data.nodes.forEach((n) => counts.set(n.group, (counts.get(n.group) || 0) + 1));
  return [...counts].sort((a, b) => a[0].localeCompare(b[0]));
};

const adj = new Map();
export const endId = (end) => (typeof end === 'object' ? end.id : end);
export function addEdge(l) {
  const a = endId(l.source), b = endId(l.target);
  for (const [x, y] of [[a, b], [b, a]]) { if (!adj.has(x)) adj.set(x, new Set()); adj.get(x).add(y); }
}
data.links.forEach(addEdge);

export const nodeById = (id) => data.nodes[id];
export const nodeByTitle = (title) => { const t = title.toLowerCase(); return data.nodes.find((n) => n.label.toLowerCase() === t); };
export const neighbours = (id) => [...(adj.get(id) || [])].map(nodeById).filter(Boolean);
export function replaceData(payload) {
  adj.clear();
  data.nodes = payload.nodes; data.links = payload.links;
  data.links.forEach(addEdge);
  emit('data');
}
export const profile = () => data.nodes.find((n) => n.meta?.kind === 'profile');
