// Рамки лиц детектором прямо в браузере (Tiny Face Detector из @vladmandic/face-api, веса лежат в приложении).
// Модуль грузится лениво, только при ИИ-монтаже, и попадает в отдельный чанк сборки.
// Если есть встроенный window.FaceDetector (Chrome на Android), пробуем сначала его: он быстрее.
// Не загрузился детектор или лица нет: возвращаем null, монтаж идёт дальше.
import {Input, BlobSource, ALL_FORMATS, CanvasSink} from 'mediabunny';

let netP = null;
async function loadNet() {
  if (netP) return netP;
  netP = (async () => {
    const fa = await import('@vladmandic/face-api/dist/face-api.esm.js');
    const tf = fa.tf;
    try { await tf.setBackend('webgl'); await tf.ready(); } catch (e) { try { await tf.setBackend('cpu'); await tf.ready(); } catch (e2) {} }
    const base = new URL('models/face/', document.baseURI).href;
    const man = await (await fetch(base + 'tiny_face_detector_model-weights_manifest.json')).json();
    // веса: бинарный файл лежит текстом base64 (артефакт не публикует .bin)
    const t = (await (await fetch(base + 'tiny_face_detector_model.b64.0.txt')).text()).trim();
    const b = atob(t), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    const map = tf.io.decodeWeights(u.buffer, man[0].weights);
    await fa.nets.tinyFaceDetector.loadFromWeightMap(map);
    const opt = new fa.TinyFaceDetectorOptions({inputSize: 160, scoreThreshold: 0.35}), optB = new fa.TinyFaceDetectorOptions({inputSize: 320, scoreThreshold: 0.3});
    // big: повторный проход крупнее и мягче, когда на кадре лицо не нашлось (мелкое или наклонённое лицо)
    return async (canvas, big) => { const r = await fa.detectAllFaces(canvas, big ? optB : opt); return r.map((d) => ({x: d.box.x, y: d.box.y, w: d.box.width, h: d.box.height, sc: d.score})); };
  })();
  netP.catch(() => { netP = null; });
  return netP;
}
let nativeOk = null;
async function nativeDetect(canvas) {
  if (nativeOk === false || typeof window.FaceDetector != 'function') return null;
  try { const fd = new window.FaceDetector({fastMode: true, maxDetectedFaces: 3}); const r = await fd.detect(canvas); nativeOk = true; return r.map((d) => ({x: d.boundingBox.x, y: d.boundingBox.y, w: d.boundingBox.width, h: d.boundingBox.height, sc: 1})); }
  catch (e) { nativeOk = false; return null; }
}
export async function detector() {
  if (typeof window.FaceDetector == 'function' && nativeOk !== false) return async (c, big) => (await nativeDetect(c)) ?? (await (await loadNet())(c, big));
  return loadNet();
}

const med = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

// items: [{v, s, e}] (куски по времени исходника). Возвращает для каждого куска рамку [x0,y0,x1,y1] в долях кадра исходника
// (расширена: вверх на 15% высоты лица, вниз на 25%: лоб, подбородок, шея) или null. onSample({v,t,box,thumb}) для живого показа.
export async function measureFaces(vids, items, {onProg, onSample, every: ev0 = 2.5} = {}) {
  // 1 замер на 2,5 с куска (не меньше одного на кусок), не больше ~30 замеров на весь ролик
  const every = Math.max(ev0, items.reduce((a, it) => a + it.e - it.s, 0) / 30);
  const t0 = performance.now();
  let det; try { det = await detector(); } catch (e) { console.warn('faces: детектор не загрузился', e); return {boxes: items.map(() => null), ok: false, ms: performance.now() - t0}; }
  const tLoad = performance.now() - t0;
  const res = items.map(() => []), lum = items.map(() => []); let done = 0;
  // яркость полос кадра (низ 58-86% для титров, верх 5-30%): среднее и разброс яркости 0..1, для выбора тени/обводки/затемнения титров
  const band = (c, y0, y1) => { try { const g = c.getContext('2d', {willReadFrequently: true}), W = c.width, H = c.height, a = Math.floor(H * y0), b = Math.ceil(H * y1), d = g.getImageData(0, a, W, b - a).data; let s = 0, s2 = 0, n = 0;
    for (let i = 0; i < d.length; i += 8) { const L = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; s += L; s2 += L * L; n++; } const m = s / n; return [m, Math.sqrt(Math.max(0, s2 / n - m * m))]; } catch (e) { console.warn("faces band", e && e.message); return null; } };
  const total = items.reduce((a, it) => a + Math.max(1, Math.min(8, Math.round((it.e - it.s) / every))), 0);
  for (let v = 0; v < vids.length; v++) {
    const my = items.map((it, k) => ({it, k})).filter((x) => (x.it.v || 0) == v); if (!my.length) continue;
    const reqs = [];
    for (const {it, k} of my) { const L = it.e - it.s, n = Math.max(1, Math.min(8, Math.round(L / every))); for (let j = 0; j < n; j++) reqs.push({t: it.s + L * (j + 0.5) / n, k}); }
    reqs.sort((a, b) => a.t - b.t);
    try {
      const input = new Input({source: new BlobSource(await (await fetch(vids[v].url)).blob()), formats: ALL_FORMATS});
      const trk = await input.getPrimaryVideoTrack(); if (!trk) continue;
      const W = trk.displayWidth, H = trk.displayHeight, sc = 256 / Math.max(W, H), cw = Math.round(W * sc), ch = Math.round(H * sc);
      const sink = new CanvasSink(trk, {width: cw, height: ch, fit: 'fill', poolSize: 2});
      let i = 0;
      for await (const fr of sink.canvasesAtTimestamps(reqs.map((r) => r.t))) {
        const rq = reqs[i++]; if (!fr) continue;
        let faces = []; try { faces = await det(fr.canvas); if (!faces.length) faces = await det(fr.canvas, true); } catch (e) {}
        // берём самое крупное лицо
        const f = faces.sort((a, b) => b.w * b.h - a.w * a.h)[0];
        const box = f && f.w > cw * 0.04 ? [f.x / cw, f.y / ch, (f.x + f.w) / cw, (f.y + f.h) / ch] : null;
        if (box) res[rq.k].push(box);
        const lb = band(fr.canvas, 0.58, 0.86), lt = band(fr.canvas, 0.05, 0.3); if (lb && lt) lum[rq.k].push([...lb, ...lt]);
        if (onSample) { let thumb = null; try { const c = document.createElement('canvas'); c.width = Math.round(cw / 4); c.height = Math.round(ch / 4); c.getContext('2d').drawImage(fr.canvas, 0, 0, c.width, c.height); thumb = c; } catch (e) {} onSample({v, t: rq.t, box, thumb}); }
        done++; onProg && onProg(done / total);
      }
    } catch (e) { console.warn('faces', e); }
  }
  const boxes = items.map((it, k) => {
    const L = res[k], n = Math.max(1, Math.min(8, Math.round((it.e - it.s) / every)));
    if (!L.length || L.length < n * 0.4) return null;
    const b = [0, 1, 2, 3].map((j) => med(L.map((x) => x[j]))), h = b[3] - b[1];
    return [Math.max(0, b[0]), Math.max(0, b[1] - h * 0.15), Math.min(1, b[2]), Math.min(1, b[3] + h * 0.25)].map((x) => Math.round(x * 1000) / 1000);
  });
  const lums = lum.map((L) => (L.length ? [0, 1, 2, 3].map((j) => Math.round(med(L.map((x) => x[j])) * 1000) / 1000) : null));
  return {boxes, lums, ok: true, ms: performance.now() - t0, loadMs: tLoad, n: done};
}
