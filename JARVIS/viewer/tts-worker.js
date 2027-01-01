// Neural voices, off the main thread so speech never costs the page a frame.
// Both engines run entirely in this browser: text goes in, audio comes out, nothing is sent away.
// A voice downloads once from Hugging Face and is then kept in this browser's cache.
//
//   Piper   quick on any PC, one small model per voice (or one model with many speakers)
//   Kokoro  the most natural, one model for 28 voices; needs a graphics chip to keep up (WebGPU)
const CDN = 'https://cdn.jsdelivr.net/npm/';
const ORT = `${CDN}onnxruntime-web@1.22.0/dist/`;
const PIPER_VOICES = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/';
const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const CACHE = 'jarvis-voices-v1';

const once = (fn) => { const memo = new Map(); return (key) => { if (!memo.has(key)) memo.set(key, fn(key).catch((e) => { memo.delete(key); throw e; })); return memo.get(key); }; };
const progress = (key, loaded, total) => postMessage({ type: 'progress', key, loaded, total });

// ------------------------------------------------------------------ Piper

const ortRuntime = once(async () => {
  const ort = await import(`${ORT}ort.wasm.min.mjs`);
  ort.env.wasm.wasmPaths = ORT;
  // Several cores when the server allows it (crossOriginIsolated), one otherwise (GitHub Pages).
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1)) : 1;
  return ort;
});
const phonemizer = once(() => import(`${CDN}phonemizer@1.2.1/dist/phonemizer.js`));

async function cachedFetch(url, key) {
  const cache = await caches.open(CACHE).catch(() => null); // no cache in private windows: just download
  const hit = await cache?.match(url);
  if (hit) return hit;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  if (!key) { await cache?.put(url, res.clone()); return res; }
  const total = Number(res.headers.get('content-length')) || 0;
  const chunks = []; let loaded = 0; let last = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.length;
    if (loaded - last > 4e5) { last = loaded; progress(key, loaded, total); }
  }
  const blob = new Blob(chunks);
  await cache?.put(url, new Response(blob)).catch(() => {}); // disk full: still usable this time
  return new Response(blob);
}

const piperModel = once(async (path) => {
  const url = `${PIPER_VOICES}${path}.onnx`;
  const [ort, config, model] = await Promise.all([
    ortRuntime(), cachedFetch(`${url}.json`).then((r) => r.json()), cachedFetch(url, `piper:${path}`).then((r) => r.arrayBuffer()), phonemizer()]);
  return { ort, config, session: await ort.InferenceSession.create(model, { executionProviders: ['wasm'] }) };
});

async function piperSpeak({ path, speaker, text, speed }) {
  const { ort, config, session } = await piperModel(path);
  const { phonemize } = await phonemizer();
  const lang = config.espeak.voice.startsWith('en-us') ? 'en-us' : 'en';
  // eSpeak drops punctuation, but the model uses it for pauses and intonation: put it back.
  let ipa = '';
  // Only punctuation before a space counts, so "93.7" and "10:30" stay whole.
  for (const piece of text.split(/([.,;:!?]+)(?=\s|$)/)) {
    if (/^[.,;:!?]+$/.test(piece)) ipa += piece[0] + ' ';
    else if (piece.trim()) ipa += (await phonemize(piece.trim(), lang)).join(' ');
  }
  const map = config.phoneme_id_map;
  const ids = [...map['^'], ...map._];
  for (const ch of ipa.trim().normalize('NFD')) if (map[ch]) ids.push(...map[ch], ...map._);
  ids.push(...map.$);
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
    scales: new ort.Tensor('float32', Float32Array.of(config.inference.noise_scale, config.inference.length_scale / speed, config.inference.noise_w), [3]),
  };
  if (config.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.of(BigInt(config.speaker_id_map[speaker] ?? 0)), [1]);
  const out = await session.run(feeds);
  return { samples: new Float32Array(Object.values(out)[0].data), rate: config.audio.sample_rate };
}

// ------------------------------------------------------------------ Kokoro

async function hasFastGpu() {
  try {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    return !!adapter && !adapter.isFallbackAdapter;
  } catch { return false; }
}

const kokoro = once(async () => {
  const { KokoroTTS } = await import(`${CDN}kokoro-js@1.2.1/dist/kokoro.web.js`);
  const files = {};
  const gpu = await hasFastGpu();
  return KokoroTTS.from_pretrained(KOKORO_MODEL, {
    device: gpu ? 'webgpu' : 'wasm', dtype: gpu ? 'fp32' : 'q8',
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files[p.file] = [p.loaded, p.total];
      const [l, t] = Object.values(files).reduce((a, [x, y]) => [a[0] + x, a[1] + y], [0, 0]);
      progress('kokoro', l, t);
    },
  });
});

async function kokoroSpeak({ voice, text, speed }) {
  const out = await (await kokoro()).generate(text, { voice, speed });
  return { samples: new Float32Array(out.audio), rate: out.sampling_rate };
}

// ------------------------------------------------------------------ messages

let queue = Promise.resolve();
let newestJob = 0;
const fail = (data, err) => postMessage({ type: 'error', job: data.job, part: data.part, voice: data.id, message: String(err?.message || err) });

onmessage = ({ data }) => {
  if (data.job) newestJob = Math.max(newestJob, data.job);
  if (data.type === 'load') {
    const started = performance.now();
    (data.engine === 'kokoro' ? kokoro() : piperModel(data.path))
      .then(() => postMessage({ type: 'ready', voice: data.id, ms: performance.now() - started }), (err) => fail(data, err));
  } else if (data.type === 'speak') {
    queue = queue.then(async () => {
      await new Promise((r) => setTimeout(r)); // let a "hush" that arrived meanwhile be heard first
      if (data.job < newestJob) return; // a newer answer (or "hush") overtook this sentence
      try {
        const started = performance.now();
        const { samples, rate } = await (data.engine === 'kokoro' ? kokoroSpeak(data) : piperSpeak(data));
        postMessage({ type: 'audio', job: data.job, part: data.part, samples, rate, ms: performance.now() - started }, [samples.buffer]);
      } catch (err) { fail(data, err); }
    });
  }
};
