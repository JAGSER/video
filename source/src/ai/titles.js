// Титры по словам. Один и тот же слой рисует их и в плеере, и при сборке MP4: всё считается от времени ролика,
// поэтому кадр всегда одинаковый, листаешь ли пальцем, смотришь или сохраняешь.
import './titles.css';
import {decorLayer} from './decor.js';

// Отобранные стили из проекта «Субтитры для вертикали» (те же классы и цвета)
export const TSTYLES = [
  {id: 'blog', n: 'Блогер', x: 'f-golosr s-blog x-soft', v: {k: '#6FD3FF', s: 4.6, lh: 1.15, sh: 'rgba(0,0,0,.5)'}, grp: true, sfx: 'impact-light-soft'},
  {id: 'kara', n: 'Караоке', x: 'f-mont up m-kara a-scale x-soft', v: {ac: '#FFE14D', s: 8.6, dim: 'rgba(255,255,255,.5)', lh: 1.05}, sfx: 'pop-small-in'},
  {id: 'hormozi', n: 'Хормози', x: 'f-mont up e-pop k-color a-color x-stroke x-hard', v: {ac: '#3CFF5C', k: '#FFE600', s: 9, sw: '.07em', lh: 1.02}, sfx: 'pop-small-in'},
  {id: 'plate', n: 'Белая плашка', x: 'f-interb up e-rise b-plate2 a-color', v: {fg: '#111', ac: '#E8473B', s: 6.6, lh: 1.15}, sfx: 'impact-light-soft'},
  {id: 'podcast', n: 'Подкаст', x: 'f-onest m-kara b-plate a-under', v: {dim: 'rgba(255,255,255,.45)', ac: '#FF9F1C', s: 6.2, lh: 1.25}, sfx: 'impact-light-soft'},
  {id: 'marker', n: 'Маркер', x: 'f-golos e-rise k-marker x-soft', v: {k: '#FFD84D', s: 7, lh: 1.25}, sfx: 'writing-highlighter'},
  {id: 'mix', n: 'Микс шрифтов', x: 'f-interb e-rise k-serif x-soft', v: {k: '#FFE3A3', s: 7.8, lh: 1.1}, sfx: 'shimmer-short-soft'},
  {id: 'cinema', n: 'Кино', x: 'f-playfair e-blur a-color x-soft', v: {fg: '#F6ECDD', ac: '#FFD9A0', s: 7.8, lh: 1.12, sh: 'rgba(0,0,0,.7)'}, sfx: 'shimmer-short-soft'},
  {id: 'punch', n: 'Слово-удар', x: 'f-fira up m-one e-punch k-color x-stroke x-deep', v: {k: '#FFD23F', s: 17, sw: '.04em', lh: 1}, one: true, sfx: 'impact-medium-soft'},
  {id: 'minimal', n: 'Минимал', x: 'f-golosr low e-fade k-bold x-soft', v: {s: 5.6, lh: 1.3, sh: 'rgba(0,0,0,.4)'}, sfx: 'digital-blip-subtle'},
];
export const tstyle = (id) => TSTYLES.find((s) => s.id == id) || null;

// шрифты лежат рядом со сборкой; при первом вызове подключаются и дожидаются загрузки
const FONTS = [['TMont', 'mont-900', '900', 'normal'], ['TOnest', 'onest-800', '800', 'normal'], ['TGolos', 'golos-700', '700', 'normal'], ['TGolos', 'golos-500', '500', 'normal'],
  ['TInterT', 'intert-800', '800', 'normal'], ['TPlayf', 'playf-500i', '500', 'italic'], ['TFira', 'firaxc-800', '800', 'normal'],
  ['TOnest', 'onest-600', '600', 'normal'], ['TOnest', 'onest-500', '500', 'normal'], ['TMarck', 'marck-400', '400', 'normal']];
const RANGES = {cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116', latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'};
let fontsP = null;
export function loadTitleFonts() {
  if (fontsP) return fontsP;
  const list = [];
  for (const [fam, file, w, st] of FONTS) for (const sub of ['cyrillic', 'latin']) {
    try { const f = new FontFace(fam, `url(${new URL('fonts/' + file + '-' + sub + '.woff2', document.baseURI).href}) format("woff2")`, {weight: w, style: st, unicodeRange: RANGES[sub]}); document.fonts.add(f); list.push(f.load().catch(() => null)); } catch (e) {}
  }
  fontsP = Promise.all(list);
  return fontsP;
}

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
// конец показа фразы: до следующей фразы, но не дольше 0,7 с после последнего слова
function endOf(caps, i) { const p = caps[i], n = caps[i + 1]; let e = p.T1 + 0.7; if (n) e = Math.min(e, n.T0 - 0.04); return Math.max(p.T1, e); }
export function capIndexAt(caps, T) { for (let i = 0; i < caps.length; i++) { if (T < caps[i].T0 - 0.06) return -1; if (T < endOf(caps, i)) return i; } return -1; }

// слой титров внутри host (host должен быть позиционирован: absolute/relative)
export function capLayer(host) {
  const el = document.createElement('div'); el.className = 'ttl'; host.appendChild(el);
  // оформление 2b (canvas): данные приходят свойством массива титров caps.decor
  const dl = decorLayer(host);
  let caps = [], sty = null, cur = -1, sub = null, ws = [], key = '', flashes = [];
  const fl = document.createElement('div'); fl.className = 'flash'; fl.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%" style="position:absolute;inset:0;width:100%;height:100%"><defs><radialGradient id="ttlfl" cx="50" cy="46" r="62" gradientUnits="userSpaceOnUse" gradientTransform="translate(50 46) scale(1 0.62) translate(-50 -46)"><stop offset="0" stop-color="#fff"/><stop offset="0.25" stop-color="#fff" stop-opacity=".92"/><stop offset="0.55" stop-color="#e1ecff" stop-opacity=".5"/><stop offset="1" stop-color="#bed2ff" stop-opacity="0"/></radialGradient></defs><rect width="100" height="100" fill="url(#ttlfl)"/></svg>';
  function build(i) {
    el.textContent = ''; el.appendChild(fl); cur = i; sub = null; ws = [];
    if (i < 0 || !sty) return;
    const p = caps[i];
    sub = document.createElement('div'); sub.className = 'sub ' + sty.x;
    for (const [k, v] of Object.entries(sty.v)) sub.style.setProperty('--' + k, String(v));
    if (p.top != null) sub.style.setProperty('--top', p.top + '%');
    // стиль-«стопка»: слова до ключевых, ключевые одной строкой крупно, слова после
    const k0 = sty.grp ? p.words.findIndex((w) => w.key) : -1; let k1 = k0; if (k0 >= 0) while (k1 + 1 < p.words.length && p.words[k1 + 1].key) k1++;
    const box = (cls) => { const b = document.createElement('span'); b.className = cls; sub.appendChild(b); return b; };
    const pre = k0 > 0 ? box('ln pre') : null, kg = k0 >= 0 ? box('kg') : null, post = k0 >= 0 && k1 < p.words.length - 1 ? box('ln post' + (p.words.length - 1 - k1 <= 3 ? ' pill' + (p.pill == 'blue' ? ' blue' : '') : '')) : null;
    p.words.forEach((w, j) => {
      const W = document.createElement('span'); W.className = 'w' + (w.key ? ' key' : '');
      const I = document.createElement('span'); I.className = 'i';
      Array.from(String(w.w)).forEach((ch, q) => { const c = document.createElement('span'); c.className = 'c'; c.style.setProperty('--i', q); c.textContent = ch; I.appendChild(c); });
      W.appendChild(I); (k0 < 0 ? sub : j < k0 ? pre : j <= k1 ? kg : post).appendChild(W); ws.push(W);
    });
    el.appendChild(sub); fit();
  }
  // самое длинное слово должно влезать в 86% ширины кадра
  function fit() {
    if (!sub) return; sub.style.setProperty('--fit', '1');
    const max = el.clientWidth * 0.86; if (!max) return;
    let m = 0; if (sty && sty.grp) { sub.querySelectorAll('.kg,.ln').forEach((b) => { let x = 0; b.querySelectorAll('.w').forEach((w) => { x += w.offsetWidth; }); m = Math.max(m, x * 1.08); }); } else if (sty && sty.one) { ws.forEach((w) => { const d = w.style.display; w.style.display = 'inline-block'; m = Math.max(m, w.offsetWidth); w.style.display = d; }); } else ws.forEach((w) => { m = Math.max(m, w.offsetWidth); });
    if (m > max) sub.style.setProperty('--fit', (max / m * 0.98).toFixed(3));
  }
  function at(T) {
    dl.at(T);
    let fo = 0; for (const f of flashes) { const d = T - f; if (d > -0.12 && d < 0.4) fo = Math.max(fo, d < 0 ? (d + 0.12) / 0.12 : Math.pow(1 - d / 0.4, 1.6)); }
    fl.style.opacity = fo ? (0.92 * fo).toFixed(3) : '0';
    const i = capIndexAt(caps, T);
    if (i !== cur) build(i);
    if (!sub) return;
    const p = caps[i];
    let k = -1; p.words.forEach((w, j) => { if (T >= w.T0 - 0.03) k = j; });
    ws.forEach((W, j) => { W.classList.toggle('on', j <= k); W.classList.toggle('cur', j === k); });
    sub.querySelectorAll('.post').forEach((b) => { const f = b.querySelector('.w'); b.classList.toggle('on', !!(f && f.classList.contains('on'))); });
    // плавный уход, только если после фразы есть пауза
    const e = endOf(caps, i), nx = caps[i + 1], gap = !nx || nx.T0 - e > 0.1;
    sub.style.opacity = gap ? String(clamp((e - T) / 0.22)) : '1';
    getComputedStyle(sub).opacity; // применить классы до того, как ставить время анимаций
    for (const a of sub.getAnimations({subtree: true})) {
      const tg = a.effect && a.effect.target, W = tg && tg.closest ? tg.closest('.w') : null, j = W ? ws.indexOf(W) : -1, w = j >= 0 ? p.words[j] : null;
      let base = p.T0;
      if (typeof CSSTransition != 'undefined' && a instanceof CSSTransition) {
        if (!w || j > k) { a.finish(); continue; }
        base = j < k && p.words[j + 1] && T >= p.words[j + 1].T0 - 0.03 ? p.words[j + 1].T0 - 0.03 : w.T0 - 0.03;
      } else if (w) base = w.T0 - 0.03;
      try { a.currentTime = Math.max(0, (T - base) * 1000); a.pause(); } catch (er) {}
    }
  }
  return {
    el,
    set(c, s, fx) { dl.set(c && c.decor); flashes = (fx && fx.flashes) || []; const nk = (s && s.id) + ':' + (c ? c.length : 0) + ':' + (c && c[0] ? c[0].T0 + ':' + c[c.length - 1].T1 : '') + ':' + (c ? c.map((x) => x.top + x.words.length).join(',') : ''); caps = c || []; sty = s || null; if (nk !== key) { key = nk; cur = -2; } },
    at,
    refit() { fit(); dl.refit(); },
    destroy() { el.remove(); dl.destroy(); },
  };
}

// титры в источнике (по видео и словам) → титры по времени готового ролика
// ph: [{v, i0, i1, key:[номера слов], top}], words: {v: [{w,t0,t1}]}, scenes: куски монтажа
export function capsOut(ph, words, scenes) {
  if (!ph || !ph.length || !scenes || !scenes.length) return [];
  const pieces = []; let o = 0; for (const p of scenes) { pieces.push({v: p.v || 0, s: p.s, e: p.e, o}); o += p.e - p.s; }
  const mapT = (v, t) => { for (const q of pieces) if (q.v == v && t >= q.s - 0.001 && t < q.e) return q.o + (t - q.s); return null; };
  const out = [];
  for (const P of ph) {
    const W = words[P.v] || []; const list = [];
    for (let i = P.i0; i <= P.i1 && i < W.length; i++) {
      const w = W[i]; if (!w) continue; if (P.fix && P.fix[i] === '') continue;
      const mid = (w.t0 + w.t1) / 2, T0 = mapT(P.v, Math.max(w.t0, mid - 0.12)); if (T0 == null) continue;
      const T1 = mapT(P.v, Math.min(w.t1, mid + 0.4)); list.push({w: String((P.fix && P.fix[i]) || w.w).replace(/[.,;:…]+$/, '').replace(/^[«"]+|[»"]+$/g, ''), T0, T1: T1 == null ? T0 + 0.25 : Math.max(T0 + 0.05, T1), key: (P.key || []).includes(i)});
    }
    if (!list.length) continue;
    list.sort((a, b) => a.T0 - b.T0);
    out.push({T0: list[0].T0, T1: list[list.length - 1].T1, top: P.top, pill: P.pill, words: list, k: ph.indexOf(P)});
  }
  out.sort((a, b) => a.T0 - b.T0);
  // фразы не наезжают друг на друга
  for (let i = 1; i < out.length; i++) if (out[i].T0 < out[i - 1].T1) out[i - 1].T1 = Math.max(out[i - 1].T0 + 0.1, out[i].T0 - 0.02);
  return out;
}
