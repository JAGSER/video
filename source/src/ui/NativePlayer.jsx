// Свой плеер на обычных видеоэлементах браузера (как в «голом плеере»): быстрая перемотка, без декодирования в JavaScript.
// Умеет то же, что приложение брало у плеера Remotion: play, pause, isPlaying, seekTo(кадр), событие frameupdate.
// Монтаж кусков проигрывает сам: дошёл до конца куска, перескочил на начало следующего, в конце по кругу.
import React, {forwardRef, useEffect, useImperativeHandle, useRef} from 'react';

const NativePlayer = forwardRef(function NativePlayer({segs, srcs, fps, outDur, overlays}, ref) {
  const ovRef = useRef(overlays || []), ovEls = useRef({}); ovRef.current = overlays || [];
  const box = useRef(null), els = useRef([]), st = useRef({T: 0, playing: false, k: 0, raf: 0, pend: {}, lastF: -1});
  const ev = useRef(new EventTarget()), segsRef = useRef(segs), durRef = useRef(outDur);
  segsRef.current = segs || []; durRef.current = outDur || 0;

  // границы кусков округляем до кадра, как при сохранении MP4: кадр с началом до конца куска ему принадлежит, остальные нет
  const S0 = (g) => Math.round(g.s * fps) / fps, E0 = (g) => Math.round(g.e * fps) / fps;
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
    show(g.v || 0); const d = Math.round(Math.max(0, T - g.o) * fps); setTime(el, S0(g) + Math.min(d, Math.max(0, Math.round((E0(g) - S0(g)) * fps) - 1)) / fps + 0.3 / fps); };

  // переход к следующему куску
  const advance = () => { const s = st.current, a = segsRef.current, g = a[s.k]; if (!g) return; const el = els.current[g.v || 0];
    let k2 = s.k + 1; if (k2 >= a.length) k2 = 0; const n = a[k2], same = (n.v || 0) === (g.v || 0) && Math.abs(S0(n) - E0(g)) < 0.5 / fps && k2 > 0;
    s.k = k2; s.T = n.o; s.lastMT = null;
    if (same) { watch(el); return; }
    const el2 = els.current[n.v || 0];
    if (el2 === el) { el.currentTime = S0(n) + 0.3 / fps; el.addEventListener('seeked', () => { if (s.playing) watch(el); }, {once: true}); }
    else { el.pause(); el2.currentTime = S0(n) + 0.3 / fps; show(n.v || 0); el2.play().catch(() => {}); watch(el2); } };
  // конец куска ловим по кадрам видео: показан последний кадр куска, значит переходим сразу
  const watch = (el) => { if (!el || !el.requestVideoFrameCallback) return; const s = st.current; const my = (s.wid = (s.wid || 0) + 1);
    const cb = (now, md) => { if (!s.playing || s.wid !== my) return; const g = segsRef.current[s.k]; if (!g || els.current[g.v || 0] !== el) return;
      if (s.lastMT != null) { const d = md.mediaTime - s.lastMT; if (d > 0.004 && d < 0.2) s.fd = d; } s.lastMT = md.mediaTime;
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
      place(s.T); s.lastMT = null; const g = a[s.k], el = els.current[g.v || 0]; el && el.play().catch(() => {}); watch(el); cancelAnimationFrame(s.raf); s.raf = requestAnimationFrame(tick); },
    pause: () => { const s = st.current; s.playing = false; cancelAnimationFrame(s.raf); els.current.forEach((el) => el && el.pause()); Object.values(ovEls.current).forEach((el) => el && el.pause()); },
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
  useEffect(() => { if (!st.current.playing) place(st.current.T); }, [JSON.stringify((segs || []).map((g) => [g.v || 0, g.o, g.s, g.e]))]);
  useEffect(() => () => cancelAnimationFrame(st.current.raf), []);

  return <div ref={box} style={{position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden'}}>
    {srcs.map((u, i) => <video key={i} ref={(el) => { els.current[i] = el; }} data-i={i} playsInline preload="auto"
      onSeeked={(e) => { const el = e.currentTarget, p = st.current.pend[i]; if (p != null) { delete st.current.pend[i]; el.currentTime = p; } }}
      style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', visibility: i === 0 ? 'visible' : 'hidden'}}/>)}
    {[...new Set((overlays || []).map((x) => x.url))].map((u) => <video key={u} ref={(el) => { ovEls.current[u] = el; }} src={u} muted playsInline preload="auto"
      style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', visibility: 'hidden', zIndex: 1}}/>)}
  </div>;
});
export default NativePlayer;
