// Интерфейс Video = демо «Просмотр: 10 функций» один в один (разметка и анимации из demoMarkup.js и demo.css).
// Здесь только данные (фразы, кадр из ролика) и обработчики. Экран перерисовывается только при смене данных,
// а не на каждом кадре видео: поэтому ничего не дёргается.
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Player} from '@remotion/player';
import {Montage} from '../Montage.jsx';
import {LAYOUT, CHIP, SCREENS} from './demoMarkup.js';
import {SCREENS_REAL as SCR} from './screens.js';
import {lineModel} from '../edit.js';
import './demo.css';
import {drawFx} from './fxlib.js';
const FXLEN = 2.4 * 1.55 * 1000;
const FX_IDLE_FN = [0, 1, 2, 7];

const M = [
  {label: 'Перестановка', title: 'Перестановка фраз', badge: '0.4 с · 4 переноса', cmd: '«Последнюю фразу в начало»'},
  {label: 'Лучшие дубли', title: 'Лучшие дубли', badge: '0.5 с · 5 дублей', cmd: '«Оставь лучшие дубли»'},
  {label: 'Сократить', title: 'Сократи до 15 с', badge: '0.5 с · −27 с', cmd: '«Сократи до 15 секунд»'},
  {label: 'На 3 ролика', title: 'Разбей на 3 ролика', badge: '0.6 с · 3 ролика', cmd: '«Разбей на три ролика»'},
  {label: 'Нарезка на сцены', title: 'Нарезка на сцены', badge: '0.3 с · 6 сцен', cmd: '«Нарежь на сцены»'},
  {label: 'Скачать сцены', title: 'Скачать сцены', badge: '0.8 с · 3 файла', cmd: '«Скачай сцены 2, 3 и 5»'},
  {label: 'Сцены-анимации', title: 'Сцены-анимации', badge: '0.4 с · 2 анимации', cmd: '«Добавь интро и текст»'},
  {label: 'Субтитры', title: 'Анимации субтитров', badge: '5 стилей · live', cmd: '«Покажи стили субтитров»'},
  {label: 'Переходы', title: 'Переходы', badge: '0.3 с · 3 перехода', cmd: '«Поставь переходы»'},
  {label: 'Тип монтажа', title: 'Тип монтажа: СДВГ', badge: '0.4 с · 16 склеек', cmd: '«Сделай СДВГ монтаж»'},
];
// тексты демо, пока не загружено своё видео
const DEMO_P = {
  0: ['Привет, я Юрий.', 'Сегодня про монтаж.', 'Это займёт минуту.', 'Подпишись, чтобы не пропустить!'],
  2: ['Привет, это обзор новой камеры.', 'Я долго её ждал, наверное месяц.', 'Главное: она снимает 4K в темноте.', 'Кстати, коробка тоже красивая.', 'Ну и цвет мне нравится, синий.', 'Ссылка в описании.'],
  3: ['Три ошибки новичка в съёмке.', 'Первая: снимать против света.', 'Вторая: дрожащие руки.', 'Решение: упор локтями в корпус.', 'Третья: забыть про звук.', 'Петличка за 500 рублей спасает.'],
};
const MOCK = '<div class="hd"></div><div class="bd"></div>';
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);
// Раскладка для ПК: те же блоки демо, разложенные по бокам от видео
function splitLayout(h) {
  const i1 = h.indexOf('<div class="chips"'), i2 = h.indexOf('<div data-touchstart'), i3 = h.indexOf('<div style="display: flex; gap: 10px; margin: 8px 24px 10px'), i4 = h.indexOf('<div data-click="voice"');
  const head = h.slice(h.indexOf('>') + 1, i1), chips = h.slice(i1, i2), screen = h.slice(i2, i3), btns = h.slice(i3, i4), voice = h.slice(i4, h.lastIndexOf('</div>'));
  return {head, chips: chips.replace('overflow-x: auto; padding: 0 24px; height: 40px;', 'flex-wrap: wrap; padding: 0 24px; height: auto; row-gap: 8px;'), screen, btns, voice};
}
const COL = 'width: 390px; box-sizing: border-box; background: #0B0B0F; color: #F4F4F6; font-family: Inter, system-ui, sans-serif; display: flex; flex-direction: column;';
const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };

// кадр из ролика для карточки видео: 684×380, по центру лица
async function grabThumb(src, faces) {
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  await new Promise((r) => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 4000); });
  if (!v.videoWidth) return null;
  await new Promise((r) => { v.onseeked = r; v.currentTime = (v.duration || 2) * 0.35; setTimeout(r, 2500); });
  const W = 684, H = 380, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const sc = Math.max(W / v.videoWidth, H / v.videoHeight) * 1.0;
  const f = (faces || [])[0];
  // лицо в координатах 1080×1920 → кадр видео
  const fy = f ? (f.y + f.h * 0.45) / 1920 * v.videoHeight : v.videoHeight * 0.35;
  const dw = v.videoWidth * sc, dh = v.videoHeight * sc;
  const oy = Math.max(H - dh, Math.min(0, H * 0.42 - fy * sc));
  g.drawImage(v, (W - dw) / 2, oy, dw, dh);
  v.removeAttribute('src'); v.load();
  return c.toDataURL('image/jpeg', 0.8);
}

export default function DemoApp({ctx}) {
  const {S} = ctx;
  const mode = ctx.fn || 0, setMode = ctx.setFn;
  const [play, setPlay] = useState(false);
  const [dir, setDir] = useState('40px');
  const [liked, setLiked] = useState(() => LSget('ai_montage_liked', {}) || {});
  const [only, setOnly] = useState(false);
  const [thumb, setThumb] = useState(null);
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [scale, setScale] = useState(1);
  const [view, setView] = useState(() => LSget('video_view', 'auto'));
  const [vw, setVw] = useState({w: window.innerWidth, h: window.innerHeight});
  const rootRef = useRef(null), sx = useRef(null), inputRef = useRef(null);
  // анимации событий: активное событие играет ~3.7 с, экспорт идёт по реальному прогрессу, в покое лента фраз за видео
  const [fxOn, setFxOn] = useState(false);
  const fxRef = useRef({}), cvRef = useRef(null), thumbImg = useRef(null);
  useEffect(() => { if (!ctx.fx) return; fxRef.current.t0 = performance.now(); setFxOn(true); const t = setTimeout(() => setFxOn(false), FXLEN); return () => clearTimeout(t); }, [ctx.fx && ctx.fx.key]);
  // перетаскивание видео в окно
  const [drag, setDrag] = useState(false);
  useEffect(() => {
    let n = 0;
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const enter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); n++; setDrag(true); };
    const over = (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
    const leave = (e) => { if (!hasFiles(e)) return; n = Math.max(0, n - 1); if (!n) setDrag(false); };
    const drop = (e) => {
      if (!hasFiles(e)) return; e.preventDefault(); n = 0; setDrag(false);
      const f = [...e.dataTransfer.files].find((x) => /^video\//.test(x.type) || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(x.name));
      if (!f) return;
      ctx.onFile({target: {files: [f], value: ''}});
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [ctx.onFile]);
  const dropLayer = drag ? <div style={{position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(11,11,15,.85)', border: '3px dashed #C6FF3D', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', color: '#C6FF3D', font: '800 22px Unbounded,Inter,sans-serif'}}>Отпусти видео здесь</div> : null;

  useEffect(() => { const f = () => { setScale(Math.min(window.innerWidth / 390, window.innerHeight / 844)); setVw({w: window.innerWidth, h: window.innerHeight}); }; f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  // событие функции: анимация её экрана играет один раз (как один цикл демо), потом спокойное новое состояние
  useEffect(() => { if (!S.anim) return; setPlay(true); const t = setTimeout(() => setPlay(false), 3700); return () => clearTimeout(t); }, [S.anim && S.anim.key]);
  useEffect(() => { if (!thumb) { thumbImg.current = null; return; } const im = new Image(); im.onload = () => { thumbImg.current = im; }; im.src = thumb; }, [thumb]);
  useEffect(() => { setThumb(null); if (!S.src) return; let ok = true; grabThumb(S.src, S.faces).then((u) => { if (ok && u) setThumb(u); }); return () => { ok = false; }; }, [S.src, S.faces && S.faces.length]);

  const list = useMemo(() => { const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]; if (only) { const l = all.filter((i) => liked[i]); if (l.length) return l; } return all; }, [only, liked]);
  const cur = list.indexOf(mode) < 0 ? list[0] : mode;
  const go = (step) => { let p = list.indexOf(cur); p = (p + step + list.length) % list.length; setDir(step > 0 ? '40px' : '-40px'); setMode(list[p]); };

  // фразы ролика (тексты строк); для экрана «Перестановка» последняя фраза идёт четвёртой (её и переносит анимация)
  const texts = useMemo(() => (ctx.phrases || []).map((p) => p.map((w) => w.w).join(' ')).filter(Boolean), [ctx.phrases]);
  const pFor = (i) => {
    const d = DEMO_P[i]; if (!d) return [];
    if (!texts.length) return d.map(esc);
    const n = d.length, src = i == 0 && texts.length > 3 ? [texts[0], texts[1], texts[2], texts[texts.length - 1]] : texts;
    return Array.from({length: n}, (_, k) => esc(cut(src[k % src.length], i == 0 ? 34 : 38)));
  };

  const pcFlag = view == 'pc' || (view == 'auto' && vw.w >= 1000 && vw.w > vw.h * 1.2);
  const html = useMemo(() => {
    const only2 = only && list.length < 10, nLiked = Object.keys(liked).filter((k) => liked[k]).length, isLiked = !!liked[cur];
    const pv = (thumb ? `<img src="${thumb}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block">` : MOCK) +
      (S.src ? '' : '<span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:9px 14px;border-radius:999px;background:#C6FF3D;color:#0B0B0F;font-size:13px;font-weight:800;white-space:nowrap;z-index:2">＋ Своё видео</span>');
    const chips = (only2 ? list : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]).map((i) => CHIP({i, label: M[i].label, liked: !!liked[i], bg: i === cur ? '#C6FF3D' : '#17171D', fg: i === cur ? '#0B0B0F' : (liked[i] ? '#C6FF3D' : '#F4F4F6')}, {})).join('');
    const cmd = (ctx.rec || ctx.cmd) ? `<span style="font-size: 15px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">${esc(ctx.cmd || '…')}</span>` : `<span style="font-size: 15px; font-weight: 500; white-space: nowrap; color: #5A5A6A">Скажи или напиши правку</span>`;
    const v = {
      say: ctx.busy ? esc(ctx.busy.t) : (ctx.rec ? 'Слушаю…' : 'Голосом или текстом'), sayColor: ctx.busy ? '#C6FF3D' : '#A1A1AA', pos: list.indexOf(cur) + 1, total: list.length, title: M[cur].title, chips, cmd,
      onlyLabel: only2 ? 'Все варианты' : 'Мои: ' + nLiked, onlyBg: only2 ? '#C6FF3D' : 'transparent', onlyFg: only2 ? '#0B0B0F' : '#F4F4F6', onlyBorder: only2 ? '#C6FF3D' : '#3A3A46',
      likeLabel: isLiked ? 'В отмеченных' : 'Отметить', likeBg: isLiked ? '#C6FF3D' : 'transparent', likeFg: isLiked ? '#0B0B0F' : '#C6FF3D', likeFill: isLiked ? '#0B0B0F' : 'none',
    };
    const real = S.phr && S.phr.length;
    const exporting = ctx.busy && /MP4/.test(ctx.busy.t || '');
    const fxMode = (fxOn && ctx.fx) ? 'ev' : exporting ? 'export' : (!ctx.busy && real && FX_IDLE_FN.includes(cur)) ? 'idle' : null;
    const anim = S.anim && S.anim.fn == cur ? S.anim : null;
    let scr;
    try { scr = real ? SCR[cur]({S, model: lineModel(S), anim, play: play && !!anim, busy: !!ctx.busy, pv, badge: anim ? anim.badge : '', dur: ctx.fmt(ctx.R.outDur), fmt: ctx.fmt, edir: dir, progress: ctx.prog, R: ctx.R}) : null; } catch (er) { console.error(er); scr = null; }
    const BT = ctx.busy ? ctx.busy.t + ' ' + (ctx.busy.s || '') : '';
    const stI = !ctx.busy ? -1 : /Claude|DeepSeek|дизайн|графи/i.test(BT) ? 3 : /разбира|речь|сцен/i.test(BT) ? 2 : /слуша|звук/i.test(BT) ? 1 : 0;
    const stages = ['Кадры ролика', 'Звук и речь', 'Сцены, лицо, субтитры', 'Графика монтажа'];
    const steps = stages.map((t, i) => `<div style="display:flex;align-items:center;gap:10px;height:30px;font-size:13px;font-weight:600;color:${i < stI ? '#F4F4F6' : i == stI ? '#C6FF3D' : '#5A5A6A'}"><span style="position:relative;width:18px;height:18px;border-radius:50%;border:2px solid ${i <= stI ? '#C6FF3D' : '#3A3A46'};box-sizing:border-box;flex:none;${i < stI ? 'background:#C6FF3D' : ''}">${i == stI ? '<span class="ring" style="position:absolute;inset:-2px;border-radius:50%;border:2px solid #C6FF3D"></span>' : ''}${i < stI ? '<svg width="10" height="10" viewBox="0 0 24 24" style="position:absolute;left:2px;top:2px" fill="none" stroke="#0B0B0F" stroke-width="4" stroke-linecap="round"><path d="M4 12l5 5L20 6"/></svg>' : ''}</span>${t}${i == stI ? '<span class="dot" style="margin-left:auto"></span>' : ''}</div>`).join('');
    const eqC = ['#C6FF3D', '#3D8BFF', '#8B6CFF', '#FF4FA3', '#FF7A1A'];
    const eq = Array.from({length: 28}, (_, i) => `<span class="bob" style="width:6px;height:${18 + ((i * 37) % 26)}px;border-radius:3px;background:${eqC[i % 5]};animation-delay:${((i * 0.07) % 0.6).toFixed(2)}s"></span>`).join('');
    const pct = Math.round((ctx.busy && ctx.busy.p || 0) * 100);
    const empty = ctx.busy
      ? `<div style="position:absolute;left:0;top:0;width:342px;height:562px">
<div class="pv">${pv}<div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,11,15,0) 40%,rgba(11,11,15,.55))"></div><div class="scan" style="position:absolute;left:0;top:0;width:3px;height:100%;background:#C6FF3D;box-shadow:0 0 18px 4px rgba(198,255,61,.7);z-index:3"></div><div class="wipe" style="position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(198,255,61,.18) 50%,transparent 70%)"></div><div class="pbar"><div style="animation:none;transform:scaleX(${(pct / 100).toFixed(2)});transition:transform .5s"></div></div><div class="ai"><span class="dot"></span>${esc(ctx.busy.t)}</div><div class="spd" style="animation:none">${pct}%</div></div>
<div class="card" style="top:206px;height:236px;padding:16px;box-sizing:border-box"><span class="lbl" style="left:16px;top:14px">ИИ РАЗБИРАЕТ РОЛИК</span><div style="position:absolute;left:16px;right:16px;top:36px;display:flex;align-items:center;justify-content:center;gap:4px;height:46px">${eq}</div><div style="position:absolute;left:16px;right:16px;top:92px">${steps}</div></div>
<div style="position:absolute;left:0;top:504px;width:342px;height:52px;border-radius:10px;overflow:hidden;background:#141419"><div style="position:absolute;left:0;top:0;bottom:0;width:${pct}%;background:linear-gradient(90deg,#3D8BFF,#8B6CFF,#FF4FA3);transition:width .5s;border-radius:10px"></div><div class="wipe" style="position:absolute;inset:0;background:linear-gradient(100deg,transparent 35%,rgba(255,255,255,.35) 50%,transparent 65%)"></div></div>
</div>`
      : `<div class="enter" style="position:absolute;left:0;top:0;width:342px;height:470px;--ed:${dir}">${pcFlag ? '' : `<div class="pv" data-act="upload" style="cursor:pointer">${pv}</div>`}<div class="card" style="top:${pcFlag ? 0 : 206}px;height:236px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;box-sizing:border-box;text-align:center"><span style="font-family:Unbounded,sans-serif;font-weight:800;font-size:17px">Загрузи видео</span><span style="font-size:13px;color:#A1A1AA;line-height:1.5">Перетащи файл в окно или нажми «＋ Своё видео». ИИ разберёт ролик, и функция «${esc(M[cur].title)}» покажет на нём результат.</span></div></div>`;
    v.screen = fxMode ? '<div data-fx style="position:absolute;left:0;top:0;width:342px;height:562px"></div>' : '<div class="' + (ctx.busy ? 'busyon' : (real ? 'idle' : '')) + '">' + (scr || empty) + '</div>';
    fxRef.current.mode = fxMode;
    let out = LAYOUT(v);
    out = out.replace(/<div class="ph"[^>]*><\/div>/, '').replace('0:00 / 0:48', '0:00 / ' + (S.src ? ctx.fmt(ctx.R.outDur || S.dur || 0) : '0:00'));
    if (!ctx.rec && !ctx.busy) out = out.replace(/class="wv"/g, 'class="wv-off"');
    return out;
  }, [cur, dir, only, liked, list, thumb, texts, S, play, ctx.R, ctx.prog, ctx.rec, ctx.cmd, pcFlag, ctx.busy && ctx.busy.t, ctx.busy && ctx.busy.s, ctx.busy && ctx.busy.p, fxOn, ctx.fx && ctx.fx.key]);

  fxRef.current.fx = ctx.fx; fxRef.current.idle = ctx.fxIdle; fxRef.current.busy = ctx.busy;
  // холст анимаций: один на всё время, вставляется в место экрана после каждой перерисовки разметки
  useEffect(() => {
    let cv = cvRef.current;
    if (!cv) { cv = document.createElement('canvas'); const d = Math.min(2.5, window.devicePixelRatio || 1); cv.width = 300 * d; cv.height = 400 * d; cv.style.cssText = 'position:absolute;left:0;top:24px;width:342px;height:456px;display:block'; cv._d = d; cvRef.current = cv; }
    const host = document.querySelector('[data-fx]');
    if (host && cv.parentNode !== host) host.appendChild(cv);
  });
  useEffect(() => {
    let raf = 0;
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const cv = cvRef.current, F = fxRef.current; if (!cv || !cv.isConnected || !F.mode) return;
      const g = cv.getContext('2d'); g.setTransform(cv._d, 0, 0, cv._d, 0, 0);
      const vid = document.querySelector('video') || thumbImg.current, abs = now / 1000;
      if (F.mode == 'ev' && F.fx) drawFx(g, F.fx.name, Math.min(2.4, (now - (F.t0 || now)) / 1000 / 1.55), F.fx.data, abs, vid);
      else if (F.mode == 'export') drawFx(g, 'export', 0, {prog: F.busy ? F.busy.p : 0, lab: F.busy ? F.busy.t : ''}, abs, vid);
      else if (F.mode == 'idle') { const d = F.idle && F.idle(); if (d) drawFx(g, 'idle', 0, d, abs, vid); }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // прокрутка ленты чипов к выбранному, как в демо
  useEffect(() => {
    const r = rootRef.current && rootRef.current.querySelector('#rowRef'); if (!r) return;
    const idx = only && list.length < 10 ? list.indexOf(cur) : cur, b = r.children[idx];
    if (b && r.scrollTo) r.scrollTo({left: Math.max(0, b.offsetLeft - 24), behavior: 'smooth'});
  }, [cur]);

  const onClick = (e) => {
    const da = e.target.closest('[data-act]');
    if (da) { e.stopPropagation(); if (da.dataset.act == 'upload') return ctx.fileRef.current && ctx.fileRef.current.click(); if (da.dataset.act == 'mp4') return S.src && ctx.exportMp4(); return ctx.act(da.dataset.act, da.dataset.arg); }
    const t = e.target.closest('[data-pick],[data-click],.pv');
    if (!t) return;
    if (t.dataset.pick != null) { const i = +t.dataset.pick; setDir(i > cur ? '40px' : '-40px'); setMode(i); return; }
    const a = t.dataset.click;
    if (a == 'prev') return go(-1);
    if (a == 'next') return go(1);
    if (a == 'toggleLike') { const nl = {...liked}; if (nl[cur]) delete nl[cur]; else nl[cur] = true; try { localStorage.setItem('ai_montage_liked', JSON.stringify(nl)); } catch (er) {} setLiked(nl); setMode(cur); return; }
    if (a == 'toggleOnly') { if (Object.keys(liked).length || only) setOnly(!only); return; }
    if (a == 'mic') { e.stopPropagation(); return ctx.mic(); }
    if (a == 'voice') { if (!ctx.cmd) ctx.setCmd(M[cur].cmd.replace(/[«»]/g, '')); setTyping(true); setTimeout(() => inputRef.current && inputRef.current.focus(), 50); return; }
    if (t.classList.contains('pv')) { if (!S.src) ctx.fileRef.current && ctx.fileRef.current.click(); else setOpen(true); }
  };
  const pcAuto = vw.w >= 1000 && vw.w > vw.h * 1.2;
  const pc = view == 'pc' || (view == 'auto' && pcAuto);
  const setViewSave = (v) => { setView(v); try { localStorage.setItem('video_view', JSON.stringify(v)); } catch (e) {} };
  const viewToggle = <div style={{position: 'fixed', right: 12, top: 10, zIndex: 50, display: 'flex', background: '#17171D', borderRadius: 999, padding: 3, gap: 2, font: '700 12px Inter,system-ui,sans-serif'}}>
    {[['pc', '🖥 ПК'], ['mobile', '📱 Телефон']].map(([k, l]) => <button key={k} onClick={() => setViewSave(k)} style={{height: 28, padding: '0 12px', borderRadius: 999, border: 0, cursor: 'pointer', background: (k == 'pc') == pc ? '#C6FF3D' : 'transparent', color: (k == 'pc') == pc ? '#0B0B0F' : '#F4F4F6', font: 'inherit'}}>{l}</button>)}
  </div>;
  const swStart = (e) => { if (!e.target.closest('[data-touchstart],[data-mousedown]')) return; const p = e.touches ? e.touches[0] : e; sx.current = p.clientX; };
  const swEnd = (e) => { if (sx.current == null) return; const p = e.changedTouches ? e.changedTouches[0] : e; const d = p.clientX - sx.current; sx.current = null; if (Math.abs(d) > 40) go(d < 0 ? 1 : -1); };

  const overlays = <>
    <input ref={ctx.fileRef} type="file" accept="video/*" style={{position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none'}} onChange={ctx.onFile}/>
    {ctx.toastS && ctx.toastS.on ? <div className="enter" style={{position: 'fixed', left: '50%', bottom: 40, transform: 'translateX(-50%)', zIndex: 30, padding: '10px 16px', borderRadius: 16, background: ctx.toastS.ai ? '#C6FF3D' : '#fff', color: '#0B0B0F', font: '800 13px Inter,system-ui,sans-serif', maxWidth: '90%', textAlign: 'center'}}>{ctx.toastS.t}</div> : null}
    {typing ? <div style={{position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 25, padding: 12, background: '#17171D', display: 'flex', gap: 8}}>
      <input ref={inputRef} value={ctx.cmd} onChange={(e) => ctx.setCmd(e.target.value)} onKeyDown={(e) => { if (e.key == 'Enter') { ctx.run(ctx.cmd); setTyping(false); } if (e.key == 'Escape') setTyping(false); }} onBlur={() => setTimeout(() => setTyping(false), 150)} placeholder="Скажи или напиши правку…" style={{flex: 1, height: 44, borderRadius: 22, border: '1px solid #3A3A46', background: '#0B0B0F', color: '#fff', padding: '0 16px', font: '600 15px Inter,system-ui,sans-serif', outline: 'none'}}/>
      <button onMouseDown={(e) => e.preventDefault()} onClick={() => { ctx.run(ctx.cmd); setTyping(false); }} style={{width: 44, height: 44, borderRadius: 22, border: 0, background: '#C6FF3D', color: '#0B0B0F', fontSize: 18, fontWeight: 900}}>➜</button>
    </div> : null}
  </>;
  if (pc) {
    const P = splitLayout(html);
    const H = vw.h, sc = Math.min(1.25, (H - 20) / 700);
    const colW = 390 * sc;
    const left = `<div style="${COL} height: ${(H - 20) / sc}px; gap: 0">${P.head}${P.chips}<div style="flex: 1"></div>${P.btns}
      <div style="display: flex; gap: 10px; margin: 0 24px 16px">
        <button data-act="upload" style="flex: 1; height: 48px; border-radius: 14px; border: 0; background: #C6FF3D; color: #0B0B0F; font: 800 15px Inter, sans-serif; cursor: pointer">＋ Своё видео</button>
        <button data-act="mp4" style="flex: 1; height: 48px; border-radius: 14px; border: 0; background: #17171D; color: #F4F4F6; font: 800 15px Inter, sans-serif; cursor: pointer">⬇ Скачать MP4</button>
      </div></div>`;
    const right = `<div style="${COL} height: ${(H - 20) / sc}px; padding-top: 52px">${P.screen}<div style="flex: 1"></div><div style="margin-bottom: 16px">${P.voice}</div></div>`;
    const onPc = (e) => { const a = e.target.closest('[data-act="upload"],[data-act="mp4"]'); if (a) { e.stopPropagation(); if (a.dataset.act == 'upload') ctx.fileRef.current && ctx.fileRef.current.click(); else if (S.src) ctx.exportMp4(); return; } onClick(e); };
    const vidH = H - 20, vidW = Math.min(vidH * 9 / 16, vw.w - 2 * colW - 40);
    return <div style={{position: 'fixed', inset: 0, background: '#0B0B0F', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 10, boxSizing: 'border-box'}}>
      <div style={{width: colW, height: vidH, flex: 'none', overflow: 'hidden'}}><div ref={rootRef} style={{transform: `scale(${sc})`, transformOrigin: 'top left', width: 390}} onClick={onPc} onTouchStart={swStart} onTouchEnd={swEnd} onMouseDown={swStart} onMouseUp={swEnd} dangerouslySetInnerHTML={{__html: left}}/></div>
      <div style={{width: vidW, height: vidW * 16 / 9, flex: 'none', borderRadius: 18, overflow: 'hidden', background: '#000', position: 'relative'}}>
        {S.src ? <Player ref={ctx.player} component={Montage} inputProps={ctx.inputProps} durationInFrames={ctx.durF} fps={ctx.FPS} compositionWidth={1080} compositionHeight={1920} style={{width: '100%', height: '100%'}} controls acknowledgeRemotionLicense/>
          : <div onClick={() => ctx.fileRef.current && ctx.fileRef.current.click()} style={{position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, cursor: 'pointer', color: '#A1A1AA', font: '700 14px Inter,system-ui,sans-serif'}}><i style={{fontStyle: 'normal', fontSize: 40, color: '#C6FF3D'}}>⇩</i><span style={{color: '#F4F4F6', fontWeight: 800, fontSize: 16}}>Перетащи видео сюда</span>или нажми «＋ Своё видео» слева</div>}
      </div>
      <div style={{width: colW, height: vidH, flex: 'none', overflow: 'visible'}}><div style={{transform: `scale(${sc})`, transformOrigin: 'top left', width: 390}} onClick={onPc} onTouchStart={swStart} onTouchEnd={swEnd} onMouseDown={swStart} onMouseUp={swEnd} dangerouslySetInnerHTML={{__html: right}}/></div>
      {viewToggle}
      {overlays}
      {dropLayer}
    </div>;
  }

  return <div style={{position: 'fixed', inset: 0, background: '#0B0B0F', overflow: 'hidden'}}>
    {pcAuto || view != 'auto' ? viewToggle : null}
    {dropLayer}
    <div ref={rootRef} style={{position: 'absolute', left: '50%', top: 0, width: 390, height: 844, marginLeft: -195, transform: `scale(${scale})`, transformOrigin: 'top center'}}
      onClick={onClick} onTouchStart={swStart} onTouchEnd={swEnd} onMouseDown={swStart} onMouseUp={swEnd}
      dangerouslySetInnerHTML={{__html: html}}/>
    <input ref={ctx.fileRef} type="file" accept="video/*" style={{position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none'}} onChange={ctx.onFile}/>
    {ctx.toastS && ctx.toastS.on ? <div className="enter" style={{position: 'fixed', left: '50%', bottom: 96, transform: 'translateX(-50%)', zIndex: 30, padding: '10px 16px', borderRadius: 16, background: ctx.toastS.ai ? '#C6FF3D' : '#fff', color: '#0B0B0F', font: '800 13px Inter,system-ui,sans-serif', maxWidth: '90%', textAlign: 'center'}}>{ctx.toastS.t}</div> : null}
    {typing ? <div style={{position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 25, padding: 12, background: '#17171D', display: 'flex', gap: 8}}>
      <input ref={inputRef} value={ctx.cmd} onChange={(e) => ctx.setCmd(e.target.value)} onKeyDown={(e) => { if (e.key == 'Enter') { ctx.run(ctx.cmd); setTyping(false); } if (e.key == 'Escape') setTyping(false); }} onBlur={() => setTimeout(() => setTyping(false), 150)} placeholder="Скажи или напиши правку…" style={{flex: 1, height: 44, borderRadius: 22, border: '1px solid #3A3A46', background: '#0B0B0F', color: '#fff', padding: '0 16px', font: '600 15px Inter,system-ui,sans-serif', outline: 'none'}}/>
      <button onMouseDown={(e) => e.preventDefault()} onClick={() => { ctx.run(ctx.cmd); setTyping(false); }} style={{width: 44, height: 44, borderRadius: 22, border: 0, background: '#C6FF3D', color: '#0B0B0F', fontSize: 18, fontWeight: 900}}>➜</button>
    </div> : null}
    {open && S.src ? <div style={{position: 'fixed', inset: 0, zIndex: 40, background: 'rgba(0,0,0,.92)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 12}}>
      <div style={{height: 'calc(100% - 70px)', aspectRatio: '9/16', maxWidth: '100%', borderRadius: 18, overflow: 'hidden', background: '#000'}}>
        <Player ref={ctx.player} component={Montage} inputProps={ctx.inputProps} durationInFrames={ctx.durF} fps={ctx.FPS} compositionWidth={1080} compositionHeight={1920} style={{width: '100%', height: '100%'}} controls acknowledgeRemotionLicense/>
      </div>
      <div style={{display: 'flex', gap: 10}}>
        <button onClick={() => setOpen(false)} style={{height: 44, padding: '0 18px', borderRadius: 14, border: 0, background: '#23232C', color: '#fff', font: '800 14px Inter,system-ui,sans-serif'}}>Закрыть</button>
        <button onClick={() => ctx.exportMp4()} style={{height: 44, padding: '0 18px', borderRadius: 14, border: 0, background: '#C6FF3D', color: '#0B0B0F', font: '800 14px Inter,system-ui,sans-serif'}}>Скачать MP4</button>
      </div>
    </div> : null}
  </div>;
}
