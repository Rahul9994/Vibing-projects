// The HUD: panels with real data, the project wheel, the timeline, scroll choreography for the
// reactor core, and everything that follows the mouse.
import { $, $$, clamp, damp, data, emit, escapeHtml, everyFrame, finePointer, groupColor, lerp, neighbours, on, perf, prefs, reducedMotion, sleep } from './lib.js';

const hud = $('#hud');
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen'];
const inWords = (n) => WORDS[n] || String(n);

// Text that resolves out of noise, like a display locking on.
const GLYPHS = '<>/\\|=+*^-_#0123456789';
export async function decode(el, text, ms = 420) {
  if (reducedMotion) { el.textContent = text; return; }
  const token = (el.__decode = {});
  const start = performance.now();
  for (;;) {
    const k = clamp((performance.now() - start) / ms);
    if (el.__decode !== token) return;
    const n = Math.floor(text.length * k);
    el.textContent = text.slice(0, n) + (k < 1 ? [...text.slice(n, n + 5)].map((c) => (c === ' ' ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join('') : '');
    if (k === 1) return;
    await sleep(28);
  }
}

// ------------------------------------------------------------------ clock

function tick() {
  const d = new Date();
  $('#clock-hm').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  $('#clock-s').textContent = String(d.getSeconds()).padStart(2, '0');
  $('#clock-date').textContent = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}

// ------------------------------------------------------------------ gauges: this machine, measured

const GAUGES = { battery: 'Battery', fps: 'Frame rate', reply: 'Last reply', notes: 'Notes' };
const ARC = 2 * Math.PI * 21 * 0.75; // three quarters of a circle
function buildGauges() {
  $('#gauges').innerHTML = Object.entries(GAUGES).map(([id, name]) => `<li id="g-${id}"><svg viewBox="0 0 52 52" aria-hidden="true">
    <circle class="g-track" cx="26" cy="26" r="21" stroke-dasharray="${ARC} 200"/><circle class="g-fill" cx="26" cy="26" r="21" stroke-dasharray="${ARC} 200" stroke-dashoffset="${ARC}"/></svg>
    <b>…</b><span>${name}</span></li>`).join('');
  $('#g-battery').hidden = true;
}
export function gauge(id, text, part, warn = false) {
  const li = $(`#g-${id}`);
  if (!li) return;
  li.hidden = false;
  $('b', li).textContent = text;
  $('.g-fill', li).style.strokeDashoffset = ARC * (1 - clamp(part));
  li.classList.toggle('warn', warn);
}
async function watchBattery() {
  try {
    const b = await navigator.getBattery();
    const show = () => gauge('battery', `${Math.round(b.level * 100)}%`, b.level, !b.charging && b.level < 0.2);
    b.addEventListener('levelchange', show); b.addEventListener('chargingchange', show); show();
  } catch { /* not offered by this browser: no gauge */ }
}

// ------------------------------------------------------------------ latest work

const ago = (iso) => {
  const days = Math.max(0, Math.round((new Date().setHours(12) - new Date(iso.slice(0, 10) + 'T12:00')) / 864e5));
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return days < 14 ? rtf.format(-days, 'day') : days < 60 ? rtf.format(-Math.round(days / 7), 'week') : rtf.format(-Math.round(days / 30.4), 'month');
};
const projects = () => data.nodes.filter((n) => n.meta?.repo || n.meta?.updated);

function renderLatest(live = []) {
  const byRepo = new Map();
  for (const n of projects()) { // "also:" lists more repos that one note covers
    const url = n.meta.repo?.toLowerCase();
    if (url && !byRepo.has(url)) byRepo.set(url, n);
    for (const name of (n.meta.also || '').split(',')) if (name.trim() && url) byRepo.set(url.replace(/[^/]+$/, name.trim().toLowerCase()), n);
  }
  const rows = live.length
    ? live.map((r) => ({ node: byRepo.get(r.html_url.toLowerCase()), name: r.name.replace(/[-_]+/g, ' ').trim(), url: r.html_url, date: r.pushed_at }))
    : projects().map((n) => ({ node: n, name: n.label, date: n.meta.updated }));
  // A repo without a note is only news if it's newer than every note (not an old practice repo).
  const newest = projects().map((n) => n.meta.updated || '').sort().at(-1) || '';
  const seen = new Set();
  const top = rows.filter((r) => r.date && (r.node || r.date.slice(0, 10) > newest)).sort((a, b) => b.date.localeCompare(a.date))
    .filter((r) => { const k = r.node?.meta.repo || r.name; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
  $('#latest').innerHTML = top.map((r) => {
    const inner = `<b>${escapeHtml(r.node?.label || r.name)}</b><time datetime="${r.date}">${ago(r.date)}</time>`;
    return `<li>${r.node ? `<button type="button" data-note="${r.node.id}">${inner}</button>` : `<a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${inner}</a>`}</li>`;
  }).join('');
}
// Fresh push dates straight from GitHub's public API; the notes' own dates are the fallback.
async function fetchLatest() {
  const user = (window.JARVIS_CONFIG || {}).github;
  if (!user) return;
  try {
    let list = JSON.parse(sessionStorage.getItem('jarvis-latest') || 'null');
    if (!list) {
      const r = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}/repos?sort=pushed&per_page=8`, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return;
      list = (await r.json()).filter((x) => !x.fork).map(({ name, html_url, pushed_at }) => ({ name, html_url, pushed_at }));
      sessionStorage.setItem('jarvis-latest', JSON.stringify(list));
    }
    renderLatest(list);
  } catch { /* offline or rate-limited */ }
}

// ------------------------------------------------------------------ bar lists

const bar = (name, value, max, label, attrs = '') => `<li><button type="button" ${attrs}><span class="bar-name">${escapeHtml(name)}</span><span class="bar-track"><i style="--v:${(value / max).toFixed(3)}"></i></span><span class="bar-value">${label}</span></button></li>`;

function renderLanguages() {
  const counts = new Map();
  const repos = new Set();
  for (const n of projects()) {
    const key = n.meta.repo || n.label;
    if (!n.meta.language || repos.has(key)) continue;
    repos.add(key);
    counts.set(n.meta.language, (counts.get(n.meta.language) || 0) + 1);
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, 5), rest = sorted.slice(5).reduce((a, [, n]) => a + n, 0);
  if (rest) top.push(['Other', rest]);
  const max = Math.max(...top.map(([, n]) => n), 1);
  $('#langs').innerHTML = top.map(([name, n]) => bar(name, n, max, n, name === 'Other' ? 'disabled' : `data-ask="Which of my projects use ${escapeHtml(name)}?"`)).join('');
}

function renderSkills() {
  const rows = data.nodes.filter((n) => n.meta?.kind === 'skill')
    .map((n) => ({ n, uses: neighbours(n.id).filter((x) => ['project', 'learning', 'experience'].includes(x.meta?.kind)) }))
    .sort((a, b) => b.uses.length - a.uses.length);
  const max = Math.max(...rows.map((r) => r.uses.length), 1);
  $('#skills').innerHTML = rows.map(({ n, uses }) => bar(n.label, uses.length, max, uses.length, `data-cluster="${n.id}" title="${escapeHtml(uses.map((u) => u.label).join(', '))}"`)).join('');
}

// ------------------------------------------------------------------ line art for projects with no picture

function droneArt() {
  const rotor = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="62" ry="15"/><ellipse cx="${x}" cy="${y}" rx="62" ry="15" class="spin"/><path d="M${x} ${y}v22"/><circle cx="${x}" cy="${y}" r="5" class="fill"/>`;
  const leaf = (x, y, s, warn) => `<g transform="translate(${x} ${y}) scale(${s})" class="${warn ? 'warn' : ''}"><path d="M0 0C-26-18-30-52 0-84 30-52 26-18 0 0ZM0 0V-84M0-20l-15-12M0-20l15-12M0-42l-17-13M0-42l17-13M0-60l-11-9M0-60l11-9"/></g>`;
  let field = '';
  for (let i = 0; i < 9; i++) field += leaf(90 + i * 88, 500 - (i % 2) * 14, 0.8 + (i % 3) * 0.16, i === 5);
  return `<svg viewBox="0 0 880 550" class="art"><path d="M0 505h880" class="dim"/>${field}
    <path d="M440 232L400 408h205L470 232" class="beam"/><path d="M462 392h152v118H462z" class="warn" stroke-dasharray="26 100 26 92"/>
    ${rotor(262, 118)}${rotor(638, 118)}${rotor(330, 84)}${rotor(570, 84)}
    <path d="M262 140l130 30M638 140l-130 30M330 106l74 54M570 106l-74 54"/><path d="M384 152q66-26 132 0l12 30q-10 34-78 34t-78-34z" class="body"/><circle cx="450" cy="212" r="17" class="body"/><circle cx="450" cy="212" r="7" class="fill"/></svg>`;
}
function terrainArt() {
  const h = (x, z) => 70 * Math.sin(x * 0.62 + z * 0.5) * Math.cos(z * 0.55) + 46 * Math.sin(x * 1.3 - z * 0.8) + 120 * Math.exp(-((x - 3) ** 2 + (z - 9) ** 2) / 9) + 90 * Math.exp(-((x + 5) ** 2 + (z - 11) ** 2) / 12);
  const pt = (x, z) => { const k = 1 / (1 + z * 0.16); return [440 + x * 118 * k, 520 - 300 * (1 - k) - h(x, z) * k * 0.95]; };
  let d = '';
  for (let z = 0; z <= 13; z++) { for (let x = -9; x <= 9; x += 0.5) d += `${x === -9 ? 'M' : 'L'}${pt(x, z).map((v) => v.toFixed(1)).join(' ')}`; }
  let v = '';
  for (let x = -9; x <= 9; x += 1) for (let z = 0; z <= 13; z += 0.5) v += `${z === 0 ? 'M' : 'L'}${pt(x, z).map((n) => n.toFixed(1)).join(' ')}`;
  return `<svg viewBox="0 0 880 550" class="art"><path d="${v}" class="dim"/><path d="${d}"/><g class="warn" transform="translate(560 190)"><circle r="44"/><path d="M-64 0h40M24 0h40M0-64v40M0 24v40"/><circle r="3" class="fill"/></g></svg>`;
}
const ART = { drone: droneArt, terrain: terrainArt };

// ------------------------------------------------------------------ the project wheel

let cards = [];
let wheel = 0;      // where the wheel is, in cards (eased)
let wheelDrawn = -1;
let activeCard = -1;

function renderDeck() {
  const list = data.nodes.filter((n) => n.meta?.featured).sort((a, b) => a.meta.featured - b.meta.featured);
  const total = data.nodes.filter((n) => n.meta?.kind === 'project').length;
  $('#projects-sub').textContent = `Keep scrolling to go through ${inWords(list.length).toLowerCase()} of them. All ${total} are in the galaxy.`;
  $('#deck').innerHTML = list.map((n, i) => {
    const m = n.meta;
    const picture = m.image ? `<img src="img/${escapeHtml(m.image)}.webp" alt="" width="880" height="550" loading="lazy" decoding="async">` : (ART[m.art] || ART.terrain)();
    return `<article class="card cut" role="listitem" data-i="${i}" aria-label="${escapeHtml(n.label)}">
      <div class="card-pic">${picture}</div>
      <div class="card-text"><h3>${escapeHtml(n.label)}</h3><p>${escapeHtml(m.line || '')}</p>
        <p class="card-tags">${escapeHtml(m.tags || '')}</p>
        <div class="card-do"><button type="button" class="btn btn-main" data-ask="Tell me about ${escapeHtml(n.label)}">Ask JARVIS</button>
          ${m.live ? `<a class="btn" href="${escapeHtml(m.live)}" target="_blank" rel="noopener">Open it</a>` : m.repo ? `<a class="btn" href="${escapeHtml(m.repo)}" target="_blank" rel="noopener">See the code</a>` : ''}
          <button type="button" class="btn" data-star="${n.id}">Find its star</button></div></div></article>`;
  }).join('');
  $('#deck-ticks').innerHTML = list.map((n, i) => `<button type="button" data-tick="${i}" aria-label="${escapeHtml(n.label)}"><i></i><span>${escapeHtml(n.label)}</span></button>`).join('');
  cards = $$('.card');
  $('#sec-projects').style.setProperty('--count', list.length);
  activeCard = -1; wheelDrawn = -1;
}
function goToCard(i) {
  const sec = $('#sec-projects'), span = sec.offsetHeight - hud.clientHeight;
  hud.scrollTo({ top: sec.offsetTop + (span * i) / Math.max(1, cards.length - 1), behavior: reducedMotion ? 'auto' : 'smooth' });
}
function drawWheel() {
  const active = Math.round(wheel);
  cards.forEach((c, i) => {
    const d = i - wheel, a = Math.abs(d);
    const show = a < 2.4;
    if (c.__show !== show) { c.style.visibility = show ? 'visible' : 'hidden'; c.__show = show; }
    if (!show) return;
    // Cards sit on the rim of a big wheel that turns towards you.
    c.style.transform = reducedMotion ? `translate3d(0,${d * 108}%,0)` : `translate3d(${a * a * 3.5}%, ${(Math.sin(clamp(d * 0.62, -1.5, 1.5)) * 124).toFixed(2)}%, ${(-a * 300).toFixed(1)}px) rotateX(${(-d * 24).toFixed(2)}deg)`;
    c.style.opacity = clamp(1.12 - a * 0.62).toFixed(3);
  });
  if (active !== activeCard) {
    activeCard = active;
    cards.forEach((c, i) => { c.inert = i !== active; c.classList.toggle('on', i === active); c.style.zIndex = 50 - Math.abs(i - active); });
    $$('#deck-ticks button').forEach((b, i) => { b.classList.toggle('on', i === active); if (i === active) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  }
}

// ------------------------------------------------------------------ timeline: one dot per project

let dots = [];
function renderTimeline() {
  const list = projects().filter((n) => n.meta.created);
  const byRepo = new Map();
  list.forEach((n) => { if (!byRepo.has(n.meta.repo)) byRepo.set(n.meta.repo, n); });
  const items = [...byRepo.values()].sort((a, b) => a.meta.created.localeCompare(b.meta.created));
  if (!items.length) { $('#sec-timeline').hidden = true; return; }
  const key = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
  const first = key(items[0].meta.created), last = Math.max(key(new Date().toISOString()), key(items.at(-1).meta.created));
  const months = Array.from({ length: last - first + 1 }, (_, i) => ({ y: Math.floor((first + i) / 12), m: (first + i) % 12, list: [] }));
  items.forEach((n) => months[key(n.meta.created) - first].list.push(n));
  const name = (m, style = 'short') => new Date(2026, m, 1).toLocaleDateString('en', { month: style });
  const busiest = months.reduce((a, b) => (b.list.length > a.list.length ? b : a));
  $('#timeline-sub').textContent = `${items.length} public projects since ${name(months[0].m, 'long')} ${months[0].y}, each a dot in the month you started it. ${name(busiest.m, 'long')} ${busiest.y} was the busiest, with ${inWords(busiest.list.length).toLowerCase()}.`;
  $('#timeline').innerHTML = `<div class="tl-months">${months.map((mo) => `<div class="tl-month"><div class="tl-dots">${mo.list.map((n) => `<button type="button" data-note="${n.id}" data-when="${name(mo.m, 'long')} ${mo.y}" aria-label="${escapeHtml(n.label)}, ${name(mo.m, 'long')} ${mo.y}"><i style="--c:${groupColor(n.group)}"></i></button>`).join('')}</div><span class="tl-name">${name(mo.m)}</span>${mo.m === 0 || mo === months[0] ? `<span class="tl-year">${mo.y}</span>` : ''}</div>`).join('')}</div><div class="tl-line"><i></i></div>`;
  dots = $$('#timeline .tl-dots button');
  const readout = $('#timeline-readout');
  const rest = finePointer ? 'Point at a dot to see its name. Click to open it.' : 'Tap a dot to open it.';
  readout.textContent = rest;
  const show = (e) => { const b = e.target.closest('[data-note]'); if (b) readout.innerHTML = `<b>${escapeHtml(data.nodes[b.dataset.note].label)}</b> ${b.dataset.when}`; };
  $('#timeline').onpointerover = show; $('#timeline').onfocusin = show;
  $('#timeline').onpointerleave = () => { readout.textContent = rest; };
}

// ------------------------------------------------------------------ frame around the screen

function drawFrame() {
  const w = innerWidth, h = innerHeight, m = 10, c = 22;
  const sw = $('.switch').offsetWidth / 2 + 26, top = 60, dock = Math.min(w / 2 - 60, 440), low = 92;
  const x = w / 2, r = w - m, b = h - m;
  const small = w < 760;
  const d = small
    ? `M${m} ${m + c}L${m + c} ${m}H${r - c}L${r} ${m + c}V${b - c}L${r - c} ${b}H${m + c}L${m} ${b - c}Z`
    : `M${m} ${m + c}L${m + c} ${m}H${x - sw - 30}L${x - sw} ${top}H${x + sw}L${x + sw + 30} ${m}H${r - c}L${r} ${m + c}V${b - c}L${r - c} ${b}H${x + dock + 46}L${x + dock} ${b - low + 46}H${x - dock}L${x - dock - 46} ${b}H${m + c}L${m} ${b - c}Z`;
  const hot = `M${m} ${m + c + 70}V${m + c}L${m + c} ${m}h90M${r - c - 90} ${m}h90L${r} ${m + c}v70M${r} ${b - c - 70}v70L${r - c} ${b}h-90M${m + c + 90} ${b}h-90L${m} ${b - c}v-70`;
  $('#frame').setAttribute('viewBox', `0 0 ${w} ${h}`);
  $('.frame-line').setAttribute('d', d);
  $('.frame-hot').setAttribute('d', hot);
}

// ------------------------------------------------------------------ targeting cursor

const reticle = {
  el: $('#reticle'), on: false, x: -99, y: -99, rect: null, now: { l: -99, t: -99, r: -60, b: -60 }, still: false, target: null,
  setEnabled(isOn) { this.on = isOn && finePointer && !reducedMotion; document.body.classList.toggle('has-reticle', this.on); this.still = false; },
};
const LOCKS = 'button:not(:disabled), a[href], .card.on, label.toggle, #ask, input[type=range]';
if (finePointer) {
  addEventListener('pointermove', (e) => {
    reticle.x = e.clientX; reticle.y = e.clientY; reticle.still = false;
    emit('pointer', e);
  }, { passive: true });
  document.addEventListener('pointerover', (e) => { reticle.target = e.target.closest?.(LOCKS) || null; reticle.still = false; });
  document.addEventListener('pointerleave', () => { reticle.x = reticle.y = -99; reticle.target = null; reticle.still = false; });
  addEventListener('pointerdown', (e) => { if (reticle.on) { reticle.el.classList.remove('hit'); void reticle.el.offsetWidth; reticle.el.classList.add('hit'); } emit('press', e); });
}
function drawReticle(dt) {
  if (!reticle.on || reticle.still) return;
  const n = reticle.now;
  let goal;
  if (reticle.target?.isConnected) {
    const r = reticle.target.getBoundingClientRect(), p = 5;
    goal = { l: r.left - p, t: r.top - p, r: r.right + p, b: r.bottom + p };
  } else goal = { l: reticle.x - 15, t: reticle.y - 15, r: reticle.x + 15, b: reticle.y + 15 };
  let moving = 0;
  for (const k in goal) { const next = damp(n[k], goal[k], reticle.target ? 20 : 26, dt); moving += Math.abs(goal[k] - next); n[k] = next; }
  const [a, b, c, d, dot] = reticle.el.children;
  a.style.transform = `translate3d(${n.l}px,${n.t}px,0)`;
  b.style.transform = `translate3d(${n.r}px,${n.t}px,0) scaleX(-1)`;
  c.style.transform = `translate3d(${n.r}px,${n.b}px,0) scale(-1)`;
  d.style.transform = `translate3d(${n.l}px,${n.b}px,0) scaleY(-1)`;
  dot.style.transform = `translate3d(${reticle.x}px,${reticle.y}px,0)`;
  reticle.el.classList.toggle('locked', !!reticle.target);
  if (moving < 0.2) reticle.still = true;
}

// ------------------------------------------------------------------ scroll choreography

// Where the core sits and how far it comes apart, per section. x/y are fractions of the window
// from its centre, size is a fraction of the shorter side.
const wide = () => innerWidth >= 980;
const POSES = {
  core: () => (wide() ? { x: 0, y: -0.06, size: 0.335, explode: 0, tiltX: 0, tiltY: 0, alpha: 1 } : { x: 0, y: -0.13, size: 0.40, explode: 0, tiltX: 0, tiltY: 0, alpha: 1 }),
  projects: () => (wide() ? { x: -0.19, y: 0.02, size: 0.30, explode: 1, tiltX: 0.24, tiltY: 1.02, alpha: 0.95 } : { x: 0, y: -0.1, size: 0.42, explode: 0.8, tiltX: 0.3, tiltY: 0.9, alpha: 0.34 }),
  timeline: () => (wide() ? { x: 0, y: 0.3 + clamp((1050 - innerHeight) / 1000, 0, 0.16), size: 0.56, explode: 0.06, tiltX: -1.24, tiltY: 0, alpha: 0.5 } : { x: 0, y: 0.26, size: 0.56, explode: 0.06, tiltX: -1.2, tiltY: 0, alpha: 0.45 }),
  skills: () => (wide() ? { x: 0.3, y: -0.03, size: 0.33, explode: 0.25, tiltX: 0.15, tiltY: -0.62, alpha: 0.9 } : { x: 0.3, y: -0.3, size: 0.4, explode: 0.2, tiltX: 0.1, tiltY: -0.6, alpha: 0.3 }),
  gate: () => ({ x: wide() ? 0.16 : 0, y: -0.05, size: wide() ? 0.40 : 0.52, explode: 0.0, tiltX: 0, tiltY: 0, alpha: 0.8 }),
};
export function applyPose(core, pose) {
  const s = Math.min(innerWidth, innerHeight);
  Object.assign(core.goal, { x: pose.x * innerWidth, y: pose.y * innerHeight, size: pose.size * s, explode: reducedMotion ? 0 : pose.explode, tiltX: reducedMotion ? 0 : pose.tiltX, tiltY: reducedMotion ? 0 : pose.tiltY, alpha: pose.alpha });
}
export const corePose = () => POSES.core();

const secs = ['core', 'projects', 'timeline', 'skills', 'gate'];
let layout = null;
const measure = () => { layout = secs.map((id) => { const el = $(`#sec-${id}`); return { id, top: el.offsetTop, height: el.offsetHeight }; }); };
let section = 'core';
const smooth = (t) => t * t * (3 - 2 * t);

function choreograph(core) {
  if (!layout) measure();
  const y = hud.scrollTop, vh = hud.clientHeight;
  // Blend between the two sections that share the window.
  let i = layout.findIndex((s) => y + vh * 0.5 < s.top + s.height);
  if (i < 0) i = layout.length - 1;
  const s = layout[i];
  const into = clamp((y + vh * 0.5 - s.top) / (vh * 0.55)), outOf = clamp((s.top + s.height - (y + vh * 0.5)) / (vh * 0.55));
  const from = into < 1 && i > 0 ? POSES[layout[i - 1].id]() : null, to = outOf < 1 && i < layout.length - 1 ? POSES[layout[i + 1].id]() : null;
  const me = POSES[s.id]();
  const pose = { ...me };
  if (from && into < outOf) { const k = 0.5 + smooth(into) * 0.5; for (const p in pose) pose[p] = lerp(from[p], me[p], k); }
  else if (to) { const k = 0.5 + smooth(outOf) * 0.5; for (const p in pose) pose[p] = lerp(to[p], me[p], k); }
  if (core) applyPose(core, pose);
  if (s.id !== section) {
    section = s.id;
    document.body.dataset.section = section;
    $$('#tabs a').forEach((a) => a.classList.toggle('on', a.hash === `#sec-${section}`));
    emit('section', section);
  }
  return { y, vh };
}

let lastY = -1;
let timelineAt = -1;
export function resetScroll() { hud.scrollTop = 0; }
export function startHud(getCore) {
  everyFrame((dt) => {
    drawReticle(dt);
    if (document.body.dataset.view !== 'hud') return;
    const core = getCore();
    const { y, vh } = choreograph(core);
    const p = layout[1], t = layout[2];
    const goal = clamp((y - p.top) / Math.max(1, p.height - vh)) * (cards.length - 1);
    wheel = reducedMotion ? goal : damp(wheel, goal, 11, dt);
    if (Math.abs(wheel - wheelDrawn) > 0.0006 && y > p.top - vh && y < p.top + p.height) { wheelDrawn = wheel; drawWheel(); }
    if (y !== lastY) {
      lastY = y;
      document.body.classList.toggle('scrolled', y > 60);
      reticle.still = false;
      // The timeline draws itself as it comes up the screen.
      const k = reducedMotion ? 1 : clamp((y + vh - t.top - vh * 0.3) / (vh * 0.75));
      if (k !== timelineAt) {
        timelineAt = k;
        $('#timeline').style.setProperty('--k', k.toFixed(4));
        const lit = Math.ceil(k * dots.length);
        dots.forEach((d, i) => d.classList.toggle('lit', i < lit));
      }
    }
  });

  // Side columns lean a little towards the pointer, the front card follows it.
  if (finePointer && !reducedMotion) {
    const cols = $$('.col'); let px = 0, py = 0, tx = 0, ty = 0, settled = true;
    on('pointer', (e) => {
      tx = e.clientX / innerWidth - 0.5; ty = e.clientY / innerHeight - 0.5; settled = false;
      const c = cards[activeCard]; // sheen and tilt on the front card
      if (c && section === 'projects') {
        const r = c.getBoundingClientRect();
        if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) { c.style.setProperty('--mx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`); c.style.setProperty('--my', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`); }
      }
    });
    everyFrame((dt) => {
      if (settled || section !== 'core' || document.body.dataset.view !== 'hud') return;
      px = damp(px, tx, 5, dt); py = damp(py, ty, 5, dt);
      cols.forEach((c, i) => { c.style.transform = `perspective(900px) translate3d(${(-px * 16).toFixed(2)}px,${(-py * 12).toFixed(2)}px,0) rotateY(${((i ? -5 : 5) + px * 7).toFixed(2)}deg) rotateX(${(-py * 4).toFixed(2)}deg)`; });
      if (Math.abs(px - tx) + Math.abs(py - ty) < 0.0008) settled = true;
    });
  }
}

// ------------------------------------------------------------------ set-up

export function renderAll() {
  renderLatest(); renderLanguages(); renderSkills(); renderDeck(); renderTimeline();
  gauge('notes', String(data.nodes.length), 1);
  $('#gate-sub').textContent = `${plural(data.nodes.length, 'note')} about you and your work, ${plural(data.links.length, 'connection')}, one star each.`;
  layout = null;
}
export function initHud() {
  buildGauges(); watchBattery(); tick();
  gauge('reply', '–', 0);
  setInterval(tick, 1000);
  on('second', (fps) => gauge('fps', `${fps} fps`, fps / 60, fps < 45));
  renderAll();
  on('data', () => { renderAll(); fetchLatest(); });
  drawFrame();
  addEventListener('resize', () => { drawFrame(); layout = null; lastY = -1; wheelDrawn = -1; });
  new ResizeObserver(() => { layout = null; }).observe($('#sec-core'));
  document.fonts?.ready.then(() => { drawFrame(); layout = null; });
  $('#deck-ticks').addEventListener('click', (e) => { const b = e.target.closest('[data-tick]'); if (b) goToCard(Number(b.dataset.tick)); });
  $('#tabs').addEventListener('click', (e) => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); hud.scrollTo({ top: $(a.hash).offsetTop, behavior: reducedMotion ? 'auto' : 'smooth' }); });
  const seen = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('seen'); seen.unobserve(e.target); } }), { root: hud, threshold: 0.3 });
  $$('.inner').forEach((el) => seen.observe(el));
  const opt = $('#opt-reticle');
  opt.checked = prefs.get('reticle', true);
  $('#row-reticle').hidden = !finePointer || reducedMotion;
  opt.addEventListener('change', () => { prefs.set('reticle', opt.checked); reticle.setEnabled(opt.checked); });
  reticle.setEnabled(opt.checked);
  if (innerWidth < 600) $('#q').placeholder = 'Ask about your work';
  fetchLatest();
  return { perf };
}
export const currentSection = () => section;
