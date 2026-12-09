// Распознавание речи на самом устройстве: Whisper base (веса лежат в файлах приложения, без интернета).
// Вход: {pcm: Float32Array 16 кГц моно, lang}. Выход: слова с временем начала и конца.
import {pipeline, env} from '@huggingface/transformers';

const base = new URL('../', self.location.href).href; // папка сборки (рядом с assets/)
// модели лежат рядом со сборкой: отдаём их как «удалённый» хост, чтобы библиотека видела все файлы
env.allowRemoteModels = true;
env.allowLocalModels = false;
env.remoteHost = base + 'models/';
env.remotePathTemplate = '{model}/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = base + 'ort/';
env.backends.onnx.wasm.numThreads = 1;

// большие файлы модели: на сайте лежат кусками (.part0, .part1), в артефакте текстом base64 (.b64.0.txt, ...)
const of = self.fetch.bind(self);
const cache = new Map();
async function bigFile(s) {
  if (cache.has(s)) return cache.get(s);
  const p = (async () => {
    const parts = [];
    for (let i = 0; i < 8; i++) { const r = await of(s + '.part' + i); if (!r.ok) break; parts.push(await r.arrayBuffer()); }
    if (!parts.length) { const r = await of(s); if (r.ok && !/text\/html/.test(r.headers.get('content-type') || '')) parts.push(await r.arrayBuffer()); }
    if (!parts.length) for (let i = 0; i < 8; i++) { const r = await of(s + '.b64.' + i + '.txt'); if (!r.ok) break; const t = await r.text(), b = atob(t.trim()), u = new Uint8Array(b.length); for (let k = 0; k < b.length; k++) u[k] = b.charCodeAt(k); parts.push(u.buffer); }
    if (!parts.length) throw new Error('нет файла модели ' + s.split('/').pop());
    return new Blob(parts);
  })();
  cache.set(s, p); p.catch(() => cache.delete(s));
  return p;
}
const myFetch = async (u, o) => {
  const s = String(u && u.url ? u.url : u).replace(/\?.*$/, '');
  if (/\.onnx$/.test(s)) {
    const b = await bigFile(s);
    const h = o && o.headers; const rng = h && (h.Range || h.range || (h.get && h.get('Range')));
    if ((o && o.method === 'HEAD') || rng) return new Response(null, {status: 200, headers: {'Content-Length': String(b.size), 'Content-Type': 'application/octet-stream'}});
    return new Response(b, {status: 200, headers: {'Content-Type': 'application/octet-stream', 'Content-Length': String(b.size)}});
  }
  return of(u, o);
};
env.fetch = myFetch; self.fetch = myFetch;

let asr = null;
async function load(progress) {
  if (asr) return asr;
  let device = 'wasm';
  try { if (self.navigator && navigator.gpu && (await navigator.gpu.requestAdapter())) device = 'webgpu'; } catch (e) {}
  const mk = (dev) => pipeline('automatic-speech-recognition', 'Xenova/whisper-base', {dtype: 'q8', device: dev, progress_callback: progress});
  try { asr = await mk(device); } catch (e) { if (device !== 'wasm') asr = await mk('wasm'); else throw e; }
  return asr;
}

// окна по 30 с, разрезанные по паузам (их считает главный поток): слова каждого окна отправляются сразу,
// так экран может показывать распознанное по мере работы, а прогресс настоящий (доля готовых окон)
self.onmessage = async (ev) => {
  const {id, pcm, lang, wins, rate = 16000} = ev.data || {};
  try {
    const p = await load((x) => { if (x && x.status === 'progress' && x.total) self.postMessage({id, stage: 'load', p: x.loaded / x.total}); });
    self.postMessage({id, stage: 'run', p: 0});
    const W = wins && wins.length ? wins : [[0, pcm.length / rate]];
    const all = []; let text = '';
    for (let k = 0; k < W.length; k++) {
      const [a, b] = W[k], sub = pcm.subarray(Math.floor(a * rate), Math.min(pcm.length, Math.ceil(b * rate)));
      const big = b - a > 30.5;
      const out = await p(sub, {language: lang || 'russian', task: 'transcribe', return_timestamps: 'word', ...(big ? {chunk_length_s: 30, stride_length_s: 5} : {})});
      const words = (out.chunks || []).map((c) => ({w: (c.text || '').trim(), t0: a + c.timestamp[0], t1: a + (c.timestamp[1] == null ? c.timestamp[0] + 0.3 : c.timestamp[1])})).filter((x) => x.w && x.t0 < b + 0.05);
      all.push(...words); text += (text ? ' ' : '') + (out.text || '').trim();
      self.postMessage({id, stage: 'run', p: (k + 1) / W.length, part: words});
    }
    self.postMessage({id, done: true, words: all, text});
  } catch (e) { self.postMessage({id, error: String(e && e.message || e)}); }
};
