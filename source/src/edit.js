// Модель монтажа: куски исходника в нужном порядке (сцены), из них вычитаются вырезанные фразы, паузы и отрезки.
// Время исходника в секундах.
export const COLORS = ['#FF7A1A', '#3D8BFF', '#8B6CFF', '#FF4FA3', '#C6FF3D', '#FFB23D'];
const PAD = 0.08, GAP = 0.6, PAUSE = 0.45;
import {fixZoom} from './ai/zoom.js';

// фразы из слов: новая после паузы больше 0,6 с или после . ! ? …
export function buildPhrases(words) {
  const out = []; let cur = null;
  (words || []).forEach((w, i) => {
    const prev = words[i - 1];
    if (!cur || w.s - prev.e > GAP || /[.!?…]$/.test(prev.w)) { cur = {id: out.length, s: w.s, e: w.e, ws: []}; out.push(cur); }
    cur.e = Math.max(cur.e, w.e); cur.ws.push(w);
  });
  return out.map((p) => ({id: p.id, s: p.s, e: p.e, text: p.ws.map((w) => w.w).join(' ')}));
}

// паузы в речи (тишина между словами), кроме тех, что ИИ попросил сохранить
export function pausesOf(S) {
  const w = S.words || [], out = [];
  if (!w.length) return out;
  const keep = S.keep || [];
  const add = (a, b) => { if (b - a <= PAUSE) return; if (keep.some((k) => k.s < b && k.e > a)) return; out.push({s: a, e: b}); };
  add(0, w[0].s - PAD);
  for (let i = 1; i < w.length; i++) add(w[i - 1].e + PAD, w[i].s - PAD);
  add(w[w.length - 1].e + PAD, S.dur);
  return out;
}

// что вычитается из кусков: выброшенные фразы, паузы (если включено), ручные отрезки
function holes(S) {
  const out = [];
  const P = (S.phr || []).slice().sort((a, b) => a.s - b.s), drop = new Set(S.drop || []);
  P.forEach((p, i) => {
    if (!drop.has(p.id)) return;
    const prevE = i > 0 ? P[i - 1].e : 0, nextS = i < P.length - 1 ? P[i + 1].s : S.dur;
    out.push({s: Math.max(prevE, p.s - PAD), e: Math.min(nextS, p.e + PAD)});
  });
  if (S.removePauses) out.push(...pausesOf(S));
  (S.cuts || []).forEach((c) => out.push({s: c.s, e: c.e}));
  return out;
}
function subtract(r, hs) {
  let parts = [[r.s, r.e]];
  for (const h of hs) { const n = []; for (const [a, b] of parts) { if (h.e <= a || h.s >= b) { n.push([a, b]); continue; } if (h.s > a) n.push([a, h.s]); if (h.e < b) n.push([h.e, b]); } parts = n; }
  return parts.filter(([a, b]) => b - a > 0.04);
}

// ролик из списка кусков исходника (в их порядке)
export function buildRanges(S, ranges) {
  const hs = holes(S), segs = []; let o = 0;
  // zl/fb: уровень зума и рамка лица куска ИИ-монтажа (куски с разным уровнем не сливаются)
  ranges.forEach((r) => { const v = r.v || 0, zx = r.zl ? {zl: r.zl, ...(r.fb ? {fb: r.fb} : {}), ...(r.lm ? {lm: r.lm} : {})} : null; (v ? [[r.s, r.e]] : subtract(r, hs)).forEach(([s, e]) => { const L = segs[segs.length - 1]; if (L && (L.v || 0) == v && Math.abs(L.e - s) < 0.002 && L.zl == (zx && zx.zl)) L.e = e; else segs.push({s, e, ...(v ? {v} : {}), ...(zx || {})}); }); });
  if (segs.some((g) => g.zl)) segs.splice(0, segs.length, ...fixZoom(segs, S.vw > S.vh));
  segs.forEach((g) => { g.o = o; o += g.e - g.s; });
  const mapOut = (t, v = 0) => { for (const g of segs) if ((g.v || 0) == v && t >= g.s - 0.001 && t <= g.e + 0.001) return g.o + Math.max(0, t - g.s); return null; };
  const words = [];
  segs.forEach((g) => !g.v && (S.words || []).forEach((w) => { const m = w.s + Math.min(0.05, (w.e - w.s) / 2); if (m >= g.s && m < g.e) words.push({...w, os: g.o + w.s - g.s, oe: g.o + Math.min(w.e, g.e) - g.s}); }));
  words.sort((a, b) => a.os - b.os);
  const chunks = []; let cur = [];
  for (const x of words) { const last = cur[cur.length - 1]; if (cur.length && (cur.length >= 3 || x.os - last.oe > 0.6 || /[.,!?…;:]$/.test(last.w))) { chunks.push(cur); cur = []; } cur.push(x); }
  if (cur.length) chunks.push(cur);
  chunks.forEach((c, i) => { c.s = c[0].os; c.e = i < chunks.length - 1 ? Math.min(chunks[i + 1][0].os, c[c.length - 1].oe + 0.6) : c[c.length - 1].oe + 0.6; });
  return {segs, outDur: o, words, chunks, mapOut};
}

// порядок кусков: сцены в выбранном порядке без удалённых, иначе весь ролик
export function baseRanges(S) {
  const sc = S.scenes || [];
  // простой режим: куски по порядку, из любого из загруженных видео
  if (S.vids && S.vids.length) return sc.length ? sc.map((p) => ({s: p.s, e: p.e, v: p.v || 0, ...(p.zl ? {zl: p.zl, fb: p.fb, lm: p.lm} : {})})) : [{s: 0, e: S.dur}];
  if (sc.length > 1 && S.scOrder) { const dr = new Set(S.scDrop || []); return S.scOrder.filter((i) => sc[i] && !dr.has(i)).map((i) => ({s: sc[i].s, e: sc[i].e})); }
  return [{s: 0, e: S.dur}];
}

export function derive(S) {
  if (!S.dur) return {pieces: [], segs: [], outDur: 0, words: [], chunks: [], inserts: [], phrSegs: [], mapOut: () => 0};
  const r = buildRanges(S, baseRanges(S));
  const phrSegs = [];
  (S.phr || []).forEach((p) => { const o = r.mapOut(p.s + Math.min(0.05, (p.e - p.s) / 2)); if (o != null) phrSegs.push({id: p.id, o, d: p.e - p.s}); });
  phrSegs.sort((a, b) => a.o - b.o);
  const mapOut = (t, vi = 0) => { const v = r.mapOut(t, vi); if (v != null) return v; const nx = r.segs.find((g) => (g.v || 0) == vi && g.s > t); return nx ? nx.o : r.outDur; };
  return {...r, pieces: r.segs.map((g) => ({s: g.s, e: g.e, keep: true})), inserts: [], phrSegs, mapOut};
}

// отдельный ролик из фраз (для «На 3 ролика»): куски фраз по времени
export function segsFor(S, ids) {
  const P = new Map((S.phr || []).map((p) => [p.id, p]));
  const list = ids.map((id) => P.get(id)).filter(Boolean).sort((a, b) => a.s - b.s);
  const ranges = [];
  list.forEach((p) => { const s = Math.max(0, p.s - PAD), e = Math.min(S.dur, p.e + PAD), L = ranges[ranges.length - 1]; if (L && s - L.e < 0.7) L.e = e; else ranges.push({s, e}); });
  return buildRanges({...S, drop: []}, ranges);
}
// отдельный отрезок исходника (сцена)
export function segsForRange(S, a, b) { return buildRanges(S, [{s: a, e: b}]); }

export function lineModel(S) { return {rows: [], segs: [], total: S.dur || 1}; }
