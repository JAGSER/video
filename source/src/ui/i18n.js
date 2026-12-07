// язык и цвет простого режима (настройки под шестерёнкой)
let LANG = 'ru';
try { const s = JSON.parse(localStorage.getItem('mnt_set') || '{}'); if (s.lang) LANG = s.lang; } catch (e) {}
export const setLang = (l) => { LANG = l; };
export const lang = () => LANG;
export const tr = (ru, en) => (LANG == 'en' ? en : ru);
// настройки в памяти (хранилище браузера в артефакте может не работать)
let PREFS = {};
try { PREFS = JSON.parse(localStorage.getItem('mnt_set') || '{}') || {}; } catch (e) {}
export const getPref = (k, d) => (PREFS[k] == null ? d : PREFS[k]);
export const setPrefs = (o) => { PREFS = {...o}; };
