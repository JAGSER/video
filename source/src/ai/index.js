// Точка входа ИИ-монтажа: звук -> паузы, огибающая и слова (Whisper на устройстве).
import {extractPcm, speechMap, envelope, asrWindows} from './audio.js';

let worker = null, seq = 0;
const waits = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./asrWorker.js', import.meta.url), {type: 'module'});
  worker.onmessage = (e) => { const d = e.data || {}, w = waits.get(d.id); if (!w) return; if (d.error) { waits.delete(d.id); w.rej(new Error(d.error)); } else if (d.done) { waits.delete(d.id); w.res(d); } else w.prog && w.prog(d); };
  return worker;
}

// распознать готовый PCM (16 кГц моно). onProg({stage, p, part}): part = слова очередного окна
export async function transcribePcm(pcm, rate, onProg, segs) {
  const dur = pcm.length / rate;
  const sm = segs ? {segs} : speechMap(pcm, rate);
  if (!sm.segs.length) return {words: [], segs: [], dur};
  const wins = asrWindows(sm.segs, dur);
  const id = ++seq, w = getWorker();
  // копию не делаем: воркер получает тот же буфер (структурное клонирование), главный поток свой PCM сохраняет
  const r = await new Promise((res, rej) => { waits.set(id, {res, rej, prog: (d) => onProg && onProg({stage: d.stage, p: d.p, part: d.part, draft: d.draft, win: d.win, at: d.at, dur})}); w.postMessage({id, pcm, lang: 'russian', wins, rate}); });
  const words = (r.words || []).filter((x) => x.t0 < dur - 0.05).map((x) => ({...x, t1: Math.min(dur, Math.max(x.t0 + 0.05, x.t1))}));
  return {words, text: r.text, segs: sm.segs, dur};
}

// распознать речь ролика: {words:[{w,t0,t1}], segs (речь), env (громкость 10 мс), dur, pcm (если keepPcm)}
export async function transcribe(url, onProg, opt = {}) {
  const a = await extractPcm(url, (p) => onProg && onProg({stage: 'audio', p}));
  if (!a) return {words: [], segs: [], dur: 0, noAudio: true};
  const sm = speechMap(a.pcm, a.rate), env = envelope(a.pcm, a.rate);
  onProg && onProg({stage: 'env', env, segs: sm.segs});
  const keep = opt.keepPcm ? {pcm: a.pcm, rate: a.rate} : {};
  if (!sm.segs.length) return {words: [], segs: [], dur: a.dur, env, ...keep};
  const r = await transcribePcm(a.pcm, a.rate, onProg, sm.segs);
  return {...r, dur: a.dur, env, ...keep};
}

export {extractPcm, speechMap, envelope};
