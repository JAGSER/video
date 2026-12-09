// Зумы по смыслу (punch-in), общие для превью (NativePlayer) и сборки MP4 (Montage.jsx).
// Кусок ленты несёт уровень zl ('n' | 'e' | 'c') и рамку лица fb [x0,y0,x1,y1] в долях кадра ролика.
// Правила склеек применяются здесь, при каждой сборке ленты, поэтому ручные правки (разрез, удаление, перестановка) их не ломают.
export const ZLV = {port: {n: 1, e: 1.12, c: 1.25}, land: {n: 1, e: 1.08, c: 1.18}};
const alt = (l) => (l == 'n' ? 'e' : l == 'e' ? 'n' : 'e');

// segs: куски ролика по порядку ({v, s, e, zl, fb}). Возвращает новые объекты с z (масштаб) и zo [ox, oy] (точка, от которой растёт зум).
export function fixZoom(segs, land) {
  if (!segs.some((g) => g.zl)) return segs;
  const L = land ? ZLV.land : ZLV.port, out = []; let run = 0;
  segs.forEach((g, k) => {
    let l = g.zl && L[g.zl] ? g.zl : 'n';
    const p = out[k - 1];
    if (!p) { if (l == 'c') l = 'e'; }
    else {
      // стык одного исходника без непрерывности (вырезана пауза или слово): уровень обязан смениться, иначе виден скачок
      const jump = (p.v || 0) == (g.v || 0) && Math.abs(g.s - p.e) > 0.02;
      if (jump && l == p.zl) l = alt(p.zl);
      // не больше двух кусков подряд одного уровня
      if (l == p.zl && run >= 2) l = alt(p.zl);
    }
    run = p && l == p.zl ? run + 1 : 1;
    const z = L[l];
    out.push({...g, zl: l, z, zo: zoomOrigin(z, g.fb)});
  });
  return out;
}

// точка роста зума: лицо остаётся в кадре, макушку не срезаем (зум «толкает» снизу), подбородок не уходит за низ
export function zoomOrigin(z, fb) {
  if (!fb || z <= 1.001) return [0.5, 0.42];
  const [x0, y0, x1, y1] = fb, fh = y1 - y0, k = 1 - 1 / z;
  const headTop = Math.max(0, y0 - fh * 0.2), chin = Math.min(1, y1);
  // видимая часть по вертикали: [oy*k, oy*k + 1/z]
  const hiY = (headTop - 0.02) / k, loY = (chin + 0.02 - 1 / z) / k;
  let oy = (y0 + y1) / 2; oy = Math.min(oy, hiY); if (oy < loY && loY <= hiY) oy = loY;
  const hiX = (x0 - 0.02) / k, loX = (x1 + 0.02 - 1 / z) / k;
  let ox = (x0 + x1) / 2; if (loX <= hiX) ox = Math.max(loX, Math.min(hiX, ox));
  const c = (x) => Math.round(Math.max(0, Math.min(1, x)) * 1000) / 1000;
  return [c(ox), c(oy)];
}
