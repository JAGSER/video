// Интерфейс Video: плеер, лента фраз, функции. На ПК три колонки, на телефоне плеер сверху.
// Пока ИИ работает, на месте панели живой экран процесса на настоящих данных ролика.
import React, {useEffect, useMemo, useRef, useState, useLayoutEffect} from 'react';
import {Player} from '@remotion/player';
import {Montage} from '../Montage.jsx';
import NativePlayer from './NativePlayer.jsx';
import {drawFx} from './fxlib.js';
import {drawFx as drawDemo, setAcc} from './fxdemo.js';
import {mountAiViz} from './aiviz.js';
import {tr, setLang, lang, setPrefs as setPrefsMem, getPref} from './i18n.js';
import './studio.css';
import {flag, setFlag, onFlags, FLAG_LIST} from './flags.js';
import {capLayer, TSTYLES, loadTitleFonts, capsOut} from '../ai/titles.js';
import {DSTYLES, decorLive} from '../ai/decor.js';
import {sfxTicker, unlockSfx} from '../ai/sfx.js';

const FXLEN = 2.4 * 1.55 * 1000;
const TABS = [['text', 'Фразы'], ['pauses', 'Паузы'], ['short', 'Сократить'], ['scenes', 'Сцены'], ['reels', '3 ролика'], ['subs', 'Субтитры'], ['gfx', 'Графика']];
const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const cl = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// ===== холст анимаций: события и процессы, вписан в свою коробку =====
function FxCanvas({get}) {
  const ref = useRef(null), getRef = useRef(get); getRef.current = get;
  useEffect(() => {
    let raf = 0;
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const cv = ref.current; if (!cv) return;
      const box = cv.parentNode.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(50, Math.round(box.width)), H = Math.max(50, Math.round(box.height));
      if (cv.width != W * d || cv.height != H * d) { cv.width = W * d; cv.height = H * d; cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
      const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
      const sc = Math.min(W / 300, H / 400) * d, ox = (W * d - 300 * sc) / 2, oy = (H * d - 400 * sc) / 2;
      g.setTransform(sc, 0, 0, sc, ox, oy);
      const s = getRef.current && getRef.current(now); if (!s) return;
      const vid = document.querySelector('.st-player canvas[class*="remotion"]') || document.querySelector('.st-player video');
      drawFx(g, s.name, s.t, s.data, now / 1000, vid);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} style={{position: 'absolute', left: 0, top: 0, display: 'block'}}/>;
}

// ===== лента фраз: крутится сама за видео, её можно крутить мышкой и пальцем =====
function Ribbon({ctx, sel, setSel}) {
  const {S, R} = ctx;
  const box = useRef(null), user = useRef(0), drag = useRef(null);
  const [follow, setFollow] = useState(true);
  const rows = useMemo(() => {
    const P = new Map((S.phr || []).map((p) => [p.id, p])), kept = R.phrSegs.map((x) => ({...P.get(x.id), o: x.o})).filter((x) => x.id != null);
    const drop = (S.phr || []).filter((p) => (S.drop || []).includes(p.id));
    const out = kept.slice();
    drop.forEach((p) => { let at = -1; out.forEach((x, i) => { if (x.s < p.s) at = i; }); out.splice(at + 1, 0, {...p, dropped: true}); });
    return out;
  }, [S.phr, S.drop, R]);
  const act = ctx.activePhrase();
  useEffect(() => {
    if (!follow || act == null || !box.current) return;
    const el = box.current.querySelector(`[data-id="${act}"]`); if (!el) return;
    const top = el.offsetTop - box.current.clientHeight / 2 + el.offsetHeight / 2;
    box.current.scrollTo({top, behavior: 'smooth'});
  }, [act, follow]);
  const stopFollow = () => { user.current = Date.now(); if (follow) setFollow(false); };
  const onDown = (e) => { if (e.pointerType != 'mouse') return; drag.current = {y: e.clientY, top: box.current.scrollTop, moved: false}; };
  const onMove = (e) => { const d = drag.current; if (!d) return; const dy = e.clientY - d.y; if (Math.abs(dy) > 4) { d.moved = true; stopFollow(); } if (d.moved) box.current.scrollTop = d.top - dy; };
  const onUp = () => { setTimeout(() => { drag.current = null; }, 0); };
  const click = (r) => { if (drag.current && drag.current.moved) return; setSel(r.id); setFollow(false); if (!r.dropped) ctx.seek(r.o); };
  const playFrom = () => { const r = rows.find((x) => x.id == sel); setFollow(true); setSel(null); if (r && !r.dropped) ctx.seek(r.o, true); else { const p = ctx.player.current; p && p.play(); } };
  if (!rows.length) return <div className="st-empty">{S.src ? 'Фразы появятся, когда Gemini разберёт речь' : 'Загрузи видео: здесь появятся все фразы ролика'}</div>;
  return <div className="st-ribbon-wrap">
    <div className="st-ribbon" ref={box} onWheel={stopFollow} onTouchStart={stopFollow} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
      <div style={{height: '40%'}}/>
      {rows.map((r) => {
        const on = r.id == act && !r.dropped, s = r.id == sel;
        return <div key={r.id} data-id={r.id} className={'st-row' + (on ? ' on' : '') + (r.dropped ? ' cut' : '') + (s ? ' sel' : '')} onClick={() => click(r)}>
          <span className="tm">{r.dropped ? '✂' : ctx.fmt(r.o)}</span><span className="tx">{r.text}</span>
          {s ? <div className="st-acts" onClick={(e) => e.stopPropagation()}>
            {!r.dropped ? <button onClick={playFrom}>▶ Смотреть отсюда</button> : null}
            <button className={r.dropped ? 'lime' : 'red'} onClick={() => { ctx.togglePhrase(r.id); }}>{r.dropped ? '↩ Вернуть фразу' : '✂ Вырезать фразу'}</button>
            <button onClick={() => { ctx.setCmd('Во фразе «' + r.text.slice(0, 40) + '» '); document.querySelector('.st-input') && document.querySelector('.st-input').focus(); }}>✏ Правка графики здесь</button>
          </div> : null}
        </div>;
      })}
      <div style={{height: '45%'}}/>
    </div>
    {!follow && sel == null ? <button className="st-follow" onClick={playFrom}>▶ Смотреть дальше</button> : null}
  </div>;
}

function Scenes({ctx}) {
  const {S} = ctx, sc = S.scenes || [], order = S.scOrder || sc.map((_, i) => i), drop = new Set(S.scDrop || []);
  const [dr, setDr] = useState(null);
  if (!S.phr.length && !sc.length) return <div className="st-empty">{S.src ? 'Сцены появятся после разбора ролика' : 'Загрузи видео'}</div>;
  if (sc.length < 2) return <div className="st-pad"><div className="st-note">В ролике одна сцена: кадр нигде резко не меняется, резать нечего.</div>{sc[0] && sc[0].thumb ? <img className="st-one" src={sc[0].thumb}/> : null}</div>;
  const kept = order.filter((i) => !drop.has(i));
  const startDrag = (e, k) => { e.preventDefault(); const y0 = e.clientY, H = 84; setDr({k, dy: 0}); const mv = (ev) => setDr({k, dy: ev.clientY - y0}); const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); const to = cl(Math.round(k + (ev.clientY - y0) / H), 0, order.length - 1); setDr(null); if (to != k) ctx.sceneMove(k, to); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); };
  return <div className="st-pad">
    <div className="st-head2"><span>{sc.length} {sc.length < 5 ? 'сцены' : 'сцен'} по сменам кадра · в ролике {kept.length}</span><button className="lime" onClick={() => ctx.exportAll(kept.map((i) => ({r: ctx.segsForRange(S, sc[i].s, sc[i].e), label: 'Сцена ' + (i + 1)})))}>⬇ Скачать все</button></div>
    {order.map((i, k) => {
      const s = sc[i], off = drop.has(i), d = dr && dr.k == k;
      return <div key={i} className={'st-scene' + (off ? ' off' : '') + (d ? ' drag' : '')} style={d ? {transform: `translateY(${dr.dy}px)`, zIndex: 5} : null}>
        <span className="hd" onPointerDown={(e) => startDrag(e, k)} title="Перетащи">⠿</span>
        {s.thumb ? <img src={s.thumb} className={ctx.comp.width > ctx.comp.height ? 'land' : ''}/> : <div className="ph"/>}
        <div className="info"><b>Сцена {i + 1}</b><span>{ctx.fmt(s.s)}–{ctx.fmt(s.e)} · {(s.e - s.s).toFixed(1)} с</span><i>{s.label}</i></div>
        <div className="btns">
          <button onClick={() => ctx.previewScene(i)} title="Смотреть">▶</button>
          <button onClick={() => ctx.exportScene(i)} title="Скачать">⬇</button>
          <button onClick={() => ctx.sceneDrop(i)} title={off ? 'Вернуть' : 'Убрать из ролика'}>{off ? '↩' : '✕'}</button>
          <span className="ud"><button disabled={k == 0} onClick={() => ctx.sceneMove(k, k - 1)}>↑</button><button disabled={k == order.length - 1} onClick={() => ctx.sceneMove(k, k + 1)}>↓</button></span>
        </div>
      </div>;
    })}
  </div>;
}

function Reels({ctx}) {
  const {S} = ctx;
  if (!S.phr.length) return <div className="st-empty">{S.src ? 'Подожди разбора речи' : 'Загрузи видео'}</div>;
  if (!S.reels) return <div className="st-pad"><div className="st-note">ИИ разделит ролик на 3 законченных по смыслу ролика. Каждый можно посмотреть и скачать отдельно.</div><button className="st-big" onClick={() => ctx.doFn(3)}>Разбить на 3 ролика</button></div>;
  const P = new Map(S.phr.map((p) => [p.id, p]));
  const list = S.reels.map((ids, k) => ({k, r: ctx.segsFor(S, ids), first: (P.get([...ids].sort((a, b) => (P.get(a) || {}).s - (P.get(b) || {}).s)[0]) || {}).text || ''}));
  return <div className="st-pad">
    <div className="st-head2"><span>3 ролика из этого видео</span><button className="lime" onClick={() => ctx.exportAll(list.map((x) => ({r: x.r, label: 'Ролик ' + (x.k + 1)})))}>⬇ Скачать все</button></div>
    {list.map((x) => <div key={x.k} className={'st-reel' + (ctx.preview && ctx.preview.label == 'Ролик ' + (x.k + 1) ? ' on' : '')}>
      <div className="n">{x.k + 1}</div>
      <div className="info"><b>Ролик {x.k + 1} · {ctx.fmt(x.r.outDur)}</b><i>«{x.first.slice(0, 60)}»</i></div>
      <div className="btns"><button onClick={() => ctx.previewReel(x.k)}>▶ Смотреть</button><button onClick={() => ctx.exportReel(x.k)}>⬇ Скачать</button></div>
    </div>)}
    <button className="st-ghost" onClick={() => ctx.doFn(3)}>Разбить заново</button>
  </div>;
}

function Subs({ctx}) {
  const {S} = ctx, land = ctx.comp.width > ctx.comp.height, pos = S.subPos != null ? S.subPos : (land ? 0.8 : 0.72);
  const set = (k, v) => ctx.update((s) => { s[k] = v; }, false);
  return <div className="st-pad">
    <div className="st-note">Стиль сразу виден в плеере. Положение и размер меняй ползунками.</div>
    <div className="st-grid">{Object.entries(ctx.SUBS).map(([k, n]) => <button key={k} className={S.subStyle == k ? 'on' : ''} onClick={() => set('subStyle', k)}>{n}</button>)}</div>
    <label className="st-sl"><span>Положение: {pos < 0.35 ? 'вверху' : pos < 0.62 ? 'по центру' : 'внизу'}</span><input type="range" min="0.08" max="0.9" step="0.01" value={pos} onChange={(e) => set('subPos', +e.target.value)}/></label>
    <label className="st-sl"><span>Размер: {Math.round((S.subSize || 1) * 100)}%</span><input type="range" min="0.6" max="1.6" step="0.05" value={S.subSize || 1} onChange={(e) => set('subSize', +e.target.value)}/></label>
  </div>;
}

function Pauses({ctx}) {
  const {S} = ctx;
  if (!S.phr.length) return <div className="st-empty">{S.src ? 'Подожди разбора речи' : 'Загрузи видео'}</div>;
  const pz = ctx.pausesOf(S), sum = pz.reduce((a, p) => a + p.e - p.s, 0);
  return <div className="st-pad">
    <div className="st-stat"><b>{pz.length}</b><span>пауз в речи длиннее 0,45 с</span></div>
    <div className="st-stat"><b>{sum.toFixed(1)} с</b><span>общая длина тишины</span></div>
    <button className={'st-big' + (S.removePauses ? ' off' : '')} onClick={() => ctx.setPauses(!S.removePauses)}>{S.removePauses ? '↩ Вернуть паузы' : '✂ Вырезать паузы'}</button>
    <div className="st-note">Смех и важные паузы, которые нашёл Gemini, не трогаются.</div>
  </div>;
}

function Short({ctx}) {
  const {S, R} = ctx, max = Math.max(5, Math.floor(R.outDur));
  const [sec, setSec] = useState(Math.min(30, max));
  if (!S.phr.length) return <div className="st-empty">{S.src ? 'Подожди разбора речи' : 'Загрузи видео'}</div>;
  return <div className="st-pad">
    <div className="st-stat"><b>{ctx.fmt(R.outDur)}</b><span>сейчас длина ролика</span></div>
    <label className="st-sl"><span>Сделать: {sec} с</span><input type="range" min="5" max={max} step="1" value={Math.min(sec, max)} onChange={(e) => setSec(+e.target.value)}/></label>
    <button className="st-big" onClick={() => ctx.doFn(2, sec, 'Сократи до ' + sec + ' секунд')}>Сократить до {sec} с</button>
    {(S.drop || []).length ? <button className="st-ghost" onClick={() => ctx.update((s) => { s.drop = []; })}>Вернуть все вырезанные фразы ({S.drop.length})</button> : null}
    <div className="st-note">ИИ оставит главное по смыслу. Любую фразу можно вернуть во вкладке «Фразы».</div>
  </div>;
}

function Gfx({ctx}) {
  const {S} = ctx;
  const imgs = useMemo(() => ctx.gfx.map((x) => { try { return x.img.toDataURL(); } catch (e) { return null; } }), [ctx.gfx]);
  if (!S.overlay) return <div className="st-empty">{S.src ? 'Графика появится, когда Claude её нарисует' : 'Загрузи видео'}</div>;
  return <div className="st-pad">
    <div className="st-head2"><span>Элементов графики: {ctx.gfx.length}</span><button onClick={ctx.checkDesign}>Проверить дизайн</button></div>
    <div className="st-grid">{(ctx.styles || []).map((st) => <button key={st.id} className={S.styleId == st.id ? 'on' : ''} onClick={() => ctx.analyze(S.file, S.src, S.dur, st.id)}>{S.styleId == st.id ? '↻ ' : ''}{st.name}</button>)}</div>
    {ctx.gfx.map((x, i) => <div key={i} className="st-gel" onClick={() => ctx.seek(ctx.R.mapOut(x.t))}>
      <span className="tm">{ctx.fmt(ctx.R.mapOut(x.t))}</span>{imgs[i] ? <img src={imgs[i]}/> : null}<span className="tx"><b>{x.kind}</b> {x.kind == 'текст' ? '«' + x.label + '»' : ''}</span>
    </div>)}
    <div className="st-note">Правку графики говори голосом или пиши внизу: «плашку в начале сделай синей».</div>
  </div>;
}

// ===== лента сцен вместо полосы проигрывания: живая раскладка, нажатие = переход, перетаскивание = новый порядок =====
function ScanStrip({proc}) {
  const ref = useRef(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const cv = ref.current, P = proc.current; if (!cv || !P) return;
      const d = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width != W * d) { cv.width = W * d; cv.height = H * d; }
      const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
      const dur = P.dur || 1, fr = P.frames || [], hx = W * Math.min(1, (P.scanT || 0) / dur);
      g.save(); g.beginPath(); g.roundRect(0, 0, W, H, 10); g.clip();
      g.fillStyle = '#1a1a22'; g.fillRect(0, 0, W, H);
      fr.forEach((f, i) => { const x0 = W * (i === 0 ? 0 : (fr[i - 1].t + f.t) / 2) / dur, x1 = W * (i === fr.length - 1 ? f.t + 0.5 : (f.t + fr[i + 1].t) / 2) / dur; if (x0 > hx) return; const fw = Math.max(1, Math.min(x1, hx) - x0); try { const iw = f.img.width, ih = f.img.height, sc = Math.max(fw / iw, H / ih); g.save(); g.beginPath(); g.rect(x0, 0, fw, H); g.clip(); g.drawImage(f.img, x0 + (fw - iw * sc) / 2, (H - ih * sc) / 2, iw * sc, ih * sc); g.restore(); } catch (e) {} });
      (P.cuts || []).forEach((t) => { const x = W * t / dur; if (x > hx) return; g.fillStyle = '#C6FF3D'; g.fillRect(x - 1.5, 0, 3, H); });
      g.restore();
      g.fillStyle = '#fff'; g.fillRect(hx - 1, 0, 2, H);
    };
    raf = requestAnimationFrame(draw); return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="st-scan"/>;
}
function SceneStrip({ctx, pc}) {
  const {S, R} = ctx, sc = S.scenes || [], order = S.scOrder || sc.map((_, i) => i);
  const box = useRef(null), [drag, setDrag] = useState(null), [born, setBorn] = useState(0), [focus, setFocus] = useState(null), lastTap = useRef({k: -1, t: 0}), [edge, setEdge] = useState(null), tapDown = useRef(null);
  useEffect(() => { if (sc.length) { setBorn(0); const t = setTimeout(() => setBorn(1), 60); return () => clearTimeout(t); } }, [sc.length, S.src]);
  useEffect(() => { setFocus(null); }, [S.src]);
  // во время обрезки показываем кадр на краю, который тянут
  const fs = focus != null ? sc[focus] : null;
  useEffect(() => { if (!edge || !fs || !R.mapOut) return; const o = R.mapOut(edge == 's' ? fs.s + 0.01 : fs.e - 0.04); if (o != null) ctx.seek(o); }, [edge, fs && fs.s, fs && fs.e]);
  if (!sc.length) return <div className="st-strip"><div className="st-striplab">Раскладываю на сцены…</div><ScanStrip proc={ctx.proc}/></div>;
  const W = box.current ? box.current.clientWidth : 300;
  const dbl = (key) => { const now = performance.now(), l = lastTap.current, hit = l.k === key && now - l.t < 330; lastTap.current = hit ? {k: -1, t: 0} : {k: key, t: now}; return hit; };

  // ===== крупный вид одной сцены: обрезка левого и правого края в пределах сцены =====
  if (fs) {
    const s0 = fs.s0 != null ? fs.s0 : fs.s, e0 = fs.e0 != null ? fs.e0 : fs.e, L = e0 - s0 || 1;
    const X = (t) => (t - s0) / L * W, fr = fs.frames && fs.frames.length ? fs.frames : [fs.thumb];
    const n = Math.max(1, Math.min(fr.length, Math.round(W / 30))), pics = Array.from({length: n}, (_, q) => fr[Math.floor((q + 0.5) * fr.length / n)]);
    const src = ctx.mapSrc(R.segs || [], ctx.T), inScene = src >= fs.s - 0.01 && src <= fs.e + 0.01;
    const grab = (e, which) => {
      e.stopPropagation(); e.preventDefault(); tapDown.current = null; const r = box.current.getBoundingClientRect();
      ctx.update(() => {}, true); setEdge(which); const p = ctx.player.current; if (p) p.pause();
      const mv = (ev) => { ev.preventDefault(); const t = s0 + Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * L;
        ctx.update((st) => { const c = {...st.scenes[focus]}; if (c.s0 == null) { c.s0 = c.s; c.e0 = c.e; } if (which == 's') c.s = Math.max(c.s0, Math.min(c.e - 0.3, t)); else c.e = Math.min(c.e0, Math.max(c.s + 0.3, t)); st.scenes = st.scenes.slice(); st.scenes[focus] = c; }, false); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); setEdge(null); };
      window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    };
    const tap = (e) => { const d0 = tapDown.current; tapDown.current = null; if (!d0 || Math.abs(e.clientX - d0.x) > 8) return; if (dbl('focus')) { setFocus(null); return; } const r = box.current.getBoundingClientRect(), t = s0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * L, o = R.mapOut && R.mapOut(Math.max(fs.s, Math.min(fs.e - 0.04, t))); if (o != null) ctx.seek(o); };
    return <div className="st-strip">
      <div className="st-striplab">Сцена {focus + 1} · {(fs.e - fs.s).toFixed(1)} с из {L.toFixed(1)} · тяни края, чтобы обрезать · два нажатия: назад</div>
      <div className="st-blocks st-focus" ref={box} onPointerDown={(e) => { tapDown.current = {x: e.clientX}; }} onPointerUp={tap}>
        <div className="st-fstrip">{pics.map((u, q) => u ? <img key={q} src={u} draggable={false}/> : null)}</div>
        <div className="st-shade" style={{left: 0, width: X(fs.s)}}/>
        <div className="st-shade" style={{left: X(fs.e), right: 0}}/>
        <div className="st-frame" style={{left: X(fs.s), width: X(fs.e) - X(fs.s)}}/>
        <div className={'st-hdl l' + (edge == 's' ? ' on' : '')} style={{left: X(fs.s)}} onPointerDown={(e) => grab(e, 's')} onPointerUp={(e) => e.stopPropagation()}><i/></div>
        <div className={'st-hdl r' + (edge == 'e' ? ' on' : '')} style={{left: X(fs.e)}} onPointerDown={(e) => grab(e, 'e')} onPointerUp={(e) => e.stopPropagation()}><i/></div>
        {inScene && !edge ? <div className="st-head" style={{left: X(src)}}/> : null}
      </div>
    </div>;
  }

  const tot = order.reduce((a, i) => a + (sc[i].e - sc[i].s), 0) || 1, gap = born ? 6 : 0;
  const avail = W - gap * (order.length - 1);
  let x = 0; const pos = order.map((i) => { const w = avail * (sc[i].e - sc[i].s) / tot, p = {i, x, w}; x += w + gap; return p; });
  // где были разрезы до разъезда (для лезвий)
  let x2 = 0; const cutsX = order.slice(0, -1).map((i) => { x2 += W * (sc[i].e - sc[i].s) / tot; return x2; });
  const play = R.outDur ? ctx.T / R.outDur : 0;
  let target = drag ? drag.k : -1, shifted = pos;
  if (drag) {
    const cx = pos[drag.k].x + pos[drag.k].w / 2 + drag.dx;
    target = Math.max(0, Math.min(order.length - 1, pos.filter((p, k) => k != drag.k && cx > p.x + p.w / 2).length));
    const o2 = order.slice(); const [m] = o2.splice(drag.k, 1); o2.splice(target, 0, m);
    let xx = 0; const mp = new Map(); o2.forEach((i) => { const w = avail * (sc[i].e - sc[i].s) / tot; mp.set(i, xx); xx += w + gap; });
    shifted = pos.map((p) => ({...p, x: mp.get(p.i)}));
  }
  const down = (e, k) => {
    const x0 = e.clientX; let moved = false;
    const mv = (ev) => { const dx = ev.clientX - x0; if (!moved && Math.abs(dx) > 6) moved = true; if (moved) { ev.preventDefault(); setDrag({k, dx}); } };
    const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (!moved) { setDrag(null); if (dbl('b' + order[k])) { setFocus(order[k]); return; } const r = box.current.getBoundingClientRect(), f = (ev.clientX - r.left) / r.width; ctx.seek(Math.max(0, Math.min(1, f)) * R.outDur); return; }
      setDrag((d) => { if (d) { const cx = pos[d.k].x + pos[d.k].w / 2 + d.dx; const t = Math.max(0, Math.min(order.length - 1, pos.filter((p, kk) => kk != d.k && cx > p.x + p.w / 2).length)); if (t != d.k) setTimeout(() => ctx.sceneMove(d.k, t), 0); } return null; }); };
    window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  return <div className="st-strip">
    <div className="st-striplab">{sc.length == 1 ? 'Одна сцена: смен кадра нет · два нажатия: обрезать' : sc.length + (sc.length < 5 ? ' сцены' : ' сцен') + ' · перетаскивай · два нажатия: обрезать'}</div>
    <div className={'st-blocks' + (born ? ' born' : '')} ref={box}>
      {shifted.map((p, k) => { const s = sc[p.i], isD = drag && drag.k == k, n = Math.max(1, Math.min(s.frames ? s.frames.length : 1, Math.round(p.w / 34)));
        const fr = s.frames && s.frames.length ? Array.from({length: n}, (_, q) => s.frames[Math.floor((q + 0.5) * s.frames.length / n)]) : [s.thumb];
        return <div key={p.i} className={'st-blk' + (isD ? ' drag' : '')} onPointerDown={(e) => down(e, k)}
          style={{width: p.w, '--d': (k * 0.09 + 0.12) + 's', transform: `translateX(${isD ? pos[k].x + drag.dx : p.x}px)${isD ? ' translateY(-10px) scale(1.06)' : ''}`, transition: isD ? 'none' : 'transform .5s cubic-bezier(.2,1.5,.4,1) var(--td,0s), width .35s'}}>
          <div className="st-blkin">{fr.map((u, q) => u ? <img key={q} src={u} draggable={false}/> : null)}</div>
          <b>{p.i + 1}</b>
        </div>; })}
      {born ? cutsX.map((cx, q) => <div key={'bl' + q + S.src} className="st-blade" style={{left: cx, '--d': (q * 0.09) + 's'}}/>) : null}
      {!drag ? <div className="st-head" style={{left: Math.min(1, play) * 100 + '%'}}/> : null}
    </div>
  </div>;
}

// ===== экран анимаций событий из прежнего интерфейса («10 функций»): появляется на событие и на время экспорта =====
// proc: режим правой колонки ПК — только процессы (ИИ-монтаж, экспорт), без анимаций событий и без своей подписи
function FxStage({ctx, onActive, proc}) {
  const ref = useRef(null), st = useRef({t0: 0}), [on, setOn] = useState(false), tm = useRef(0);
  // ИИ-монтаж показывает AiViz (настоящие данные конвейера); здесь только экспорт и события
  const exporting = ctx.busy && ctx.busy.k == 'export';
  // экран отъезжает (0,45 с), идёт анимация, потом видео возвращается на весь экран
  // длина = пока идёт само действие, без паузы в конце (время сцен в долях её шкалы)
  const END = {load: 1.45, dup: 0.8, undo: 0.62, cmd: 1.05};
  // событие, случившееся до появления этого экрана (например, загрузка видео до переключения ПК/Телефон), не проигрывается заново
  const fx0 = useRef(ctx.fx && ctx.fx.key);
  useEffect(() => { if (proc || !ctx.fx || !END[ctx.fx.name] || ctx.fx.key === fx0.current) return; st.current.t0 = performance.now() + (ctx.fx.name == 'load' ? 0 : 450); st.current.end = END[ctx.fx.name]; setOn(true); clearTimeout(tm.current); tm.current = setTimeout(() => setOn(false), (ctx.fx.name == 'load' ? 0 : 450) + END[ctx.fx.name] * 1.55 * 1000); return () => clearTimeout(tm.current); }, [ctx.fx && ctx.fx.key]);
  const active = on || exporting;
  useEffect(() => { onActive && onActive(active); if (active && st.current.kick) st.current.kick(); }, [active]);
  st.current.fx = ctx.fx; st.current.busy = ctx.busy; st.current.mode = exporting ? (ctx.busy.k == 'ai' ? 'ai' : 'export') : on ? 'ev' : null;
  if (exporting && ctx.busy.k == 'export' && !st.current.ximgs) st.current.ximgs = ctx.exportImgs ? ctx.exportImgs() : []; if (!exporting) st.current.ximgs = null;
  st.current.xframe = ctx.exportFrame;
  useEffect(() => {
    let raf = 0;
    // без анимации цикл не крутится каждый кадр: проверка раз в 200 мс
    const loop = (now) => { const cv = ref.current, F = st.current; if (!cv || !F.mode) { raf = 0; setTimeout(() => { if (!raf) raf = requestAnimationFrame(loop); }, 200); return; } raf = requestAnimationFrame(loop);
      const d = Math.min(2.5, window.devicePixelRatio || 1), W = cv.clientWidth || 300, H = cv.clientHeight || 400; if (cv.width != Math.round(W * d) || cv.height != Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
      const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); const sc = d * Math.min(W / 300, H / 400); g.setTransform(sc, 0, 0, sc, (W * d - 300 * sc) / 2, (H * d - 400 * sc) / 2);
      const vid = document.querySelector('.st-player video') || document.querySelector('.st-player canvas[class*="remotion"]'), abs = now / 1000;
      if (vid && vid.tagName == 'CANVAS') { vid.naturalWidth = vid.width; vid.naturalHeight = vid.height; }
      if (F.mode == 'ev' && F.fx) drawDemo(g, F.fx.name, Math.max(0, Math.min(F.end || 2.4, (now - F.t0) / 1000 / 1.55)), F.fx.data, abs, vid);
      else if (F.mode == 'ai' && F.busy) { const B = F.busy; if (F.aiFx != B.fx) { F.aiFx = B.fx; F.aiT0 = now; } const tt = ((now - F.aiT0) / 1000 / 1.55) % 1.9; drawDemo(g, B.fx || 'speech', tt, B.fxd || {}, abs, vid); }
      else if (F.mode == 'export') { if (!F.lastCur || now - F.lastCur > 500) { F.lastCur = now; F.cur = F.xframe ? F.xframe(F.busy ? F.busy.p : 0) : null; } drawDemo(g, 'export', 0, {prog: F.busy ? F.busy.p : 0, lab: '', imgs: F.ximgs || [], cur: F.cur}, abs, vid); } };
    st.current.kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop); return () => { cancelAnimationFrame(raf); raf = -1; };
  }, []);
  return <div className={'st-stage' + (active ? ' on' : '')} style={active ? null : {display: 'none'}} onClick={() => { if (on) { clearTimeout(tm.current); setOn(false); } }}>
    <canvas ref={ref}/>
    {exporting && !proc ? <div className="st-fxcap"><b>{ctx.busy.t}</b><span>{ctx.busy.s}{ctx.busy.k == 'ai' ? ' · ' + Math.round((ctx.busy.p || 0) * 100) + '%' : ''}</span></div> : null}
  </div>;
}

// кадры внутри куска: перерисовываются только если сменились сами кадры (не на каждом шаге бегунка)
const Thumbs = React.memo(function Thumbs({urls}) { return <div className="st-blkin">{urls.split('|').map((u, q) => u ? <img key={q} src={u} draggable={false}/> : <i key={q} className="st-ph"/>)}</div>; });
// ===== простой режим: лента кусков. Работает сразу, кадры и склейки подтягиваются по ходу поиска =====
// ПК-вид на телефоне, который держат вертикально: весь интерфейс повёрнут на 90°, координаты пальца пересчитываются
let ROT = false;
const PX = (e) => ROT ? e.clientY : e.clientX, PY = (e) => ROT ? -e.clientX : e.clientY, RL = (r) => ROT ? r.top : r.left, RW = (r) => ROT ? r.height : r.width;
const ACCS = ['#C6FF3D', '#3D8BFF', '#FFA6CE', '#FF9F1C', '#9B7BFF', '#8FE8D8'];
const keyOf = (p) => (p.v || 0) + ':' + (+p.s0).toFixed(3);
function MinStrip({ctx, sel, setSel, leaving, onPull, onFocus, collapseRef, zoomRef}) {
  const {S, R} = ctx, a = S.scenes || [];
  // бегунок ленты двигается напрямую по кадрам плеера, без перерисовки всего экрана
  const headRef = useRef(null), geo = useRef({});
  useEffect(() => { let p = null, h = null; const att = () => { const q = ctx.player.current; if (q === p) return; if (p && h) p.removeEventListener('frameupdate', h); p = q; if (!p || !p.addEventListener) return;
      h = (e) => { const el = headRef.current, g = geo.current; if (!el) return; const pa = ctx.pieceAt(e.detail.frame / ctx.FPS); if (!pa) return;
        if (g.focus) { const on = pa.k == g.focus.sel && !g.focus.edge; el.style.display = on ? '' : 'none'; if (on) el.style.left = g.focus.X(pa.t) + 'px'; }
        else if (g.pos && g.pos[pa.k] && g.a[pa.k]) { const q2 = g.a[pa.k]; el.style.left = (g.pos[pa.k].x + g.pos[pa.k].w * (pa.t - q2.s) / Math.max(0.01, q2.e - q2.s)) + 'px'; } };
      p.addEventListener('frameupdate', h); };
    att(); const id = setInterval(att, 500); return () => { clearInterval(id); if (p && h) p.removeEventListener('frameupdate', h); }; }, []);
  const box = useRef(null), [drag, setDrag] = useState(null), [, tick] = useState(0), lastTap = useRef({k: -1, x: 0, t: 0}), pend = useRef(0), [W, setW] = useState(300), [focus, setFocus] = useState(false), [edge, setEdge] = useState(null), fy0 = useRef(null);
  useEffect(() => { if (sel == null) setFocus(false); }, [sel]);
  useEffect(() => { onFocus && onFocus(!!(focus && sel != null)); }, [focus, sel]);
  if (collapseRef) collapseRef.current = () => setFocus(false);
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth || 300)); ro.observe(el); return () => ro.disconnect(); }, []);
  // пока ищутся кадры, лента обновляется
  useEffect(() => { const id = setInterval(() => { const P = ctx.procs.current || {}; if (Object.values(P).some((x) => x && x.scanning)) tick((n) => n + 1); }, 250); return () => clearInterval(id); }, []);
  // приближение ленты (щипок двумя пальцами, колесо мыши) и прокрутка полоской сверху
  const [zoom, setZoom] = useState(1), [scr, setScr] = useState(0), scrRef = useRef(0), zRef = useRef(1), pts = useRef(new Map()), pinch = useRef(null), userScroll = useRef(0), sbTap = useRef(0);
  const CW = W * zoom, maxScr = Math.max(0, CW - W), scroll = Math.max(0, Math.min(maxScr, scr)); scrRef.current = scroll; zRef.current = zoom;
  const zoomAt = (z2, ax) => { const z1 = zRef.current; z2 = Math.max(1, Math.min(40, z2)); const ns = (ax + scrRef.current) * (z2 / z1) - ax; setZoom(z2); setScr(Math.max(0, Math.min(W * z2 - W, ns))); userScroll.current = performance.now(); };
  if (zoomRef) zoomRef.current = {z: () => zRef.current, at: zoomAt, ax: (cx) => { const r = box.current ? box.current.getBoundingClientRect() : null; return r ? cx - RL(r) : 0; }};
  // блоки: куски одной группы (склеены из разных мест) стоят вплотную и двигаются вместе
  const uid = []; a.forEach((p, k) => { uid.push(k == 0 ? 0 : uid[k - 1] + (p.g && a[k - 1].g == p.g ? 0 : 1)); }); const nU = a.length ? uid[uid.length - 1] + 1 : 0;
  const uRange = (k) => { let i0 = k, i1 = k; while (i0 > 0 && uid[i0 - 1] == uid[k]) i0--; while (i1 < a.length - 1 && uid[i1 + 1] == uid[k]) i1++; return [i0, i1]; };
  const gapAfter = (k) => (k < a.length - 1 && uid[k + 1] == uid[k] ? 0 : 4);
  const gap = 4, n = a.length, tot = a.reduce((x, p) => x + (p.e - p.s), 0) || 1, avail = Math.max(10, CW - gap * Math.max(0, nU - 1));
  let raw = a.map((p) => Math.max(10, avail * (p.e - p.s) / tot)); const sum = raw.reduce((x, y) => x + y, 0); raw = raw.map((w) => w * avail / sum);
  let x = 0; const pos = a.map((p, k) => { const r = {k, x, w: raw[k]}; x += raw[k] + gapAfter(k); return r; });
  const outO = []; { let o = 0; a.forEach((p) => { outO.push(o); o += p.e - p.s; }); }
  let shifted = pos;
  // перетаскивание целого блока: куда встанет и как сдвинутся остальные
  const units = []; a.forEach((_, k) => { if (k == 0 || uid[k] != uid[k - 1]) units.push([k, k]); else units[units.length - 1][1] = k; });
  const uMid = (u) => (pos[u[0]].x + pos[u[1]].x + pos[u[1]].w) / 2;
  const dragTo = (d) => { const du = uid[d.k], cx = uMid(units[du]) + d.dx; return units.filter((u, i) => i != du && cx > uMid(u)).length; };
  if (drag) { const du = uid[drag.k], to = dragTo(drag), o2 = units.map((_, i) => i); const [m] = o2.splice(du, 1); o2.splice(to, 0, m); let xx = 0; const mp = {}; o2.forEach((ui) => { const u = units[ui]; for (let k = u[0]; k <= u[1]; k++) { mp[k] = xx; xx += raw[k]; } xx += gap; }); shifted = pos.map((p) => ({...p, x: mp[p.k]})); }
  const frameAt = (v, t, step) => { const P = (ctx.procs.current || {})[v]; if (!P || !P.frames.length) return null; let best = null, bd = 1e9; for (const f of P.frames) { const d = Math.abs(f.t - t); if (d < bd) { bd = d; best = f; } } if (!best || bd > Math.max(0.9, step)) return null; if (!best.url) try { best.url = best.img.toDataURL('image/jpeg', 0.6); } catch (e) {} return best.url; };
  geo.current = {pos, a, focus: null};
  const play = ctx.T; let px = 0; { const pa = ctx.pieceAt(play); if (pa) px = pos[pa.k].x + pos[pa.k].w * (pa.t - a[pa.k].s) / Math.max(0.01, a[pa.k].e - a[pa.k].s); }
  const seekPiece = (k, t) => ctx.seek(outO[k] + Math.max(0, Math.min(a[k].e - a[k].s - 0.04, t - a[k].s)));
  const down = (e, k) => {
    if (e.button > 0) return; const x0 = PX(e), y0 = PY(e); let moved = false, ly = y0;
    const mv = (ev) => { if (pinch.current || window.__pinch) { moved = true; pinch.current = 1; setDrag(null); return; } const dx = PX(ev) - x0; ly = PY(ev); if (!moved && Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(ly - y0)) moved = true; if (moved) { ev.preventDefault(); setDrag({k, dx}); } };
    const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (pinch.current) { pinch.current = null; setDrag(null); return; }
      if (moved) { setDrag((d) => { if (d) { const to = dragTo(d); if (to != uid[d.k]) setTimeout(() => { ctx.moveUnit(d.k, to); setSel(null); }, 0); } return null; }); return; }
      if (ly - y0 < -28) { clearTimeout(pend.current); setSel(k); setFocus(true); return; } // свайп вверх: развернуть кусок
      if (Math.abs(ly - y0) > 28) return;
      tapAt(PX(ev), k);
    };
    window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  // нажатие по ленте (в том числе по ручке без сдвига)
  const tapAt = (cx, k) => {
      const r = box.current.getBoundingClientRect(), lx = cx - RL(r) + scrRef.current; if (k == null) { k = pos.findIndex((P) => lx >= P.x - gap && lx <= P.x + P.w + gap); if (k < 0) return; }
      const P = pos[k], p = a[k], t = p.s + Math.max(0, Math.min(1, (lx - P.x) / P.w)) * (p.e - p.s);
      const now = performance.now(), L = lastTap.current, dbl = now - L.t < 340 && Math.abs(lx - L.x) < 30;
      lastTap.current = dbl ? {k: -1, x: 0, t: 0} : {k, x: lx, t: now};
      if (dbl) { clearTimeout(pend.current);
        // два нажатия: у стыка двух кусков одной сцены склеить, иначе разрезать здесь
        const any = getPref('joinAny', false), L0 = lx - P.x < 18 && k > 0, R0 = P.x + P.w - lx < 18 && k < n - 1;
        // стык внутри группы: разъединить
        if ((L0 && uid[k - 1] == uid[k]) || (R0 && uid[k + 1] == uid[k])) { ctx.ungroupAt(L0 && uid[k - 1] == uid[k] ? k - 1 : k); return; }
        const nearL = L0 && (ctx.joinable(a[k - 1], a[k]) || any), nearR = R0 && (ctx.joinable(a[k], a[k + 1]) || any);
        if (nearL || nearR) { const j = nearL ? k - 1 : k; ctx.joinAt(j); setSel(null); return; }
        if ((lx - P.x < 18 && k > 0) || (P.x + P.w - lx < 18 && k < n - 1)) { const B2 = lx - P.x < 18 ? a[k - 1] : a[k + 1]; ctx.toast((B2.v || 0) != (p.v || 0) || B2.sc == p.sc || getPref('joinAny', false) ? tr('Эти куски не идут подряд в видео: склеить нельзя', 'These pieces are not consecutive: can\'t join') : tr('Разные сцены: включи склейку сцен в настройках', 'Different scenes: enable joining in settings')); return; }
        if (!ctx.cutAt(k, t)) ctx.toast(tr('Слишком близко к краю куска', 'Too close to the edge'));
        return; }
      seekPiece(k, t);
      setSel(sel !== k ? k : null);
  };
  // обрезка краёв выделенного куска
  const trim = (e, k, side) => {
    e.stopPropagation(); e.preventDefault(); const p = a[k], x0 = PX(e), pps = pos[k].w / Math.max(0.01, p.e - p.s); let first = true, moved = false;
    const mv = (ev) => { ev.preventDefault(); if (!moved && Math.abs(PX(ev) - x0) < 4) return; if (!moved) { moved = true; const pl = ctx.player.current; if (pl) pl.pause(); } const dt = (PX(ev) - x0) / pps; let s2 = p.s, e2 = p.e;
      if (side == 's') s2 = Math.max(p.s0, Math.min(p.e - 0.3, p.s + dt)); else e2 = Math.min(p.e0, Math.max(p.s + 0.3, p.e + dt));
      ctx.trimPiece(k, s2, e2, first); first = false; let o = 0; for (let i = 0; i < k; i++) o += a[i].e - a[i].s; ctx.seek(o + (side == 's' ? 0 : e2 - s2 - 0.04)); };
    const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); if (!moved && ev.type == 'pointerup') tapAt(PX(ev), null); };
    window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  // эффекты: где резали, склеивали, что добавили
  const fx = ctx.stripFx, fxEls = [];
  if (fx && !drag) {
    if (fx.type == 'cut' || fx.type == 'auto') fx.items.forEach((it, q) => { const k = a.findIndex((p) => (p.v || 0) == it.v && Math.abs(p.s - it.t) < 0.01); if (k > 0) fxEls.push(<div key={fx.key + 'b' + q} className="st-blade" style={{left: pos[k].x - gap / 2, '--d': (q * 0.07) + 's'}}/>); });
    if (fx.type == 'join') fx.items.forEach((it, q) => { const k = a.findIndex((p) => (p.v || 0) == it.v && it.t > p.s && it.t < p.e); if (k >= 0) fxEls.push(<div key={fx.key + 'j' + q} className="st-seam" style={{left: pos[k].x + pos[k].w * (it.t - a[k].s) / (a[k].e - a[k].s)}}/>); });
  }
  useEffect(() => { if (zoom <= 1.01 || performance.now() - userScroll.current < 1500) return; if (px < scroll + 12 || px > scroll + W - 12) setScr(Math.max(0, Math.min(maxScr, px - W * 0.3))); }, [Math.round(px)]);
  useEffect(() => { setZoom(1); setScr(0); }, [S.src]);
  // новые куски (после разреза, найденных склеек, добавления) влетают из кадра в ленту
  const seen = useRef(null), [fresh, setFresh] = useState({});
  useEffect(() => { const ks = a.map(keyOf); if (seen.current) { const nw = ks.filter((x) => !seen.current.has(x)); if (nw.length) { const m = {}; nw.forEach((x, i) => { m[x] = i; }); setFresh(m); setTimeout(() => setFresh({}), 900); } } seen.current = new Set(ks); }, [a.map(keyOf).join('|')]);
  const scanning = Object.values(ctx.procs.current || {}).some((x) => x && x.scanning && !x.noCuts);
  const heads = [];
  a.forEach((p, k) => { const P = (ctx.procs.current || {})[p.v || 0]; if (P && P.scanning && !P.noCuts && P.scanT >= p.s && P.scanT <= p.e) heads.push(<div key={'sh' + k} className="st-scanhead" style={{left: pos[k].x + pos[k].w * (P.scanT - p.s) / Math.max(0.01, p.e - p.s)}}/>); });
  const nW = (n) => tr(n == 1 ? 'кусок' : n < 5 ? 'куска' : 'кусков', n == 1 ? 'piece' : 'pieces');
  const hint = !ctx.hints ? '' : sel != null && a[sel] ? tr(`Кусок ${sel + 1} · ${(a[sel].e - a[sel].s).toFixed(1)} с`, `Piece ${sel + 1} · ${(a[sel].e - a[sel].s).toFixed(1)} s`) : `${nU} ${nW(nU)} · ` + tr('два нажатия: разрезать или склеить · тяни, чтобы переставить', 'double tap: cut or join · drag to reorder');
  // ===== кусок на всю ширину: обрезка краёв, два нажатия режут, «свернуть» возвращает =====
  if (focus && sel != null && a[sel]) {
    const fs = a[sel], s0 = fs.s0 != null ? fs.s0 : fs.s, e0 = fs.e0 != null ? fs.e0 : fs.e, L = Math.max(0.01, e0 - s0), X = (t) => (t - s0) / L * W;
    const m = Math.max(1, Math.round(W / 30)), step = L / m;
    const pa = ctx.pieceAt(ctx.T), inP = pa && pa.k == sel; geo.current.focus = {sel, X, edge};
    const fgrab = (e, side) => { e.stopPropagation(); e.preventDefault(); const r = box.current.getBoundingClientRect(); let first = true; setEdge(side); const pl = ctx.player.current; if (pl) pl.pause();
      const mv = (ev) => { ev.preventDefault(); const t = s0 + Math.max(0, Math.min(1, (PX(ev) - RL(r)) / RW(r))) * L, cur = ctx.S.scenes[sel]; let s2 = cur.s, e2 = cur.e;
        if (side == 's') s2 = Math.max(s0, Math.min(cur.e - 0.3, t)); else e2 = Math.min(e0, Math.max(cur.s + 0.3, t));
        ctx.trimPiece(sel, s2, e2, first); first = false; ctx.seek(outO[sel] + (side == 's' ? 0 : e2 - s2 - 0.04)); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); setEdge(null); };
      window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); };
    const ftap = (e) => { if (fy0.current != null && PY(e) - fy0.current < -28) { fy0.current = null; setFocus(false); return; } fy0.current = null; const r = box.current.getBoundingClientRect(), lx = PX(e) - RL(r), t = s0 + Math.max(0, Math.min(1, lx / RW(r))) * L, now = performance.now(), Lt = lastTap.current, dbl = now - Lt.t < 340 && Math.abs(lx - Lt.x) < 30;
      lastTap.current = dbl ? {k: -1, x: 0, t: 0} : {k: 'f', x: lx, t: now};
      if (t < fs.s || t > fs.e) return;
      if (dbl) { if (!ctx.cutAt(sel, t)) ctx.toast(tr('Слишком близко к краю куска', 'Too close to the edge')); return; }
      seekPiece(sel, t); };
    return <div className="st-strip">
      <div className="st-striplab fl" onPointerDown={onPull}><button className="st-collapse" onPointerDown={(e) => e.stopPropagation()} onClick={() => setFocus(false)}>⤡ {tr('Свернуть', 'Collapse')}</button>{tr('Кусок', 'Piece')} {sel + 1} · {(fs.e - fs.s).toFixed(1)} / {L.toFixed(1)} {tr('с', 's')}{ctx.hints ? tr(' · тяни края, чтобы обрезать · два нажатия: разрезать', ' · drag edges to trim · double tap: cut') : ''}</div>
      <div className="st-blocks st-focus" ref={box} onPointerDown={(e) => { const y0 = PY(e); fy0.current = y0; const up = (ev) => { window.removeEventListener('pointerup', up); if (PY(ev) - y0 < -28) { fy0.current = null; setFocus(false); } }; window.addEventListener('pointerup', up); }} onPointerUp={ftap}>
        <div className="st-fstrip">{Array.from({length: m}, (_, q) => { const u = frameAt(fs.v || 0, s0 + (q + 0.5) * step, step); return u ? <img key={q} src={u} draggable={false}/> : <i key={q} className="st-ph"/>; })}</div>
        <div className="st-shade" style={{left: 0, width: X(fs.s)}}/>
        <div className="st-shade" style={{left: X(fs.e), right: 0}}/>
        <div className="st-frame" style={{left: X(fs.s), width: X(fs.e) - X(fs.s)}}/>
        <div className={'st-hdl l' + (edge == 's' ? ' on' : '')} style={{left: X(fs.s)}} onPointerDown={(e) => fgrab(e, 's')} onPointerUp={(e) => e.stopPropagation()}><i/></div>
        <div className={'st-hdl r' + (edge == 'e' ? ' on' : '')} style={{left: X(fs.e)}} onPointerDown={(e) => fgrab(e, 'e')} onPointerUp={(e) => e.stopPropagation()}><i/></div>
        <div ref={headRef} className="st-head" style={{left: inP ? X(pa.t) : 0, display: inP && !edge ? '' : 'none'}}/>
        {fx && fx.type == 'cut' && fx.items[0] && fx.items[0].t > s0 && fx.items[0].t < e0 ? <div key={fx.key} className="st-blade" style={{left: X(fx.items[0].t)}}/> : null}
      </div>
    </div>;
  }
  return <div className={'st-strip' + (leaving ? ' leave' : '')}>
    <div className="st-striplab" onPointerDown={onPull}>{hint}{scanning ? <span className="st-scanlab"> · {tr('ищу склейки', 'finding cuts')}</span> : null}</div>
    <div className="st-blocks" ref={box}
      onWheel={(e) => { const r = box.current.getBoundingClientRect(), ax = PX(e) - RL(r); if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomAt(zRef.current * Math.exp(-e.deltaY * 0.0012), ax); else { setScr(Math.max(0, Math.min(maxScr, scrRef.current + e.deltaX))); userScroll.current = performance.now(); } }}
      >
      <div className="st-inner" style={{width: CW, transform: `translateX(${-scroll}px)`}}>
      {shifted.map((P) => { const p = a[P.k], isD = drag && uid[drag.k] == uid[P.k], isS = sel != null && uid[sel] == uid[P.k], len = p.e - p.s, m = Math.max(1, Math.min(300, Math.round(P.w / 30))), step = len / m;
        const isNew = fx && fx.type == 'add' && fx.items.some((it) => it.v == (p.v || 0));
        const fi = fresh[keyOf(p)];
        const gl = P.k > 0 && uid[P.k - 1] == uid[P.k], gr = P.k < n - 1 && uid[P.k + 1] == uid[P.k];
        return <div key={keyOf(p)} className={'st-blk' + (isD ? ' drag' : '') + (isS ? ' sel' : '') + ((p.v || 0) ? ' v2' : '') + (fi != null ? ' fly' : '') + (gl ? ' gl' : '') + (gr ? ' gr' : '')} onPointerDown={(e) => down(e, P.k)}
          style={{'--fd': (fi || 0) * 0.06 + 's', width: P.w, transform: `translateX(${isD ? pos[P.k].x + drag.dx : P.x}px)${isD ? ' translateY(-10px) scale(1.06)' : ''}`, transition: isD ? 'none' : 'transform .45s cubic-bezier(.2,1.45,.4,1), width .35s cubic-bezier(.2,1.2,.4,1)'}}>
          <Thumbs urls={Array.from({length: m}, (_, q) => frameAt(p.v || 0, p.s + (q + 0.5) * step, step) || '').join('|')}/>
          {P.w > 26 && !gl ? <b>{uid[P.k] + 1}</b> : null}
        </div>; })}
      {heads}
      <div ref={headRef} className="st-head" style={{left: px, display: drag ? 'none' : ''}}/>
      </div>
    </div>
    {zoom > 1.01 ? <div className="st-sbar big" onDoubleClick={() => { setZoom(1); setScr(0); }} onPointerDown={(e) => { e.stopPropagation(); const nowT = performance.now(); if (nowT - (sbTap.current || 0) < 320) { sbTap.current = 0; setZoom(1); setScr(0); return; } sbTap.current = nowT;
        // провести пальцем по нижней полосе: лента листается; просто нажать: перейти в это место
        const tr0 = e.currentTarget.getBoundingClientRect(), x0 = PX(e), s0 = scrRef.current; let moved = false; userScroll.current = performance.now();
        const mv = (ev) => { const dx = PX(ev) - x0; if (!moved && Math.abs(dx) > 5) moved = true; if (moved) { setScr(Math.max(0, Math.min(maxScr, s0 + dx * zoom))); userScroll.current = performance.now(); } };
        const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (!moved) { const th = W / zoom; setScr(Math.max(0, Math.min(maxScr, (PX(ev) - RL(tr0) - th / 2) * zoom))); } };
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); }}>
      <i style={{left: (scroll / zoom) + 'px', width: Math.max(18, W / zoom) + 'px'}}/></div> : null}
  </div>;
}

// ===== плеер: держит пропорции видео =====
// титры поверх плеера: двигаются по времени плеера (и при листании пальцем), звуки звучат при проигрывании
function CapLayer({ctx}) {
  const ref = useRef(null), L = useRef(null), tick = useRef(null);
  useEffect(() => { L.current = capLayer(ref.current); tick.current = sfxTicker(); loadTitleFonts().then(() => { if (L.current) { L.current.refit(); L.current.at(ctx.Tref.current); } });
    // размер плеера поменялся (окно ПК, появилась правая колонка): титры заново вписываются в кадр
    const ro = new ResizeObserver(() => { if (L.current) L.current.refit(); }); ro.observe(ref.current);
    return () => { ro.disconnect(); L.current && L.current.destroy(); L.current = null; }; }, []);
  useEffect(() => { const c = ctx.capsRef.current; if (L.current) { L.current.set(c.caps, c.style, {flashes: c.flashes}); L.current.at(ctx.Tref.current); } });
  useEffect(() => { let p = null, h = null; const hook = () => { const np = ctx.player.current; if (np === p) return; if (p && h) p.removeEventListener('frameupdate', h); p = np; if (!p) return;
      h = (e) => { const T = e.detail.frame / ctx.FPS, c = ctx.capsRef.current; if (L.current) L.current.at(T); if (c.sfx.length && tick.current) tick.current(c.sfx, T, p.isPlaying()); }; p.addEventListener('frameupdate', h); };
    hook(); const id = setInterval(hook, 500); const un = () => unlockSfx(); window.addEventListener('pointerdown', un);
    return () => { clearInterval(id); if (p && h) p.removeEventListener('frameupdate', h); window.removeEventListener('pointerdown', un); }; }, []);
  return <div ref={ref} style={{position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2}}/>;
}

// noMic: ПК-раскладка, микрофон живёт в строке под видео; onPlaying: сообщить наружу, играет ли (без своего таймера)
// under/reserve: строка под видео (ПК) и сколько места под неё оставить, чтобы видео вписывалось вместе с ней
function PlayerBox({ctx, maxH, bare, sel, onHide, swipeRef, onCollapse, noMic, onPlaying, under, reserve = 0}) {
  const [playing, setPlaying] = useState(false), tapT = useRef(0), tapTm = useRef(0);
  // играет или нет: спрашиваем сам плеер (события при повторе по кругу теряются)
  useEffect(() => { const id = setInterval(() => { const p = ctx.player.current; setPlaying(!!(p && p.isPlaying())); }, 150); return () => clearInterval(id); }, []);
  useEffect(() => { if (playing && ctx.rec && ctx.micStop) ctx.micStop(); onPlaying && onPlaying(playing); }, [playing]);
  const toggle = () => { const p = ctx.player.current; if (!p) return; if (p.isPlaying()) p.pause(); else p.play(); };
  // свайп по видео: вправо вперёд, влево назад, от текущего места; нажатие без сдвига = пауза/пуск
  const swipe = (e) => {
    const x0 = PX(e), y0 = PY(e), el = e.currentTarget, w = Math.min(el.clientWidth || 300, 900), t0 = ctx.T, dur = ctx.R.outDur || 0;
    // выделен кусок: прокрутка только внутри него (полный свайп = весь кусок)
    const a = ctx.S.scenes || [], pk = sel != null && a[sel] ? sel : null; let lo = 0, hi = dur - 0.05, span = Math.max(3, Math.min(20, dur / 3));
    // верхняя треть экрана: почти покадровая прокрутка (весь экран пальцем = 1,5 с), с точными кадрами
    const ar0 = el.getBoundingClientRect(), fine = (ROT ? (ar0.right - e.clientX) / ar0.width : (e.clientY - ar0.top) / ar0.height) < 0.34; if (fine) span = 1.5;
    if (pk != null) { let o = 0; for (let i = 0; i < pk; i++) o += a[i].e - a[i].s; const L = a[pk].e - a[pk].s; lo = o; hi = o + L - 0.04; span = Math.max(1, L); }
    let mode = null; const p = ctx.player.current, was = p && p.isPlaying();
    let lastY = y0;
    const mv = (ev) => { if (window.__pinch) { mode = 'pinch'; return; } const dx = PX(ev) - x0, dy = PY(ev) - y0; lastY = PY(ev);
      if (!mode && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) { mode = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; if (mode == 'x' && p) p.pause(); }
      if (mode == 'x') { ev.preventDefault(); if (ctx.live && !ctx.live.current) { const rt = document.querySelector('.st.min'); clearTimeout(window.__micBack); if (rt) { rt.classList.remove('st-micin'); rt.classList.add('st-scrubbing'); if (flag('clean')) rt.classList.add('st-cleanscrub'); } } if (ctx.live) ctx.live.current = true; want = Math.max(lo, Math.min(hi, t0 + dx / w * span)); if (!raf) raf = requestAnimationFrame(push); } };
    let want = t0, raf = 0, sent = null;
    // новая перемотка уходит в плеер только когда он закончил прошлую: очередь не копится, под пальцем всегда свежее место
    const busy = () => { const vs = document.querySelectorAll('.st-player video'); for (const v of vs) if (v.seeking) return true; return false; };
    const push = () => { raf = 0; if (sent === want) return; if (busy()) { raf = requestAnimationFrame(push); return; } sent = want; ctx.seek(want); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); if (raf) { cancelAnimationFrame(raf); raf = 0; } if (mode == 'x') { if (ctx.live) ctx.live.current = false; const rt = document.querySelector('.st.min'); if (rt) { rt.classList.remove('st-cleanscrub');
          // микрофон возвращается не сразу: через 1,6 с плавно проявляется за 2,1 с
          clearTimeout(window.__micBack); window.__micBack = setTimeout(() => { rt.classList.remove('st-scrubbing'); rt.classList.add('st-micin'); window.__micBack = setTimeout(() => rt.classList.remove('st-micin'), 2300); }, 1600); }
          ctx.seek(want); }
      if (mode == 'pinch' || window.__pinch) return;
      if (!mode && onCollapse) { onCollapse(); return; }
      if (!mode) { const now = performance.now(); if (ctx.cutHere && now - tapT.current < 300) { tapT.current = 0; clearTimeout(tapTm.current); ctx.cutHere(); } else { tapT.current = now; clearTimeout(tapTm.current); tapTm.current = setTimeout(toggle, ctx.cutHere ? 240 : 0); } } else if (mode == 'x' && was && p) p.play(); else if (mode == 'y' && onHide) { const dy = lastY - y0; if (dy > 50) onHide(true); else if (dy < -50) onHide(false); } };
    window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  if (swipeRef) swipeRef.current = swipe;
  // кнопку голоса можно таскать пальцем; рядом с центром она притягивается в центр
  const [mpos, setMpos] = useState(() => { try { return JSON.parse(localStorage.getItem('mic_pos')) || {x: 0, y: 0}; } catch (e) { return {x: 0, y: 0}; } }), [mdrag, setMdrag] = useState(false);
  const micDown = (e) => { e.stopPropagation(); e.preventDefault(); const x0 = PX(e), y0 = PY(e), p0 = mpos; let moved = false, cur = p0;
    const box0 = e.currentTarget.parentNode, bw = (box0 && box0.clientWidth || 300) / 2 - 34, bh = (box0 && box0.clientHeight || 400) / 2 - 34; let inC = Math.hypot(p0.x, p0.y) < 80;
    // границы: не заезжать на верхние кнопки, ленту и боковое меню
    let L0 = -bw, R0 = bw, T0 = -bh, B0 = bh;
    if (!ROT && box0) { const r = box0.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, q = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return b.width && getComputedStyle(el).opacity != '0' ? b : null; };
      const tb = [q('.st-tools .row'), q('.st-togr')].filter(Boolean); if (tb.length) T0 = Math.max(T0, Math.max(...tb.map((b) => b.bottom)) + 30 - cy);
      const sb = q('.st-strip'); if (sb) B0 = Math.min(B0, sb.top - 30 - cy);
      const fb = q('.st-float'); if (fb) { if (fb.left > cx) R0 = Math.min(R0, fb.left - 30 - cx); else L0 = Math.max(L0, fb.right + 30 - cx); } }
    const mv = (ev) => { const dx = PX(ev) - x0, dy = PY(ev) - y0; if (!moved && Math.hypot(dx, dy) > 8) { moved = true; setMdrag(true); } if (moved) { ev.preventDefault(); cur = {x: Math.max(L0, Math.min(R0, p0.x + dx)), y: Math.max(T0, Math.min(B0, p0.y + dy))}; setMpos(cur);
      const now = Math.hypot(cur.x, cur.y) < 80; if (now != inC) { inC = now; try { navigator.vibrate && navigator.vibrate(35); } catch (er) {} } } };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); setMdrag(false);
      if (!moved) { ctx.micMin(); return; } const fin = Math.hypot(cur.x, cur.y) < 80 ? {x: 0, y: 0} : cur; setMpos(fin); try { localStorage.setItem('mic_pos', JSON.stringify(fin)); } catch (er) {} };
    window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); };
  const {S} = ctx, box = useRef(null), [sz, setSz] = useState({w: 0, h: 0});
  const ar = ctx.comp.width / ctx.comp.height;
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => {
      // вертикальное видео на широком экране: строка управления встаёт сбоку от плеера, видео берёт всю высоту
      if (reserve && ar < 1) { const H0 = el.clientHeight, w0 = H0 * ar; if (w0 <= el.clientWidth && (el.clientWidth - w0) / 2 >= 84) { setSz({w: w0, h: H0, side: true, bx: (el.clientWidth + w0) / 2 + 14}); return; } }
      const r = {width: el.clientWidth, height: Math.max(40, el.clientHeight - reserve)}; let w = r.width, h = w / ar; if (h > r.height) { h = r.height; w = h * ar; } setSz({w, h}); }); ro.observe(el); return () => ro.disconnect(); }, [ar, reserve]);
  return <div className="st-pbox" ref={box} style={maxH ? {height: maxH} : null}>
    {S.src ? <div className="st-player" style={{width: sz.w, height: sz.h}}>
      {flag('native') && bare ? <NativePlayer key={'n:' + ar} ref={ctx.player} segs={ctx.inputProps.segs} srcs={(ctx.S.vids && ctx.S.vids.length ? ctx.S.vids : [{}]).map((x, v) => v && ctx.inputProps.srcs && ctx.inputProps.srcs[v] ? ctx.inputProps.srcs[v] : (v ? ctx.inputProps.srcs[v] : ctx.inputProps.src))} fps={ctx.FPS} outDur={ctx.R.outDur} overlays={ctx.capsRef.current.ov}/> :
      <Player key={ar + ':' + (ctx.preview ? ctx.preview.label : 'main')} ref={ctx.player} component={Montage} inputProps={ctx.inputProps} durationInFrames={ctx.durF} fps={ctx.FPS} compositionWidth={ctx.comp.width} compositionHeight={ctx.comp.height} style={{width: '100%', height: '100%'}} controls={!bare} acknowledgeRemotionLicense clickToPlay={!bare} loop={!!bare}/>}
      {bare ? <CapLayer ctx={ctx}/> : null}
      {bare ? <div className="st-tap" onPointerDown={swipe}>{!playing && !noMic && ctx.micMin && flag('mic') ? <div className={'st-talk' + (mdrag ? ' drag' : '')} style={{transform: `translate(${mpos.x}px, ${mpos.y}px)`}} onPointerDown={micDown} onClick={(e) => e.stopPropagation()}>
        <button aria-label="Микрофон" title="Сказать боту" style={{position: 'relative', width: 48, height: 48, borderRadius: '50%', border: 0, padding: 0, background: 'var(--acc)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer'}}>
          <span className="st-ring" style={{position: 'absolute', inset: 0, borderRadius: '50%', border: '2px solid var(--acc)'}}/>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0B0B0F" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>
        </button></div> : null}
        {!playing && !noMic && ctx.micMin && flag('mic') && flag('x10') ? Array.from({length: 9}, (_, i) => <div key={'mx' + i} className="st-talk" style={{transform: `translate(${mpos.x + (i % 3 - 1) * 60}px, ${mpos.y + (Math.floor(i / 3) - 1) * 60 + 0.5}px)`, pointerEvents: 'none', opacity: 0.6}}>
          <button style={{position: 'relative', width: 48, height: 48, borderRadius: '50%', border: 0, padding: 0, background: 'var(--acc)', display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
            <span className="st-ring" style={{position: 'absolute', inset: 0, borderRadius: '50%', border: '2px solid var(--acc)'}}/>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0B0B0F" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>
          </button></div>) : null}</div> : null}
      {ctx.preview ? <div className="st-prev">Просмотр: {ctx.preview.label}<button onClick={() => ctx.setPreview(null)}>✕ К монтажу</button></div> : null}
    </div> : null}
    {S.src && (S.vids || []).some((x) => x.bad) ? <BadVideo ctx={ctx}/> : null}
    {S.src ? (sz.side && under ? <div className="st-under side" style={{left: sz.bx}}>{under}</div> : under) : <div className="st-drop" onClick={() => ctx.fileRef.current && ctx.fileRef.current.click()}>
      <svg className="ar" width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 6v10M7 12l5 5 5-5"/></svg>{ctx.isPc || ctx.wide ? <><b>{tr('Перетащи видео сюда', 'Drop a video here')}</b><span>{tr('или нажми, чтобы выбрать файл', 'or click to choose a file')}</span></> : <b>{tr('Нажми, чтобы выбрать файл', 'Tap to choose a file')}</b>}
    </div>}
  </div>;
}

// видео не декодируется в этом браузере (обычно HEVC с айфона в Chrome на ПК): понятное сообщение поверх плеера
function BadVideo({ctx}) {
  const b = (ctx.S.vids || []).find((x) => x.bad).bad, hevc = /hevc|hvc|hev|h265/i.test(b.codec || '') || !b.codec;
  return <div className="st-bad" onPointerDown={(e) => e.stopPropagation()}><div>
    <b>{hevc ? tr('Это видео в формате HEVC (так снимает айфон)', 'This video is HEVC (iPhone format)') : tr('Это видео не показывается в этом браузере', 'This video can\'t be shown in this browser')}</b>
    <span>{tr('Этот браузер его не показывает. Открой сайт на другом устройстве или сохрани видео в H.264 (на айфоне: Настройки → Камера → Форматы → Наиболее совместимые).', 'This browser can\'t show it. Open the site on another device or save the video as H.264 (iPhone: Settings → Camera → Formats → Most Compatible).')}</span>
    <button className="st-ob lime" onClick={() => ctx.clearVideo()}>{tr('Убрать видео', 'Remove video')}</button>
  </div></div>;
}

// ===== ИИ-монтаж: одна панель, всё самое нужное =====
const LENS = [[0, 'Авто', 'Auto'], [15, '15 с', '15 s'], [30, '30 с', '30 s'], [60, '60 с', '60 s'], [90, '90 с', '90 s']];
const FONT_OF = {blog: "'TFira'", kara: "'TMont'", hormozi: "'TMont'", plate: "'TInterT'", podcast: "'TOnest'", marker: "'TGolos'", mix: "'TInterT'", cinema: "'TPlayf'", punch: "'TFira'", minimal: "'TGolos'"};
// inline: блок в левой колонке ПК (без закрытия); иначе нижняя шторка телефона. off: видео нет, блок приглушён
function AiSheet({ctx, onClose, inline, off}) {
  const S = ctx.S, ai = S.ai;
  const [o, setO] = useState(() => ({target: 0, caps: true, gfx: true, sfx: true, dstyle: 'auto', ...LSget('ai_opt', {})}));
  const set = (x) => { const n = {...o, ...x, omni: !!(LSget('ai_opt', {}) || {}).omni}; setO(n); LSset('ai_opt', n); }; // omni включается в блоке «Стилизация сцен»
  useEffect(() => { loadTitleFonts(); }, []);
  // на телефоне после монтажа в шторке три вкладки: настройки, оформление, фразы
  const [tab, setTab] = useState('set');
  // после монтажа выключатели сразу меняют готовый ролик (и запоминаются для следующего запуска)
  const des = ai && ai.design;
  const capsOn = ai ? ai.capStyle != 'off' : o.caps !== false, gfxOn = ai && des ? !ai.gfxOff : o.gfx !== false, sfxOn = ai ? ai.sfxOn !== false : o.sfx !== false;
  const dst = o.dstyle || 'auto';
  const tCaps = () => { set({caps: !capsOn}); if (ai) ctx.aiSet(capsToggle(ai)); };
  const tGfx = () => { set({gfx: !gfxOn}); if (ai && des) ctx.aiSet({gfxOff: gfxOn}); };
  const tSfx = () => { set({sfx: !sfxOn}); if (ai) ctx.aiSet({sfxOn: !sfxOn}); };
  const pick = (id) => { set({dstyle: id}); if (ai && des && id != 'auto') ctx.aiSet({design: {...des, style: id}}); };
  const nV = (S.vids || []).length, badVid = (S.vids || []).some((x) => x.bad);
  const tabs = !inline && ai ? <div className="st-rtabs sh">{[['set', tr('Настройки', 'Settings')], ['dz', tr('Оформление', 'Design')], ['phr', tr('Фразы', 'Phrases')]].map(([k, l]) => <button key={k} className={tab == k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div> : null;
  return <div className={'st-set st-aiset' + (inline ? ' in' : ' sheet') + (off ? ' off' : '') + (tabs && tab != 'set' ? ' tabbed' : '')} onPointerDown={(e) => e.stopPropagation()}>
    {inline ? null : <i className="st-grab" aria-hidden="true"/>}
    <div className="st-aihead"><b>{tr('ИИ-монтаж', 'AI edit')}</b>{inline ? null : <button className="st-x" onClick={onClose} aria-label={tr('Закрыть', 'Close')}>✕</button>}</div>
    {tabs}
    {tabs && tab == 'dz' ? <DecorPanel ctx={ctx}/> : tabs && tab == 'phr' ? <PhraseList ctx={ctx} bare/> : <>
    <div className="st-aitxt">{off ? tr('Добавь видео, и ИИ соберёт из него ролик: лучшие фразы без пауз, титры, графика, звуки.', 'Add a video and AI will make a clip: best phrases, captions, graphics, sounds.') : <>{nV > 1 ? tr('Из ' + nV + ' видео: ', 'From ' + nV + ' videos: ') : ''}{tr((nV > 1 ? 'л' : 'Л') + 'учшие фразы без пауз, титры, графика, звуки. Лицо не закрывается.', 'best phrases, captions, graphics, sounds. Faces stay clear.')}</>}</div>
    <span>{tr('Длина ролика', 'Length')}</span>
    <div className="st-view sm">{LENS.map(([v, r, e]) => <button key={v} className={o.target == v ? 'on' : ''} onClick={() => set({target: v})}>{tr(r, e)}</button>)}</div>
    <span>{tr('Что добавить', 'Add')}</span>
    <div className="st-dzsw">
      <button className={'st-sw' + (capsOn ? ' on' : '')} onClick={tCaps}>{capsOn ? '✓ ' : ''}{tr('Титры', 'Captions')}</button>
      <button className={'st-sw' + (gfxOn ? ' on' : '')} onClick={tGfx}>{gfxOn ? '✓ ' : ''}{tr('Графика', 'Graphics')}</button>
      <button className={'st-sw' + (sfxOn ? ' on' : '')} onClick={tSfx}>{sfxOn ? '✓ ' : ''}{tr('Звуки', 'Sounds')}</button>
    </div>
    <span>{tr('Стиль', 'Style')}</span>
    <div className="st-view sm">{[['auto', tr('Авто', 'Auto')], ...Object.values(DSTYLES).map((x) => [x.id, x.n])].map(([id, n]) => <button key={id} className={(ai && des && dst != 'auto' ? des.style == id : dst == id) ? 'on' : ''} onClick={() => pick(id)}>{n}</button>)}</div>
    {badVid ? <div className="st-aibad">{tr('Это видео не показывается в этом браузере, ИИ-монтаж недоступен', 'This video can\'t be shown in this browser, AI edit unavailable')}</div> : null}
    <button className="st-ob lime st-aigo" disabled={!!ctx.busy || off || badVid} onClick={() => { onClose && onClose(); ctx.aiMontage({...o, omni: !!(LSget('ai_opt', {}) || {}).omni, style: o.caps === false ? 'off' : 'auto'}); }}>{ai ? tr('Смонтировать заново', 'Edit again') : tr('Смонтировать', 'Make the edit')}</button>
    </>}
  </div>;
}

// ===== ПК-раскладка: общие куски =====
// иконки правок: те же, что в плавающем меню телефона
const SVG = (d, sw = 2.2) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
const IC = {
  undo: SVG(<><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></>),
  redo: SVG(<><path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/></>),
  del: SVG(<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>),
  smart: SVG(<><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/></>, 2.1),
  mic: SVG(<><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></>, 2),
  play: <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" fill="currentColor"/></svg>,
  pause: <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4.2" height="16" rx="1.2" fill="currentColor"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.2" fill="currentColor"/></svg>,
};

// подписка на кадры плеера: fn(T) вызывается на каждом кадре, React не перерисовывается.
// Плеер может смениться (новое видео): переподписываемся при перерисовке, без постоянных таймеров
function useFrame(ctx, fn) {
  const fr = useRef(fn), at = useRef({p: null, h: null}); fr.current = fn;
  useEffect(() => { const A = at.current, q = ctx.player.current; if (q === A.p) return; if (A.p && A.h) A.p.removeEventListener('frameupdate', A.h); A.p = q; A.h = null; if (!q || !q.addEventListener) return; A.h = (e) => fr.current(e.detail.frame / ctx.FPS); q.addEventListener('frameupdate', A.h); });
  useEffect(() => () => { const A = at.current; if (A.p && A.h) A.p.removeEventListener('frameupdate', A.h); }, []);
}

// строка под видео: пуск/пауза, время, микрофон. Время и значок пуска меняются напрямую в DOM
function PcBar({ctx, playRef}) {
  const tRef = useRef(null), bRef = useRef(null), dur = ctx.R.outDur || 0;
  const txt = (T) => ctx.fmt(T) + ' / ' + ctx.fmt(dur);
  useFrame(ctx, (T) => { const el = tRef.current; if (el) el.textContent = txt(T); });
  // значок пуска переключает PlayerBox через onPlaying (он и так следит за плеером)
  playRef.current = (on) => { const b = bRef.current; if (!b) return; b.classList.toggle('on', on); b.title = on ? tr('Пауза (пробел)', 'Pause (space)') : tr('Пуск (пробел)', 'Play (space)'); };
  const toggle = () => { const p = ctx.player.current; if (!p) return; p.isPlaying() ? p.pause() : p.play(); };
  const canMic = !!(window.SpeechRecognition || window.webkitSpeechRecognition) && flag('mic');
  return <div className="st-pcbar">
    <button ref={bRef} className="st-pp" onClick={toggle} title={tr('Пуск (пробел)', 'Play (space)')} aria-label={tr('Пуск или пауза', 'Play or pause')}><span className="i-play">{IC.play}</span><span className="i-pause">{IC.pause}</span></button>
    <span className="st-time" ref={tRef}>{txt(ctx.T)}</span>
    {canMic ? <><i className="st-sep"/><button className={'st-pmic' + (ctx.rec ? ' rec' : '')} onClick={() => ctx.micMin()} title={tr('Сказать правку голосом', 'Say an edit')} aria-label={tr('Микрофон', 'Microphone')}>{IC.mic}</button></> : null}
    {ctx.rec || ctx.cmd ? <span className="st-said2">{ctx.cmd || tr('Слушаю…', 'Listening…')}</span> : null}
  </div>;
}

// фразы ИИ-монтажа по нынешней ленте: где каждая стоит в ролике и какие куски её составляют.
// Кусок принадлежит фразе с меткой группы 'ai'+номер, иначе (после ручных резок, склеек, обрезки) той фразе,
// с отрезком исходника которой он пересекается больше всего (отрезки клипов в исходнике не пересекаются)
function aiPhrases(S) {
  const ai = S.ai, a = S.scenes || []; if (!ai || !ai.clips || !ai.words) return [];
  const offs = []; { let o = 0; a.forEach((p) => { offs.push(o); o += p.e - p.s; }); }
  const span = ai.clips.map((c) => { const W = ai.words[c.v] || [], w0 = W[c.i0], w1 = W[Math.min(c.i1, W.length - 1)]; return w0 && w1 ? [w0.t0 - 0.15, w1.t1 + 0.15] : null; });
  const owner = a.map((p) => { const m = p.g && /^ai(\d+)$/.exec(p.g); if (m && ai.clips[+m[1]] && (ai.clips[+m[1]].v || 0) == (p.v || 0)) return +m[1];
    let best = -1, bo = 0.02; ai.clips.forEach((c, ci) => { const sp = span[ci]; if (!sp || (c.v || 0) != (p.v || 0)) return; const ov = Math.min(p.e, sp[1]) - Math.max(p.s, sp[0]); if (ov > bo) { bo = ov; best = ci; } }); return best; });
  return ai.clips.map((c, ci) => {
    const W = ai.words[c.v] || [], fix = {}; (ai.capPh || []).forEach((P) => { if (P.v == c.v && P.fix) Object.entries(P.fix).forEach(([i, t]) => { fix[i] = t; }); });
    const dr = new Set(c.drop || []); // слова, вырезанные внутри клипа (этап 2а), в текст фразы не идут
    const txt = []; for (let i = c.i0; i <= c.i1 && i < W.length; i++) { if (dr.has(i)) continue; const t = fix[i] != null ? fix[i] : W[i] && W[i].w; if (t) txt.push(t); }
    const ks = []; owner.forEach((o, k) => { if (o === ci) ks.push(k); });
    if (!ks.length) return null;
    return {ci, text: txt.join(' '), why: c.why || '', ks, T0: offs[ks[0]], d: ks.reduce((x, k) => x + a[k].e - a[k].s, 0)};
  }).filter(Boolean).sort((x, y) => x.T0 - y.T0);
}

// правая колонка после ИИ-монтажа: название, итог, фразы. Текущая фраза подсвечивается через DOM.
// Нажатие на фразу: переход к ней и правка слов её титров (ошибки распознавания), время слов не меняется
function PhraseList({ctx, bare, head}) {
  const {S, R} = ctx, list = useMemo(() => aiPhrases(S), [S.ai, S.scenes]), box = useRef(null), cur = useRef(-1), [sel, setSel] = useState(null);
  // текущая фраза: та, которой принадлежит кусок под бегунком (точно, даже если куски фразы разнесены по ролику)
  const mark = (T) => { const el = box.current; if (!el) return; const pa = ctx.pieceAt(T), i = pa ? list.findIndex((x) => x.ks.includes(pa.k)) : -1;
    if (i === cur.current) return; cur.current = i; const rows = el.querySelectorAll('.st-phr');
    rows.forEach((r, j) => r.classList.toggle('on', j === i));
    // держим текущую фразу в видимой части списка (только при смене фразы)
    const r = rows[i]; if (r) { const top = r.offsetTop - el.offsetTop, h = el.clientHeight; if (top < el.scrollTop || top + r.offsetHeight > el.scrollTop + h) el.scrollTo({top: Math.max(0, top - h * 0.3), behavior: 'smooth'}); } };
  useFrame(ctx, mark);
  useEffect(() => { cur.current = -1; mark(ctx.Tref.current); });
  // фразы титров ролика по кускам (с номерами для правки) и к какой фразе монтажа каждая относится
  const caps = useMemo(() => { const ai = S.ai; if (!ai || !ai.capPh) return []; try { return capsOut(ai.capPh, ai.words, R.segs || []); } catch (e) { return []; } }, [S.ai, R]);
  const capsOf = (x) => { const a = S.scenes || [], offs = []; let o = 0; a.forEach((p) => { offs.push(o); o += p.e - p.s; }); return caps.map((c, i) => ({c, i})).filter(({c}) => x.ks.some((k) => a[k] && c.T0 >= offs[k] - 0.01 && c.T0 < offs[k] + a[k].e - a[k].s)); };
  const go = (x) => { const p = ctx.player.current, was = p && p.isPlaying(); ctx.seek(x.T0 + 0.01, was); setSel(x.ci); };
  const drop = (x) => { const set = new Set(x.ks), left = (S.scenes || []).filter((_, k) => !set.has(k));
    if (!left.length) { ctx.toast(tr('Это последняя фраза ролика', 'This is the last phrase')); return; }
    const T = ctx.Tref.current, L = left.reduce((a, p) => a + p.e - p.s, 0);
    ctx.update((st) => { st.scenes = left; st.scOrder = left.map((_, i) => i); });
    setTimeout(() => ctx.seek(Math.min(T > x.T0 ? Math.max(x.T0, T - x.d) : T, Math.max(0, L - 0.05))), 0); };
  const save = (i, el, old) => { const v = el.value.trim().replace(/\s+/g, ' '); if (v && v != old) ctx.capEdit(i, v); else el.value = old; };
  const n = list.length, nW = tr(n % 10 == 1 && n % 100 != 11 ? 'фраза' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'фразы' : 'фраз', n == 1 ? 'phrase' : 'phrases');
  return <div className={bare ? 'st-phl bare' : 'st-pcside st-phl'}>
    {bare ? null : <div className="st-phhead"><b>{S.ai.title || tr('ИИ-монтаж', 'AI edit')}</b><span>{n} {nW} · {Math.round(R.outDur || 0)} {tr('с', 's')}</span>{head}</div>}
    <div className="st-phbox" ref={box}>
      {list.map((x, j) => <div key={x.ci} className={'st-phr' + (sel === x.ci ? ' sel' : '')} onClick={() => go(x)} title={tr('Перейти к фразе и поправить слова', 'Go to phrase and fix words')}>
        <span className="n">{j + 1}</span>
        <div className="tx"><b>{x.text}</b>{x.why ? <i>{x.why}</i> : null}
          {sel === x.ci ? <div className="st-caped" onClick={(e) => e.stopPropagation()}>
            <em>{tr('Титры этой фразы: поправь слова, время не меняется', 'Captions of this phrase: fix words, timing stays')}</em>
            {capsOf(x).map(({c, i}) => { const old = c.words.map((w) => w.w).join(' '); return <input key={i + ':' + old} defaultValue={old} spellCheck={false} onBlur={(e) => save(i, e.target, old)} onKeyDown={(e) => { if (e.key == 'Enter') e.target.blur(); if (e.key == 'Escape') { e.target.value = old; e.target.blur(); } e.stopPropagation(); }}/>; })}
          </div> : null}
        </div>
        <span className="d">{x.d.toFixed(1)} {tr('с', 's')}</span>
        <button className="x" onClick={(e) => { e.stopPropagation(); drop(x); }} title={tr('Убрать фразу из ролика', 'Remove phrase')} aria-label={tr('Убрать фразу', 'Remove phrase')}>✕</button>
      </div>)}
      {!n ? <div className="st-phempty">{tr('Фраз ИИ-монтажа в ленте не осталось', 'No AI phrases left on the timeline')}</div> : null}
    </div>
  </div>;
}

// ===== блок «Оформление» после монтажа: стиль, выключатели, вставки. Всё мгновенно, без нового вызова Claude =====
const ITN = {hook: 'Заголовок', num: 'Число', check: 'Чеклист', pills: 'Список', notx: 'Не X, а Y', cmp: 'Сравнение', section: 'Раздел', pause: 'Пауза', name: 'Имя', bars: 'Разбор', slider: 'Ползунок', wave: 'Волна', search: 'Поиск', quote: 'Цитата', icon: 'Иконка'};
// титры выкл/вкл: при включении возвращается тот вариант, что был выбран до выключения
const capsToggle = (ai) => ai.capStyle != 'off' ? {capStyle: 'off', capPrev: ai.capStyle} : {capStyle: ai.capPrev && ai.capPrev != 'off' ? ai.capPrev : ai.capStyleOn && ai.capStyleOn != 'off' ? ai.capStyleOn : (TSTYLES[0] || {}).id};
// последняя удалённая вставка: «Вернуть» держится до следующего действия (и после закрытия шторки)
let GONE = null;
function DecorPanel({ctx}) {
  const [omniOpen, setOmniOpen] = useState(false), [omniOn, setOmniOn] = useState(() => !!(LSget('ai_opt', {}) || {}).omni);
  const site = /duetplay\.app$/.test(location.hostname);
  const {S} = ctx, ai = S.ai || {}, des = ai.design, [, rer] = useState(0), setGone = (x) => { GONE = x; rer((n) => n + 1); };
  const D = ctx.capsRef.current && ctx.capsRef.current.caps && ctx.capsRef.current.caps.decor;
  const ins = useMemo(() => (D ? decorLive(D).inserts : []).filter((x) => x.k != null), [D]);
  const checks = useMemo(() => { try { return ctx.aiChecks ? ctx.aiChecks() : []; } catch (e) { return []; } }, [D]);
  if (!des) return <div className="st-phempty">{tr('Этот монтаж сделан без оформления', 'This edit has no design layer')}</div>;
  const capsOn = ai.capStyle != 'off', gfxOn = !ai.gfxOff, sfxOn = ai.sfxOn !== false, burned = !!(ai.burned && ai.burned.on) && !capsOn; // вшитые титры найдены и свои выключены
  // «Вернуть» показывается, пока удалённая вставка всё ещё удалена (после общей отмены пропадает сам)
  const gone = GONE && (GONE.k < 0 ? des.title && des.title.off : des.inserts && des.inserts[GONE.k] && des.inserts[GONE.k].del) ? GONE : null;
  const act = (o) => { GONE = null; ctx.aiSet(o); };
  // подпись вставки по её данным (у ползунка «Качество 480 → 1080p», а не «p · Качество»)
  const item = (k) => D && D.items.find((it) => it.k === k);
  const ttx = (x) => { const it = item(x.k), d = (it && it.data) || {}; if (x.type == 'slider' && d.label != null) return d.label + ' ' + (d.from != null ? d.from + (d.unit || '') + ' → ' : '') + (d.to != null ? d.to + (d.unit || '') : ''); return String(x.text || '').replace(/^[^\s·]{1,2} · /, ''); };
  const del = (x) => { if (x.k >= 0) ctx.delInsert(x.k); else ctx.aiSet({design: {...des, title: {...(des.title || {}), off: true}}}); setGone({t: ITN[x.type] || x.type, k: x.k}); };
  const bad = checks.filter((c) => c.ok === false), unk = checks.filter((c) => c.ok !== true && c.ok !== false);
  return <div className="st-dz">
    <span className="st-dzl">{tr('Стиль', 'Style')}</span>
    <div className="st-view sm st-dzst">{Object.values(DSTYLES).map((x) => <button key={x.id} className={des.style == x.id ? 'on' : ''} onClick={() => act({design: {...des, style: x.id}})}>{x.n}</button>)}</div>
    <div className="st-dzsw">
      <button className={'st-sw' + (capsOn ? ' on' : '')} onClick={() => act(capsToggle(ai))}>{capsOn ? '✓ ' : ''}{tr('Титры', 'Captions')}</button>
      <button className={'st-sw' + (gfxOn ? ' on' : '')} onClick={() => act({gfxOff: gfxOn})}>{gfxOn ? '✓ ' : ''}{tr('Графика', 'Graphics')}</button>
      <button className={'st-sw' + (sfxOn ? ' on' : '')} onClick={() => act({sfxOn: !sfxOn})}>{sfxOn ? '✓ ' : ''}{tr('Звуки', 'Sounds')}</button>
    </div>
    {burned ? <div className="st-dzburn">{tr('В видео уже есть титры, свои выключены', 'The video already has captions, ours are off')}</div> : null}
    <span className="st-dzl">{tr('Стиль титров', 'Caption style')}</span>
    <div className="st-dzcap">{[{id: '', n: tr('Как в оформлении', 'Match design')}, ...TSTYLES].map((x) => { const on = x.id ? ai.capOwn && (capsOn ? ai.capStyle : ai.capPrev) == x.id : !ai.capOwn;
      return <button key={x.id || 'des'} className={'st-sw' + (on ? ' on' : '')} style={x.id ? {fontFamily: FONT_OF[x.id] + ',Inter,sans-serif', fontStyle: x.id == 'cinema' ? 'italic' : 'normal'} : null}
        onClick={() => act(x.id ? (capsOn ? {capOwn: true, capStyle: x.id} : {capOwn: true, capPrev: x.id}) : {capOwn: false})}>{x.n}</button>; })}</div>
    <span className="st-dzl">{tr('Вставки', 'Inserts')}{gfxOn ? ' · ' + ins.length : ''}</span>
    {gone ? <div className="st-dzgone">{gone.t}: {tr('убрано', 'removed')}<button onClick={() => { setGone(null); ctx.undo(); }}>↩ {tr('Вернуть', 'Undo')}</button></div> : null}
    {!gfxOn ? <div className="st-phempty">{tr('Графика выключена', 'Graphics are off')}</div> : !ins.length ? <div className="st-phempty">{tr('Вставок нет', 'No inserts')}</div> :
      <div className="st-dzins">{ins.map((x) => <div key={x.k + ':' + x.type} className="st-dzi" onClick={() => ctx.seek(Math.min((ctx.R.outDur || 1) - 0.05, x.t + Math.min(0.6, x.d / 2)))} title={tr('Перейти к вставке', 'Go to insert')}>
        <span className="tm">{ctx.fmt(x.t)}</span><span className="ty">{ITN[x.type] || x.type}</span><span className="tx">{ttx(x)}</span>
        <button className="x" onClick={(e) => { e.stopPropagation(); del(x); }} title={tr('Убрать вставку', 'Remove insert')} aria-label={tr('Убрать вставку', 'Remove insert')}>✕</button>
      </div>)}</div>}
    {checks.length ? <div className={'st-dzck' + (bad.length ? ' bad' : '')}>{bad.length ? '✕ ' + bad.map((c) => c.name).join('; ') : '✓ ' + tr('Проверки кодом: пройдено ' + (checks.length - unk.length) + ' из ' + checks.length, 'Code checks: ' + (checks.length - unk.length) + ' of ' + checks.length + ' passed')}</div> : null}
    {unk.length ? <div className="st-dzck un">{'– ' + tr('Не проверено: ', 'Not checked: ') + unk.map((c) => c.name + (c.note ? ' (' + c.note + ')' : '')).join('; ')}</div> : null}
    <button className={'st-dzomh' + (omniOpen ? ' on' : '')} onClick={() => setOmniOpen(!omniOpen)}>{tr('Стилизация сцен (Gemini Omni)', 'Scene styling (Gemini Omni)')}<i>{omniOpen ? '▴' : '▾'}</i></button>
    {omniOpen ? <div className="st-dzom">
      <div className="st-phempty" style={{padding: '2px 2px 4px', textAlign: 'left'}}>{(ai.omni || []).length ? tr('Стилизовано сцен: ', 'Styled scenes: ') + ai.omni.length + '. ' : ''}{tr('Gemini перерисует до 3 сцен в стиле по смыслу ролика, при монтаже.', 'Gemini restyles up to 3 scenes during the edit.')}</div>
      <button className={'st-sw' + (omniOn && site ? ' on' : '')} disabled={!site} onClick={() => { const n = !omniOn; setOmniOn(n); LSset('ai_opt', {...(LSget('ai_opt', {}) || {}), omni: n}); }}>{omniOn && site ? '✓ ' : ''}Gemini Omni{site ? '' : tr(' · только на сайте', ' · site only')}</button>
      {site && omniOn ? <button className="st-ob lime st-dzomgo" disabled={!!ctx.busy} onClick={() => ctx.aiMontage({...(LSget('ai_opt', {}) || {}), omni: true})}>{tr('Смонтировать заново со стилизацией', 'Re-edit with styling')}</button> : null}
    </div> : null}
  </div>;
}
// правая колонка ПК после монтажа: вкладки «Фразы» и «Оформление»
function ResultPanel({ctx}) {
  const [tab, setTab] = useState(() => LSget('st_rtab', 'phr')), set = (k) => { setTab(k); LSset('st_rtab', k); };
  const tabs = <div className="st-rtabs">{[['phr', tr('Фразы', 'Phrases')], ['dz', tr('Оформление', 'Design')]].map(([k, l]) => <button key={k} className={tab == k ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</div>;
  if (tab == 'dz') { const {S, R} = ctx; return <div className="st-pcside st-phl"><div className="st-phhead"><b>{S.ai.title || tr('ИИ-монтаж', 'AI edit')}</b><span>{Math.round(R.outDur || 0)} {tr('с', 's')}</span>{tabs}</div><div className="st-phbox"><DecorPanel ctx={ctx}/></div></div>; }
  return <PhraseList ctx={ctx} head={tabs}/>;
}

// ===== живой экран ИИ-монтажа: холст aiviz.js на настоящих данных ctx.aiLive; существует только пока идёт монтаж =====
function AiViz({ctx, acc, overlay, tail}) {
  const ref = useRef(null), cx = useRef(ctx), ac = useRef(acc); cx.current = ctx; ac.current = acc;
  useEffect(() => { const v = mountAiViz(ref.current, {get: () => cx.current.aiLive && cx.current.aiLive.current, info: () => ({durs: (cx.current.S.vids || []).map((x) => x.dur), p: cx.current.busy ? cx.current.busy.p : null, dstyle: (LSget('ai_opt', {}) || {}).dstyle}), acc: () => ac.current}); return () => v.destroy(); }, []);
  return <div className={'st-viz' + (overlay ? ' ov' : '') + (tail ? ' tail' : '')}><canvas ref={ref}/></div>;
}

// правая колонка во время процесса. Обёртка: заголовок этапа, подпись, процент; внутри любое содержимое (сейчас холст процесса)
function ProcessPanel({busy, children}) {
  const pct = Math.round((busy.p || 0) * 100);
  return <div className="st-pcside st-proc">
    <div className="st-prochead"><b>{busy.t}</b><span>{String(busy.s || '').replace(/^\d+% · /, '') || ' '}</span>
      <div className="st-procbar"><i style={{width: Math.max(2, pct) + '%'}}/><em>{pct}%</em></div></div>
    <div className="st-procbody">{children}</div>
  </div>;
}

export default function Studio({ctx}) {
  // пока готовится быстрая копия, пишем это над лентой; по готовности на секунду «готово»
  const [fastDone, setFastDone] = useState(false);
  useEffect(() => { if (ctx.fastP === 100) { setFastDone(true); const t = setTimeout(() => setFastDone(false), 1500); return () => clearTimeout(t); } setFastDone(false); }, [ctx.fastP]);
  const fastMsg = (ctx.S.vids || []).some((x) => x.bad) ? null : ctx.fastP != null && ctx.fastP >= 0 && ctx.fastP < 100 ? tr('Сжатие видео для быстрой перемотки… ', 'Compressing video for fast scrubbing… ') + ctx.fastP + '%'
    : fastDone ? tr('Видео готово к быстрой перемотке', 'Video ready for fast scrubbing') : null;
  const X10 = (el, key) => flag('x10') && el ? Array.from({length: 9}, (_, i) => <div key={key + i} aria-hidden style={{position: 'absolute', inset: 0, pointerEvents: 'none', opacity: 0.5, transform: `translate(${(i + 1) * 4}px, ${-(i + 1) * 6}px)`}}>{el}</div>) : null;
  const [, setFlT] = useState(0); useEffect(() => onFlags(() => setFlT((x) => x + 1)), []);
  const {S} = ctx;
  const [tab, setTab] = useState(() => LSget('st_tab', 'text'));
  const [sel, setSel] = useState(null);
  const [vw, setVw] = useState({w: window.innerWidth, h: window.innerHeight});
  const [view, setView] = useState(() => LSget('video_view', 'auto'));
  const [pSel, setPSel] = useState(null), [leaving, setLeaving] = useState(false), [fxAct, setFxAct] = useState(false), [hid, setHid] = useState(false), [hint, setHint] = useState(false), [pFocus, setPFocus] = useState(false), swipeRef = useRef(null), collapseRef = useRef(null), zoomRef = useRef(null), gpts = useRef(new Map()), gpinch = useRef(null), [gear, setGear] = useState(false), [tst, setTst] = useState(false), [bres, setBres] = useState(null), swallow = useRef(false);
  // боковое меню: тянуть вверх-вниз, а влево или вправо, чтобы перенести на другой край
  const [fpos, setFpos] = useState(() => { try { return JSON.parse(localStorage.getItem('float_pos')) || {side: 'r', y: 0.5}; } catch (e) { return {side: 'r', y: 0.5}; } }), fdrag = useRef(false);
  const [aiOpen, setAiOpen] = useState(false), playIc = useRef(() => {});
  // пробел = пуск/пауза (кроме полей ввода); кнопку с фокусом снимаем, чтобы пробел не нажал её второй раз
  useEffect(() => { const kd = (e) => { if (e.code != 'Space' && e.key != ' ') return; const t = e.target, tg = t && t.tagName; if (tg == 'INPUT' || tg == 'TEXTAREA' || tg == 'SELECT' || (t && t.isContentEditable) || e.repeat) return;
      const p = ctx.player.current; if (!p || !ctx.S.src) return; e.preventDefault(); if (tg == 'BUTTON') t.blur(); p.isPlaying() ? p.pause() : p.play(); };
    window.addEventListener('keydown', kd); return () => window.removeEventListener('keydown', kd); });
  const floatAct = (k) => { if (k == 'undo') ctx.undo(); else if (k == 'redo') ctx.redo(); else if (k == 'del') { const a = S.scenes || []; const kk = pSel != null && a[pSel] ? pSel : (ctx.pieceAt(ctx.T) || {}).k; if (kk != null) { setPSel(null); ctx.delPiece(kk); } } else if (k == 'smart') ctx.smartCut(); };
  const floatDown = (e) => { e.preventDefault(); const el = e.currentTarget, area = el.parentNode, ar = area.getBoundingClientRect(), x0 = PX(e), y0 = PY(e), p0 = fpos; let moved = false, cur = p0; fdrag.current = false;
    const H = ROT ? ar.width : ar.height, W2 = ROT ? ar.height : ar.width, ax = ROT ? ar.top : ar.left;
    const mv = (ev) => { const dx = PX(ev) - x0, dy = PY(ev) - y0; if (!moved && Math.hypot(dx, dy) > 6) { moved = true; fdrag.current = true; } if (!moved) return; ev.preventDefault();
      const lim = 0.5 * (el.offsetHeight + 120) / H; cur = {side: (PX(ev) - ax) < W2 / 2 ? 'l' : 'r', y: Math.max(lim, Math.min(1 - lim, p0.y + dy / H))}; setFpos(cur); };
    const btn = e.target.closest && e.target.closest('button[data-act]');
    const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); if (moved) { try { localStorage.setItem('float_pos', JSON.stringify(cur)); } catch (er) {} return; } if (btn && ev.type == 'pointerup') floatAct(btn.getAttribute('data-act')); };
    window.addEventListener('pointermove', mv, {passive: false}); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); };
  const [prefs, setPrefs] = useState(() => { try { return JSON.parse(localStorage.getItem('mnt_set') || '{}'); } catch (e) { return {}; } });
  const hints = prefs.hints !== false, acc = prefs.acc || '#C6FF3D';
  const setPref = (o) => { const n = {...prefs, ...o}; setPrefs(n); setPrefsMem(n); try { localStorage.setItem('mnt_set', JSON.stringify(n)); } catch (e) {} if (o.lang) setLang(o.lang); };
  useEffect(() => { setAcc(acc); }, [acc]);
  ctx.hints = hints; if (ctx.selRef) ctx.selRef.current = pSel; ctx.isPc = !!(window.matchMedia && window.matchMedia('(pointer: fine)').matches);
  useEffect(() => { if (!hid) { setHint(false); return; } setHint(true); const t = setTimeout(() => setHint(false), 600); return () => clearTimeout(t); }, [hid]);
  useEffect(() => { setPSel(null); }, [S.src]);
  useEffect(() => { if (pSel != null && !(S.scenes || [])[pSel]) setPSel(null); }, [S.scenes]);
  const [drag, setDrag] = useState(false);
  const [fxOn, setFxOn] = useState(false);
  const fxT0 = useRef(0);
  useEffect(() => { const f = () => setVw({w: window.innerWidth, h: window.innerHeight}); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  useEffect(() => { if (!ctx.fx) return; fxT0.current = performance.now(); setFxOn(true); const t = setTimeout(() => setFxOn(false), FXLEN); return () => clearTimeout(t); }, [ctx.fx && ctx.fx.key]);
  useEffect(() => { LSset('st_tab', tab); }, [tab]);
  useEffect(() => {
    let n = 0;
    const has = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const enter = (e) => { if (!has(e)) return; e.preventDefault(); n++; setDrag(true); };
    const over = (e) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
    const leave = (e) => { if (!has(e)) return; n = Math.max(0, n - 1); if (!n) setDrag(false); };
    const drop = (e) => { if (!has(e)) return; e.preventDefault(); n = 0; setDrag(false); const f = [...e.dataTransfer.files].find((x) => /^video\//.test(x.type) || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(x.name)); if (f) ctx.onFile({target: {files: [f], value: ''}}); };
    window.addEventListener('dragenter', enter); window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [ctx.onFile]);

  const pcAuto = vw.w >= 1000 && vw.w > vw.h * 1.15;
  const pc = view == 'pc' || (view == 'auto' && pcAuto);
  const B = ctx.busy;
  // живой экран ИИ-монтажа: пока идёт монтаж и ещё 1,8 с после успешного конца (дорисовать раскладку оформления, пришедшую последней)
  // хвост считается прямо при отрисовке, чтобы холст не пересоздавался в момент конца монтажа
  const aiBusy = !!(B && B.k == 'ai'), aiEnd = useRef(0), [, kickTail] = useState(0);
  if (aiBusy) aiEnd.current = -1; else if (aiEnd.current === -1) { const L = ctx.aiLive && ctx.aiLive.current; aiEnd.current = L && L.stage && L.stage.id == 'done' ? performance.now() : 0; }
  const vizTail = !aiBusy && aiEnd.current > 0 && performance.now() - aiEnd.current < 1800;
  useEffect(() => { if (!vizTail) return; const t = setTimeout(() => kickTail((x) => x + 1), Math.max(20, 1820 - (performance.now() - aiEnd.current))); return () => clearTimeout(t); }, [vizTail]);
  const vizOn = aiBusy || vizTail;
  const kind = B ? (B.k || (/MP4/.test(B.t) ? 'export' : /графи|Claude|DeepSeek/.test(B.t) ? 'design' : /Gemini|кадр|звук/i.test(B.t) ? 'analyze' : 'think')) : null;
  const elapsed = B && B.t0 ? (performance.now() - B.t0) / 1000 : null;
  // что рисует холст: событие важнее процесса
  const fxGet = (now) => {
    if (fxOn && ctx.fx) return {name: ctx.fx.name, t: Math.min(2.4, (now - fxT0.current) / 1000 / 1.55), data: ctx.fx.data};
    if (!B) return null;
    const P = ctx.proc.current;
    if (kind == 'export') return {name: 'export', t: 0, data: {prog: B.p || 0, lab: B.t}};
    if (kind == 'analyze') return {name: 'analyze', t: 0, data: {...P, el: (now - (P.t0 || now)) / 1000, p: B.p || 0, stage: B.t}};
    const ph = (S.phr || []).map((p) => ({s: p.s, e: p.e, text: p.text}));
    if (kind == 'design') return {name: 'design', t: 0, data: {ph, dur: S.dur, el: (now - (B.t0 || P.t0 || now)) / 1000, title: B.t, land: ctx.comp.width > ctx.comp.height}};
    return {name: 'think', t: 0, data: {ph: ph.map((p) => p.text), title: B.t, el: (now - (B.t0 || now)) / 1000}};
  };
  const showFx = (fxOn && ctx.fx) || !!B;
  const pct = B ? Math.round((B.p || 0) * 100) : 0;

  const panelBody = tab == 'text' ? <Ribbon ctx={ctx} sel={sel} setSel={setSel}/> : tab == 'pauses' ? <Pauses ctx={ctx}/> : tab == 'short' ? <Short ctx={ctx}/> : tab == 'scenes' ? <Scenes ctx={ctx}/> : tab == 'reels' ? <Reels ctx={ctx}/> : tab == 'subs' ? <Subs ctx={ctx}/> : <Gfx ctx={ctx}/>;
  const panel = <div className="st-panel">
    {panelBody}
    {showFx ? <div className="st-fx">
      {B && !(fxOn && ctx.fx) ? <div className="st-fxhead"><b>{B.t}</b><span>{B.s}{elapsed != null ? ' · ' + Math.round(elapsed) + ' с' : ''}</span><div className="bar"><div style={{width: Math.max(4, pct) + '%'}}/></div></div> : null}
      <div className="st-fxbox"><FxCanvas get={fxGet}/></div>
    </div> : null}
  </div>;
  const tabs = <div className={pc ? 'st-tabs v' : 'st-tabs'}>{TABS.map(([k, n]) => <button key={k} className={tab == k ? 'on' : ''} onClick={() => setTab(k)}>{n}</button>)}</div>;
  const voice = <div className="st-voice">
    <button className="un" title="Отменить" onClick={ctx.undo}>↶</button>
    <input className="st-input" value={ctx.cmd} placeholder={ctx.rec ? 'Слушаю…' : 'Скажи или напиши правку'} onChange={(e) => ctx.setCmd(e.target.value)} onKeyDown={(e) => { if (e.key == 'Enter') ctx.run(ctx.cmd); }}/>
    {ctx.cmd ? <button className="go" onClick={() => ctx.run(ctx.cmd)}>➜</button> : null}
    <button className={'mic' + (ctx.rec ? ' rec' : '')} onClick={ctx.mic} title="Голосом">🎙</button>
  </div>;
  const fileBtns = <>
    <button className="lime" onClick={() => ctx.fileRef.current && ctx.fileRef.current.click()}>＋ {S.src ? (pc ? 'Другое видео' : 'Видео') : 'Загрузить видео'}</button>
    {S.src ? <button onClick={ctx.clearVideo}>✕ {pc ? 'Убрать видео' : 'Убрать'}</button> : null}
    {S.src ? <button onClick={() => ctx.exportMp4()} disabled={!!B}>⬇ {pc ? 'Скачать MP4' : 'MP4'}</button> : null}
  </>;
  const toggle = <div className="st-view">{[['pc', 'ПК'], ['mobile', 'Телефон']].map(([k, l]) => <button key={k} className={(k == 'pc') == pc ? 'on' : ''} onClick={() => { setView(k); LSset('video_view', k); }}>{l}</button>)}</div>;
  const common = <>
    <input ref={ctx.fileRef} type="file" accept="video/*" style={{display: 'none'}} onChange={ctx.onFile}/>
    {ctx.toastS && ctx.toastS.on && !ctx.minimal ? <div className={'st-toast' + (ctx.toastS.ai ? ' ai' : '')}>{ctx.toastS.t}</div> : null}
    {drag ? <div className="st-dragon">Отпусти видео здесь</div> : null}
  </>;

  // выключенный режим: только полотно с видео и переключатель
  if (ctx.minimal) {
    // ПК: горизонтальная область 16:9 с мягкой рамкой; телефон: весь экран. Внизу лента сцен.
    const pad = pc ? 24 : 0;
    ROT = pc && vw.h > vw.w * 1.15; const VW = ROT ? vw.h : vw.w, VH = ROT ? vw.w : vw.h; const pad2 = ROT ? 0 : pad;
    const AW = pc ? Math.min(VW - pad2 * 2, (VH - pad2 * 2) * 16 / 9) : vw.w, AH = pc ? AW * 9 / 16 : vw.h;
    const ER = ctx.exportRes;
    // на ПК файл всегда скачивается ссылкой; «Поделиться» только на телефоне, и там рядом есть «Скачать»
    const mobileOS = (navigator.userAgentData && navigator.userAgentData.mobile) || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700);
    const download = () => { const x = document.createElement('a'); x.href = ER.url; x.download = ER.name; document.body.appendChild(x); x.click(); x.remove(); };
    const share = async () => { try { const f = new File([ER.blob], ER.name, {type: 'video/mp4'}); if (navigator.canShare && navigator.canShare({files: [f]})) { await navigator.share({files: [f], title: ER.name}); return; } } catch (e) { if (e && e.name == 'AbortError') return; } download(); };
    const delOne = () => { const a = S.scenes || []; const k = pSel != null && a[pSel] ? pSel : (ctx.pieceAt(ctx.T) || {}).k; if (k == null) return; setPSel(null); ctx.delPiece(k); };
    // свернуть интерфейс: потянуть подпись ленты вниз; вернуть: полоска снизу
    const pull = (e, open) => { const y0 = PY(e); let done = false; const mv = (ev) => { const dy = PY(ev) - y0; if (!done && (open ? dy < -18 : dy > 30)) { done = true; setHid(!open); } }; const up = (ev) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (open && !done) setHid(false); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); };
    const tog = <div className="st-view sm">{[['pc', tr('ПК', 'PC')], ['mobile', tr('Телефон', 'Phone')]].map(([k, l]) => <button key={k} className={(k == 'pc') == pc ? 'on' : ''} onClick={() => { setView(k); LSset('video_view', k); }}>{l}</button>)}</div>;
    // настройки (одинаковые на ПК и телефоне)
    const setBox = <div className="st-set" onPointerDown={(e) => e.stopPropagation()}>
      <span>{tr('Вид', 'View')}</span>{tog}
      <span>{tr('Подсказки', 'Hints')}</span><button className="st-sw" onClick={() => setPref({hints: !hints})}>{hints ? tr('Скрыть подсказки', 'Hide hints') : tr('Показать подсказки', 'Show hints')}</button>
      <span>{tr('Цвет', 'Color')}</span><div className="st-cols">{ACCS.map((c) => <button key={c} className={acc == c ? 'on' : ''} style={{background: c}} onClick={() => setPref({acc: c})}/>)}</div>
      <span>{tr('Монтаж', 'Editing')}</span>
      <button className={'st-sw' + (prefs.autoSplit !== false ? ' on' : '')} onClick={() => setPref({autoSplit: prefs.autoSplit === false})}>{prefs.autoSplit !== false ? '✓ ' : ''}{tr('Раскладывать на сцены сам', 'Auto split into scenes')}</button>
      <button className={'st-sw' + (prefs.joinAny ? ' on' : '')} onClick={() => setPref({joinAny: !prefs.joinAny})}>{prefs.joinAny ? '✓ ' : ''}{tr('Склеивать разные сцены', 'Join different scenes')}</button>
      <span>{tr('Язык', 'Language')}</span><div className="st-view sm">{[['ru', 'Русский'], ['en', 'English']].map(([k, l]) => <button key={k} className={lang() == k ? 'on' : ''} onClick={() => setPref({lang: k})}>{l}</button>)}</div>
    </div>;
    const rootStyle = {'--acc': acc, '--accr': [1, 3, 5].map((i) => parseInt(acc.slice(i, i + 2), 16)).join(',')};
    const expBox = ER ? <div className="st-exp" onClick={() => ctx.setExportRes(null)}><div onClick={(e) => e.stopPropagation()}>
        <b>{tr('Готово', 'Done')}: {ER.name} · {(ER.blob.size / 1e6).toFixed(1)} МБ</b>
        <video src={ER.url + '#t=0.05'} poster={ER.poster || undefined} preload="metadata" controls playsInline/>
        <div className="row">{mobileOS && navigator.canShare ? <><button className="lime" onClick={share}>{tr('Поделиться', 'Share')}</button><button onClick={download}>{tr('Скачать', 'Download')}</button></> : <button className="lime" onClick={download}>{tr('Скачать', 'Download')}</button>}<button onClick={() => ctx.setExportRes(null)}>{tr('Закрыть', 'Close')}</button></div>
      </div></div> : null;
    const pieceSel = pSel != null && (S.scenes || [])[pSel];

    // ===== ПК на широком экране: колонка функций слева, плеер по центру, фразы или процесс справа, лента снизу =====
    if (pc && !ROT && vw.w >= 1000 && vw.w > vw.h) {
      const proc = vizOn || (B && B.k == 'export'), side = proc || (S.src && S.ai); ctx.wide = true;
      return <div className={'st min pcw' + (side ? ' side' : '')} style={rootStyle}
        onPointerDownCapture={(e) => { if (gear && !(e.target.closest && e.target.closest('.st-set, .st-gear'))) { e.stopPropagation(); e.preventDefault(); swallow.current = true; setGear(false); } }}
        onClickCapture={(e) => { if (swallow.current) { swallow.current = false; e.stopPropagation(); e.preventDefault(); } }}>
        <aside className="st-pcl">
          <div className="st-logo">Video</div>
          <button className="st-ob lime st-add" onClick={() => ctx.fileRef.current && ctx.fileRef.current.click()}>＋ {tr('Добавить видео', 'Add video')}</button>
          <AiSheet ctx={ctx} inline off={!S.src}/>
          <div className="st-pcfoot">
            {flag('export') ? <button className="st-ob st-pcexp" onClick={() => (pieceSel ? ctx.exportPiece(pSel) : ctx.exportMp4())} disabled={!!B || !S.src} title={pieceSel ? tr('Сохранится только выделенный кусок', 'Only the selected piece will be saved') : ''}>⬇ {pieceSel ? tr('Экспорт куска', 'Export piece') : tr('Экспорт MP4', 'Export MP4')}{pieceSel ? <i className="st-dot"/> : null}</button> : null}
            <div className="st-pcrow">
              <div style={{position: 'relative'}}><button className={'st-gear' + (gear ? ' on' : '')} onClick={() => { setGear(!gear); setTst(false); }} title={tr('Настройки', 'Settings')}>⚙</button>{gear ? setBox : null}</div>
              {tog}
            </div>
          </div>
        </aside>
        <main className="st-pcc">
          <PlayerBox ctx={ctx} bare noMic sel={pFocus ? pSel : null} swipeRef={swipeRef} onCollapse={pFocus ? () => collapseRef.current && collapseRef.current() : null} onPlaying={(on) => playIc.current(on)} under={<PcBar ctx={ctx} playRef={playIc}/>} reserve={54}/>
          {ctx.toastS && ctx.toastS.on ? <div className="st-note">{ctx.toastS.t}</div> : null}
          {fastMsg ? <div className="st-note" style={ctx.toastS && ctx.toastS.on ? {transform: 'translate(-50%, -36px)'} : null}>{fastMsg}</div> : null}
        </main>
        {vizOn ? <div className="st-pcside st-proc"><AiViz ctx={ctx} acc={acc}/></div> : proc ? <ProcessPanel busy={B}>{flag('fx') ? <FxStage ctx={ctx} proc/> : null}</ProcessPanel> : side ? <ResultPanel ctx={ctx}/> : null}
        {S.src && flag('strip') ? <section className="st-pcb">
          <div className="st-pctools">
            <button onClick={() => floatAct('undo')} title={tr('Отменить', 'Undo')} aria-label={tr('Отменить', 'Undo')}>{IC.undo}</button>
            <button onClick={() => floatAct('redo')} title={tr('Повторить', 'Redo')} aria-label={tr('Повторить', 'Redo')}>{IC.redo}</button>
            <button onClick={() => floatAct('del')} title={tr('Удалить кусок (выделенный или под бегунком)', 'Delete piece (selected or under playhead)')} aria-label={tr('Удалить', 'Delete')}>{IC.del}</button>
            <button onClick={() => floatAct('smart')} title={tr('Умный разрез: резать по ближайшей смене кадра', 'Smart cut at the nearest shot change')} aria-label={tr('Умный разрез', 'Smart cut')}>{IC.smart}</button>
          </div>
          <MinStrip ctx={ctx} sel={pSel} setSel={setPSel} leaving={leaving} onPull={() => {}} onFocus={setPFocus} collapseRef={collapseRef} zoomRef={zoomRef}/>
        </section> : null}
        {expBox}
        {common}
      </div>;
    }
    return <div className="st min" style={rootStyle}
      onPointerDownCapture={(e) => { if ((gear || tst || aiOpen) && !(e.target.closest && e.target.closest('.st-set, .st-gear, .st-float'))) { e.stopPropagation(); e.preventDefault(); swallow.current = true; setGear(false); setTst(false); setAiOpen(false); return; }
        // два пальца в любом месте экрана: растянуть или сжать ленту
        gpts.current.set(e.pointerId, PX(e)); const done = (ev) => { gpts.current.delete(ev.pointerId); if (gpts.current.size < 2) { window.removeEventListener('pointermove', gmv, true); if (!gpts.current.size) { window.removeEventListener('pointerup', done, true); window.removeEventListener('pointercancel', done, true); setTimeout(() => { if (!gpts.current.size) { gpinch.current = null; window.__pinch = false; } }, 60); } } };
        const gmv = (ev) => { if (!gpts.current.has(ev.pointerId)) return; gpts.current.set(ev.pointerId, PX(ev)); const v = [...gpts.current.values()]; if (v.length == 2 && gpinch.current && zoomRef.current) { ev.preventDefault(); ev.stopPropagation(); zoomRef.current.at(gpinch.current.z * Math.abs(v[0] - v[1]) / gpinch.current.d, gpinch.current.ax); } };
        if (gpts.current.size == 1) { window.addEventListener('pointerup', done, true); window.addEventListener('pointercancel', done, true); }
        if (gpts.current.size == 2 && zoomRef.current) { const v = [...gpts.current.values()]; gpinch.current = {d: Math.max(20, Math.abs(v[0] - v[1])), z: zoomRef.current.z(), ax: zoomRef.current.ax((v[0] + v[1]) / 2)}; window.__pinch = true; window.addEventListener('pointermove', gmv, {capture: true, passive: false}); e.stopPropagation(); } }}
      onClickCapture={(e) => { if (swallow.current) { swallow.current = false; e.stopPropagation(); e.preventDefault(); } }}
      onPointerDown={(e) => { if (e.target === e.currentTarget && S.src && swipeRef.current) swipeRef.current(e); }}>
      <div className={'st-area' + (pc ? ' soft' : '') + (fxAct || vizOn ? ' fxon' : '') + (hid ? ' hid' : '') + (S.src && flag('strip') && !pc ? ' wstrip' : '') + (ROT ? ' rot' : '')} style={{width: AW, height: AH, flex: 'none'}}>
        <div className="st-zoom"><PlayerBox ctx={ctx} bare sel={pFocus ? pSel : null} onHide={(h) => S.src && setHid(h)} swipeRef={swipeRef} onCollapse={pFocus ? () => collapseRef.current && collapseRef.current() : null}/></div>
        {S.src && flag('strip') ? <MinStrip ctx={ctx} sel={pSel} setSel={setPSel} leaving={leaving} onPull={(e) => pull(e, false)} onFocus={setPFocus} collapseRef={collapseRef} zoomRef={zoomRef}/> : null}
        {S.src && flag('strip') ? X10(<MinStrip ctx={ctx} sel={pSel} setSel={() => {}} leaving={leaving}/>, 'sx') : null}
        <div className={'st-tools' + (pc ? '' : ' ph')}>
          {S.src ? <div className="row">
            <button className="st-ob lime" onClick={() => ctx.fileRef.current && ctx.fileRef.current.click()}>＋ {pc ? tr('Добавить видео', 'Add video') : tr('Видео', 'Video')}</button>
            <button className={'st-ob st-aib' + (aiOpen ? ' on' : '')} onClick={() => { setAiOpen((x) => !x); setGear(false); }}>{tr('ИИ-монтаж', 'AI edit')}</button>
            {flag('export') ? <button className="st-ob" onClick={() => (pSel != null && (S.scenes || [])[pSel] ? ctx.exportPiece(pSel) : ctx.exportMp4())} disabled={!!B}>⬇ {pc ? tr('Экспорт MP4', 'Export MP4') : 'MP4'}{pSel != null && (S.scenes || [])[pSel] ? <i className="st-dot" title={tr('Только выделенный кусок', 'Selected piece only')}/> : null}</button> : null}{flag('export') ? X10(<button className="st-ob">⬇ MP4</button>, 'ex') : null}
          </div> : null}
        </div>
        {S.src && flag('menu') ? <div className={'st-float' + (fpos.side == 'l' ? ' l' : '')} style={{top: (fpos.y * 100) + '%'}} onPointerDown={floatDown} onClickCapture={(e) => { e.stopPropagation(); e.preventDefault(); }}>
          <button data-act="undo" title={tr('Отменить', 'Undo')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg></button>
          <button data-act="redo" title={tr('Повторить', 'Redo')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/></svg></button>
          <button data-act="del" title={tr('Удалить', 'Delete')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
          <button data-act="smart" title={tr('Умный разрез', 'Smart cut')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/></svg></button>
        </div> : null}
        {S.src && flag('menu') ? X10(<div className={'st-float' + (fpos.side == 'l' ? ' l' : '')} style={{top: (fpos.y * 100) + '%'}}  >
          <button data-act="undo" title={tr('Отменить', 'Undo')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg></button>
          <button data-act="redo" title={tr('Повторить', 'Redo')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/></svg></button>
          <button data-act="del" title={tr('Удалить', 'Delete')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
          <button data-act="smart" title={tr('Умный разрез', 'Smart cut')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/></svg></button>
        </div>, 'fx_') : null}
        <div className="st-togr" style={{display: 'flex', gap: 6, alignItems: 'flex-start'}}>
          <div style={{position: 'relative'}}><button className={'st-gear' + (gear ? ' on' : '')} onClick={() => { setGear(!gear); setTst(false); }} title={tr('Настройки', 'Settings')}>⚙</button>
          {gear ? setBox : null}</div></div>
        {S.src && aiOpen ? <><div className="st-dim"/><AiSheet ctx={ctx} onClose={() => setAiOpen(false)}/></> : null}
        {S.src && hid && hint && hints ? <div className="st-hint"><span className="ar">↑</span>{tr('Свайп вверх: вернуть', 'Swipe up to return')}</div> : null}
        {ctx.toastS && ctx.toastS.on ? <div className={'st-note' + (hid ? ' low' : '')}>{ctx.toastS.t}</div> : null}
        {fastMsg ? <div className={'st-note' + (hid ? ' low' : '')} style={ctx.toastS && ctx.toastS.on ? {transform: 'translate(-50%, -36px)'} : null}>{fastMsg}</div> : null}
        {S.src && flag('fx') ? <FxStage ctx={ctx} onActive={setFxAct}/> : null}
        {S.src && vizOn ? <AiViz ctx={ctx} acc={acc} overlay tail={vizTail}/> : null}
        {S.src && flag('fx') ? X10(<FxStage ctx={ctx} onActive={() => {}}/>, 'ax') : null}
      </div>
      {expBox}
      {common}
    </div>;
  }

  if (pc) return <div className="st pc">
    <aside className="st-left">
      <div className="st-logo">Video<span>монтаж с ИИ</span></div>
      <div className="st-files">{fileBtns}</div>
      {tabs}
      <div style={{flex: 1}}/>
      {toggle}
    </aside>
    <main className="st-center"><PlayerBox ctx={ctx}/></main>
    <aside className="st-right">{panel}{voice}</aside>
    {common}
  </div>;

  const pH = S.src ? Math.round(Math.min(vw.h * (showFx ? 0.24 : ctx.comp.width > ctx.comp.height ? 0.32 : 0.44), vw.w * ctx.comp.height / ctx.comp.width)) : Math.round(vw.h * 0.3);
  return <div className="st mob">
    <div className="st-top"><div className="st-logo">Video</div><div className="st-files">{fileBtns}</div></div>
    <PlayerBox ctx={ctx} maxH={pH}/>
    {tabs}
    {panel}
    {voice}
    {pcAuto ? toggle : null}
    {common}
  </div>;
}
