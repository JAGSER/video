// Точка входа ИИ-монтажа: звук -> паузы и слова -> план Claude -> куски, титры, звуки.
import {extractPcm, speechMap} from './audio.js';

let worker = null, seq = 0;
const waits = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./asrWorker.js', import.meta.url), {type: 'module'});
  worker.onmessage = (e) => { const d = e.data || {}, w = waits.get(d.id); if (!w) return; if (d.error) { waits.delete(d.id); w.rej(new Error(d.error)); } else if (d.done) { waits.delete(d.id); w.res(d); } else w.prog && w.prog(d); };
  return worker;
}

// распознать речь ролика: {words:[{w,t0,t1}], segs (речь), dur}
export async function transcribe(url, onProg) {
  const a = await extractPcm(url, (p) => onProg && onProg({stage: 'audio', p}));
  if (!a) return {words: [], segs: [], dur: 0, noAudio: true};
  const sm = speechMap(a.pcm, a.rate);
  if (!sm.segs.length) return {words: [], segs: [], dur: a.dur};
  const id = ++seq, w = getWorker();
  const r = await new Promise((res, rej) => { waits.set(id, {res, rej, prog: (d) => onProg && onProg({stage: d.stage, p: d.p})}); w.postMessage({id, pcm: a.pcm, lang: 'russian'}, []); });
  // слова за концом ролика и повторы-«галлюцинации» на тишине отбрасываем
  const words = (r.words || []).filter((w) => w.t0 < a.dur - 0.05).map((w) => ({...w, t1: Math.min(a.dur, Math.max(w.t0 + 0.05, w.t1))}));
  return {words, text: r.text, segs: sm.segs, dur: a.dur};
}

export {extractPcm, speechMap};
