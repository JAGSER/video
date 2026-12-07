// Тестовые переключатели: всё выключено, включаем по одному и смотрим, что тормозит
const KEY = 'vm_flags5';
const DEF = {clean: false, x10: false, native: true, h5: false, frames: true, strip: true, fast: true, menu: true, fx: true, mic: true, store: true, export: true};
let FL = {...DEF};
const subs = new Set();
export const flag = (k) => !!FL[k];
export const setFlag = (k, v) => { FL = {...FL, [k]: v}; try { localStorage.setItem(KEY, JSON.stringify(FL)); } catch (e) {} subs.forEach((f) => f(FL)); };
export const onFlags = (f) => { subs.add(f); return () => subs.delete(f); };
export const FLAG_LIST = [
  ['clean', 'При листании убирать всё, что поверх видео'],
  ['x10', '×10: каждую включённую часть рисовать 10 раз (для проверки)'],
  ['native', 'Свой быстрый плеер (как в голом плеере)'],
  ['frames', 'Анализ кадров (нужен ленте и умному разрезу)'],
  ['strip', 'Лента кусков внизу'],
  ['fast', 'Быстрая копия видео (нужна своему плееру)'],
  ['menu', 'Правое меню (отмена, удалить, умный разрез)'],
  ['fx', 'Анимации событий'],
  ['mic', 'Кнопка микрофона'],
  ['store', 'Запоминать видео между открытиями'],
  ['export', 'Кнопка MP4'],
];
