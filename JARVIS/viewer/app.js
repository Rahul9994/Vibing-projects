// J.A.R.V.I.S. viewer: start-up, the conversation, and switching between the HUD and the galaxy.
// The notes come from graph-data.js (written by build.py / server.py, or by the Pages workflow);
// when hosted, the live brain's /api/graph replaces them (it includes new captures).
import {
  $, $$, addEdge, data, emit, escapeHtml, everyFrame, groupColor, groupCounts, neighbours, nodeById, nodeByTitle, on, prefs, reducedMotion, replaceData, sleep, store,
} from './lib.js';
import { createCore } from './core.js';
import { applyPose, corePose, currentSection, decode, gauge, initHud, resetScroll, startHud } from './hud.js';
import { Voice, initVoices, renderVoices, warmVoice } from './voice.js';

const REMEMBER_RE = /^\s*(?:(?:hey\s+)?jarvis[\s,.!:]*)?(?:please\s+)?remember\b/i;
const SESSION = (() => {
  try {
    let s = sessionStorage.getItem('jarvis-session');
    if (!s) { s = crypto.randomUUID(); sessionStorage.setItem('jarvis-session', s); }
    return s;
  } catch { return Math.random().toString(36).slice(2); }
})();

// ------------------------------------------------------------------ connection to the brain

// Served by server.py (localhost or Render) -> talk to the same origin.
// Served by a static host (GitHub Pages) -> talk to the Render URL from config.js, or the one
// saved on this device. Which one we are is detected by asking our own origin for /api/health.
let ON_STATIC_HOST = true;
const defaultApi = () => ((window.JARVIS_CONFIG || {}).api || '').replace(/\/+$/, '');
const conn = { base: '', key: store.get('key') };
let hostPromise = null;
function detectHost() {
  hostPromise ||= (async () => {
    if (location.protocol !== 'file:') {
      try {
        const r = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(2500) });
        const j = await r.json();
        if (r.ok && j && j.ok) { ON_STATIC_HOST = false; conn.base = ''; return; }
      } catch { /* not our server: a static host */ }
    }
    ON_STATIC_HOST = true;
    conn.base = (store.get('api') || defaultApi()).replace(/\/+$/, '');
  })();
  return hostPromise;
}
const apiUrl = (path) => conn.base + path;
async function apiFetch(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (conn.key) headers['X-Jarvis-Key'] = conn.key;
  const res = await fetch(apiUrl(path), { ...opts, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const err = new Error(body.error || `HTTP ${res.status}`); err.status = res.status; throw err; }
  return body;
}
const status = { title: 'sir', brain: '', backend: 'offline', link: 'connecting' };

// ------------------------------------------------------------------ state: drives the core and the status line

let state = 'idle';
const STATUS_TEXT = { listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', filing: 'Filing that away' };
function setState(s, label) {
  state = s === 'filing' ? 'thinking' : s;
  document.body.dataset.state = state;
  $('#status').textContent = label ?? STATUS_TEXT[s] ?? '';
  $('#mic').classList.toggle('live', s === 'listening');
  core?.setState(state);
}

let toastTimer;
function toast(msg, ms = 4200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
on('toast', (msg) => toast(msg, 6000));

// ------------------------------------------------------------------ the core

let core = null;
try { core = createCore($('#core')); } catch (err) { console.warn('Reactor core unavailable:', err.message); }
if (!core) document.body.classList.add('no-core');
let coreAwake = true;     // false while the galaxy covers it
let coreRate = 5;         // how fast it moves to a new pose
everyFrame((dt) => {
  if (!core || !coreAwake) return;
  const lvl = state === 'speaking' ? 0.3 + 0.7 * Voice.level : state === 'listening' ? 0.5 : state === 'thinking' ? 0.42 : 0.16;
  core.render(dt, lvl, (bars, t) => Voice.spectrum(bars, t, state), coreRate);
});
on('second', (fps) => { if (coreAwake) core?.adapt(fps); });
on('pointer', (e) => core?.setPointer(e.clientX, e.clientY));
on('press', (e) => { if (coreAwake && engaged && !e.target.closest('button, a, input, .sheet, #panel')) core?.pulse(e.clientX - innerWidth / 2, e.clientY - innerHeight / 2, 0.55); });

// ------------------------------------------------------------------ HUD <-> galaxy

let view = 'boot';
let galaxy = null;
let galaxyPromise = null;
function getGalaxy() {
  galaxyPromise ||= import('./galaxy.js').then(({ createGalaxy }) => {
    galaxy = createGalaxy($('#graph'), { onPick: (id) => { hush(); openNote(id); }, onClear: () => clearFocus() });
    galaxy.setDrift(prefs.get('drift', true));
    return galaxy;
  }).catch((err) => { galaxyPromise = null; throw err; });
  return galaxyPromise;
}
everyFrame(() => { if (galaxy) galaxy.level = state === 'speaking' ? 0.3 + 0.7 * Voice.level : 0; });

let switching = Promise.resolve();
function go(to, then) { switching = switching.then(() => switchView(to, then)).catch((err) => console.error(err)); return switching; }
async function switchView(to, then) {
  if (to === view) { then?.(galaxy); return; }
  if (!busy) hideAnswer();
  if (to === 'galaxy') {
    $('.switch [data-go=galaxy]').classList.add('busy');
    const slow = setTimeout(() => toast('Opening the galaxy. The first time takes a few seconds.'), 700);
    let g;
    try { g = await getGalaxy(); } catch {
      toast('The galaxy needs an internet connection to load its 3D library.');
      return;
    } finally { clearTimeout(slow); $('.switch [data-go=galaxy]').classList.remove('busy'); }
    view = 'galaxy';
    document.body.dataset.view = view;
    $('#hud').inert = true; $('#tabs').inert = true;
    // Fly through the middle of the reactor and come out among the stars.
    if (core) { coreRate = 3.4; Object.assign(core.goal, { x: 0, y: 0, size: Math.max(innerWidth, innerHeight) * 1.9, explode: 1.2, tiltX: 0, tiltY: 0, alpha: 0 }); core.pulse(0, 0); }
    g.start();
    if (then) then(g); else g.enter();
    await sleep(reducedMotion ? 0 : 900);
    coreAwake = false;
    document.body.classList.add('core-off');
  } else {
    view = 'hud';
    clearFocus();
    coreAwake = true;
    document.body.classList.remove('core-off');
    document.body.dataset.view = view;
    $('#hud').inert = false; $('#tabs').inert = false;
    if (core) { coreRate = 3.2; core.pulse(0, 0, 0.8); setTimeout(() => { coreRate = 5; }, 1400); }
    await sleep(reducedMotion ? 0 : 700);
    galaxy?.stop();
  }
  $$('.switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.go === view)));
  renderTries();
}

// ------------------------------------------------------------------ note panel

function renderExcerpt(text) {
  const html = escapeHtml(text).replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
    (_, target, alias) => `<button class="wl" type="button" data-title="${target.trim()}">${(alias || target).trim()}</button>`);
  return html.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}
const chip = (n) => `<button type="button" data-note="${n.id}"><i style="background:${groupColor(n.group)}"></i>${escapeHtml(n.label)}</button>`;
const link = (href, text) => `<a class="btn" href="${escapeHtml(href)}" target="_blank" rel="noopener">${text}</a>`;

function showPanel(node) {
  const m = node.meta || {};
  $('#panel-group').innerHTML = `<i style="background:${groupColor(node.group)}"></i>${escapeHtml([node.group, m.language, m.updated && new Date(m.updated + 'T12:00').toLocaleDateString('en', { month: 'short', year: 'numeric' })].filter(Boolean).join(', '))}`;
  decode($('#panel-title'), node.label);
  $('#panel-actions').innerHTML = [m.live && link(m.live, 'Open it'), m.repo && link(m.repo, 'Code'), m.private && '<span class="tag">Private code</span>', view === 'hud' && `<button type="button" class="btn" data-star="${node.id}">Find its star</button>`].filter(Boolean).join('');
  $('#panel-body').innerHTML = renderExcerpt(node.excerpt);
  const near = neighbours(node.id).sort((a, b) => b.degree - a.degree);
  $('#panel-links').innerHTML = near.length ? near.map(chip).join('') : '<p class="quiet">Nothing connected yet.</p>';
  const panel = $('#panel');
  panel.classList.add('open'); panel.inert = false; panel.setAttribute('aria-hidden', 'false');
  panel.scrollTop = 0;
  document.body.classList.add('panel-open');
}
function hidePanel() {
  const panel = $('#panel');
  panel.classList.remove('open'); panel.inert = true; panel.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('panel-open');
}
// Show a note; in the galaxy, fly to its star as well.
function openNote(id, extra = []) {
  const node = nodeById(id);
  if (!node) return;
  closeSheets();
  showPanel(node);
  if (view === 'galaxy') galaxy.focus(id, extra);
}
function clearFocus() {
  hidePanel();
  galaxy?.clear();
  $$('#legend-groups button').forEach((b) => b.classList.remove('on'));
}
function overview() { clearFocus(); galaxy?.fit(); }

// ------------------------------------------------------------------ legend

function renderLegend() {
  $('#legend-sub').textContent = `${data.nodes.length} notes, ${data.links.length} connections`;
  $('#legend-groups').innerHTML = groupCounts().map(([g, n]) =>
    `<li><button type="button" data-group="${escapeHtml(g)}"><i style="background:${groupColor(g)}"></i><span>${escapeHtml(g === 'ai' ? 'AI' : g)}</span><b>${n}</b></button></li>`).join('');
}
$('#legend-groups').addEventListener('click', (e) => {
  const b = e.target.closest('[data-group]');
  if (!b) return;
  const was = b.classList.contains('on');
  overview();
  if (was) return;
  b.classList.add('on');
  galaxy?.cluster(data.nodes.filter((n) => n.group === b.dataset.group).map((n) => n.id));
});
$('#overview').addEventListener('click', overview);

// ------------------------------------------------------------------ voice in (webkitSpeechRecognition)

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let pttRec = null;
function hush() { Voice.stop(); }

function startListening() {
  if (!SR) return toast('Voice input needs Chrome or Edge. Typing works everywhere.');
  if (pttRec) return stopListening();
  hush();
  Wake.pause();
  const rec = new SR();
  pttRec = rec;
  rec.lang = navigator.language || 'en-GB';
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    $('#q').value = (finalText + interim).trim();
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('The microphone is blocked. Click the icon in the address bar and allow it.');
    else if (e.error === 'no-speech') toast('I heard nothing, sir. Try again a touch louder.');
    else if (e.error !== 'aborted') toast(`Microphone problem: ${e.error}`);
  };
  rec.onend = () => {
    pttRec = null;
    if (state === 'listening') setState('idle');
    const text = finalText.trim() || $('#q').value.trim();
    if (text && finalText) submit(text); else Wake.resume();
  };
  setState('listening');
  try { rec.start(); } catch { pttRec = null; setState('idle'); }
}
function stopListening() { if (pttRec) pttRec.stop(); }

// Always-on wake word: "Jarvis, what's ..." or "Jarvis" ... (pause) ... "what's ..."
const Wake = {
  enabled: false, rec: null, armedUntil: 0, paused: false,
  start() {
    if (!SR) { toast('Listening for “Jarvis” needs Chrome or Edge.'); return false; }
    this.enabled = true; this.paused = false;
    this.listen();
    return true;
  },
  abort() { if (this.rec) { try { this.rec.abort(); } catch { /* already stopped */ } this.rec = null; } },
  stopAll() { this.enabled = false; this.abort(); },
  pause() { this.paused = true; this.abort(); },
  resume() {
    this.paused = false;
    if (this.enabled && !this.rec && !pttRec && !Voice.speaking) setTimeout(() => this.listen(), 250);
  },
  listen() {
    if (!this.enabled || this.paused || this.rec || pttRec || Voice.speaking) return;
    const rec = new SR();
    this.rec = rec;
    rec.lang = navigator.language || 'en-GB';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (!e.results[i].isFinal) continue;
        const heard = e.results[i][0].transcript.trim();
        const m = heard.match(/\b(?:jarvis|jervis|travis)\b[\s,.!?]*(.*)$/i);
        if (m) {
          const command = m[1].trim();
          if (command.length > 2) { this.armedUntil = 0; submit(command); }
          else { this.armedUntil = Date.now() + 8000; setState('listening', 'At your service'); Voice.speak(`Yes, ${status.title}?`); }
        } else if (Date.now() < this.armedUntil && heard.length > 2) {
          this.armedUntil = 0;
          submit(heard);
        }
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        toast('The microphone is blocked, so listening for “Jarvis” is off.');
        $('#opt-wake').checked = false;
        this.stopAll();
      }
    };
    rec.onend = () => {
      if (this.rec === rec) this.rec = null;
      if (this.enabled && !this.paused) setTimeout(() => this.listen(), 300);
    };
    try { rec.start(); } catch { this.rec = null; }
  },
};
Voice.onstart = () => { Wake.pause(); setState('speaking'); };
Voice.onfinish = () => { if (state === 'speaking') setState('idle'); Wake.resume(); };

// ------------------------------------------------------------------ asking

async function post(url, body) {
  await detectHost();
  if (ON_STATIC_HOST && !conn.base) {
    openConnect('Where does my brain live? Paste the Render address and your passphrase.');
    throw new Error('not connected to a brain yet');
  }
  try {
    return await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (err) {
    if (err.status === 401) openConnect('I need the passphrase before I can think, sir.');
    throw err;
  }
}

let typing = 0;
async function typeOut(el, text) {
  const id = ++typing;
  if (reducedMotion) { el.textContent = text; return; }
  const words = text.split(/(?<=\s)/);
  el.textContent = '';
  const per = Math.min(34, 1500 / words.length);
  for (const w of words) {
    if (id !== typing) return;
    const s = document.createElement('span');
    s.className = 'word'; s.textContent = w;
    el.append(s);
    await sleep(per);
  }
}
let answerAtScroll = 0;
function showAnswer(question, text, ids = [], isError = false) {
  const box = $('#answer');
  box.classList.add('show');
  box.classList.toggle('error', isError);
  document.body.classList.add('answering');
  answerAtScroll = $('#hud').scrollTop;
  $('#answer-q').textContent = question;
  typeOut($('#answer-text'), text);
  const chips = ids.map(nodeById).filter(Boolean);
  $('#answer-sources').innerHTML = chips.length ? '<span class="lead">From</span>' + chips.map(chip).join('') : '';
}
function hideAnswer() { typing++; $('#answer').classList.remove('show'); document.body.classList.remove('answering'); }
$('#answer-close').addEventListener('click', () => { hush(); hideAnswer(); });
// Scrolling on means the answer has been read.
$('#hud').addEventListener('scroll', () => { if ($('#answer').classList.contains('show') && state === 'idle' && Math.abs($('#hud').scrollTop - answerAtScroll) > innerHeight * 0.35) hideAnswer(); }, { passive: true });

let busy = false;
async function submit(raw) {
  const text = (raw || '').trim();
  if (!text || busy) return;
  hush();
  $('#q').value = '';
  if (REMEMBER_RE.test(text)) return remember(text);
  busy = true;
  setState('thinking');
  showAnswer(text, '');
  const asked = performance.now();
  try {
    const r = await post('/chat', { message: text, session: SESSION });
    const took = (performance.now() - asked) / 1000;
    gauge('reply', `${took.toFixed(1)} s`, 1 - took / 12, took > 8);
    const ids = (r.nodes || []).filter((i) => nodeById(i));
    showAnswer(text, r.answer, ids, !!r.error);
    if (r.brain) setBrain(r.brain, !r.error && !r.brain.startsWith('Offline'));
    refreshQuota();
    if (r.warning) toast(`The free models are busy, so that came straight from the notes. (${r.warning})`, 7000);
    core?.pulse();
    // In the galaxy, fly to where the answer came from (small talk has no source, so no flight).
    if (view === 'galaxy' && ids.length) { if (ids.length >= 4) { hidePanel(); galaxy.cluster(ids); } else openNote(ids[0], ids.slice(1)); }
    setState('idle');
    busy = false;
    await Voice.speak(r.answer);
  } catch (err) {
    showAnswer(text, `I couldn't reach my own server, ${status.title}. Is server.py still running? (${err.message})`, [], true);
  } finally {
    busy = false;
    if (state === 'thinking') setState('idle');
  }
}

// "Remember that...": files a note and grows a new star for it
async function remember(text) {
  busy = true;
  setState('filing');
  try {
    const r = await post('/remember', { text });
    if (r.node.id !== data.nodes.length) {
      toast('The notes changed on disk. Reloading to stay in step.');
      return setTimeout(() => location.reload(), 1500);
    }
    data.nodes = [...data.nodes, r.node];
    data.links = [...data.links, ...r.links];
    r.links.forEach(addEdge);
    gauge('notes', String(data.nodes.length), 1);
    renderLegend();
    galaxy?.add(r.node, r.anchor);
    showAnswer(text, r.line, [r.node.id]);
    core?.pulse();
    if (view === 'galaxy') setTimeout(() => openNote(r.node.id), 350);
    setState('idle');
    busy = false;
    await Voice.speak(r.line);
  } catch (err) {
    showAnswer(text, `I'm afraid I couldn't file that: ${err.message}`, [], true);
  } finally {
    busy = false;
    if (state === 'thinking') setState('idle');
  }
}

// Questions worth asking, drawn from whatever notes are loaded.
function renderTries() {
  const top = data.nodes.filter((n) => n.meta?.featured).sort((a, b) => a.meta.featured - b.meta.featured);
  const list = ['What did I work on most recently?', top[0] && `How does ${top[0].label} work?`, 'Which of my projects use AI?'].filter(Boolean);
  $('#tries').innerHTML = list.map((t) => `<button type="button" data-ask="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
}

// ------------------------------------------------------------------ one place for clicks

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-ask], [data-go], [data-note], [data-star], [data-cluster], [data-close], .wl');
  if (!el) return;
  const d = el.dataset;
  if (d.ask) submit(d.ask);
  else if (d.go) go(d.go);
  else if (d.star) { const id = Number(d.star); closeSheets(); go('galaxy', () => openNote(id)); }
  else if (d.cluster) { const id = Number(d.cluster); hidePanel(); go('galaxy', (g) => { showPanel(nodeById(id)); g.focus(id); }); }
  else if (d.note) openNote(Number(d.note));
  else if (d.close) closeSheets();
  else if (d.title) { const n = nodeByTitle(d.title); if (n) openNote(n.id); else toast(`There's no note called “${d.title}” yet.`); }
});
$('#panel-close').addEventListener('click', clearFocus);

// ------------------------------------------------------------------ sheets: voices and settings

function toggleSheet(id) {
  const open = !$(`#${id}`).classList.contains('open');
  closeSheets();
  if (!open) return;
  if (id === 'voices') hidePanel();
  const el = $(`#${id}`);
  el.classList.add('open'); el.inert = false;
  $(`#open-${id}`).setAttribute('aria-expanded', 'true');
  if (id === 'voices') { renderVoices(); requestAnimationFrame(() => $('.voice.on', el)?.scrollIntoView({ block: 'center' })); }
}
function closeSheets() {
  let closed = false;
  for (const id of ['voices', 'settings']) {
    const el = $(`#${id}`);
    if (!el.classList.contains('open')) continue;
    if (el.contains(document.activeElement)) $(`#open-${id}`).focus();
    el.classList.remove('open'); el.inert = true; closed = true;
    $(`#open-${id}`).setAttribute('aria-expanded', 'false');
  }
  return closed;
}
$('#open-voices').addEventListener('click', () => toggleSheet('voices'));
$('#open-settings').addEventListener('click', () => toggleSheet('settings'));
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.sheet, #open-voices, #open-settings')) closeSheets(); });

$('#opt-voice').checked = Voice.enabled;
$('#opt-voice').addEventListener('change', (e) => { Voice.enabled = e.target.checked; prefs.set('voice', Voice.enabled); if (!Voice.enabled) hush(); });
$('#opt-drift').checked = prefs.get('drift', true);
$('#opt-drift').addEventListener('change', (e) => { prefs.set('drift', e.target.checked); galaxy?.setDrift(e.target.checked); });
$('#opt-wake').addEventListener('change', (e) => {
  if (e.target.checked) { if (Wake.start()) toast('Listening. Say “Jarvis” and then your question.'); else e.target.checked = false; } else Wake.stopAll();
});

// ------------------------------------------------------------------ input wiring

$('#ask').addEventListener('submit', (e) => { e.preventDefault(); submit($('#q').value); });
$('#q').addEventListener('input', () => { if (Voice.speaking) hush(); });
$('#mic').addEventListener('click', () => startListening());

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#connect').classList.contains('open')) { closeConnect(); return; }
  if (e.target.closest?.('#connect')) return;
  const inField = e.target === $('#q');
  if (e.key === 'Escape') {
    hush();
    if (pttRec) stopListening();
    if (closeSheets()) return;
    if (inField) $('#q').blur();
    if ($('#panel').classList.contains('open')) clearFocus(); else hideAnswer();
    return;
  }
  if (inField || e.ctrlKey || e.metaKey || e.altKey || !engaged) return;
  const k = e.key.toLowerCase();
  if (k === '/') { e.preventDefault(); $('#q').focus(); }
  else if (k === 'm') { e.preventDefault(); startListening(); }
  else if (k === 'g') go(view === 'galaxy' ? 'hud' : 'galaxy');
  else if (k === 'v') toggleSheet('voices');
  else if (k === 'r' && view === 'galaxy') overview();
});

// ------------------------------------------------------------------ brain status

// OpenRouter's 50/day allowance, shown only while an OpenRouter model is the active brain.
let lastQuota = null;
const quotaSuffix = (label) => (lastQuota && /^OpenRouter/.test(label) ? `, ${lastQuota.remaining} of ${lastQuota.limit} free questions left today` : '');
function setBrain(label, live) {
  status.brain = label;
  $('#stat-brain').textContent = `Thinking with ${label}${quotaSuffix(label)}`;
  $('#brain-dot').className = 'brain-dot ' + (live ? 'on' : 'off');
  $('#open-connect').title = `Brain: ${label}`;
}
function showQuota(q) { lastQuota = q || null; if (status.brain) $('#stat-brain').textContent = `Thinking with ${status.brain}${quotaSuffix(status.brain)}`; }
async function refreshQuota() {
  if (status.link !== 'ready') return;
  try { showQuota((await apiFetch('/api/status')).quota); } catch { /* server busy */ }
}

// Free Render servers nap after ~15 idle minutes and take up to a minute to wake.
async function wakeBrain() {
  const started = Date.now();
  // A cold start can hold the first request open for up to a minute, so explain on a timer
  // rather than waiting for a request to fail.
  const explain = setTimeout(() => {
    setBrain('waking up on Render', false);
    brainStep('waking up, up to a minute');
  }, 2500);
  try {
    while (Date.now() - started < 100000) {
      try {
        const r = await fetch(apiUrl('/api/health'), { cache: 'no-store', signal: AbortSignal.timeout(75000) });
        if (r.ok) return true;
      } catch { /* still asleep, or a wrong address */ }
      await sleep(3000);
    }
    return false;
  } finally { clearTimeout(explain); }
}

let connecting = null;
function connectBrain() {
  if (!connecting) connecting = doConnect().finally(() => { connecting = null; });
  return connecting;
}
async function doConnect() {
  status.link = 'connecting';
  await detectHost();
  if (ON_STATIC_HOST && !conn.base) {
    status.link = 'down';
    setBrain('not connected', false); brainStep('not connected');
    return openConnect('Where does my brain live? Paste the Render address and your passphrase.');
  }
  setBrain('connecting', false);
  if (!(await wakeBrain())) {
    status.link = 'down';
    setBrain('unreachable', false); brainStep('unreachable');
    if (ON_STATIC_HOST) openConnect("I can't reach my brain at that address. Is the Render service running?");
    else toast('I cannot reach my brain. Is server.py running?');
    return;
  }
  let s;
  try { s = await apiFetch('/api/status'); } catch (err) {
    status.link = 'down';
    setBrain(err.status === 401 ? 'locked, passphrase needed' : 'error', false);
    brainStep(err.status === 401 ? 'locked' : 'error');
    if (err.status === 401) return openConnect(conn.key ? 'That passphrase was refused, sir.' : 'The brain is locked. Enter your passphrase.');
    return toast(`Brain problem: ${err.message}`);
  }
  status.link = 'ready';
  Object.assign(status, { title: s.user_title || 'sir', brain: s.brain, backend: s.backend });
  setBrain(s.brain, s.backend !== 'offline');
  brainStep(s.backend === 'offline' ? 'notes only' : s.brain.split('·').pop().trim().split('/').pop());
  showQuota(s.quota);
  // The live brain is the source of truth: it has captures made from other devices.
  if (s.count !== data.nodes.length) {
    try {
      const fresh = await apiFetch('/api/graph');
      const added = fresh.nodes.length - data.nodes.length;
      const had = data.nodes.length > 0;
      replaceData(fresh);
      renderLegend(); renderTries();
      if (had && added > 0 && engaged) toast(`${added} new note${added === 1 ? '' : 's'} from the brain`);
    } catch { /* keep the bundled notes */ }
  }
}

// ------------------------------------------------------------------ connect dialog

function openConnect(msg = '') {
  $('#connect-msg').textContent = msg;
  $('#connect-url').value = conn.base || defaultApi();
  $('#connect-key').value = conn.key;
  $('#connect-url-row').hidden = !ON_STATIC_HOST;
  $('#connect').classList.add('open');
  $('#connect').setAttribute('aria-hidden', 'false');
  setTimeout(() => (ON_STATIC_HOST && !$('#connect-url').value ? $('#connect-url') : $('#connect-key')).focus(), 60);
}
function closeConnect() {
  $('#connect').classList.remove('open');
  $('#connect').setAttribute('aria-hidden', 'true');
}
$('#connect-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (ON_STATIC_HOST) {
    const url = $('#connect-url').value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) { $('#connect-msg').textContent = 'Paste the full address, starting with https://'; return; }
    conn.base = url;
    store.set('api', url === defaultApi() ? '' : url);
  }
  conn.key = $('#connect-key').value.trim();
  store.set('key', conn.key);
  closeConnect();
  connectBrain();
});
$('#connect-cancel').addEventListener('click', closeConnect);
$('#connect-forget').addEventListener('click', () => {
  store.set('api', ''); store.set('key', '');
  conn.key = ''; conn.base = defaultApi();
  $('#connect-key').value = ''; $('#connect-url').value = conn.base;
  $('#connect-msg').textContent = 'Forgotten on this device.';
});
$('#open-connect').addEventListener('click', () => openConnect());

// ------------------------------------------------------------------ boot sequence

let engaged = false;
function step(id, text, build) {
  const li = $(`#step-${id}`);
  li.classList.add('done');
  decode($('b', li), text, 360);
  if (core && build) core.goal.build = Math.max(core.goal.build, build);
}
const brainStep = (text) => step('brain', text, 1);

function greetingLine() {
  const h = new Date().getHours();
  const part = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  $('#hello').textContent = `${part}, ${status.title}.`;
  let line = `${part}, ${status.title}. ${data.nodes.length} notes on your work are indexed, and all systems are online.`;
  if (status.link === 'connecting') line = `${part}, ${status.title}. My brain is still waking up on the server, so give me a moment before the hard questions.`;
  else if (status.link === 'down') line = `${part}, ${status.title}. I cannot reach my brain just now. Open the connection settings and we shall sort it out.`;
  else if (status.backend === 'offline') line = `${part}, ${status.title}. I am running without an A.P.I. key, so expect a diligent librarian rather than a genius.`;
  return line;
}

async function boot() {
  $('.boot-title').innerHTML = [...'J.A.R.V.I.S.'].map((c, i) => `<span style="--i:${i}" aria-hidden="true">${c}</span>`).join('');
  if (core) core.jump({ ...bootPose(), build: reducedMotion ? 1 : 0 });
  addEventListener('resize', () => { if (!engaged && core) Object.assign(core.goal, bootPose()); });
  const voices = initVoices();
  initHud();
  startHud(() => core);
  renderLegend();
  renderTries();
  const beat = reducedMotion ? 0 : 320; // long enough to watch each part lock in
  await sleep(beat * 1.4);
  step('notes', `${data.nodes.length} indexed`, 0.34); await sleep(beat);
  step('links', `${data.links.length} mapped`, 0.6); await sleep(beat);
  await Promise.race([voices, sleep(600)]);
  step('voice', Voice.current?.name || 'text only', 0.82);
  const btn = $('#engage');
  btn.disabled = false;
  btn.textContent = 'Engage';
  btn.focus({ preventScroll: true });
  connectBrain(); // nothing waits for a sleeping server
}
const bootPose = () => { const s = Math.min(innerWidth, innerHeight); return { x: 0, y: -innerHeight * 0.165, size: s * 0.22, explode: 0, tiltX: 0, tiltY: 0, alpha: 1 }; };

async function engage() {
  if (engaged || $('#engage').disabled) return;
  engaged = true;
  view = 'hud';
  document.body.dataset.view = view;
  document.body.dataset.section = 'core';
  if (core) { core.goal.build = 1; coreRate = 2.6; applyPose(core, corePose()); core.pulse(core.now.x, core.now.y); setTimeout(() => { coreRate = 5; }, 1800); }
  resetScroll();
  const line = greetingLine();
  warmVoice();
  setTimeout(() => { $('#boot').hidden = true; $('#hud').focus({ preventScroll: true }); }, reducedMotion ? 0 : 900);
  // Fetch the 3D library while nothing else is going on, so the first switch is quick.
  (window.requestIdleCallback || setTimeout)(() => setTimeout(() => import('./galaxy.js').catch(() => {}), 3500));
  await sleep(reducedMotion ? 0 : 500);
  await Voice.speak(line); // the click that got us here is what lets the browser play sound
}
$('#boot').addEventListener('click', engage);

boot();
if (new URLSearchParams(location.search).has('debug')) window.__jarvis = { core: () => core, go, Voice, data, section: currentSection, galaxy: () => galaxy, emit };
