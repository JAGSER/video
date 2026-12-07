// Звук ролика: 16 кГц моно для распознавания и громкость по 20 мс для поиска пауз.
import {Input, BlobSource, ALL_FORMATS, AudioSampleSink} from 'mediabunny';

export async function extractPcm(url, onProg) {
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
