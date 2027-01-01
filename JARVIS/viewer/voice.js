// JARVIS's voice: three kinds behind one speak() -- this browser's own voices, Piper (quick
// neural voices) and Kokoro (the most natural ones) -- plus the voice panel that picks between them.
import { $, $$, emit, escapeHtml, prefs, sleep, store } from './lib.js';

const piper = (id, name, about, sex, path, mb, licence, speaker) => ({ id: `piper:${id}`, engine: 'piper', name, about, sex, path, mb, licence, speaker });
const VCTK = ['en/en_GB/vctk/medium/en_GB-vctk-medium', 77, 'CC BY 4.0'];
const kokoro = (voice, name, about, sex) => ({ id: `kokoro:${voice}`, engine: 'kokoro', name, about, sex, voice, licence: 'Apache 2.0' });

// Every voice here is free to use; licences are the ones on each voice's model card.
const QUICK = [
  piper('surrey', 'Surrey', 'English', 'm', ...VCTK, 'p226'),
  piper('london', 'London', 'English', 'm', ...VCTK, 'p243'),
  piper('yorkshire', 'Yorkshire', 'English', 'm', ...VCTK, 'p270'),
  piper('edinburgh', 'Edinburgh', 'Scottish', 'm', ...VCTK, 'p252'),
  piper('dublin', 'Dublin', 'Irish', 'm', ...VCTK, 'p245'),
  piper('india', 'India', 'Indian English', 'm', ...VCTK, 'p251'),
  piper('south', 'South Coast', 'English', 'f', ...VCTK, 'p225'),
  piper('north', 'Northerner', 'English', 'm', 'en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium', 63, 'CC BY-SA 4.0'),
  piper('cori', 'Cori', 'English', 'f', 'en/en_GB/cori/medium/en_GB-cori-medium', 64, 'Public domain'),
  piper('alba', 'Alba', 'Scottish', 'f', 'en/en_GB/alba/medium/en_GB-alba-medium', 63, 'CC BY 4.0'),
  piper('norman', 'Norman', 'American', 'm', 'en/en_US/norman/medium/en_US-norman-medium', 64, 'Public domain'),
  piper('john', 'John', 'American', 'm', 'en/en_US/john/medium/en_US-john-medium', 64, 'Public domain'),
  piper('bryce', 'Bryce', 'American', 'm', 'en/en_US/bryce/medium/en_US-bryce-medium', 64, 'Public domain'),
  piper('kristin', 'Kristin', 'American', 'f', 'en/en_US/kristin/medium/en_US-kristin-medium', 64, 'Public domain'),
];
const STUDIO = [
  kokoro('bm_george', 'George', 'British', 'm'), kokoro('bm_fable', 'Fable', 'British', 'm'),
  kokoro('bm_lewis', 'Lewis', 'British', 'm'), kokoro('bm_daniel', 'Daniel', 'British', 'm'),
  kokoro('bf_emma', 'Emma', 'British', 'f'), kokoro('bf_isabella', 'Isabella', 'British', 'f'),
  kokoro('bf_alice', 'Alice', 'British', 'f'), kokoro('bf_lily', 'Lily', 'British', 'f'),
  kokoro('am_michael', 'Michael', 'American', 'm'), kokoro('am_fenrir', 'Fenrir', 'American', 'm'),
  kokoro('am_puck', 'Puck', 'American', 'm'), kokoro('am_echo', 'Echo', 'American', 'm'),
  kokoro('am_eric', 'Eric', 'American', 'm'), kokoro('am_liam', 'Liam', 'American', 'm'),
  kokoro('am_onyx', 'Onyx', 'American', 'm'), kokoro('am_adam', 'Adam', 'American', 'm'),
  kokoro('af_heart', 'Heart', 'American', 'f'), kokoro('af_bella', 'Bella', 'American', 'f'),
  kokoro('af_nicole', 'Nicole', 'American, whispery', 'f'), kokoro('af_aoede', 'Aoede', 'American', 'f'),
  kokoro('af_kore', 'Kore', 'American', 'f'), kokoro('af_sarah', 'Sarah', 'American', 'f'),
  kokoro('af_nova', 'Nova', 'American', 'f'), kokoro('af_sky', 'Sky', 'American', 'f'),
  kokoro('af_alloy', 'Alloy', 'American', 'f'), kokoro('af_jessica', 'Jessica', 'American', 'f'),
  kokoro('af_river', 'River', 'American', 'f'),
];
const SAMPLE = 'Good evening, sir. All systems are online.';
const hasSynth = 'speechSynthesis' in window;
const canKokoro = 'gpu' in navigator;
const modelKey = (v) => (v.engine === 'kokoro' ? 'kokoro' : `piper:${v.path}`);

const systemVoices = () => (hasSynth ? speechSynthesis.getVoices() : [])
  .filter((v) => /^en/i.test(v.lang))
  .map((v) => {
    const [, name = v.name, rest = ''] = v.name.replace(/^(Microsoft|Google)\s+/, '').match(/^(.*?)\s*(?:-\s*(.*)|(?=\())?$/) || [];
    return { id: `system:${v.name}`, engine: 'system', name: name.replace(/\s*Online.*$/, '').trim() || v.name, about: rest || v.lang, native: v, natural: /natural|online/i.test(v.name) };
  })
  .sort((a, b) => b.natural - a.natural || /GB/i.test(b.native.lang) - /GB/i.test(a.native.lang) || a.name.localeCompare(b.name));

function bestSystemVoice() {
  const list = systemVoices();
  const gb = list.filter((v) => /en[-_]GB/i.test(v.native.lang));
  for (const p of [/Ryan/i, /UK English Male/i, /George/i, /Thomas/i, /Arthur/i, /Daniel/i, /Oliver/i, /Male/i]) {
    const hit = gb.find((v) => p.test(v.native.name));
    if (hit) return hit;
  }
  return gb[0] || list[0] || null;
}

// ------------------------------------------------------------------ sound output (neural voices)

let audio = null;
function output() {
  if (!audio) {
    const ctx = new AudioContext({ latencyHint: 'playback' });
    const input = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), analyser = ctx.createAnalyser();
    analyser.fftSize = 512; analyser.smoothingTimeConstant = 0.72;
    // "Comms" effect: a touch of presence and a short metallic room, like a voice in a helmet.
    const high = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 150 });
    const presence = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2600, gain: 4, Q: 0.9 });
    const room = ctx.createConvolver(), n = Math.round(ctx.sampleRate * 0.42), ir = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4) * (i % 211 < 3 ? 2.2 : 1); }
    room.buffer = ir;
    input.connect(dry).connect(analyser);
    input.connect(high).connect(presence).connect(wet).connect(analyser);
    const send = new GainNode(ctx, { gain: 0.16 }); presence.connect(send).connect(room).connect(wet);
    analyser.connect(ctx.destination);
    audio = { ctx, input, dry, wet, analyser, bins: new Uint8Array(analyser.frequencyBinCount) };
    setComms(Voice.comms);
  }
  if (audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
  return audio;
}
function setComms(isOn) { if (audio) { audio.dry.gain.value = isOn ? 0 : 1; audio.wet.gain.value = isOn ? 0.9 : 0; } }

// ------------------------------------------------------------------ the worker

let worker = null;
const ready = new Set();       // models loaded in this tab
const stored = new Set();      // models already on this device
const downloads = new Map();   // model key -> 0..1
const waiting = new Map();     // model key -> [resolve, reject]
let receive = null;            // who gets audio for the current job

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./tts-worker.js' + new URL(import.meta.url).search, import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') { downloads.set(data.key, data.total ? data.loaded / data.total : 0); return paintProgress(); }
    if (data.type === 'audio') return receive?.(data);
    const v = data.voice && Voice.find(data.voice);
    const key = v && modelKey(v);
    if (data.type === 'ready') { ready.add(key); stored.add(key); downloads.delete(key); waiting.get(key)?.[0](); waiting.delete(key); }
    if (data.type === 'error') {
      downloads.delete(key);
      if (waiting.has(key)) { waiting.get(key)[1](new Error(data.message)); waiting.delete(key); } else receive?.(data);
    }
    renderVoices();
  };
  worker.onerror = (e) => { for (const [, no] of waiting.values()) no(new Error(e.message || 'the voice engine did not start')); waiting.clear(); worker = null; };
  return worker;
}
const message = (v, extra) => ({ id: v.id, engine: v.engine, path: v.path, speaker: v.speaker, voice: v.voice, ...extra });

const loading = new Map();
function loadVoice(v) {
  const key = modelKey(v);
  if (v.engine === 'system' || ready.has(key)) return Promise.resolve();
  if (!loading.has(key)) {
    if (!stored.has(key)) downloads.set(key, 0);
    const p = new Promise((ok, no) => waiting.set(key, [ok, no]));
    loading.set(key, p);
    p.catch(() => {}).finally(() => { loading.delete(key); renderVoices(); });
    getWorker().postMessage(message(v, { type: 'load' }));
    renderVoices();
  }
  return loading.get(key);
}

async function findStored() {
  try {
    const mine = await caches.open('jarvis-voices-v1');
    for (const req of await mine.keys()) { const m = req.url.match(/v1\.0\.0\/(.+)\.onnx$/); if (m) stored.add(`piper:${m[1]}`); }
    if (await caches.has('transformers-cache')) {
      const keys = await (await caches.open('transformers-cache')).keys();
      if (keys.some((r) => /Kokoro-82M.*\.onnx$/.test(r.url))) stored.add('kokoro');
    }
  } catch { /* private window: nothing is kept */ }
}

// ------------------------------------------------------------------ speaking

// Models love typographic hyphens and dashes; speech engines stumble over them.
const speakable = (text) => text.replace(/\u00ad/g, '').replace(/[\u2010\u2011]/g, '-').replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/(\d) %/g, '$1%').replace(/[\u2018\u2019]/g, "'");
// Split on sentence ends only, so "93.7 percent" stays in one piece.
const sentences = (text) => (text.match(/[\s\S]+?(?:[.!?;]+["')\]]*(?=\s|$)|$)/g) || [text]).map((s) => s.trim()).filter(Boolean);

// Neural voices make a whole piece before any of it can play. So open with a short one (the rest
// is made while it plays), and keep the others to a clause or two so he can be interrupted quickly.
function pieces(text) {
  const lines = sentences(text).flatMap((line) => {
    if (line.length < 130) return [line];
    const out = ['']; // join clauses until a piece is long enough
    for (const clause of line.split(/(?<=[,;:])\s+/)) { if (out.at(-1).length > 60) out.push(clause); else out[out.length - 1] = `${out.at(-1)} ${clause}`.trim(); }
    return out;
  });
  const m = lines[0]?.length > 70 && (lines[0].match(/^(.{20,90}?[,;:])\s+(.{12,})$/s)
    || lines[0].match(/^(.{28,100}?)\s+((?:and|with|while|which|where|that|using|by|so|but)\s.{12,})$/s));
  return m ? [m[1], m[2], ...lines.slice(1)] : lines;
}

export const Voice = {
  enabled: prefs.get('voice', true),
  comms: prefs.get('voice-comms', true),
  rate: Number(store.get('voice-rate')) || 1,
  current: null,
  speaking: false,   // from the first sound to the last
  level: 0,
  heard: 0,          // last time the spectrum was read
  job: 0,
  endCurrent: null,
  onstart() {}, onfinish() {},

  find(id) { return [...QUICK, ...STUDIO].find((v) => v.id === id) || systemVoices().find((v) => v.id === id) || null; },
  // The chosen voice, or the best one this browser has until something is chosen.
  pick() {
    this.current = this.find(store.get('voice-id')) || bestSystemVoice();
    renderButton();
    return this.current;
  },
  choose(v) { store.set('voice-id', v.id); this.current = v; renderButton(); renderVoices(); },

  async speak(text, { force = false } = {}) {
    if ((!this.enabled && !force) || !text) return;
    const job = ++this.job;
    text = speakable(text);
    this.silence();
    if (!this.current) this.pick();
    const v = this.current;
    const started = () => { if (job === this.job && !this.speaking) { this.speaking = true; this.onstart(); } };
    try {
      if (v && v.engine !== 'system') {
        // Not on this device yet: don't hold up the answer, use the browser's voice meanwhile.
        if (!ready.has(modelKey(v)) && !stored.has(modelKey(v)) && !force) await this.system(bestSystemVoice(), text, job, started);
        else { await loadVoice(v); if (job === this.job) await this.neural(v, text, job, started); }
      } else await this.system(v, text, job, started);
    } catch (err) {
      if (job !== this.job) return;
      emit('toast', `${v?.name || 'That voice'} isn't working (${err.message}). Using the browser's voice.`);
      await this.system(bestSystemVoice(), text, job, started);
    }
    if (job === this.job) this.finish();
  },

  async system(v, text, job, started) {
    if (!hasSynth) return;
    await sleep(60); // Chrome drops speech queued right after cancel()
    // Chrome also cuts off anything longer than about 15 seconds, so go sentence by sentence.
    for (const line of sentences(text)) {
      if (job !== this.job) return;
      await new Promise((done) => {
        const u = new SpeechSynthesisUtterance(line);
        if (v?.native) u.voice = v.native;
        u.lang = v?.native?.lang || 'en-GB';
        u.rate = 1.02 * this.rate; u.pitch = 0.92;
        u.onstart = () => { this.level = 1; started(); };
        u.onboundary = () => { this.level = Math.min(1, this.level + 0.55); };
        u.onend = u.onerror = done;
        speechSynthesis.speak(u);
      });
    }
  },

  neural(v, text, job, started) {
    const out = output();
    const lines = pieces(text);
    return new Promise((done, fail) => {
      const clips = []; let playing = 0; let source = null; let busy = false;
      const end = () => { this.endCurrent = null; done(); };
      this.endCurrent = () => { try { source?.stop(); } catch { /* not started */ } end(); };
      const next = () => {
        if (job !== this.job) return end();
        if (playing >= lines.length) return end();
        const clip = clips[playing];
        if (!clip || busy) return;
        busy = true; playing++;
        source = new AudioBufferSourceNode(out.ctx, { buffer: clip });
        source.connect(out.input);
        source.onended = () => { busy = false; next(); };
        source.start(out.ctx.currentTime + (playing > 1 && /[.!?]["')\]]*$/.test(lines[playing - 2]) ? 0.12 : 0));
        started();
      };
      receive = (m) => {
        if (m.job !== job) return;
        if (m.type === 'error') { this.endCurrent = null; try { source?.stop(); } catch { /* not started */ } return fail(new Error(m.message)); }
        const buffer = out.ctx.createBuffer(1, m.samples.length, m.rate);
        buffer.copyToChannel(m.samples, 0);
        clips[m.part] = buffer;
        next();
      };
      lines.forEach((line, part) => getWorker().postMessage(message(v, { type: 'speak', job, part, text: line, speed: this.rate })));
    });
  },

  silence() {
    if (hasSynth) speechSynthesis.cancel();
    this.endCurrent?.();
  },
  stop() { this.job++; worker?.postMessage({ type: 'hush', job: this.job }); this.silence(); if (this.speaking) this.finish(); },
  finish() { this.speaking = false; this.level = 0; this.onfinish(); },

  // Fill `bars` (0..1) for the reactor's spectrum ring. Neural voices are measured from the real
  // sound; browsers don't expose the sound of their own voices, so those follow word timing.
  spectrum(bars, t, state) {
    const n = bars.length;
    const dt = Math.min(0.05, Math.max(0, t - this.heard)); this.heard = t;
    const live = audio && this.speaking && this.current?.engine !== 'system' && this.endCurrent;
    if (live) audio.analyser.getByteFrequencyData(audio.bins);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      let v;
      if (live) { v = Math.pow(audio.bins[2 + Math.floor(Math.pow(i / n, 1.35) * 120)] / 255, 1.5) * 1.25; sum += v; }
      else if (this.speaking) v = (0.3 + 0.7 * this.level) * (0.35 + 0.65 * Math.abs(Math.sin(t * (5 + i * 0.37) + i * 1.9)));
      else if (state === 'listening') v = 0.28 + 0.24 * Math.sin(t * 4 - i * 0.55);
      else if (state === 'thinking') v = 0.16 + 0.6 * Math.pow(Math.max(0, Math.sin(t * 3.2 - i * 0.24)), 6);
      else v = 0.11 + 0.07 * Math.sin(t * 1.1 + i * 0.42);
      bars[i] += (Math.min(1, v) - bars[i]) * (1 - Math.exp(-26 * dt));
    }
    if (live) this.level = Math.min(1, (sum / n) * 2.4); else this.level *= Math.exp(-3.7 * dt);
  },
};

// ------------------------------------------------------------------ the voice panel

const panel = () => $('#voices');
let previewing = null;

function renderButton() { const b = $('#voice-name'); if (b) b.textContent = Voice.current?.name || 'Voice'; }

function row(v) {
  const key = v.engine === 'system' ? '' : modelKey(v);
  const on = Voice.current?.id === v.id;
  const state = v.engine === 'system' ? '' : downloads.has(key) ? 'loading' : ready.has(key) || stored.has(key) ? 'here' : 'remote';
  const size = v.mb ? `${v.mb} MB` : v.engine === 'kokoro' ? '326 MB' : '';
  const sub = [v.about, v.sex && { m: 'male', f: 'female' }[v.sex]].filter(Boolean).join(', ');
  return `<li><button type="button" class="voice${on ? ' on' : ''}" data-voice="${escapeHtml(v.id)}" aria-pressed="${on}"${key ? ` data-key="${escapeHtml(key)}"` : ''}>
    <span class="voice-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <span class="voice-text"><b>${escapeHtml(v.name)}</b><small>${escapeHtml(sub)}</small></span>
    <span class="voice-side">${state === 'remote' ? `Get, ${size}` : state === 'loading' ? 'Starting' : previewing === v.id ? 'Playing' : on ? 'In use' : 'Use'}</span></button></li>`;
}

export function renderVoices() {
  const el = panel();
  if (!el || !el.classList.contains('open')) return;
  const sys = systemVoices();
  const block = (id, title, text, list) => `<section><h3>${title}</h3><p>${text}</p><ul>${list.map(row).join('')}</ul></section>`;
  const keep = $('#voice-list').scrollTop;
  const focused = document.activeElement?.dataset?.voice;
  $('#voice-list').innerHTML =
    block('quick', 'Quick neural voices', 'Answer almost instantly on any PC. One download each; the first seven share one.', QUICK)
    + block('studio', 'Studio neural voices', canKokoro ? 'The most natural. One 326 MB download unlocks all of them. They run on your graphics chip, so on built-in graphics they start slower and the animation can stutter.' : 'These need a browser with WebGPU, such as current Chrome or Edge.', canKokoro ? STUDIO : [])
    + block('system', 'Voices in this browser', sys.some((v) => v.natural) ? 'No download. The natural ones are sent to your browser maker to be spoken.' : 'No download. Microsoft Edge adds many natural ones here.', sys);
  $('#voice-list').scrollTop = keep;
  if (focused) $$('[data-voice]', el).find((b) => b.dataset.voice === focused)?.focus({ preventScroll: true });
  paintProgress();
}
function paintProgress() {
  for (const b of $$('#voice-list [data-key]')) {
    const p = downloads.get(b.dataset.key);
    b.style.setProperty('--got', p ?? 0);
    b.classList.toggle('loading', p !== undefined);
    if (p !== undefined) $('.voice-side', b).textContent = p >= 1 ? 'Starting' : `${Math.round(p * 100)}%`;
  }
}

async function useVoice(v) {
  previewing = null;
  Voice.choose(v);
  try {
    await loadVoice(v);
    if (Voice.current?.id !== v.id) return; // picked something else while it downloaded
    previewing = v.id; renderVoices();
    await Voice.speak(SAMPLE, { force: true });
  } catch (err) {
    emit('toast', `Couldn't get ${v.name}: ${err.message}`);
  } finally { if (previewing === v.id) previewing = null; renderVoices(); }
}

export function initVoices() {
  Voice.pick();
  if (hasSynth) speechSynthesis.addEventListener?.('voiceschanged', () => { if (!Voice.current || Voice.current.engine === 'system') Voice.pick(); renderVoices(); });
  const found = findStored().then(renderVoices);
  $('#voice-list').addEventListener('click', (e) => { const b = e.target.closest('[data-voice]'); if (b) useVoice(Voice.find(b.dataset.voice)); });
  const rate = $('#voice-rate'); rate.value = Voice.rate;
  const showRate = () => { $('#voice-rate-out').textContent = `${Number(rate.value).toFixed(2)}×`; };
  showRate();
  rate.addEventListener('input', () => { Voice.rate = Number(rate.value); store.set('voice-rate', rate.value); showRate(); });
  const comms = $('#voice-comms'); comms.checked = Voice.comms;
  comms.addEventListener('change', () => { Voice.comms = comms.checked; prefs.set('voice-comms', comms.checked); setComms(comms.checked); });
  return found;
}
// Warm the chosen neural voice up in the background so the first answer isn't the slow one.
export function warmVoice() { const v = Voice.current; if (v && v.engine !== 'system' && stored.has(modelKey(v))) loadVoice(v).catch(() => {}); }
