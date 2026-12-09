// Живой экран ИИ-монтажа. Рисует на canvas ТОЛЬКО настоящие данные конвейера (ctx.aiLive.current, контракт в src/ai/live.js)
// в момент их появления: волну и паузы, распознанные слова, кадры, лица, кандидатов и клипы Claude, итоговые куски и вырезки.
// Никаких выдуманных чисел: всё, что написано цифрами, посчитано из данных; прогресс только из stage.p.
// Свой цикл requestAnimationFrame без перерисовок React; живёт только пока смонтирован, destroy() останавливает цикл и освобождает холст.
// Любое поле может отсутствовать; новые поля оформления (титры, вставки, звуки) подхватываются таблицей DECOR.

const BG = '#0E0E16', CARD = '#17171F', CARD2 = '#1E1E28', LINE = '#2A2A36', MUTED = '#8A8A99', DIM = '#55556A', TXT = '#F4F4F6';
const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
// виды вырезок: подпись и цвет
export const KINDS = {pause: ['пауза', '#FF9F1C'], dup: ['дубль', '#FF4FA3'], filler: ['паразит', '#9B7BFF'], 'false-start': ['фальстарт', '#3D8BFF'], drop: ['лишнее', '#FF5A5A'], 'weak-clip': ['слабое', '#8FE8D8']};
// оформление готового ролика: ключ поля aiLive → подпись и цвет меток. Время берётся из любого привычного поля (T0/T1, t, at, s/e ...)
export const DECOR = {
  caps: {n: 'титры', c: '#FFFFFF'}, titles: {n: 'титры', c: '#FFFFFF'},
  inserts: {n: 'вставки', c: '#3D8BFF'}, broll: {n: 'вставки', c: '#3D8BFF'}, gfx: {n: 'графика', c: '#9B7BFF'},
  sfx: {n: 'звуки', c: '#FFA6CE'}, sounds: {n: 'звуки', c: '#FFA6CE'}, music: {n: 'музыка', c: '#8FE8D8'},
  flash: {n: 'вспышки', c: '#FFE14D'}, flashes: {n: 'вспышки', c: '#FFE14D'}, zooms: {n: 'зумы', c: '#FF9F1C'},
};
// оформление 2b показывает своя сцена «Оформляю»; эти поля в общую таблицу меток не идут
const OWN = new Set(['caps', 'inserts', 'sfx']);
// вставки: короткие подписи типов
export const ITYPE = {hook: 'заголовок', num: 'число', check: 'чеклист', pills: 'список', notx: 'не X, а Y', cmp: 'сравнение', section: 'раздел', pause: 'пауза', name: 'имя', bars: 'разбор', slider: 'ползунок', wave: 'волна', search: 'поиск', quote: 'цитата', icon: 'иконка'};
const STYLE_UI = {lime: {n: 'Лайм', c: '#C6FF3D', bg: '#14161C', fg: '#F4F4F6', it: '#C6FF3D'}, orloff: {n: 'Орлов', c: '#BFE3CC', bg: '#F7F7F4', fg: '#15362A', it: '#2A6B49'}};
const STEPS = [['asr', 'Речь'], ['sheets', 'Кадры'], ['plan', 'Claude'], ['check', 'Склейки'], ['faces', 'Лица'], ['design', 'Оформление']];
const STEP_OF = {asr: 0, sheets: 1, plan: 2, 'fix-len': 2, check: 3, faces: 4, design: 5, critic: 5, done: 6};

const cl = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const eo = (p) => 1 - Math.pow(1 - cl(p), 3);
const ob = (p) => { p = cl(p); const s = 1.7; p -= 1; return p * p * ((s + 1) * p + s) + 1; };
const num = (x) => (typeof x == 'number' && isFinite(x) ? x : null);
const plural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k == 1 ? a : k >= 2 && k <= 4 ? b : c; };
export const fmtS = (x) => { x = Math.max(0, x || 0); if (x < 60) return (Math.round(x * 10) / 10).toFixed(1).replace('.', ',') + ' с'; const s = Math.round(x); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const fmtT = (x) => { const s = Math.max(0, Math.round(x || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
// время элемента оформления [начало, конец] в секундах готового ролика
const spanOf = (x) => { if (typeof x == 'number') return [x, x]; if (!x || typeof x != 'object') return null; const a = num(x.T0) ?? num(x.t0) ?? num(x.T) ?? num(x.t) ?? num(x.at) ?? num(x.o) ?? num(x.s) ?? num(x.start); if (a == null) return null; const b = num(x.T1) ?? num(x.t1) ?? num(x.e) ?? num(x.end) ?? (num(x.d) != null ? a + x.d : a); return [a, Math.max(a, b)]; };

export function mountAiViz(cv, opt = {}) {
  const g = cv.getContext('2d');
  let raf = 0, dead = false, W = 0, H = 0, S = null;
  const fitCache = new Map();
  const font = (sz, wt) => { g.font = (wt || 700) + ' ' + sz + 'px ' + FONT; };
  const fit = (s, w, key) => { s = String(s); const k = key + '|' + w + '|' + s; let r = fitCache.get(k); if (r != null) return r; if (g.measureText(s).width <= w) r = s; else { let a = 0, b = s.length; while (a < b) { const m = (a + b + 1) >> 1; if (g.measureText(s.slice(0, m) + '…').width <= w) a = m; else b = m - 1; } r = a ? s.slice(0, a).trimEnd() + '…' : ''; } if (fitCache.size > 1500) fitCache.clear(); fitCache.set(k, r); return r; };
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2))); };
  const text = (s, x, y, sz, col, al, wt, base) => { font(sz, wt); g.fillStyle = col; g.textAlign = al || 'left'; g.textBaseline = base || 'middle'; g.fillText(s, x, y); };
  const A = (a, f) => { if (a <= 0.004) return; g.save(); g.globalAlpha *= Math.min(1, a); f(); g.restore(); };
  const acc = () => (opt.acc && opt.acc()) || '#C6FF3D';

  // ===== состояние одного запуска =====
  const fresh = (obj) => ({obj, ver: -1, D: null, born: new Map(), lastBorn: {}, scene: null, prev: null, tT: 0, enter: {}, seen: new Set(), pos: new Map(), wave: new Map(), shown: {}, pbar: 0, t0: 0});
  // время, когда элемент впервые показан. Пачка пришедших разом элементов проявляется по очереди (gap с), а не вспышкой
  const born = (key, now, lane, gap) => { let b = S.born.get(key); if (b == null) { const l = lane || 'x'; b = Math.max(now, (S.lastBorn[l] || 0) + (gap || 0)); S.lastBorn[l] = b; S.born.set(key, b); } return b; };

  // ===== данные: пересчёт только когда конвейер прислал новое =====
  function derive(L) {
    const D = {};
    const inf = (opt.info && opt.info()) || {};
    const env = L.env || {}, words = L.words || {};
    const vset = new Set();
    Object.keys(env).forEach((v) => vset.add(+v)); Object.keys(words).forEach((v) => vset.add(+v));
    (L.thumbs || []).forEach((x) => vset.add(+x.v || 0)); (L.pauses || []).forEach((x) => vset.add(+x.v || 0));
    (inf.durs || []).forEach((_, v) => vset.add(v));
    D.vs = [...vset].filter((v) => isFinite(v)).sort((a, b) => a - b); if (!D.vs.length) D.vs = [0];
    D.dur = {}; D.words = {}; D.env = {};
    for (const v of D.vs) {
      const e = env[v]; D.env[v] = e && e.db && e.db.length ? e : null;
      const W0 = Array.isArray(words[v]) ? words[v] : []; D.words[v] = W0;
      let d = D.env[v] ? D.env[v].db.length * (D.env[v].step || 0.01) : num((inf.durs || [])[v]);
      if (!d) { d = 0; W0.forEach((w) => { d = Math.max(d, w.t1 || 0); }); (L.thumbs || []).forEach((x) => { if ((+x.v || 0) == v) d = Math.max(d, x.t || 0); }); }
      D.dur[v] = Math.max(0.5, d || 0);
    }
    D.multi = D.vs.length > 1;
    D.total = D.vs.reduce((a, v) => a + D.dur[v], 0);
    D.base = {}; { let o = 0; for (const v of D.vs) { D.base[v] = o; o += D.dur[v]; } }
    D.nWords = D.vs.reduce((a, v) => a + D.words[v].length, 0);
    D.pauses = (L.pauses || []).filter((p) => p && p.e > p.s);
    D.sil = D.pauses.reduce((a, p) => a + p.e - p.s, 0);
    D.thumbs = (L.thumbs || []).filter((x) => x && x.img);
    // сквозные номера слов (как в запросе к Claude): видео по порядку
    D.wbase = {}; { let o = 0; Object.keys(words).map(Number).sort((a, b) => a - b).forEach((v) => { D.wbase[v] = o; o += (words[v] || []).length; }); }
    D.gword = (n) => { for (const v of [...D.vs].reverse()) if (D.wbase[v] != null && n >= D.wbase[v]) { const w = D.words[v][n - D.wbase[v]]; return w ? {v, i: n - D.wbase[v], w} : null; } return null; };
    const rangeText = (v, i0, i1) => { const W0 = D.words[v] || []; const out = []; for (let i = Math.max(0, i0); i <= i1 && i < W0.length && out.length < 18; i++) out.push(W0[i].w); return out.join(' '); };
    // кандидаты: из потока {from,to,score,gist} или проверенные кодом {v,i0,i1,score,gist,len}
    D.cands = (L.candidates || []).map((c) => {
      let v, i0, i1; if (c.v != null && c.i0 != null) { v = +c.v; i0 = c.i0; i1 = c.i1; } else { const a = D.gword(Math.round(+c.from)), b = D.gword(Math.round(+c.to)); if (a) { v = a.v; i0 = a.i; i1 = b && b.v == a.v ? b.i : a.i; } }
      const W0 = D.words[v] || [], t0 = W0[i0] ? W0[i0].t0 : null, t1 = W0[i1] ? W0[i1].t1 : null;
      return {v, i0, i1, g0: v != null ? D.wbase[v] + i0 : null, g1: v != null ? D.wbase[v] + i1 : null, score: num(+c.score), gist: String(c.gist || '') || rangeText(v, i0, i1), t0, t1, len: num(c.len), final: c.v != null};
    });
    D.clips = (L.clips || []).map((c) => { const a = D.gword(Math.round(+c.from)), b = D.gword(Math.round(+c.to)); return {g0: num(+c.from), g1: num(+c.to), beat: String(c.beat || ''), quote: String(c.quote || '') || (a ? rangeText(a.v, a.i, b && b.v == a.v ? b.i : a.i + 8) : ''), why: String(c.why || ''), t0: a ? a.w.t0 : null, v: a ? a.v : null}; }).filter((c) => c.quote); // клип без текста (номера вне речи) конвейер всё равно отбросит
    D.cands.forEach((k) => { k.sel = k.g0 != null && D.clips.some((c) => c.g0 != null && c.g0 <= k.g1 && c.g1 >= k.g0); });
    D.candsFinal = D.cands.length > 0 && D.cands.every((k) => k.final);
    // итог: куски в порядке ролика, вырезки по видам
    D.pieces = (L.pieces || []).filter((p) => p && p.e > p.s).map((p) => ({v: +p.v || 0, s: p.s, e: p.e}));
    let o = 0; D.pieces.forEach((p) => { p.o = o; o += p.e - p.s; }); D.len = num(L.len) || o; D.outLen = o;
    D.removed = (L.removed || []).filter((r) => r && r.e > r.s);
    D.kinds = {}; D.removed.forEach((r) => { const k = KINDS[r.kind] ? r.kind : 'drop'; const x = D.kinds[k] || (D.kinds[k] = {n: 0, d: 0}); x.n++; x.d += r.e - r.s; });
    // не вошло: время исходников вне кусков и вне отмеченных вырезок
    if (D.pieces.length) { let cov = 0; for (const v of D.vs) { const iv = D.pieces.filter((p) => p.v == v).map((p) => [p.s, p.e]).concat(D.removed.filter((r) => (+r.v || 0) == v).map((r) => [r.s, r.e])).sort((a, b) => a[0] - b[0]); let ce = -1, cs = 0; iv.forEach(([s, e]) => { s = Math.max(0, s); e = Math.min(D.dur[v], e); if (e <= s) return; if (s > ce) { if (ce > cs) cov += ce - cs; cs = s; ce = e; } else ce = Math.max(ce, e); }); if (ce > cs) cov += ce - cs; } D.unused = Math.max(0, D.total - cov); }
    D.faces = (L.faces || []).filter(Boolean); D.faceN = D.faces.filter((f) => f.box).length;
    D.faceBoxes = L.faceBoxes || null;
    // оформление: всё, что есть в таблице DECOR и пришло массивом
    D.decor = []; const used = new Set();
    for (const [k, d] of Object.entries(DECOR)) { if (OWN.has(k)) continue; const arr = L[k]; if (!Array.isArray(arr) || !arr.length || used.has(d.n)) continue; used.add(d.n); D.decor.push({k, n: d.n, c: d.c, cnt: arr.length, sp: arr.map(spanOf).filter(Boolean)}); }
    // оформление: стиль и хук, титры, вставки (в потоке без времени, после раскладки со временем), звуки, проверки кодом
    const inf2 = (opt.info && opt.info()) || {};
    D.design = L.design && typeof L.design == 'object' ? {...L.design, style: inf2.dstyle && inf2.dstyle != 'auto' ? inf2.dstyle : L.design.style} : null;
    D.caps = Array.isArray(L.caps) ? L.caps.filter((c) => c && num(c.T0) != null) : [];
    D.ins = Array.isArray(L.inserts) ? L.inserts.filter(Boolean).map((x) => ({type: String(x.type || ''), text: String(x.text || '').replace(/^[^\s·]{1,2} · /, ''), t: num(x.t), d: num(x.d) || 0})) : [];
    D.insTimed = D.ins.length > 0 && D.ins.every((x) => x.t != null);
    D.sfxL = Array.isArray(L.sfx) ? L.sfx.filter((x) => x && num(x.t) != null) : [];
    D.checks = Array.isArray(L.checks) ? L.checks.filter((x) => x && x.name) : [];
    D.decorOn = !!(D.design || D.ins.length || D.caps.length || D.checks.length);
    // текст готового ролика (слова внутри кусков по порядку): его получил Claude для оформления
    D.finalText = () => { if (D._ft) return D._ft; const out = []; D.pieces.forEach((p) => { (D.words[p.v] || []).forEach((w) => { const m = (w.t0 + w.t1) / 2; if (m >= p.s && m < p.e) out.push(w.w); }); }); return (D._ft = out); };
    D.asr = L.asr && typeof L.asr == 'object' ? L.asr : null;
    D.burned = !!(L.burned || (L.design && L.design.burned));
    D.stage = L.stage || {};
    D.target = num(L.target);
    return D;
  }

  // какой экран показывать: по этапу, а для незнакомого этапа по тому, какие данные уже есть
  function pickScene(D) {
    const id = D.stage.id;
    if (id == 'asr') return 'listen';
    if (id == 'sheets') return 'frames';
    if (id == 'plan' || id == 'fix-len') return 'pick';
    if (id == 'faces') return D.faces.length ? 'faces' : D.pieces.length ? 'cut' : 'pick';
    if (id == 'design' || id == 'critic') return D.pieces.length ? 'decor' : 'pick';
    if (id == 'done') return D.decorOn ? 'decor' : D.pieces.length ? 'cut' : 'pick';
    if (id == 'check') return D.pieces.length ? 'cut' : 'pick';
    return D.pieces.length ? 'cut' : D.cands.length || D.clips.length ? 'pick' : D.thumbs.length ? 'frames' : 'listen';
  }

  // ===== общие куски =====
  function tile(x, y, w, h, val, lab, t, col, key) {
    // плитка с числом: при смене числа короткий «прыжок»
    rr(x, y, w, h, 14); g.fillStyle = CARD; g.fill();
    g.save(); g.translate(x + 12, y + h * 0.42); font(Math.min(22, h * 0.42), 800); g.fillStyle = col || TXT; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit(val, w - 20, 'tv'), 0, 0); g.restore();
    font(11, 600); g.fillStyle = MUTED; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit(lab, w - 20, 'tl'), x + 12, y + h * 0.78);
    S.shown[key] = val;
  }
  function tiles(R, list, t) { const gap = 8, n = list.length; if (!n) return; const w = (R.w - gap * (n - 1)) / n; list.forEach((it, i) => A(eo((t - (it.b || 0)) / 0.4), () => { g.save(); const p = ob((t - (it.b || 0)) / 0.5); g.translate(0, (1 - p) * 14); tile(R.x + i * (w + gap), R.y, w, R.h, it.v, it.l, t, it.c, it.k); g.restore(); })); }
  function pill(s, x, y, col, o = {}) { const sz = o.sz || 11, h = o.h || 20; font(sz, o.wt || 800); const w = g.measureText(s).width + (o.pad || 16); const X = o.al == 'c' ? x - w / 2 : o.al == 'r' ? x - w : x; rr(X, y - h / 2, w, h, h / 2); if (o.ol) { g.lineWidth = 1.5; g.strokeStyle = col; g.stroke(); g.fillStyle = col; } else { g.fillStyle = col; g.fill(); g.fillStyle = o.fg || BG; } g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, X + w / 2, y + 0.5); return w; }
  // столбики волны одного видео (максимум по колонке), кэш на ширину
  function cols(v, n) { const e = S.D.env[v]; if (!e) return null; const k = v + ':' + n; let c = S.wave.get(k); if (c && c.e === e) return c.a; const db = e.db, N = db.length, lo = (e.noise || -60) - 6, rng = Math.max(10, (e.speech || -20) + 3 - lo), a = new Float32Array(n); for (let i = 0; i < n; i++) { const i0 = Math.floor(i * N / n), i1 = Math.max(i0 + 1, Math.floor((i + 1) * N / n)); let m = 0, c = 0; for (let j = i0; j < i1 && j < N; j++) { m += db[j]; c++; } a[i] = cl(((c ? m / c : lo) - lo) / rng); } S.wave.set(k, {e, a}); return a; }
  // волна: появление слева направо после прихода, подсветка распознанного, бегунок
  function wave(v, x, y, w, h, t, o = {}) {
    const D = S.D, dur = D.dur[v], n = Math.max(8, Math.floor(w / 3)), a = cols(v, n), cw = w / n, mid = y + h / 2;
    if (!a) { // звук ещё не извлечён: пустая дорожка и мерцание (это не данные, просто «идёт работа»)
      g.fillStyle = LINE; for (let i = 0; i < n; i += 2) g.fillRect(x + i * cw, mid - 1, Math.max(1, cw - 1), 2);
      return;
    }
    const tb = born('env:' + v, t, 'env', 0.25), rev = (t - tb) / 0.9, AC = acc();
    const lit = o.lit != null ? o.lit : -1, head = o.head;
    for (let i = 0; i < n; i++) {
      const fx = i / n, p = cl((rev - fx * 0.75) / 0.25); if (p <= 0) break;
      const tt = (i + 0.5) / n * dur, k = a[i] * ob(p), hh = Math.max(1.5, k * h * 0.92);
      let col = tt <= lit ? AC : '#D8D8E2';
      if (head != null) { const d = Math.abs(x + (i + 0.5) * cw - head); if (d < 18) col = '#FFFFFF'; }
      g.globalAlpha = tt <= lit ? 1 : (o.dim ? 0.35 : 0.55); g.fillStyle = col; g.fillRect(x + i * cw, mid - hh / 2, Math.max(1, cw - 1), hh);
    }
    g.globalAlpha = 1;
    return tb + 0.9;
  }

  // ===== экран 1: слушаю речь, распознаю слова =====
  function sceneListen(R, t) {
    const D = S.D, AC = acc();
    const hasEnv = D.vs.some((v) => D.env[v]);
    const lastT = {}; let nShown = 0;
    // слова проявляются по очереди (16 в секунду), в своих местах на волне
    const rec = [];
    for (const v of D.vs) { lastT[v] = -1; D.words[v].forEach((w, i) => { const b = born('w:' + v + ':' + i, t, 'w', 0.06); if (b <= t) { if (!w.draft) { nShown++; if (w.t1 > lastT[v]) lastT[v] = w.t1; } rec.push({v, i, w, b}); } }); }
    const list = [];
    if (hasEnv) list.push({v: String(D.pauses.length), l: plural(D.pauses.length, 'пауза', 'паузы', 'пауз'), k: 'pauses', b: S.envAt || 0, c: '#FF9F1C'}, {v: fmtS(D.sil), l: 'тишины', k: 'silence', b: (S.envAt || 0) + 0.1});
    if (D.nWords) list.push({v: String(nShown), l: plural(nShown, 'слово', 'слова', 'слов'), k: 'words', c: AC, b: S.wAt || 0});
    const TH = Math.min(64, R.h * 0.13);
    if (list.length) tiles({x: R.x, y: R.y, w: R.w, h: TH}, list, t);
    else { text('Достаю звук из видео', R.x + R.w / 2, R.y + TH / 2 - 8, 15, TXT, 'center', 800); text('волна появится, как только звук будет готов', R.x + R.w / 2, R.y + TH / 2 + 12, 12, MUTED, 'center', 500); }
    // дорожки по видео
    const tickH = rec.length ? Math.max(70, Math.min(160, R.h * 0.24)) : 64, top = R.y + TH + 14, nL = D.vs.length, rest = R.y + R.h - tickH - 12 - top;
    // на высоком экране под дорожками список настоящих пауз (время и длина), пока слова ещё не пошли
    const pzH = hasEnv && D.pauses.length && rest > 330 ? Math.min(rest * 0.34, 40 + 26 * Math.ceil(D.pauses.length / 3)) : 0;
    const avail = rest - (pzH ? pzH + 12 : 0), LH = Math.min(260, (avail - (nL - 1) * 12) / nL);
    const visible = [];
    D.vs.forEach((v, li) => {
      const y0 = top + li * (LH + 12), labH = 18, chipH = Math.min(58, LH * 0.36), wy = y0 + labH + chipH, wh = Math.max(24, LH - labH - chipH - 10);
      rr(R.x, y0 - 4, R.w, LH + 8, 16); g.fillStyle = 'rgba(255,255,255,.025)'; g.fill();
      text((D.multi ? 'Видео ' + (v + 1) + ' · ' : 'Звук · ') + fmtT(D.dur[v]), R.x + 10, y0 + 8, 11, MUTED, 'left', 700);
      const x = R.x + 8, w = R.w - 16, X = (tt) => x + cl(tt / D.dur[v]) * w;
      // бегунок: идёт по уже распознанному (или по всей волне), просто подсвечивает настоящие данные
      const done = wave(v, x, wy, w, wh, t, {lit: lastT[v]});
      // какой участок сейчас слушает распознавание (live.asr): окно от t0, распознано до t1; бегунок только догоняет настоящее t1
      const as = D.asr; if (as && (+as.v || 0) == v && num(as.t0) != null && D.stage.id == 'asr') { const k = 'asr' + v, t1 = Math.max(as.t0, num(as.t1) || as.t0); let hd = S.pos.get(k); if (!hd || hd.t0 != as.t0) { hd = {t0: as.t0, x: as.t0}; S.pos.set(k, hd); } hd.x += (t1 - hd.x) * 0.12;
        const xa = X(as.t0), xb = Math.max(xa + 2, X(hd.x)); g.fillStyle = 'rgba(198,255,61,.13)'; g.fillRect(xa, wy - 6, xb - xa, wh + 12); g.fillStyle = AC; g.fillRect(xa, wy - 6, 2, wh + 12); g.fillStyle = '#FFFFFF'; g.fillRect(xb - 1, wy - 8, 2, wh + 16);
        font(10, 800); const lb = 'слушаю ' + fmtT(hd.x), lw = g.measureText(lb).width + 12, lx = cl(xb - lw / 2, x, x + w - lw); rr(lx, wy + wh + 10, lw, 15, 7.5); g.fillStyle = '#FFFFFF'; g.fill(); g.fillStyle = BG; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(lb, lx + 6, wy + wh + 18); S.shown.asr = fmtT(t1); }
      if (D.env[v] && S.envAt == null) S.envAt = done - 0.9;
      // паузы: подсвечиваются по одной после того, как волна нарисовалась
      if (done != null) D.pauses.forEach((p, i) => { if ((+p.v || 0) != v) return; const b = done + Math.min(1.4, i * 0.05), q = eo((t - b) / 0.3); if (q <= 0) return; const x0 = X(p.s) - 1, x1 = Math.max(x0 + 3, X(p.e) + 1);
        A(q, () => { g.fillStyle = 'rgba(255,159,28,.30)'; g.fillRect(x0, wy - 4, x1 - x0, wh + 8); g.fillStyle = '#FF9F1C'; g.fillRect(x0, wy - 4, x1 - x0, 3); g.fillRect(x0, wy + wh + 1, x1 - x0, 3); g.beginPath(); g.moveTo((x0 + x1) / 2 - 4, wy - 10); g.lineTo((x0 + x1) / 2 + 4, wy - 10); g.lineTo((x0 + x1) / 2, wy - 5); g.fill();
          if (x1 - x0 > 30 && wh > 30) { font(10, 800); g.fillStyle = '#FF9F1C'; g.textAlign = 'center'; g.fillText(fmtS(p.e - p.s), (x0 + x1) / 2, wy + wh - 8); } }); });
      // засечки слов под волной
      g.fillStyle = AC; rec.forEach((r) => { if (r.v == v) g.fillRect(X(r.w.t0), wy + wh + 4, Math.max(1, X(r.w.t1) - X(r.w.t0)), 3); });
      // свежие слова всплывают над своими местами (до трёх рядов, без наложений)
      const rows = Math.max(1, Math.floor(chipH / 19)), occ = Array.from({length: rows}, () => []);
      for (let j = rec.length - 1; j >= 0; j--) { const r = rec[j]; if (r.v != v) continue; const age = t - r.b; if (age > 2.2) break; font(12, 700); const tw = g.measureText(r.w.w).width + 14; let cx = cl(X((r.w.t0 + r.w.t1) / 2), x + tw / 2, x + w - tw / 2);
        let row = -1; for (let q = 0; q < rows && row < 0; q++) if (!occ[q].some(([a, b]) => cx - tw / 2 < b + 3 && cx + tw / 2 > a - 3)) row = q; if (row < 0) continue; occ[row].push([cx - tw / 2, cx + tw / 2]);
        const cy = wy - 10 - row * 19, p = ob(age / 0.35), fade = 1 - cl((age - 1.6) / 0.6);
        A(fade, () => { g.save(); g.translate(cx, cy + (1 - p) * 10); g.scale(0.6 + 0.4 * p, 0.6 + 0.4 * p); rr(-tw / 2, -9, tw, 18, 9); g.fillStyle = r.w.draft ? '#2A2A36' : age < 0.5 ? AC : CARD2; g.fill(); g.fillStyle = r.w.draft ? '#B8B8C8' : age < 0.5 ? BG : TXT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(r.w.w, 0, 0.5); g.restore();
          g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X((r.w.t0 + r.w.t1) / 2), cy + 9); g.lineTo(X((r.w.t0 + r.w.t1) / 2), wy); g.stroke(); });
        visible.push(r.w.w); }
    });
    if (D.nWords && S.wAt == null) S.wAt = t;
    if (pzH) { const py = top + nL * (LH + 12); text('ПАУЗЫ · САМЫЕ ДЛИННЫЕ', R.x + 2, py + 6, 10, MUTED, 'left', 800);
      const srt = D.pauses.map((p, i) => ({p, i})).sort((a, b) => (b.p.e - b.p.s) - (a.p.e - a.p.s)); let px = R.x, yy = py + 30, n = 0;
      for (const {p, i} of srt) { const s2 = (D.multi ? 'В' + ((+p.v || 0) + 1) + ' ' : '') + fmtT(p.s) + ' · ' + fmtS(p.e - p.s); font(12, 800); const tw = g.measureText(s2).width + 22; if (px + tw > R.x + R.w) { px = R.x; yy += 28; } if (yy > py + pzH - 8) break;
        const b = (S.envAt || t) + 1 + Math.min(1.4, i * 0.05), q = eo((t - b) / 0.3); if (q > 0) A(q, () => { g.save(); g.translate(0, (1 - ob((t - b) / 0.4)) * 8); pill(s2, px, yy, '#FF9F1C', {sz: 12, h: 24, ol: true, pad: 22}); g.restore(); }); px += tw + 6; n++; } }
    // лента последних слов: новые справа, старые уходят влево
    const ty = R.y + R.h - tickH;
    rr(R.x, ty, R.w, tickH, 16); g.fillStyle = CARD; g.fill();
    if (!rec.length) { text(D.nWords || hasEnv ? 'Распознаю слова…' : 'Слова появятся здесь по мере распознавания', R.x + R.w / 2, ty + tickH / 2, 12.5, MUTED, 'center', 600); return; }
    const last = rec.slice(-60), lines = []; font(15, 700); let cur = [], cw = 0; const maxW = R.w - 28;
    for (let j = last.length - 1; j >= 0; j--) { const s = last[j].w.w, ww = g.measureText(s + ' ').width; if (cw + ww > maxW && cur.length) { lines.unshift(cur); cur = []; cw = 0; if (lines.length >= 3) break; } cur.unshift(last[j]); cw += ww; }
    if (cur.length && lines.length < 3) lines.unshift(cur);
    const nl = Math.min(lines.length, Math.max(1, Math.floor((tickH - 16) / 22))), use = lines.slice(-nl), lh = 22, y1 = ty + tickH / 2 - (nl - 1) * lh / 2;
    use.forEach((ln, li) => { let xx = R.x + 14; const yy = y1 + li * lh, old = li < nl - 1; ln.forEach((r) => { const age = t - r.b, s = r.w.w; font(15, 700); g.fillStyle = r.w.draft ? '#8A8A9E' : age < 0.45 ? AC : old ? '#77778A' : TXT; g.textAlign = 'left'; g.textBaseline = 'middle'; A(eo(age / 0.25), () => g.fillText(s, xx, yy + (1 - eo(age / 0.25)) * 6)); xx += g.measureText(s + ' ').width; }); });
  }

  // сетка кадров: подбор размера клетки под число кадров, клетки плавно переезжают при перестройке
  function grid(R, n, asp, maxW) { let best = {cw: 0}; for (let c = 1; c <= Math.max(1, n); c++) { const r = Math.ceil(n / c), gap = 6, cw = Math.min((R.w - gap * (c - 1)) / c, ((R.h - gap * (r - 1)) / r) * asp, maxW); if (cw > best.cw) best = {cw, c, r, gap}; } const ch = best.cw / asp, gw = best.c * best.cw + (best.c - 1) * best.gap, gh = best.r * ch + (best.r - 1) * best.gap; return {...best, ch, x0: R.x + (R.w - gw) / 2, y0: R.y + Math.max(0, (R.h - gh) / 2) * 0.35, at: (i) => ({x: R.x + (R.w - gw) / 2 + (i % best.c) * (best.cw + best.gap), y: R.y + Math.max(0, (R.h - gh) / 2) * 0.35 + Math.floor(i / best.c) * (ch + best.gap)})}; }
  function img(im, x, y, w, h, r) { g.save(); rr(x, y, w, h, r); g.clip(); try { const iw = im.width || 1, ih = im.height || 1, sc = Math.max(w / iw, h / ih); g.drawImage(im, x + (w - iw * sc) / 2, y + (h - ih * sc) / 2, iw * sc, ih * sc); } catch (e) {} g.restore(); }
  // дорожка «где взят кадр»: компактная волна и засечки
  function miniLanes(R, t, marks) {
    const D = S.D, nL = D.vs.length, lh = (R.h - (nL - 1) * 6) / nL, out = {};
    D.vs.forEach((v, li) => { const y = R.y + li * (lh + 6), x = R.x + (D.multi ? 26 : 0), w = R.w - (D.multi ? 26 : 0); if (D.multi) text('В' + (v + 1), R.x, y + lh / 2, 11, MUTED, 'left', 800);
      rr(x, y, w, lh, 8); g.fillStyle = CARD; g.fill(); if (D.env[v]) wave(v, x + 4, y + 3, w - 8, lh - 6, t, {dim: true}); out[v] = (tt) => x + 4 + cl(tt / D.dur[v]) * (w - 8); });
    return out;
  }

  // ===== экран 2: смотрю кадры =====
  function sceneFrames(R, t) {
    const D = S.D, AC = acc(), th = D.thumbs;
    const shownN = th.filter((f, i) => born('th:' + i, t, 'th', 0.05) <= t).length;
    tiles({x: R.x, y: R.y, w: R.w, h: Math.min(64, R.h * 0.13)}, [{v: String(shownN), l: plural(shownN, 'кадр взят', 'кадра взято', 'кадров взято') + ' для Claude', k: 'frames', c: AC}, ...(D.multi ? [{v: String(D.vs.length), l: 'видео', k: 'videos'}] : [{v: fmtT(D.total), l: 'длина видео', k: 'total'}])], t);
    const TH = Math.min(64, R.h * 0.13), mlH = Math.min(30 * D.vs.length + 6 * (D.vs.length - 1), R.h * 0.18), my = R.y + TH + 12;
    const X = miniLanes({x: R.x, y: my, w: R.w, h: mlH}, t);
    const GR = {x: R.x, y: my + mlH + 14, w: R.w, h: R.y + R.h - (my + mlH + 14)};
    if (!th.length) { text('Беру кадры из видео…', GR.x + GR.w / 2, GR.y + 30, 13, MUTED, 'center', 600); return; }
    const asp = (th[0].img.width || 9) / (th[0].img.height || 16), G = grid(GR, Math.max(1, shownN), asp, asp < 1 ? 66 : 118);
    const nl = D.vs.length, lh = (mlH - (nl - 1) * 6) / nl;
    th.forEach((f, i) => {
      const b = born('th:' + i, t, 'th', 0.05); if (b > t) return; const v = +f.v || 0, li = Math.max(0, D.vs.indexOf(v));
      const tg = G.at(i), key = 'th' + i; let p = S.pos.get(key); if (!p) { p = {x: tg.x, y: tg.y}; S.pos.set(key, p); } p.x += (tg.x - p.x) * 0.18; p.y += (tg.y - p.y) * 0.18;
      const fly = ob((t - b) / 0.55), sx = (X[v] ? X[v](f.t) : GR.x) - G.cw / 2, sy = my + li * (lh + 6) + lh / 2 - G.ch / 2;
      const x = sx + (p.x - sx) * fly, y = sy + (p.y - sy) * fly, s = 0.35 + 0.65 * eo((t - b) / 0.45);
      g.save(); g.translate(x + G.cw / 2, y + G.ch / 2); g.scale(s, s); img(f.img, -G.cw / 2, -G.ch / 2, G.cw, G.ch, Math.min(8, G.cw * 0.12));
      const fresh = t - b < 0.8;
      if (G.cw >= 40) { font(9.5, 800); const s2 = (D.multi ? 'В' + (v + 1) + ' ' : '') + Math.round(f.t) + 'с', tw = g.measureText(s2).width + 8; rr(-G.cw / 2 + 3, G.ch / 2 - 16, tw, 13, 4); g.fillStyle = 'rgba(0,0,0,.65)'; g.fill(); g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(s2, -G.cw / 2 + 7, G.ch / 2 - 9); }
      g.restore();
      // засечка на дорожке
      if (X[v]) { const xx = X[v](f.t), yy = my + li * (lh + 6); g.fillStyle = fresh ? AC : 'rgba(198,255,61,.55)'; if (!fresh) g.fillStyle = AC, g.globalAlpha = 0.5; g.fillRect(xx - 1, yy + 2, 2, lh - 4); g.globalAlpha = 1; }
    });
  }

  // ===== экран 3: Claude выбирает лучшее =====
  function scenePick(R, t) {
    const D = S.D, AC = acc(), TH = Math.min(64, R.h * 0.13);
    const nT = D.thumbs.length;
    tiles({x: R.x, y: R.y, w: R.w, h: TH}, [{v: String(D.nWords), l: plural(D.nWords, 'слово', 'слова', 'слов'), k: 'sentWords'}, {v: String(nT), l: plural(nT, 'кадр', 'кадра', 'кадров'), k: 'sentFrames'}, ...(D.cands.length ? [{v: String(D.cands.length), l: plural(D.cands.length, 'кандидат', 'кандидата', 'кандидатов'), k: 'cands', c: AC}] : [])], t);
    let y = R.y + TH + 14;
    const st = S.enter.pick || t;
    if (!D.cands.length && !D.clips.length) {
      // ждём ответ: честный индикатор ожидания и сама расшифровка, которую получил Claude
      const el = Math.max(0, t - st), cx = R.x + R.w / 2, cy = y + 34;
      g.fillStyle = AC; g.beginPath(); g.arc(cx, cy, 16, 0, 7); g.fill(); text('C', cx, cy + 1, 17, BG, 'center', 900);
      text('Жду ответ Claude · ' + Math.floor(el) + ' с', cx, cy + 50, 14, TXT, 'center', 800); S.shown.wait = Math.floor(el);
      const py = cy + 74, ph = R.y + R.h - py; if (ph < 60) return;
      rr(R.x, py, R.w, ph, 16); g.fillStyle = CARD; g.fill(); text('РАСШИФРОВКА, КОТОРУЮ ПОЛУЧИЛ CLAUDE', R.x + 14, py + 16, 10, MUTED, 'left', 800);
      // строки расшифровки медленно уходят вверх
      const lines = S.lines || (S.lines = (() => { font(13, 600); const out = []; for (const v of D.vs) { let cur = D.multi ? 'В' + (v + 1) + ': ' : ''; for (const w of D.words[v]) { const n2 = cur + w.w + ' '; if (g.measureText(n2).width > R.w - 28 && cur) { out.push(cur); cur = w.w + ' '; } else cur = n2; if (out.length > 400) break; } if (cur) out.push(cur); } return out; })());
      g.save(); rr(R.x, py + 28, R.w, ph - 34, 12); g.clip(); const lh = 19, off = (el * 14) % Math.max(1, lines.length * lh + ph);
      font(13, 600); g.textAlign = 'left'; g.textBaseline = 'middle';
      for (let i = 0; i < lines.length; i++) { const yy = py + 44 + i * lh - off + ph * 0.25; if (yy < py + 20) continue; if (yy > py + ph) break; g.fillStyle = '#9A9AAE'; g.fillText(lines[i], R.x + 14, yy); }
      const gr = g.createLinearGradient(0, py + 28, 0, py + 60); gr.addColorStop(0, CARD); gr.addColorStop(1, 'rgba(23,23,31,0)'); g.fillStyle = gr; g.fillRect(R.x, py + 28, R.w, 32);
      g.restore(); return;
    }
    S.lines = null;
    // кандидаты: карточки с настоящими оценками; выбранные загораются, отброшенные гаснут (когда план проверен кодом)
    const hasClips = D.clips.length > 0, avail = R.y + R.h - y, cH = hasClips ? avail * 0.52 : avail, rowH = Math.max(34, Math.min(46, cH / Math.max(4, D.cands.length + 1)));
    text('КАНДИДАТЫ · ОЦЕНКА CLAUDE', R.x + 2, y + 6, 10, MUTED, 'left', 800); y += 18;
    const fitN = Math.max(1, Math.floor((cH - 18) / rowH)), show = D.cands.slice(0, fitN);
    show.forEach((k, i) => {
      const b = born('cand:' + i, t, 'c', 0.09); if (b > t) return; const p = ob((t - b) / 0.5), yy = y + i * rowH, h = rowH - 6;
      const lit = hasClips && k.sel, off = D.candsFinal && hasClips && !k.sel;
      A((off ? 0.42 : 1) * eo((t - b) / 0.3), () => { g.save(); g.translate((1 - p) * 40, 0);
        rr(R.x, yy, R.w, h, 12); g.fillStyle = lit ? 'rgba(198,255,61,.16)' : CARD; g.fill();
        const sc = k.score != null ? Math.round(k.score) : null; rr(R.x + 8, yy + h / 2 - 12, 34, 24, 8); g.fillStyle = lit ? AC : '#2A2A36'; g.fill(); text(sc != null ? String(sc) : '·', R.x + 25, yy + h / 2 + 0.5, 13, lit ? BG : TXT, 'center', 900);
        const tx = R.x + 50, tw = R.w - 50 - 60; font(12.5, 700); g.fillStyle = TXT; g.textAlign = 'left'; g.fillText(fit(k.gist, tw, 'g'), tx, yy + h / 2 - (h > 34 ? 5 : 0));
        if (h > 34 && sc != null) { rr(tx, yy + h / 2 + 7, tw, 3, 1.5); g.fillStyle = '#2A2A36'; g.fill(); rr(tx, yy + h / 2 + 7, tw * cl(sc / 100), 3, 1.5); g.fillStyle = lit ? AC : '#8A8A99'; g.fill(); }
        const r2 = k.t0 != null ? fmtT(k.t0) + (D.multi ? ' В' + (k.v + 1) : '') : ''; text(r2, R.x + R.w - 10, yy + h / 2 - (k.len ? 6 : 0), 11, MUTED, 'right', 700); if (k.len) text(fmtS(k.len), R.x + R.w - 10, yy + h / 2 + 8, 10.5, lit ? AC : DIM, 'right', 700);
        g.restore(); });
    });
    if (D.cands.length > show.length) text('и ещё ' + (D.cands.length - show.length), R.x + R.w / 2, y + show.length * rowH + 4, 11, MUTED, 'center', 700);
    S.shown.candsSel = D.cands.filter((k) => k.sel).length;
    if (!hasClips) return;
    // клипы: такт и цитата
    let y2 = R.y + TH + 14 + cH + 8; const cl2 = D.clips, rH = Math.max(26, Math.min(34, (R.y + R.h - y2 - 18) / Math.max(1, cl2.length)));
    text('В РОЛИК · ' + cl2.length + ' ' + plural(cl2.length, 'КЛИП', 'КЛИПА', 'КЛИПОВ'), R.x + 2, y2 + 6, 10, AC, 'left', 800); S.shown.clips = cl2.length; y2 += 18;
    const fit2 = Math.max(1, Math.floor((R.y + R.h - y2) / rH));
    cl2.slice(0, fit2).forEach((c, i) => { const b = born('clip:' + i, t, 'k', 0.12); if (b > t) return; const p = ob((t - b) / 0.45), yy = y2 + i * rH;
      A(eo((t - b) / 0.25), () => { g.save(); g.translate(0, (1 - p) * 12); const bw = c.beat ? pill(fit(c.beat, 90, 'b'), R.x, yy + rH / 2 - 2, AC, {sz: 10, h: 18}) : 0; font(12.5, 600); g.fillStyle = '#E4E4EA'; g.textAlign = 'left'; g.fillText(fit('«' + c.quote + '»', R.w - bw - 12, 'q'), R.x + bw + 8, yy + rH / 2 - 1); g.restore(); }); });
    if (cl2.length > fit2) text('и ещё ' + (cl2.length - fit2), R.x + R.w - 4, R.y + R.h - 6, 11, MUTED, 'right', 700);
  }

  // ===== экран 4: режу. Было → стало =====
  function sceneCut(R, t, o = {}) {
    const D = S.D, AC = acc(), st = S.enter.cut != null ? S.enter.cut : t, el = t - st, TH = Math.min(64, R.h * 0.13);
    const X0 = D.total, Y0 = D.outLen || D.len, Z = Math.max(0, X0 - Y0);
    if (!o.noTiles) tiles({x: R.x, y: R.y, w: R.w, h: TH}, [{v: fmtS(X0), l: 'было', k: 'before'}, {v: fmtS(Y0), l: 'стало', k: 'after', c: AC}, {v: fmtS(Z), l: 'вырезано', k: 'cut', c: '#FF7A5A'}], t);
    let y = R.y + (o.noTiles ? 0 : TH + 18);
    const x = R.x, w = R.w, bh = Math.min(34, R.h * 0.075), sx = (v, tt) => x + ((D.base[v] || 0) + tt) / Math.max(0.01, X0) * w;
    // полоса «было»: исходники целиком, куски лаймом, вырезки по видам, остальное штриховкой
    text('БЫЛО · ' + (D.multi ? D.vs.length + ' видео · ' : '') + fmtS(X0), x + 2, y + 6, 10, MUTED, 'left', 800); y += 16;
    const by = y; rr(x, by, w, bh, 9); g.fillStyle = '#1A1A24'; g.fill();
    g.save(); rr(x, by, w, bh, 9); g.clip(); g.strokeStyle = '#2C2C3C'; g.lineWidth = 2; for (let i = -bh; i < w; i += 7) { g.beginPath(); g.moveTo(x + i, by + bh); g.lineTo(x + i + bh, by); g.stroke(); }
    D.vs.forEach((v, i) => { if (i) { g.fillStyle = BG; g.fillRect(sx(v, 0) - 1.5, by, 3, bh); } });
    g.restore();
    // вырезки: загораются своим цветом и вылетают из шкалы вверх (место остаётся пустым)
    const outF = (i) => eo((el - 1.0 - Math.min(1, i * 0.04)) / 0.6);
    D.removed.forEach((r, i) => { const q = eo((el - 0.5 - Math.min(0.6, i * 0.03)) / 0.3), f = outF(i); if (q <= 0 || f >= 1) return; const k = KINDS[r.kind] || KINDS.drop, a = sx(+r.v || 0, r.s), ww = Math.max(2, sx(+r.v || 0, r.e) - a);
      A(q * (1 - f), () => { g.save(); g.translate(a + ww / 2, by + bh / 2 - f * 46); g.rotate((i % 2 ? 1 : -1) * f * 0.25); rr(-ww / 2, -bh / 2, ww, bh, 3); g.fillStyle = k[1]; g.fill(); g.restore(); }); });
    // куски: загораются по очереди, затем слетают вниз и встают вплотную в порядке ролика (настоящее сжатие)
    const ry = by + bh + Math.max(36, R.h * 0.09), rh = Math.min(48, R.h * 0.1), outW = w * (Y0 / Math.max(0.01, X0));
    const grow = eo((el - 2.3 - D.pieces.length * 0.05) / 0.7), RW = outW + (w - outW) * grow;
    D.pieces.forEach((p, k) => { const a0 = sx(p.v, p.s), a1 = sx(p.v, p.e), on = eo((el - k * 0.05) / 0.3); if (on <= 0) return;
      A(on * (1 - 0.65 * eo((el - 1.2 - k * 0.05) / 0.5)), () => { rr(a0, by, Math.max(2, a1 - a0), bh, 3); g.fillStyle = AC; g.fill(); });
      const f = eo((el - 1.2 - k * 0.05) / 0.7); if (f <= 0) return;
      const tx = x + p.o / Math.max(0.01, Y0) * RW, tw = Math.max(1.5, (p.e - p.s) / Math.max(0.01, Y0) * RW - (grow > 0.5 && D.pieces.length < 60 ? 2 : 0));
      const cx = a0 + (tx - a0) * f, cy = by + (ry - by) * f, cw = (a1 - a0) + (tw - (a1 - a0)) * f, ch = bh + (rh - bh) * f;
      rr(cx, cy, Math.max(1.5, cw), ch, 4 + 4 * grow); g.fillStyle = k % 2 ? AC : '#A9E62F'; g.fill();
      if (grow > 0.8 && cw > 18) text(String(k + 1), cx + cw / 2, cy + ch / 2 + 0.5, 11, BG, 'center', 900); });
    // подписи вырезок над полосой
    const lab = [];
    D.removed.forEach((r, i) => { const q = eo((el - 0.6 - Math.min(0.6, i * 0.03)) / 0.3) * (1 - outF(i)); if (q <= 0) return; const k = KINDS[r.kind] || KINDS.drop, a = sx(+r.v || 0, r.s), b = sx(+r.v || 0, r.e); font(10, 800); const tw = g.measureText(k[0]).width + 12; const cx = cl((a + b) / 2, x + tw / 2, x + w - tw / 2); if (lab.some(([l, rr2]) => cx - tw / 2 < rr2 + 2 && cx + tw / 2 > l - 2)) return; lab.push([cx - tw / 2, cx + tw / 2]);
      const f = outF(i); A(q, () => { pill(k[0], cx, by - 14 - f * 46, k[1], {sz: 10, h: 16, al: 'c', pad: 12}); }); });
    // подпись «стало» и итог
    A(eo((el - 1.4) / 0.4), () => text('СТАЛО · ' + D.pieces.length + ' ' + plural(D.pieces.length, 'КУСОК', 'КУСКА', 'КУСКОВ') + ' · ' + fmtS(Y0), x + 2, ry - 10, 10, AC, 'left', 800));
    S.shown.pieces = D.pieces.length;
    // метки оформления на готовой полосе (титры, вставки, звуки): по таблице DECOR
    let my = ry + rh + 6;
    if (D.decor.length && grow > 0.9) D.decor.forEach((d, di) => { const q = eo((el - 3.1 - di * 0.2) / 0.4); A(q, () => { d.sp.forEach(([a, b]) => { const xa = x + a / Math.max(0.01, Y0) * RW, xb = Math.max(xa + 2, x + b / Math.max(0.01, Y0) * RW); rr(xa, my + di * 7, xb - xa, 4, 2); g.fillStyle = d.c; g.fill(); }); }); });
    if (D.decor.length) my += D.decor.length * 7 + 4;
    // легенда: виды вырезок с настоящими счётчиками
    let ly = my + 14; const items = Object.entries(D.kinds).map(([k, v]) => [KINDS[k][0] + ' ×' + v.n + ' · ' + fmtS(v.d), KINDS[k][1]]);
    if (D.unused != null && D.unused > 0.05) items.push(['не вошло · ' + fmtS(D.unused), '#55556A']);
    if (D.faces.length) items.push(['лицо в ' + D.faceN + ' из ' + D.faces.length + ' кадров', AC]);
    D.decor.forEach((d) => items.push([d.n + ' · ' + d.cnt, d.c]));
    S.shown.kinds = items.map((i) => i[0]);
    let lx = x; items.forEach(([s, c], i) => { const q = eo((el - 1.8 - i * 0.12) / 0.35); font(11, 800); const tw = g.measureText(s).width + 18; if (lx + tw > x + w) { lx = x; ly += 26; } if (ly > R.y + R.h - 50) return; A(q, () => { g.save(); g.translate(0, (1 - ob((el - 1.8 - i * 0.12) / 0.45)) * 8); pill(s, lx, ly, c, {sz: 11, h: 22, ol: true, pad: 18}); g.restore(); }); lx += tw + 6; });
    // итог крупно
    const fy = Math.min(R.y + R.h - 16, ly + 52); if (!o.noTiles && fy > ly + 30) A(eo((el - 2.0) / 0.5), () => { const s = 'было ' + fmtS(X0) + '  →  стало ' + fmtS(Y0); font(Math.min(20, R.w / 16), 900); g.fillStyle = TXT; g.textAlign = 'center'; g.fillText(fit(s, w, 'big'), x + w / 2, fy - 12); text('вырезано ' + fmtS(Z) + (D.target ? ' · цель ' + fmtS(D.target) : ''), x + w / 2, fy + 12, 12.5, MUTED, 'center', 700); S.shown.total = s; });
    // фразы, которые Claude взял в ролик: влетают из готовой полосы в список
    const cy0 = fy + 40, rH = 30, room = Math.floor((R.y + R.h - cy0 - 18) / rH);
    if (!o.noTiles && D.clips.length && room >= 2) { const n = Math.min(room, D.clips.length); A(eo((el - 2.2) / 0.4), () => text('ФРАЗЫ В РОЛИКЕ · ' + D.clips.length, x + 2, cy0, 10, AC, 'left', 800)); S.shown.phr = D.clips.length;
      D.clips.slice(0, n).forEach((c, i) => { const b = 2.3 + i * 0.12, f = eo((el - b) / 0.55); if (f <= 0) return; const yy = cy0 + 20 + i * rH, y1 = ry + rh / 2, cy = y1 + (yy - y1) * f;
        A(Math.min(1, f * 1.5), () => { g.save(); g.translate(0, cy - yy); rr(x, yy - 12, w, 24, 12); g.fillStyle = CARD; g.fill(); text(String(i + 1), x + 13, yy + 0.5, 11, AC, 'center', 900); const bw = c.beat ? pill(fit(c.beat, 124, 'b'), x + 26, yy, '#2E3A1A', {sz: 9.5, h: 17, fg: AC, pad: 12}) : 0; font(12.5, 600); g.fillStyle = '#E4E4EA'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit('«' + c.quote + '»', w - 40 - bw, 'q2'), x + 32 + bw, yy + 0.5); g.restore(); }); });
      if (D.clips.length > n) A(eo((el - 3) / 0.4), () => text('и ещё ' + (D.clips.length - n), x + w - 4, cy0 + 20 + n * rH - 4, 11, MUTED, 'right', 700)); }
  }

  // ===== экран 5: ищу лица (настоящие замеры по кадрам) =====
  function sceneFaces(R, t) {
    const D = S.D, AC = acc(), TH = Math.min(64, R.h * 0.13), F = D.faces;
    const n = F.filter((f, i) => born('fc:' + i, t, 'f', 0.06) <= t), found = n.filter((f) => f.box).length;
    tiles({x: R.x, y: R.y, w: R.w, h: TH}, [{v: String(n.length), l: plural(n.length, 'кадр проверен', 'кадра проверено', 'кадров проверено'), k: 'faceChecked'}, {v: String(found), l: 'с лицом', k: 'faceFound', c: AC}], t);
    // готовая полоса сверху: какой кусок сейчас проверяется
    const y0 = R.y + TH + 14, Y0 = D.outLen || 1, bh = 26; text('КУСКИ РОЛИКА', R.x + 2, y0 + 4, 10, MUTED, 'left', 800);
    const last = n[n.length - 1];
    D.pieces.forEach((p, k) => { const xa = R.x + p.o / Y0 * R.w, xw = Math.max(1.5, (p.e - p.s) / Y0 * R.w - 2), on = last && (+last.v || 0) == p.v && last.t >= p.s && last.t <= p.e; rr(xa, y0 + 14, xw, bh, 5); g.fillStyle = on ? AC : '#2E3A1A'; g.fill(); });
    const GR = {x: R.x, y: y0 + 14 + bh + 14, w: R.w, h: R.y + R.h - (y0 + 14 + bh + 14)};
    if (!n.length) return; const f0 = n.find((f) => f.thumb) || n[0], asp = f0.thumb ? f0.thumb.width / f0.thumb.height : 9 / 16;
    // показываем последние кадры, сколько влезает крупно
    const maxN = Math.max(6, Math.floor(GR.h * GR.w / 4200)), list = n.slice(-maxN), G = grid(GR, list.length, asp, asp < 1 ? 84 : 140);
    list.forEach((f, j) => { const i = n.length - list.length + j, b = S.born.get('fc:' + i), tg = G.at(j), key = 'fc' + i; let p = S.pos.get(key); if (!p) { p = {x: tg.x, y: tg.y}; S.pos.set(key, p); } p.x += (tg.x - p.x) * 0.2; p.y += (tg.y - p.y) * 0.2;
      const s = ob((t - b) / 0.45); g.save(); g.translate(p.x + G.cw / 2, p.y + G.ch / 2); g.scale(0.5 + 0.5 * s, 0.5 + 0.5 * s); g.globalAlpha = eo((t - b) / 0.3) * (f.box ? 1 : 0.5);
      if (f.thumb) img(f.thumb, -G.cw / 2, -G.ch / 2, G.cw, G.ch, 8); else { rr(-G.cw / 2, -G.ch / 2, G.cw, G.ch, 8); g.fillStyle = CARD; g.fill(); }
      if (f.box) { const [a, b2, c, d] = f.box, q = eo((t - b - 0.25) / 0.35); const bx = -G.cw / 2 + a * G.cw, byy = -G.ch / 2 + b2 * G.ch, bw = (c - a) * G.cw, bhh = (d - b2) * G.ch, k2 = 1 + (1 - q) * 0.5; g.save(); g.translate(bx + bw / 2, byy + bhh / 2); g.scale(k2, k2); g.globalAlpha *= q; g.lineWidth = 2; g.strokeStyle = AC; rr(-bw / 2, -bhh / 2, bw, bhh, 4); g.stroke(); g.restore(); }
      else if (G.cw > 44) text('нет лица', 0, G.ch / 2 - 10, 9.5, '#C8C8D4', 'center', 800);
      g.restore(); });
  }

  // ===== экран 6: оформляю (стиль, хук, титры, вставки, звуки, проверки кодом) =====
  function sceneDecor(R, t) {
    const D = S.D, AC = acc(), st = S.enter.decor != null ? S.enter.decor : t, TH = R.h < 480 ? 46 : Math.min(64, R.h * 0.13), su = D.design && STYLE_UI[D.design.style];
    const list = [];
    if (su) list.push({v: su.n, l: 'стиль', k: 'dstyle', c: su.c});
    if (D.ins.length) list.push({v: String(D.ins.length), l: plural(D.ins.length, 'вставка', 'вставки', 'вставок'), k: 'ins', c: AC});
    if (D.caps.length) list.push({v: String(D.caps.length), l: plural(D.caps.length, 'фраза титров', 'фразы титров', 'фраз титров'), k: 'capsN'});
    else if (D.faces.length) list.push({v: D.faceN + ' / ' + D.faces.length, l: 'кадров с лицом', k: 'facesD'});
    if (D.sfxL.length && list.length < 3) list.push({v: String(D.sfxL.length), l: plural(D.sfxL.length, 'звук', 'звука', 'звуков'), k: 'sfxN'});
    if (!list.length) list.push({v: fmtS(D.outLen), l: 'длина ролика', k: 'len'});
    tiles({x: R.x, y: R.y, w: R.w, h: TH}, list.slice(0, 3), t);
    let y = R.y + TH + 14;
    // хук-заголовок в цветах стиля
    const ttl = D.design && D.design.title;
    if (ttl && su) { const b = born('hook', t, 'hook', 0), p = ob((t - b) / 0.5), hh = Math.min(66, R.h * 0.12);
      A(eo((t - b) / 0.3), () => { g.save(); g.translate(R.x + R.w / 2, y + hh / 2); g.scale(0.9 + 0.1 * p, 0.9 + 0.1 * p); rr(-R.w / 2, -hh / 2, R.w, hh, 14); g.fillStyle = su.bg; g.fill();
        text('ЗАГОЛОВОК', -R.w / 2 + 14, -hh / 2 + 13, 9.5, su.it, 'left', 800); font(Math.min(21, hh * 0.36), 800); g.fillStyle = su.fg; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit(ttl, R.w - 28, 'ttl'), -R.w / 2 + 14, 8); g.restore(); });
      S.shown.title = ttl; y += hh + 14; }
    // шкала готового ролика: куски, дорожки титров, вставок и звуков
    const Y0 = D.outLen || D.len || 1, lw = 54, x0 = R.x + lw, w0 = R.w - lw, X = (T) => x0 + cl(T / Y0) * w0;
    text('РОЛИК · ' + fmtS(Y0), R.x + 2, y + 5, 10, MUTED, 'left', 800); y += 14;
    D.pieces.forEach((p, k) => { rr(X(p.o), y, Math.max(1.5, (p.e - p.s) / Y0 * w0 - 2), 16, 4); g.fillStyle = k % 2 ? AC : '#A9E62F'; g.fill(); }); text('куски', R.x + 2, y + 8, 10, DIM, 'left', 700);
    const tC = y + 22, tI = tC + 14, tS = tI + 28; y = tS + 16;
    text('титры', R.x + 2, tC + 4, 10, DIM, 'left', 700); text('вставки', R.x + 2, tI + 10, 10, DIM, 'left', 700); text('звуки', R.x + 2, tS + 3, 10, DIM, 'left', 700);
    g.fillStyle = '#1C1C26'; g.fillRect(x0, tC + 3, w0, 2); g.fillRect(x0, tI + 10, w0, 2); g.fillRect(x0, tS + 2, w0, 2);
    // титры загораются по очереди на своих местах
    D.caps.forEach((c, i) => { const b = born('cap:' + i, t, 'cap', 0.035); if (b > t) return; const q = eo((t - b) / 0.25); A(q, () => { rr(X(c.T0), tC, Math.max(2, X(c.T1) - X(c.T0) - 1), 8, 3); g.fillStyle = '#FFFFFF'; g.fill(); }); });
    // вставки: пока Claude отвечает, приходят без времени (список ниже); после раскладки ложатся на шкалу из своей строки списка
    const insC = (su && su.c) || AC, rowsY = {};
    // звуки точками
    D.sfxL.forEach((x, i) => { const b = born('sfx:' + i, t, 'sfx', 0.08); if (b > t) return; const q = ob((t - b) / 0.35); g.fillStyle = '#FFA6CE'; g.beginPath(); g.arc(X(x.t), tS + 3, Math.max(0.1, 4 * q), 0, 7); g.fill(); });
    // нижняя часть: список вставок, лента фраз титров, проверки
    const bottom = R.y + R.h;
    let insY = y + 8; const short = R.h < 480; // на низкой панели вставки видны только на шкале, место отдаётся титрам и проверкам
    const insRows = D.ins.length && !short ? Math.min(D.ins.length, Math.max(1, Math.floor((bottom - insY) * (D.checks.length ? 0.28 : 0.4) / 26))) : 0;
    if (D.ins.length && insRows) { text((D.insTimed ? 'ВСТАВКИ' : 'CLAUDE ПРЕДЛАГАЕТ ВСТАВКИ') + ' · ' + D.ins.length, R.x + 2, insY, 10, insC == '#BFE3CC' ? '#BFE3CC' : AC, 'left', 800); insY += 16;
      D.ins.slice(0, insRows).forEach((x, i) => { const b = born('ins:' + i, t, 'ins', 0.12); if (b > t) return; const yy = insY + i * 26, q = ob((t - b) / 0.45);
        A(eo((t - b) / 0.3), () => { g.save(); g.translate((1 - q) * 30, 0); rr(R.x, yy, R.w, 22, 11); g.fillStyle = CARD; g.fill(); const pw = pill(ITYPE[x.type] || x.type, R.x + 4, yy + 11, insC, {sz: 10, h: 16, pad: 12, fg: '#0E0E16'});
          const tm = x.t != null ? fmtT(Math.floor(x.t)) : ''; font(12, 600); g.fillStyle = '#E4E4EA'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit(x.text || '', R.w - pw - 20 - (tm ? 40 : 0), 'it'), R.x + pw + 12, yy + 11.5); if (tm) text(tm, R.x + R.w - 10, yy + 11.5, 11, MUTED, 'right', 700); g.restore(); });
        rowsY[i] = yy + 11; });
      if (D.ins.length > insRows) text('и ещё ' + (D.ins.length - insRows), R.x + R.w - 4, insY + insRows * 26 + 4, 10.5, MUTED, 'right', 700);
      insY += insRows * 26 + (D.ins.length > insRows ? 14 : 4); }
    D.ins.forEach((x, i) => { if (x.t == null) return; const b = born('insT:' + i, t, 'insT', 0.12); if (b > t) return; const f = eo((t - b) / 0.6), xa = X(x.t), xb = Math.max(xa + 6, X(x.t + x.d)), sy = rowsY[i] != null ? rowsY[i] : tI + 11, yy = sy + (tI - sy) * f;
      g.save(); g.globalAlpha = 0.6 + 0.4 * f; rr(xa, yy, xb - xa, 22, 6); g.fillStyle = insC; g.fill(); if (xb - xa > 26) { font(9.5, 800); g.fillStyle = '#0E0E16'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit(ITYPE[x.type] || x.type, xb - xa - 8, 'itl'), xa + 4, yy + 11.5); } g.restore(); });
    S.shown.insTimed = D.ins.filter((x) => x.t != null).length;
    // проверки кодом: галочка или крестик по мере прихода результатов
    let chY = bottom; if (D.checks.length) { const rh = 21, n = Math.min(D.checks.length, Math.max(1, Math.floor((bottom - insY - 18) * (D.caps.length ? (R.h < 480 ? 0.4 : 0.62) : 1) / rh))); chY = bottom - n * rh - 18;
      const okN = D.checks.filter((c) => c.ok === true).length, badN = D.checks.filter((c) => c.ok === false).length; text('ПРОВЕРКИ КОДОМ · ' + okN + ' ИЗ ' + D.checks.length, R.x + 2, chY + 4, 10, badN ? '#FF7A5A' : AC, 'left', 800); S.shown.checks = okN + '/' + D.checks.length;
      D.checks.slice(0, n).forEach((c, i) => { const b = born('chk:' + i, t, 'chk', 0.1); if (b > t) return; const yy = chY + 18 + i * rh + 8, q = ob((t - b) / 0.35);
        A(eo((t - b) / 0.25), () => { g.save(); g.translate(R.x + 9, yy); g.scale(q, q); const un = c.ok !== true && c.ok !== false; g.fillStyle = un ? '#55556A' : c.ok ? AC : '#FF5A5A'; g.beginPath(); g.arc(0, 0, 8, 0, 7); g.fill(); g.strokeStyle = '#0E0E16'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath();
          if (un) { g.moveTo(-3.5, 0); g.lineTo(3.5, 0); } else if (c.ok) { g.moveTo(-3.5, 0); g.lineTo(-1, 2.8); g.lineTo(3.8, -2.6); } else { g.moveTo(-3, -3); g.lineTo(3, 3); g.moveTo(3, -3); g.lineTo(-3, 3); } g.stroke(); g.restore();
          font(12, 600); g.fillStyle = un ? '#8A8A99' : c.ok ? '#D8D8E2' : '#FFB4A8'; g.textAlign = 'left'; g.textBaseline = 'middle'; const nt = c.note ? ' · ' + c.note : ''; g.fillText(fit(c.name + nt, R.w - 26, 'ck'), R.x + 24, yy + 0.5); }); });
      if (D.checks.length > n) text('и ещё ' + (D.checks.length - n), R.x + R.w - 4, bottom - 4, 10.5, MUTED, 'right', 700); }
    // лента фраз титров: фразы влетают со своих мест на дорожке титров
    const capTop = insY + 8, capBot = chY - 10;
    if (D.caps.length && capBot - capTop > 46) { text('ТИТРЫ · ' + D.caps.length + ' ' + plural(D.caps.length, 'ФРАЗА', 'ФРАЗЫ', 'ФРАЗ'), R.x + 2, capTop, 10, MUTED, 'left', 800); S.shown.capsN = D.caps.length;
      font(13, 700); const maxL = Math.floor((capBot - capTop - 12) / 26);
      // раскладка с фразы i0; если все не помещаются, показываются последние, сколько влезает (без обрезки)
      const layFrom = (i0) => { const out = []; let lx = R.x, ly = capTop + 22; for (let i = i0; i < D.caps.length; i++) { const tw = Math.min(R.w, g.measureText(D.caps[i].text).width + 18); if (lx + tw > R.x + R.w) { lx = R.x; ly += 26; } if ((ly - capTop - 22) / 26 >= maxL) return null; out.push([i, lx, ly, tw]); lx += tw + 6; } return out; };
      let lay = layFrom(0), i0 = 0; while (!lay && i0 < D.caps.length - 1) lay = layFrom(++i0); lay = lay || [];
      lay.forEach(([i, x, yy, tw]) => { const b = S.born.get('cap:' + i); if (b == null || b > t) return; const f = eo((t - b) / 0.5), c = D.caps[i], sx = X(c.T0), cx = sx + (x - sx) * f, cy = tC + (yy - tC) * f;
        A(Math.min(1, f * 2), () => { rr(cx, cy - 11, tw, 22, 11); g.fillStyle = f < 1 ? 'rgba(255,255,255,.14)' : CARD2; g.fill(); font(13, 700); g.fillStyle = TXT; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(fit(c.text, tw - 18, 'cp'), cx + 9, cy + 0.5); }); });
      if (lay.length < D.caps.length) text('показаны последние ' + lay.length, R.x + R.w - 4, capTop, 10, MUTED, 'right', 700); }
    else if (!D.caps.length && !D.checks.length && capBot - capTop > 80) {
      // ждём оформление: честный счётчик ожидания и текст готового ролика, который получил Claude
      const el = Math.max(0, t - st); text('Жду оформление от Claude · ' + Math.floor(el) + ' с', R.x + R.w / 2, capTop + 10, 13.5, TXT, 'center', 800); S.shown.waitD = Math.floor(el);
      const py = capTop + 28, ph = capBot - py; if (ph > 50) { rr(R.x, py, R.w, ph, 14); g.fillStyle = CARD; g.fill(); text('ТЕКСТ РОЛИКА, КОТОРЫЙ ПОЛУЧИЛ CLAUDE', R.x + 12, py + 14, 9.5, MUTED, 'left', 800);
        const lines = S.flines || (S.flines = (() => { font(13, 600); const out = []; let cur = ''; for (const w of D.finalText()) { const n2 = cur + w + ' '; if (g.measureText(n2).width > R.w - 24 && cur) { out.push(cur); cur = w + ' '; } else cur = n2; if (out.length > 300) break; } if (cur) out.push(cur); return out; })());
        g.save(); rr(R.x, py + 26, R.w, ph - 30, 10); g.clip(); const lh = 19, off = (el * 12) % Math.max(1, lines.length * lh + ph); font(13, 600); g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = '#9A9AAE';
        for (let i = 0; i < lines.length; i++) { const yy = py + 40 + i * lh - off + ph * 0.2; if (yy < py + 22) continue; if (yy > py + ph) break; g.fillText(lines[i], R.x + 12, yy); } g.restore(); } }
  }

  const SCENES = {listen: sceneListen, frames: sceneFrames, pick: scenePick, cut: sceneCut, faces: sceneFaces, decor: sceneDecor};

  // ===== шаги процесса сверху: настоящие этапы, пройденные с галочкой =====
  function steps(R, t) {
    const D = S.D, AC = acc(), cur = STEP_OF[D.stage.id] != null ? STEP_OF[D.stage.id] : -1;
    if (D.stage.id) S.seen.add(STEP_OF[D.stage.id]);
    font(12, 800); const lab = cur >= 0 && cur < STEPS.length ? STEPS[cur][1] : '', curW = lab ? g.measureText(lab).width + 40 : 0, dot = 26, gap = 6;
    const n = STEPS.length, tot = curW + (n - (lab ? 1 : 0)) * dot + (n - 1) * gap; let x = R.x + (R.w - tot) / 2; const cy = R.y + R.h / 2;
    // лица конвейер может искать параллельно с титрами: шаг «Лица» идёт, пока приходят замеры, и готов, когда есть итог по кускам
    if (D.faceBoxes) S.seen.add(4);
    STEPS.forEach(([id, nm], i) => { const isCur = i == cur, par = i == 4 && !isCur && D.faces.length > 0 && !D.faceBoxes, done = !par && (i < cur || cur == 6 || (i == 4 && !!D.faceBoxes)), skipped = done && !S.seen.has(i), w = isCur ? curW : dot;
      if (i) { g.fillStyle = i <= cur ? 'rgba(198,255,61,.5)' : LINE; g.fillRect(x - gap, cy - 1, gap, 2); }
      rr(x, cy - 13, w, 26, 13); g.fillStyle = isCur ? AC : (done && !skipped) || par ? 'rgba(198,255,61,.16)' : CARD; g.fill();
      if (isCur) { text(String(i + 1), x + 14, cy + 0.5, 11, BG, 'center', 900); text(nm, x + 26, cy + 0.5, 12, BG, 'left', 800); }
      else if (done && !skipped) { g.strokeStyle = AC; g.lineWidth = 2.2; g.lineCap = 'round'; g.beginPath(); g.moveTo(x + 8, cy); g.lineTo(x + 11.5, cy + 3.5); g.lineTo(x + 18, cy - 4); g.stroke(); }
      else if (par) text(String(i + 1), x + w / 2, cy + 0.5, 11, AC, 'center', 900);
      else text(skipped ? '–' : String(i + 1), x + w / 2, cy + 0.5, 11, skipped ? DIM : MUTED, 'center', 800);
      x += w + gap; });
    S.shown.step = lab;
  }
  // подвал: этап словами и общий прогресс только из stage.p
  function footer(R, t) {
    const D = S.D, AC = acc(), st = D.stage, inf = (opt.info && opt.info()) || {}; let p = num(st.p);
    if ((st.id == 'check' || st.id == 'faces') && num(inf.p) != null && inf.p > (p || 0) && inf.p < 1) p = inf.p; // доля проверенных кусков и кадров с лицами (настоящий счёт конвейера)
    text(fit(st.name || 'ИИ-монтаж', R.w - 60, 'fn'), R.x, R.y + 12, 15, AC, 'left', 800);
    font(12.5, 500); g.fillStyle = '#A1A1AA'; g.textAlign = 'left'; g.fillText(fit(st.sub || '', R.w, 'fs'), R.x, R.y + 32);
    if (p != null) { S.pbar += (cl(p) - S.pbar) * 0.12; const pct = Math.round(cl(p) * 100); text(pct + '%', R.x + R.w, R.y + 12, 14, TXT, 'right', 800); S.shown.pct = pct;
      rr(R.x, R.y + 48, R.w, 6, 3); g.fillStyle = '#22222C'; g.fill(); rr(R.x, R.y + 48, Math.max(6, R.w * S.pbar), 6, 3); g.fillStyle = AC; g.fill();
   }
  }

  // ===== кадр =====
  function frame(t) {
    const d = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
    if (W != w || H != h || cv.width != Math.round(w * d)) { W = w; H = h; cv.width = Math.round(w * d); cv.height = Math.round(h * d); fitCache.clear(); }
    const L = (opt.get && opt.get()) || {};
    if (!S || S.obj !== L) { S = fresh(L); S.t0 = t; }
    if (S.ver !== L.t || !S.D) { S.D = derive(L); S.ver = L.t; }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
    const pad = W < 380 ? 16 : 18, top = opt.top || 0, sh = 44, fh = 64;
    const R = {x: pad, y: top + pad + sh + 14, w: W - pad * 2, h: H - top - pad * 2 - sh - 14 - fh - 16};
    steps({x: pad, y: top + pad, w: W - pad * 2, h: sh}, t);
    let sc = pickScene(S.D);
    if (S.pickHold == null && (S.D.cands.length || S.D.clips.length)) S.pickHold = t + Math.min(4.5, 1.6 + 0.09 * S.D.cands.length + 0.12 * S.D.clips.length);
    if (S.pickHold != null && t < S.pickHold && (sc == 'cut' || sc == 'faces' || sc == 'decor')) sc = 'pick';
    // шкала «было → стало» успевает показаться, даже если конвейер сразу ушёл в оформление
    if (S.cutUntil == null && S.D.pieces.length && sc != 'pick') S.cutUntil = t + 3.8;
    if (S.cutUntil != null && t < S.cutUntil && (sc == 'decor' || sc == 'faces')) sc = 'cut';
    if (sc != S.scene) { S.prev = S.scene; S.scene = sc; S.tT = t; if (S.enter[sc] == null) S.enter[sc] = t; }
    const tp = (t - S.tT) / 0.55;
    // переход: прошлый экран уезжает вверх и гаснет, новый въезжает снизу с отскоком; по краю пробегает лаймовая полоса
    g.save(); g.beginPath(); g.rect(0, R.y - 30, W, R.h + 36); g.clip();
    if (S.prev && tp < 1 && SCENES[S.prev]) A(1 - eo(tp * 1.4), () => { g.save(); g.translate(0, -30 * eo(tp)); SCENES[S.prev](R, t); g.restore(); });
    A(S.prev ? eo(tp) : eo((t - S.t0) / 0.4), () => { g.save(); const q = S.prev ? ob(tp) : 1; g.translate(0, (1 - q) * 46); SCENES[sc](R, t); g.restore(); });
    g.restore();
    if (S.prev && tp < 1) { const x = R.x - 20 + (R.w + 40) * eo(tp); g.fillStyle = acc(); g.globalAlpha = 0.85 * (1 - tp); g.fillRect(x - 2, R.y - 6, 4, R.h + 12); g.globalAlpha = 1; }
    footer({x: pad, y: H - pad - fh, w: W - pad * 2, h: fh}, t);
    S.shown.scene = sc; window.__aiviz = {scene: sc, shown: S.shown, frames: (window.__aiviz ? window.__aiviz.frames : 0) + 1};
  }

  const loop = (now) => { if (dead) return; raf = requestAnimationFrame(loop); try { frame(now / 1000); } catch (e) { if (!S || !S.err) { if (S) S.err = 1; console.warn('aiviz ' + (e && e.stack || e)); } } };
  raf = requestAnimationFrame(loop);
  return {
    destroy() { dead = true; cancelAnimationFrame(raf); raf = 0; S = null; fitCache.clear(); try { cv.width = 0; cv.height = 0; } catch (e) {} window.__aivizLive = (window.__aivizLive || 1) - 1; },
    get running() { return !dead; },
  };
}
