// Свой плеер на обычных видеоэлементах браузера (как в «голом плеере»): быстрая перемотка, без декодирования в JavaScript.
// Умеет то же, что приложение брало у плеера Remotion: play, pause, isPlaying, seekTo(кадр), событие frameupdate.
// Монтаж кусков проигрывает сам: дошёл до конца куска, перескочил на начало следующего, в конце по кругу.
import React, {forwardRef, useEffect, useImperativeHandle, useRef} from 'react';
import {audioCtx} from '../ai/sfx.js';

// Зумы ИИ-монтажа: у куска z (масштаб) и zo (точка роста по лицу). Ставим CSS transform прямо на <video> в момент,
// когда показан первый кадр нового куска (requestVideoFrameCallback), без перерисовок React. Титры лежат отдельным слоем и не масштабируются.
const zStyle = (el, g) => { if (!el) return; const z = g && g.z && g.z !== 1 ? g.z : 0; const t = z ? `scale(${z})` : ''; if (el.style.transform !== t) { el.style.transform = t; el.style.transformOrigin = z && g.zo ? `${g.zo[0] * 100}% ${g.zo[1] * 100}%` : '50% 42%'; } };
// Фейды звука на склейках (25 мс): звук <video> идёт через GainNode общего AudioContext. Подключаем, только когда контекст уже
// запущен (после касания экрана), иначе звук остаётся обычным, без фейдов: тишины из-за спящего контекста не будет.
const FADE = 0.025;
const gainOf = (el) => { if (!el) return null; if (el._gain) return el._gain; const ac = audioCtx(); if (!ac || ac.state !== 'running') return null;
  try { const src = ac.createMediaElementSource(el), g = ac.createGain(); src.connect(g).connect(ac.destination); el._gain = g; return g; } catch (e) { return null; } };

const NativePlayer = forwardRef(function NativePlayer({segs, srcs, fps, outDur, overlays}, ref) {
  const ovRef = useRef(overlays || []), ovEls = useRef({}); ovRef.current = overlays || [];
  const box = useRef(null), els = useRef([]), st = useRef({T: 0, playing: false, k: 0, raf: 0, pend: {}, lastF: -1});
  const ev = useRef(new EventTarget()), segsRef = useRef(segs), durRef = useRef(outDur);
  segsRef.current = segs || []; durRef.current = outDur || 0;

  // границы кусков округляем до кадра, как при сохранении MP4: кадр с началом до конца куска ему принадлежит, остальные нет
  const S0 = (g) => Math.round(g.s * fps) / fps, E0 = (g) => Math.round(g.e * fps) / fps;
  const anyZ = () => segsRef.current.some((g) => g.z);
  // зум нового куска: сразу, если элемент не перематывается, иначе на первом показанном кадре куска
  const wantZ = (el, g) => { if (!el) return; if (!anyZ()) { zStyle(el, null); return; } el._wz = g;
    if (!el.seeking && Math.abs(el.currentTime - S0(g)) < 0.6 / fps && el.paused) { zStyle(el, g); return; }
    if (!el.requestVideoFrameCallback) { zStyle(el, g); return; }
    let n = 0; const cb = (now, md) => { if (el._wz !== g) return; if (md.mediaTime >= S0(g) - 0.6 / fps && md.mediaTime < E0(g) + 0.5 / fps) zStyle(el, g); else if (n++ < 30) el.requestVideoFrameCallback(cb); };
    el.requestVideoFrameCallback(cb); el.addEventListener('seeked', () => { if (el._wz === g && el.paused) zStyle(el, g); }, {once: true}); };
  const fadeOutAt = (el, rem) => { const g = el && el._gain, ac = audioCtx(); if (!g || !ac || window.__noFade) return; const t = ac.currentTime, end = t + Math.max(0.005, rem);
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.setValueAtTime(1, Math.max(t, end - FADE)); g.gain.linearRampToValueAtTime(0, end);
    clearTimeout(el._gtm); el._gtm = setTimeout(() => fadeIn(el), (rem + 0.35) * 1000); };
  const fadeIn = (el) => { const g = el && el._gain, ac = audioCtx(); if (!g || !ac) return; clearTimeout(el._gtm); const t = ac.currentTime; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(Math.min(g.gain.value, 1), t); g.gain.linearRampToValueAtTime(1, t + FADE); };
  const fadeReset = (el) => { const g = el && el._gain, ac = audioCtx(); if (!g || !ac) return; clearTimeout(el._gtm); g.gain.cancelScheduledValues(ac.currentTime); g.gain.setValueAtTime(1, ac.currentTime); };
  const segAt = (T) => { const a = segsRef.current; let k = 0; for (let i = 0; i < a.length; i++) if (T >= a[i].o - 1e-6) k = i; return k; };
  // стилизованные сцены поверх (без звука): идут в такт с монтажом
  const syncOv = (T) => { const list = ovRef.current, playing = st.current.playing; let on = null; for (const x of list) if (T >= x.o - 1e-3 && T < x.o + x.d) { on = x; break; }
    for (const [u, el] of Object.entries(ovEls.current)) { if (!el) continue; if (!on || on.url !== u) { if (el.style.visibility !== 'hidden') { el.style.visibility = 'hidden'; el.pause(); } continue; }
      const tg = on.from + (T - on.o); el.style.visibility = 'visible';
      if (playing) { if (el.paused) { el.currentTime = tg; el.play().catch(() => {}); } else if (Math.abs(el.currentTime - tg) > 0.15) el.currentTime = tg; }
      else { if (!el.paused) el.pause(); if (!el.seeking && Math.abs(el.currentTime - tg) > 0.5 / fps) el.currentTime = tg; } } };
  const emit = (T) => { syncOv(T); const f = Math.round(T * fps); if (f === st.current.lastF) return; st.current.lastF = f; ev.current.dispatchEvent(Object.assign(new Event('frameupdate'), {detail: {frame: f}})); };
  const show = (v) => { els.current.forEach((el, i) => { if (el) el.style.visibility = i === v ? 'visible' : 'hidden'; }); };
  // перемотка без очереди: если видео ещё перематывается, запоминаем последнюю точку и ставим её после
  const setTime = (el, t) => { if (!el) return; if (el.seeking) { st.current.pend[el.dataset.i] = t; return; } el.currentTime = t; };
  const place = (T) => { const a = segsRef.current; if (!a.length) return; const k = segAt(T), g = a[k], el = els.current[g.v || 0]; st.current.k = k;
    show(g.v || 0); const d = Math.round(Math.max(0, T - g.o) * fps); setTime(el, S0(g) + Math.min(d, Math.max(0, Math.round((E0(g) - S0(g)) * fps) - 1)) / fps + 0.3 / fps); wantZ(el, g); };

  // переход к следующему куску
  const advance = () => { const s = st.current, a = segsRef.current, g = a[s.k]; if (!g) return; const el = els.current[g.v || 0];
    let k2 = s.k + 1; if (k2 >= a.length) k2 = 0; const n = a[k2], same = (n.v || 0) === (g.v || 0) && Math.abs(S0(n) - E0(g)) < 0.5 / fps && k2 > 0;
    s.k = k2; s.T = n.o; s.lastMT = null; s.fadeK = -1;
    if (same) { wantZ(el, n); watch(el); return; }
    const el2 = els.current[n.v || 0];
    if (el2 === el) { el.currentTime = S0(n) + 0.3 / fps; wantZ(el, n); el.addEventListener('seeked', () => { fadeIn(el); if (s.playing) watch(el); }, {once: true}); }
    else { el.pause(); fadeReset(el); el2.currentTime = S0(n) + 0.3 / fps; zStyle(el2, anyZ() ? n : null); gainOf(el2); if (el2._gain) { const ac = audioCtx(); el2._gain.gain.cancelScheduledValues(ac.currentTime); el2._gain.gain.setValueAtTime(0, ac.currentTime); el2.addEventListener('seeked', () => fadeIn(el2), {once: true}); setTimeout(() => fadeIn(el2), 300); } show(n.v || 0); el2.play().catch(() => {}); watch(el2); } };
  // конец куска ловим по кадрам видео: показан последний кадр куска, значит переходим сразу
  const watch = (el) => { if (!el || !el.requestVideoFrameCallback) return; const s = st.current; const my = (s.wid = (s.wid || 0) + 1);
    const cb = (now, md) => { if (!s.playing || s.wid !== my) return; const g = segsRef.current[s.k]; if (!g || els.current[g.v || 0] !== el) return;
      if (s.lastMT != null) { const d = md.mediaTime - s.lastMT; if (d > 0.004 && d < 0.2) s.fd = d; } s.lastMT = md.mediaTime;
      // перед склейкой с разрывом звук плавно уходит в ноль ровно к концу куска
      if (el._gain && s.fadeK !== s.k) { const rem = E0(g) - md.mediaTime; const a = segsRef.current, n = a[s.k + 1] || a[0]; const same = n && (n.v || 0) === (g.v || 0) && Math.abs(S0(n) - E0(g)) < 0.5 / fps && s.k + 1 < a.length;
        if (!same && rem < 0.1 && rem > 0) { s.fadeK = s.k; fadeOutAt(el, rem); } }
      if (md.mediaTime + Math.min(s.fd || 1 / fps, 1 / fps) >= E0(g) - 0.002) advance(); else el.requestVideoFrameCallback(cb); };
    el.requestVideoFrameCallback(cb); };

  const tick = () => { const s = st.current; if (!s.playing) return; const a = segsRef.current, g = a[s.k]; if (!g) return; const el = els.current[g.v || 0];
    if (el && !el.seeking) { const ct = el.currentTime;
      if (!el.requestVideoFrameCallback && (ct >= E0(g) - 0.5 / fps || el.ended)) advance();
      else if (el.ended) advance();
      else { s.T = Math.max(0, Math.min(durRef.current, g.o + (ct - S0(g)))); emit(s.T); } }
    s.raf = requestAnimationFrame(tick); };

  useImperativeHandle(ref, () => ({
    play: () => { const s = st.current; if (s.playing) return; s.playing = true; const a = segsRef.current; if (!a.length) return; if (s.T >= durRef.current - 0.5 / fps) s.T = 0;
      try { const ac = audioCtx(); if (ac && ac.state === 'suspended') ac.resume().catch(() => {}); } catch (e) {}
      if (a.length > 1) els.current.forEach((el) => { gainOf(el); fadeReset(el); }); s.fadeK = -1;
      place(s.T); s.lastMT = null; const g = a[s.k], el = els.current[g.v || 0]; el && el.play().catch(() => {}); watch(el); cancelAnimationFrame(s.raf); s.raf = requestAnimationFrame(tick); },
    pause: () => { const s = st.current; s.playing = false; cancelAnimationFrame(s.raf); els.current.forEach((el) => { if (el) { el.pause(); fadeReset(el); } }); Object.values(ovEls.current).forEach((el) => el && el.pause()); },
    toggle: () => { st.current.playing ? ref.current.pause() : ref.current.play(); },
    isPlaying: () => st.current.playing,
    seekTo: (f) => { const s = st.current, T = Math.max(0, Math.min(durRef.current, f / fps)); s.T = T; if (s.playing) { els.current.forEach((el) => el && el.pause()); } place(T); emit(T); if (s.playing) { const g = segsRef.current[s.k]; const el = g && els.current[g.v || 0]; s.lastMT = null; el && el.play().catch(() => {}); watch(el); } },
    getCurrentFrame: () => Math.round(st.current.T * fps),
    addEventListener: (n, h) => ev.current.addEventListener(n, h),
    removeEventListener: (n, h) => ev.current.removeEventListener(n, h),
  }), [fps]);

  // смена источника (оригинал -> быстрая копия): встаём на то же место
  useEffect(() => { srcs.forEach((u, i) => { const el = els.current[i]; if (!el || !u || el.dataset.src === u) return; const s = st.current, wasPlay = s.playing && segsRef.current[s.k] && (segsRef.current[s.k].v || 0) === i;
    el.dataset.src = u; el.src = u; el.addEventListener('loadedmetadata', () => { const g = segsRef.current[s.k]; if (g && (g.v || 0) === i) { place(s.T); if (wasPlay || s.playing) { el.play().catch(() => {}); s.lastMT = null; watch(el); } } }, {once: true}); }); }, [srcs.join('|')]);
  // монтаж поменялся (разрез, удаление): встаём на текущее место заново
  useEffect(() => { if (!st.current.playing) place(st.current.T); }, [JSON.stringify((segs || []).map((g) => [g.v || 0, g.o, g.s, g.e, g.z || 0]))]);
  useEffect(() => () => cancelAnimationFrame(st.current.raf), []);

  return <div ref={box} style={{position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden'}}>
    {srcs.map((u, i) => <video key={i} ref={(el) => { els.current[i] = el; }} data-i={i} playsInline preload="auto"
      onSeeked={(e) => { const el = e.currentTarget, p = st.current.pend[i]; if (p != null) { delete st.current.pend[i]; el.currentTime = p; } }}
      style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', visibility: i === 0 ? 'visible' : 'hidden', willChange: 'transform'}}/>)}
    {[...new Set((overlays || []).map((x) => x.url))].map((u) => <video key={u} ref={(el) => { ovEls.current[u] = el; }} src={u} muted playsInline preload="auto"
      style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', visibility: 'hidden', zIndex: 1}}/>)}
  </div>;
});
export default NativePlayer;
