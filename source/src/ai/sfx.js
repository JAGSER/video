// Звуки монтажа: готовые записи из открытой библиотеки sfx-kit (CC0), лежат в приложении. Свистов-«вжухов» нет.
// at: где в файле главный момент (ставится ровно на событие).
export const SFX = {
  'pop-small-in': {n: 'лёгкий поп', use: 'появление ключевого слова или титра', at: 0.01, vol: 0.35},
  'pop-medium-bubble': {n: 'пузырёк', use: 'дружелюбное появление, шутка, лёгкий момент', at: 0.011, vol: 0.3},
  'impact-light-soft': {n: 'мягкий щелчок', use: 'титр или плашка встали на место', at: 0.012, vol: 0.35},
  'impact-medium-soft': {n: 'мягкий удар', use: 'сильная фраза, слово-удар', at: 0.013, vol: 0.35},
  'tone-ding-high': {n: 'звон', use: 'важная мысль, вывод, совет', at: 0, vol: 0.25},
  'shimmer-short-soft': {n: 'мерцание', use: 'красивый или приятный момент, результат', at: 0.012, vol: 0.28},
  'click-snap-soft': {n: 'щелчок пальцами', use: 'быстрая перемена: «раз и готово»', at: 0.015, vol: 0.35},
  'writing-highlighter': {n: 'маркер', use: 'выделение главного слова', at: 0, vol: 0.3},
  'money-register': {n: 'касса', use: 'деньги, цена, выгода, заработок', at: 0.093, vol: 0.3},
  'time-timer': {n: 'таймер', use: 'время, сроки, «готово»', at: 0.139, vol: 0.3},
  'notification-success-soft': {n: 'успех', use: 'получилось, достижение, правильный ответ', at: 0, vol: 0.28},
  'notification-failure-pluck': {n: 'неудача', use: 'ошибка, провал, «не так»', at: 0, vol: 0.3},
  'bass-808-short': {n: 'бас', use: 'мощный акцент на главной фразе', at: 0.011, vol: 0.3},
  'boom-hit-soft': {n: 'гулкий удар', use: 'первая фраза-крючок или поворот истории (не чаще раза на ролик)', at: 0.031, vol: 0.3},
  'riser-1s-soft': {n: 'нарастание', use: 'подводка к главному (звук заканчивается на нём)', at: 0.982, vol: 0.22},
  'props-scissors': {n: 'ножницы', use: 'вырезать, сократить, срезать', at: 0.158, vol: 0.35},
  'data-countup-short': {n: 'счётчик', use: 'цифры, проценты, рост', at: 0, vol: 0.25},
  'celebration-popper': {n: 'хлопушка', use: 'праздник, поздравление, победа', at: 0.01, vol: 0.3},
  'mechanical-shutter-light': {n: 'затвор', use: 'фото, снимок, «запомни это»', at: 0.01, vol: 0.35},
  'digital-blip-subtle': {n: 'тихий сигнал', use: 'спокойная отметка, переход', at: 0.011, vol: 0.25},
};
export const sfxUrl = (id) => new URL('sfx/' + id + '.mp3', document.baseURI).href;

// звуки в источнике ({v, t, id}) → по времени готового ролика
export function sfxOut(list, scenes) {
  if (!list || !list.length || !scenes) return [];
  const pieces = []; let o = 0; for (const p of scenes) { pieces.push({v: p.v || 0, s: p.s, e: p.e, o}); o += p.e - p.s; }
  const out = [];
  for (const x of list) { if (!SFX[x.id]) continue; for (const q of pieces) if (q.v == (x.v || 0) && x.t >= q.s - 0.05 && x.t < q.e) { out.push({T: Math.max(0, q.o + (x.t - q.s)), id: x.id, vol: x.vol || SFX[x.id].vol}); break; } }
  return out.sort((a, b) => a.T - b.T);
}

// любые отметки в источнике ({v, t}) -> время готового ролика
export function marksOut(list, scenes) {
  if (!list || !list.length || !scenes) return [];
  const pieces = []; let o = 0; for (const p of scenes) { pieces.push({v: p.v || 0, s: p.s, e: p.e, o}); o += p.e - p.s; }
  const out = []; for (const x of list) for (const q of pieces) if (q.v == (x.v || 0) && x.t >= q.s - 0.05 && x.t < q.e) { out.push(Math.max(0, q.o + (x.t - q.s))); break; }
  return out.sort((a, b) => a - b);
}

// проигрывание в плеере: звук запускается, когда время ролика проходит его отметку
let AC = null; const BUF = {};
function ac() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } return AC; }
// общий AudioContext приложения (звуки и фейды звука видео на склейках в плеере)
export const audioCtx = ac;
export async function preloadSfx(ids) {
  const a = ac(); if (!a) return;
  await Promise.all([...new Set(ids)].filter((id) => SFX[id] && !BUF[id]).map(async (id) => { try { const r = await fetch(sfxUrl(id)); BUF[id] = await a.decodeAudioData(await r.arrayBuffer()); } catch (e) {} }));
}
export function unlockSfx() { const a = ac(); if (a && a.state == 'suspended') a.resume().catch(() => {}); }
export function playSfx(id, vol, offset) {
  const a = ac(), b = BUF[id]; if (!a || !b) return;
  try { const s = a.createBufferSource(); s.buffer = b; const g = a.createGain(); g.gain.value = vol; s.connect(g).connect(a.destination); const sk = Math.max(0, offset || 0); if (sk < b.duration) s.start(0, sk); } catch (e) {}
}
// следит за временем плеера: lastT → T (только при обычном проигрывании вперёд)
export function sfxTicker() {
  let last = null;
  return (list, T, playing) => {
    if (!playing || last == null || T < last || T - last > 0.5) { last = T; return; }
    for (const x of list) { const st = x.T - (SFX[x.id] ? SFX[x.id].at : 0); if (st > last && st <= T) playSfx(x.id, x.vol, T - st); }
    last = T;
  };
}
