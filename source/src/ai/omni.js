// Стилизация сцены через Gemini Omni (только на сайте: ключ лежит на сервере «Помощника»).
// Картинку сцены меняет Omni, звук остаётся оригинальный: стилизованное видео идёт поверх без звука.
import {Input, Output, Conversion, BufferTarget, Mp4OutputFormat, BlobSource, ALL_FORMATS, QUALITY_HIGH} from 'mediabunny';

const BASE = 'https://pomoshnik.jagser.deno.net';
export const omniAvailable = () => /(^|\.)video\.duetplay\.app$/.test(location.hostname);
export const OMNI_MAX = 10; // секунд на одну сцену

// вырезать кусок исходника в MP4 720p без звука
export async function cutClip(url, s, e) {
  const blob = await (await fetch(url)).blob(), input = new Input({source: new BlobSource(blob), formats: ALL_FORMATS});
  const vt = await input.getPrimaryVideoTrack(); const W = vt.displayWidth, H = vt.displayHeight;
  const sz = Math.min(W, H) > 720 ? (W < H ? {width: 720} : {height: 720}) : {};
  const target = new BufferTarget(), output = new Output({format: new Mp4OutputFormat({fastStart: 'in-memory'}), target});
  const conv = await Conversion.init({input, output, trim: {start: s, end: e}, video: {...sz, quality: QUALITY_HIGH}, audio: {discard: true}});
  if (!conv.isValid) throw new Error('сцена не перекодируется');
  await conv.execute();
  return new Blob([target.buffer], {type: 'video/mp4'});
}

// отправить сцену в Omni и дождаться результата; возвращает Blob готового видео
export async function omniStyle(clip, prompt, ar, onWait) {
  const r = await fetch(BASE + '/montage-omni', {method: 'POST', headers: {'X-Meta': encodeURIComponent(JSON.stringify({prompt, ar, mime: 'video/mp4'}))}, body: clip});
  const j = await r.json().catch(() => ({error: 'сервер не ответил'}));
  if (!r.ok || j.error) throw new Error(j.error || r.status);
  for (let i = 0; i < 200; i++) {
    await new Promise((res) => setTimeout(res, 4000)); onWait && onWait(i);
    const q = await fetch(BASE + '/montage-omni-job?id=' + j.job).then((x) => x.json()).catch(() => null);
    if (q && q.done) { if (q.error) throw new Error(/region/i.test(q.error) ? 'Google не даёт править загруженное видео из страны, где стоит сервер (Нидерланды)' : q.error); const f = await fetch(BASE + '/montage-omni-file?id=' + j.job); if (!f.ok) throw new Error('файл не скачался'); return await f.blob(); }
  }
  throw new Error('Omni не ответил вовремя');
}

// стилизованные сцены (время источника) -> куски поверх монтажа (время ролика)
export function overlaysOut(list, segs) {
  const out = []; if (!list || !list.length || !segs) return out;
  segs.forEach((g) => { for (const x of list) { if (!x.url || (x.v || 0) != (g.v || 0)) continue; const a = Math.max(g.s, x.s0), b = Math.min(g.e, x.s1); if (b - a > 0.05) out.push({o: g.o + (a - g.s), d: b - a, url: x.url, from: (a - x.s0) * (x.k || 1)}); } });
  return out;
}
