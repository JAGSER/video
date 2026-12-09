// Подготовка речи для монтажа: подрезка «раздутых» слов по громкости, фильтр выдумок Whisper,
// пометки повторов и возможных слов-паразитов, текст речи для Claude.
const norm = (w) => String(w || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9-]+/gi, '').replace(/^-+|-+$/g, '');
export {norm};

// громкость (дБ) в момент t по огибающей 10 мс
export const dbAt = (env, t) => { if (!env) return 0; const i = Math.round(t / env.step); return env.db[Math.max(0, Math.min(env.db.length - 1, i))]; };
export const loudThr = (env) => env.noise + Math.max(6, 0.3 * (env.speech - env.noise));
function maxDb(env, a, b) { let m = -200; for (let t = a; t <= b; t += env.step) m = Math.max(m, dbAt(env, t)); return m; }

// Whisper иногда растягивает слово на паузу (начало раньше звука, конец позже): поджимаем по громкости
export function refineByEnergy(words, env) {
  if (!words.length) return words;
  if (!env) { const out = words.map((w) => ({...w})); for (let i = 1; i < out.length; i++) { if (out[i].t0 < out[i - 1].t0 + 0.04) out[i].t0 = out[i - 1].t0 + 0.04; if (out[i].t1 < out[i].t0 + 0.04) out[i].t1 = out[i].t0 + 0.04; if (out[i - 1].t1 > out[i].t0) out[i - 1].t1 = Math.max(out[i - 1].t0 + 0.03, out[i].t0); } return out; }
  const thr = loudThr(env); let loud = 0; for (let i = 0; i < env.db.length; i++) if (env.db[i] > thr) loud++;
  if (loud > env.db.length * 0.9) return refineByEnergy(words, null); // сплошной звук (музыка): по громкости паузы не видны, только порядок
  const out = words.map((w) => {
    let first = null, last = null;
    for (let t = w.t0; t <= w.t1; t += env.step) if (dbAt(env, t) > thr) { if (first == null) first = t; last = t; }
    if (first == null) return {...w};
    let t0 = w.t0, t1 = w.t1;
    // тишина внутри слова длиннее 0,35 с: Whisper растянул слово на паузу; оставляем звучащую часть до тишины
    let run = 0, best = 0, bs = 0;
    for (let t = first; t <= last; t += env.step) { if (dbAt(env, t) <= thr) { run += env.step; if (run > best) { best = run; bs = t - run + env.step; } } else run = 0; }
    if (best >= 0.35) return {...w, t0: Math.max(w.t0, first - 0.06), t1: Math.max(first + 0.06, bs + 0.08)};
    if (w.t1 - last > 0.3) t1 = last + 0.1;
    if (first - w.t0 > 0.3) t0 = first - 0.06;
    return {...w, t0, t1: Math.max(t0 + 0.06, t1)};
  });
  // слова не наезжают друг на друга: Whisper иногда растягивает слово поверх следующего (тогда при вырезке пропадали соседние слова)
  for (let i = 1; i < out.length; i++) {
    if (out[i].t0 < out[i - 1].t0 + 0.04) out[i].t0 = out[i - 1].t0 + 0.04;
    if (out[i].t1 < out[i].t0 + 0.04) out[i].t1 = out[i].t0 + 0.04;
    if (out[i - 1].t1 > out[i].t0) out[i - 1].t1 = Math.max(out[i - 1].t0 + 0.03, out[i].t0);
  }
  return out;
}

// типичные выдумки Whisper на тишине и в хвосте
const HALLU = [/^субтитр/, /^редактор(ом)?$/, /^корректор/, /^dimatorzok/, /^семкин/, /^торжок/, /^subtitles?$/, /^amara/];
const HALLU2 = ['продолжение следует', 'спасибо за просмотр', 'подписывайтесь на канал', 'ставьте лайки', 'благодарю за внимание', 'до новых встреч', 'спасибо за внимание', 'thank you', 'thanks for watching', 'please subscribe'];
// неречевые пометки: [музыка], (music), ♪, *смех*
const TAG = /^[\[(*♪♫].*|.*[\])*♪♫]$|^[♪♫]+$/;
const TAGW = /^(музыка|музыкальная|аплодисменты|смех|смеется|смеются|шум|тишина|песня|поет|music|applause|laughter|laughs|noise|silence|singing)$/;
export function dropHallucinations(words, env, dur, segs) {
  if (!words.length) return {words, dropped: []};
  const thr = env ? loudThr(env) : -1e9, quiet = (w) => env ? maxDb(env, w.t0, Math.max(w.t0, w.t1)) < thr - 3 : false;
  const bad = new Set();
  // звуковые пометки Whisper заглавными буквами («ВЕСЕЛАЯ МУЗЫКА», «АПЛОДИСМЕНТЫ») и в скобках ([музыка], (music), ♪): это не речь
  words.forEach((w, i) => { const raw = String(w.w).trim(), t = raw.replace(/[^A-Za-zА-ЯЁа-яё]/g, '');
    if (t.length >= 4 && t == t.toUpperCase() && /[А-ЯЁA-Z]/.test(t) && !/^[A-Z]{2,5}$/.test(t)) bad.add(i);
    if (TAG.test(raw) || /[♪♫]/.test(raw)) bad.add(i);
    if (TAGW.test(norm(raw)) && (/^[\[(*]/.test(raw) || t == t.toUpperCase())) bad.add(i); });
  // скобочная пометка из нескольких слов: «[веселая», «музыка]»
  for (let i = 0; i < words.length; i++) if (/^[\[(]/.test(String(words[i].w).trim())) { for (let j = i; j < Math.min(words.length, i + 5); j++) { bad.add(j); if (/[\])]$/.test(String(words[j].w).trim())) break; } }
  // зацикливание Whisper: одно и то же слово 5 и больше раз подряд («а а а а а ...») это не речь
  for (let i = 0; i < words.length;) { const n0 = norm(words[i].w); let j = i + 1; while (j < words.length && norm(words[j].w) == n0) j++; if (n0 && j - i >= 5) for (let k = i; k < j; k++) bad.add(k); i = j; }
  // проверка по громкости: слово, которое не задевает ни одного куска речи (±0,15 с), выбрасываем
  if (segs && segs.length && env) { const cover = segs.reduce((a, g) => a + g[1] - g[0], 0); if (cover < dur * 0.88) words.forEach((w, i) => { if (!segs.some((g) => g[0] - 0.15 < w.t1 && g[1] + 0.15 > w.t0)) bad.add(i); }); }
  words.forEach((w, i) => { const n = norm(w.w); if (HALLU.some((r) => r.test(n))) { bad.add(i); for (let j = i + 1; j < Math.min(words.length, i + 6) && words[j].t0 - words[j - 1].t1 < 0.6; j++) bad.add(j); } });
  for (let i = 0; i < words.length; i++) for (const ph of HALLU2) { const k = ph.split(' ').length, s = words.slice(i, i + k).map((w) => norm(w.w)).join(' '); if (s == ph && words.slice(i, i + k).every(quiet)) for (let j = i; j < i + k; j++) bad.add(j); }
  // слова, целиком лежащие в тишине (по громкости речи нет), если их два и больше подряд, или в хвосте ролика
  if (env) { let run = []; const flush = () => { if (run.length >= 2 || (run.length && words[run[0]].t0 > dur - 3)) run.forEach((j) => bad.add(j)); run = []; }; words.forEach((w, i) => { if (quiet(w) && w.t1 - w.t0 < 2) run.push(i); else flush(); }); flush(); }
  // повтор той же строки на тихом хвосте
  const kept = words.filter((_, i) => !bad.has(i)), dropped = words.filter((_, i) => bad.has(i));
  return {words: kept, dropped};
}

// слова-паразиты (только пометка «возможно»: решает модель)
const FIL1 = new Set(['э', 'ээ', 'эээ', 'эм', 'эм', 'мм', 'ммм', 'хм', 'ну', 'вот', 'короче', 'типа', 'значит', 'слушай', 'блин', 'собственно']);
const FIL2 = ['как бы', 'то есть', 'в общем', 'так сказать', 'это самое', 'как его'];
// пометки: rep (повтор: первое из двух одинаковых подряд), fil (возможный паразит), cut (обрыв слова)
export function markWords(W) {
  const n = W.map((w) => norm(w.w));
  const out = W.map((w) => ({...w, rep: 0, fil: false, cut: false}));
  // дубли: та же фраза (3+ слова) начинается снова в пределах 15 слов (перезапуск дубля), или слово/пара слов сразу повторяется.
  // помечаем первый дубль целиком: rep = его длина в словах
  for (let i = 0; i < n.length; i++) {
    if (!out[i].rep) for (let d = 1; d <= 15 && i + d < n.length; d++) {
      let m = 0; while (i + d + m < n.length && m < 40 && n[i + m] && n[i + m] == n[i + d + m]) m++;
      const full = m >= d, ok = d <= 2 ? full && W[i + d].t0 - W[i + d - 1].t1 < 1.2 : m >= 3;
      if (ok) { for (let j = 0; j < d; j++) if (!out[i + j].rep) out[i + j].rep = d; break; }
    }
    if (FIL1.has(n[i])) out[i].fil = true;
    if (i + 1 < n.length && FIL2.includes(n[i] + ' ' + n[i + 1])) { out[i].fil = out[i + 1].fil = true; }
    const raw = String(W[i].w);
    if (/[-—–]$/.test(raw) || (i + 1 < n.length && n[i].length >= 3 && n[i].length < n[i + 1].length && n[i + 1].startsWith(n[i]) && W[i + 1].t0 - W[i].t1 < 0.8)) out[i].cut = true;
  }
  return out;
}
