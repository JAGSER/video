// ИИ-монтаж: речь со временем каждого слова, кадры листами, один план от Claude, потом куски без пауз, титры и звуки.
import {Input, BlobSource, ALL_FORMATS, CanvasSink} from 'mediabunny';
import {transcribe} from './index.js';
import {askLLM, parseJSONLoose} from './llm.js';
import {TSTYLES} from './titles.js';
import {SFX} from './sfx.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r2 = (x) => Math.round(x * 100) / 100;

// слова уточняем по громкости: Whisper иногда растягивает конец слова на всю паузу
export function refineWords(words, segs, dur) {
  const speech = segs.reduce((a, s) => a + s[1] - s[0], 0);
  if (!segs.length || speech > dur * 0.88) return words; // музыка под речью: паузы по громкости не видны
  const segAt = (t) => segs.find((s) => t >= s[0] - 0.12 && t <= s[1] + 0.12);
  return words.map((w) => { const s = segAt(w.t0) || segAt((w.t0 + w.t1) / 2); if (!s) return w; let t0 = w.t0, t1 = w.t1; if (t1 > s[1] + 0.15) t1 = s[1] + 0.05; if (t0 < s[0] - 0.15) t0 = s[0] - 0.03; return {...w, t0, t1: Math.max(t0 + 0.08, t1)}; });
}

// кадры листами 4x3 с подписью времени: Claude видит весь ролик за несколько картинок
async function contactSheets(vids, maxSheets, onProg) {
  const out = [], per = 12, totalDur = vids.reduce((a, v) => a + (v.dur || 0), 0);
  const step = clamp(totalDur / (maxSheets * per), 1, 8);
  let done = 0;
  for (let v = 0; v < vids.length; v++) {
    const vid = vids[v], D = vid.dur || 0; if (!D) continue;
    const times = []; for (let t = Math.min(0.5, D / 2); t < D - 0.05; t += step) times.push(r2(t));
    try {
      const blob = await (await fetch(vid.url)).blob(), input = new Input({source: new BlobSource(blob), formats: ALL_FORMATS});
      const trk = await input.getPrimaryVideoTrack(); if (!trk) continue;
      const land = trk.displayWidth > trk.displayHeight, cw = land ? 320 : 180, ch = land ? 180 : 320, cols = land ? 3 : 4, rows = land ? 4 : 3;
      const sink = new CanvasSink(trk, {width: cw, height: ch, fit: 'cover', poolSize: 2});
      let sheet = null, g = null, n = 0, from = 0;
      const flush = async () => { if (!sheet || !n) return; const b = await new Promise((r) => sheet.toBlob(r, 'image/jpeg', 0.72)); out.push({blob: b, v, from, to: times[Math.min(times.length - 1, from + n - 1)]}); sheet = null; n = 0; };
      let i = 0;
      for await (const w of sink.canvasesAtTimestamps(times)) {
        const t = times[i++]; if (!sheet) { sheet = document.createElement('canvas'); sheet.width = cw * cols; sheet.height = ch * rows; g = sheet.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, sheet.width, sheet.height); from = i - 1; }
        const x = (n % cols) * cw, y = Math.floor(n / cols) * ch;
        if (w) g.drawImage(w.canvas, x, y, cw, ch);
        const lab = (vids.length > 1 ? 'В' + (v + 1) + ' ' : '') + t.toFixed(1) + 'с';
        g.font = 'bold 15px sans-serif'; const tw = g.measureText(lab).width; g.fillStyle = 'rgba(0,0,0,.75)'; g.fillRect(x + 3, y + 3, tw + 10, 21); g.fillStyle = '#FFE14D'; g.fillText(lab, x + 8, y + 19);
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
        n++; done++; onProg && onProg(done);
        if (n == per) await flush();
      }
      await flush();
    } catch (e) { console.warn('sheets', e); }
  }
  return out;
}

// строки речи: слово с номером, перенос на паузах
function transcriptText(words, multi) {
  const L = [];
  for (const v of Object.keys(words)) {
    const W = words[v]; if (!W.length) continue;
    let line = [], t0 = 0;
    const push = () => { if (line.length) { const a = W[line[0]], b = W[line[line.length - 1]]; L.push(`${multi ? 'В' + (+v + 1) + ' ' : ''}${a.t0.toFixed(1)}-${b.t1.toFixed(1)}с: ` + line.map((i) => i + ':' + W[i].w).join(' ')); } line = []; };
    W.forEach((w, i) => { if (line.length && (w.t0 - W[line[line.length - 1]].t1 > 0.5 || line.length >= 16 || /[.!?…]$/.test(W[line[line.length - 1]].w))) push(); line.push(i); });
    push();
  }
  return L.join('\n');
}

function buildPrompt({words, vids, target, styleId, sfxOn, omni, sheets}) {
  const multi = vids.length > 1;
  const total = vids.reduce((a, v) => a + (v.dur || 0), 0);
  const tgt = target ? `Длина готового ролика: ${target} с (допуск ±10%).` : `Длину выбери сам: оставь только сильное. Обычно ${total < 70 ? Math.round(total * 0.6) + '-' + Math.round(total * 0.9) : '35-75'} с; если сильного мало, короче.`;
  const styles = TSTYLES.map((s) => `${s.id} (${s.n})`).join(', ');
  const sfxList = Object.entries(SFX).map(([id, x]) => `${id}: ${x.use}`).join('\n');
  return `Ты опытный монтажёр коротких вертикальных роликов. Собери из исходников один цельный ролик.
${multi ? `Исходников ${vids.length}: ` + vids.map((v, i) => `В${i + 1} ${(v.dur || 0).toFixed(1)} с`).join(', ') + '.' : `Исходник ${total.toFixed(1)} с.`}
${tgt}

РЕЧЬ (номер:слово, время в секундах исходника; распознано автоматически, возможны ошибки):
${transcriptText(words, multi)}

КАДРЫ: ${sheets.length} лист(а) по 12 кадров, на каждом кадре подпись ${multi ? 'исходника и ' : ''}времени.

ЗАДАЧА
1. Выбери самые интересные законченные фразы (клипы). Первый клип цепляет: самая сильная мысль или момент. Порядок можно менять, если так понятнее и сильнее. Обрывки мысли, повторы, оговорки, «эээ», дубли одной фразы (бери лучший дубль) выкидывай. Клип не короче 3 с.
2. Титры: раздели слова клипов на фразы титров, разрыв по смыслу (не разрывай предлог и слово, имя и фамилию, число и единицу). Ключевое (key) — 1-3 слова подряд, суть фразы; ставь его не в каждой фразе, а там, где мысль сильная. ${styleId == 'blog' || styleId == 'auto' ? 'Для стиля blog: фразы по 1-4 слова; примерно каждая 3-я фраза — акцент: ключевые слова идут огромными буквами, остальные слова этой фразы мелко над и под ними (например «Из 5 генераций | В МОНТАЖ | идёт одна»), в остальных фразах key нет. Если после ключевых слов призыв (подписка, «в комментариях», название сервиса), поставь фразе "pill":"blue". ' : 'Фразы по 2-5 слов. '}Если слово распознано с ошибкой, дай исправление в fix: одно слово меняется на одно (или на два, если распознаватель слил их); лишнее слово-обрывок убери, поставив ему пустую строку "".
3. Лицо: по кадрам для каждого клипа укажи, где обычно лицо человека (рамка в процентах кадра: x0,y0,x1,y1 от левого верхнего угла) или null, если лица нет. Титры поставлю так, чтобы не закрыть лицо.
${styleId == 'auto' ? `4. Стиль титров под настроение ролика, один из: ${styles}.\n` : ''}${sfxOn ? `5. Звуки: редко и к месту, не чаще одного на 4 с, только на сильные слова и смену мысли. Звук ставится на начало слова (номер слова). Доступные:\n${sfxList}\n` : ''}${omni ? `6. Стилизация сцен нейросетью видео: для 1-3 клипов 3-10 с, где это усилит смысл, придумай короткую задачу на английском: какой эффект или стиль наложить на кадр, исходя из сказанного (не меняя людей и их движения, без текста в кадре). Остальным не нужно.\n` : ''}
Ответ строго JSON без пояснений:
{"clips":[{"v":1,"from":номер_первого_слова,"to":номер_последнего,"why":"3-6 слов","face":[x0,y0,x1,y1] или null}],
 "caps":[{"v":1,"from":номер,"to":номер,"key":[номера] или null}],
 "fix":{"v:номер":"исправленное слово"},${styleId == 'auto' ? '\n "style":"id",' : ''}${sfxOn ? '\n "sfx":[{"v":1,"w":номер_слова,"id":"id звука"}],' : ''}${omni ? '\n "omni":[{"clip":номер_клипа_с_0,"prompt":"english task"}],' : ''}
 "flash":[номера клипов с 0, где начинается новый смысловой блок: там будет световая вспышка; не первый клип, не чаще раза в 15 с],
 "title":"название ролика 2-4 слова"}
Номера исходников v считай с 1. Клипы в том порядке, в каком они пойдут в ролике. Титры только для слов из клипов.`;
}

// где ставить титры, чтобы не закрыть лицо (top в процентах кадра)
export function capTop(face, one) {
  const base = one ? 54 : 66;
  if (!face || face.length != 4) return base;
  const [x0, y0, x1, y1] = face.map((x) => clamp(+x || 0, 0, 100)); const H = one ? 16 : 13;
  const cands = one ? [54, 70, 76, 30, 22, 14] : [66, 70, 74, 78, 62, 14, 10, 20];
  let best = base, bs = 1e9;
  cands.forEach((t, i) => { const ov = Math.max(0, Math.min(t + H, y1) - Math.max(t, y0)); const score = ov * 10 + i; if (score < bs) { bs = score; best = t; } });
  return best;
}

// клип по словам -> куски без пауз (паузы длиннее 0,4 с вырезаются)
function clipPieces(W, i0, i1, dur, gid) {
  const pieces = []; let s = Math.max(0, W[i0].t0 - 0.12), last = W[i0].t1;
  for (let i = i0 + 1; i <= i1; i++) {
    const w = W[i]; if (!w) continue;
    if (w.t0 - last > 0.4) { pieces.push([s, Math.min(last + 0.14, w.t0 - 0.1)]); s = Math.max(w.t0 - 0.1, last + 0.14); }
    last = Math.max(last, w.t1);
  }
  pieces.push([s, Math.min(dur, last + 0.18)]);
  return pieces.filter(([a, b]) => b - a > 0.12).map(([a, b]) => ({s: a, e: b, s0: a, e0: b, g: gid}));
}

export async function runMontage({vids, target, styleId, sfxOn, omni, onStage, cache}) {
  // 1. речь
  const words = {}, segs = {};
  for (let v = 0; v < vids.length; v++) {
    const vid = vids[v]; const key = vid.url;
    onStage({fx: 'scenes', fxd: {}, t: 'Слушаю речь' + (vids.length > 1 ? ' · видео ' + (v + 1) + ' из ' + vids.length : ''), s: 'Распознаю слова прямо на телефоне', p: 0.02 + 0.5 * v / vids.length});
    let r = cache && cache[key];
    if (!r) { r = await transcribe(vid.url, (x) => onStage({p: 0.02 + 0.5 * (v + (x.stage == 'audio' ? 0.1 * x.p : x.stage == 'load' ? 0.1 + 0.1 * x.p : 0.25)) / vids.length, s: x.stage == 'audio' ? 'Достаю звук' : x.stage == 'load' ? 'Загружаю распознавание речи' : 'Распознаю слова'})); if (cache) cache[key] = r; }
    words[v] = refineWords(r.words || [], r.segs || [], r.dur || vid.dur || 0); segs[v] = r.segs || [];
  }
  const nW = Object.values(words).reduce((a, w) => a + w.length, 0);
  if (!nW) throw new Error('в видео не нашёл речи');
  // строки речи для анимации процесса (настоящие фразы ролика)
  const lines = []; for (const v of Object.keys(words)) { const W = words[v]; let a = 0; for (let i = 1; i <= W.length; i++) if (i == W.length || W[i].t0 - W[i - 1].t1 > 0.45 || i - a >= 4) { lines.push({text: W.slice(a, i).map((w) => w.w.replace(/[.,!?…]+$/, '')).join(' '), d: Math.max(0.3, W[i - 1].t1 - W[a].t0)}); a = i; } }
  const cut = (t) => t.length > 18 ? t.slice(0, 17) + '…' : t;
  // 2. кадры
  onStage({fx: 'speech', fxd: {ph: lines.slice(0, 5).map((l) => cut(l.text)), dur: lines.slice(0, 5).map((l) => l.d)}, t: 'Смотрю кадры', s: 'Где люди, где лица', p: 0.55});
  const totalDur = vids.reduce((a, v) => a + (v.dur || 0), 0);
  const sheets = await contactSheets(vids, clamp(Math.ceil(totalDur / 40), 2, 12), (n) => onStage({p: 0.55 + Math.min(0.08, n * 0.002)}));
  // 3. план Claude
  const L8 = lines.slice(0, 8); onStage({fx: 'shorten', fxd: {kd: L8.map((l) => l.d), kn: L8.map((_, i) => (i % 3 == 1 ? 0 : 1)), ph: L8.map((l) => cut(l.text))}, t: 'Claude выбирает лучшее', s: 'Самые интересные фразы, титры, звуки', p: 0.64});
  const prompt = buildPrompt({words, vids, target, styleId, sfxOn, omni, sheets});
  let plan = null, lastErr = null;
  for (let a = 0; a < 2 && !plan; a++) {
    try { let n = 0; const txt = await askLLM(prompt + (a ? '\n\nПрошлый ответ не разобрался как JSON. Пришли только JSON.' : ''), sheets.map((s) => s.blob), () => { n++; if (n % 20 == 0) onStage({p: Math.min(0.9, 0.64 + n * 0.0004)}); }); plan = parseJSONLoose(txt); }
    catch (e) { lastErr = e; if (e && (e.code == 'not_granted' || e.code == 'rate_limited')) break; }
  }
  if (!plan) throw new Error('Claude не ответил' + (lastErr ? ': ' + (lastErr.message || lastErr.code || lastErr) : ''));
  return applyPlan(plan, {vids, words, styleId, sfxOn, omni, onStage});
}

export function applyPlan(plan, {vids, words, styleId, sfxOn, omni}) {
  const V = (v) => clamp((+v || 1) - 1, 0, vids.length - 1);
  const style = styleId == 'auto' ? (TSTYLES.find((s) => s.id == plan.style) || TSTYLES[0]).id : styleId;
  const one = !!(TSTYLES.find((s) => s.id == style) || {}).one;
  // клипы -> куски
  const scenes = [], clips = [];
  (plan.clips || []).forEach((c, ci) => {
    const v = V(c.v), W = words[v] || []; let i0 = clamp(+c.from | 0, 0, W.length - 1), i1 = clamp(+c.to | 0, 0, W.length - 1); if (!W.length || i1 < i0) return;
    const ps = clipPieces(W, i0, i1, vids[v].dur || 1e9, 'ai' + ci).map((p) => ({...p, v}));
    clips.push({v, i0, i1, face: Array.isArray(c.face) ? c.face : null, why: c.why || '', k0: scenes.length, n: ps.length});
    scenes.push(...ps);
  });
  if (!scenes.length) throw new Error('Claude не выбрал ни одной фразы');
  // титры
  const fix = {}; for (const [k, val] of Object.entries(plan.fix || {})) { const [v, i] = k.split(':'); fix[V(v) + ':' + (+i)] = String(val); }
  const capPh = [];
  (plan.caps || []).forEach((c) => {
    const v = V(c.v), i0 = +c.from | 0, i1 = +c.to | 0; if (!(words[v] || [])[i0] || i1 < i0) return;
    const cl = clips.find((x) => x.v == v && i0 >= x.i0 && i0 <= x.i1); if (!cl) return;
    const f = {}; for (let i = i0; i <= i1; i++) if (fix[v + ':' + i] != null) f[i] = fix[v + ':' + i];
    const key = c.key == null ? [] : [].concat(c.key).map((x) => +x).filter((x) => x >= i0 && x <= i1);
    capPh.push({v, i0, i1: Math.min(i1, cl.i1), key, fix: f, top: capTop(cl.face, one), ...(c.pill == 'blue' ? {pill: 'blue'} : {})});
  });
  // слова клипов без титров (Claude пропустил) — добиваем фразами по 3 слова
  for (const cl of clips) { if (capPh.some((p) => p.v == cl.v && p.i0 >= cl.i0 && p.i0 <= cl.i1)) continue; const cov = new Set(); capPh.filter((p) => p.v == cl.v).forEach((p) => { for (let i = p.i0; i <= p.i1; i++) cov.add(i); }); let run = []; const flush = () => { for (let j = 0; j < run.length; j += 3) capPh.push({v: cl.v, i0: run[j], i1: run[Math.min(run.length - 1, j + 2)], key: [], fix: {}, top: capTop(cl.face, one)}); run = []; }; for (let i = cl.i0; i <= cl.i1; i++) { if (!cov.has(i)) run.push(i); else flush(); } flush(); }
  // звуки
  const sfx = sfxOn ? (plan.sfx || []).map((x) => { const v = V(x.v), w = (words[v] || [])[+x.w | 0]; return w && SFX[x.id] ? {v, t: w.t0, id: x.id} : null; }).filter(Boolean) : [];
  const flash = []; (plan.flash || []).map((x) => +x | 0).filter((ci) => ci > 0).forEach((ci) => { const sc = scenes.find((p) => p.g == 'ai' + ci); if (sc) flash.push({v: sc.v, t: sc.s}); });
  const omniPlan = omni ? (plan.omni || []).map((o) => ({clip: +o.clip | 0, prompt: String(o.prompt || '')})).filter((o) => clips[o.clip] && o.prompt) : [];
  return {scenes, words, capPh, capStyle: style, sfx, flash, omniPlan, clips, title: plan.title || ''};
}
