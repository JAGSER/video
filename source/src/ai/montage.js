// ИИ-монтаж (этап 2а). Конвейер:
// 1) речь: Whisper на устройстве окнами по 30 с, огибающая громкости 10 мс, чистка выдумок, подрезка слов по громкости,
//    пометки повторов ⟲ и возможных паразитов ~;
// 2) контактные листы: под каждым кадром время и слова, звучащие в этот момент;
// 3) вызов 1 Claude «монтажный план»: кандидаты с рубрикой, структура, клипы (beat/quote/why), чистка drop, hold, зумы;
// 4) код проверяет план (цитаты, номера, пересечения), режет куски по громкости с переменными паузами и считает длину;
//    мимо цели: один корректирующий запрос, потом код сам убирает слабые клипы;
// 5) Д3: повторная расшифровка смонтированного звука, сдвиг границ у склеек;
// 6) лица детектором, зумы n/e/c по смыслу с правилами склеек;
// 7) вызов 2 «оформление»: пока только титры (фразы и акценты) по словам готового ролика.
import {Input, BlobSource, ALL_FORMATS, CanvasSink} from 'mediabunny';
import {transcribe} from './index.js';
import {askLLM, parseJSONLoose} from './llm.js';
import {TSTYLES} from './titles.js';
import {refineByEnergy, dropHallucinations, markWords, norm} from './clean.js';
import {buildClip, PAUSE, pauseKind, quietest} from './cut.js';
import {liveHub, partialArrays} from './live.js';
import {DSTYLES, INSERTS, decorOut, decorChecks, decorLive, drawDecor, splitXY} from './decor.js';
import {fixZoom} from './zoom.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r2 = (x) => Math.round(x * 100) / 100;
const now = () => performance.now();

// старое имя оставлено для совместимости (раньше слова подрезались по сегментам речи)
export function refineWords(words) { return words; }

// ===== контактные листы =====
// сколько кадров и листов: не больше 12 листов по 12 кадров; шаг 2-10 с
export function sheetPlan(totalDur) {
  const per = 12, maxSheets = clamp(Math.ceil(totalDur / 25), 2, 12);
  const step = clamp(totalDur / (per * maxSheets), 2, 10);
  const frames = Math.ceil(totalDur / step);
  return {per, step, frames, sheets: Math.ceil(frames / per)};
}
// слова, звучащие около момента t (2-4 слова, с номером первого)
function wordsAt(W, base, t, win) {
  const near = []; for (let i = 0; i < W.length; i++) { const w = W[i]; if (w.t1 < t - win) continue; if (w.t0 > t + win) break; near.push(i); }
  if (!near.length) return '';
  near.sort((a, b) => Math.abs((W[a].t0 + W[a].t1) / 2 - t) - Math.abs((W[b].t0 + W[b].t1) / 2 - t));
  const pick = near.slice(0, 4).sort((a, b) => a - b);
  return (base + pick[0]) + ': ' + pick.map((i) => W[i].w.replace(/[.,!?…]+$/, '')).join(' ');
}
async function contactSheets(vids, words, bases, envs, onFrame) {
  const out = [], totalDur = vids.reduce((a, v) => a + (v.dur || 0), 0), P = sheetPlan(totalDur), multi = vids.length > 1;
  for (let v = 0; v < vids.length; v++) {
    const vid = vids[v], D = vid.dur || 0; if (!D) continue;
    const times = []; for (let t = Math.min(P.step / 2, D / 2); t < D - 0.05; t += P.step) times.push(r2(t));
    try {
      const input = new Input({source: new BlobSource(await (await fetch(vid.url)).blob()), formats: ALL_FORMATS});
      const trk = await input.getPrimaryVideoTrack(); if (!trk) continue;
      const land = trk.displayWidth > trk.displayHeight, cw = land ? 320 : 180, ch = land ? 180 : 320, band = 38, cols = land ? 3 : 4, rows = land ? 4 : 3;
      const sink = new CanvasSink(trk, {width: cw, height: ch, fit: 'cover', poolSize: 2});
      let sheet = null, g = null, n = 0, from = 0;
      const flush = async () => { if (!sheet || !n) return; const b = await new Promise((r) => sheet.toBlob(r, 'image/jpeg', 0.72)); out.push({blob: b, v, from: times[from], to: times[Math.min(times.length - 1, from + n - 1)], n, w: sheet.width, h: sheet.height}); sheet = null; n = 0; };
      let i = 0; const W = words[v] || [], E = envs[v];
      for await (const fr of sink.canvasesAtTimestamps(times)) {
        const t = times[i++];
        if (!sheet) { const nr = Math.ceil(Math.min(P.per, times.length - (i - 1)) / cols); sheet = document.createElement('canvas'); sheet.width = cw * cols; sheet.height = (ch + band) * Math.min(rows, nr); g = sheet.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, sheet.width, sheet.height); from = i - 1; }
        const x = (n % cols) * cw, y = Math.floor(n / cols) * (ch + band);
        if (fr) { g.drawImage(fr.canvas, x, y, cw, ch); if (onFrame) { try { const c = document.createElement('canvas'); c.width = 48; c.height = Math.round(48 * ch / cw); c.getContext('2d').drawImage(fr.canvas, 0, 0, c.width, c.height); onFrame({v, t, img: c}); } catch (e) {} } }
        // полоска громкости вокруг кадра (±половина шага)
        if (E) { g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(x, y + ch - 10, cw, 10); const a = t - P.step / 2, bw = cw / 40; for (let q = 0; q < 40; q++) { const tt = a + (q + 0.5) * P.step / 40, i0 = Math.round(tt / E.step); const d = E.db[clamp(i0, 0, E.db.length - 1)], k = clamp((d - E.noise) / Math.max(6, E.speech - E.noise), 0, 1); g.fillStyle = Math.abs(tt - t) < P.step / 40 ? '#FFE14D' : '#7FD4FF'; g.fillRect(x + q * bw, y + ch - 1 - 9 * k, Math.max(1, bw - 1), 9 * k + 1); } }
        // подпись: время и слова
        g.fillStyle = '#111'; g.fillRect(x, y + ch, cw, band);
        g.font = 'bold 14px sans-serif'; g.fillStyle = '#FFE14D'; g.fillText((multi ? 'В' + (v + 1) + ' ' : '') + t.toFixed(1) + 'с', x + 4, y + ch + 15);
        g.font = '13px sans-serif'; g.fillStyle = '#fff'; let txt = wordsAt(W, bases[v], t, Math.max(0.7, P.step / 3)) || '(тишина)';
        while (txt.length > 4 && g.measureText(txt).width > cw - 8) txt = txt.slice(0, -2);
        g.fillText(txt, x + 4, y + ch + 32);
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch + band - 1);
        n++; if (n == P.per) await flush();
      }
      await flush();
    } catch (e) { console.warn('sheets', e); }
  }
  return {sheets: out, plan: P};
}

// ===== текст речи для модели (А8) =====
// строки: «В1 12.4-17.9 ≈4.1с: 41:Короче~ 42:главное, ‖0.6‖ 43:что ...»; номера сквозные по всем видео
function transcriptLines(words, bases, envs, durs, multi) {
  const L = [];
  for (const v of Object.keys(words)) {
    const W = words[v]; if (!W.length) continue;
    let a = 0;
    const push = (b) => {
      const est = buildClip(W, envs[v], {v: +v, i0: a, i1: b, gid: 'x'}, durs[v]).len;
      const parts = []; for (let i = a; i <= b; i++) { const w = W[i]; let s = (bases[v] + i) + ':' + w.w + (w.rep ? '⟲' : '') + (w.fil || w.cut ? '~' : ''); const gap = i < W.length - 1 ? W[i + 1].t0 - w.t1 : 0; if (i < b && gap >= 0.25) s += ' ‖' + gap.toFixed(1) + '‖'; parts.push(s); }
      const gapAfter = b < W.length - 1 ? W[b + 1].t0 - W[b].t1 : 0;
      L.push(`${multi ? 'В' + (+v + 1) + ' ' : ''}${W[a].t0.toFixed(1)}-${W[b].t1.toFixed(1)} ≈${est.toFixed(1)}с: ` + parts.join(' ') + (gapAfter >= 0.25 ? ' ‖' + gapAfter.toFixed(1) + '‖' : ''));
      a = b + 1;
    };
    for (let i = 0; i < W.length; i++) { const gap = i < W.length - 1 ? W[i + 1].t0 - W[i].t1 : 9; if (i == W.length - 1 || gap > 0.7 || i - a >= 13 || (/[.!?…]["»]*$/.test(W[i].w) && i - a >= 2)) push(i); }
  }
  return L.join('\n');
}

// ===== вызов 1: монтажный план =====
function autoRange(total) { const cap = Math.round(Math.min(75, total * 0.9)); return {lo: Math.round(Math.min(30, cap * 0.5)), hi: cap}; }
function plannerPrompt({vids, target, text, sheets, nWords}) {
  const multi = vids.length > 1, total = vids.reduce((a, v) => a + (v.dur || 0), 0), ar = autoRange(total);
  const src = multi ? `Исходников ${vids.length}: ` + vids.map((v, i) => `В${i + 1} ${(v.dur || 0).toFixed(1)} с`).join(', ') + '. Номера слов сквозные: у каждого исходника свой диапазон номеров.' : `Исходник ${total.toFixed(1)} с.`;
  const tgt = target ? `ЦЕЛЬ: готовый ролик ${target} с (допуск ±10%, то есть ${Math.round(target * 0.9)}-${Math.round(target * 1.1)} с).` : `ЦЕЛЬ: длину выбери сам по качеству материала: только сильное, обычно ${ar.lo}-${ar.hi} с, не длиннее ${ar.hi} с. Если сильного мало, ролик короче.`;
  return `Ты монтажёр коротких вертикальных роликов с 18-летним опытом. На этом шаге только отбор и нарезка: какие куски речи войдут, в каком порядке, что вырезать внутри, где держать паузу, какие куски приблизить. Титры, графику и звуки на этом шаге не делай.

ИСХОДНИК: ${src}
${tgt}

РЕЧЬ. Распознано автоматически (Whisper), слова на стыках могут быть сдвинуты на 0,1 с, отдельные слова распознаны с ошибкой.
Формат строки: «${multi ? 'В1 ' : ''}начало-конец ≈длина: номер:слово ...». ≈длина это сколько строка займёт в ролике после чистки пауз (уже посчитано, складывай эти числа, а не время начала и конца). ‖0.6‖ пауза в секундах после слова (показаны от 0,25 с). ⟲ это слово или фраза сразу повторяется дальше (возможный дубль). ~ возможный паразит или оборванное слово (решай сам, иногда это нужное слово).
${text}

КАДРЫ: ${sheets.length} лист(ов), кадры идут слева направо и сверху вниз. Под каждым кадром ${multi ? 'исходник, ' : ''}время, номер первого слова и 2-4 слова, звучащие в этот момент; над подписью полоска громкости (жёлтая черта это момент кадра). По кадрам видно, что происходит: жесты, реакции, смена места.

ШАГ 1. КАНДИДАТЫ. Пройди всю речь и выпиши 6-12 законченных мыслей-кандидатов (диапазоны слов). Каждой дай баллы 0-100:
- hook (вес 0.30): цепляет ли первая фраза сама по себе. Сильно: смелое или спорное утверждение, «никто не говорит, что...», конкретное обещание («вот как я...»), «смотрите, что...», старт посреди действия. Слабо (10-40): «итак, сегодня я хочу рассказать...», «ну вот», «короче». +5..10 за конкретное число, имя или бренд, личный опыт («я проверил», «полгода я...»).
- standalone (0.25): понятно ли без остального видео. Низко: «как я уже говорил», «вернёмся к...», местоимение без того, к кому оно относится, обрыв в конце.
- emotion (0.20): убеждённость, удивление, юмор, признание ошибки. Низко: монотонное перечисление.
- value (0.15): конкретика, шаги, цифры, неожиданный вывод. Штраф, если больше 30% времени вода, повтор, отступление.
- payoff (0.10): есть ли развязка: панчлайн, вывод, призыв.
score = 0.30*hook + 0.25*standalone + 0.20*emotion + 0.15*value + 0.10*payoff. Кандидаты ниже 60 не бери, если хватает сильных. Не бери два кандидата про одно и то же.

ШАГ 2. СТРУКТУРА. Выбери форму под материал (или придумай свою):
- совет/экспертный: ХУК → ПРОБЛЕМА → РЕШЕНИЕ → ПРИМЕР → ВЫВОД
- история: ХУК (самый сильный момент истории) → ЗАВЯЗКА → ПОВОРОТ → РАЗВЯЗКА
- список: ХУК (обещание «N вещей») → ПУНКТ 1..N → ВЫВОД
- мнение: ТЕЗИС → АРГУМЕНТ → ПРИМЕР → ТЕЗИС ещё раз короче
Правила: первые 3 с это хук: сильнейшая мысль или вопрос, на который ролик ответит до конца. Контекст не больше одной фразы. Призыв (подписка, «пишите в комментариях») только в конце. Конец отвечает на вопрос хука или перекликается с первой фразой. Порядок по умолчанию хронологический (как говорили). Переставить можно только хук: вынести вперёд сильную фразу из середины, если после перестановки смысл не ломается (ответ не идёт раньше вопроса, «как любишь?» не раньше того, о чём спрашивают). Хук не может быть обрывком из одного-двух слов или вопросом-реакцией («Что?», «Да?»). Каждый клип начинается фразой, которая понятна сама по себе (не «и вот», не «поэтому», не «плюс...» без того, к чему это прибавлено).

ШАГ 3. КЛИПЫ. Из лучших кандидатов собери ролик под цель. Клип это сплошной диапазон слов from..to одного исходника; клип начинается с начала предложения и кончается концом предложения (последнее слово клипа с точкой, вопросом или восклицанием); обрезанные куски «Плюс...», «и...», «потому что...» без главной части запрещены: код расширит такой клип до границ предложения или выкинет. Клип не короче 3 с. Клипы не пересекаются. Сумма ≈длин выбранных строк ≈ длина ролика.

ШАГ 4. ЧИСТКА ВНУТРИ КЛИПОВ (обязательно) → drop: диапазоны номеров слов, которые выкидываются внутри клипа.
- Сначала ищи в речи указания монтажёру: «ещё раз», «другой дубль», «заново», «вырежи», «это не надо», «стоп», «так, ещё раз». Всё, что они отменяют, выкинь вместе с самой командой.
- Если фраза или её начало сказаны дважды подряд («и что, и что делает...», «он держит, он держит...»), выкинь ПЕРВЫЙ раз, оставь последний полный. Из повторённой реплики бери последний законченный дубль.
- Внутри клипа вырезай только: слова-паразиты («ээ», «ну», «как бы», «короче», «то есть», «вот», «типа»), фальстарты, оборванные слова, первый из двух дублей и команды монтажёру. Лишнее содержание (отступление, вступление, которое оттягивает суть, повтор мысли другими словами) не вырезай через drop, а не бери в клип: подвинь from/to или раздели на два клипа.
- НЕ вырезай: числа, имена, содержательные слова, намеренный повтор для усиления («лучше, лучше и лучше»), историю, пример, вопрос вместе с ответом, паузу перед панчлайном. Код снимет вырезку, если в ней число или содержательные слова.
- Если вырезано больше 20% слов клипа, перепроверь: возможно, ты режешь смысл. Паузы сами по себе не вырезай: их сократит код.

ШАГ 5. ПАУЗЫ → hold: 1-3 слова на ролик, ПЕРЕД которыми нужна пауза-задержка (панчлайн, неожиданный вывод, эмоциональный ответ). Там пауза сохранится 0,6-0,9 с; остальные паузы код сократит сам.

ШАГ 6. ЗУМЫ → zoom: каждой части клипа (3-6 с) дай уровень:
- n (обычный, весь кадр): вступление, контекст, связки, оговорки, переходы;
- e (ближе): важный аргумент, риторический вопрос, контраст, нарастание;
- c (крупно): главный тезис, панчлайн, неожиданный вывод, эмоциональный пик.
Доли по времени примерно n 60%, e 30%, c 10% (c только на 1-2 настоящих панчлайна). Первый клип ролика n или e. Не больше двух частей подряд одного уровня. Часть не короче 3 с. zoom это список смен уровня внутри клипа: {"from": номер слова, с которого уровень начинается, "lvl": "n|e|c"}; первый элемент с from = from клипа.

ШАГ 7. fix: если слово в клипе распознано с ошибкой и правильное написание видно из этой же речи, из кадров (надписи) или из контекста, дай исправление: одно слово на одно (или на два, если распознаватель слил их). Лишний обрывок, который ничего не значит, убери пустой строкой "". Не исправляй по догадке.

Номера слов (from, to, drop, hold, zoom) бери строго из РЕЧИ: это числа перед двоеточием (всего слов ${nWords}). quote = первые 4-6 слов клипа ровно как в речи (без пометок ⟲ ~ и пауз): по нему проверяется, что номера не сдвинулись.

Ответ строго JSON, поля в этом порядке (сначала кандидаты и структура, потом клипы):
{"candidates":[{"from":N,"to":N,"hook":0-100,"standalone":0-100,"emotion":0-100,"value":0-100,"payoff":0-100,"score":0-100,"gist":"суть 5-8 слов"}],
 "structure":"совет|история|список|мнение|своя: ...",
 "clips":[{"from":N,"to":N,"beat":"ХУК|ПРОБЛЕМА|...","quote":"первые 4-6 слов","why":"3-6 слов","drop":[[N,N]],"zoom":[{"from":N,"lvl":"n|e|c"}]}],
 "hold":[N],
 "fix":{"N":"слово"},
 "title":"название ролика 2-4 слова",
 "burned":{"text":true|false,"where":"низ|верх|середина|по всему кадру|нет"}}
Клипы перечисли в том порядке, в каком они пойдут в ролике.
burned: по кадрам: есть ли в исходнике уже вшитые титры, подписи или графика поверх видео (смонтирован раньше) и где они стоят. Логотип канала или надпись на предмете в кадре не считаются.`;
}

// ===== проверка плана =====
const quoteToks = (q) => String(q || '').split(/\s+/).map(norm).filter(Boolean);
function matchAt(Wn, i, qt) { if (!qt.length) return 1; let ok = 0; const k = Math.min(qt.length, 6); for (let j = 0; j < k; j++) if (Wn[i + j] && Wn[i + j] == qt[j]) ok++; return ok / k; }

// связки, с которых не может начинаться самостоятельный клип
// (союзы «и», «но», «а» в начале рассказа допустимы: «И вот тут главное», «Но для черновика...»)
const CONNECT = new Set(['плюс', 'потому', 'поэтому', 'также', 'тоже', 'причём', 'причем', 'зато', 'чтобы', 'который', 'которая', 'которое', 'которые', 'либо']);
// конец предложения: знак препинания или пауза от 0,45 с (Whisper часто не ставит точек в сплошной речи)
// если распознаватель почти не ставил точек (меньше одной на 25 слов), границей считается пауза от 0,3 с
const PUN = new WeakMap(); const punOf = (W) => { if (!PUN.has(W)) PUN.set(W, W.filter((w) => /[.!?…]["»)]*$/.test(String(w.w))).length / Math.max(1, W.length)); return PUN.get(W); };
const sentEnd = (W, i) => i >= W.length - 1 || /[.!?…]["»)]*$/.test(String(W[i].w)) || W[i + 1].t0 - W[i].t1 >= (punOf(W) < 0.04 ? 0.28 : 0.45);
const sentStart = (W, i) => i <= 0 || sentEnd(W, i - 1);
// клип по границам предложений: [i0, i1] или null (выкинуть)
function sentenceBounds(W, i0, i1, ci, log) {
  const q = (i) => norm(W[i].w), o0 = i0, o1 = i1;
  // вопрос-реакция из 1-2 слов в начале («Что?», «Да?») не начинает клип
  for (let k = 0; k < 2 && i0 + k < i1; k++) if (/\?["»)]*$/.test(String(W[i0 + k].w)) && sentStart(W, i0) && i1 - (i0 + k) >= 3) { i0 = i0 + k + 1; break; }
  // начало: назад до начала предложения (до 15 слов), а висячая связка тянет и прошлое предложение (до 20 слов)
  if (!sentStart(W, i0)) { let j = i0; while (j > 0 && i0 - j < 15 && !sentStart(W, j)) j--; if (sentStart(W, j)) i0 = j; else { let f = i0; while (f < i1 && !sentStart(W, f)) f++; if (i1 - f < 2) { log.push(`клип ${ci}: нет начала предложения, отброшен`); return null; } i0 = f; } }
  if (CONNECT.has(q(i0)) && i0 > 0) { let j = i0 - 1; while (j > 0 && i0 - j < 20 && !sentStart(W, j)) j--; if (sentStart(W, j) && i0 - j <= 20) i0 = j; }
  // конец: вперёд до конца предложения (до 15 слов), иначе назад до последнего конца
  // конец: вперёд до конца предложения (до 25 слов), иначе назад до последнего конца; если назад теряется больше 40% клипа, конец остаётся (распознаватель не дал границ)
  if (!sentEnd(W, i1)) { let j = i1; while (j < W.length - 1 && j - i1 < 25 && !sentEnd(W, j)) j++; if (sentEnd(W, j)) i1 = j; else { let b = i1; while (b > i0 && !sentEnd(W, b)) b--; if (b - i0 >= 2 && (b - i0 + 1) >= 0.6 * (i1 - i0 + 1)) i1 = b; else log.push(`клип ${ci}: конец без границы предложения оставлен`); } }
  if (i0 != o0 || i1 != o1) log.push(`клип ${ci}: границы по предложениям ${o0}-${o1} → ${i0}-${i1}`);
  return [i0, i1];
}
export function validatePlan(plan, ctx) {
  const {G, words, log} = ctx, n = G.length;
  const at = (x) => { const k = Math.round(+x); return isFinite(k) && k >= 0 && k < n ? G[k] : null; };
  const Wn = {}; Object.keys(words).forEach((v) => { Wn[v] = words[v].map((w) => norm(w.w)); });
  // кандидаты: баллы пересчитываем по формуле
  const cands = (plan.candidates || []).map((c) => { const a = at(c.from), b = at(c.to); if (!a || !b || a.v != b.v || b.i < a.i) return null;
    const f = (k) => clamp(+c[k] || 0, 0, 100), sc = 0.3 * f('hook') + 0.25 * f('standalone') + 0.2 * f('emotion') + 0.15 * f('value') + 0.1 * f('payoff');
    const has = ['hook', 'standalone', 'emotion', 'value', 'payoff'].some((k) => c[k] != null);
    return {v: a.v, i0: a.i, i1: b.i, score: Math.round(has ? sc : clamp(+c.score || 0, 0, 100)), gist: String(c.gist || ''), from: +c.from, to: +c.to, hook: f('hook'), standalone: f('standalone'), emotion: f('emotion'), value: f('value'), payoff: f('payoff')}; }).filter(Boolean);
  const used = {}; const clips = [];
  (plan.clips || []).forEach((c, ci) => {
    let a = at(c.from), b = at(c.to);
    if (!a) { log.push(`клип ${ci}: номер from ${c.from} вне речи, отброшен`); return; }
    if (!b || b.v != a.v) { const W = words[a.v]; b = {v: a.v, i: Math.min(W.length - 1, a.i + 40)}; if (at(c.to) && at(c.to).v != a.v) b = {v: a.v, i: W.length - 1}; log.push(`клип ${ci}: to поправлен`); }
    let i0 = a.i, i1 = b.i; const v = a.v, W = words[v];
    if (i1 < i0) [i0, i1] = [i1, i0];
    // цитата против слов: ловим сдвиг номеров
    const qt = quoteToks(c.quote);
    if (qt.length) {
      const m0 = matchAt(Wn[v], i0, qt);
      if (m0 < 0.75) {
        let best = null; for (let d = -60; d <= 60; d++) { const j = i0 + d; if (j < 0 || j >= W.length) continue; const m = matchAt(Wn[v], j, qt); if (m >= 0.75 && (!best || m > best.m || (m == best.m && Math.abs(d) < Math.abs(best.d)))) best = {d, m}; }
        if (best) { log.push(`клип ${ci}: цитата «${c.quote}» найдена со сдвигом ${best.d}, диапазон сдвинут`); i0 += best.d; i1 = clamp(i1 + best.d, i0, W.length - 1); }
        else log.push(`клип ${ci}: цитата «${c.quote}» не совпала (совпало ${Math.round(m0 * 100)}%), номера оставлены`);
      }
    }
    // границы предложений: клип от начала до конца предложения; висячее начало («Плюс», «и», «потому что») тянет за собой прошлое предложение
    const qd = i0 - a.i; { const r = sentenceBounds(W, i0, i1, ci, log); if (!r) return; [i0, i1] = r; }
    // пересечения с уже взятыми клипами
    const u = used[v] || (used[v] = new Set());
    const free = []; for (let i = i0; i <= i1; i++) if (!u.has(i)) free.push(i);
    if (free.length < i1 - i0 + 1) { let r = [], best = []; free.forEach((i) => { if (r.length && i != r[r.length - 1] + 1) r = []; r.push(i); if (r.length > best.length) best = r.slice(); }); if (best.length < 3) { log.push(`клип ${ci}: целиком пересекается с другим, отброшен`); return; } log.push(`клип ${ci}: пересечение обрезано`); i0 = best[0]; i1 = best[best.length - 1]; }
    // вырезки внутри клипа
    const drop = new Set(); const d0 = qd; // если диапазон сдвинут, вырезки сдвигаем так же
    (Array.isArray(c.drop) ? c.drop : []).forEach((r) => { const rr = Array.isArray(r) ? r : [r, r], x = at(rr[0]), y = at(rr[1] ?? rr[0]); if (!x || !y || x.v != v) return; for (let i = Math.min(x.i, y.i) + d0; i <= Math.max(x.i, y.i) + d0; i++) if (i >= i0 && i <= i1) drop.add(i); });
    // страховка: повтор двух и больше слов подряд, который модель оставила, вырезаем первый раз
    let auto = 0;
    for (let i = i0; i <= i1; i++) { const k = W[i].rep; if (k >= 2 && (i == i0 || W[i - 1].rep != k) && i + k + 2 <= i1) { let free = true; for (let q = i + k; q < i + k + 3; q++) if (drop.has(q)) free = false; if (free) { for (let q = i; q < i + k; q++) drop.add(q); auto += k; } i += k - 1; } }
    if (auto) log.push(`клип ${ci}: код вырезал повтор (${auto} сл.)`);
    // внутри клипа можно убирать только паразиты, фальстарты, оборванные слова, настоящие дубли и команды монтажёру;
    // числа и содержательные слова защищены (кроме дубля)
    if (drop.size) {
      const runs = []; [...drop].sort((x, y) => x - y).forEach((i) => { const r = runs[runs.length - 1]; if (r && i == r[1] + 1) r[1] = i; else runs.push([i, i]); });
      for (const [x, y] of runs) {
        const ws = W.slice(x, y + 1), toks = ws.map((w) => norm(w.w));
        const isNum = (w) => /\d/.test(w.w) || /^(ноль|один|одна|два|две|три|четыр|пят|шест|сем|восем|девят|десят|сто|двести|тысяч|миллион|полтор|половин)/.test(norm(w.w));
        const later = Wn[v].slice(y + 1, Math.min(i1 + 1, y + 26));
        const dupLike = toks.length >= 1 && toks.filter((t) => t.length > 1 && later.includes(t)).length >= Math.max(1, Math.ceil(toks.length * 0.6));
        const cmd = /(ещё|еще) раз|заново|другой дубль|вырежи|стоп|не надо|сначала/.test(toks.join(' '));
        const junk = ws.every((w) => w.fil || w.cut || w.rep);
        const ok = cmd || ws.every((w) => w.rep) || (!ws.some(isNum) && (junk || dupLike));
        if (!ok) { for (let i = x; i <= y; i++) drop.delete(i); log.push(`клип ${ci}: вырезка «${ws.map((w) => w.w).join(' ')}» снята: это не паразит, не фальстарт и не дубль${ws.some(isNum) ? ' (есть число)' : ''}`); }
      }
    }
    if (drop.size > (i1 - i0 + 1) * 0.6) { log.push(`клип ${ci}: вырезок ${drop.size} из ${i1 - i0 + 1} слов, это похоже на ошибку: вырезки сняты`); drop.clear(); }
    if (drop.size >= i1 - i0 + 1) { log.push(`клип ${ci}: пустой, отброшен`); return; }
    for (let i = i0; i <= i1; i++) u.add(i);
    // оценка клипа: лучший пересекающийся кандидат
    let score = +c.score || 0; cands.forEach((k) => { if (k.v == v && k.i0 <= i1 && k.i1 >= i0) score = Math.max(score, k.score); });
    const zoom = (Array.isArray(c.zoom) ? c.zoom : []).map((z) => { const x = at(z.from); return x && x.v == v ? {i: clamp(x.i + d0, i0, i1), lvl: /^[nec]$/.test(z.lvl) ? z.lvl : 'n'} : null; }).filter(Boolean).sort((p, q) => p.i - q.i);
    clips.push({v, i0, i1, drop, beat: String(c.beat || ''), quote: String(c.quote || ''), why: String(c.why || ''), score: Math.round(score), zoom, src: ci});
  });
  // порядок: хронологический; первым может стоять только настоящий хук (не обрывок, не связка, не вопрос-реакция)
  if (clips.length > 1) { const first = clips[0], chrono = clips.slice().sort((x, y) => x.v - y.v || x.i0 - y.i0);
    const W = words[first.v], n0 = first.i1 - first.i0 + 1 - first.drop.size, w0 = norm(W[first.i0].w);
    const okHook = n0 >= 4 && !CONNECT.has(w0) && first === chrono[0] ? true : n0 >= 4 && !CONNECT.has(w0);
    const order = okHook ? [first, ...chrono.filter((c) => c !== first)] : chrono;
    if (order.some((c, k) => c !== clips[k])) { log.push('порядок клипов: ' + (okHook ? 'хук первым, остальные по времени' : 'по времени (первый клип не годится в хук)')); clips.splice(0, clips.length, ...order); } }
  const hold = new Set((Array.isArray(plan.hold) ? plan.hold : []).map((x) => { const p = at(x && x.w != null ? x.w : x); return p ? p.v + ':' + p.i : null; }).filter(Boolean));
  const fix = {}; for (const [k, val] of Object.entries(plan.fix || {})) { const p = at(String(k).replace(/^v?\d*:/, '')); if (p) fix[p.v + ':' + p.i] = String(val); }
  const bt = plan.burned && typeof plan.burned == 'object' ? plan.burned : null, bw = bt ? String(bt.where || '').toLowerCase() : '';
  const burned = bt && (bt.text === true || bt.text === 'true' || bt.text === 'да') ? {on: true, where: /всему|везде/.test(bw) ? ['top', 'middle', 'bottom'] : [/низ/.test(bw) && 'bottom', /верх/.test(bw) && 'top', /серед|центр/.test(bw) && 'middle'].filter(Boolean)} : {on: false, where: []};
  if (burned.on && !burned.where.length) burned.where = ['bottom'];
  return {cands, clips, hold, fix, burned, structure: String(plan.structure || ''), title: String(plan.title || '')};
}

// куски всех клипов
function assemble(clips, ctx) {
  const {words, envs, durs, hold} = ctx; let scenes = [], removed = [];
  clips.forEach((c, ci) => {
    const W = words[c.v], h = new Set(); for (let i = c.i0; i <= c.i1; i++) if (hold.has(c.v + ':' + i)) h.add(i);
    const r = buildClip(W, envs[c.v], {v: c.v, i0: c.i0, i1: c.i1, drop: c.drop, hold: h, gid: 'ai' + ci}, durs[c.v]);
    c.len = r.len; c.k0 = scenes.length;
    // уровень зума куска по слову, с которого он начинается
    // смена уровня зума внутри сплошного куска: делим кусок в тихой точке перед словом (звук непрерывный, без фейда),
    // зум меняется резко на склейке-«подтолкни» (punch-in), как у монтажёров
    const lvlAt = (i) => { let l = 'n'; (c.zoom || []).forEach((z) => { if (z.i <= i) l = z.lvl; }); return l; };
    const ps = [];
    r.pieces.forEach((p) => {
      let cur = {...p, zl: lvlAt(p.w0), ci};
      for (const z of c.zoom || []) {
        if (z.i <= cur.w0 || z.i > p.w1 || z.lvl == cur.zl || c.drop.has(z.i)) continue;
        const A = W[z.i - 1], B = W[z.i]; const t = Math.round(quietest(envs[c.v], Math.max(cur.s + 0.3, A.t1 - 0.02), Math.min(p.e - 0.3, B.t0 + 0.02)) * 1000) / 1000;
        if (!(t > cur.s + 0.5 && t < p.e - 0.5)) continue;
        ps.push({...cur, e: t, e0: t, w1: z.i - 1}); cur = {...cur, s: t, s0: t, w0: z.i, zl: z.lvl};
      }
      ps.push(cur);
    });
    r.pieces = ps; c.n = ps.length;
    scenes.push(...r.pieces); removed.push(...r.removed.map((x) => ({...x, ci})));
  });
  return {scenes, removed, len: scenes.reduce((a, p) => a + p.e - p.s, 0)};
}

function lenOk(len, target, total) { if (target) return Math.abs(len - target) <= target * 0.1; const ar = autoRange(total); return len <= ar.hi * 1.05; }

function fixPrompt({len, target, total, clips, cands, ctx}) {
  const ar = autoRange(total), {G, bases} = ctx, num = (v, i) => bases[v] + i;
  const goal = target ? `${target} с (допуск ${Math.round(target * 0.9)}-${Math.round(target * 1.1)} с)` : `не длиннее ${ar.hi} с`;
  const cl = clips.map((c, k) => `${k + 1}. ${num(c.v, c.i0)}-${num(c.v, c.i1)} ${c.beat} балл ${c.score} длина ${c.len.toFixed(1)} с: «${c.quote}» (${c.why})`).join('\n');
  const free = cands.filter((k) => !clips.some((c) => c.v == k.v && c.i0 <= k.i1 && c.i1 >= k.i0)).map((k) => `${num(k.v, k.i0)}-${num(k.v, k.i1)} балл ${k.score} длина ${k.len.toFixed(1)} с: ${k.gist}`).join('\n');
  return `Ты монтажёр. Твой план собран кодом, фактическая длина ролика вышла ${len.toFixed(1)} с, а нужно ${goal}.
Клипы в порядке ролика (длины посчитаны кодом после чистки пауз и вырезок, им можно верить):
${cl}
${free ? 'Неиспользованные кандидаты:\n' + free + '\n' : ''}
Поправь список клипов, чтобы попасть в цель. ${len > (target || ar.hi) ? 'Сначала выкидывай клипы с низким баллом и повторяющие другие, потом укорачивай хвосты и вставные отступления (меняя from/to или добавляя drop). Хук (первый клип) и концовку не трогай.' : 'Добавь сильные неиспользованные кандидаты или верни выкинутые куски мысли. Хук и концовку оставь на местах.'}
Номера слов те же, что в речи выше. Ответ строго JSON: {"clips":[{"from":N,"to":N,"beat":"...","quote":"первые 4-6 слов","why":"...","drop":[[N,N]],"zoom":[{"from":N,"lvl":"n|e|c"}]}]}`;
}

// ===== вызов 2: оформление (пока титры). Расширяется частями: hook_title, inserts, sfx_mood и т. п. =====
const ENERGY = {lime: 'лайм', orloff: 'орлов', blog: 'энергичный', kara: 'энергичный', hormozi: 'энергичный', punch: 'энергичный', plate: 'разговорный', podcast: 'разговорный', marker: 'разговорный', mix: 'разговорный', cinema: 'спокойный', minimal: 'спокойный'};
const GROUP = {'лайм': [2, 4], 'орлов': [1, 3], 'энергичный': [2, 3], 'разговорный': [3, 5], 'спокойный': [4, 6]};
export const DESIGN_PARTS = {
  caps: {
    prompt: ({styleId, design}) => {
      if (design) return `ТИТРЫ. Раздели все слова ролика на фразы титров по смыслу: в первые 3 с по 1-3 слова, дальше по 2-4 (в стиле orloff по 1-3). Фраза кончается на конце предложения, на паузе ‖‖ или на запятой (если в ней уже 2 слова). Не разрывай предлог и слово, число и единицу, имя и фамилию; не кончай фразу предлогом, союзом или частицей («в», «на», «и», «не», «что»). Не дели быструю речь без паузы посередине мысли.
key (акцент) ставь на одно слово (максимум два подряд, если это одно понятие: «пять тысяч», «нейросеть Claude»), и только если это: число или сумма, имя, бренд, название, слово-поворот мысли («но», «наоборот», «бесплатно», «никогда»), эмоциональное слово, на которое падает ударение. Не чаще чем в каждой третьей фразе. В стиле lime фраза с key показывается в два уровня: остальные слова мелко сверху, key крупно заглавными, поэтому key только на действительно главном слове.`;
      const auto = styleId == 'auto', cls = auto ? null : ENERGY[styleId] || 'разговорный';
      const styles = TSTYLES.map((s) => `${s.id} (${s.n}, ${ENERGY[s.id] || 'разговорный'})`).join(', ');
      return `ТИТРЫ.${auto ? ` Сначала выбери стиль титров под тон ролика, один из: ${styles}.` : ` Стиль задан: ${styleId} (${cls}).`}
Раздели все слова ролика на фразы титров по смыслу: в энергичном стиле 2-3 слова, в разговорном 3-5, в спокойном 4-6. Фраза кончается на конце предложения, на паузе ‖‖ или на запятой (если в ней уже 2 слова). Не разрывай предлог и слово, число и единицу, имя и фамилию; не кончай фразу предлогом, союзом или частицей («в», «на», «и», «не», «что»). Не дели быструю речь без паузы посередине мысли.
key (акцент) ставь на одно слово (максимум два подряд, если это одно понятие: «пять тысяч», «нейросеть Claude»), и только если это: число или сумма, имя, бренд, название, слово-поворот мысли («но», «наоборот», «бесплатно», «никогда»), эмоциональное слово, на которое падает ударение. Не чаще чем в каждой второй-третьей фразе. Не ставь key на служебные слова.${styleId == 'blog' || auto ? ' Для стиля blog примерно каждая 3-я фраза акцентная: ключевые слова идут огромными буквами, остальные слова этой фразы мелко; если после ключевых слов призыв (подписка, «в комментариях», название сервиса), поставь фразе "pill":"blue".' : ''}`;
    },
    schema: ({styleId, design}) => (styleId == 'auto' && !design ? '"style":"id",\n ' : '') + '"caps":[{"from":N,"to":N,"key":[N] или null}]',
  },
  // оформление 2b: правки слов, стиль, хук-заголовок, вставки по смыслу, настроение звуков
  fix: {
    prompt: () => `ПРАВКИ СЛОВ (обязательно, по всем словам подряд). Речь распознана автоматически (Whisper), в ней есть ошибки: неверные окончания и род («я бы кидала» вместо «я выкидывал»), искажённые и выдуманные слова («закомпляет», «в Мансте», «Заказатель»), слитые или разорванные слова («наконец -то», «2 ,5»), искажённые названия. Пройди каждое слово итогового текста по порядку и проверь, что фраза по-русски осмысленна. Каждое искажённое или бессмысленное слово исправь по контексту и смыслу фразы (что человек сказал на самом деле): одно слово на одно, время не меняется; можно слить два соседних слова (правильное написание в первое, второму ""), лишний обрывок убери "". Бессмысленное слово как есть оставлять нельзя. Числа и пунктуацию приведи к виду для экрана: «2,5», «480p», «10 000», «наконец-то». Имена собственные и названия сервисов исправляй, если они ясны из контекста, кадров или общего знания.
doubt: номера слов, которые и после правки остаются сомнительными (смысл восстановить нельзя). Обычно пусто. Код уберёт такие слова из титров.`,
    schema: () => '"fix":{"N":"слово"},\n "doubt":[N]',
  },
  look: {
    prompt: () => `СТИЛЬ ОФОРМЛЕНИЯ (один на ролик, общий для титров, заголовков и вставок). Выбери по материалу и тону: ${Object.values(DSTYLES).map((x) => x.id + ': ' + x.d).join('; ')}.
ХУК-ЗАГОЛОВОК на первые 2-3 с, вверху кадра: обещание ролика или вопрос, на который он ответит. Не повторяет первые слова речи, дополняет их. l1 жирная строка 1-4 слова, l2 курсивная строка 1-3 слова (или пусто). Без кликбейта, которого ролик не выполняет, без точки.
ЗВУК: mood «мягко» (по умолчанию), «энергично» (быстрый блогерский ролик) или «без звуков». Звуки ставит код только на появление вставок.
progress: true, если ролик длиннее 25 с и это обучающий или списочный ролик (тонкая полоса прогресса сверху).`,
    schema: () => '"style":"' + Object.keys(DSTYLES).join('|') + '",\n "title":{"l1":"...","l2":"..."},\n "mood":"мягко|энергично|без звуков",\n "progress":true|false',
  },
  inserts: {
    prompt: ({len}) => `ВСТАВКИ (графика по смыслу). Ты моушн-дизайнер рилсов. Вставка это крупная иллюстрация ровно того, что сказано (около 80% ширины кадра, как UI-иллюстрации у хороших блогеров): число становится счётчиком, перечисление чеклистом, где пункты появляются по одному на своих словах, изменение величины ползунком, разговор о звуке волной, противопоставление зачёркиванием, сравнение двумя колонками. Она показывает то, чего не передают слова титров. Одна идея = одна вставка. Плотность: примерно одна вставка на 5-8 с ролика (для ${len.toFixed(0)} с это около ${Math.max(1, Math.round(len / 7))}), что-то меняется на экране каждые 2-4 с, но без перегруза. Типы и поля:
${Object.entries(INSERTS).map(([k, x]) => `- ${k}: ${x.n}. Когда: ${x.when}. Поля: ${x.f}`).join('\n')}
Правила:
- at: номер якорного слова, которое называет то, что показано (вставка появится за 0,3 с до него). Числа, имена и результаты только из речи: если число не прозвучало, вставки с ним нет.
- d: сколько секунд держать (2-5; чеклист и список держатся, пока идёт перечисление; пауза до 2,5).
- Текст вставки дополняет речь, а не повторяет её дословно, и короткий (влезает в 1 строку).
- На панчлайн, шутку и эмоциональное признание вставку не ставь: там лицо. Не ставь вставку туда, где человек сам показывает предмет или экран (видно по кадрам).
- Если в кадре уже есть свои надписи или графика (исходник смонтирован раньше), не дублируй их и ставь вставки реже, лучше на кадры с говорящим без надписей.
- pause не чаще раза на 20 с, не в первые 2 с, никогда две подряд. section только если в ролике есть пункты или части.
- zone: "auto" (код сам поставит рядом с лицом, не закрывая его), "top" (над головой) или "mid" (на груди, титры на это время прячутся). hide: true, если вставка несёт те же слова, что титры в этот момент.
- Вставки не пересекаются по времени и не повторяют друг друга по типу подряд без причины.
Перед ответом проверь: хук понятен без звука; каждая вставка стоит на слове, которое её называет; все числа и имена на экране прозвучали; две новые вещи не появляются одновременно.`,
    schema: () => '"inserts":[{"type":"' + Object.keys(INSERTS).join('|') + '","at":N,"d":3,"zone":"auto","hide":false, ...поля типа}]',
  },
  omni: {
    prompt: () => 'СТИЛИЗАЦИЯ. Для 1-3 кусков по 3-10 с, где это усилит смысл, придумай короткую задачу на английском для нейросети видео: какой эффект или стиль наложить на кадр, исходя из сказанного (не меняя людей и их движения, без текста в кадре). Укажи номер первого слова куска.',
    schema: () => '"omni":[{"at":N,"prompt":"english task"}]',
  },
};
function designPrompt({final, parts, styleId, len, sheet}) {
  const design = parts.includes('inserts');
  const lines = []; let line = [], t0 = 0;
  const push = () => { if (line.length) lines.push(`${final[line[0]].T.toFixed(1)}с: ` + line.map((j) => (j + 1) + ':' + final[j].w + (final[j].gap >= 0.25 ? ' ‖' + final[j].gap.toFixed(1) + '‖' : '')).join(' ')); line = []; };
  final.forEach((w, j) => { if (line.length && (w.newClip || line.length >= 12 || /[.!?…]["»]*$/.test(final[j - 1].w))) push(); line.push(j); });
  push();
  return `Ты моушн-дизайнер и редактор титров. Ролик уже смонтирован, его длина ${len.toFixed(1)} с. Речь готового ролика (время от начала ролика; номер:слово; ‖x‖ пауза после слова в секундах):
${lines.join('\n')}

${sheet ? `КАДРЫ ГОТОВОГО РОЛИКА: ${sheet} лист(а), под каждым кадром время в ролике, номер первого слова и слова в этот момент (зум кусков на кадрах не показан). По ним видно крупность плана, где лицо, что человек показывает.\n\n` : ''}${parts.map((p) => DESIGN_PARTS[p].prompt({styleId, design, len})).join('\n\n')}

Номера слов только из речи выше (1-${final.length}). Ответ строго JSON, поля в этом порядке:
{${parts.map((p) => DESIGN_PARTS[p].schema({styleId, design})).join(',\n ')}}`;
}

// титры из ответа (или кодом, если ответа нет) с правилами Б1: длина фразы, паузы, висячие предлоги
const HANG = new Set(['в', 'во', 'на', 'и', 'а', 'но', 'не', 'ни', 'что', 'с', 'со', 'к', 'ко', 'по', 'о', 'об', 'от', 'до', 'за', 'из', 'у', 'для', 'как', 'это', 'то', 'чтобы', 'или', 'при', 'без', 'над', 'под', 'про']);
function capGroups(final, raw, styleId) {
  const cls = ENERGY[styleId] || 'разговорный', [mn, mx] = GROUP[cls], N = final.length;
  let groups = [];
  if (raw && raw.length) {
    const cov = new Array(N).fill(-1);
    raw.forEach((c, gi) => { const a = Math.round(+c.from) - 1, b = Math.round(+c.to) - 1; if (!(a >= 0 && b >= a && b < N)) return; for (let j = a; j <= b; j++) if (cov[j] < 0) cov[j] = gi; });
    let cur = null; for (let j = 0; j < N; j++) { const g = cov[j]; if (!cur || g != cur.g || g < 0 && cur.n >= mx) { cur = {g, a: j, b: j, n: 1, key: [], pill: g >= 0 && raw[g].pill == 'blue'}; groups.push(cur); } else { cur.b = j; cur.n++; } }
    groups.forEach((G) => { const c = raw[G.g]; if (c && c.key) [].concat(c.key).map((x) => Math.round(+x) - 1).filter((x) => x >= G.a && x <= G.b).slice(0, 2).forEach((x) => G.key.push(x)); });
  } else {
    let cur = null; for (let j = 0; j < N; j++) { const p = final[j - 1]; if (!cur || cur.n >= mx || p.gap >= 0.3 || final[j].newClip || /[.!?…]["»]*$/.test(p.w) || (/[,;:]$/.test(p.w) && cur.n >= 2)) { cur = {a: j, b: j, n: 1, key: []}; groups.push(cur); } else { cur.b = j; cur.n++; } }
  }
  // страховка: разрыв на смене клипа/порядка, слишком длинные режем, висячий предлог переносим, короткие (<0,35 с) склеиваем
  const out = [];
  for (const G of groups) { let a = G.a; for (let j = G.a + 1; j <= G.b + 1; j++) { const brk = j > G.b || final[j].newClip || (j - a) >= mx + 1 || final[j - 1].gap >= 0.6; if (brk) { out.push({...G, a, b: j - 1, key: G.key.filter((x) => x >= a && x <= j - 1)}); a = j; } } }
  for (let k = 0; k < out.length - 1; k++) { const G = out[k], H = out[k + 1]; if (G.b > G.a && HANG.has(norm(final[G.b].w)) && !final[H.a].newClip && H.b - H.a + 1 < mx + 1) { G.b--; H.a--; G.key = G.key.filter((x) => x <= G.b); } }
  for (let k = 0; k < out.length - 1; k++) { const G = out[k], H = out[k + 1]; const d = final[G.b].T1 - final[G.a].T; if (d < 0.35 && !final[H.a].newClip && (G.b - G.a + 1) < mx + 1 && H.b >= H.a) { G.b++; H.a++; G.key = G.key.concat(H.key.filter((x) => x < H.a)); if (H.a > H.b) { out.splice(k + 1, 1); k--; } } }
  return out.filter((G) => G.b >= G.a);
}

// где ставить титры, чтобы не закрыть лицо (top в процентах кадра). face: [x0,y0,x1,y1] в процентах кадра ролика (измерено детектором)
// полоса для текста 12-79% высоты (ниже интерфейс Reels/TikTok); на горизонтальном кадре можно ниже
export function capTop(face, one, land) {
  const H = one ? 16 : 13, maxTop = (land ? 86 : 79) - H, base = one ? 54 : Math.min(63, maxTop);
  if (!face || face.length != 4) return base;
  const [, y0, , y1] = face.map((x) => clamp(+x || 0, 0, 100));
  const ov = (t) => Math.max(0, Math.min(t + H, y1) - Math.max(t, y0));
  if (!ov(base)) return base;
  const below = Math.max(12, y1 + 3); if (below <= maxTop) return Math.round(below);
  const above = y0 - H - 3; if (above >= 12) return Math.round(above);
  let best = maxTop, bo = ov(maxTop); for (let t = 12; t <= maxTop; t++) if (ov(t) < bo) { bo = ov(t); best = t; }
  return best;
}

// рамка лица из кадра исходника в кадр ролика (object-fit: cover)
function toOut(box, sw, sh, ow, oh) {
  if (!box) return null; const sc = Math.max(ow / sw, oh / sh), dw = sw * sc, dh = sh * sc, ox = (ow - dw) / 2, oy = (oh - dh) / 2;
  const c = (x) => Math.round(clamp(x, 0, 1) * 1000) / 1000;
  return [c((box[0] * dw + ox) / ow), c((box[1] * dh + oy) / oh), c((box[2] * dw + ox) / ow), c((box[3] * dh + oy) / oh)];
}

// ===== главный вход =====
// лист кадров готового ролика для вызова 2: до 12 кадров на лист, под кадром время в ролике и слова
async function finalSheets(vids, scenes, final) {
  const len = scenes.reduce((a, p) => a + p.e - p.s, 0), n = clamp(Math.round(len / 2.2), 6, 24), out = [];
  const pts = []; for (let k = 0; k < n; k++) { const T = (k + 0.5) * len / n; let o = 0; for (const p of scenes) { if (T < o + p.e - p.s) { pts.push({T, v: p.v, t: p.s + (T - o)}); break; } o += p.e - p.s; } }
  const land = (vids[0].vw || 0) > (vids[0].vh || 0), cw = land ? 320 : 180, ch = land ? 180 : 320, band = 36, cols = land ? 3 : 4, per = 12;
  const cvs = {};
  for (let v = 0; v < vids.length; v++) { const my = pts.filter((x) => x.v == v); if (!my.length) continue;
    try { const input = new Input({source: new BlobSource(await (await fetch(vids[v].url)).blob()), formats: ALL_FORMATS}); const trk = await input.getPrimaryVideoTrack(); if (!trk) continue;
      const sink = new CanvasSink(trk, {width: cw, height: ch, fit: 'cover', poolSize: 2}); const ts = my.map((x) => r2(x.t)); let i = 0;
      for await (const fr of sink.canvasesAtTimestamps(ts)) { const x = my[i++]; if (fr) { const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.getContext('2d').drawImage(fr.canvas, 0, 0); cvs[x.T] = c; } } } catch (e) { console.warn('finalSheets', e); } }
  for (let s0 = 0; s0 < pts.length; s0 += per) {
    const part = pts.slice(s0, s0 + per), rows = Math.ceil(part.length / cols), sh = document.createElement('canvas'); sh.width = cw * cols; sh.height = (ch + band) * rows; const g = sh.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, sh.width, sh.height);
    part.forEach((x, k) => { const X = (k % cols) * cw, Y = Math.floor(k / cols) * (ch + band); if (cvs[x.T]) g.drawImage(cvs[x.T], X, Y);
      let j = final.findIndex((w) => w.T1 >= x.T - 0.6); if (j < 0) j = final.length - 1; const ws = final.slice(Math.max(0, j), j + 3);
      g.fillStyle = '#111'; g.fillRect(X, Y + ch, cw, band); g.font = 'bold 14px sans-serif'; g.fillStyle = '#FFE14D'; g.fillText(x.T.toFixed(1) + 'с', X + 4, Y + ch + 15);
      g.font = '13px sans-serif'; g.fillStyle = '#fff'; let t = ws.length ? (j + 1) + ': ' + ws.map((w) => w.w).join(' ') : ''; while (t.length > 4 && g.measureText(t).width > cw - 8) t = t.slice(0, -2); g.fillText(t, X + 4, Y + ch + 31);
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.strokeRect(X + 0.5, Y + 0.5, cw - 1, ch + band - 1); });
    out.push(await new Promise((r) => sh.toBlob(r, 'image/jpeg', 0.72)));
  }
  return out;
}
// ответ вызова 2 → оформление: вставки привязаны к словам исходника (v, i), как титры; правки, не прошедшие проверку, отбрасываются
function designFrom(dz, final, log) {
  const at = (n) => { const w = final[Math.round(+n) - 1]; return w ? {v: w.v, i: w.i, j: Math.round(+n) - 1} : null; };
  const style = DSTYLES[dz.style] ? dz.style : 'lime', ins = [];
  const NUMW = /^(ноль|один|одна|одну|два|две|три|четыр|пят|шест|сем|восем|девят|десят|двадцат|тридцат|сорок|пятьдесят|сто|двести|триста|тысяч|миллион|миллиард|полтор|половин|раз|дважды|трижды)/;
  (Array.isArray(dz.inserts) ? dz.inserts : []).forEach((x, k) => {
    if (!x || !INSERTS[x.type]) { log.push(`вставка ${k}: неизвестный тип ${x && x.type}`); return; }
    const a = at(x.at); if (!a) { log.push(`вставка ${k} (${x.type}): номер слова ${x.at} вне речи`); return; }
    const data = {}; for (const [f, val] of Object.entries(x)) if (!['type', 'at', 'd', 'zone', 'hide', 'sfx', 'items', 'at_b'].includes(f)) data[f] = val;
    if (Array.isArray(x.items)) data.items = x.items.slice(0, 5).map((y) => { const b = at(y && y.at); return {t: String((y && y.t) || '').slice(0, 30), v: b ? b.v : null, i: b ? b.i : null, n: y && y.v != null ? +y.v || 0 : null}; }).filter((y) => y.t);
    const b = at(x.at_b); if (b) { data.vb = b.v; data.ib = b.i; }
    // число на экране должно прозвучать рядом (±8 слов)
    if (x.type == 'num') { const dg = String(data.value || '').replace(/\D/g, ''), near = final.slice(Math.max(0, a.j - 8), a.j + 9); const nd = near.map((w) => String(w.w).replace(/\D/g, '')).join(' ');
      if (!(dg && nd.includes(dg[0])) && !near.some((w) => NUMW.test(norm(w.w)))) { log.push(`вставка ${k} (num ${data.value}): число не найдено в речи рядом, убрана`); return; } }
    ins.push({type: x.type, v: a.v, i: a.i, d: clamp(+x.d || 3, 1.5, 8), zone: ['top', 'mid', 'side', 'low'].includes(x.zone) ? x.zone : 'auto', hide: !!x.hide, ...(x.sfx === false ? {sfx: false} : {}), data});
  });
  const t = dz.title && dz.title.l1 ? {l1: String(dz.title.l1).slice(0, 40), l2: String(dz.title.l2 || '').slice(0, 40)} : null;
  return {style, title: t, inserts: ins, mood: ['мягко', 'энергично', 'без звуков'].includes(dz.mood) ? dz.mood : 'мягко', progress: !!dz.progress};
}

// ===== наложения и вырезки =====
function fixOverlaps(scenes, envs) {
  let n = 0; const byV = {};
  scenes.forEach((p, k) => (byV[p.v] = byV[p.v] || []).push(k));
  for (const ks of Object.values(byV)) { const ord = ks.slice().sort((a, b) => scenes[a].s - scenes[b].s);
    for (let j = 1; j < ord.length; j++) { const A = scenes[ord[j - 1]], B = scenes[ord[j]]; if (B.s >= A.e - 0.001) continue;
      if (B.e <= A.e) { B.s = B.e = A.e; n++; continue; } // целиком внутри: кусок пустеет
      const t = Math.round(quietest(envs[A.v], Math.max(A.s + 0.05, B.s), Math.min(A.e, B.e - 0.05)) * 1000) / 1000; A.e = Math.max(A.s + 0.05, t); B.s = A.e; n++; } }
  for (let k = scenes.length - 1; k >= 0; k--) if (scenes[k].e - scenes[k].s < 0.04) scenes.splice(k, 1);
  return n;
}
// пересечение кусков одного исходника (проверка): [{v, a, b}]
export function overlapsOf(scenes) { const out = []; for (let i = 0; i < scenes.length; i++) for (let j = i + 1; j < scenes.length; j++) { const A = scenes[i], B = scenes[j]; if (A.v != B.v) continue; const a = Math.max(A.s, B.s), b = Math.min(A.e, B.e); if (b - a > 0.005) out.push({v: A.v, a, b}); } return out; }
function removedAll(scenes, words, durs, inClip, P) {
  const out = (inClip || []).filter((x) => x.e - x.s > 0.02).map((x) => ({...x}));
  const covered = (v, a, b) => out.some((x) => x.v == v && x.s < b - 0.01 && x.e > a + 0.01);
  for (const v of Object.keys(words).map(Number)) { const W = words[v] || [], segs = scenes.filter((p) => p.v == v).map((p) => [p.s, p.e]).sort((a, b) => a[0] - b[0]);
    const gaps = []; let t = 0; for (const [a, b] of segs) { if (a - t > 0.05) gaps.push([t, a]); t = Math.max(t, b); } if ((durs[v] || 0) - t > 0.05) gaps.push([t, durs[v]]);
    for (const [a, b] of gaps) { if (covered(v, a, b)) continue; const ws = W.filter((w) => w.t0 >= a - 0.02 && w.t1 <= b + 0.02);
      if (!ws.length) { if (b - a >= 0.15) out.push({v, s: a, e: b, kind: 'pause', words: []}); continue; }
      const kind = ws.every((w) => w.fil) ? 'filler' : ws.some((w) => w.rep) ? 'dup' : ws.some((w) => w.cut) && ws.length <= 3 ? 'false-start' : ws.length >= 4 ? 'weak-clip' : 'drop';
      out.push({v, s: a, e: b, kind, words: ws.map((w) => w.w).slice(0, 40)}); } }
  return out.sort((x, y) => x.v - y.v || x.s - y.s);
}

// ===== критик (третий вызов, необязательный) =====
// лист: по кадру на вставку (середина входа + 0,6 с), видео со сдвигом сплита и тем же слоем оформления, что в плеере
async function criticSheet(vids, scenes, segs, D, O) {
  const its = D.items.slice(0, 8); if (!its.length) return null; const land = D.land, cw = land ? 320 : 180, ch = land ? 180 : 320, band = 22, cols = land ? 3 : 4;
  const pts = its.map((it, k) => { const T = Math.min(it.T1 - 0.05, it.T0 + 0.9); let o = 0; for (const p of scenes) { if (T < o + p.e - p.s) return {k, T, v: p.v, t: p.s + (T - o)}; o += p.e - p.s; } return {k, T, v: scenes[0].v, t: scenes[0].s}; });
  const cvs = {};
  for (let v = 0; v < vids.length; v++) { const my = pts.filter((x) => x.v == v); if (!my.length) continue;
    try { const input = new Input({source: new BlobSource(await (await fetch(vids[v].url)).blob()), formats: ALL_FORMATS}); const trk = await input.getPrimaryVideoTrack(); if (!trk) continue;
      const sink = new CanvasSink(trk, {width: cw, height: ch, fit: 'cover', poolSize: 2}); let i = 0; const srt = my.slice().sort((a, b) => a.t - b.t);
      for await (const fr of sink.canvasesAtTimestamps(srt.map((x) => r2(x.t)))) { const x = srt[i++]; if (fr) { const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.getContext('2d').drawImage(fr.canvas, 0, 0); cvs[x.k] = c; } } } catch (e) { console.warn('criticSheet', e); } }
  const rows = Math.ceil(pts.length / cols), sh = document.createElement('canvas'); sh.width = cw * cols; sh.height = (ch + band) * rows; const g = sh.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, sh.width, sh.height);
  const ov = document.createElement('canvas'); ov.width = cw; ov.height = ch; const og = ov.getContext('2d');
  pts.forEach((x, i) => { const X = (i % cols) * cw, Y = Math.floor(i / cols) * (ch + band), seg = segs.find((q) => x.T >= q.o && x.T < q.o + q.e - q.s) || segs[0], z = seg.z || 1, [ox, oy] = seg.zo || [0.5, 0.42], [sxx, spx] = splitXY(D, x.T).map((q) => q * ch / D.FH);
    g.save(); g.beginPath(); g.rect(X, Y, cw, ch); g.clip(); if (cvs[x.k]) { g.translate(X + ox * cw + sxx, Y + oy * ch + spx); g.scale(z, z); g.drawImage(cvs[x.k], -ox * cw, -oy * ch); } g.restore();
    drawDecor(og, cw, ch, x.T, D); g.drawImage(ov, X, Y);
    g.fillStyle = '#111'; g.fillRect(X, Y + ch, cw, band); g.font = 'bold 13px sans-serif'; g.fillStyle = '#FFE14D'; g.fillText(`#${D.items[x.k].k} ${D.items[x.k].type} ${x.T.toFixed(1)}с`, X + 4, Y + ch + 15); });
  return await new Promise((r) => sh.toBlob(r, 'image/jpeg', 0.75));
}
function criticPrompt(D, des, final) {
  const list = D.items.map((it) => { const d = it.data || {}; const tx = [d.l1, d.l2, d.value, d.unit, d.label, d.title, d.a && (d.a.value || d.a), d.b && (d.b.value || d.b), d.name, d.q, d.text, ...(it.items || []).map((y) => y.t)].filter((x) => x != null && typeof x != 'object').join(' | ');
    return `#${it.k} ${it.type} ${it.T0.toFixed(1)}-${it.T1.toFixed(1)} с, зона ${it.zoneUsed || 'весь кадр'}: ${tx}`; }).join('\n');
  const near = (T) => final.filter((w) => w.T >= T - 1.2 && w.T <= T + 2.5).map((w, j) => w.w).join(' ');
  return `Ты арт-директор рилсов и проверяешь готовое оформление ролика. На листе по кадру на каждую вставку (подпись: номер вставки, тип, время). Номер -1 это хук-заголовок.
Вставки и речь рядом с ними:
${D.items.map((it) => `#${it.k}: «${near(it.T0)}»`).join('\n')}
Список вставок:
${list}
Найди только настоящие ошибки: вставка закрывает лицо или важный предмет, текст обрезан или налезает, смысл вставки не совпадает со сказанным, число или имя не прозвучало, вставка лишняя (повторяет надпись, которая уже есть в кадре), опечатка. Если всё хорошо, верни пустые списки. Не переписывай то, что работает, не добавляй новых вставок.
Ответ строго JSON: {"del":[номер вставки],"text":[{"k":номер,"field":"имя поля","value":"новый текст"}],"why":"коротко"}`;
}
function applyCritic(cr, des, final, log) {
  if (!cr || !des) return 0; let n = 0;
  for (const k of [].concat(cr.del || [])) { const i = Math.round(+k); if (i == -1 && des.title) { des.title = {...des.title, off: true}; n++; } else if (des.inserts[i] && !des.inserts[i].del) { des.inserts[i] = {...des.inserts[i], del: true}; n++; } }
  for (const x of [].concat(cr.text || [])) { const i = Math.round(+(x && x.k)), f = String((x && x.field) || ''), v = String((x && x.value) || '').slice(0, 60); if (!v || !f) continue;
    if (i == -1 && des.title && (f == 'l1' || f == 'l2')) { des.title = {...des.title, [f]: v}; n++; continue; }
    const it = des.inserts[i]; if (!it || !(f in (it.data || {})) || typeof it.data[f] == 'object') continue; it.data = {...it.data, [f]: v}; n++; }
  if (cr.why) log.push('критик: ' + String(cr.why).slice(0, 200));
  return n;
}

export async function runMontage({vids, target, styleId, sfxOn, omni, onStage, cache, live, check: check0, design: designOn = true, critic = false}) {
  const L = liveHub(live), T = {}, total = vids.reduce((a, v) => a + (v.dur || 0), 0), multi = vids.length > 1;
  const stage = (id, name, sub, p, fx) => { L.stage({id, name, sub, p}); onStage({...(fx || {}), t: name, s: sub, p}); };
  L.set('target', target || 0);
  // 1. речь
  const words = {}, envs = {}, durs = {}, pcm = {}, segsV = {}, hallu = {};
  const keepPcm = total <= 900; // PCM 16 кГц (до 15 мин, до ~58 МБ) держим до проверки Д3 и сразу отпускаем; длиннее: Д3 декодирует заново только куски
  let t0 = now();
  for (let v = 0; v < vids.length; v++) {
    const vid = vids[v], key = vid.url, sub = multi ? ' · видео ' + (v + 1) + ' из ' + vids.length : '';
    stage('asr', 'Слушаю речь' + sub, 'Распознаю слова прямо на телефоне', 0.02 + 0.45 * v / vids.length, {fx: 'scenes', fxd: {}});
    let r = cache && cache[key];
    if (!r) {
      const live0 = [];
      r = await transcribe(vid.url, (x) => {
        const base = 0.02 + 0.45 * v / vids.length, k = 0.45 / vids.length;
        if (x.stage == 'env') { L.obj.env = {...(L.obj.env || {}), [v]: x.env}; L.push('pauses', ...x.segs.slice(1).map((g, i) => ({v, s: x.segs[i][1], e: g[0]})).filter((p) => p.e - p.s >= 0.25)); return; }
        // слова потоком: черновые слова окна (время оценено) показываются сразу и заменяются точными в конце окна; live.asr: какой участок слушается
        if (x.win) L.obj.asr = {v, t0: x.win[0], t1: x.at != null ? x.at : x.win[0], of: x.dur || 0};
        if (x.draft) { const [a, b] = x.win, n = x.draft.length, dr = x.draft.map((w, i) => ({w, t0: Math.min(b, a + i / 2.6), t1: Math.min(b, a + (i + 1) / 2.6), draft: true})); L.obj.words = {...(L.obj.words || {}), [v]: [...live0, ...dr]}; L.ping(); }
        if (x.part) { live0.push(...x.part); L.obj.words = {...(L.obj.words || {}), [v]: live0.slice()}; L.ping(); }
        stage('asr', 'Слушаю речь' + sub, x.stage == 'audio' ? 'Достаю звук' : x.stage == 'load' ? 'Загружаю распознавание речи' : 'Распознаю слова', base + k * (x.stage == 'audio' ? 0.1 * x.p : x.stage == 'load' ? 0.1 + 0.1 * x.p : 0.2 + 0.8 * (x.p || 0)));
      }, {keepPcm});
      if (cache) { const {pcm: _p, rate: _r, ...rest} = r; cache[key] = rest; }
    }
    durs[v] = r.dur || vid.dur || 0; envs[v] = r.env || null; segsV[v] = r.segs || [];
    // распознавание из кэша (повторный монтаж): огибающую, паузы и слова всё равно отдаём экрану процесса
    if (r.env && !(L.obj.env && L.obj.env[v])) { L.obj.env = {...(L.obj.env || {}), [v]: r.env}; L.push('pauses', ...segsV[v].slice(1).map((g, i) => ({v, s: segsV[v][i][1], e: g[0]})).filter((p) => p.e - p.s >= 0.25)); }
    if (!(L.obj.words && L.obj.words[v] && L.obj.words[v].length)) { L.obj.words = {...(L.obj.words || {}), [v]: r.words || []}; L.ping(); }
    if (r.pcm) pcm[v] = {pcm: r.pcm, rate: r.rate};
    const h = dropHallucinations(r.words || [], envs[v], durs[v], segsV[v]); hallu[v] = h.dropped.map((w) => w.w);
    words[v] = markWords(refineByEnergy(h.words, envs[v]));
  }
  T.asr = now() - t0;
  L.set('words', words);
  const G = [], bases = {}; Object.keys(words).forEach((v) => { bases[v] = G.length; words[v].forEach((_, i) => G.push({v: +v, i})); });
  if (!G.length) throw new Error('в видео не нашёл речи');
  // 2. кадры
  t0 = now();
  stage('sheets', 'Смотрю кадры', 'Кадры и слова под ними', 0.5, {fx: 'speech', fxd: {}});
  const thumbs = []; L.set('thumbs', thumbs);
  const {sheets, plan: sp} = await contactSheets(vids, words, bases, envs, (f) => { thumbs.push(f); L.ping(); });
  T.sheets = now() - t0;
  // 3. монтажный план
  const ctx = {G, bases, words, envs, durs, hold: new Set(), log: []};
  const text = transcriptLines(words, bases, envs, durs, multi);
  const prompt = plannerPrompt({vids, target, text, sheets, nWords: G.length});
  stage('plan', 'Claude выбирает лучшее', 'Кандидаты, структура, клипы', 0.6, {fx: 'shorten', fxd: {}});
  t0 = now();
  const askJSON = async (pr, imgs, onPart) => {
    let lastErr = null;
    for (let a = 0; a < 2; a++) {
      try { let n = 0; const txt = await askLLM(pr + (a ? '\n\nПрошлый ответ не разобрался как JSON. Пришли только JSON.' : ''), imgs, (t) => { n++; if (onPart && n % 5 == 0) onPart(t); }); if (onPart) onPart(txt); return parseJSONLoose(txt); }
      catch (e) { lastErr = e; if (e && (e.code == 'not_granted' || e.code == 'rate_limited')) break; }
    }
    throw new Error('Claude не ответил' + (lastErr ? ': ' + (lastErr.message || lastErr.code || lastErr) : ''));
  };
  const onPlanText = (t) => { const pa = partialArrays(t, ['candidates', 'clips']); if (pa.candidates) L.obj.candidates = pa.candidates; if (pa.clips) L.obj.clips = pa.clips; L.ping(); onStage({p: Math.min(0.78, 0.6 + t.length / 60000)}); };
  const plan1 = await askJSON(prompt, sheets.map((s) => s.blob), onPlanText);
  T.plan = now() - t0;
  let P = validatePlan(plan1, ctx); ctx.hold = P.hold; L.set('burned', P.burned);
  // длины кандидатов посчитаны кодом (для корректирующего запроса)
  P.cands.forEach((k) => { k.len = buildClip(words[k.v], envs[k.v], {v: k.v, i0: k.i0, i1: k.i1, gid: 'x'}, durs[k.v]).len; });
  L.set('candidates', P.cands.map((k) => ({v: k.v, i0: k.i0, i1: k.i1, score: k.score, gist: k.gist, len: r2(k.len)})));
  if (!P.clips.length) throw new Error('Claude не выбрал ни одной фразы');
  let A = assemble(P.clips, ctx), fixInfo = null, lenNote = '';
  const lenPlan = A.len;
  // 4. длина: один корректирующий запрос, потом код сам
  if (!lenOk(A.len, target, total)) {
    stage('fix-len', 'Подгоняю длину', `Вышло ${A.len.toFixed(0)} с`, 0.8);
    t0 = now();
    try {
      const fp = fixPrompt({len: A.len, target, total, clips: P.clips, cands: P.cands, ctx});
      const plan2 = await askJSON(fp, []);
      const P2 = validatePlan({...plan1, clips: plan2.clips || []}, {...ctx, log: ctx.log});
      if (P2.clips.length) { const A2 = assemble(P2.clips, ctx); fixInfo = {before: r2(A.len), after: r2(A2.len), prompt: fp}; P = {...P, clips: P2.clips}; A = A2; }
    } catch (e) { ctx.log.push('корректирующий запрос не удался: ' + (e.message || e)); }
    T.fixLen = now() - t0;
    const max = target ? target * 1.1 : autoRange(total).hi * 1.05;
    let cut = 0;
    while (A.len > max && P.clips.length > 2) {
      let wi = -1; P.clips.forEach((c, k) => { if (k == 0 || k == P.clips.length - 1) return; if (wi < 0 || c.score < P.clips[wi].score) wi = k; });
      if (wi < 0) break; const c = P.clips[wi]; ctx.log.push(`код убрал слабый клип «${c.quote}» (балл ${c.score}, ${c.len.toFixed(1)} с)`); cut++;
      A.removed.push({v: c.v, s: words[c.v][c.i0].t0, e: words[c.v][c.i1].t1, kind: 'weak-clip', words: [c.quote]});
      P.clips.splice(wi, 1); A = {...assemble(P.clips, ctx), removed: A.removed}; }
    // коротко: код добавляет лучшие невзятые кандидаты (по границам предложений, на своё место по времени), пока не войдёт в допуск
    const min = target ? target * 0.9 : 0; let added = 0;
    while (target && A.len < min) {
      const free = P.cands.filter((k) => !P.clips.some((c) => c.v == k.v && c.i0 <= k.i1 && c.i1 >= k.i0)).sort((x, y) => y.score - x.score);
      let ok = false;
      for (const k of free) { const r = sentenceBounds(words[k.v], k.i0, k.i1, 'доб', []); if (!r || P.clips.some((c) => c.v == k.v && c.i0 <= r[1] && c.i1 >= r[0])) continue;
        const nc = {v: k.v, i0: r[0], i1: r[1], drop: new Set(), beat: 'ДОБАВЛЕНО', quote: words[k.v].slice(r[0], r[0] + 5).map((w) => w.w).join(' '), why: 'добрано до цели длины: ' + k.gist, score: k.score, zoom: [], src: -1};
        const hook = P.clips[0], rest = [...P.clips.slice(1), nc].sort((x, y) => x.v - y.v || x.i0 - y.i0); const tryC = [hook, ...rest]; const A2 = assemble(tryC, ctx);
        if (A2.len > (target * 1.1)) continue; P.clips = tryC; A = {...A2, removed: A.removed}; added++; ok = true; ctx.log.push(`код добавил кандидата «${nc.quote}» (балл ${k.score})`); break; }
      if (!ok) break;
    }
    if (target && A.len < min) { L.set('lenNote', 'материала меньше цели'); lenNote = `материала меньше цели: вышло ${A.len.toFixed(1)} с из ${target} с, сильных фраз больше нет`; ctx.log.push(lenNote); }
    if (fixInfo) fixInfo.final = r2(A.len), fixInfo.codeCut = cut, fixInfo.codeAdd = added;
  }
  let scenes = A.scenes;
  L.set('pieces', scenes.map((p) => ({v: p.v, s: p.s, e: p.e, zl: p.zl}))); L.set('removed', A.removed); L.set('len', A.len);
  // 5. Д3: повторная расшифровка смонтированного звука (только для роликов до 90 с: дальше слишком долго для телефона)
  let check = null;
  // Д3 удваивает время распознавания на телефоне: в рабочем режиме выключена, включается для проверки (opt.check или window.__aiCheck)
  if (A.len <= 90 && (check0 || window.__aiCheck)) {
    stage('check', 'Проверяю склейки на слух', 'Распознаю готовый звук ещё раз', 0.84);
    t0 = now();
    try {
      const {verifyCut, decodeRange} = await import('./mix.js');
      // звук кусков: из PCM распознавания (короткие исходники) или заново только нужные отрезки (длинные)
      const src = async (v, s, e) => pcm[v] ? {ch: [pcm[v].pcm], rate: pcm[v].rate} : await decodeRange(vids[v].url, s, e);
      const r = await verifyCut(scenes, words, src, envs, {onProg: (p) => onStage({p: 0.84 + 0.04 * p})});
      check = {...r.stats, fixes: r.fixes, ms: Math.round(now() - t0)};
      if (r.fixes.length) scenes = r.pieces;
    } catch (e) { console.warn('check', e); check = {error: String(e && e.message || e)}; }
    T.check = now() - t0;
  }
  // куски одного исходника не пересекаются (запас на вдох/затухание соседних клипов давал повтор 0,1-0,2 с): граница в самой тихой точке
  const ov = fixOverlaps(scenes, envs); if (ov) ctx.log.push('наложения кусков устранены: ' + ov);
  // вырезано: всё, что не вошло в ролик, по видам (паузы, дубли, паразиты, фальстарты, вырезки, невзятые фразы)
  A.removed = removedAll(scenes, words, durs, A.removed, P);
  L.set('removed', A.removed);
  for (const v of Object.keys(pcm)) delete pcm[v]; // PCM больше не нужен
  // 6-7. лица (детектор) и оформление (вызов 2) идут одновременно: титрам и зуму лица нужны только в конце
  const O = (vids[0].vw || 0) > (vids[0].vh || 0) ? {w: 1920, h: 1080, land: true} : {w: 1080, h: 1920, land: false};
  const final = []; let o = 0;
  scenes.forEach((p, k) => { const W = words[p.v]; for (let i = Math.max(0, p.w0 - 1); i <= Math.min(W.length - 1, p.w1 + 1); i++) { const w = W[i], mid = (w.t0 + w.t1) / 2, fx = P.fix[p.v + ':' + i]; if (mid >= p.s && mid < p.e && fx !== '') final.push({v: p.v, i, w: fx || w.w, T: o + Math.max(0, w.t0 - p.s), T1: o + Math.min(p.e, w.t1) - p.s, k}); } o += p.e - p.s; });
  // новая строка титров там, где слова в исходнике не подряд (вырезка) или начался другой клип
  final.forEach((w, j) => { const q = final[j - 1], n = final[j + 1]; w.newClip = !!q && (q.v != w.v || q.i + 1 != w.i || scenes[q.k].ci != scenes[w.k].ci); w.gap = n ? Math.max(0, n.T - w.T1) : 0; });
  stage('design', 'Ставлю титры и ищу лица', 'Фразы, акценты, где лицо в каждом куске', 0.88, {fx: 'subs', fxd: {}});
  t0 = now();
  let faceInfo = null, facesLum = null; L.set('faces', []);
  const facesP = (async () => { const t = now(); try { const {measureFaces} = await import('./faces.js'); const r = await measureFaces(vids, scenes, {onSample: (x) => L.push('faces', x)}); faceInfo = {ok: r.ok, ms: Math.round(r.ms), loadMs: Math.round(r.loadMs || 0), samples: r.n, found: r.boxes.filter(Boolean).length}; facesLum = r.lums; return r.boxes; }
    catch (e) { console.warn('faces', e); faceInfo = {ok: false, error: String(e && e.message || e)}; return scenes.map(() => null); } finally { T.faces = now() - t; } })();
  let dz = null, design = null;
  const designP = (async () => { if (!final.length) return; const t = now(); const parts = designOn ? ['fix', 'look', 'caps', 'inserts', ...(omni ? ['omni'] : [])] : ['caps', ...(omni ? ['omni'] : [])];
    let imgs = []; if (designOn) { try { imgs = await finalSheets(vids, scenes, final); } catch (e) { console.warn('finalSheets', e); } }
    design = designPrompt({final, parts, styleId: styleId || 'auto', len: o, sheet: imgs.length});
    try { dz = await askJSON(design, imgs, (txt) => { const pa = partialArrays(txt, ['inserts']); if (pa.inserts) L.set('inserts', pa.inserts.map((x) => ({type: x.type, text: String(x.l1 || x.value || x.title || x.a || x.name || x.q || x.text || '').slice(0, 40)}))); const m = /"style"\s*:\s*"(\w+)"/.exec(txt); if (m && !L.obj.design) L.set('design', {style: m[1]}); }); } catch (e) { ctx.log.push('вызов 2 не удался, титры по правилам кода: ' + (e.message || e)); } T.design = now() - t; })();
  const [faces] = await Promise.all([facesP, designP]);
  T.facesDesign = now() - t0;
  const facesOut = scenes.map((p, k) => { const vd = vids[p.v]; return toOut(faces[k], vd.vw || O.w, vd.vh || O.h, O.w, O.h); });
  scenes = scenes.map((p, k) => ({...p, fb: facesOut[k] || undefined, lm: (facesLum && facesLum[k]) || undefined}));
  L.set('faceBoxes', scenes.map((p, k) => ({v: p.v, s: p.s, e: p.e, box: faces[k]})));
  // оформление 2b: правки слов по номерам (то же число слов, время не меняется) и стиль
  let des = null;
  if (designOn) {
    if (dz && dz.fix && typeof dz.fix == 'object') { let n = 0; for (const [k, val] of Object.entries(dz.fix)) { const w = final[Math.round(+k) - 1]; if (!w || typeof val != 'string' || val.length > 40) continue; P.fix[w.v + ':' + w.i] = val.trim(); w.w = val.trim() || w.w; n++; } ctx.log.push('правок слов в вызове 2: ' + n); }
    // сомнительные после правки слова убираются из титров
    if (dz && Array.isArray(dz.doubt)) { let n = 0; for (const k of dz.doubt) { const w = final[Math.round(+k) - 1]; if (!w) continue; P.fix[w.v + ':' + w.i] = ''; n++; } if (n) ctx.log.push('сомнительных слов убрано из титров: ' + n); }
    des = dz ? designFrom(dz, final, ctx.log) : {style: 'lime', title: null, inserts: [], mood: 'мягко', progress: false};
    // вшитые титры/графика в исходнике: свои титры по умолчанию выключены, сплит не применяется, вставки только вне зон вшитого текста
    if (P.burned && P.burned.on) { des.burned = P.burned.where.slice(); ctx.log.push('в исходнике вшитые титры/графика (' + P.burned.where.join(', ') + '): свои титры выключены, без сплита'); }
    L.set('design', {style: des.style, title: des.title ? des.title.l1 + (des.title.l2 ? ' ' + des.title.l2 : '') : ''});
  }
  const style0 = styleId == 'auto' ? null : styleId;
  const style = style0 || (dz && TSTYLES.find((s) => s.id == dz.style) || TSTYLES[0]).id;
  const one = !!(TSTYLES.find((s) => s.id == style) || {}).one;
  const groups = capGroups(final, dz && Array.isArray(dz.caps) ? dz.caps : null, des ? des.style : style);
  const capPh = [];
  for (const g of groups) {
    const a = final[g.a], b = final[g.b]; if (!a || !b) continue;
    const f = {}; for (let j = g.a; j <= g.b; j++) { const x = final[j], fx = P.fix[x.v + ':' + x.i]; if (fx != null) f[x.i] = fx; }
    const fb = scenes[a.k] && scenes[a.k].fb;
    capPh.push({v: a.v, i0: a.i, i1: b.i, key: g.key.map((j) => final[j].i), fix: f, top: capTop(fb ? fb.map((x) => x * 100) : null, one, O.land), ...(g.pill ? {pill: 'blue'} : {})});
  }
  const omniPlan = omni && dz && Array.isArray(dz.omni) ? dz.omni.map((x) => { const w = final[Math.round(+x.at) - 1]; if (!w) return null; const ci = scenes[w.k].ci; return {clip: ci, prompt: String(x.prompt || '')}; }).filter((x) => x && x.prompt) : [];
  // итог
  const clipsOut = P.clips.map((c) => ({v: c.v, i0: c.i0, i1: c.i1, why: c.why, beat: c.beat, quote: c.quote, score: c.score, drop: [...c.drop].sort((x, y) => x - y), len: r2(c.len), k0: c.k0, n: c.n}));
  const len = scenes.reduce((a, p) => a + p.e - p.s, 0);
  L.set('pieces', scenes.map((p) => ({v: p.v, s: p.s, e: p.e, zl: p.zl, fb: p.fb})));
  L.set('len', len);
  // раскладка оформления по готовому ролику: проверки кодом и живые данные (сам кадр рисует слой decor)
  let checks = [];
  if (des) { try { const t = now(); const {loadTitleFonts} = await import('./titles.js'); await loadTitleFonts(); let oo = 0; const segs = fixZoom(scenes.map((p) => { const g = {v: p.v, s: p.s, e: p.e, o: oo, zl: p.zl, fb: p.fb, lm: p.lm}; oo += p.e - p.s; return g; }), O.land);
      let D = decorOut(des, {words, capPh: capPh.map((c) => ({...c}))}, segs, len, O.land, {noCaps: !!(P.burned && P.burned.on)});
      // третий вызов «критик» (по умолчанию выключен, см. отчёт 2b): лист кадров с оформлением в моменты вставок → только точечные правки, один раз
      if (critic && D && D.items.length) { stage('critic', 'Проверяю оформление', 'Claude смотрит кадры со вставками', 0.95); const tc = now();
        try { const im = await criticSheet(vids, scenes, segs, D, O); const cp = criticPrompt(D, des, final); const cr = await askJSON(cp, im ? [im] : []);
          const n = applyCritic(cr, des, final, ctx.log); if (n) D = decorOut(des, {words, capPh: capPh.map((c) => ({...c}))}, segs, len, O.land, {noCaps: !!(P.burned && P.burned.on)}); ctx.log.push('критик: правок ' + n); } catch (e) { ctx.log.push('критик не удался: ' + (e.message || e)); } T.critic = now() - tc; }
      checks = decorChecks(D, segs);
      { const ovl = overlapsOf(scenes); let o = 0, hole = 0; scenes.forEach((p) => { if (p.e - p.s < 0.04) hole++; o += p.e - p.s; }); checks.push({name: 'куски не пересекаются и идут без дыр', ok: !ovl.length && !hole, note: ovl.length ? ovl.slice(0, 3).map((x) => `В${x.v + 1} ${x.a.toFixed(2)}-${x.b.toFixed(2)}`).join(', ') : ''}); }
      if (lenNote) checks.push({name: 'длина по цели', ok: false, note: lenNote}); (D.log || []).forEach((x) => ctx.log.push(x));
      const lv = decorLive(D); L.set('caps', lv.caps); L.set('inserts', lv.inserts); L.set('sfx', lv.sfx); L.set('checks', checks); T.decor = now() - t; } catch (e) { console.warn('decor', e); ctx.log.push('раскладка оформления не удалась: ' + (e.message || e)); } }
  stage('done', 'Готово', '', 1);
  L.flush();
  const scenesOut = scenes.map(({ci, w0, w1, ...p}) => ({...p, w0, w1}));
  // правки слов применяются к самим словам (список фраз в панели видит то же, что титры); исходное слово в raw
  const wordsOut = {}; for (const [v, W] of Object.entries(words)) wordsOut[v] = W.map((w, i) => { const f = P.fix[v + ':' + i]; return f == null || f === w.w ? w : {...w, w: f, raw: w.w}; });
  return {burned: P.burned || {on: false, where: []}, scenes: scenesOut, words: wordsOut, capPh, capStyle: style, design: des, checks, sfx: [], flash: [], omniPlan, clips: clipsOut, title: P.title,
    faces: scenes.map((p, k) => ({v: p.v, s: p.s, e: p.e, box: faces[k] || null})),
    plan: {structure: P.structure, candidates: P.cands.map((k) => ({v: k.v, i0: k.i0, i1: k.i1, score: k.score, gist: k.gist, len: r2(k.len)})), hold: [...P.hold]},
    removed: A.removed, lenNote, len: r2(scenes.reduce((a, p) => a + p.e - p.s, 0)), target: target || 0, check, log: ctx.log, times: Object.fromEntries(Object.entries(T).map(([k, x]) => [k, Math.round(x)])),
    debug: {prompt, design, fixInfo, sheetPlan: sp, sheets: sheets.map((s) => ({v: s.v, n: s.n, w: s.w, h: s.h, kb: Math.round(s.blob.size / 1024)})), lenPlan: r2(lenPlan), hallu, faceInfo, raw1: plan1, raw2: dz}};
}

// старый вход оставлен: подставной план прежнего формата (тесты) превращается в куски без вызова Claude
export function applyPlan() { throw new Error('applyPlan: прежний формат плана больше не используется'); }
