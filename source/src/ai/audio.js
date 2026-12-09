// Звук ролика: 16 кГц моно для распознавания и громкость по 20 мс для поиска пауз.
import {Input, BlobSource, ALL_FORMATS, AudioSampleSink} from 'mediabunny';

// Звук для распознавания: сначала встроенным декодером браузера (decodeAudioData сразу в 16 кГц: 11 минут за ~5 с),
// если браузер не смог, медленный запасной путь через mediabunny (пакет за пакетом).
export async function extractPcm(url, onProg) {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    onProg && onProg(0.2);
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ab = await new OAC(1, 1, 16000).decodeAudioData(buf);
    const n = ab.length, out = new Float32Array(n), nc = ab.numberOfChannels;
    for (let c = 0; c < nc; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / nc; }
    onProg && onProg(1);
    if (ab.sampleRate === 16000 && n > 0) return {pcm: out, rate: 16000, dur: n / 16000};
  } catch (e) { console.warn('decodeAudioData не справился, читаю звук по пакетам', e && e.message); }
  return extractPcmSlow(url, onProg);
}
export async function extractPcmSlow(url, onProg) {
  const blob = await (await fetch(url)).blob();
  const input = new Input({source: new BlobSource(blob), formats: ALL_FORMATS});
  const tr = await input.getPrimaryAudioTrack(); if (!tr) return null;
  const dur = await input.computeDuration();
  const OUT = 16000, out = new Float32Array(Math.ceil(dur * OUT) + OUT);
  const sink = new AudioSampleSink(tr); let n = 0, acc = 0, accN = 0, srcRate = 0, step = 1, pos = 0;
  for await (const s of sink.samples()) {
    srcRate = s.sampleRate; step = srcRate / OUT; const ch = s.numberOfChannels, fr = s.numberOfFrames;
    const buf = new Float32Array(fr * ch); s.copyTo(buf, {planeIndex: 0, format: 'f32'}); s.close();
    // смешиваем каналы и прореживаем усреднением (простая защита от наложения частот)
    const start = Math.round(s.timestamp * OUT); if (start > n + 2 || start < n - 2) { n = Math.max(0, start); }
    for (let i = 0; i < fr; i++) {
      let v = 0; for (let c = 0; c < ch; c++) v += buf[i * ch + c]; acc += v / ch; accN++; pos += 1;
      if (pos >= step) { pos -= step; if (n < out.length) out[n++] = acc / accN; acc = 0; accN = 0; }
    }
    if (onProg && dur) onProg(Math.min(1, s.timestamp / dur));
  }
  return {pcm: out.subarray(0, n), rate: OUT, dur};
}

// громкость окнами по 20 мс -> куски речи и паузы
export function speechMap(pcm, rate = 16000) {
  const W = Math.round(rate * 0.02), n = Math.floor(pcm.length / W), db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < W; j++) { const v = pcm[i * W + j]; s += v * v; } db[i] = 10 * Math.log10(s / W + 1e-10); }
  const sorted = Array.from(db).sort((a, b) => a - b), floor = sorted[Math.floor(n * 0.1)] || -80, top = sorted[Math.floor(n * 0.95)] || -20;
  const thr = Math.max(floor + 0.35 * (top - floor), -50);
  const on = new Uint8Array(n); for (let i = 0; i < n; i++) on[i] = db[i] > thr ? 1 : 0;
  // сглаживаем: дыры короче 120 мс внутри речи не считаем паузой
  for (let i = 1; i < n - 1; i++) if (!on[i]) { let j = i; while (j < n && !on[j]) j++; if (j - i <= 6 && i > 0 && j < n) for (let k = i; k < j; k++) on[k] = 1; i = j; }
  const segs = []; let s0 = -1; for (let i = 0; i <= n; i++) { if (i < n && on[i]) { if (s0 < 0) s0 = i; } else if (s0 >= 0) { if (i - s0 >= 5) segs.push([s0 * 0.02, i * 0.02]); s0 = -1; } }
  return {segs, db, thr};
}

// огибающая громкости: RMS в дБ окнами по 10 мс (для точек реза и проверок склеек)
// возвращает {db: Float32Array, step: 0.01, noise, speech}: noise и speech это 10-й и 95-й процентили (уровень шума и речи)
export function envelope(pcm, rate = 16000) {
  const W = Math.round(rate * 0.01), n = Math.floor(pcm.length / W), db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; const o = i * W; for (let j = 0; j < W; j++) { const v = pcm[o + j]; s += v * v; } db[i] = 10 * Math.log10(s / W + 1e-10); }
  const srt = Array.from(db).sort((a, b) => a - b);
  const noise = srt[Math.floor(n * 0.1)] ?? -80, speech = srt[Math.floor(n * 0.95)] ?? -20;
  return {db, step: 0.01, noise: Math.max(noise, -90), speech};
}

// окна для Whisper (не длиннее 30 с): режем в середине самой длинной паузы ближе к концу окна,
// окна без речи пропускаем (на тишине Whisper придумывает слова)
export function asrWindows(segs, dur, maxLen = 29.5) {
  const out = []; let a = 0;
  while (a < dur - 0.05) {
    let b = Math.min(dur, a + maxLen);
    if (b < dur) {
      let best = null;
      for (let i = 0; i < segs.length - 1; i++) { const g0 = segs[i][1], g1 = segs[i + 1][0]; if (g0 > a + 12 && g1 < b) { const L = g1 - g0, sc = L + (g0 - a) / 60; if (!best || sc > best.sc) best = {sc, t: (g0 + g1) / 2}; } }
      if (best) b = best.t;
    }
    if (segs.some((g) => g[1] > a + 0.05 && g[0] < b - 0.05)) out.push([a, b]);
    a = b;
  }
  return out;
}
