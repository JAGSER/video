// Интерфейс Video: плеер, лента фраз, функции. На ПК три колонки, на телефоне плеер сверху.
// Пока ИИ работает, на месте панели живой экран процесса на настоящих данных ролика.
import React, {useEffect, useMemo, useRef, useState, useLayoutEffect} from 'react';
import {Player} from '@remotion/player';
import {Montage} from '../Montage.jsx';
import {drawFx} from './fxlib.js';
import './studio.css';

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

// ===== плеер: держит пропорции видео =====
function PlayerBox({ctx, maxH}) {
  const {S} = ctx, box = useRef(null), [sz, setSz] = useState({w: 0, h: 0});
  const ar = ctx.comp.width / ctx.comp.height;
  useLayoutEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); let w = r.width, h = w / ar; if (h > r.height) { h = r.height; w = h * ar; } setSz({w, h}); }); ro.observe(el); return () => ro.disconnect(); }, [ar]);
  return <div className="st-pbox" ref={box} style={maxH ? {height: maxH} : null}>
    {S.src ? <div className="st-player" style={{width: sz.w, height: sz.h}}>
      <Player key={ar + ':' + (ctx.preview ? ctx.preview.label : 'main')} ref={ctx.player} component={Montage} inputProps={ctx.inputProps} durationInFrames={ctx.durF} fps={ctx.FPS} compositionWidth={ctx.comp.width} compositionHeight={ctx.comp.height} style={{width: '100%', height: '100%'}} controls acknowledgeRemotionLicense clickToPlay/>
      {ctx.preview ? <div className="st-prev">Просмотр: {ctx.preview.label}<button onClick={() => ctx.setPreview(null)}>✕ К монтажу</button></div> : null}
    </div> : <div className="st-drop" onClick={() => ctx.fileRef.current && ctx.fileRef.current.click()}>
      <div className="ar">⇩</div><b>Перетащи видео сюда</b><span>или нажми, чтобы выбрать файл</span><i>вертикальное или горизонтальное, до 5 минут</i>
    </div>}
  </div>;
}

export default function Studio({ctx}) {
  const {S} = ctx;
  const [tab, setTab] = useState(() => LSget('st_tab', 'text'));
  const [sel, setSel] = useState(null);
  const [vw, setVw] = useState({w: window.innerWidth, h: window.innerHeight});
  const [view, setView] = useState(() => LSget('video_view', 'auto'));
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
    {ctx.toastS && ctx.toastS.on ? <div className={'st-toast' + (ctx.toastS.ai ? ' ai' : '')}>{ctx.toastS.t}</div> : null}
    {drag ? <div className="st-dragon">Отпусти видео здесь</div> : null}
  </>;

  // выключенный режим: только полотно с видео и переключатель
  if (ctx.minimal) return <div className={'st min ' + (pc ? 'pc1' : 'mob1')}>
    <div className="st-minbox"><PlayerBox ctx={ctx}/></div>
    {toggle}
    {common}
  </div>;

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
