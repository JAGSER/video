// Оформление ИИ-монтажа (этап 2b): титры в стиле ролика, хук-заголовок, вставки по смыслу, полноэкранная пауза, «сплит», полоса прогресса, звуки.
// Один источник правды: decorOut() раскладывает всё по времени готового ролика (из слов, кусков, рамок лица и яркости кадра),
// drawDecor() рисует кадр на canvas по времени T. Одна и та же функция работает в плеере (слой титров capLayer)
// и в сборке MP4 (Montage.jsx тоже использует capLayer), поэтому кадры совпадают. Всё детерминировано от T: без таймеров и случайности.
// Размеры: виртуальный кадр 1080x1920 (вертикаль) или 1920x1080 (горизонталь), единица = 1 px этого кадра.
// Размеры элементов взяты из замеров референса orloff.andrey (research/orloff/measure.md): заголовок 104 px (0,096 W), курсив 118-130,
// титры 62 px (0,057 W), карточки 0,8 W, строки карточек 120 px, текст в карточках 46-52 px.
import {capsOut} from './titles.js';
import {SFX} from './sfx.js';

const cl = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const r3 = (x) => Math.round(x * 1000) / 1000;
const eOut3 = (p) => 1 - Math.pow(1 - cl(p), 3); // power3.out
const eExpo = (p) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * cl(p))); // expo.out
const eIn2 = (p) => cl(p) * cl(p);
const eIO = (p) => { p = cl(p); return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; };

// ===== стили (токены) =====
// A: светлая/основная карточка (заголовки, цитаты, поиск, имя), B: карточка-иллюстрация (чеклист, число, разбор, сравнение)
export const DSTYLES = {
  lime: {id: 'lime', n: 'Лайм', d: 'тёмные стеклянные карточки, лаймовый акцент, жирный гротеск и курсивная антиква; энергично',
    acc: '#C6FF3D', head: [800, 'TOnest'], ital: ['italic 500', 'TPlayf'], cap: [600, 'TOnest'], capB: [800, 'TOnest'], capSize: 64, capKeySize: 124, capCol: '#FFFFFF', capDim: 'rgba(255,255,255,.58)', capKey: '#C6FF3D', capInk: '#15171C', capKeyInk: '#3E7A00', twoLevel: true, kara: true,
    A: {bg: ['rgba(18,20,26,.9)', 'rgba(30,33,42,.9)'], fg: '#F4F4F6', dim: 'rgba(244,244,246,.5)', acc: '#C6FF3D', ink: '#0E0F12', line: 'rgba(255,255,255,.16)', title: '#F4F4F6', ital: '#C6FF3D'},
    B: {bg: ['rgba(18,20,26,.9)', 'rgba(30,33,42,.9)'], fg: '#F4F4F6', dim: 'rgba(244,244,246,.42)', acc: '#C6FF3D', ink: '#0E0F12', line: 'rgba(255,255,255,.16)', title: '#F4F4F6', ital: '#C6FF3D'},
    r: 34, enter: 0.42, exit: 0.22, blurIn: 10, blurOut: 6, dy: 26, dyOut: -18, sc0: 0.965, ease: eExpo, grad: null, bare: {title: '#F4F4F6', ital: '#C6FF3D', num: '#C6FF3D'}, italOv: 1.0,
    panel: ['#171A21', '#0E1015'], panelCap: 'lt', pause: ['#10131A', '#1A1F2A', '#0B0D12'], pauseGlow: 'rgba(198,255,61,0.16)', pauseFg: '#F4F4F6', pauseAcc: '#C6FF3D', curtain: false, prog: '#C6FF3D'},
  orloff: {id: 'orloff', n: 'Орлов', d: 'светлая панель сверху, тёмно-зелёные карточки, заголовок с зелёной подсветкой конца строки и рукописный курсив; спокойно',
    acc: '#2A6B49', head: [800, 'TOnest'], ital: ['400', 'TMarck'], cap: [600, 'TOnest'], capB: [600, 'TOnest'], capSize: 62, capKeySize: 62, capCol: '#FFFFFF', capDim: '#FFFFFF', capKey: '#BFE3CC', capInk: '#1E2A24', capKeyInk: '#2A6B49', twoLevel: false, kara: false,
    A: {bg: ['#FFFFFF', '#ECEFEC'], fg: '#15362A', dim: '#7C8A83', acc: '#2A6B49', ink: '#FFFFFF', line: '#E6EAE7', title: '#15362A', ital: '#163027'},
    B: {bg: ['#0E2F23', '#1C4132', '#204E38'], fg: '#FFFFFF', dim: 'rgba(255,255,255,.55)', acc: '#BFE3CC', ink: '#0E2F23', line: 'rgba(255,255,255,.14)', title: '#FFFFFF', ital: '#BFE3CC'},
    r: 26, enter: 0.5, exit: 0.28, blurIn: 16, blurOut: 14, dy: 24, dyOut: -30, sc0: 0.97, ease: eOut3, bare: {title: '#15362A', ital: '#163027', num: null},
    grad: [[0, '#0F2C21'], [0.35, '#153F2F'], [0.55, '#1E563D'], [0.75, '#427F56'], [1, '#3A7650']],
    italK: 1.22, italOv: 0.68, panel: ['#F7F7F4', '#EEEEEB'], panelCap: 'dk', pause: ['#1F5A40', '#164530', '#0D2F21'], pauseGlow: 'rgba(120,200,150,0.18)', pauseFg: '#FFFFFF', pauseAcc: '#BFE3CC', curtain: true, prog: '#2A6B49'},
};
export const dstyle = (id) => DSTYLES[id] || null;

// ===== каталог вставок (для промпта и для проверки полей) =====
export const INSERTS = {
  num: {n: 'большое число со счётчиком', f: '"value":"как сказано: 5, 2,5, 480, 90%, 10 000","unit":"1-2 слова или пусто","label":"подпись 1-4 слова"', when: 'прозвучало число, сумма, процент, срок, просмотры', sfx: 'data-countup-short'},
  check: {n: 'чеклист: пункты появляются по одному на своём слове, галочка ставится, когда пункт произнесён', f: '"title":"2-4 слова","items":[{"t":"пункт 1-4 слова","at":N}]', when: 'перечисление 2-5 пунктов, шаги (at = номер слова пункта)', sfx: 'click-snap-soft', long: true},
  pills: {n: 'список пилюлями (каждая появляется на своём слове)', f: '"title":"2-4 слова","items":[{"t":"1-3 слова","at":N}]', when: 'перечисление предметов, инструментов, вариантов', sfx: 'pop-small-in', long: true},
  notx: {n: '«не X, а Y»', f: '"a":"неверное 1-4 слова","b":"верное 1-4 слова","at_b":N', when: 'противопоставление, ошибка и правильный вариант: X зачёркивается на слове, где сказано Y', sfx: 'notification-failure-pluck'},
  cmp: {n: 'сравнение двух значений, было/стало', f: '"a":{"label":"1-3 слова","value":"число или 1-2 слова"},"b":{"label":"...","value":"..."},"at_b":N', when: 'сравнение цен, времени, до и после', sfx: 'impact-light-soft'},
  section: {n: 'заголовок раздела', f: '"num":номер пункта или null,"l1":"жирная строка 1-3 слова","l2":"курсивная строка 1-3 слова или пусто"', when: 'начало нового пункта или части ролика', sfx: 'digital-blip-subtle'},
  pause: {n: 'полноэкранная цветная пауза с тезисом (голос продолжается)', f: '"l1":"тезис 1-5 слов","l2":"курсив 1-3 слова или пусто"', when: 'главный тезис или поворот; не чаще 1 раза на 20 с, не в первые 2 с, до 2,5 с', sfx: 'boom-hit-soft'},
  name: {n: 'плашка имени', f: '"name":"имя или название","role":"кто это, 2-5 слов"', when: 'человек или компания представлены впервые', sfx: 'impact-light-soft'},
  bars: {n: 'разбор на части с растущими полосами', f: '"title":"2-4 слова","items":[{"t":"1-3 слова","v":число,"at":N}]', when: 'доли, бюджет, из чего складывается', sfx: 'data-countup-short', long: true},
  slider: {n: 'ползунок: значение едет от «было» к «стало» (громкость, качество, цена, уровень)', f: '"label":"1-3 слова","from":число,"to":число,"min":число,"max":число,"unit":"%, ₽, p или пусто","at_b":N', when: 'изменение величины: «снизил до», «поднял с ... до ...», «на максимум»', sfx: 'digital-blip-subtle'},
  wave: {n: 'звуковая волна с подписью (иллюстрация голоса, звука, музыки, записи)', f: '"label":"1-4 слова"', when: 'речь идёт о звуке, голосе, озвучке, музыке, микрофоне, записи разговора', sfx: 'pop-small-in'},
  search: {n: 'строка поиска с печатью', f: '"q":"запрос до 40 знаков"', when: 'вопрос, запрос в поисковик или нейросеть', sfx: 'digital-blip-subtle'},
  quote: {n: 'цитата или сообщение', f: '"text":"до 12 слов","from":"кто сказал или пусто"', when: 'чужие слова, отзыв, сообщение, промпт', sfx: 'pop-medium-bubble'},
  icon: {n: 'иконка-акцент с подписью', f: '"icon":"' + 'check|cross|up|down|clock|money|eye|heart|bolt|star|warn|idea|play|chat|phone|sound' + '","title":"1-3 слова"', when: 'названное понятие, эмоция, предупреждение, результат', sfx: 'pop-small-in'},
};
const LEAD = 0.3; // вставка стартует за 0,3 с до якорного слова

// ===== измерение текста (общий canvas) =====
let MC = null;
const mctx = () => { if (!MC) MC = document.createElement('canvas').getContext('2d'); return MC; };
const fnt = (f, size) => `${f[0]} ${Math.round(size * 100) / 100}px ${f[1]}, sans-serif`;
export function textW(f, size, s, ls) { const g = mctx(); g.font = fnt(f, size); try { g.letterSpacing = ls ? ls * size + 'px' : '0px'; } catch (e) {} return g.measureText(String(s)).width; }
// кегль, при котором текст влезает в ширину (не меньше min); over: не влез и при min
function fitS(f, base, s, maxW, min, ls) { const w = textW(f, base, s, ls); if (w <= maxW) return {size: base, over: false}; const k = base * maxW / w; return {size: Math.max(min, k), over: k < min}; }
// перенос по словам в maxW; null, если не влезает в maxL строк или слово шире maxW
// предлоги и союзы не висят в конце строки: склеиваются со следующим словом неразрывным пробелом
const glue = (s) => String(s).replace(/(^|\s)(в|во|на|за|и|а|но|с|со|к|о|об|у|по|до|из|от|не|ни|для|про|без)\s+/gi, '$1$2\u00A0');
function wrapFit(f, size, s, maxW, maxL, ls) { const ws = glue(s).split(/[ \t\n]+/).filter(Boolean), L = []; let cur = '';
  for (const w of ws) { if (textW(f, size, w, ls) > maxW) return null; const t = cur ? cur + ' ' + w : w; if (!cur || textW(f, size, t, ls) <= maxW) cur = t; else { L.push(cur); cur = w; } }
  if (cur) L.push(cur); return L.length <= maxL ? L : null; }
function wrap(f, size, s, maxW, maxL) { const ws = glue(s).split(/[ \t\n]+/).filter(Boolean), L = []; let cur = '';
  for (const w of ws) { const t = cur ? cur + ' ' + w : w; if (!cur || textW(f, size, t) <= maxW) cur = t; else { L.push(cur); cur = w; } }
  if (cur) L.push(cur); if (L.length > maxL) { L.length = maxL; L[maxL - 1] += '…'; } return L; }
// самый крупный кегль из [hi..lo], при котором текст ложится в maxL строк шириной maxW
function bigWrap(f, hi, lo, s, maxW, maxL, ls) { for (let z = hi; z >= lo; z -= 4) { const L = wrapFit(f, z, s, maxW, maxL, ls); if (L) return {size: z, L}; } return {size: lo, L: wrap(f, lo, s, maxW, maxL)}; }
const MINF = 38; // минимальный кегль в единицах кадра 1080

// ===== время ролика =====
function piecesOf(segs) { const P = []; let o = 0; for (const g of segs || []) { P.push({v: g.v || 0, s: g.s, e: g.e, o, z: g.z || 1, zo: g.zo || [0.5, 0.42], fb: g.fb || null, lm: g.lm || null}); o += g.e - g.s; } return P; }
const mapT = (P, v, t) => { for (const q of P) if (q.v == v && t >= q.s - 0.001 && t < q.e) return q.o + (t - q.s); return null; };
// время слова в ролике: начало слова, а если начало вырезано, середина
function wordT(P, words, v, i) { const w = (words[v] || [])[i]; if (!w) return null; const a = mapT(P, v, w.t0); if (a != null) return a; return mapT(P, v, (w.t0 + w.t1) / 2); }
// рамка лица на экране (с учётом зума куска), в долях кадра
function faceOn(q) { if (!q || !q.fb) return null; const [x0, y0, x1, y1] = q.fb, z = q.z || 1, [ox, oy] = q.zo || [0.5, 0.42]; const m = (p, o) => o + (p - o) * z; return [m(x0, ox), m(y0, oy), m(x1, ox), m(y1, oy)]; }
// рамка fb уже расширена замером (faces.js: лоб +15%, подбородок и шея +25% высоты лица); core: само лицо без расширения
const coreOf = (f) => { if (!f) return null; const h = (f[3] - f[1]) / 1.4; return [f[0], f[1] + 0.15 * h, f[2], f[3] - 0.25 * h]; };
// голова целиком: рамка детектора покрывает только лицо, поэтому вверх ещё на 38% высоты лица (волосы, макушка) и в стороны на 10% ширины
export const HEAD_UP = 0.4, HEAD_SIDE = 0.1;
const headOf = (f) => { if (!f) return null; const h = (f[3] - f[1]) / 1.4, w = f[2] - f[0]; return [f[0] - HEAD_SIDE * w, f[1] - (HEAD_UP - 0.15) * h, f[2] + HEAD_SIDE * w, f[3] - 0.15 * h]; }; // низ: подбородок (+10% к рамке лица), шея не запретна
// зона лица за отрезок [a,b]: объединение по кускам с запасом m кадра; mode: 'core' лицо, 'fb' лицо с шеей, 'head' с волосами
// у 'head' запас над волосами половинный, но не меньше полного запаса над самим лицом
function faceZone(P, a, b, m, mode) { let Z = null; for (const q of P) { if (q.o + (q.e - q.s) <= a + 1e-3 || q.o >= b - 1e-3) continue; const f0 = faceOn(q); if (!f0) continue; const f = mode == 'core' ? coreOf(f0) : mode == 'fb' ? f0 : headOf(f0);
    const e = [f[0] - m, mode == 'head' ? Math.min(f[1] - m * 0.84, coreOf(f0)[1] - m) : f[1] - m, f[2] + m, f[3] + m]; Z = Z ? [Math.min(Z[0], e[0]), Math.min(Z[1], e[1]), Math.max(Z[2], e[2]), Math.max(Z[3], e[3])] : e; } return Z; }
const cutsOf = (P) => P.slice(1).map((q) => q.o);
const pieceAt = (P, T) => { for (const q of P) if (T < q.o + q.e - q.s) return q; return P[P.length - 1]; };

// какая карточка у типа: A (светлая у «Орлов») для текстовых, B (тёмная) для иллюстраций
const CARD_A = new Set(['hook', 'section', 'search', 'quote', 'name']);
const cardOf = (it, S) => (CARD_A.has(it.type) ? S.A : S.B);
// «голые» элементы на панели сплита: заголовок, раздел и число рисуются прямо на панели без карточки (как у orloff)
const BARE = new Set(['hook', 'section', 'num']);

// ===== размеры вставок (в единицах кадра) =====
function measure(it, S, FW, bare) {
  const d = it.data, W0 = Math.round(FW <= 1080 ? FW * 0.8 : 864), pad = 52, H = S.head, I = S.ital, H6 = [600, H[1]];
  const t = (s, n = 60) => String(s == null ? '' : s).slice(0, n);
  switch (it.type) {
    case 'num': { const v = numParts(d.value); const s1 = fitS(H, bare ? 250 : 230, v.text, W0 - 2 * pad, 120, -0.03).size;
      const lab = [d.unit, d.label].filter(Boolean).join(' '); const s2 = lab ? bigWrap(I, 92, 52, t(lab), W0 - 2 * pad, 1).size : 0;
      return {w: W0, h: pad * 2 + s1 * 0.74 + (lab ? s2 * 0.95 : 0), f: {s1, s2, lab: t(lab)}}; }
    case 'check': case 'bars': { const its = (d.items || []).slice(0, 5), n = its.length, two = it.type == 'check' && it.cols == 2 && n >= 4, R = (it.type == 'check' ? 118 : 108) - (n >= 4 ? 18 : 0), s0 = d.title ? fitS(H, 58, t(d.title), W0 - 2 * pad, MINF).size : 0;
      const cw = two ? (W0 - 2 * pad - 30) / 2 : W0 - 2 * pad, ind = it.type == 'check' ? 98 : 330, s1 = two ? 48 : 52, y0 = pad + (d.title ? s0 + 26 : 0);
      // сетка: в две колонки короткие пункты, длинный пункт занимает строку целиком (перенос вместо наложения)
      let row = 0, col = 0; const pos = [], tb = [];
      for (const q of its) { const tw = textW(H6, s1, t(q.t, 30)); const full = two && tw > cw - ind; if (full && col) { row++; col = 0; }
        const span = !two || full ? 1 : 0.5, x = pad + col * (cw + 30), aw = span == 1 ? W0 - 2 * pad : cw; pos.push([x, row, aw]);
        tb.push([x + (it.type == 'check' ? ind : 0), y0 + row * R + R / 2 - 6 - s1 * 0.75, Math.min(tw, aw - ind), s1 * 1.1]);
        if (two && span < 1 && col == 0) col = 1; else { row++; col = 0; } }
      if (col) row++;
      const over = its.some((q, i) => textW(H6, s1, t(q.t, 30)) > pos[i][2] - ind + 1);
      return {w: W0, h: y0 + row * R - 10 + pad, over: two && over, ovText: over, tb, f: {s0, s1: over ? Math.min(s1, ...its.map((q, i) => fitS(H6, s1, t(q.t, 30), pos[i][2] - ind, MINF).size)) : s1, n, R, pos, y0}}; }
    case 'pills': { const its = (d.items || []).slice(0, 6), s0 = d.title ? fitS(H, 56, t(d.title), W0 - 2 * pad, MINF).size : 0, s1 = 48, ph = 96, gap = 16, mw = W0 - 2 * pad;
      let x = 0, row = 0; const pos = its.map((q) => { const w = Math.min(mw, textW(H6, s1, t(q.t, 30)) + 72); if (x && x + w > mw) { x = 0; row++; } const r = [x, row]; x += w + gap; return [...r, w]; });
      const y0 = pad + (d.title ? s0 + 30 : 0), tb = pos.map(([x, r, w]) => [pad + x, y0 + r * (ph + gap), w, ph]);
      return {w: W0, h: y0 + (row + 1) * (ph + gap) - gap + pad, tb, ovText: pos.some((q) => q[2] >= mw - 1), f: {s0, s1, ph, gap, pos}}; }
    case 'notx': { const s = Math.min(fitS(H, 66, t(d.a), W0 - 150, MINF).size, fitS(H, 66, t(d.b), W0 - 150, MINF).size); return {w: W0, h: 2 * 150 + 22, f: {s}}; }
    case 'cmp': { const cw = (W0 - 2 * pad - 40) / 2; const sv = Math.min(fitS(H, 140, t(d.a && d.a.value, 14), cw, 60).size, fitS(H, 140, t(d.b && d.b.value, 14), cw, 60).size);
      const sl = Math.min(fitS(H6, 46, t(d.a && d.a.label, 24), cw, MINF).size, fitS(H6, 46, t(d.b && d.b.label, 24), cw, MINF).size); return {w: W0, h: pad * 2 + sl + 26 + sv * 0.78, f: {sv, sl, cw}}; }
    case 'section': case 'hook': { const big = it.type == 'hook', nw = d.num != null ? 130 : 0, maxW = FW * (FW <= 1080 ? 0.88 : 0.5) - (bare ? 0 : 2 * pad) - nw;
      const a = bigWrap(H, big ? 104 : 96, 64, t(d.l1, 40), maxW, 2, -0.02), b = d.l2 ? bigWrap(I, Math.round((big ? 128 : 112) * (S.italK || 1)), 60, t(d.l2, 40), maxW, 1) : {size: 0, L: []};
      const tw = Math.max(...a.L.map((L) => textW(H, a.size, L, -0.02)), ...b.L.map((L) => textW(I, b.size, L)));
      const w = bare ? Math.min(FW * 0.9, tw + nw + 4) : Math.min(FW * 0.9, Math.max(W0, tw + 2 * pad + nw + 4)), hh = a.size * 0.78 + (a.L.length - 1) * a.size * 1.02 + (d.l2 ? b.size * ((S.italOv || 0.68) + 0.14) : 0);
      return {w, h: hh + (bare ? 0 : 2 * pad), f: {s1: a.size, L1: a.L, s2: b.size, L2: b.L, nw, pad: bare ? 0 : pad}}; }
    case 'name': { const s1 = fitS(H, 66, t(d.name, 30), W0 - 100, MINF).size, s2 = d.role ? fitS([500, H[1]], 44, t(d.role, 40), W0 - 100, MINF).size : 0; const w = Math.min(W0, Math.max(textW(H, s1, t(d.name, 30)), d.role ? textW([500, H[1]], s2, t(d.role, 40)) : 0) + 2 * 46 + 14);
      return {w, h: 46 * 2 + s1 * 0.8 + (d.role ? 18 + s2 : 0), f: {s1, s2}}; }
    case 'search': { const s = fitS(H6, 52, t(d.q, 40), W0 - 180, MINF).size; return {w: W0, h: 150, f: {s}}; }
    case 'quote': { const s = 54, L = wrap(H6, s, t(d.text, 120), W0 - 2 * pad, 3); return {w: W0, h: pad * 2 + (d.from ? 58 : 0) + L.length * s * 1.25, f: {s, L}}; }
    case 'icon': { const s = fitS(H, 64, t(d.title, 30), W0 - 40, MINF).size; return {w: Math.max(300, Math.min(W0, textW(H, s, t(d.title, 30)) + 100)), h: 240 + 30 + s + 44, f: {s}}; }
    case 'slider': { const s0 = fitS(H, 54, t(d.label, 30), W0 - 2 * pad - 260, MINF).size; return {w: W0, h: pad * 2 + 110 + 90, f: {s0}}; }
    case 'wave': { const s0 = d.label ? fitS(H, 56, t(d.label, 40), W0 - 2 * pad, MINF).size : 0; return {w: W0, h: pad * 2 + (d.label ? s0 + 30 : 0) + 210, f: {s0}}; }
    default: return {w: W0, h: 200, f: {}};
  }
}
// число из строки: «2,5 раза» → {pre:'', n:2.5, dec:1, post:' раза'}
export function numParts(s) { s = String(s == null ? '' : s).trim(); const m = /(\d[\d\s  ]*(?:[.,]\d+)?)/.exec(s); if (!m) return {text: s, n: null};
  const raw = m[1].replace(/[\s  ]/g, ''), dm = /[.,](\d+)$/.exec(raw), n = parseFloat(raw.replace(',', '.'));
  return {text: s, pre: s.slice(0, m.index), post: s.slice(m.index + m[1].length), n, dec: dm ? dm[1].length : 0, sep: /[.,]/.exec(raw) ? /[.,]/.exec(raw)[0] : ',', big: n >= 10000}; }
function fmtNum(P, x) { if (P.n == null) return P.text; let s = x.toFixed(P.dec); if (P.dec) s = s.replace('.', P.sep); if (P.big) s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ' '); return P.pre + s + P.post; }

// предпочтения зон: «Орлов» ставит графику на светлую панель сверху (видео уезжает вниз, лицо целиком в кадре), как у orloff;
// «Лайм» кладёт стеклянные карточки на видео (над головой или на грудь), панель только если места нет
const ZPREF = {
  orloff: {hook: ['split', 'top'], section: ['split', 'top', 'mid'], name: ['low', 'mid'], search: ['mid', 'split', 'top'], quote: ['mid', 'split', 'top'], icon: ['mid', 'split', 'top'], _: ['split', 'mid', 'top']},
  lime: {hook: ['top', 'split', 'mid'], section: ['top', 'split', 'mid'], name: ['low', 'mid'], _: ['mid', 'top', 'split']},
};

// ===== раскладка =====
// design: {style, title:{l1,l2}, inserts:[{type, v, i (якорное слово), d, zone, hide, data, items:[{v,i}]...}], progress, mood, off}
// ai: S.ai (words, capPh), segs: куски ролика (с fb, lm, z, zo), land: горизонтальный кадр
export function decorOut(design, ai, segs, outDur, land, opt = {}) {
  if (!design || design.off || !segs || !segs.length) return null;
  const S = DSTYLES[design.style] || DSTYLES.lime, FW = land ? 1920 : 1080, FH = land ? 1080 : 1920, P = piecesOf(segs), words = (ai && ai.words) || {}, log = [];
  const dur = outDur || P.reduce((a, q) => a + q.e - q.s, 0), cuts = cutsOf(P);
  const out = {S, FW, FH, land, dur, items: [], caps: [], sfx: [], splits: [], dim: [], prog: !!design.progress, log};
  const yTop = (land ? 0.06 : 0.075) * FH, yBot = (land ? 0.9 : 0.8) * FH, mX = 0.05 * FW, gap = 0.02 * FH;
  const capH = S.twoLevel ? S.capKeySize * 0.82 + S.capSize * 1.05 + 14 : S.capSize * 1.3;
  // 1) вставки по времени
  const raw = [];
  (design.inserts || []).forEach((x, k) => {
    if (x.del || !INSERTS[x.type]) return;
    const Ta = wordT(P, words, x.v || 0, x.i); if (Ta == null) { log.push(`вставка ${k} (${x.type}): якорное слово вырезано, не показана`); return; }
    const items = (x.data && Array.isArray(x.data.items) ? x.data.items : []).map((y) => ({...y, T: y.v != null && y.i != null ? wordT(P, words, y.v, y.i) : null}));
    const Tb = x.data && x.data.vb != null ? wordT(P, words, x.data.vb, x.data.ib) : null;
    let T0 = Math.max(0.05, Ta - LEAD), d = cl(+x.d || 3, 1.5, x.type == 'pause' ? 2.5 : 8);
    const lastItem = Math.max(Ta, ...items.map((y) => y.T || 0), Tb || 0);
    if (INSERTS[x.type].long || Tb) d = Math.max(d, lastItem - T0 + 1.4);
    d = Math.min(d, x.type == 'pause' ? 2.5 : 8);
    // склейка сразу после начала (до 0,35 с) и не позже слова: начинаем ровно на склейке
    for (const c of cuts) if (c > T0 && c - T0 < 0.35 && c <= Ta + 0.001) { T0 = c; break; }
    let T1 = Math.min(dur - 0.05, T0 + d); const dMax = x.type == 'pause' ? 2.5 : 8;
    // конец рядом со склейкой (до 0,5 с): заканчиваем ровно на склейке
    for (const c of cuts) if (Math.abs(T1 - c) < 0.5 && c - T0 >= 1.5 && c - T0 <= dMax) { T1 = c; break; }
    // склейка внутри вставки: картинка (и лицо) за ней другая, поэтому вставка кончается на склейке, если всё её содержимое уже показано
    for (const c of cuts) if (c > T0 + 1.5 && c < T1 - 0.2 && c >= lastItem + 0.5) { T1 = c; break; }
    raw.push({k, type: x.type, T0, T1, Ta, Tb, items, data: x.data || {}, zone: x.zone || 'auto', hide: !!x.hide, sfx: x.sfx});
  });
  raw.sort((a, b) => a.T0 - b.T0);
  // хук-заголовок: первые секунды, уступает первой вставке
  const hook = design.title && design.title.l1 && !design.title.off ? {k: -1, type: 'hook', T0: -0.3, T1: Math.min(3.2, dur - 0.1), Ta: 0.1, items: [], data: {l1: design.title.l1, l2: design.title.l2 || ''}, zone: 'auto'} : null;
  // пауза: не в первые 2 с, не чаще раза в 20 с
  let lastPause = -1e9; const keep = [];
  for (const it of raw) {
    if (it.type == 'pause') { if (it.T0 < 2 || it.T0 - lastPause < 20) { log.push(`пауза на ${it.T0.toFixed(1)} с убрана: ${it.T0 < 2 ? 'в первые 2 с' : 'ближе 20 с к прошлой'}`); continue; } lastPause = it.T0; }
    keep.push(it);
  }
  // по одной вставке за раз: предыдущая укорачивается (не короче 1,5 с), иначе новая убирается
  const seq = [];
  for (const it of keep) {
    const p = seq[seq.length - 1];
    if (p && it.T0 < p.T1 + 0.05) { if (it.T0 - 0.05 - p.T0 >= 1.5) p.T1 = it.T0 - 0.05; else { log.push(`вставка ${it.k} (${it.type}) наложилась на предыдущую, убрана`); continue; } }
    seq.push(it);
  }
  if (hook) { const f = seq[0]; if (f && f.T0 < hook.T1 + 0.05) { if (f.T0 - 0.05 - hook.T0 >= 1.5) hook.T1 = f.T0 - 0.05; else hook.T1 = 0; } if (hook.T1 > hook.T0) seq.unshift(hook); }
  // 2) зона в кадре: по голове (лицо + волосы) за всё время вставки
  const capPH = (S.twoLevel ? S.capSize * 1.15 : S.capSize) * 1.3, capRoom = capPH + 0.04 * FH; // титр стоит на панели под графикой (как у orloff, 0,33-0,40 H) // у «Орлов» титр стоит на панели под графикой (как у orloff, 0,33-0,40 H)
  // place: раскладка одной вставки по зонам (noSplit: без панели); k не меньше 0,92, чтобы текст в карточках оставался 46-52 px
  // лица: куски без замера (кадры не декодировались, детектор не отработал) → безопасный режим для всего, что их задевает
  const known = (a, b) => P.every((q) => q.o + q.e - q.s <= a + 1e-3 || q.o >= b - 1e-3 || q.fb);
  out.facesUnknown = P.filter((q) => !q.fb).length; out.pieces = P.length;
  // вшитые титры/графика исходника: полосы, куда графику не ставим; сплит выключен
  const BURN = {bottom: [0.62, 1], top: [0, 0.3], middle: [0.3, 0.62]}, burned = (design.burned || []).map((z) => BURN[z]).filter(Boolean); out.burned = design.burned || [];
  const hitsBurn = (y, h) => burned.some(([a, b]) => y < b * FH && y + h > a * FH);
  const place = (it, noSplit) => { if (burned.length) noSplit = true; const unk = !known(it.T0, it.T1); const KS = land ? [1, 0.85, 0.72, 0.62] : noSplit ? [1, 0.92, 0.86] : [1, 0.92]; // в горизонтали кадр ниже: карточка может быть мельче в единицах ширины
    const Z = faceZone(P, it.T0, it.T1, 0.06, 'head'), zf = Z ? [Z[0] * FW, Z[1] * FH, Z[2] * FW, Z[3] * FH] : null;
    const Zb = faceZone(P, it.T0, it.T1, 0, 'head'); // голова до подбородка без запаса: после сдвига она целиком в кадре
    let rect = null, zone = null, sc = 1, m = null; it.split = 0; it.panel = 0;
    const zp = ZPREF[S.id] || ZPREF.lime, pref = [...(it.zone != 'auto' && it.zone != 'side' ? [it.zone] : []), ...(zp[it.type] || zp._), 'mid', 'top'].filter((z, i, a) => a.indexOf(z) == i && !(noSplit && z == 'split'));
    if (land) { const i = pref.indexOf('split'); if (i >= 0) pref.splice(i, 1); pref.unshift('side'); } // горизонталь: безопасный вариант, только свободные зоны (бока, над головой, низ), без сплита
    if (unk) pref.splice(0, pref.length, 'band-top', 'band-low'); // лицо не измерено: только верхняя полоса и нижняя треть, без сплита
    const VARS = it.type == 'check' && (it.data.items || []).length >= 4 ? [1, 2] : [1];
    for (const z of pref) {
      const bare = z == 'split' && BARE.has(it.type);
      for (const k of (unk ? [1, 0.85, 0.72] : KS)) for (const cv of VARS) { if (rect) break; it.cols = cv; const m0 = measure(it, S, FW, bare); if (m0.over) continue;
        const w = m0.w * k, h = m0.h * k; let x, y, sh = 0, Pn = 0;
        if (z == 'side') { if (!land) continue; const L = zf ? zf[0] - mX : FW, R = zf ? FW - mX - zf[2] : FW; if (Math.max(L, R) < w) continue; x = L >= R ? Math.max(mX, (zf ? zf[0] : FW) - w - (L - w) / 2) : (zf ? zf[2] : 0) + (R - w) / 2; y = cl(FH * 0.42 - h / 2, yTop, yBot - h); }
        else if (z == 'top') { const lim = zf ? zf[1] - gap : yBot; if (lim - yTop < h) continue; x = (FW - w) / 2; y = yTop + Math.max(0, Math.min((lim - yTop - h) * 0.3, 0.04 * FH)); }
        else if (z == 'mid' || z == 'low') { const from = zf ? Math.max(zf[3] + gap, land ? FH * 0.5 : FH * 0.42) : (land ? FH * 0.55 : FH * 0.5); if (yBot - from < h) continue; x = z == 'low' && !land ? mX : (FW - w) / 2; y = from + Math.min((yBot - from - h) * 0.35, 0.05 * FH); }
        else if (z == 'band-top') { if (yTop + h > 0.3 * FH) continue; x = (FW - w) / 2; y = yTop; }
        else if (z == 'band-low') { const y0 = (land ? 0.64 : 0.66) * FH; if (y0 + h > yBot) continue; x = (FW - w) / 2; y = y0; }
        else if (z == 'split' && land) { if (!zf) continue; const Zc = faceZone(P, it.T0, it.T1, 0, 'head'); Pn = w + 2 * mX; sh = Math.max(0, zf[2] + gap - (FW - Pn)); if (sh > 0.35 * FW || (Zc && Zc[0] * FW - sh < 0.02 * FW)) continue; x = FW - Pn + mX; y = cl(FH * 0.45 - h / 2, yTop, yBot - h); }
        else if (z == 'split') { if (land || !zf) continue; Pn = yTop + h + 0.03 * FH + capRoom; sh = Math.max(0, Pn - zf[1]); if (sh > 0.45 * FH || (Zb && Zb[3] * FH + sh > 0.97 * FH)) continue; x = (FW - w) / 2; y = yTop; }
        else continue;
        // голова (с волосами, запас) не пересекается с графикой; у сплита голова уезжает вниз на sh и под панелью остаётся воздух 5% кадра
        if (zf && z != 'split' && !unk && !(x + w <= zf[0] || x >= zf[2] || y + h <= zf[1] || y >= zf[3])) continue;
        if (hitsBurn(y, h)) continue;
        rect = [x, y, w, h]; zone = z; sc = k; m = m0; if (z == 'split') { it.split = sh; it.panel = Pn; }
      }
      if (rect) break;
    }
    if (!rect) return false;
    it.rect = rect; it.sc = sc; it.m = m; it.zoneUsed = zone; it.bare = zone == 'split' && BARE.has(it.type); return true;
  };
  const placeHookText = (it) => { const m0 = measure(it, S, FW, true), Zc = faceZone(P, it.T0, it.T1, 0.015, 'core'), Zh = faceZone(P, it.T0, it.T1, 0.015, 'head');
    const w = Math.min(m0.w, FW * 0.9), k = w / m0.w, h = m0.h * k, free = (y) => (!Zc || y >= Zc[3] * FH || y + h <= Zh[1] * FH) && !hitsBurn(y, h);
    const ys = [(land ? 0.62 : 0.64) * FH, Math.min((land ? 0.95 : 0.86) * FH - h, (Zc ? Zc[3] * FH + gap : 1e9)), (land ? 0.95 : 0.86) * FH - h, yTop].filter((y) => y >= yTop * 0.6 && y + h <= FH * 0.97);
    const y = ys.find(free) ?? ((land ? 0.95 : 0.86) * FH - h); it.rect = [(FW - w) / 2, y, w, h]; it.sc = k; it.m = m0; it.zoneUsed = 'lowtext'; it.bare = true; return true; };
  for (const it of seq) {
    if (it.type == 'pause') { it.rect = [0, 0, FW, FH]; it.m = measure(it, S, FW); out.items.push(it); continue; }
    if (!place(it)) {
      // хук обязателен: если карточке нет места, крупной строкой без подложки (с тенью) в нижней трети вместо титра, иначе в верхней полосе
      if (it.type == 'hook' && placeHookText(it)) { log.push('хук: места для карточки нет, крупная строка ' + (it.rect[1] > FH / 2 ? 'в нижней трети' : 'в верхней полосе')); out.items.push(it); continue; }
      log.push(`вставка ${it.k} (${it.type}) на ${it.T0.toFixed(1)} с: нет места рядом с лицом, не показана`); continue; }
    out.items.push(it);
  }
  // бюджет сплита: панель не дольше 55% ролика; лишние вставки (сначала самые длинные, хук последним) переезжают на видео (грудь, над головой)
  const splitTime = () => { let tot = 0, end = -1; for (const it of out.items.filter((x) => x.zoneUsed == 'split').sort((a, b) => a.T0 - b.T0)) { const a = Math.max(end, it.T0 - 0.25), b = it.T1 + 0.3; if (b > a) tot += b - a; end = Math.max(end, b); } return tot; };
  for (let guard = 0; guard < 20 && splitTime() > 0.55 * dur; guard++) {
    const cand = out.items.filter((x) => x.zoneUsed == 'split' && x.type != 'hook').sort((a, b) => (b.T1 - b.T0) - (a.T1 - a.T0));
    let moved = false; for (const it of cand) { const keep = {...it, rect: it.rect && it.rect.slice()}; if (place(it, true)) { moved = true; log.push(`вставка ${it.k} (${it.type}) перенесена с панели на видео: сплит не дольше 55% ролика`); break; } Object.assign(it, keep); }
    if (!moved) { log.push('сплит дольше 55% ролика: перенести некуда'); break; }
  }
  // 2б) группы сплита: соседние вставки на панели (промежуток до 1,6 с, между ними нет других) держат панель, видео не прыгает вверх-вниз
  const its = out.items;
  for (let i = 0; i < its.length; i++) { const it = its[i]; if (!it.split && it.zoneUsed != 'split') continue; const g = out.splits[out.splits.length - 1], prev = its[i - 1];
    if (g && prev && prev.zoneUsed == 'split' && it.T0 - g.T1 < 0.5) { const Pn = Math.max(g.P, it.panel), Zg = faceZone(P, g.T0, it.T1, 0.06, 'head'), sh = Math.max(g.sh, it.split, Zg ? Pn - Zg[1] * FH : 0), Zb = faceZone(P, g.T0, it.T1, 0, 'head');
      if ((land || !Zb || Zb[3] * FH + sh <= 0.97 * FH) && Math.abs(it.panel - g.P) < 0.08 * FH && !land) { g.T1 = it.T1; g.sh = sh; g.P = Pn; g.items.push(it); continue; } }
    out.splits.push({T0: it.T0, T1: it.T1, sh: it.split, P: it.panel, items: [it]}); }
  // соседние группы, которые нельзя слить (лицо ушло бы за низ), связываются: панель и видео плавно перетекают из одной высоты в другую
  out.splits.forEach((g, i) => { const n = out.splits[i + 1]; if (n && n.T0 - g.T1 < 0.5 && !its.some((it) => !it.split && it.type != 'pause' && it.T0 < n.T0 && it.T1 > g.T1)) { g.next = n; n.prev = g; } });
  out.spl = []; for (const g of out.splits) { const z = {sh: 0, P: 0}, me = {sh: g.sh, P: g.P}, a = g.prev ? g.prev.mEnd : g.T0 < 0.35 ? 0 : g.T0 - 0.24;
    // панель встаёт на место к появлению графики (въезд 0,5 с до T0+0,1), перетекание к следующей группе идёт во время ухода прошлой графики
    if (!g.prev && g.T0 >= 0.35) out.spl.push({t0: a, t1: g.T0 + 0.1, A: z, B: me, ty: 'in', g}); const hs = !g.prev && g.T0 >= 0.35 ? g.T0 + 0.1 : a;
    if (g.next) { const m0 = Math.max(hs, Math.min(g.T1 - 0.1, g.next.T0 - 0.4)); g.mEnd = Math.max(m0 + 0.4, g.next.T0 + 0.1); out.spl.push({t0: hs, t1: m0, A: me, B: me, ty: 'hold', g}); out.spl.push({t0: m0, t1: g.mEnd, A: me, B: {sh: g.next.sh, P: g.next.P}, ty: 'morph', g}); }
    else { out.spl.push({t0: hs, t1: g.T1 - 0.2, A: me, B: me, ty: 'hold', g}); out.spl.push({t0: g.T1 - 0.2, t1: g.T1 + 0.15, A: me, B: z, ty: 'out', g}); } } // панель уходит вместе с последней графикой
  for (const g of out.splits) for (const it of g.items) { it.split = g.sh; it.panel = g.P; it.grp = g; if (land) { it.rect[0] = FW - g.P + (g.P - it.rect[2]) / 2; continue; } const room = g.P - capRoom - 0.03 * FH - yTop; it.rect[1] = yTop + Math.max(0, (room - it.rect[3]) / 2); }
  for (const g of out.splits) g.cyS = g.P - 0.028 * FH - capPH / 2; // на панели титр в одну строку
  // 3) титры: фразы, позиция под лицом, читаемость по яркости фона под титром (замер кадров faces.js: lm = [низ ср., низ разброс, верх ср., верх разброс])
  const C = opt.noCaps ? [] : capsOut(ai.capPh, words, segs);
  const modeOf = (q, top) => { const lm = q && q.lm; if (!lm) return {mode: 'lt', dim: S.id == 'lime' ? 0.42 : 0.36}; const m = top ? lm[2] : lm[0], sd = top ? lm[3] : lm[1];
    if (S.id == 'orloff' && m > 0.6 && sd < 0.17) return {mode: 'dk', dim: 0}; // светлый спокойный фон: тёмный текст с мягким светлым ореолом (как у orloff)
    return {mode: 'lt', dim: m > 0.5 || sd > 0.22 ? 0.5 : m > 0.32 ? 0.34 : 0}; }; // иначе белый с мягкой тенью, на ярком или пёстром низе лёгкое затемнение
  // позиция титра считается отдельно на каждом куске (лицо на разных кусках в разных местах): на склейке титр может сменить место вместе с картинкой
  const capPos = (a, b) => { const Z = faceZone(P, a, b, 0.015, 'core'), Zh = faceZone(P, a, b, 0.015, 'head'), zf = Z ? [Z[1] * FH, Z[3] * FH] : null;
    const lo = land ? 0.86 * FH : 0.64 * FH, hi = land ? 0.9 * FH : 0.8 * FH; let cy = lo, top = false;
    // под лицом (зона груди), иначе над головой, иначе ниже обычного (до 0,86 высоты: лицо важнее интерфейса Reels)
    // титр никогда не на лице: по порядку под подбородком (грудь), у нижнего края, над головой, в верхней полосе; если всюду лицо, титр на этом куске не показывается
    if (zf) { const fr = (y) => y - capH / 2 >= zf[1] || y + capH / 2 <= zf[0];
      const C2 = [[cl(zf[1] + 0.02 * FH + capH / 2, lo, hi), false], [(land ? 0.95 : 0.87) * FH - capH / 2, false], [Zh[1] * FH - 0.02 * FH - capH / 2, true], [(land ? 0.06 : 0.1) * FH + capH / 2, true]].filter(([y]) => y - capH / 2 >= 0.04 * FH && y + capH / 2 <= 0.97 * FH && !(burned.length && hitsBurn(y - capH / 2, capH)));
      const c0 = C2.find(([y]) => fr(y)); if (!c0) return {T0: a, T1: b, cy: null, hidden: true, mode: 'lt'}; cy = c0[0]; top = c0[1]; }
    return {T0: a, T1: b, cy, mode: modeOf(pieceAt(P, (a + b) / 2), top).mode}; };
  C.forEach((c, j) => {
    const n = C[j + 1]; let e = c.T1 + 0.7; if (n) e = Math.min(e, n.T0); e = Math.max(c.T1, e);
    const parts = []; for (const q of P) { const a = Math.max(c.T0, q.o), b = Math.min(e, q.o + q.e - q.s); if (b - a < 1e-3) continue; const x = capPos(a + 1e-3, b - 1e-3); x.T0 = a; x.T1 = b; const L = parts[parts.length - 1];
      if (L && (L.cy == null ? x.cy == null : x.cy != null && Math.abs(L.cy - x.cy) < 2) && L.mode == x.mode) L.T1 = b; else parts.push(x); }
    if (!parts.length) parts.push(capPos(c.T0, e));
    const g = out.splits.find((s) => c.T0 < s.T1 && e > s.T0);
    out.caps.push({T0: c.T0, T1: e, cy: parts[0].cy, mode: parts[0].mode, parts, cyS: g ? g.cyS : null, words: c.words, k: c.k});
  });
  // затемнение низа по кускам (там, где титр белый на ярком/пёстром фоне); плавно 0,3 с на стыках
  if (C.length) { for (const q of P) { const qe = q.o + q.e - q.s, c0 = out.caps.find((c) => c.T0 < qe && c.T1 > q.o); if (!c0) continue; const fc = coreOf(faceOn(q)); if (fc && fc[3] > 0.55) continue; // лицо внизу кадра не затемняем
    if (!out.caps.some((c) => (c.parts || [c]).some((pt) => pt.T0 < qe && pt.T1 > q.o && pt.cy > 0.6 * FH))) continue; const md = modeOf(q, false); if (md.dim > 0 && md.mode == 'lt') out.dim.push({T0: q.o, T1: q.o + q.e - q.s, a: md.dim}); } }
  // 4) звуки на видимые события: вставка, галочка, хук, пауза, сплит; плотность и без повторов подряд
  const mood = design.mood || 'мягко';
  if (mood != 'без звуков') {
    const ev = [];
    for (const it of out.items) {
      if (it.sfx === false) continue;
      let id = it.type == 'hook' ? 'impact-medium-soft' : INSERTS[it.type].sfx, T = it.T0 + 0.06;
      if (it.type == 'num') { const u = String((it.data.unit || '') + ' ' + (it.data.label || '') + ' ' + it.data.value).toLowerCase(); id = /₽|\$|(^|[\s(])(руб|долл|евро|деньг|цен[аыуе]?(\s|$)|стоимост|заработ)/.test(u) ? 'money-register' : /сек|мин|час|дн|недел|месяц|год|лет/.test(u) ? 'time-timer' : 'data-countup-short'; T = it.T0 + 0.1; }
      if (it.type == 'notx') T = (it.Tb || it.T0 + 0.8) + 0.05;
      if (it.type == 'check') { const last = it.items.filter((y) => y.T != null).pop(); T = last ? last.T + 0.25 : it.T0 + 0.06; }
      ev.push({T, id, pri: it.type == 'pause' || it.type == 'hook' || it.type == 'num' ? 2 : 1});
    }
    ev.sort((a, b) => a.T - b.T);
    const maxN = Math.max(2, Math.round(dur / 60 * (mood == 'энергично' ? 12 : 9))), alt = {'impact-light-soft': 'pop-medium-bubble', 'pop-small-in': 'digital-blip-subtle', 'data-countup-short': 'impact-light-soft', 'digital-blip-subtle': 'pop-small-in', 'click-snap-soft': 'pop-small-in', 'pop-medium-bubble': 'impact-light-soft'};
    let last = null;
    for (const x of ev) { if (last && x.T - last.T < 1.8) continue; if (last && last.id == x.id) x.id = alt[x.id] || 'impact-light-soft'; if (out.sfx.length >= maxN) break; out.sfx.push({T: r3(Math.max(0.05, x.T)), id: x.id, vol: sfxVol(x.id)}); last = x; }
  }
  return out;
}
// громкость звука: пик около -21 dBFS (речь нормализуется к -14 LUFS, пики речи около -3 dBFS)
const PEAK = {'bass-808-short': -14.8, 'boom-hit-soft': -18.5, 'celebration-popper': -3.9, 'click-snap-soft': -9.4, 'data-countup-short': -11.4, 'digital-blip-subtle': -16.7, 'impact-light-soft': -11.8, 'impact-medium-soft': -8.6, 'mechanical-shutter-light': -12.3, 'money-register': -10, 'notification-failure-pluck': -11.5, 'notification-success-soft': -17.4, 'pop-medium-bubble': -11.4, 'pop-small-in': -8.2, 'props-scissors': -11.2, 'riser-1s-soft': -16.2, 'shimmer-short-soft': -13.6, 'time-timer': -15, 'tone-ding-high': -18.8, 'writing-highlighter': -20.9};
export const sfxVol = (id) => r3(cl(Math.pow(10, (-21 - (PEAK[id] ?? -12)) / 20), 0.05, 1));

// ===== проверки кодом =====
export function decorChecks(D, segs) {
  if (!D) return [];
  const P = piecesOf(segs), {FW, FH} = D, R = [], add = (name, ok, note) => R.push({name, ok, note: note || ''});
  const inter = (r, f) => { if (!f) return 0; const x0 = Math.max(r[0], f[0] * FW), x1 = Math.min(r[0] + r[2], f[2] * FW), y0 = Math.max(r[1], f[1] * FH), y1 = Math.min(r[1] + r[3], f[3] * FH); return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0; };
  // голова (лицо + волосы, запас 6%): ни вставка, ни панель сплита её не закрывают; у сплита голова сдвинута вниз
  const unkI = new Set(), unkC = new Set(); let hid = 0;
  let bad = []; for (const it of D.items) { if (it.type == 'pause') continue; const sh = (it.split || 0) / FH; for (const q of P) { if (q.o + q.e - q.s <= it.T0 + 1e-3 || q.o >= it.T1 - 1e-3) continue; const f0 = faceOn(q), f = headOf(f0); if (!f) { unkI.add(it.type + '@' + it.T0.toFixed(1)); continue; } const dx = D.land ? -(it.split || 0) / FW : 0, dy = D.land ? 0 : sh, z = [f[0] - 0.06 + dx, Math.min(f[1] - 0.05, coreOf(f0)[1] - 0.06) + dy, f[2] + 0.06 + dx, f[3] + 0.06 + dy];
      if (inter(it.rect, z) > 0 || (it.panel && (D.land ? (FW - it.panel) / FW < f[2] + dx : it.panel / FH > f[1] + sh))) { bad.push(it.type + '@' + it.T0.toFixed(1)); break; } }
    if (sh && !D.land) { const fb = faceZone(P, it.T0, it.T1, 0, 'head'); if (fb && fb[3] + sh > 0.99) bad.push(it.type + '@' + it.T0.toFixed(1) + ' лицо уехало за низ'); } }
  // где лицо не измерено, проверка не может быть зелёной: «не проверено» (ok: null) с пояснением
  const fx = (name, bad, unk, extra) => add(name, bad.length ? false : unk.size ? null : true, bad.length ? bad.slice(0, 6).join(', ') : unk.size ? `не проверено: лицо не измерено (${[...unk].slice(0, 4).join(', ')})` : extra || '');
  fx('вставки не закрывают лицо и волосы', bad, unkI);
  bad = []; for (const c of D.caps) { if (capHidden(D, c)) continue; for (const pt of c.parts || [c]) { if (pt.cy == null) { hid++; continue; } const r = capRect(D, c, pt.cy); for (const q of P) { if (q.o + q.e - q.s <= pt.T0 + 1e-3 || q.o >= pt.T1 - 1e-3) continue; const f = coreOf(faceOn(q)); if (!f) { unkC.add(pt.T0.toFixed(1)); continue; } if (inter(r, f) > 0) { bad.push(pt.T0.toFixed(1)); break; } } }
    if (c.cyS != null && D.splits.some((g) => c.T0 < g.T1 && c.T1 > g.T0)) { const g = D.splits.find((s) => c.T0 < s.T1 && c.T1 > s.T0), r2 = capRect(D, c, c.cyS, true); for (const it of g.items) { const a = it.rect; if (c.T0 < it.T1 && c.T1 > it.T0 && !(r2[1] >= a[1] + a[3] || r2[1] + r2[3] <= a[1])) { bad.push(c.T0.toFixed(1) + ' на графике'); break; } } } }
  fx('титры не на лице и не на графике', bad, unkC, hid ? `титр спрятан на ${hid} кусках: лицо занимает весь кадр` : '');
  bad = D.items.filter((it) => it.type != 'pause' && (it.rect[0] < 0.05 * FW - 1 || it.rect[1] < 0.05 * FH - 1 || it.rect[0] + it.rect[2] > 0.95 * FW + 1 || it.rect[1] + it.rect[3] > 0.95 * FH + 1)).map((it) => it.type);
  add('тексты в полях 5%', !bad.length, bad.join(', '));
  // пустая панель сплита (нет ни одной вставки на экране) не дольше 0,3 с подряд
  { let run = 0, mx = 0, at = 0; for (let T = 0; T < D.dur; T += 0.02) { const st = splitState(D, T), busy = D.items.some((it) => it.type != 'pause' && T >= it.T0 && T < it.T1); if (st && st.P > 0.05 * FH && !busy) { run += 0.02; if (run > mx) { mx = run; at = T - run; } } else run = 0; }
    add('пустая панель не дольше 0,3 с', mx <= 0.31, mx > 0.02 ? `${mx.toFixed(2)} с с ${at.toFixed(1)} с` : ''); }
  // тексты внутри вставки: не пересекаются друг с другом и не выходят за карточку
  bad = []; for (const it of D.items) { const m = it.m; if (!m || it.type == 'pause') continue; if (m.ovText) { bad.push(it.type + ': текст шире места'); continue; } const tb = m.tb || [];
    if (tb.some((r) => r[0] < -1 || r[1] < -1 || r[0] + r[2] > m.w + 1 || r[1] + r[3] > m.h + 1)) bad.push(it.type + ': за краем');
    for (let i = 0; i < tb.length; i++) for (let j = i + 1; j < tb.length; j++) { const a = tb[i], b = tb[j]; if (a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]) bad.push(it.type + ': пункты ' + (i + 1) + ' и ' + (j + 1)); } }
  add('тексты внутри вставок не пересекаются и в карточке', !bad.length, bad.join(', '));
  bad = D.items.filter((it) => it.type != 'pause' && !it.bare && it.rect[2] < 0.6 * FW && !['name', 'icon'].includes(it.type) && !D.land).map((it) => it.type + ' ' + Math.round(it.rect[2] / FW * 100) + '%');
  add('карточки крупные (от 60% ширины)', !bad.length, bad.join(', '));
  bad = []; for (let i = 1; i < D.caps.length; i++) if (D.caps[i].T0 < D.caps[i - 1].T1 - 0.001) bad.push(D.caps[i].T0.toFixed(2)); add('одна фраза титров в момент', !bad.length, bad.join(', '));
  bad = D.items.filter((it) => it.type != 'hook' && (it.T0 < it.Ta - 0.5 - 1e-3 || it.T0 > it.Ta + 1e-3)).map((it) => it.type + '@' + it.T0.toFixed(1)); add('вставка за 0-0,5 с до якорного слова', !bad.length, bad.join(', '));
  const cuts = cutsOf(P); bad = D.items.filter((it) => cuts.some((c) => (c - it.T0 > 0 && c - it.T0 < 0.3) || (it.T1 - c > 0.01 && it.T1 - c < 0.3))).map((it) => it.type + '@' + it.T0.toFixed(1)); add('вставки не рвутся на склейке', !bad.length, bad.join(', '));
  bad = D.items.filter((it) => { const d = it.T1 - it.T0; return it.type == 'pause' ? d > 2.55 : d < 1.4 || d > 8.05; }).map((it) => it.type + ' ' + (it.T1 - it.T0).toFixed(1)); add('длительности вставок', !bad.length, bad.join(', '));
  const pz = D.items.filter((it) => it.type == 'pause'); add('пауза не чаще раза в 20 с', pz.every((p, i) => p.T0 >= 2 && (!i || p.T0 - pz[i - 1].T0 >= 20)), pz.length + ' шт.');
  // плотность: промежутки без смены на экране (вставка, склейка со сменой зума)
  const evs = [0, D.dur]; D.items.forEach((it) => evs.push(it.T0, it.T1)); P.forEach((q, i) => { if (i) evs.push(q.o); }); /* склейка тоже смена картинки */ evs.sort((a, b) => a - b);
  let mx = 0, at = 0; for (let i = 1; i < evs.length; i++) { const g = evs[i] - evs[i - 1]; if (g > mx) { mx = g; at = evs[i - 1]; } }
  add('смена на экране не реже 8 с', mx <= 8.01, `самый длинный промежуток ${mx.toFixed(1)} с с ${at.toFixed(1)} с`);
  const pm = D.sfx.length / Math.max(1, D.dur / 60); let rep = 0; for (let i = 1; i < D.sfx.length; i++) if (D.sfx[i].id == D.sfx[i - 1].id) rep++;
  add('звуков не больше 12 в минуту, без повторов подряд', pm <= 12.01 && !rep, `${D.sfx.length} шт., ${pm.toFixed(1)}/мин${rep ? ', повторов ' + rep : ''}`);
  return R;
}
// титр спрятан целиком (под паузой, вставкой на груди или вставкой с теми же словами)
function capHidden(D, c) { return D.items.some((it) => (it.type == 'pause' || it.hide || ['mid', 'low', 'lowtext'].includes(it.zoneUsed) || (D.land && it.zoneUsed != 'side' && it.rect[1] + it.rect[3] > D.FH * 0.7)) && it.T0 <= c.T0 + 0.05 && it.T1 >= c.T1 - 0.05); }
function capRect(D, c, cy, panel) { const S = D.S, two = !panel && S.twoLevel && c.words.some((x) => x.key) && c.words.length > 1, n = c.words.map((w) => w.w).join(' ');
  const w = Math.min(D.FW * 0.88, textW(two ? S.capB : S.cap, two ? S.capKeySize : S.capSize, n) * (two ? 0.6 : 1) + 40); const h = two ? S.capKeySize * 0.82 + S.capSize * 1.05 + 14 : S.capSize * 1.3; return [(D.FW - w) / 2, cy - h / 2, w, h]; }

// ===== рисование =====
const ICONS = {check: ['s', 'M5 12.5l4.5 4.5L19 7.5'], cross: ['s', 'M6 6l12 12M18 6L6 18'], up: ['s', 'M4 17l6-6 4 4 6-7M14 8h6v6'], down: ['s', 'M4 7l6 6 4-4 6 7M14 16h6v-6'],
  clock: ['s', 'M12 3a9 9 0 1 0 0.01 0zM12 7v5l3.5 2'], eye: ['s', 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0.01 0z'], heart: ['f', 'M12 21s-7.5-4.6-9.6-9.2A5.2 5.2 0 0 1 12 6.4a5.2 5.2 0 0 1 9.6 5.4C19.5 16.4 12 21 12 21z'],
  bolt: ['f', 'M13.5 2L4 14h7l-1.5 8L20 10h-7z'], star: ['f', 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z'], warn: ['s', 'M12 3.5L2.5 20.5h19zM12 10v4.5M12 17.6v.4'],
  idea: ['s', 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z'], play: ['f', 'M8 5v14l11-7z'], chat: ['s', 'M4 5h16v11H10l-6 4z'], phone: ['s', 'M7.5 2.5h9v19h-9zM11 18.5h2'],
  sound: ['s', 'M3 10v4M7 7v10M11 4v16M15 8v8M19 10.5v3'], money: ['t', '₽']};
const P2 = {}; const path = (d) => P2[d] || (P2[d] = new Path2D(d));

// сплит в момент T: группа и доля въезда k (въезд 0,5 с с T0-0,25, выезд 0,4 с с T1-0,1)
// сплит в момент T: {sh сдвиг видео, P высота панели, full: панель стоит (не едет), g группа}; въезд 0,5 с, выезд 0,4 с, перетекание между связанными группами
function splitState(D, T) { if (!D || !D.spl) return null; for (const x of D.spl) { if (T < x.t0 || T >= x.t1) continue; const p = x.ty == 'in' ? eOut3((T - x.t0) / (x.t1 - x.t0)) : x.ty == 'hold' ? 0 : eIO((T - x.t0) / (x.t1 - x.t0));
    return {sh: x.A.sh + (x.B.sh - x.A.sh) * p, P: x.A.P + (x.B.P - x.A.P) * p, full: x.ty == 'hold', g: x.g}; } return null; }
// сдвиг видео вниз (в единицах кадра) в момент T: тот же в плеере и в сборке MP4
export function splitAt(D, T) { const s = splitState(D, T); return s && !D.land ? s.sh : 0; }
// сдвиг видео [x, y] в единицах кадра: вертикаль вниз, горизонталь влево (панель справа)
export function splitXY(D, T) { const s = splitState(D, T); return !s ? [0, 0] : D.land ? [-s.sh, 0] : [0, s.sh]; }
function dimAt(D, T) { let a = 0; for (const d of D.dim) { if (T < d.T0 - 0.15 || T > d.T1 + 0.15) continue; a = Math.max(a, d.a * cl(Math.min((T - d.T0 + 0.15) / 0.3, (d.T1 + 0.15 - T) / 0.3))); } return a; }
export function drawDecor(g, W, H, T, D) {
  g.clearRect(0, 0, W, H);
  if (!D) return;
  const k = W / D.FW, S = D.S, FW = D.FW, FH = D.FH; g.save(); g.scale(k, k);
  let capHide = false, pauseOn = false;
  for (const it of D.items) if (T >= it.T0 && T < it.T1) { if (it.type == 'pause') pauseOn = true; if (it.type == 'pause' || it.hide || it.zoneUsed == 'mid' || it.zoneUsed == 'low' || it.zoneUsed == 'lowtext' || (D.land && it.zoneUsed != 'side' && it.rect[1] + it.rect[3] > FH * 0.7)) capHide = true; }
  // мягкое затемнение низа под белыми титрами (только где фон яркий или пёстрый)
  const da = dimAt(D, T); if (da > 0.01 && !pauseOn) { const gr = g.createLinearGradient(0, FH * 0.5, 0, FH); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, `rgba(0,0,0,${(da * 0.6).toFixed(3)})`); gr.addColorStop(1, `rgba(0,0,0,${da.toFixed(3)})`); g.fillStyle = gr; g.fillRect(0, FH * 0.5, FW, FH * 0.5); }
  // панель сплита: видео уехало вниз на sh*k, панель стиля занимает верх
  const st = splitState(D, T);
  if (st && st.P > 1 && D.land) { const pw = st.P, x0 = FW - pw; const gr = g.createLinearGradient(x0, 0, FW, 0); S.panel.forEach((c, i) => gr.addColorStop(i / (S.panel.length - 1), c)); g.fillStyle = gr; g.fillRect(x0, 0, pw + 1, FH);
    const sg = g.createLinearGradient(x0, 0, x0 - 28, 0); sg.addColorStop(0, 'rgba(0,0,0,.22)'); sg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = sg; g.fillRect(x0 - 28, 0, 28, FH); if (!st.full) capHide = true; }
  else if (st && st.P > 1) { const ph = Math.max(st.P, st.sh); const gr = g.createLinearGradient(0, 0, 0, ph); S.panel.forEach((c, i) => gr.addColorStop(i / (S.panel.length - 1), c)); g.fillStyle = gr; g.fillRect(0, 0, FW, ph + 1);
    const rg = g.createRadialGradient(FW / 2, ph * 0.42, 10, FW / 2, ph * 0.42, FW * 0.7); rg.addColorStop(0, S.id == 'orloff' ? 'rgba(255,255,255,.7)' : 'rgba(198,255,61,.05)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = rg; g.fillRect(0, 0, FW, ph);
    const sg = g.createLinearGradient(0, ph, 0, ph + 28); sg.addColorStop(0, 'rgba(0,0,0,.22)'); sg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = sg; g.fillRect(0, ph, FW, 28);
    if (!st.full) capHide = true; }
  for (const it of D.items) { if (T < it.T0 || T >= it.T1) continue; try { drawItem(g, it, T, D); } catch (e) {} }
  if (!capHide) drawCap(g, T, D, st && st.full ? st : null);
  if (D.prog) { g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(0, 0, FW, 8); g.fillStyle = S.prog; g.fillRect(0, 0, FW * cl(T / D.dur), 8); }
  g.restore();
}

function anim(it, T, S) {
  const pi = (T - it.T0) / S.enter, po = (T - (it.T1 - S.exit)) / S.exit, ei = S.ease(pi), eo = eIn2(po);
  return {a: cl(cl(pi * 1.6) * (1 - eo)), y: S.dy * (1 - ei) + S.dyOut * eo, b: S.blurIn * (1 - ei) + S.blurOut * cl(po), s: S.sc0 + (1 - S.sc0) * ei, ei};
}
// внутренний элемент: вход за 0,35 с от t
const sub = (T, t, d = 0.35) => (t == null ? 1 : eOut3((T - t) / d));
function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2))); }
// карточка с тенью рисуется один раз в запасной canvas (размытая тень дорогая) и дальше копируется: предпросмотр без просадок
const CC = new Map();
function card(g, x, y, w, h, A, r, sh) {
  if (sh && typeof document != 'undefined' && w > 0 && h > 0) { const key = [Math.round(w), Math.round(h), Math.round(r), A.bg.join(), A.line].join('|'); let c = CC.get(key);
    if (!c) { const M = 80; c = document.createElement('canvas'); c.width = Math.ceil(w + 2 * M); c.height = Math.ceil(h + 2 * M); const cg = c.getContext('2d'); if (cg && cg.roundRect) { cardRaw(cg, M, M, w, h, A, r, true); if (CC.size > 60) CC.delete(CC.keys().next().value); CC.set(key, c); } else c = null; }
    if (c) { g.drawImage(c, x - 80, y - 80); return; } }
  cardRaw(g, x, y, w, h, A, r, sh);
}
function cardRaw(g, x, y, w, h, A, r, sh) {
  if (sh) { g.save(); g.shadowColor = 'rgba(8,20,14,.30)'; g.shadowBlur = 48; g.shadowOffsetY = 22; }
  const L = A.bg.length, gr = L > 2 ? g.createLinearGradient(x, y, x + w, y + h) : g.createLinearGradient(x, y, x, y + h); A.bg.forEach((c, i) => gr.addColorStop(i / (L - 1), c));
  rr(g, x, y, w, h, r); g.fillStyle = gr; g.fill(); if (sh) g.restore();
  g.lineWidth = 1.5; g.strokeStyle = A.line; rr(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, r); g.stroke();
}
function txt(g, s, x, y, f, size, col, al, ls) { g.font = fnt(f, size); try { g.letterSpacing = ls ? ls * size + 'px' : '0px'; } catch (e) {} g.textAlign = al || 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = col; g.fillText(String(s), x, y); }
function gradFill(g, S, x0, w) { const gr = g.createLinearGradient(x0, 0, x0 + w, 0); S.grad.forEach(([o, c]) => gr.addColorStop(o, c)); return gr; }
// заголовок: жирные строки (в «Орлов» градиент к концу строки) + курсивная строка с заходом на первую; строки входят по очереди
function title2(g, it, T, x, y, w, f, S, cols, al) {
  const H = S.head, I = S.ital, s1 = f.s1, s2 = f.s2; let yb = y + s1 * 0.78;
  f.L1.forEach((L, i) => { const p = sub(T, it.T0 + 0.05 + i * 0.12, 0.45); g.save(); g.globalAlpha *= p; const tw = textW(H, s1, L, -0.02), cx = al == 'center' ? x + w / 2 : x, x0 = al == 'center' ? cx - tw / 2 : cx;
    txt(g, L, cx, yb + (1 - p) * 14, H, s1, S.grad && cols.grad ? gradFill(g, S, x0, tw) : cols.title, al, -0.02); g.restore(); if (i < f.L1.length - 1) yb += s1 * 1.02; });
  f.L2.forEach((L) => { const p = sub(T, it.T0 + 0.05 + f.L1.length * 0.12 + 0.05, 0.5); g.save(); g.globalAlpha *= p; if (p < 0.98) g.filter = `blur(${((1 - p) * 10).toFixed(1)}px)`; txt(g, L, al == 'center' ? x + w / 2 : x, yb + s2 * (S.italOv || 0.68) + (1 - p) * 10, I, s2, cols.ital, al); g.restore(); });
}
function drawItem(g, it, T, D) {
  const S = D.S, d = it.data, f = it.m.f, [x, y, w, h] = it.rect, sc = it.sc || 1;
  if (it.type == 'pause') return drawPause(g, it, T, D);
  const a = anim(it, T, S); if (a.a <= 0.003) return;
  g.save(); g.globalAlpha = a.a;
  if (a.b > 0.4) g.filter = `blur(${(a.b * D.FW / 1080).toFixed(1)}px)`;
  const cx = x + w / 2, cy = y + h / 2; g.translate(cx, cy + a.y); g.scale(sc * a.s, sc * a.s); g.translate(-it.m.w / 2, -it.m.h / 2);
  const Wm = it.m.w, Hm = it.m.h, pad = 52, A = cardOf(it, S), H6 = [600, S.head[1]];
  switch (it.type) {
    case 'hook': case 'section': {
      if (!it.bare) card(g, 0, 0, Wm, Hm, S.A, S.r, true);
      const p0 = f.pad; let x0 = p0;
      if (d.num != null) { const r0 = 52, ccy = p0 + f.s1 * 0.4; g.beginPath(); g.arc(p0 + r0, ccy, r0, 0, 7); g.fillStyle = S.id == 'orloff' ? '#1C4A36' : S.A.acc; g.fill(); txt(g, String(d.num), p0 + r0, ccy + 21, S.head, 60, S.id == 'orloff' ? '#FFFFFF' : S.A.ink, 'center'); x0 = p0 + f.nw; }
      const lt = it.zoneUsed == 'lowtext'; if (lt) { g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 18; g.shadowOffsetY = 2; }
      const cols = lt ? {title: '#FFFFFF', ital: S.pauseAcc, grad: false} : it.bare ? {title: S.bare.title, ital: S.bare.ital, grad: true} : {title: S.A.title, ital: S.A.ital, grad: true};
      title2(g, it, T, x0, p0, Wm - x0 - p0, f, S, cols, d.num != null ? 'left' : 'center'); break; }
    case 'num': {
      if (!it.bare) card(g, 0, 0, Wm, Hm, A, S.r, true);
      const P = numParts(d.value), Tl = (it.Ta || it.T0) + 0.12, p = P.n == null ? 1 : eOut3((T - (Tl - 0.85)) / 0.9);
      const s = fmtNum(P, P.n == null ? 0 : P.n * p), full = fmtNum(P, P.n || 0);
      // ширина по полному числу, цифры не прыгают: рисуем от левого края полной строки
      const tw = textW(S.head, f.s1, full, -0.03), x0 = (Wm - tw) / 2, yb = pad + f.s1 * 0.74;
      const col = it.bare ? (S.grad ? gradFill(g, S, x0, tw) : S.bare.num) : A.acc;
      txt(g, s, x0, yb, S.head, f.s1, col, 'left', -0.03);
      if (f.lab) { const pl = sub(T, Tl + 0.1, 0.5); g.save(); g.globalAlpha *= pl; txt(g, f.lab, Wm / 2, yb + f.s2 * 0.78 + (1 - pl) * 10, S.ital, f.s2, it.bare ? S.bare.ital : A.ital, 'center'); g.restore(); }
      break; }
    case 'check': case 'bars': {
      card(g, 0, 0, Wm, Hm, A, S.r, true); let yy = pad;
      if (d.title) { txt(g, String(d.title).slice(0, 60), pad, yy + f.s0 * 0.78, S.head, f.s0, A.title, 'left'); yy += f.s0 + 26; g.fillStyle = A.line; g.fillRect(pad, yy - 12, Wm - 2 * pad, 1.5); }
      const its = it.items.slice(0, 5), mxv = Math.max(1e-6, ...its.map((y0) => +y0.n || 0));
      its.forEach((q, i) => {
        // пункт появляется на своём слове (или по очереди с шагом 0,14 с, если слова нет), галочка через 0,1 с
        const [px, ri, aw] = f.pos[i] || [pad, i, Wm - 2 * pad];
        const tq = q.T != null ? q.T : it.T0 + 0.35 + i * 0.14, row = f.y0 + ri * f.R, p = sub(T, tq - 0.15, 0.35); if (p <= 0) return;
        g.save(); g.globalAlpha *= p; g.translate(0, (1 - p) * 16);
        if (it.type == 'check') {
          const r0 = 32, ccx = px + r0, ccy = row + f.R / 2 - 6, pc = sub(T, tq + 0.1, 0.3);
          g.beginPath(); g.arc(ccx, ccy, r0, 0, 7); g.lineWidth = 3.5; g.strokeStyle = A.dim; g.stroke();
          if (T >= tq + 0.1) { g.beginPath(); g.arc(ccx, ccy, r0 * (0.6 + 0.4 * pc), 0, 7); g.fillStyle = A.acc; g.fill(); g.save(); g.translate(ccx - 18, ccy - 18); g.scale(1.5, 1.5); g.lineWidth = 3.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = A.ink; g.setLineDash([24, 24]); g.lineDashOffset = 24 * (1 - pc); g.stroke(path(ICONS.check[1])); g.restore(); }
          txt(g, String(q.t).slice(0, 30), px + 98, ccy + f.s1 * 0.36, H6, f.s1, A.fg, 'left');
        } else {
          const bx = pad + 300, bw = Wm - pad - bx - 120, pb = sub(T, tq, 0.8), vv = +q.n || 0;
          txt(g, String(q.t).slice(0, 30), pad, row + 58, H6, Math.min(f.s1, 46), A.fg, 'left');
          rr(g, bx, row + 30, bw, 34, 17); g.fillStyle = A.line; g.fill();
          rr(g, bx, row + 30, Math.max(34, bw * (vv / mxv) * pb), 34, 17); g.fillStyle = A.acc; g.fill();
          txt(g, String(q.n ?? ''), Wm - pad, row + 62, S.head, 48, A.fg, 'right');
        }
        g.restore();
      });
      break; }
    case 'pills': {
      card(g, 0, 0, Wm, Hm, A, S.r, true); let yy = pad;
      if (d.title) { txt(g, String(d.title).slice(0, 60), pad, yy + f.s0 * 0.78, S.head, f.s0, A.title, 'left'); yy += f.s0 + 30; }
      it.items.slice(0, 6).forEach((q, i) => {
        const tq = q.T != null ? q.T : it.T0 + 0.35 + i * 0.14; const p = sub(T, tq - 0.12, 0.35); if (p <= 0) return; const [px, row, pw] = f.pos[i] || [0, 0, 200];
        g.save(); g.globalAlpha *= p; const py = yy + row * (f.ph + f.gap) + (1 - p) * 16;
        rr(g, pad + px, py, pw, f.ph, f.ph / 2); g.fillStyle = A.acc; g.fill();
        txt(g, String(q.t).slice(0, 30), pad + px + pw / 2, py + f.ph / 2 + f.s1 * 0.36, H6, f.s1, A.ink, 'center');
        g.restore();
      });
      break; }
    case 'notx': {
      const tb = it.Tb || it.T0 + 0.9, ps = sub(T, tb, 0.3), pb = sub(T, tb - 0.05);
      card(g, 0, 0, Wm, 150, S.A, S.r * 0.8, true); g.save(); g.globalAlpha *= 1 - 0.45 * ps; txt(g, String(d.a).slice(0, 40), 70, 75 + f.s * 0.36, S.head, f.s, S.A.dim, 'left'); g.restore();
      const aw = textW(S.head, f.s, String(d.a).slice(0, 40)); if (T >= tb) { g.beginPath(); g.moveTo(60, 78); g.lineTo(60 + (aw + 20) * ps, 78); g.lineWidth = 8; g.lineCap = 'round'; g.strokeStyle = '#FF5A4F'; g.stroke(); }
      if (T >= tb - 0.05) { g.save(); g.globalAlpha *= pb; g.translate(0, (1 - pb) * 18); card(g, 0, 172, Wm, 150, S.B, S.r * 0.8, true); g.lineWidth = 3; g.strokeStyle = S.B.acc; rr(g, 1.5, 173.5, Wm - 3, 147, S.r * 0.8); g.stroke();
        txt(g, String(d.b).slice(0, 40), 70, 172 + 75 + f.s * 0.36, S.head, f.s, S.B.fg, 'left'); g.restore(); }
      break; }
    case 'cmp': {
      card(g, 0, 0, Wm, Hm, A, S.r, true); const tb = it.Tb || it.T0 + 0.9;
      [['a', 0], ['b', 1]].forEach(([key, i]) => { const q = d[key] || {}; const p = i ? sub(T, tb - 0.1) : 1; if (p <= 0) return; const x0 = pad + i * (f.cw + 40);
        g.save(); g.globalAlpha *= p; g.translate(0, (1 - p) * 14); txt(g, String(q.label || '').slice(0, 24), x0, pad + f.sl * 0.8, H6, f.sl, A.dim, 'left');
        txt(g, String(q.value ?? '').slice(0, 14), x0, pad + f.sl + 26 + f.sv * 0.74, S.head, f.sv, i ? A.acc : A.fg, 'left'); g.restore(); });
      g.fillStyle = A.line; g.fillRect(pad + f.cw + 19, pad, 2, Hm - 2 * pad); break; }
    case 'name': {
      card(g, 0, 0, Wm, Hm, S.A, S.r * 0.8, true); g.fillStyle = S.A.acc; rr(g, 0, 20, 9, Hm - 40, 4); g.fill();
      txt(g, String(d.name).slice(0, 30), 46, 46 + f.s1 * 0.76, S.head, f.s1, S.A.title, 'left'); if (d.role) txt(g, String(d.role).slice(0, 40), 46, 46 + f.s1 * 0.8 + 18 + f.s2 * 0.78, [500, S.head[1]], f.s2, S.A.dim, 'left'); break; }
    case 'search': {
      card(g, 0, 0, Wm, Hm, S.A, Hm / 2, true); const q = String(d.q || '').slice(0, 40), n = Math.floor(cl((T - it.T0 - 0.35) * 16, 0, q.length));
      g.save(); g.translate(56, Hm / 2 - 24); g.scale(2, 2); g.lineWidth = 2.6; g.strokeStyle = S.A.acc; g.beginPath(); g.arc(10, 10, 7, 0, 7); g.moveTo(15, 15); g.lineTo(21, 21); g.stroke(); g.restore();
      txt(g, q.slice(0, n), 130, Hm / 2 + f.s * 0.36, H6, f.s, S.A.fg, 'left');
      if (Math.floor(T * 2.4) % 2 == 0 || n < q.length) { const tw = textW(H6, f.s, q.slice(0, n)); g.fillStyle = S.A.acc; g.fillRect(134 + tw, Hm / 2 - f.s * 0.45, 4, f.s * 0.9); }
      break; }
    case 'quote': {
      card(g, 0, 0, Wm, Hm, S.A, S.r, true); let yy = pad;
      if (d.from) { txt(g, String(d.from).slice(0, 30), pad, yy + 36, H6, 40, S.A.acc, 'left'); yy += 58; }
      f.L.forEach((L, i) => { const p = sub(T, it.T0 + 0.15 + i * 0.14); g.save(); g.globalAlpha *= p; txt(g, L, pad, yy + f.s * 0.95 + i * f.s * 1.25 + (1 - p) * 10, H6, f.s, S.A.fg, 'left'); g.restore(); }); break; }
    case 'icon': {
      const r0 = 120, p = sub(T, it.T0 + 0.1, 0.4); g.beginPath(); g.arc(Wm / 2, r0, r0 * (0.85 + 0.15 * p), 0, 7); g.fillStyle = A.acc; g.fill();
      const ic = ICONS[d.icon] || ICONS.star; g.save(); g.translate(Wm / 2 - 72, r0 - 72); g.scale(6, 6);
      if (ic[0] == 't') { txt(g, ic[1], 12, 18.5, S.head, 18, A.ink, 'center'); } else if (ic[0] == 'f') { g.fillStyle = A.ink; g.fill(path(ic[1])); } else { g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = A.ink; g.stroke(path(ic[1])); }
      g.restore();
      const tw = textW(S.head, f.s, d.title) + 72, ty = 2 * r0 + 30; card(g, (Wm - tw) / 2, ty, tw, f.s + 44, A, (f.s + 44) / 2, false); txt(g, String(d.title || '').slice(0, 30), Wm / 2, ty + 22 + f.s * 0.8, S.head, f.s, A.title, 'center'); break; }
    case 'slider': {
      card(g, 0, 0, Wm, Hm, A, S.r, true);
      const mn = +d.min || 0, mx = d.max != null ? +d.max : Math.max(+d.from || 0, +d.to || 0) * 1.25 || 100, v0 = +d.from || 0, v1 = d.to != null ? +d.to : v0, tb = it.Tb || it.T0 + 0.6;
      const p = eIO((T - tb + 0.1) / 0.55), v = v0 + (v1 - v0) * p, u = String(d.unit || ''), fr = (z) => cl((z - mn) / Math.max(1e-6, mx - mn));
      txt(g, String(d.label || '').slice(0, 30), pad, pad + f.s0 * 0.8, S.head, f.s0, A.title, 'left');
      txt(g, (Math.abs(v1 - v0) >= 10 || Number.isInteger(v0) && Number.isInteger(v1) ? Math.round(v) : v.toFixed(1).replace('.', ',')) + u, Wm - pad, pad + 78, S.head, 96, A.acc, 'right');
      const ty = pad + 160, tw = Wm - 2 * pad; rr(g, pad, ty - 9, tw, 18, 9); g.fillStyle = A.line; g.fill(); rr(g, pad, ty - 9, Math.max(18, tw * fr(v)), 18, 9); g.fillStyle = A.acc; g.fill();
      g.beginPath(); g.arc(pad + tw * fr(v), ty, 30, 0, 7); g.fillStyle = '#FFFFFF'; g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 14; g.fill(); g.restore(); break; }
    case 'wave': {
      card(g, 0, 0, Wm, Hm, A, S.r, true); let yy = pad;
      if (d.label) { txt(g, String(d.label).slice(0, 40), Wm / 2, yy + f.s0 * 0.8, S.head, f.s0, A.title, 'center'); yy += f.s0 + 30; }
      const n = 34, bw = (Wm - 2 * pad) / n, mid = yy + 105, pe = sub(T, it.T0 + 0.1, 0.6);
      for (let i = 0; i < n; i++) { const c0 = Math.abs(i - (n - 1) / 2) / (n / 2); if (c0 > pe * 1.05) continue; const hh = 18 + 170 * (0.25 + 0.75 * Math.abs(Math.sin(i * 0.71 + T * 5.3) * Math.sin(i * 0.23 - T * 2.1))) * (1 - 0.55 * c0);
        rr(g, pad + i * bw + bw * 0.22, mid - hh / 2, bw * 0.56, hh, bw * 0.28); g.fillStyle = A.acc; g.fill(); }
      break; }
  }
  g.restore();
}
// полноэкранная пауза: крупный блок текста (до 80% ширины, первая строка жирная, вторая курсив), фон стиля с медленным бликом, вход и выход
function drawPause(g, it, T, D) {
  const S = D.S, {FW, FH} = D, d = it.data, pi = (T - it.T0) / 0.42, po = (T - (it.T1 - 0.3)) / 0.3;
  if (!it.pz) { const l1 = String(d.l1 || '').slice(0, 48), A2 = bigWrap(S.head, 200, 130, l1, FW * 0.8, 2, -0.02), A = wrapFit(S.head, A2.size, l1, FW * 0.8, 2, -0.02) ? A2 : bigWrap(S.head, 200, 84, l1, FW * 0.8, 3, -0.02), B = d.l2 ? bigWrap(S.ital, Math.round(Math.min(200, A.size * 1.1)), 70, String(d.l2).slice(0, 40), FW * 0.8, 2) : {size: 0, L: []}; it.pz = {A, B}; }
  const {A, B} = it.pz;
  g.save();
  if (S.curtain) { const y0 = FH * (1 - eOut3(pi)) - FH * eIn2(po); g.translate(0, y0); } else { g.globalAlpha = cl(pi * 1.6) * (1 - cl(po)); }
  const gr = g.createLinearGradient(0, 0, 0, FH); S.pause.forEach((c, i) => gr.addColorStop(i / (S.pause.length - 1), c)); g.fillStyle = gr; g.fillRect(0, 0, FW, FH);
  // медленный блик: детерминирован от времени
  const u = T - it.T0, bx = FW * (0.5 + 0.18 * Math.sin(u * 0.9)), by = FH * (0.3 + 0.05 * u), rg = g.createRadialGradient(bx, by, 0, bx, by, FW * 0.9); rg.addColorStop(0, S.pauseGlow); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, FW, FH);
  const lh1 = A.size * 1.0, lh2 = B.size * 0.86, hTot = A.size * 0.74 + (A.L.length - 1) * lh1 + (B.L.length ? B.size * 0.2 + B.L.length * lh2 : 0);
  let yb = FH * 0.46 - hTot / 2 + A.size * 0.74; const out = cl(po), sc = S.curtain ? 1 : 1.04 - 0.04 * eOut3(pi);
  g.translate(FW / 2, FH * 0.46); g.scale(sc, sc); g.translate(-FW / 2, -FH * 0.46);
  const line = (L, f, size, col, i, yb0) => { const p = sub(T, it.T0 + 0.22 + i * 0.12, 0.5); g.save(); g.globalAlpha *= p * (1 - out); const bl = (1 - p) * 16 + out * 14; if (bl > 0.4) g.filter = `blur(${bl.toFixed(1)}px)`; txt(g, L, FW / 2, yb0 + (1 - p) * 30 - out * 30, f, size, col, 'center', f == S.head ? -0.02 : 0); g.restore(); };
  A.L.forEach((L, i) => { line(L, S.head, A.size, S.pauseFg, i, yb); if (i < A.L.length - 1) yb += lh1; });
  if (!S.curtain) { const pl = sub(T, it.T0 + 0.3 + A.L.length * 0.12, 0.6), lw = Math.min(FW * 0.5, textW(S.head, A.size, A.L[A.L.length - 1], -0.02)) * pl; g.save(); g.globalAlpha *= 1 - out; g.fillStyle = S.pauseAcc; rr(g, FW / 2 - lw / 2, yb + A.size * 0.16, lw, 10, 5); g.fill(); g.restore(); }
  yb += B.size * 0.2; B.L.forEach((L, i) => { yb += lh2; line(L, S.ital, B.size, S.pauseAcc, A.L.length + i, yb); });
  g.restore();
}
// титр: одна строка, смена жёсткая; «Орлов» без плашки 62 px, «Лайм» крупно жирно, акцентное слово огромным вторым уровнем
function drawCap(g, T, D, st) {
  const S = D.S; let c = null; for (const x of D.caps) { if (T < x.T0) break; if (T < x.T1) { c = x; break; } } if (!c) return;
  if (D.items.some((it) => (it.type == 'pause' || it.hide || ['mid', 'low', 'lowtext'].includes(it.zoneUsed)) && T >= it.T0 && T < it.T1)) return;
  const pt = (c.parts || []).find((x) => T >= x.T0 && T < x.T1) || c, landS = st && D.land; const cy = st && !D.land ? st.g.cyS : pt.cy; if (cy == null) return;
  const mode = st && !D.land ? (S.panelCap == 'dk' ? 'panel' : 'lt') : pt.mode, CX = landS ? (D.FW - st.P) / 2 : D.FW / 2;
  let k = -1; c.words.forEach((w, j) => { if (T >= w.T0 - 0.03) k = j; });
  const ws = c.words, two = (!st || D.land) && S.twoLevel && ws.some((w) => w.key) && ws.length > 1, maxW = landS ? D.FW - st.P - 0.1 * D.FW : D.FW * 0.88;
  const dark = mode == 'dk' || mode == 'panel', base = dark ? S.capInk : S.capCol, keyC = dark ? S.capKeyInk : S.capKey;
  const lineW = (L, f, s, up) => L.reduce((a, w, j) => a + textW(f, s, up ? String(w.w).toUpperCase() : w.w) + (j ? s * 0.26 : 0), 0);
  const drawLine = (L, f, s, yb, up) => { const tw = lineW(L, f, s, up); let x0 = CX - tw / 2; L.forEach((w) => { const j = ws.indexOf(w), on = !S.kara || j <= k; const col = w.key ? keyC : on ? base : dark ? 'rgba(30,42,36,.45)' : S.capDim; const t = up ? String(w.w).toUpperCase() : w.w;
    if (mode == 'lt') { g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 16; g.shadowOffsetY = 2; txt(g, t, x0, yb, f, s, col, 'left'); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 3; g.shadowOffsetY = 1; txt(g, t, x0, yb, f, s, col, 'left'); g.restore(); }
    else if (mode == 'dk') { g.save(); g.shadowColor = 'rgba(255,255,255,.75)'; g.shadowBlur = 14; txt(g, t, x0, yb, f, s, col, 'left'); g.restore(); }
    else txt(g, t, x0, yb, f, s, col, 'left'); x0 += textW(f, s, t) + s * 0.26; }); };
  if (two) {
    const keyL = ws.filter((w) => w.key), rest = ws.filter((w) => !w.key), fk = S.capB;
    const sk = Math.max(MINF, Math.min(S.capKeySize, S.capKeySize * maxW / Math.max(1, lineW(keyL, fk, S.capKeySize, true)))), sr = Math.max(MINF, Math.min(S.capSize * 0.86, S.capSize * 0.86 * maxW / Math.max(1, lineW(rest, S.cap, S.capSize * 0.86))));
    const hh = sr * 1.05 + 14 + sk * 0.82, y1 = cy - hh / 2 + sr * 0.8; drawLine(rest, S.cap, sr, y1); drawLine(keyL, fk, sk, y1 + 14 + sk * 0.8, true); return;
  }
  const f = S.twoLevel ? S.capB : S.cap, s0 = S.twoLevel ? S.capSize * 1.15 : S.capSize, s = Math.max(MINF, Math.min(s0, s0 * maxW / Math.max(1, lineW(ws, f, s0))));
  drawLine(ws, f, s, cy + s * 0.36);
}

// ===== слой на canvas: тот же для плеера и сборки =====
export function decorLayer(host) {
  const cv = document.createElement('canvas'); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'; host.appendChild(cv);
  const g = cv.getContext('2d'); let D = null, lastT = 0, w0 = 0, h0 = 0, moved = false;
  // «сплит» в плеере: видео соседнего плеера сдвигается свойством translate (не мешает зуму в transform); в сборке MP4 сдвиг делает Montage.jsx тем же splitAt
  const shift = (T) => { if (host.dataset.noSplit) return; const [sx, sy] = D && D.spl && D.spl.length ? splitXY(D, T) : [0, 0]; if (!sx && !sy && !moved) return; const par = host.parentElement; if (!par) return;
    const k = (host.clientHeight || 0) / (D ? D.FH : 1920), px = sx * k, py = sy * k; par.querySelectorAll('video').forEach((v) => { const t = px || py ? `${px.toFixed(1)}px ${py.toFixed(1)}px` : ''; if (v.style.translate !== t) v.style.translate = t; }); moved = !!(px || py); };
  const size = () => { const r = host.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1); const w = Math.round((r.width || host.clientWidth) * dpr), h = Math.round((r.height || host.clientHeight) * dpr); if (w && h && (w != w0 || h != h0)) { cv.width = w0 = w; cv.height = h0 = h; } };
  return {
    cv,
    set(d) { D = d || null; },
    at(T) { lastT = T; size(); if (!w0) return; drawDecor(g, w0, h0, T, D); shift(T); },
    refit() { size(); if (w0) drawDecor(g, w0, h0, lastT, D); },
    destroy() { cv.remove(); },
  };
}

// ===== данные для экрана процесса (aiLive) =====
export function decorLive(D) {
  if (!D) return {};
  const txtOf = (it) => { const d = it.data || {}; return [d.l1, d.value, d.unit, d.label, d.title, d.a && (typeof d.a == 'string' ? d.a : d.a.value), d.b && (typeof d.b == 'string' ? d.b : d.b.value), d.name, d.q, d.text].filter(Boolean).join(' · ').slice(0, 60); };
  return {inserts: D.items.map((it) => ({type: it.type, t: r3(it.T0), d: r3(it.T1 - it.T0), text: txtOf(it), zone: it.zoneUsed || 'full', k: it.k})), sfx: D.sfx.map((x) => ({t: x.T, name: (SFX[x.id] || {}).n || x.id, id: x.id})),
    caps: D.caps.map((c) => ({T0: r3(c.T0), T1: r3(c.T1), text: c.words.map((w) => w.w).join(' ')}))};
}
