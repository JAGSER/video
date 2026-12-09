import React, {useEffect, useMemo, useRef, useState, useCallback} from 'react';
import {Montage, FPS} from './Montage.jsx';
import Studio from './ui/Studio.jsx';
import {buildPhrases, derive as deriveEdit, segsFor, segsForRange, pausesOf} from './edit.js';
import {route, runOp} from './ops.js';
import {askAI, b64, parseJSON, audioWav, grabFrames, ANALYZE_PROMPT, OVERLAY_PROMPT, styleRules, STYLE_PICK, askClaudeChat, extractCode, LAND_NOTE} from './ai.js';
import {makeK, compile, selfCheck, makeSoundWav, setFrame, listElements} from './overlay.js';
import {tr, lang, getPref} from './ui/i18n.js';
import {flag, onFlags} from './ui/flags.js';
import * as AI from './ai/index.js';
import {runMontage} from './ai/montage.js';
import {capsOut, tstyle, loadTitleFonts} from './ai/titles.js';
import {decorOut, decorChecks, decorLive, drawDecor} from './ai/decor.js';
import {sfxOut, preloadSfx, marksOut} from './ai/sfx.js';
import {omniAvailable, cutClip, omniStyle, overlaysOut, OMNI_MAX} from './ai/omni.js';
import {Input, Output, Conversion, BufferTarget, Mp4OutputFormat, QUALITY_HIGH, BlobSource, ALL_FORMATS, CanvasSink} from 'mediabunny';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const fmt = (t) => { t = Math.max(0, t); return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0'); };
const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е');
const LS = {get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }};
const SUBS = {karaoke: 'Караоке', pop: 'По слову', type: 'Печать', neon: 'Неон', wave: 'Волна', off: 'Выключить'};
const cutT = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
export function mapSrc(segs, T) { for (let i = 0; i < segs.length; i++) { const g = segs[i]; if (T < g.o + (g.e - g.s) || i == segs.length - 1) return g.s + clamp(T - g.o, 0, g.e - g.s); } return 0; }
// Пока всё выключено (решение Юрия): только полотно загрузки и переключатель ПК / телефон. Вернуть: MINIMAL = false.
export const MINIMAL = true;
const EMPTY = {dur: 0, vw: 0, vh: 0, words: [], keep: [], cuts: [], faces: [], phr: [], drop: [], removePauses: false, scenes: [], scOrder: null, scDrop: [], reels: null, subStyle: 'karaoke', subPos: null, subSize: 1, title: '', src: null, file: null, theme: {}, an: null, overlay: null, soundUrl: null, styleId: '', ai: null};
const RU_SFX = {swipe: 'свайп', whoosh: 'вжух', pop: 'поп', thud: 'удар', hit: 'удар', click: 'щелчок', tick: 'тик', ding: 'дзынь', boom: 'бум', rise: 'нарастание', snap: 'щелчок'};

// ===== локальный разбор видео: кадры для просмотра процесса и честные смены сцен =====
async function scanVideo(url, dur, land, proc, alive, noCuts, pre) {
  const P = Object.assign({cand: 3, candK: 1.5, minJump: 5, cells: 0, ad: 0.28, split: 1.4}, window.__cutP || {});
  // видео для разбора стоит в странице (невидимо): на телефоне без этого кадры после перемотки бывают старыми
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1'; document.body.appendChild(v);
  await new Promise((r) => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 5000); });
  if (!v.videoWidth) { v.remove(); return {cuts: [], frames: []}; }
  const rvfc = 'requestVideoFrameCallback' in v;
  // перемотка: ждём, пока нужный кадр реально показан, и только тогда снимаем
  const seekTo = (t) => new Promise((r) => { let done = false; const fin = () => { if (!done) { done = true; r(); } };
    if (rvfc) v.requestVideoFrameCallback(() => fin());
    v.onseeked = () => { requestAnimationFrame(fin); };
    v.currentTime = Math.max(0, Math.min(dur - 0.02, t)); setTimeout(fin, 2000); });
  const step = clamp(dur / 300, 0.2, 0.8), n = Math.max(2, Math.floor(dur / step));
  const sw = land ? 32 : 18, sh = land ? 18 : 32, tw = land ? 72 : 40, th = land ? 40 : 72;
  const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh; const sg = sc.getContext('2d', {willReadFrequently: true});
  const grab = () => { const s2 = Math.max(sw / v.videoWidth, sh / v.videoHeight); sg.drawImage(v, (sw - v.videoWidth * s2) / 2, (sh - v.videoHeight * s2) / 2, v.videoWidth * s2, v.videoHeight * s2); const d = sg.getImageData(0, 0, sw, sh).data, h = new Float32Array(48); for (let j = 0; j < d.length; j += 4) { h[d[j] >> 4]++; h[16 + (d[j + 1] >> 4)]++; h[32 + (d[j + 2] >> 4)]++; } for (let j = 0; j < 48; j++) h[j] /= d.length / 4; return {d, h}; };
  const HD = (a, b) => { let x = 0, p = 0; for (let j = 0; j < 48; j++) x += Math.abs(a.h[j] - b.h[j]); for (let j = 0; j < a.d.length; j += 4) p += Math.abs(a.d[j] - b.d[j]) + Math.abs(a.d[j + 1] - b.d[j + 1]) + Math.abs(a.d[j + 2] - b.d[j + 2]); return p / (a.d.length / 4 * 3) + 120 * x / 6; };
  let prev = null;
  for (let i = 0; i < n && alive() && !pre; i++) {
    const t = Math.min(dur - 0.05, (i + 0.5) * step);
    await seekTo(t);
    const g = grab(), diff = prev ? HD(prev, g) : 0; prev = g;
    const tc = document.createElement('canvas'); tc.width = tw; tc.height = th; const s3 = Math.max(tw / v.videoWidth, th / v.videoHeight); tc.getContext('2d').drawImage(v, (tw - v.videoWidth * s3) / 2, (th - v.videoHeight * s3) / 2, v.videoWidth * s3, v.videoHeight * s3);
    // крупный кадр для мгновенной прокрутки пальцем
    const big = null;
    proc.frames.push({t, img: tc, big, diff, d: g.d, h: g.h, cut: false}); proc.scanT = t;
  }
  // склейка = картинка внезапно другая без промежуточных кадров; движение камеры, плавные переходы и вспышки не склейка
  const F = proc.frames, cuts = [], dbg = [];
  const cells = (a, b) => { let c = 0; for (let ci = 0; ci < 3; ci++) for (let cj = 0; cj < 3; cj++) { let p = 0, k = 0; for (let y = Math.floor(ci * sh / 3); y < Math.floor((ci + 1) * sh / 3); y++) for (let x = Math.floor(cj * sw / 3); x < Math.floor((cj + 1) * sw / 3); x++) { const o = (y * sw + x) * 4; p += Math.abs(a.d[o] - b.d[o]) + Math.abs(a.d[o + 1] - b.d[o + 1]) + Math.abs(a.d[o + 2] - b.d[o + 2]); k += 3; } if (p / k > 18) c++; } return c; };
  const gray = (f) => { if (f.g) return f.g; const m0 = sw * sh, g = new Float32Array(m0); let m = 0; for (let j = 0; j < m0; j++) { g[j] = (f.d[j * 4] + f.d[j * 4 + 1] + f.d[j * 4 + 2]) / 3; m += g[j]; } m /= m0; let sd = 0; for (let j = 0; j < m0; j++) sd += (g[j] - m) ** 2; sd = Math.sqrt(sd / m0) + 8; for (let j = 0; j < m0; j++) g[j] = (g[j] - m) / sd; f.g = g; return g; };
  const AD = (fa, fb) => { const a = gray(fa), b = gray(fb); let best = 9; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { let s = 0, k = 0; for (let y = Math.max(0, dy); y < sh + Math.min(0, dy); y++) for (let x = Math.max(0, dx); x < sw + Math.min(0, dx); x++) { s += Math.abs(a[y * sw + x] - b[(y - dy) * sw + (x - dx)]); k++; } best = Math.min(best, s / k); } return best; };
  const seekGrab = async (t) => { await seekTo(t); const g = grab(); g.t = v.currentTime; return g; };
  for (let i = 1; i < F.length && alive() && !noCuts; i++) {
    const loc = F.slice(Math.max(1, i - 5), i).concat(F.slice(i + 1, i + 6)).map((x) => x.diff).sort((a, b) => a - b), lm = loc.length ? loc[Math.floor(loc.length / 2)] : 0;
    if (F[i].diff < Math.max(P.cand, lm * P.candK)) continue;
    // делим промежуток пополам до соседних кадров: у склейки вся смена в одной половине, у движения делится
    let A = F[i - 1], B = F[i], tA = F[i - 1].t, tB = F[i].t, spread = false;
    while (tB - tA > 0.03) {
      const m = await seekGrab((tA + tB) / 2), a = HD(A, m), b = HD(m, B);
      if (Math.max(a, b) < P.split * Math.min(a, b)) { spread = true; break; }
      if (a >= b) { B = m; tB = m.t; } else { A = m; tA = m.t; }
    }
    // разрез ставим чуть внутрь первого кадра новой сцены (как у умного разреза), а не на середину между кадрами
    const mx = HD(A, B), t = (Math.floor(tB * 30 + 0.001) + 0.3) / 30, nc = cells(A, B), ad = AD(A, B);
    dbg.push([+t.toFixed(2), spread ? 'spread' : '', +mx.toFixed(1), nc, +ad.toFixed(2)]);
    if (spread || mx < P.minJump || nc < P.cells || ad < P.ad) continue;
    const near = F.filter((x) => x.t > t && x.t < t + 0.6), near2 = F.filter((x) => x.t < t && x.t > t - 0.6);
    if (near.some((x) => HD(A, x) < 0.25 * mx) || near2.some((x) => HD(x, B) < 0.25 * mx)) { dbg[dbg.length - 1].push('flash'); continue; }
    if (t - (cuts.length ? cuts[cuts.length - 1] : 0) < 0.5 || dur - t < 0.5) continue;
    cuts.push(t); F[i].cut = true;
  }
  v.removeAttribute('src'); v.load(); v.remove();
  proc.cuts = cuts; proc.dbg = dbg;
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

// титры, оформление и звуки ИИ-монтажа по кускам ролика: при оформлении 2b титры рисует слой decor (caps пустой, данные в caps.decor)
function capsDecor(ai, segs, outDur, land) {
  const des0 = ai.design && !ai.design.off && ai.design.style && ai.design.style != 'off' ? ai.design : null;
  const des = des0 && ai.gfxOff ? {...des0, inserts: [], title: null} : des0; // «Графика» выключена: титры в стиле остаются, вставок и заголовка нет
  const base = ai.sfxOn === false ? [] : sfxOut(ai.sfx, segs);
  if (!des) return {caps: ai.capStyle == 'off' ? [] : capsOut(ai.capPh, ai.words, segs), style: tstyle(ai.capStyle), sfx: base};
  // capOwn: титры в одном из прежних стилей (поверх оформления), иначе титры рисует само оформление
  const own = !!ai.capOwn && ai.capStyle && ai.capStyle != 'off' && !!tstyle(ai.capStyle);
  let D = null; try { D = decorOut(des, ai, segs, outDur, land, {noCaps: ai.capStyle == 'off'}); } catch (e) { console.warn('decor', e); }
  const caps = own ? capsOut(ai.capPh, ai.words, segs) : [];
  // в сплите панель светлая: прежний стиль титров идёт внизу видео, ниже лица
  // прежний стиль титров встаёт туда, где оформление ставит свои титры (не на лицо и не на вставки), сами титры оформления не рисуются
  if (own && D) { const at = new Map(D.caps.map((c) => [c.k + ':' + c.T0.toFixed(2), c])); caps.forEach((c) => { const d = at.get(c.k + ':' + c.T0.toFixed(2)); const sp = d && d.cyS != null && (D.splits || []).some((g) => c.T0 < g.T1 && c.T1 > g.T0), cy = d ? d.cy : null; if (sp) c.top = land ? 82 : 80; else if (cy != null) c.top = Math.round(Math.max(8, Math.min(86, cy / D.FH * 100 - 3.5)) * 10) / 10; }); D = {...D, caps: []}; }
  caps.decor = D;
  return {caps, style: own ? tstyle(ai.capStyle) : null, sfx: ai.sfxOn === false || !D ? base : [...base, ...D.sfx].sort((a, b) => a.T - b.T)};
}

export default function App() {
  const [S, setS] = useState(EMPTY);
  const SRef = useRef(S); SRef.current = S;
  const hist = useRef([]);
  const player = useRef(null), fileRef = useRef(null);
  // текущее время держим в ref сразу, а интерфейс перерисовываем не чаще ~7 раз в секунду: на телефоне перерисовка всего экрана на каждый кадр и тормозила
  const [T, setTs] = useState(0); const Tref = useRef(0), tTm = useRef(0);
  // пока видео играет или листается пальцем, экран программы не перерисовываем вообще (бегунок ленты двигается сам);
  // интерфейс обновляется один раз, когда движение остановилось
  const live = useRef(false), tIdle = useRef(0);
  const setT = (t) => { Tref.current = t; const p = player.current;
    if (live.current || (p && p.isPlaying && p.isPlaying())) { clearTimeout(tIdle.current); tIdle.current = setTimeout(() => setTs(Tref.current), 350); return; }
    if (!tTm.current) tTm.current = setTimeout(() => { tTm.current = 0; setTs(Tref.current); }, 150); };
  const [exportRes, setExportRes] = useState(null);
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
  // титры и звуки ИИ-монтажа по времени готового ролика (из слов и кусков: правки кусков их не ломают)
  // шрифты оформления: раскладка меряет текст, поэтому пересчитывается после их загрузки
  const [fontsOk, setFontsOk] = useState(false);
  useEffect(() => { loadTitleFonts().then(() => setFontsOk(true)); }, []);
  const capsR = useMemo(() => { const ai = S.ai; if (!ai) return {caps: [], style: null, sfx: [], flashes: [], ov: []}; return {...capsDecor(ai, R.segs, R.outDur, S.vw > S.vh), flashes: marksOut(ai.flash, R.segs), ov: overlaysOut(ai.omni, R.segs)}; }, [S.ai, R, fontsOk]);
  const capsRef = useRef(capsR); capsRef.current = capsR;
  useEffect(() => { if (capsR.sfx.length) preloadSfx(capsR.sfx.map((x) => x.id)); if (capsR.style) loadTitleFonts(); }, [capsR]);
  const toastT = useRef(0);
  const toast = useCallback((t, ai, ms = 2800) => { setToast({t, on: true, ai}); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast((x) => ({...x, on: false})), ms); }, []);
  // события для анимаций экрана: имя сцены + настоящие данные
  const [fx, setFxS] = useState(null);
  const fxE = (name, data) => flag('fx') && setFxS({name, data: data || {}, key: Date.now() + Math.random()});
  const fxQ = useRef([]);
  const fxLater = (ms, name, data) => setTimeout(() => fxE(name, data), ms);
  const visIds = (st) => deriveEdit(st).phrSegs.map((x) => x.id);
  const ptext = (st, id) => ((st.phr || []).find((p) => p.id == id) || {}).text || '';
  const pdur = (st, id) => { const p = (st.phr || []).find((x) => x.id == id); return p ? Math.max(0.2, p.e - p.s) : 1; };
  const update = (fn, keepHist = true) => { if (keepHist) { if (redoS.current) redoS.current = []; hist.current.push(JSON.stringify({...SRef.current, file: null})); if (hist.current.length > 40) hist.current.shift(); } setS((s) => { const n = {...s}; fn(n); return n; }); };
  // кадры нашего видео для анимаций: по куску на карточку
  const frameOf = (v, t) => { const P = (procs.current || {})[v || 0]; if (!P || !P.frames.length) return null; let b = null, bd = 1e9; for (const f of P.frames) { const d = Math.abs(f.t - t); if (d < bd) { bd = d; b = f; } } return b ? b.img : null; };
  const pieceImgs = (a) => (a || []).map((p) => frameOf(p.v, (p.s + p.e) / 2)).filter(Boolean);
  const exportImgs = () => { const a = SRef.current.scenes || [], by = {}; a.forEach((p) => { (by[p.v || 0] = by[p.v || 0] || []).push(p); }); const g = Object.values(by), out = []; for (let i = 0; out.length < 8 && i < 8; i++) g.forEach((l) => { const p = l[i % l.length]; if (p && out.length < 8) { const im = frameOf(p.v, (p.s + p.e) / 2); if (im) out.push(im); } }); return out; };
  const frameAtOut = (T) => { const pa = pieceAt(T); if (!pa) return null; const p = SRef.current.scenes[pa.k], P = (procs.current || {})[p.v || 0]; if (!P || !P.frames.length) return null; let b = null, bd = 1e9; for (const f of P.frames) { const d = Math.abs(f.t - pa.t); if (d < bd) { bd = d; b = f; } } return b ? b.big || null : null; };
  function exportPiece(k) { const x = SRef.current.scenes, [i0, i1] = unitOf(x, k); let o = 0; const segs = x.slice(i0, i1 + 1).map((p) => { const g = {s: p.s, e: p.e, o, ...(p.v ? {v: p.v} : {})}; o += p.e - p.s; return g; }); if (!segs.length) return; exportMp4({segs, outDur: o, chunks: []}, tr('Кусок ', 'Piece ') + (k + 1)); }
  const exportFrame = (prog) => { const pa = pieceAt(prog * (RRef.current.outDur || 0)); if (!pa) return null; const p = SRef.current.scenes[pa.k]; return frameOf(p.v, pa.t); };
  const fxM = (name, data, list) => fxE(name, {...(data || {}), imgs: pieceImgs(list || SRef.current.scenes)});
  // строки для анимаций по кускам ленты (как фразы в прежнем интерфейсе)
  const pkey = (p) => (p.v || 0) + ':' + (+p.s0).toFixed(3);
  const pieceRows = (from, to, n = 6, main = -1) => { const fk = from.map(pkey); return to.slice(0, n).map((p, i) => { const f = fk.indexOf(pkey(p)); return {s: tr('Кусок ', 'Piece ') + (i + 1) + ' · ' + (p.e - p.s).toFixed(1) + tr(' с', ' s'), d: Math.max(0.3, p.e - p.s), from: f >= 0 && f < n ? f : -1, to: i, ci: i % 5, ...(i == main ? {main: 1} : {})}; }); };
  const redoS = useRef([]);
  const redo = () => { const h = redoS.current.pop(); if (!h) return toast(tr('Нечего повторять', 'Nothing to redo')); hist.current.push(JSON.stringify({...SRef.current, file: null})); const p = JSON.parse(h); setS((s) => ({...p, src: s.src, file: s.file})); setTimeout(save, 300); };
  const undo = () => {
    const h = hist.current.pop(); if (!h) return toast(tr('Нечего отменять', 'Nothing to undo')); redoS.current.push(JSON.stringify({...SRef.current, file: null})); const p = JSON.parse(h);
    if (!MINIMAL) try { const a = visIds(SRef.current), b = visIds(p); const win = b.slice(0, 6); fxE('undo', {rows: win.map((id, to) => { const f = a.indexOf(id); return {s: cutT(ptext(p, id), 22), from: f >= 0 && f < 6 ? f : -1, to, ci: id % 5}; })}); } catch (er) {}
    setS((s) => ({...p, src: s.src, file: s.file})); if (!MINIMAL) toast('↩ Вернул как было'); setTimeout(() => save(), 300);
  };

  useEffect(() => { const p = player.current; if (!p) return; const h = (e) => setT(e.detail.frame / FPS); p.addEventListener('frameupdate', h); return () => p.removeEventListener('frameupdate', h); }, [S.src, R.outDur, preview]);
  const seek = (t, playIt) => { const p = player.current; if (p) { p.pause(); p.seekTo(Math.round(clamp(t, 0, Math.max(0, R.outDur - 0.05)) * FPS)); if (playIt) p.play(); } setT(t); };

  // ===== загрузка, удаление видео =====
  const runId = useRef(0);
  async function onFile(e) {
    const file = e.target.files[0]; if (!file) return; e.target.value = '';
    if (MINIMAL) return loadVideo(file, !!SRef.current.src);
    const url = URL.createObjectURL(file);
    const meta = await new Promise((res) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => res({dur: v.duration, vw: v.videoWidth, vh: v.videoHeight}); v.onerror = () => res({dur: 0}); v.src = url; });
    if (!meta.dur) return toast('Видео не открылось');
    if (SRef.current.src) URL.revokeObjectURL(SRef.current.src);
    hist.current = []; setPreview(null); setGfx([]);
    setS({...EMPTY, dur: meta.dur, vw: meta.vw || 1080, vh: meta.vh || 1920, subStyle: SRef.current.subStyle, src: url, file});
    if (!MINIMAL) analyze(file, url, meta.dur, null, meta);
    else splitScenes(url, meta);
  }
  // раскладка на сцены сразу после загрузки: по сменам кадра, без ИИ
  async function splitScenes(url, meta) {
    const my = ++runId.current, alive = () => runId.current == my, land = meta.vw > meta.vh;
    proc.current = {frames: [], cuts: [], peaks: null, pauses: [], t0: performance.now(), scanT: 0, dur: meta.dur, land, scanning: true};
    const P = proc.current;
    await scanVideo(url, meta.dur, land, P, alive);
    if (!alive()) return;
    P.frames.forEach((f) => { try { f.url = f.img.toDataURL('image/jpeg', 0.7); } catch (e) {} });
    const b = [0, ...P.cuts, meta.dur], scenes = [];
    for (let i = 0; i < b.length - 1; i++) { const fr = P.frames.filter((f) => f.t >= b[i] && f.t < b[i + 1]); scenes.push({s: b[i], e: b[i + 1], s0: b[i], e0: b[i + 1], label: 'Сцена ' + (i + 1), frames: fr.map((f) => f.url), thumb: (fr[Math.floor(fr.length / 2)] || {}).url || null}); }
    P.scanning = false; P.doneAt = performance.now();
    update((s) => { s.scenes = scenes; s.scOrder = scenes.map((_, i) => i); s.scDrop = []; }, false);
  }
  // ===== простой режим: лента кусков, работа сразу, сохранение между открытиями =====
  const procs = useRef({}), files = useRef([]), selRef = useRef(null);
  const [stripFx, setStripFx] = useState(null);
  const sfx = (type, items) => setStripFx({type, items: items || [], key: Date.now() + Math.random()});
  const meta0 = (url) => new Promise((res) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => res({dur: v.duration, vw: v.videoWidth, vh: v.videoHeight}); v.onerror = () => res({dur: 0}); v.src = url; });
  // кадр из нового видео для анимации добавления
  const thumbOf = (url, dur) => new Promise((res) => { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url; let done = false; const fin = (x) => { if (!done) { done = true; res(x); } };
    v.onloadeddata = () => { v.currentTime = Math.min(dur * 0.3, 2); }; v.onseeked = () => { try { const c = document.createElement('canvas'), sc = 360 / Math.max(v.videoWidth, v.videoHeight); c.width = Math.round(v.videoWidth * sc); c.height = Math.round(v.videoHeight * sc); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); fin(c); } catch (e) { fin(null); } }; v.onerror = () => fin(null); setTimeout(() => fin(null), 2500); });
  // видео реально показывается и разбирается? <video> даёт картинку (ширина > 0, кадр рисуется) и декодер кадров (WebCodecs) его берёт.
  // HEVC с айфона в Chrome на многих ПК не декодируется: тогда vid.bad = {codec}, ИИ-монтаж не запускается
  async function decodeCheck(file, meta, thumb) {
    let codec = null, can = true;
    try { const input = new Input({source: new BlobSource(file), formats: ALL_FORMATS}); const trk = await input.getPrimaryVideoTrack(); if (!trk) return {codec: null, why: 'novideo'}; codec = trk.codec; can = await trk.canDecode(); } catch (e) { can = true; } // файл не разобрался: это не признак неподдержки
    // долгий первый кадр превью (на слабом ПК 6-8 с) не значит, что видео не показывается: плохое только без картинки в <video> или без декодера кадров
    if (meta.vw > 0 && can) return null;
    return {codec: codec || '', why: !meta.vw ? 'play' : 'decode'};
  }
  async function loadVideo(file, append) {
    const fd = {lab: '', main: true, imgs: []}; fxE('load', fd);
    const url = URL.createObjectURL(file); let meta = await Promise.race([meta0(url), new Promise((r) => setTimeout(() => r({dur: 0}), 5000))]), forceBad = null; // без ответа 5 с: файл не открылся
    // браузер файл не открыл: смотрим дорожки сами; есть видеодорожка (например HEVC) — видео добавляется с понятным сообщением вместо молчаливой ошибки
    if (!meta.dur || !isFinite(meta.dur)) { try { const input = new Input({source: new BlobSource(file), formats: ALL_FORMATS}); const trk = await input.getPrimaryVideoTrack(); if (trk) { const d = await input.computeDuration(); if (d > 0) { meta = {dur: d, vw: 0, vh: 0, vw0: trk.displayWidth, vh0: trk.displayHeight}; forceBad = {codec: trk.codec || '', why: 'play'}; } } } catch (e) {} }
    if (!meta.dur || !isFinite(meta.dur)) return toast(tr('Видео не открылось', 'Could not open the video'));
    const thP = thumbOf(url, meta.dur); thP.then((c) => { if (c) fd.imgs.push(c); });
    const vid = {url, dur: meta.dur, vw: meta.vw || meta.vw0 || 1080, vh: meta.vh || meta.vh0 || 1920, name: file.name || 'видео', ...(forceBad ? {bad: forceBad} : {})};
    if (!forceBad) thP.then((c) => decodeCheck(file, meta, c)).then((bad) => { if (!bad) return; update((st) => { if (st.vids) st.vids = st.vids.map((x) => (x.url == url ? {...x, bad} : x)); }, false); });
    if (!append) {
      clearVideo(true); files.current = [file];
      setS({...EMPTY, dur: vid.dur, vw: vid.vw, vh: vid.vh, src: url, vids: [vid], scenes: [{v: 0, s: 0, e: vid.dur, s0: 0, e0: vid.dur, sc: 0}], scOrder: [0], autoDone: {}});
      setT(0); if (flag('frames')) scanFor(0, vid, true);
    } else {
      const v = (SRef.current.vids || []).length; files.current[v] = file;
      const at = selRef.current != null && SRef.current.scenes[selRef.current] ? selRef.current + 1 : SRef.current.scenes.length;
      update((st) => { st.vids = [...(st.vids || []), vid]; const sc = st.scenes.slice(); sc.splice(at, 0, {v, s: 0, e: vid.dur, s0: 0, e0: vid.dur, sc: v * 1000}); st.scenes = sc; st.scOrder = sc.map((_, i) => i); });
      if (flag('frames')) scanFor(v, vid, true);
    }
    setTimeout(save, 300);
  }
  // кадры для ленты и поиск склеек; пока идёт, с лентой уже можно работать
  async function scanFor(v, vid, auto) {
    const my = runId.current, alive = () => runId.current == my, land = vid.vw > vid.vh;
    // раскладка выключена: только снимаем кадры для ленты и прокрутки, склейки не ищем
    const noCuts = !prefOf('autoSplit', true);
    const P = {frames: [], cuts: [], peaks: null, pauses: [], t0: performance.now(), scanT: 0, dur: vid.dur, land, scanning: true, noCuts};
    procs.current[v] = P; if (v == 0) proc.current = P;
    const Q = buildProxy(v, vid.url, land, vid.dur); Q.P = P; P.frames = Q.samples; if (Q.samples.length) P.scanT = Q.samples[Q.samples.length - 1].t;
    await Q.promise; if (!alive()) return;
    if (!Q.ok || !Q.samples.length) { P.frames = []; await scanVideo(vid.url, vid.dur, land, P, alive, noCuts); }
    else { P.frames = Q.samples; P.scanT = vid.dur; if (!noCuts) await scanVideo(vid.url, vid.dur, land, P, alive, false, true); }
    if (!alive()) return;
    P.scanning = false; P.doneAt = performance.now();
    if (auto && prefOf('autoSplit', true)) applyAuto(v, P.cuts); else { if (auto) update((st) => { st.autoDone = {...(st.autoDone || {}), [v]: P.cuts.slice()}; }, false); setStripFx((x) => x ? {...x} : {type: 'none', items: [], key: Date.now()}); }
    save();
  }
  function applyAuto(v, cuts) {
    const made = [];
    update((st) => {
      const out = [], scOf = (t) => v * 1000 + cuts.filter((c) => c <= t + 1e-3).length;
      st.scenes.forEach((p) => {
        if ((p.v || 0) != v) { out.push(p); return; }
        const pts = cuts.filter((t) => t > p.s + 0.25 && t < p.e - 0.25);
        const b = [p.s, ...pts, p.e];
        for (let i = 0; i < b.length - 1; i++) out.push({v, s: b[i], e: b[i + 1], s0: i == 0 ? p.s0 : b[i], e0: i == b.length - 2 ? p.e0 : b[i + 1], sc: scOf((b[i] + b[i + 1]) / 2)});
        pts.forEach((t) => made.push({v, t}));
      });
      st.scenes = out; st.scOrder = out.map((_, i) => i); st.autoDone = {...(st.autoDone || {}), [v]: cuts};
    }, false);
    setTimeout(save, 300);
  }
  function cutAt(k, t) {
    const p = SRef.current.scenes[k]; if (!p || t < p.s + 0.15 || t > p.e - 0.15) return false;
    update((st) => { const a = st.scenes.slice(); const ng = p.g ? 'g' + Date.now().toString(36) : null; a.splice(k, 1, {...p, e: t, e0: t}, {...p, s: t, s0: t, ...(ng ? {g: ng} : {})}); if (ng) for (let i = k + 2; i < a.length && a[i].g == p.g; i++) a[i] = {...a[i], g: ng}; st.scenes = normG(a); st.scOrder = st.scenes.map((_, i) => i); });
    setTimeout(save, 300); return true;
  }
  const prefOf = (k, d) => getPref(k, d);
  const joinable = (A, B) => !!(A && B && (A.v || 0) == (B.v || 0) && (A.sc == B.sc || prefOf('joinAny', false)) && (Math.abs(A.e0 - B.s0) < 0.02 || Math.abs(A.e - B.s) < 0.05));
  // группы: куски, склеенные из разных мест, ведут себя как один блок (поле g)
  const normG = (x) => { const cnt = {}; x.forEach((p, i) => { if (p.g) cnt[p.g] = (cnt[p.g] || 0) + 1; }); return x.map((p, i) => { if (!p.g) return p; const prevSame = i > 0 && x[i - 1].g == p.g, nextSame = i < x.length - 1 && x[i + 1].g == p.g; if (cnt[p.g] < 2 || (!prevSame && !nextSame)) { const {g, ...r} = p; return r; } return p; }); };
  const unitOf = (x, k) => { let i0 = k, i1 = k; const g = x[k] && x[k].g; if (g) { while (i0 > 0 && x[i0 - 1].g == g) i0--; while (i1 < x.length - 1 && x[i1 + 1].g == g) i1++; } return [i0, i1]; };
  function joinAt(k) {
    const a = SRef.current.scenes, A = a[k], B = a[k + 1]; if (!A || !B) return false;
    if (joinable(A, B)) { update((st) => { const x = st.scenes.slice(); x.splice(k, 2, {...A, e: B.e, e0: Math.max(B.e0, B.e)}); st.scenes = normG(x); st.scOrder = st.scenes.map((_, i) => i); }); }
    else if (prefOf('joinAny', false)) { const gid = A.g || B.g || ('g' + Date.now().toString(36)), old = B.g; update((st) => { st.scenes = normG(st.scenes.map((p, i) => (i == k || i == k + 1 || (old && p.g == old) || (A.g && p.g == A.g)) ? {...p, g: gid} : p)); st.scOrder = st.scenes.map((_, i) => i); }); }
    else return false;
    sfx('join', [{k, v: A.v || 0, t: A.e}]); setTimeout(save, 300); return true;
  }
  // разъединить группу на стыке k | k+1
  function ungroupAt(k) { const a = SRef.current.scenes; if (!a[k] || !a[k + 1] || !a[k].g || a[k].g != a[k + 1].g) return false; const g = a[k].g, ng = 'g' + Date.now().toString(36); update((st) => { const x = st.scenes.slice(); for (let i = k + 1; i < x.length && x[i].g == g; i++) x[i] = {...x[i], g: ng}; st.scenes = normG(x); st.scOrder = st.scenes.map((_, i) => i); }); setTimeout(save, 300); return true; }
  function moveUnit(fromK, toUnit) { const a0 = SRef.current.scenes.slice(), [i0, i1] = unitOf(a0, fromK), part = a0.slice(i0, i1 + 1), rest = a0.slice(0, i0).concat(a0.slice(i1 + 1)); const us = []; rest.forEach((p, i) => { if (i == 0 || !p.g || rest[i - 1].g != p.g) us.push(i); }); const at = toUnit >= us.length ? rest.length : us[toUnit]; const a1 = rest.slice(0, at).concat(part, rest.slice(at)); update((st) => { st.scenes = normG(a1); st.scOrder = st.scenes.map((_, i) => i); }); setTimeout(save, 300); }
  // умный разрез: место внутри куска, где картинка «до» и «после» отличается сильнее всего (смена сцены);
  // среди почти равных берём ближайшее к бегунку
  const hcv = document.createElement('canvas'); hcv.width = 18; hcv.height = 32;
  const featOf = (f) => { if (f._ft) return f._ft; let h = f.h, d = f.d; if (!h || !d) { try { const g = hcv.getContext('2d', {willReadFrequently: true}); g.drawImage(f.img, 0, 0, 18, 32); d = g.getImageData(0, 0, 18, 32).data; h = new Float32Array(48); for (let j = 0; j < d.length; j += 4) { h[d[j] >> 4]++; h[16 + (d[j + 1] >> 4)]++; h[32 + (d[j + 2] >> 4)]++; } for (let j = 0; j < 48; j++) h[j] /= d.length / 4; } catch (e) { return null; } }
    const gr = new Float32Array(d.length / 4); for (let j = 0; j < gr.length; j++) gr[j] = (d[j * 4] + d[j * 4 + 1] + d[j * 4 + 2]) / 3; f._ft = {h, gr}; return f._ft; };
  // умный разрез: самый резкий скачок картинки (смена позы, кадра) в ±2 с от бегунка.
  // Ищем по уже готовым кадрам ленты (мгновенно), потом уточняем до кадра 3-4 перемотками скрытого видео.
  // уменьшенная копия видео кадр в кадр: для мгновенной прокрутки пальцем
  const proxies = useRef({});
  // кадры для ленты и умного разреза: один проход аппаратным декодером, только нужные точки (раз в 0,2 с), маленькие, без сжатия
  function buildProxy(v, url, land, dur) {
    const PX = proxies.current; if (PX[v] && PX[v].url == url) return PX[v];
    const Q = {url, samples: [], done: false, ok: false, P: null}; PX[v] = Q;
    Q.promise = (async () => { try {
      const blob = await (await fetch(url)).blob(), input = new Input({source: new BlobSource(blob), formats: ALL_FORMATS});
      const trk = await input.getPrimaryVideoTrack(); if (!trk || !(await trk.canDecode())) return;
      const W0 = trk.displayWidth, H0 = trk.displayHeight, k = Math.min(1, 96 / Math.max(W0, H0)), cw = Math.max(8, Math.round(W0 * k)), ch = Math.max(8, Math.round(H0 * k));
      const D = dur || (await trk.computeDuration()), step = clamp(D / 300, 0.2, 0.8), n = Math.max(2, Math.floor(D / step)), want = []; for (let i = 0; i < n; i++) want.push(Math.min(D - 0.05, (i + 0.5) * step));
      const sw = land ? 32 : 18, sh = land ? 18 : 32, tw = land ? 72 : 40, th = land ? 40 : 72;
      const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh; const sg = sc.getContext('2d', {willReadFrequently: true});
      const cover = (g, c, w, h) => { const s2 = Math.max(w / cw, h / ch); g.drawImage(c, (w - cw * s2) / 2, (h - ch * s2) / 2, cw * s2, ch * s2); };
      const sink = new CanvasSink(trk, {width: cw, height: ch, fit: 'fill', poolSize: 2});
      let prev = null, i = 0; Q.ok = true;
      for await (const w of sink.canvasesAtTimestamps(want)) { if (PX[v] !== Q) return; const t = want[i++]; if (!w) continue; const c = w.canvas;
        cover(sg, c, sw, sh); const d = sg.getImageData(0, 0, sw, sh).data, h = new Float32Array(48); for (let j = 0; j < d.length; j += 4) { h[d[j] >> 4]++; h[16 + (d[j + 1] >> 4)]++; h[32 + (d[j + 2] >> 4)]++; } for (let j = 0; j < 48; j++) h[j] /= d.length / 4;
        let diff = 0; if (prev) { let x = 0, pp = 0; for (let j = 0; j < 48; j++) x += Math.abs(prev.h[j] - h[j]); for (let j = 0; j < d.length; j += 4) pp += Math.abs(prev.d[j] - d[j]) + Math.abs(prev.d[j + 1] - d[j + 1]) + Math.abs(prev.d[j + 2] - d[j + 2]); diff = pp / (d.length / 4 * 3) + 120 * x / 6; }
        const tc = document.createElement('canvas'); tc.width = tw; tc.height = th; cover(tc.getContext('2d'), c, tw, th);
        prev = {d, h}; Q.samples.push({t, img: tc, big: null, diff, d, h, cut: false}); if (Q.P) Q.P.scanT = t; }
      Q.done = true;
    } catch (e) { console.warn('frames', e); } })();
    return Q;
  }
  // рабочая копия для плеера: опорный кадр через каждые 3 кадра, ширина до 720. Браузеру не нужно при каждой перемотке
  // раскодировать десятки кадров от редкого опорного, поэтому свайп плавный. MP4 сохраняется из оригинала.
  const [fastU, setFastU] = useState({}), fastJobs = useRef({}), [fastP, setFastP] = useState(null);
  async function buildFast(v, url) {
    if (fastJobs.current[v] === url) return; fastJobs.current[v] = url; setFastP(0);
    try {
      const blob = await (await fetch(url)).blob(), input = new Input({source: new BlobSource(blob), formats: ALL_FORMATS});
      const vt = await input.getPrimaryVideoTrack(); if (!vt) return; const W = vt.displayWidth, H = vt.displayHeight, sz = Math.min(W, H) > 720 ? (W < H ? {width: 720} : {height: 720}) : {};
      const run1 = async (hw) => { const target = new BufferTarget(), output = new Output({format: new Mp4OutputFormat({fastStart: 'in-memory'}), target});
        const conv = await Conversion.init({input, output, video: {...sz, keyFrameInterval: 0.1, quality: QUALITY_HIGH, ...(hw ? {hardwareAcceleration: hw} : {})}});
        if (!conv.isValid) throw new Error('invalid'); let lp = -1; conv.onProgress = (pr) => { const q = Math.floor(pr * 20); if (q != lp) { lp = q; setFastP(Math.min(99, Math.round(pr * 100))); } }; await conv.execute(); return target.buffer; };
      setFastP(0);
      let buf; try { buf = await run1('prefer-hardware'); } catch (e) { buf = await run1(null); }
      if (fastJobs.current[v] !== url || !buf) return;
      const u = URL.createObjectURL(new Blob([buf], {type: 'video/mp4'})); setFastU((o) => ({...o, [v]: {src: url, u}})); setFastP(100);
    } catch (e) { console.warn('fast copy', e); setFastP(-1); }
  }
  const [, setFlTick] = useState(0); useEffect(() => onFlags(() => setFlTick((x) => x + 1)), []);
  useEffect(() => { if (flag('fast')) (S.vids || []).forEach((x, v) => { if (x && x.url) buildFast(v, x.url); }); }, [S.vids, flag('fast')]);
  const playUrl = (u, v) => { const f = flag('fast') && fastU[v]; return f && f.src == u ? f.u : u; };
  const helper = useRef({});
  // скрытый плеер умного разреза закрываем сразу после разреза: на телефоне он занимает аппаратный декодер
  const dropHelper = (v) => { const H = helper.current, el = H[v]; if (!el) return; try { el.pause(); el.removeAttribute('src'); el.load(); el.remove(); } catch (e) {} delete H[v]; };
  const helperVid = (v, url) => { const H = helper.current; if (H[v] && H[v].src == url) return H[v]; const el = document.createElement('video'); el.muted = true; el.playsInline = true; el.preload = 'auto'; el.src = url; el.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none'; document.body.appendChild(el); H[v] = el; return el; };
  async function smartCut() {
    const at = pieceAt(Tref.current); if (!at) return; const k = at.k, p = SRef.current.scenes[k], v = p.v || 0, P = (procs.current || {})[v], vid = (SRef.current.vids || [])[v];
    if (!P || !vid) return;
    // окно ±2 с; края куска тоже смотрим: если резче всего как раз на уже существующем разрезе, скажем об этом
    const lo = Math.max(p.s - 0.3, at.t - 2, 0), hi = Math.min(p.e + 0.3, at.t + 2, vid.dur);
    if (P.scanning && P.scanT < hi) return toast(tr('Ещё читаю кадры, секунду', 'Still reading frames, one sec'));
    const F = P.frames.filter((f) => f.t >= lo - 0.25 && f.t <= hi + 0.25).map((f) => ({t: f.t, ft: featOf(f)})).filter((x) => x.ft);
    if (F.length < 3) return toast(tr('Кусок слишком короткий', 'Piece is too short'));
    const G = (x, y) => { let s = 0; for (let j = 0; j < x.gr.length; j++) s += Math.abs(x.gr[j] - y.gr[j]); return s / x.gr.length; };
    const st = []; for (let i = 1; i < F.length; i++) { const m = (F[i - 1].t + F[i].t) / 2; if (m > lo && m < hi) st.push({i, m, d: G(F[i - 1].ft, F[i].ft)}); }
    if (!st.length) return toast(tr('Не нашёл, где резать', 'No good place to cut'));
    // резкость = насколько скачок больше обычного движения вокруг
    st.forEach((x) => { const around = st.filter((y) => y !== x && Math.abs(y.m - x.m) < 1).map((y) => y.d).sort((a1, b1) => a1 - b1), md = around.length ? around[Math.floor(around.length / 2)] : 0; x.sc = x.d - md; });
    // склейка = одиночный скачок: соседние шаги спокойные (нет промежуточных кадров). Поворот камеры даёт несколько сильных шагов подряд
    const dF = (i) => (i >= 1 && i < F.length) ? G(F[i - 1].ft, F[i].ft) : 0;
    st.forEach((x) => { const nb = Math.max(dF(x.i - 1), dF(x.i + 1), 0.5); x.r = x.d / nb; });
    const real = st.filter((x) => x.r >= 1.6 && x.sc > 0), bestR = real.length ? Math.max(...real.map((x) => x.sc)) : 0;
    const best = Math.max(...st.map((x) => x.sc));
    const pool = real.length ? real.filter((x) => x.sc >= bestR * 0.4) : st.filter((x) => x.sc >= best * 0.92);
    const pick = pool.sort((x, y) => Math.abs(x.m - at.t) - Math.abs(y.m - at.t))[0];
    let o0 = 0; { const a0 = SRef.current.scenes; for (let i = 0; i < k; i++) o0 += a0[i].e - a0[i].s; }
    if (pick.m <= p.s + 0.15 || pick.m >= p.e - 0.15) { const edge = pick.m <= p.s + 0.15 ? 0 : p.e - p.s - 0.04; seek(o0 + edge); return toast(tr('Здесь уже разрезано', 'Already cut here')); }
    let tc = (F[pick.i - 1].t + F[pick.i].t) / 2;
    // уточнение до кадра: проигрываем зону вокруг и сравниваем каждый кадр подряд
    try {
      const el = helperVid(v, vid.url); if (el.readyState < 2) await new Promise((r) => { el.onloadeddata = r; setTimeout(r, 1500); });
      const W = 32, H = 18, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', {willReadFrequently: true});
      const shot = (t) => { g.drawImage(el, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data, gr = new Float32Array(W * H); for (let j = 0; j < gr.length; j++) gr[j] = (d[j * 4] + d[j * 4 + 1] + d[j * 4 + 2]) / 3; return {t, gr}; };
      const z0 = Math.max(p.s, pick.m - 0.4), z1 = Math.min(p.e, pick.m + 0.4);
      await new Promise((r) => { el.onseeked = () => r(); el.currentTime = z0; setTimeout(r, 900); });
      const fr = [];
      if (el.requestVideoFrameCallback) await new Promise((r) => { let done = false; const fin = () => { if (done) return; done = true; el.pause(); r(); };
        const cb = (now, meta) => { try { fr.push(shot(meta.mediaTime)); } catch (e) { return fin(); } if (meta.mediaTime >= z1) fin(); else el.requestVideoFrameCallback(cb); };
        el.requestVideoFrameCallback(cb); el.playbackRate = 1; el.play().catch(fin); setTimeout(fin, (z1 - z0) * 1000 + 1500); });
      if (fr.length >= 4) {
        const dd = fr.map((f, j) => j ? G(fr[j - 1], f) : 0), srt = dd.slice(1).sort((x, y) => x - y), md = srt[Math.floor(srt.length / 2)] || 1;
        let bj = -1, bs = 0;
        for (let j = 1; j < fr.length; j++) { if (fr[j].t < p.s + 0.02 || fr[j].t > p.e - 0.02) continue; if (dd[j] > bs) { bs = dd[j]; bj = j; } }
        // пропущенные при проигрывании кадры: дожимаем перемотками между соседними снимками
        if (bj > 0 && fr[bj].t - fr[bj - 1].t > 1.6 / 30) { let A = fr[bj - 1], B = fr[bj];
          const grab = (t) => new Promise((r) => { let done = false; const fin = () => { if (done) return; done = true; try { r(shot(el.currentTime)); } catch (e) { r(null); } }; el.onseeked = () => requestAnimationFrame(fin); el.currentTime = t; setTimeout(fin, 700); });
          for (let n = 0; n < 3 && B.t - A.t > 1.5 / 30; n++) { const m = await grab((A.t + B.t) / 2); if (!m || m.t <= A.t + 1e-3 || m.t >= B.t - 1e-3) break; if (G(A, m) >= G(m, B)) B = m; else A = m; }
          fr[bj] = B; }
        // разрез с запасом внутрь первого кадра новой сцены, чтобы плеер не показал соседний
        if (bj > 0) tc = (Math.floor(fr[bj].t * 30 + 0.002) + 0.3) / 30;
      }
    } catch (e) {}
    dropHelper(v);
    if (tc <= p.s + 0.02 || tc >= p.e - 0.02) return toast(tr('Переход на самом краю куска', 'The change is at the piece edge'));
    let o = 0; const a0 = SRef.current.scenes; for (let i = 0; i < k; i++) o += a0[i].e - a0[i].s;
    update((s2) => { const x = s2.scenes.slice(), q = x[k]; const ng = q.g ? 'g' + Date.now().toString(36) : null; x.splice(k, 1, {...q, e: tc, e0: tc}, {...q, s: tc, s0: tc, ...(ng ? {g: ng} : {})}); if (ng) for (let i = k + 2; i < x.length && x[i].g == q.g; i++) x[i] = {...x[i], g: ng}; s2.scenes = normG(x); s2.scOrder = s2.scenes.map((_, i) => i); });
    setTimeout(save, 300); seek(o + (tc - p.s)); toast(tr('Разрез по переходу', 'Cut at the change'));
  }
  function delPiece(k) {
    const a00 = SRef.current.scenes || []; if (a00[k] && a00[k].g) { const [i0, i1] = unitOf(a00, k); if (i1 > i0) { const rest = a00.slice(0, i0).concat(a00.slice(i1 + 1)); if (!rest.length) { clearVideo(); return; } update((st) => { st.scenes = rest; st.scOrder = rest.map((_, i) => i); }); setTimeout(save, 300); return; } }
    const a0 = SRef.current.scenes || [], p = a0[k]; if (!p) return;
    if (a0.length == 1) { clearVideo(); return; }
    const a1 = a0.filter((_, i) => i != k), st0 = Math.max(0, Math.min(k - 2, a0.length - 5)), win = a0.slice(st0, st0 + 5);
    const dur = (a) => a.reduce((x, q) => x + q.e - q.s, 0);
    const same = (q) => (q.v || 0) == (p.v || 0) && q.sc == p.sc;
    const b1 = a1.map((q) => { if (same(q) && Math.abs(q.e0 - p.s0) < 0.01) return {...q, e0: p.e0}; if (same(q) && Math.abs(q.s0 - p.e0) < 0.01) return {...q, s0: p.s0}; return q; });
    update((st) => { st.scenes = b1; st.scOrder = b1.map((_, i) => i); });
    seek(Math.min(Tref.current, Math.max(0, dur(a1) - 0.05))); setTimeout(save, 300);
  }
  function movePiece(from, to) { const a0 = SRef.current.scenes.slice(), a1 = a0.slice(); const [m] = a1.splice(from, 1); a1.splice(to, 0, m); update((st) => { st.scenes = a1; st.scOrder = a1.map((_, i) => i); }); setTimeout(save, 300); }
  function trimPiece(k, s, e, hist) { update((st) => { const a = st.scenes.slice(); a[k] = {...a[k], s, e}; st.scenes = a; }, !!hist); }
  // где сейчас бегунок: номер куска и время исходника
  function pieceAt(T) { const a = SRef.current.scenes || []; let o = 0; for (let k = 0; k < a.length; k++) { const L = a[k].e - a[k].s; if (T < o + L || k == a.length - 1) return {k, t: a[k].s + Math.max(0, Math.min(L, T - o)), o}; o += L; } return null; }

  // ===== сохранение видео и правок в браузере (открыл, поправил, закрыл, открыл снова) =====
  const idb = () => new Promise((res, rej) => { try { const r = indexedDB.open('video-montage', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } });
  const idbPut = async (o) => { const db = await idb(); await new Promise((r, j) => { const tx = db.transaction('kv', 'readwrite'); Object.entries(o).forEach(([k, v]) => tx.objectStore('kv').put(v, k)); tx.oncomplete = r; tx.onerror = () => j(tx.error); }); db.close(); };
  const idbGet = async (k) => { const db = await idb(); const v = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); db.close(); return v; };
  function idbDel() { idb().then((db) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').clear(); tx.oncomplete = () => db.close(); }).catch(() => {}); }
  const saveT = useRef(0);
  function save() {
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => { const st = SRef.current; if (!st.vids || !st.vids.length) return;
      const keep = {scenes: st.scenes, vids: st.vids.map(({url, ...x}) => x), autoDone: st.autoDone || {}, dur: st.dur, vw: st.vw, vh: st.vh, ai: st.ai || null};
      const fr = st.vids.map((_, v) => { const P = procs.current[v]; if (!P || P.scanning) return null; return P.frames.map((f) => { if (!f.url) try { f.url = f.img.toDataURL('image/jpeg', 0.6); } catch (e) {} return {t: f.t, url: f.url, big: f.big}; }); });
      idbPut({state: JSON.stringify(keep), files: files.current.slice(), frames: JSON.stringify(fr)}).catch(() => {}); }, 400);
  }
  useEffect(() => { if (MINIMAL && S.vids && flag('store')) save(); }, [S.scenes, S.ai]);
  useEffect(() => { if (!MINIMAL || !flag('store')) return; (async () => { try {
    const raw = await idbGet('state'), fl = await idbGet('files'); if (!raw || !fl || !fl.length || SRef.current.src) return;
    const st = JSON.parse(raw); files.current = fl;
    const vids = st.vids.map((x, i) => ({...x, url: URL.createObjectURL(fl[i])}));
    setS({...EMPTY, ...st, vids, src: vids[0].url, scOrder: st.scenes.map((_, i) => i)}); setT(0);
    let fr = []; try { fr = JSON.parse((await idbGet('frames')) || '[]') || []; } catch (e) {}
    vids.forEach((vid, v) => { const list = fr[v]; if (list && list.length) { const P = {frames: list.map((f) => { const im = new Image(); im.src = f.url; return {t: f.t, url: f.url, big: f.big, img: im}; }), cuts: [], scanning: false, dur: vid.dur, scanT: vid.dur}; procs.current[v] = P; if (v == 0) proc.current = P; } else scanFor(v, vid, !(st.autoDone || {})[v]); });
    setTimeout(() => setStripFx((x) => x ? {...x} : {type: 'none', items: [], key: 1}), 300);
    toast(tr('Открыл прошлое видео с правками', 'Restored your last video and edits'));
  } catch (e) {} })(); }, []);

  // ===== голосом: простые команды прямо здесь =====
  function voiceCmd(text) {
    try { const a = SRef.current.scenes || [], at0 = pieceAt(Tref.current), wd = String(text).trim().split(/\s+/); fxM('cmd', {rows: a.slice(0, 5).map((p, i) => tr('Кусок ', 'Piece ') + (i + 1) + ' · ' + (p.e - p.s).toFixed(1) + tr(' с', ' s')), ti: at0 && at0.k < 5 ? at0.k : -1, verb: wd[0] ? wd[0][0].toUpperCase() + wd[0].slice(1) : '', obj: cutT(wd.slice(1).join(' '), 22)}); } catch (e) {}
    const t = norm(text), p = player.current, cur = RRef.current, at = pieceAt(Tref.current);
    const num = (t.match(/(\d+(?:[.,]\d+)?)/) || [])[1], sec = num ? parseFloat(num.replace(',', '.')) : 3;
    if (/отмен|верни|undo/.test(t)) return undo();
    if (/разре|режь|разде|отреж|\bcut\b|split/.test(t)) { if (!at || !cutAt(at.k, at.t)) toast(tr('Слишком близко к краю куска', 'Too close to the edge')); return; }
    if (/скле|соедин|join|merge/.test(t)) { const a = SRef.current.scenes; let best = -1, bd = 1e9, o = 0; a.forEach((x, k) => { o += x.e - x.s; if (k < a.length - 1 && joinable(x, a[k + 1]) && Math.abs(o - Tref.current) < bd) { bd = Math.abs(o - Tref.current); best = k; } }); if (best < 0 || !joinAt(best)) toast(tr('Нечего склеивать рядом', 'Nothing to join here')); return; }
    if (/назад|back/.test(t)) return seek(Math.max(0, Tref.current - sec));
    if (/вперед|вперёд|дальше|forward/.test(t)) return seek(Math.min(cur.outDur - 0.05, Tref.current + sec));
    if (/пауз|стоп|останов|pause|stop/.test(t)) { if (p) p.pause(); return; }
    if (/игра|запус|плей|включ|смотр|play/.test(t)) { if (p) p.play(); return; }
    if (/экспорт|сохрани|скача|выгруз|export|save/.test(t)) return exportMp4();
    toast(tr('Не понял: «', 'Didn\'t get: «') + text + '»', false, 4000);
  }
  function micMin() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    if (recRef.current) { recRef.current.stop(); return; }
    const r = new SR(); r.lang = lang() == 'en' ? 'en-US' : 'ru-RU'; r.interimResults = true; recRef.current = r; setRec(true); setCmd('');
    r.onresult = (e) => { let t = ''; for (const x of e.results) t += x[0].transcript; setCmd(t); if (e.results[e.results.length - 1].isFinal) { r.stop(); voiceCmd(t); } };
    r.onerror = () => {};
    r.onend = () => { clearTimeout(r._t); recRef.current = null; setRec(false); setTimeout(() => setCmd(''), 1500); };
    r._t = setTimeout(() => { try { r.abort(); } catch (e) {} recRef.current = null; setRec(false); }, 12000);
    try { r.start(); } catch (e) { recRef.current = null; setRec(false); }
  }

  function clearVideo(silent) {
    runId.current++; (SRef.current.vids || []).forEach((x) => { try { URL.revokeObjectURL(x.url); } catch (e) {} }); if (SRef.current.src) try { URL.revokeObjectURL(SRef.current.src); } catch (e) {}
    procs.current = {}; files.current = []; idbDel();
    hist.current = []; setPreview(null); setGfx([]); setBusy(null); if (silent !== true) setFxS(null);
    proc.current = {frames: [], cuts: [], peaks: null, pauses: [], t0: 0, scanT: 0};
    setS({...EMPTY, subStyle: SRef.current.subStyle}); setT(0); setExportRes(null); if (silent !== true) { toast('Видео убрано'); sfx('clear'); }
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

  // ===== ИИ-монтаж: из сырых видео готовый ролик (куски без пауз, титры, звуки) =====
  const asrCache = useRef({}), aiN = useRef(0);
  // живые данные процесса ИИ-монтажа (для анимаций): конвейер пишет сюда настоящие данные и шлёт событие 'ai-live'
  const aiLive = useRef({});
  async function aiMontage(opt) {
    const st0 = SRef.current; if (!st0.vids || !st0.vids.length) return;
    if (st0.vids.some((x) => x.bad)) { toast(tr('Одно из видео не показывается в этом браузере: ИИ-монтаж не запущен', 'A video can\'t be decoded in this browser: AI edit not started'), false, 6000); return; }
    const aiRun = ++aiN.current, r0 = runId.current, alive = () => aiN.current == aiRun && runId.current == r0, t0 = performance.now();
    let last = {k: 'ai', fx: 'speech', t: tr('ИИ-монтаж', 'AI edit'), s: '', p: 0.01, t0};
    const stage = (o) => { if (!alive()) return; last = {...last, ...o}; setBusy({...last}); };
    stage({});
    try { if (player.current && player.current.isPlaying()) player.current.pause(); } catch (e) {}
    try {
      const vids = st0.vids.map((x) => ({url: x.url, dur: x.dur, vw: x.vw, vh: x.vh}));
      aiLive.current = {};
      const res = await runMontage({vids, target: opt.target || 0, styleId: opt.style || 'auto', sfxOn: opt.sfx !== false, omni: !!opt.omni, onStage: stage, cache: asrCache.current, live: aiLive.current, check: !!opt.check, critic: !!opt.critic});
      window.__aiRes = res;
      if (!alive()) return;
      stage({fx: 'subs', t: tr('Ставлю титры и звуки', 'Adding captions and sounds'), s: '', p: 0.95});
      await loadTitleFonts();
      // v: 2 — формат этапа 2а: звуки и вспышки пусты (их поставит следующий этап по событиям), лица по кускам, план и вырезки для показа
      update((st) => { st.scenes = res.scenes; st.scOrder = res.scenes.map((_, i) => i); st.ai = {v: 2, words: res.words, capPh: res.capPh, capStyle: opt.style == 'off' || (res.burned && res.burned.on && opt.caps !== true) ? 'off' : res.capStyle, capStyleOn: res.capStyle, burned: res.burned || null, lenNote: res.lenNote || '', sfx: [], flash: [], sfxOn: opt.sfx !== false, omni: [], clips: res.clips.map((c) => ({v: c.v, i0: c.i0, i1: c.i1, why: c.why, beat: c.beat, score: c.score, drop: c.drop})), faces: res.faces, plan: res.plan, removed: res.removed, check: res.check, title: res.title, design: res.design ? {...res.design, style: opt.dstyle && opt.dstyle != 'auto' ? opt.dstyle : res.design.style} : null, gfxOff: opt.gfx === false, checks: res.checks || [], opt}; });
      setBusy(null); setTimeout(save, 300);
      const L = res.scenes.reduce((a, p) => a + p.e - p.s, 0);
      toast(tr('Готово: ', 'Done: ') + res.clips.length + tr(' фраз, ', ' clips, ') + L.toFixed(0) + tr(' с', ' s'), true, 4000);
      seek(0); setTimeout(() => { try { player.current && player.current.play(); } catch (e) {} }, 400);
      if (opt.omni && omniAvailable() && res.omniPlan.length) runOmni(res, vids, alive);
      return res;
    } catch (e) { if (alive()) { setBusy(null); toast(tr('ИИ-монтаж не вышел: ', 'AI edit failed: ') + (e.message || e.code || e), false, 7000); } console.error(e); }
  }
  // стилизация сцен Gemini Omni: идёт в фоне после монтажа, сцены появляются по мере готовности
  async function runOmni(res, vids, alive) {
    const list = res.omniPlan.slice(0, 3), land = (vids[0].vw || 0) > (vids[0].vh || 0);
    for (let i = 0; i < list.length; i++) {
      const it = list[i], cl = res.clips[it.clip]; if (!cl) continue;
      const ps = res.scenes.filter((p) => p.g == 'ai' + it.clip || (cl.k0 != null && res.scenes.indexOf(p) >= cl.k0 && res.scenes.indexOf(p) < cl.k0 + cl.n));
      if (!ps.length) continue; const s0 = ps[0].s, s1 = Math.min(ps[ps.length - 1].e, s0 + OMNI_MAX);
      try {
        toast(tr('Gemini стилизует сцену ', 'Gemini is styling scene ') + (i + 1) + tr(' из ', ' of ') + list.length + '…', true, 6000);
        const clip = await cutClip(vids[cl.v].url, s0, s1); if (!alive()) return;
        const out = await omniStyle(clip, it.prompt, land ? '16:9' : '9:16'); if (!alive()) return;
        const url = URL.createObjectURL(out); let k = 1;
        try { const v = document.createElement('video'); v.src = url; await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 5000); }); if (v.duration && isFinite(v.duration)) k = v.duration / (s1 - s0); } catch (e) {}
        update((st) => { if (st.ai) st.ai = {...st.ai, omni: [...(st.ai.omni || []), {v: cl.v, s0, s1, url, k, prompt: it.prompt}]}; }, false);
        toast(tr('Сцена ', 'Scene ') + (i + 1) + tr(' стилизована', ' styled'), true, 3000);
      } catch (e) { console.warn('omni', e); window.__omniErr = String(e && e.message || e); toast('Gemini: ' + (e.message || e), false, 6000); }
    }
  }
  // поменять только стиль титров или звуки, не пересобирая монтаж
  function aiSet(o) { update((st) => { if (st.ai) st.ai = {...st.ai, ...o}; }); setTimeout(save, 300); }

  // ===== экспорт =====
  const comp = (st) => (st.vw > st.vh ? {width: 1920, height: 1080} : {width: 1080, height: 1920});
  // титры и звуки для сборки MP4 (по кускам именно этой сборки)
  const aiProps = (st, segs) => { const ai = st.ai; if (!ai) return {}; const od = segs.reduce((a, g) => a + g.e - g.s, 0), c = capsDecor(ai, segs, od, st.vw > st.vh); return {caps: c.caps, decor: c.caps.decor || null, capStyle: c.style ? ai.capStyle : null, sfx: c.sfx, flashes: marksOut(ai.flash, segs), overlays: overlaysOut(ai.omni, segs)}; };
  // удалить вставку оформления i (по номеру в ai.design.inserts) и правка текста фразы титров (номер фразы по порядку в ролике)
  // проверки оформления кодом для текущего состояния (после смены стиля или удаления вставки): [{name, ok, note}]
  function aiChecks() { const D = capsRef.current && capsRef.current.caps && capsRef.current.caps.decor; return D ? decorChecks(D, RRef.current ? RRef.current.segs : []) : []; }
  function delInsert(i) { update((st) => { const d = st.ai && st.ai.design; if (!d || !d.inserts || !d.inserts[i]) return; st.ai = {...st.ai, design: {...d, inserts: d.inserts.map((x, j) => (j == i ? {...x, del: true} : x))}}; }); setTimeout(save, 300); }
  function capEdit(i, text) { update((st) => { const ai = st.ai; if (!ai) return; const C = capsOut(ai.capPh, ai.words, RRef.current.segs), c = C[i]; if (!c || c.k == null || c.k < 0) return; const P = ai.capPh[c.k];
      const idx = []; for (let j = P.i0; j <= P.i1; j++) if (!(P.fix && P.fix[j] === '')) idx.push(j); const tok = String(text || '').trim().split(/\s+/).filter(Boolean); if (!idx.length || !tok.length) return;
      const fix = {...(P.fix || {})}; idx.forEach((j, q) => { fix[j] = q < tok.length ? (q == idx.length - 1 ? tok.slice(q).join(' ') : tok[q]) : ''; });
      st.ai = {...ai, capPh: ai.capPh.map((x, k) => (k == c.k ? {...x, fix, edited: true} : x))}; }); setTimeout(save, 300); }
  async function exportMp4(part, label) {
    try {
      const st = SRef.current;
      const {renderMediaOnWeb} = await import('@remotion/web-renderer');
      if (st.ai) await loadTitleFonts();
      const P = part || RRef.current, tag = label ? label + ': ' : '';
      setBusy({k: 'export', t: tag + tr('Собираю MP4', 'Building MP4'), s: tr('Не выключайте экран', 'Keep the screen on'), p: 0});
      const scale = q == 1080 ? 1 : 720 / 1080;
      // звук ИИ-монтажа сводится заранее (фейды 25 мс на каждой склейке, без щелчков); не вышло: звук из видео, как раньше
      let mixUrl = null;
      if (st.ai && P.segs && P.segs.length) { try { setBusy({k: 'export', t: tag + tr('Свожу звук', 'Mixing audio'), s: '', p: 0}); const {mixForExport} = await import('./ai/mix.js'); mixUrl = URL.createObjectURL(await mixForExport(P.segs, (st.vids || []).map((x) => x.url))); } catch (e) { console.warn('mix', e); } }
      const res = await renderMediaOnWeb({
        composition: {id: 'montage', component: Montage, durationInFrames: Math.max(1, Math.round(P.outDur * FPS)), fps: FPS, ...comp(st)},
        inputProps: {src: st.src, srcs: (st.vids || []).map((x) => x.url), segs: P.segs, inserts: [], chunks: P.chunks, subStyle: st.subStyle, subPos: st.subPos, subSize: st.subSize, jumpZoom: true, outDur: P.outDur, theme: st.theme, overlay: part ? null : st.overlay, soundUrl: part ? null : st.soundUrl, mixUrl, ...aiProps(st, P.segs)},
        container: 'mp4', videoCodec: 'h264', scale, videoBitrate: 'high',
        onProgress: (p) => setBusy({k: 'export', t: tag + tr('Собираю MP4', 'Building MP4'), s: Math.round(p.progress * 100) + '% · ' + tr('не выключайте экран', 'keep the screen on'), p: p.progress}),
      });
      const blob = await res.getBlob(); if (mixUrl) URL.revokeObjectURL(mixUrl);
      setBusy(null);
      const name = (label ? label.replace(/[^a-zA-Zа-яА-Я0-9]+/g, '_') + '_' : 'montazh_') + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '') + '.mp4';
      window.__lastExport = {size: blob.size, name}; window.__lastBlob = blob;
      if (MINIMAL) { let poster = null; try { const f0 = P.segs && P.segs[0]; if (f0) { const PP = (procs.current || {})[f0.v || 0]; let b = null, bd = 1e9; (PP ? PP.frames : []).forEach((f) => { const d = Math.abs(f.t - f0.s); if (d < bd) { bd = d; b = f; } }); poster = b ? (b.big || b.url) : null; } } catch (e) {} setExportRes({url: URL.createObjectURL(blob), name, blob, poster}); return true; }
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


  useEffect(() => { window.__ai = {...AI, cutClip, omniStyle}; window.__decor = {decorOut, decorChecks, decorLive, drawDecor}; window.__app = {aiMontage, aiSet, delInsert, aiChecks, capEdit, aiLive, player, capsRef, S, R, T, proxies, fastU, delPiece, smartCut, run, seek, exportMp4, fx: fxE, proc, setBusy, afterGraphics, inject: (o) => update((s) => Object.assign(s, o), false)}; });
  const view = preview ? preview.r : R;
  const C = comp(S);
  const durF = Math.max(1, Math.round(view.outDur * FPS));
  const inputProps = {h5: flag('h5'), src: playUrl(S.src, 0), srcs: (S.vids || []).map((x, v) => playUrl(x.url, v)), segs: view.segs, inserts: [], chunks: view.chunks, subStyle: S.subStyle, subPos: S.subPos, subSize: S.subSize, jumpZoom: true, outDur: view.outDur, theme: S.theme, overlay: preview ? null : S.overlay, soundUrl: preview ? null : S.soundUrl};
  const activePhrase = () => { if (preview) return null; const src = mapSrc(R.segs || [], T); const ph = R.phrSegs || []; let a = ph.length ? ph[0].id : null; ph.forEach((x) => { if (x.o <= T + 0.05) a = x.id; }); return a; };
  const ctx = {minimal: MINIMAL, aiMontage, aiSet, delInsert, aiChecks, capEdit, aiLive, capsRef, live, Tref, fastP, redo, smartCut, ungroupAt, moveUnit, unitOf, cutHere: () => { const T0 = Tref.current, sc = SRef.current.scenes || []; let o = 0, jk = -1, bd = 1e9; sc.forEach((x, k) => { o += x.e - x.s; if (k < sc.length - 1 && Math.abs(o - T0) < bd) { bd = Math.abs(o - T0); jk = k; } });
    // у стыка двух кусков одной сцены два нажатия склеивают, иначе режут
    if (jk >= 0 && bd < 0.5 && sc[jk].g && sc[jk].g == sc[jk + 1].g) { ungroupAt(jk); return; }
    if (jk >= 0 && bd < 0.5 && (joinable(sc[jk], sc[jk + 1]) || prefOf('joinAny', false))) { joinAt(jk); return; }
    if (jk >= 0 && bd < 0.16) { toast(prefOf('joinAny', false) || sc[jk].sc == sc[jk + 1].sc ? tr('Эти куски не идут подряд в видео: склеить нельзя', 'These pieces are not consecutive: can\'t join') : tr('Разные сцены: включи склейку сцен в настройках', 'Different scenes: enable joining in settings')); return; }
    const at = pieceAt(T0); if (!at || !cutAt(at.k, at.t)) toast(tr('Слишком близко к краю куска', 'Too close to the edge')); }, selRef, exportPiece, micStop: () => { const r = recRef.current; if (r) { try { r.abort(); } catch (e) {} recRef.current = null; setRec(false); } }, toast, delPiece, exportImgs, exportFrame, frameAtOut, setTOnly: (t) => setT(t), procs, stripFx, cutAt, joinAt, joinable, movePiece, trimPiece, pieceAt, micMin, exportRes, setExportRes, S, R, T, busy, proc, fx, toastS, cmd, setCmd, rec, q, setQ, styles, player, fileRef, onFile, clearVideo, analyze, checkDesign, undo, update, seek, exportMp4, exportScene, exportReel, exportAll, mic, run, doFn, togglePhrase, setPauses, sceneMove, sceneDrop, previewScene, previewReel, preview, setPreview, gfx, inputProps, durF, comp: C, FPS, SUBS, fmt, LS, activePhrase, mapSrc, pausesOf, segsFor, segsForRange, editCode};
  return <Studio ctx={ctx}/>;
}
