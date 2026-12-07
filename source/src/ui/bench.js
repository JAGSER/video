// Замер на телефоне: каждую часть интерфейса включаем и выключаем по очереди REPS раз и сравниваем скорость.
import {flag, setFlag} from './flags.js';

export const BENCH_FLAGS = [['strip', 'Лента'], ['menu', 'Правое меню'], ['fx', 'Анимации'], ['mic', 'Микрофон'], ['export', 'Кнопка MP4']];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const raf = () => new Promise((r) => requestAnimationFrame(r));
const vid = () => [...document.querySelectorAll('.st-player video')].find((v) => v.style.visibility !== 'hidden');
const med = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };

// один прогон: перемотки, имитация листания, воспроизведение
async function once(ctx) {
  const D = ctx.R.outDur, p = ctx.player.current; if (!p || !D) return null;
  document.querySelectorAll('.st-player video').forEach((v) => { v.muted = true; });
  // 1) время до показа кадра после перемотки
  const seeks = [];
  for (let i = 0; i < 5; i++) {
    const T = 0.3 + Math.random() * Math.max(0.1, D - 0.8), t0 = performance.now(); ctx.seek(T);
    await new Promise((r) => { let done = false; const fin = () => { if (!done) { done = true; r(); } };
      const w = () => { const v = vid(); if (v && !v.seeking) { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => fin()); requestAnimationFrame(() => requestAnimationFrame(fin)); } else requestAnimationFrame(w); };
      requestAnimationFrame(w); setTimeout(fin, 2500); });
    seeks.push(performance.now() - t0);
  }
  // общий счётчик: кадры видео и рывки экрана (кадр экрана дольше 34 мс)
  const meter = async (ms, step) => { let vf = 0, long = 0, last = performance.now(), run = true; const v0 = vid();
    if (v0 && v0.requestVideoFrameCallback) { const c = () => { vf++; if (run) v0.requestVideoFrameCallback(c); }; v0.requestVideoFrameCallback(c); }
    const st = performance.now(); while (performance.now() - st < ms) { const now = await raf(); if (now - last > 34) long++; last = now; if (step) step(now - st); }
    run = false; return {vf, long}; };
  // 2) листание: как пальцем, новая перемотка только когда прошлая закончилась
  const T0 = Math.random() * Math.max(0.1, D - 2.5); if (ctx.live) ctx.live.current = true;
  const sc = await meter(900, (dt) => { const v = vid(); if (v && v.seeking) return; ctx.seek(T0 + dt / 1000 * 2); });
  if (ctx.live) ctx.live.current = false;
  // 3) воспроизведение
  ctx.seek(Math.random() * Math.max(0.1, D - 2)); await wait(150); p.play(); await wait(100);
  const pl = await meter(900); p.pause();
  return {seek: med(seeks), scrubFrames: sc.vf, scrubJank: sc.long, playJank: pl.long};
}

export async function runBench(ctx, onProg, REPS = 10) {
  const keys = BENCH_FLAGS.map((x) => x[0]), saved = {}; keys.forEach((k) => { saved[k] = flag(k); });
  const setOnly = (on) => keys.forEach((k) => setFlag(k, on.includes(k)));
  const cases = [...BENCH_FLAGS.map(([k, l]) => ({l, on: [k]})), {l: 'Всё вместе', on: keys}];
  const total = cases.length * REPS * 2; let done = 0; const out = [];
  try {
    for (const c of cases) {
      const A = [], B = [];
      for (let r = 0; r < REPS; r++) {
        for (const withIt of (r % 2 ? [true, false] : [false, true])) { // чередуем порядок, чтобы нагрев телефона не врал
          setOnly(withIt ? c.on : []); await wait(250);
          const m = await once(ctx); if (m) (withIt ? A : B).push(m);
          done++; onProg && onProg(Math.round(done / total * 100), c.l);
        }
      }
      const agg = (L, k) => med(L.map((x) => x[k]));
      out.push({l: c.l, seekWith: agg(A, 'seek'), seekWithout: agg(B, 'seek'), framesWith: agg(A, 'scrubFrames'), framesWithout: agg(B, 'scrubFrames'),
        jankWith: agg(A, 'scrubJank') + agg(A, 'playJank'), jankWithout: agg(B, 'scrubJank') + agg(B, 'playJank')});
    }
  } finally { keys.forEach((k) => setFlag(k, saved[k])); document.querySelectorAll('.st-player video').forEach((v) => { v.muted = false; }); }
  return out;
}
