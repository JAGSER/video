// Нарезка клипа на куски: паузы разной длины по типу места, точки реза по громкости (огибающая 10 мс),
// вырезки drop внутри клипа, хвост до затухания голоса. Время в секундах исходника.
import {dbAt} from './clean.js';

// сколько тишины оставить между словами (А5)
export const PAUSE = {in: 0.13, comma: 0.22, sent: 0.36, hold: 0.75};
export function pauseKind(w, holdNext) {
  if (holdNext) return 'hold';
  const t = String(w && w.w || '');
  if (/[.!?…]["»)]*$/.test(t)) return 'sent';
  if (/[,;:—–-]["»)]*$/.test(t)) return 'comma';
  return 'in';
}

// начало куска перед словом: идём назад от начала слова, пока звучит нарастание голоса (не дальше 0,25 с и не раньше lo),
// плюс 30 мс запаса; не меньше 80 мс до начала слова по Whisper
export function onsetBefore(env, t0, lo) {
  if (!env) return Math.max(lo, t0 - 0.15);
  // порог «голос звучит»: выше шума на 6 дБ, но не ниже уровня речи минус 35 дБ (цифровая тишина даёт шум -90 дБ)
  const thr = Math.max(env.noise + 6, env.speech - 35);
  let t = t0; while (t - 0.01 > lo && t0 - t < 0.25 && dbAt(env, t - 0.01) > thr) t -= 0.01;
  let s = Math.min(t - 0.03, t0 - 0.08);
  if (s < lo) s = lo;
  return s;
}
// конец куска после слова: до затухания (уровень у шума + 3 дБ), не меньше minT и не больше maxT, не заходя за hi
export function decayAfter(env, t1, hi, minT = 0.08, maxT = 0.4) {
  if (!env) return Math.min(hi, t1 + Math.max(minT, 0.14));
  const thr = Math.max(env.noise + 3, env.speech - 40);
  let t = t1; while (t < hi && t - t1 < maxT && dbAt(env, t) > thr) t += 0.01;
  let e = Math.max(t + 0.02, t1 + minT);
  return Math.min(e, t1 + maxT, hi);
}
// самая тихая точка между a и b
export function quietest(env, a, b) {
  if (!env || b - a < 0.02) return (a + b) / 2;
  let best = a, bd = 1e9; for (let t = a; t <= b; t += 0.01) { const d = dbAt(env, t); if (d < bd) { bd = d; best = t; } }
  return best;
}

const dropKind = (ws) => ws.some((w) => w.rep) ? 'dup' : ws.some((w) => w.cut) ? 'false-start' : ws.every((w) => w.fil) ? 'filler' : 'drop';

// W: слова одного исходника (с пометками), clip: {v, i0, i1, drop:Set номеров, hold:Set номеров, gid}
// Возвращает {pieces:[{v,s,e,s0,e0,g,w0,w1}], removed:[{v,s,e,kind,words}], kept:[номера], len}
export function buildClip(W, env, clip, dur) {
  const {v, i0, i1, gid} = clip, drop = clip.drop || new Set(), hold = clip.hold || new Set();
  const kept = []; for (let i = i0; i <= i1; i++) if (W[i] && !drop.has(i)) kept.push(i);
  if (!kept.length) return {pieces: [], removed: [], kept, len: 0};
  const pieces = [], removed = [];
  const lo0 = kept[0] > 0 ? W[kept[0] - 1].t1 + 0.01 : 0;
  let start = onsetBefore(env, W[kept[0]].t0, Math.min(lo0, W[kept[0]].t0 - 0.02)), w0 = kept[0];
  for (let j = 0; j < kept.length - 1; j++) {
    const a = kept[j], b = kept[j + 1], A = W[a], B = W[b], contig = b == a + 1;
    const tgt = PAUSE[pauseKind(A, hold.has(b))], gap = B.t0 - A.t1;
    if (contig && gap <= tgt + 0.15) continue;
    // где кончается кусок и где начинается следующий
    const hiOut = contig ? B.t0 - 0.02 : W[a + 1].t0, loIn = contig ? A.t1 + 0.02 : W[b - 1].t1;
    let out = decayAfter(env, A.t1, Math.max(A.t1 + 0.01, hiOut), 0.08, 0.4);
    let inn = onsetBefore(env, B.t0, Math.min(B.t0 - 0.02, Math.max(loIn, contig ? out : loIn)));
    if (!contig) {
      // выкинутое слово впритык: режем в самой тихой точке между словами, чтобы его кусок не просочился
      if (hiOut - A.t1 < 0.1) out = quietest(env, A.t1 - 0.03, Math.max(A.t1 - 0.02, hiOut + 0.02));
      if (B.t0 - loIn < 0.1) inn = quietest(env, loIn - 0.02, B.t0 + 0.03);
    }
    // оставляемая тишина: добираем до нужной длины хвостом (он в тишине)
    const have = (out - A.t1) + (B.t0 - inn);
    if (have < tgt) out = Math.min(hiOut, out + (tgt - have));
    if (contig && inn - out < 0.06) continue;
    pieces.push({s: start, e: out, w0, w1: a});
    removed.push({v, s: out, e: inn, kind: contig ? 'pause' : dropKind(W.slice(a + 1, b)), words: contig ? [] : W.slice(a + 1, b).map((w) => w.w)});
    start = inn; w0 = b;
  }
  const last = kept[kept.length - 1];
  const hiEnd = last + 1 < W.length ? W[last + 1].t0 - 0.02 : dur;
  // конец клипа: хвост 0,25-0,45 с, чтобы фраза «села»
  let end = decayAfter(env, W[last].t1, Math.max(W[last].t1 + 0.01, hiEnd), 0.25, 0.45);
  if (last + 1 < W.length && hiEnd - W[last].t1 < 0.1) end = quietest(env, W[last].t1 - 0.03, W[last + 1].t0 + 0.02);
  pieces.push({s: start, e: Math.min(dur, end), w0, w1: last});
  const out = pieces.filter((p) => p.e - p.s > 0.1).map((p) => ({v, s: r3(p.s), e: r3(p.e), s0: r3(p.s), e0: r3(p.e), g: gid, w0: p.w0, w1: p.w1}));
  return {pieces: out, removed, kept, len: out.reduce((x, p) => x + p.e - p.s, 0)};
}
const r3 = (x) => Math.round(x * 1000) / 1000;
