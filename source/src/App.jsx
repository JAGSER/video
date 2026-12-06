import React, {useEffect, useMemo, useRef, useState, useCallback} from 'react';
import {Montage, FPS} from './Montage.jsx';
import Studio from './ui/Studio.jsx';
import {buildPhrases, derive as deriveEdit, segsFor, segsForRange, pausesOf} from './edit.js';
import {route, runOp} from './ops.js';
import {askAI, b64, parseJSON, audioWav, grabFrames, ANALYZE_PROMPT, OVERLAY_PROMPT, styleRules, STYLE_PICK, askClaudeChat, extractCode, LAND_NOTE} from './ai.js';
import {makeK, compile, selfCheck, makeSoundWav, setFrame, listElements} from './overlay.js';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const fmt = (t) => { t = Math.max(0, t); return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'); };
const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е');
const LS = {get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }};
const SUBS = {karaoke: 'Караоке', pop: 'По слову', type: 'Печать', neon: 'Неон', wave: 'Волна', off: 'Выключить'};
const cutT = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
export function mapSrc(segs, T) { for (let i = 0; i < segs.length; i++) { const g = segs[i]; if (T < g.o + (g.e - g.s) || i == segs.length - 1) return g.s + clamp(T - g.o, 0, g.e - g.s); } return 0; }
// Пока всё выключено (решение Юрия): только полотно загрузки и переключатель ПК / телефон. Вернуть: MINIMAL = false.
export const MINIMAL = true;
const EMPTY = {dur: 0, vw: 0, vh: 0, words: [], keep: [], cuts: [], faces: [], phr: [], drop: [], removePauses: false, scenes: [], scOrder: null, scDrop: [], reels: null, subStyle: 'karaoke', subPos: null, subSize: 1, title: '', src: null, file: null, theme: {}, an: null, overlay: null, soundUrl: null, styleId: ''};
const RU_SFX = {swipe: 'свайп', whoosh: 'вжух', pop: 'поп', thud: 'удар', hit: 'удар', click: 'щелчок', tick: 'тик', ding: 'дзынь', boom: 'бум', rise: 'нарастание', snap: 'щелчок'};

// ===== локальный разбор видео: кадры для просмотра процесса и честные смены сцен =====
async function scanVideo(url, dur, land, proc, alive) {
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  await new Promise((r) => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 5000); });
  if (!v.videoWidth) return {cuts: [], frames: []};
  const step = clamp(dur / 160, 0.33, 1.2), n = Math.max(2, Math.floor(dur / step));
  const sw = land ? 32 : 18, sh = land ? 18 : 32, tw = land ? 72 : 40, th = land ? 40 : 72;
  const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh; const sg = sc.getContext('2d', {willReadFrequently: true});
  let prev = null; const diffs = [];
  for (let i = 0; i < n && alive(); i++) {
    const t = Math.min(dur - 0.05, (i + 0.5) * step);
    await new Promise((r) => { v.onseeked = r; v.currentTime = t; setTimeout(r, 1500); });
    const s2 = Math.max(sw / v.videoWidth, sh / v.videoHeight); sg.drawImage(v, (sw - v.videoWidth * s2) / 2, (sh - v.videoHeight * s2) / 2, v.videoWidth * s2, v.videoHeight * s2);
    const d = sg.getImageData(0, 0, sw, sh).data;
    let diff = 0; if (prev) { for (let j = 0; j < d.length; j += 4) diff += Math.abs(d[j] - prev[j]) + Math.abs(d[j + 1] - prev[j + 1]) + Math.abs(d[j + 2] - prev[j + 2]); diff /= (d.length / 4) * 3; }
    prev = d; diffs.push({t, diff});
    const tc = document.createElement('canvas'); tc.width = tw; tc.height = th; const s3 = Math.max(tw / v.videoWidth, th / v.videoHeight); tc.getContext('2d').drawImage(v, (tw - v.videoWidth * s3) / 2, (th - v.videoHeight * s3) / 2, v.videoWidth * s3, v.videoHeight * s3);
    const fr = {t, img: tc, diff, cut: false};
    // смена сцены: резкий скачок картинки против обычного движения
    if (diffs.length > 2) { const arr = diffs.slice(0, -1).map((x) => x.diff).sort((a, b) => a - b), med = arr[Math.floor(arr.length / 2)] || 0; const lastCut = proc.cuts.length ? proc.cuts[proc.cuts.length - 1] : 0; if (diff > Math.max(28, med * 3.2) && t - lastCut > 1.2 && dur - t > 1) { fr.cut = true; proc.cuts.push(t); } }
    proc.frames.push(fr); proc.scanT = t;
  }
  v.removeAttribute('src'); v.load();
  // окончательно: смена сцены = одиночный всплеск разницы кадров против соседей и местной медианы
  const F = proc.frames, cuts = [];
  F.forEach((f) => { f.cut = false; });
  for (let i = 1; i < F.length; i++) {
    const d = F[i].diff, loc = F.slice(Math.max(1, i - 6), i + 7).filter((x, k, arr) => x !== F[i] && x.diff > 0).map((x) => x.diff).sort((a, b) => a - b);
    const med = loc.length ? loc[Math.floor(loc.length / 2)] : 0, nb = Math.max((F[i - 1] || {}).diff || 0, (F[i + 1] || {}).diff || 0);
    if (d > Math.max(35, med * 3) && d > nb * 1.8 && F[i].t - (cuts.length ? cuts[cuts.length - 1] : 0) > 1.2 && dur - F[i].t > 1.8) { cuts.push(F[i].t); F[i].cut = true; }
  }
  proc.cuts = cuts;
  return proc;
}
// волна звука и паузы по громкости (для экрана разбора)
async function audioPeaks(file, proc) {
  try {
    const buf = await file.arrayBuffer(); const ac = new (window.AudioContext || window.webkitAudioContext)(); const ab = await ac.decodeAudioData(buf); ac.close && ac.close();
    const d = ab.getChannelData(0), N = 600, bl = Math.floor(d.length / N), peaks = new Float32Array(N);
    let mx = 0.0001; for (let i = 0; i < N; i++) { let s = 0; for (let j = 0; j < bl; j += 8) { const x = d[i * bl + j]; s += x * x; } peaks[i] = Math.sqrt(s / Math.max(1, bl / 8)); mx = Math.max(mx, peaks[i]); }
    for (let i = 0; i < N; i++) peaks[i] /= mx;
    const thr = 0.12, dur = ab.duration, pz = []; let st = -1;
    for (let i = 0; i <= N; i++) { const q = i < N ? peaks[i] < thr : false; if (q && st < 0) st = i; if (!q && st >= 0) { const a = st / N * dur, b = i / N * dur; if (b - a > 0.4) pz.push({s: a, e: b}); st = -1; } }
    proc.peaks = peaks; proc.pauses = pz;
  } catch (e) {}
}

export default function App() {
  const [S, setS] = useState(EMPTY);
  const SRef = useRef(S); SRef.current = S;
  const hist = useRef([]);
  const player = useRef(null), fileRef = useRef(null);
  const [T, setT] = useState(0);
  const [toastS, setToast] = useState({t: '', on: false, ai: false});
  const [busy, setBusy] = useState(null);
  const [cmd, setCmd] = useState('');
  const [rec, setRec] = useState(false);
  const [q, setQ] = useState(LS.get('mnt_q', 1080));
  const [preview, setPreview] = useState(null);
  const [gfx, setGfx] = useState([]);
  const proc = useRef({frames: [], cuts: [], peaks: null, pauses: [], t0: 0, scanT: 0});
  const R = useMemo(() => deriveEdit(S), [S]);
  const RRef = useRef(R); RRef.current = R;
  const toastT = useRef(0);
  const toast = useCallback((t, ai, ms = 2800) => { setToast({t, on: true, ai}); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast((x) => ({...x, on: false})), ms); }, []);
  // события для анимаций экрана: имя сцены + настоящие данные
  const [fx, setFxS] = useState(null);
  const fxE = (name, data) => setFxS({name, data: data || {}, key: Date.now() + Math.random()});
  const fxQ = useRef([]);
  const fxLater = (ms, name, data) => setTimeout(() => fxE(name, data), ms);
  const visIds = (st) => deriveEdit(st).phrSegs.map((x) => x.id);
  const ptext = (st, id) => ((st.phr || []).find((p) => p.id == id) || {}).text || '';
  const pdur = (st, id) => { const p = (st.phr || []).find((x) => x.id == id); return p ? Math.max(0.2, p.e - p.s) : 1; };
  const update = (fn, keepHist = true) => { if (keepHist) { hist.current.push(JSON.stringify({...SRef.current, file: null})); if (hist.current.length > 40) hist.current.shift(); } setS((s) => { const n = {...s}; fn(n); return n; }); };
  const undo = () => {
    const h = hist.current.pop(); if (!h) return toast('Нечего отменять'); const p = JSON.parse(h);
    try { const a = visIds(SRef.current), b = visIds(p); const win = b.slice(0, 6); fxE('undo', {rows: win.map((id, to) => { const f = a.indexOf(id); return {s: cutT(ptext(p, id), 22), from: f >= 0 && f < 6 ? f : -1, to, ci: id % 5}; })}); } catch (er) {}
    setS((s) => ({...p, src: s.src, file: s.file})); toast('↩ Вернул как было');
  };

  useEffect(() => { const p = player.current; if (!p) return; const h = (e) => setT(e.detail.frame / FPS); p.addEventListener('frameupdate', h); return () => p.removeEventListener('frameupdate', h); }, [S.src, R.outDur, preview]);
  const seek = (t, playIt) => { const p = player.current; if (p) { p.pause(); p.seekTo(Math.round(clamp(t, 0, Math.max(0, R.outDur - 0.05)) * FPS)); if (playIt) p.play(); } setT(t); };

  // ===== загрузка, удаление видео =====
  const runId = useRef(0);
  async function onFile(e) {
    const file = e.target.files[0]; if (!file) return; e.target.value = '';
    const url = URL.createObjectURL(file);
    const meta = await new Promise((res) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => res({dur: v.duration, vw: v.videoWidth, vh: v.videoHeight}); v.onerror = () => res({dur: 0}); v.src = url; });
    if (!meta.dur) return toast('Видео не открылось');
    if (SRef.current.src) URL.revokeObjectURL(SRef.current.src);
    hist.current = []; setPreview(null); setGfx([]);
    setS({...EMPTY, dur: meta.dur, vw: meta.vw || 1080, vh: meta.vh || 1920, subStyle: SRef.current.subStyle, src: url, file});
    if (!MINIMAL) analyze(file, url, meta.dur, null, meta);
  }
  function clearVideo() {
    runId.current++; if (SRef.current.src) URL.revokeObjectURL(SRef.current.src);
    hist.current = []; setPreview(null); setGfx([]); setBusy(null); setFxS(null);
    proc.current = {frames: [], cuts: [], peaks: null, pauses: [], t0: 0, scanT: 0};
    setS({...EMPTY, subStyle: SRef.current.subStyle}); setT(0); toast('Видео убрано');
  }

  // ===== стили «Помощника» и графика Claude =====
  const [styles, setStyles] = useState([]);
  useEffect(() => { const base = [{id: 'std', name: 'Стандартный', desc: 'Основной стиль «Помощника»: светлые плашки, рисунки линией, терракотовый акцент'}]; fetch('styles/index.json').then((r) => r.json()).then((a) => setStyles(base.concat(a.filter((x) => x && x.id)))).catch(() => setStyles(base)); }, []);
  const stylesRef = useRef(styles); stylesRef.current = styles;
  async function loadStyle(id) {
    if (id == 'std') return {id, lib: '', konst: '', sys: OVERLAY_PROMPT, example: ''};
    const getF = async (f) => { const r = await fetch(`styles/${encodeURIComponent(id)}/${f}`); if (!r.ok) throw new Error(f + ': ' + r.status); return r.text(); };
    const [lib, doc, ex] = await Promise.all([getF('lib.js'), getF('doc.md'), getF('example.js').catch(() => '')]);
    const m = lib.match(/(?:^|\n)\s*(?:const|var|let)\s+([A-Za-z_$][\w$]*)\s*=/); const konst = m ? m[1] : 'стиля';
    return {id, lib, konst, sys: OVERLAY_PROMPT + '\n\n' + styleRules(konst) + doc, example: ex};
  }
  function makeBrief(st) {
    const words = st.words.map((w) => ({w: w.w, t0: w.s, t1: w.e}));
    const subs = []; let cur = null;
    for (const w of st.words) { if (!cur || w.s - cur.t1 > 0.7) { cur = {t0: w.s, t1: w.e, text: w.w}; subs.push(cur); } else { cur.t1 = w.e; cur.text += ' ' + w.w; } if (/[.!?…]$/.test(w.w)) cur = null; }
    return {duration: st.dur, words, subs, faces: st.faces, title: st.title, W: st.vw > st.vh ? 1920 : 1080, H: st.vw > st.vh ? 1080 : 1920};
  }
  function briefText(st, an) {
    const fc = (st.faces || []).map((f) => `${f.t.toFixed(1)}:${Math.round(f.x)},${Math.round(f.y)},${Math.round(f.w)}x${Math.round(f.h)}`).join(' ');
    const subs = makeBrief(st).subs.map((p) => `[${p.t0.toFixed(2)}–${p.t1.toFixed(2)}] ${p.text}`).join('\n');
    return `ВИДЕО: ${st.dur.toFixed(1)} с, тема «${st.title}». ${an && an.summary ? an.summary : ''}
РЕЧЬ (фразы со временем, секунды):
${subs}
СЦЕНЫ И ПРЕДМЕТЫ В КАДРЕ (координаты ${(st.vw > st.vh) ? '1920x1080' : '1080x1920'}): ${JSON.stringify((an && an.scenes) || [])}
КЛЮЧЕВЫЕ МОМЕНТЫ: ${JSON.stringify((an && an.moments) || [])}
ЛИЦО (t:x,y,ш x в), это же отдаёт k.face(t): ${fc}
Сделай графику монтажа поверх этого видео.`;
  }
  // Claude пишет код графики; программа проверяет его бесплатно и просит исправить только при ошибках
  async function buildOverlay(st, an, styleId, note) {
    const style = await loadStyle(styleId);
    const FENCE = '```';
    const intro = style.example ? 'ПРИМЕР ЭТОГО СТИЛЯ (полноэкранный ролик на другую тему; изучи язык стиля, но фон и рамку кадра не рисуй):\n' + FENCE + 'js\n' + style.example + '\n' + FENCE + '\n\n' : '';
    const msgs = [{role: 'user', content: intro + briefText(st, an)}];
    const brief = makeBrief(st); setFrame(brief.W, brief.H);
    if (brief.W > brief.H) style.sys += LAND_NOTE;
    let code = null, model = 'claude-opus-5-5';
    for (let round = 0; round < 3; round++) {
      note(round == 0 ? 'Claude рисует графику в стиле «' + (stylesRef.current.find((x) => x.id == styleId)?.name || styleId) + '»…' : 'DeepSeek исправляет замечания проверки…', round);
      const txt = await askClaudeChat({system: style.sys, messages: msgs, model, max_tokens: 20000}, (i) => note(null, round, i));
      const c = extractCode(txt);
      msgs.push({role: 'assistant', content: txt});
      if (!c) { msgs.push({role: 'user', content: 'Ответ без кода. Пришли код целиком одним блоком ```js.'}); model = 'deepseek'; continue; }
      code = c;
      let fns, chk;
      try { fns = compile(style.lib, code); chk = selfCheck(makeK(brief), fns, st.dur); } catch (e) { chk = {error: String(e.message || e), issues: []}; }
      const problems = [chk.error, ...(chk.issues || [])].filter(Boolean);
      if (!problems.length || round == 2) break;
      msgs.push({role: 'user', content: 'Проверка кадров нашла замечания:\n- ' + problems.join('\n- ') + '\nИсправь и пришли код целиком.'});
      model = 'deepseek';
    }
    if (!code) throw new Error('Claude не прислал код графики');
    let soundUrl = null; try { soundUrl = makeSoundWav(compile(style.lib, code), makeK(brief), st.dur); } catch (e) {}
    return {overlay: {lib: style.lib, code, brief, styleId, sys: style.sys, msgs: msgs.slice(-2)}, soundUrl};
  }
  // после новой графики: список настоящих элементов и анимации «графика добавлена» и «звуки по склейкам»
  function afterGraphics(ov, dur) {
    let els = []; try { els = listElements(ov, dur); } catch (e) {}
    setGfx(els);
    const st = SRef.current, ph = (st.phr || []).map((p) => ({s: p.s, e: p.e, text: p.text}));
    if (els.length) fxE('gfx', {els: els.slice(0, 12).map((x) => ({f: x.t / Math.max(0.1, dur), kind: x.kind, label: x.label, img: x.img})), n: els.length, ph, dur});
    try { const pl = makeSoundWav.last || []; if (pl.length) fxLater(els.length ? 3800 : 300, 'sounds', {list: pl.slice().sort((a, b) => a.t - b.t).slice(0, 6).map((x) => ({f: x.t / Math.max(0.1, dur), n: RU_SFX[x.name] || String(x.name).slice(0, 8)})), n: pl.length, ph: ph.map((p) => p.text), dur: ph.map((p) => Math.max(0.3, p.e - p.s))}); } catch (er) {}
  }

  async function analyze(file, url, dur, forceStyle, meta) {
    const my = ++runId.current, alive = () => runId.current == my;
    const land = ((meta && meta.vw) || SRef.current.vw) > ((meta && meta.vh) || SRef.current.vh);
    try {
      let st = SRef.current, an = st.an;
      if (!an) {
        proc.current = {frames: [], cuts: [], peaks: null, pauses: [], t0: performance.now(), scanT: 0, dur, land};
        const P = proc.current;
        setBusy({k: 'analyze', t: 'Смотрю кадры', s: 'Кадры, звук, паузы, смены сцен', p: 0.02});
        const scanP = scanVideo(url, dur, land, P, alive);
        audioPeaks(file, P);
        const frames = await grabFrames(url, dur, (i, n) => alive() && setBusy({k: 'analyze', t: 'Смотрю кадры', s: 'Кадры для ИИ: ' + i + ' из ' + n, p: i / n * 0.15}), 32, land);
        if (!alive()) return;
        setBusy({k: 'analyze', t: 'Слушаю звук', s: 'Достаю звуковую дорожку', p: 0.18});
        const wav = await audioWav(file);
        if (wav.size > 14e6) throw new Error('ролик слишком длинный, до 5 минут');
        const parts = [{mime: 'audio/wav', data: await b64(wav)}];
        for (const f of frames) { parts.push({text: 'кадр t=' + f.t.toFixed(1) + ' с'}); parts.push({mime: 'image/jpeg', data: f.data}); }
        setBusy({k: 'analyze', t: 'Gemini разбирает речь и сцены', s: 'Слова со временем, лицо, предметы', p: 0.22});
        an = parseJSON(await askAI(ANALYZE_PROMPT(dur, frames, land) + STYLE_PICK(stylesRef.current), parts, 0.2));
        if (!alive()) return;
        await Promise.race([scanP, new Promise((r) => setTimeout(r, 20000))]);
        const words = (an.words || []).filter((w) => w && w.w && isFinite(w.s)).map((w) => ({w: String(w.w), s: +w.s, e: isFinite(w.e) && w.e > w.s ? +w.e : +w.s + 0.3})).sort((a, b) => a.s - b.s);
        const faces = (an.faces || []).filter((f) => f && [f.t, f.x, f.y, f.w, f.h].every(isFinite)).map((f) => ({t: +f.t, x: +f.x, y: +f.y, w: +f.w, h: +f.h}));
        const phr = buildPhrases(words);
        // сцены: только настоящие смены кадра; подпись из разбора Gemini или первые слова сцены
        const bounds = [0, ...P.cuts, dur], scenes = [];
        for (let i = 0; i < bounds.length - 1; i++) {
          const s = bounds[i], e = bounds[i + 1], mid = (s + e) / 2;
          const g = (an.scenes || []).find((x) => isFinite(x.s) && isFinite(x.e) && x.s <= mid && x.e >= mid);
          const ph = phr.find((p) => p.s >= s - 0.1 && p.s < e);
          const fr = P.frames.reduce((b, f) => (Math.abs(f.t - mid) < Math.abs((b || {t: 1e9}).t - mid) ? f : b), null);
          scenes.push({s, e, label: cutT((g && g.what) || (ph && ph.text) || 'Без речи', 40), thumb: fr ? fr.img.toDataURL('image/jpeg', 0.7) : null});
        }
        st = {...st, words, faces, keep: (an.keep || []).filter((k) => isFinite(k.s) && isFinite(k.e)).map((k) => ({s: +k.s, e: +k.e})), title: an.title || '', an, phr, scenes};
        try { const ids = phr.map((p) => p.id).slice(0, 5); fxE('speech', {ph: ids.map((id) => cutT(phr[id].text, 18)), dur: ids.map((id) => Math.max(0.3, phr[id].e - phr[id].s)), more: Math.max(0, phr.length - 5)}); } catch (er) {}
        update((s) => Object.assign(s, {words, faces, keep: st.keep, title: st.title, an, phr, drop: [], scenes, scOrder: scenes.map((_, i) => i), scDrop: [], reels: null}), false);
        if (scenes.length > 1) fxLater(3800, 'scenes', {cuts: P.cuts.slice(0, 5).map((t) => t / dur)});
      }
      if (!alive()) return;
      const styleId = forceStyle || (stylesRef.current.some((x) => x.id == an.style) ? an.style : (stylesRef.current[0] || {}).id);
      const t0 = performance.now();
      const res = await buildOverlay({...SRef.current, dur}, an, styleId, (t, round, i) => alive() && setBusy((b) => ({k: 'design', t0, t: t || (b && b.t) || 'Claude рисует графику', s: round ? 'Правка по замечаниям проверки' : 'Обычно 1-2 минуты', p: Math.min(0.95, 0.3 + (round || 0) * 0.2 + (i || 0) * 0.004)})));
      if (!alive()) return;
      update((s) => { s.overlay = res.overlay; s.soundUrl = res.soundUrl; s.styleId = styleId; }, false);
      setBusy(null); afterGraphics(res.overlay, dur);
      toast('✨ Готово: графика в стиле «' + (stylesRef.current.find((x) => x.id == styleId)?.name || styleId) + '»', true, 4000); seek(0);
    } catch (e) { if (alive()) { setBusy(null); toast('Ошибка: ' + e.message, false, 7000); } console.error(e); }
  }
  async function checkDesign() {
    const st = SRef.current, ov = st.overlay; if (!ov) return toast('Сначала дождись графики');
    setFrame(ov.brief.W, ov.brief.H);
    let chk; try { chk = selfCheck(makeK(ov.brief), compile(ov.lib, ov.code), st.dur); } catch (e) { chk = {error: String(e.message || e), issues: []}; }
    const problems = [chk.error, ...(chk.issues || [])].filter(Boolean);
    fxE('check', {t1: cutT(st.title || 'Заголовок', 16), t2: cutT(((st.phr || [])[0] || {}).text || 'Подпись', 16), note: problems.length ? 'замечаний: ' + problems.length + ', исправляю' : 'лицо открыто, всё в кадре'});
    if (!problems.length) return toast('✅ Проверка: лицо не закрыто, ничего не вылезает', true, 4000);
    await editCode('Проверка кадров нашла замечания:\n- ' + problems.join('\n- ') + '\nИсправь.', 'fix');
  }
  async function editCode(ask, kind) {
    const st = SRef.current, ov = st.overlay;
    // творческое — Opus, техническое (исправить, сдвинуть, поменять текст) — DeepSeek
    const a = norm(ask);
    const creative = kind != 'fix' && (/(придума|креатив|идею|иде[ия]|смешн|ярче|интересн|красив|стильн|эффектн|добавь|ещё|еще|переделай|по-другому|другой вариант)/.test(a) || !/(поменяй|замени|исправ|убери|удали|сдвин|подвин|выше|ниже|левее|правее|раньше|позже|больше|меньше|крупнее|мельче|цвет|текст|опечат|перенеси|короче|длиннее|быстрее|медленнее)/.test(a));
    const model = creative ? 'claude-opus-5-5' : 'deepseek', who = creative ? 'Claude' : 'DeepSeek';
    setBusy({k: 'design', t0: performance.now(), t: who + ' правит графику', s: ask.slice(0, 80), p: 0.3});
    try {
      const msgs = [{role: 'user', content: briefText(st, st.an)}, {role: 'assistant', content: '```js\n' + ov.code + '\n```'}, {role: 'user', content: 'Правка: ' + ask + '\nПришли исправленный код целиком одним блоком ```js.'}];
      let code = null;
      for (let round = 0; round < 2; round++) {
        const txt = await askClaudeChat({system: ov.sys, messages: msgs, model: round == 0 ? model : 'deepseek', max_tokens: 20000}, (i) => setBusy((b) => ({k: 'design', t0: b && b.t0, t: (round == 0 ? who : 'DeepSeek') + ' правит графику', s: ask.slice(0, 80) + ' · ' + i * 3 + ' с', p: Math.min(0.9, 0.3 + i * 0.01)})));
        const c = extractCode(txt); if (!c) break; code = c; msgs.push({role: 'assistant', content: txt});
        let chk; try { chk = selfCheck(makeK(ov.brief), compile(ov.lib, code), st.dur); } catch (e) { chk = {error: String(e.message || e), issues: []}; }
        const problems = [chk.error, ...(chk.issues || [])].filter(Boolean);
        if (!problems.length) break;
        msgs.push({role: 'user', content: 'Проверка кадров нашла замечания:\n- ' + problems.join('\n- ') + '\nИсправь и пришли код целиком.'});
      }
      if (!code) throw new Error('Claude не прислал код');
      let soundUrl = null; try { soundUrl = makeSoundWav(compile(ov.lib, code), makeK(ov.brief), st.dur); } catch (e) {}
      update((s) => { s.overlay = {...ov, code}; s.soundUrl = soundUrl; });
      afterGraphics({...ov, code}, SRef.current.dur);
      try { const pl = makeSoundWav.last || [], RU2 = {swipe: 'свайп', whoosh: 'вжух', pop: 'поп', thud: 'удар', hit: 'удар', click: 'щелчок', tick: 'тик', ding: 'дзынь', boom: 'бум', rise: 'нарастание', snap: 'щелчок'}; const T0 = SRef.current.dur || 1; if (pl.length) setTimeout(() => fxE('sounds', {list: pl.slice().sort((a, b) => a.t - b.t).slice(0, 6).map((x) => ({f: x.t / T0, n: RU2[x.name] || String(x.name).slice(0, 8)})), n: pl.length, ph: (SRef.current.phr || []).map((p) => p.text), dur: (SRef.current.phr || []).map((p) => Math.max(0.3, p.e - p.s))}), 400); } catch (er) {}
      setBusy(null); toast('✅ Готово', true);
    } catch (e) { setBusy(null); toast('Не вышло: ' + e.message, false, 6000); }
  }


  // ===== фразы и сцены руками =====
  function togglePhrase(id) {
    const st = SRef.current, dropped = (st.drop || []).includes(id);
    if (!dropped) { try { const ids = visIds(st), i = ids.indexOf(id), s0 = Math.max(0, Math.min(i - 1, ids.length - 5)), win = ids.slice(s0, s0 + 5); fxE('dup', {rows: win.map((x) => cutT(ptext(st, x), 22)), di: i - s0, b: RRef.current.outDur, a: deriveEdit({...st, drop: [...(st.drop || []), id]}).outDur, extra: 0}); } catch (er) {} }
    update((s) => { const d = new Set(s.drop || []); if (d.has(id)) d.delete(id); else d.add(id); s.drop = [...d]; });
  }
  function setPauses(on) {
    const st = SRef.current;
    if (on) { try { const pz = pausesOf(st).filter((p) => p.s > 0.01 && p.e < st.dur - 0.01), w = st.words || []; const bounds = [w.length ? w[0].s : 0]; pz.forEach((p) => bounds.push(p.s, p.e)); bounds.push(w.length ? w[w.length - 1].e : st.dur); const ps = [], pg = []; for (let i = 0; i < bounds.length - 1 && ps.length < 5; i += 2) { ps.push(Math.max(0.2, bounds[i + 1] - bounds[i])); if (i + 2 < bounds.length - 1 && pg.length < 4) pg.push(Math.max(0.2, bounds[i + 2] - bounds[i + 1])); } while (pg.length >= ps.length && pg.length) pg.pop(); if (pz.length) fxE('pauses', {ps, pg, b: RRef.current.outDur, a: deriveEdit({...st, removePauses: true}).outDur, n: pz.length}); } catch (er) {} }
    update((s) => { s.removePauses = on; }); toast(on ? '✂ Паузы вырезаны' : '↔ Паузы вернул', true);
  }
  function sceneMove(from, to) { update((s) => { const o = (s.scOrder || s.scenes.map((_, i) => i)).slice(); const [x] = o.splice(from, 1); o.splice(to, 0, x); s.scOrder = o; }); try { const st = SRef.current, sc = st.scenes || []; } catch (e) {} }
  function sceneDrop(i) { update((s) => { const d = new Set(s.scDrop || []); if (d.has(i)) d.delete(i); else d.add(i); s.scDrop = [...d]; }); }
  function previewScene(i) { const st = SRef.current, sc = st.scenes[i]; if (!sc) return; setPreview({label: 'Сцена ' + (i + 1), r: segsForRange(st, sc.s, sc.e)}); setTimeout(() => seek(0, true), 60); }
  function previewReel(k) { const st = SRef.current; if (!st.reels || !st.reels[k]) return; setPreview({label: 'Ролик ' + (k + 1), r: segsFor(st, st.reels[k])}); setTimeout(() => seek(0, true), 60); }

  // ===== правки голосом и текстом =====
  async function run(text) {
    text = (text || '').trim(); if (!text) return; setCmd('');
    if (!S.src) return toast('Сначала загрузи видео');
    const t = norm(text);
    if (/пауз/.test(t) && !/графи|плашк|текст/.test(t)) return setPauses(!/(верн|не выреза)/.test(t));
    if (/(отмен|как было)/.test(t)) return undo();
    const sm = Object.entries({neon: /неон/, karaoke: /караоке/, pop: /по слову|поп/, type: /печат/, wave: /волн/, off: /(убери|выключи|без) субтит/}).find(([k, re]) => re.test(t));
    if (sm && /субтит|стиль|неон|караоке/.test(t)) { update((s) => { s.subStyle = sm[0]; }); return toast('Субтитры: ' + SUBS[sm[0]], true); }
    try { const st = SRef.current, ids = visIds(st).slice(0, 5), rows = ids.map((id) => cutT(ptext(st, id), 22)); const wd = text.split(/\s+/), verb = wd[0] ? wd[0][0].toUpperCase() + wd[0].slice(1) : '', obj = cutT(wd.slice(1).join(' '), 22); const ws = new Set(norm(text).split(/[^а-яa-z0-9]+/).filter((x) => x.length > 3)); let ti = -1, best = 0; ids.forEach((id, i) => { const n = norm(ptext(st, id)).split(/[^а-яa-z0-9]+/).filter((x) => ws.has(x)).length; if (n > best) { best = n; ti = i; } }); fxE('cmd', {rows, ti, verb, obj}); } catch (er) {}
    try {
      setBusy({k: 'think', t: 'ИИ понимает команду', s: text.slice(0, 80), p: 0.15});
      const r = await route(text, SRef.current, 0);
      setBusy(null);
      if (r && r.fn >= 0) return doFn(r.fn, r.params, text);
    } catch (e) { setBusy(null); console.error(e); }
    if (!S.overlay) return toast('Сначала дождись графики');
    await editCode(text + ` (сейчас на экране момент ${mapSrc(R.segs, T).toFixed(1)} с исходного видео)`);
  }
  // ===== функции ИИ: сократить, на 3 ролика =====
  async function doFn(f, params, src) {
    const st0 = SRef.current;
    if (!st0.phr || !st0.phr.length) return toast(st0.src ? 'Подожди, ИИ ещё разбирает речь' : 'Сначала загрузи видео');
    if (f == 7) { const style = String(params || 'karaoke').toLowerCase(); update((s) => { s.subStyle = SUBS[style] ? style : 'karaoke'; }); return; }
    setBusy({k: 'think', t: f == 2 ? 'ИИ выбирает, что оставить' : 'ИИ делит ролик на 3 части', s: src || '', p: 0.3});
    try {
      const res = await runOp(f, params || {}, {...SRef.current, order: visIds(SRef.current)});
      setBusy(null);
      const st = SRef.current, nx = {...st, ...(res.patch || {})};
      if (f == 2) { const a0 = visIds(st), drop = new Set(nx.drop || []); fxE('shorten', {kd: a0.map((id) => pdur(st, id)), kn: a0.map((id) => drop.has(id) ? 0 : pdur(st, id)), target: Number(params) || 0}); }
      update((s) => { Object.assign(s, res.patch || {}); });
      if (f == 3) toast('Готово: 3 ролика. Смотри и скачивай во вкладке «3 ролика»', true, 4000);
    } catch (e) { setBusy(null); toast('Не вышло: ' + e.message, false, 6000); console.error(e); }
  }

  // ===== экспорт =====
  const comp = (st) => (st.vw > st.vh ? {width: 1920, height: 1080} : {width: 1080, height: 1920});
  async function exportMp4(part, label) {
    try {
      const st = SRef.current;
      const {renderMediaOnWeb} = await import('@remotion/web-renderer');
      const P = part || RRef.current, tag = label ? label + ': ' : '';
      setBusy({k: 'export', t: tag + 'Собираю MP4', s: 'Не выключайте экран', p: 0});
      const scale = q == 1080 ? 1 : 720 / 1080;
      const res = await renderMediaOnWeb({
        composition: {id: 'montage', component: Montage, durationInFrames: Math.max(1, Math.round(P.outDur * FPS)), fps: FPS, ...comp(st)},
        inputProps: {src: st.src, segs: P.segs, inserts: [], chunks: P.chunks, subStyle: st.subStyle, subPos: st.subPos, subSize: st.subSize, jumpZoom: true, outDur: P.outDur, theme: st.theme, overlay: part ? null : st.overlay, soundUrl: part ? null : st.soundUrl},
        container: 'mp4', videoCodec: 'h264', scale, videoBitrate: 'high',
        onProgress: (p) => setBusy({k: 'export', t: tag + 'Собираю MP4', s: Math.round(p.progress * 100) + '% · не выключайте экран', p: p.progress}),
      });
      const blob = await res.getBlob();
      setBusy(null);
      const name = (label ? label.replace(/[^a-zA-Zа-яА-Я0-9]+/g, '_') + '_' : 'montazh_') + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.mp4';
      window.__lastExport = {size: blob.size, name}; window.__lastBlob = blob;
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      toast('⬇ Скачано: ' + name + ' (' + (blob.size / 1e6).toFixed(1) + ' МБ)', true, 5000);
      return true;
    } catch (e) { setBusy(null); toast('Сборка не удалась: ' + e.message, false, 6000); console.error(e); return false; }
  }
  const exportScene = (i) => { const st = SRef.current, sc = st.scenes[i]; if (sc) exportMp4(segsForRange(st, sc.s, sc.e), 'Сцена ' + (i + 1)); };
  const exportReel = (k) => { const st = SRef.current; if (st.reels && st.reels[k]) exportMp4(segsFor(st, st.reels[k]), 'Ролик ' + (k + 1)); };
  async function exportAll(list) { for (const x of list) { const ok = await exportMp4(x.r, x.label); if (!ok) break; } }

  // ===== микрофон =====
  const recRef = useRef(null);
  function mic() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast('Голос не поддерживается в этом браузере, напишите текстом');
    if (recRef.current) { recRef.current.stop(); return; }
    const r = new SR(); r.lang = 'ru-RU'; r.interimResults = true; recRef.current = r; setRec(true);
    r.onresult = (e) => { let t = ''; for (const x of e.results) t += x[0].transcript; setCmd(t); if (e.results[e.results.length - 1].isFinal) { r.stop(); run(t); } };
    r.onerror = (e) => toast('Микрофон: ' + e.error);
    r.onend = () => { recRef.current = null; setRec(false); };
    try { r.start(); } catch (e) { recRef.current = null; setRec(false); }
  }


  useEffect(() => { window.__app = {S, R, run, seek, exportMp4, fx: fxE, proc, setBusy, afterGraphics, inject: (o) => update((s) => Object.assign(s, o), false)}; });
  const view = preview ? preview.r : R;
  const C = comp(S);
  const durF = Math.max(1, Math.round(view.outDur * FPS));
  const inputProps = {src: S.src, segs: view.segs, inserts: [], chunks: view.chunks, subStyle: S.subStyle, subPos: S.subPos, subSize: S.subSize, jumpZoom: true, outDur: view.outDur, theme: S.theme, overlay: preview ? null : S.overlay, soundUrl: preview ? null : S.soundUrl};
  const activePhrase = () => { if (preview) return null; const src = mapSrc(R.segs || [], T); const ph = R.phrSegs || []; let a = ph.length ? ph[0].id : null; ph.forEach((x) => { if (x.o <= T + 0.05) a = x.id; }); return a; };
  const ctx = {minimal: MINIMAL, S, R, T, busy, proc, fx, toastS, cmd, setCmd, rec, q, setQ, styles, player, fileRef, onFile, clearVideo, analyze, checkDesign, undo, update, seek, exportMp4, exportScene, exportReel, exportAll, mic, run, doFn, togglePhrase, setPauses, sceneMove, sceneDrop, previewScene, previewReel, preview, setPreview, gfx, inputProps, durF, comp: C, FPS, SUBS, fmt, LS, activePhrase, mapSrc, pausesOf, segsFor, segsForRange, editCode};
  return <Studio ctx={ctx}/>;
}
