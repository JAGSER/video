// Сведение звука готового ролика без видео (OfflineAudioContext): куски с фейдами 25 мс на каждой склейке.
// Сюда же позже добавятся звуки по событиям. Плюс проверка Д3: повторная расшифровка смонтированного звука.
import {Input, BlobSource, ALL_FORMATS, AudioSampleSink} from 'mediabunny';
import {transcribePcm} from './index.js';
import {norm, dbAt} from './clean.js';
import {quietest} from './cut.js';

export const FADE = 0.025;
const cont = (a, b) => a && b && (a.v || 0) == (b.v || 0) && Math.abs(a.e - b.s) < 0.002;

// segs: [{v, s, e}] по порядку ролика. src(v) -> {ch: [Float32Array...], rate} (весь исходник или его часть с полем off: время начала)
// extra: [{T, buf: AudioBuffer, vol}] звуки поверх (на будущее)
export async function mixdown(segs, src, {rate = 48000, channels = 2, fade = FADE, extra = []} = {}) {
  const outDur = segs.reduce((a, g) => a + g.e - g.s, 0);
  const N = Math.max(1, Math.ceil(outDur * rate));
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ac = new OAC(channels, N, rate);
  let o = 0;
  for (let k = 0; k < segs.length; k++) {
    const g = segs[k], S = await src(g.v || 0, g.s, g.e), L = g.e - g.s;
    if (S && S.ch && S.ch.length) {
      const off = S.off || 0, i0 = Math.max(0, Math.round((g.s - off) * S.rate)), i1 = Math.min(S.ch[0].length, Math.round((g.e - off) * S.rate));
      if (i1 > i0) {
        const b = ac.createBuffer(S.ch.length, i1 - i0, S.rate);
        S.ch.forEach((c, j) => b.copyToChannel(c.subarray(i0, i1), j));
        const s = ac.createBufferSource(); s.buffer = b; const gn = ac.createGain();
        const fin = !cont(segs[k - 1], g), fout = !cont(g, segs[k + 1]), F = Math.min(fade, L / 3);
        gn.gain.setValueAtTime(fin ? 0 : 1, o);
        if (fin) gn.gain.linearRampToValueAtTime(1, o + F);
        if (fout) { gn.gain.setValueAtTime(1, o + L - F); gn.gain.linearRampToValueAtTime(0, o + L); }
        s.connect(gn).connect(ac.destination); s.start(o); s.stop(o + L);
      }
    }
    o += L;
  }
  for (const x of extra) { if (!x.buf) continue; const s = ac.createBufferSource(); s.buffer = x.buf; const gn = ac.createGain(); gn.gain.value = x.vol ?? 1; s.connect(gn).connect(ac.destination); s.start(Math.max(0, x.T)); }
  return ac.startRendering();
}

// звук исходника в полном качестве, только нужные отрезки (для MP4): {ch, rate, off}
export async function decodeRange(url, a, b) {
  const input = new Input({source: new BlobSource(await (await fetch(url)).blob()), formats: ALL_FORMATS});
  const tr = await input.getPrimaryAudioTrack(); if (!tr) return null;
  const sink = new AudioSampleSink(tr); let rate = 0, nch = 0, parts = [], off = null;
  for await (const smp of sink.samples(Math.max(0, a - 0.05), b + 0.05)) {
    rate = smp.sampleRate; nch = Math.min(2, smp.numberOfChannels);
    if (off == null) off = smp.timestamp;
    const fr = smp.numberOfFrames, chs = [];
    for (let c = 0; c < nch; c++) { const buf = new Float32Array(fr); smp.copyTo(buf, {planeIndex: c, format: 'f32-planar'}); chs.push(buf); }
    parts.push({t: smp.timestamp, chs}); smp.close();
  }
  if (!parts.length) return null;
  const n = parts.reduce((x, p) => Math.max(x, Math.round((p.t - off) * rate) + p.chs[0].length), 0);
  const ch = Array.from({length: nch}, () => new Float32Array(n));
  for (const p of parts) { const at = Math.round((p.t - off) * rate); p.chs.forEach((c, j) => ch[j].set(c.subarray(0, Math.max(0, Math.min(c.length, n - at))), at)); }
  return {ch, rate, off};
}

// лёгкая нормализация речи к -14 LUFS (оценка: стробированная громкость блоков 400 мс, как в BS.1770 без K-фильтра),
// усиление в пределах -6..+10 дБ и не выше пика -1 dBFS
export function normalizeSpeech(buf) {
  const ch = Array.from({length: buf.numberOfChannels}, (_, i) => buf.getChannelData(i)), n = ch[0].length, B = Math.round(buf.sampleRate * 0.4), ms = [];
  let peak = 0; for (const c of ch) for (let i = 0; i < n; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
  for (let i = 0; i + B <= n; i += B / 4) { let s = 0; for (const c of ch) for (let j = i; j < i + B; j++) s += c[j] * c[j]; ms.push(s / B / ch.length); }
  const lu = (m) => 10 * Math.log10(m + 1e-12), g1 = ms.filter((m) => lu(m) > -70), m1 = g1.reduce((a, b) => a + b, 0) / Math.max(1, g1.length), g2 = g1.filter((m) => lu(m) > lu(m1) - 10);
  const L = lu(g2.reduce((a, b) => a + b, 0) / Math.max(1, g2.length)); if (!isFinite(L) || !peak) return null;
  let gdb = Math.max(-6, Math.min(10, -14 - L)); gdb = Math.min(gdb, 20 * Math.log10(0.89 / peak));
  const k = Math.pow(10, gdb / 20); if (Math.abs(gdb) > 0.3) for (const c of ch) for (let i = 0; i < n; i++) c[i] *= k;
  return {before: Math.round(L * 10) / 10, gain: Math.round(gdb * 10) / 10, peak: Math.round(20 * Math.log10(peak) * 10) / 10};
}

// звук готового ролика для MP4: WAV-файл (Blob) со склейками без щелчков
export async function mixForExport(segs, urls) {
  const cache = new Map();
  const src = async (v, s, e) => { const key = v + ':' + s + ':' + e; if (!cache.has(key)) cache.set(key, await decodeRange(urls[v], s, e)); return cache.get(key); };
  let rate = 48000; try { const f = await src(segs[0].v || 0, segs[0].s, segs[0].e); if (f) rate = f.rate; } catch (e) {}
  const buf = await mixdown(segs, src, {rate, channels: 2});
  cache.clear();
  try { window.__lastNorm = normalizeSpeech(buf); } catch (e) {}
  return wavBlob(buf);
}

export function wavBlob(buf) {
  const nch = buf.numberOfChannels, n = buf.length, rate = buf.sampleRate, dv = new DataView(new ArrayBuffer(44 + n * nch * 2));
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + n * nch * 2, true); ws(8, 'WAVE'); ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nch, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * nch * 2, true); dv.setUint16(32, nch * 2, true); dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, n * nch * 2, true);
  const chs = Array.from({length: nch}, (_, c) => buf.getChannelData(c)); let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) { const x = Math.max(-1, Math.min(1, chs[c][i])); dv.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
  return new Blob([dv.buffer], {type: 'audio/wav'});
}

// ===== Д3: повторная расшифровка смонтированного звука =====
const near = (a, b) => { if (a == b) return true; if (!a || !b) return false; const L = Math.max(a.length, b.length); if (L < 4) return false; let d = 0; const m = []; for (let i = 0; i <= a.length; i++) { m[i] = [i]; } for (let j = 1; j <= b.length; j++) m[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1)); d = m[a.length][b.length]; return d <= Math.max(1, Math.floor(L / 3)); };
// выравнивание двух списков слов (динамическое программирование): пары совпавших, лишние, пропавшие
export function alignWords(exp, got) {
  const A = exp.map((x) => norm(x.w)), B = got.map((x) => norm(x.w)), n = A.length, m = B.length;
  const D = Array.from({length: n + 1}, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) D[i][j] = near(A[i], B[j]) ? D[i + 1][j + 1] + 1 : Math.max(D[i + 1][j], D[i][j + 1]);
  const pairs = [], extra = [], missing = []; let i = 0, j = 0;
  while (i < n && j < m) { if (near(A[i], B[j]) && D[i][j] == D[i + 1][j + 1] + 1) { pairs.push([i, j]); i++; j++; } else if (D[i + 1][j] >= D[i][j + 1]) missing.push(i++); else extra.push(j++); }
  while (i < n) missing.push(i++); while (j < m) extra.push(j++);
  return {pairs, extra, missing};
}

// pieces: куски ролика [{v,s,e,w0,w1}], words: {v: слова}, src(v,s,e) -> {ch, rate, off}, env: {v: огибающая}
// Возвращает {stats, fixes, pieces (исправленные)}. Исправление один раз: сдвиг границ по громкости, без новых проверок.
export async function verifyCut(pieces, words, src, env, {onProg, dropped} = {}) {
  const buf = await mixdown(pieces, src, {rate: 16000, channels: 1});
  const mono = buf.getChannelData(0);
  const r = await transcribePcm(mono, 16000, (x) => onProg && onProg(x.p || 0));
  // ожидаемые слова: слова исходника, середина которых внутри куска (как у титров)
  const exp = []; let o = 0; const bounds = [];
  pieces.forEach((p, k) => { const W = words[p.v] || []; for (let i = 0; i < W.length; i++) { const w = W[i], mid = (w.t0 + w.t1) / 2; if ((dropped && dropped.has(p.v + ':' + i))) continue; if (mid >= p.s && mid < p.e) exp.push({w: w.w, T: o + mid - p.s, k, i}); } o += p.e - p.s; bounds.push(o); });
  const got = r.words.map((w) => ({w: w.w, T: (w.t0 + w.t1) / 2, t0: w.t0, t1: w.t1}));
  const al = alignWords(exp, got);
  // лишнее и пропавшее слово в одном месте (±0,35 с) это другое написание того же звука (Whisper распознал иначе), а не ошибка склейки
  let ex = al.extra.map((j) => got[j]), mi = al.missing.map((i) => exp[i]); const subst = [];
  ex = ex.filter((x) => { const k = mi.findIndex((y) => Math.abs(y.T - x.T) < 0.35); if (k < 0) return true; subst.push([mi[k].w, x.w]); mi.splice(k, 1); return false; });
  const stats = {expected: exp.length, recognized: got.length, matched: al.pairs.length, subst: subst.length, extra: ex, missing: mi, substList: subst};
  // исправления у склеек: лишнее слово рядом с границей = просочился кусок вырезанного; пропавшее первое/последнее слово куска = обрезано
  const P = pieces.map((p) => ({...p})), fixes = [];
  const starts = [0, ...bounds.slice(0, -1)];
  for (const x of stats.extra) {
    for (let k = 0; k < P.length - 1; k++) {
      if (cont(P[k], P[k + 1])) continue; // сплошной звук (деление куска ради зума): двигать нечего
      const Tb = bounds[k], p = P[k], q = P[k + 1], E = env[p.v], EQ = env[q.v], Wp = words[p.v] || [], Wq = words[q.v] || [];
      if (x.T > Tb - 0.5 && x.T <= Tb && Wp[p.w1]) { const ne = Math.max(Wp[p.w1].t1 + 0.04, quietest(E, Wp[p.w1].t1 + 0.02, p.e - 0.02)); if (ne < p.e - 0.02) { fixes.push({k, edge: 'e', from: p.e, to: ne, why: 'лишнее «' + x.w + '» перед склейкой'}); p.e = ne; } break; }
      if (x.T > Tb && x.T < Tb + 0.5 && Wq[q.w0]) { const ns = Math.min(Wq[q.w0].t0 - 0.06, quietest(EQ, q.s + 0.02, Wq[q.w0].t0 - 0.03)); if (ns > q.s + 0.02) { fixes.push({k: k + 1, edge: 's', from: q.s, to: ns, why: 'лишнее «' + x.w + '» после склейки'}); q.s = ns; } break; }
    }
  }
  for (const x of stats.missing) {
    const p = P[x.k], W = words[p.v] || [];
    if (x.i == p.w0 && x.T - starts[x.k] < 0.6 && !cont(P[x.k - 1], p)) { const lo = x.i > 0 ? W[x.i - 1].t1 + 0.02 : 0, ns = Math.max(lo, p.s - 0.08); if (ns < p.s - 0.01) { fixes.push({k: x.k, edge: 's', from: p.s, to: ns, why: 'обрезано начало «' + x.w + '»'}); p.s = ns; } }
    else if (x.i == p.w1 && bounds[x.k] - x.T < 0.6 && !cont(p, P[x.k + 1])) { const hi = x.i + 1 < W.length ? W[x.i + 1].t0 - 0.02 : 1e9, ne = Math.min(hi, p.e + 0.08); if (ne > p.e + 0.01) { fixes.push({k: x.k, edge: 'e', from: p.e, to: ne, why: 'обрезан конец «' + x.w + '»'}); p.e = ne; } }
  }
  P.forEach((p) => { p.s0 = p.s; p.e0 = p.e; });
  return {stats: {...stats, extra: stats.extra.map((x) => ({w: x.w, T: +x.T.toFixed(2)})), missing: stats.missing.map((x) => ({w: x.w, T: +x.T.toFixed(2)}))}, fixes, pieces: P, ms: 0};
}
export {dbAt};
