// Живые данные процесса ИИ-монтажа для анимаций интерфейса. Конвейер кладёт сюда только настоящие данные
// по мере получения и сообщает событием 'ai-live' на window (не чаще 5 раз в секунду), без перерисовки React.
// Поля объекта (все необязательны):
//  stage {id, name, sub, p}            текущий этап
//  env {v: {db, step, noise, speech}}  огибающая громкости 10 мс по видео
//  pauses [{v, s, e}]                  паузы (тишина между кусками речи)
//  words {v: [{w, t0, t1, draft}]}     слова по мере распознавания: черновые (draft, время оценено) каждые 0,4-1 с, точные в конце окна
//  asr {v, t0, t1, of}                 какой участок сейчас слушается: окно от t0, распознано до t1, of длительность видео
//  thumbs [{v, t, img}]                миниатюры кадров (canvas)
//  faces [{v, t, box, img}]            замеры лица по кадрам; faceBoxes [{v, s, e, box}] итог по кускам
//  candidates [...], clips [...]       из ответа Claude по мере прихода (поток разбирается устойчиво)
//  pieces [{v, s, e, zl}], removed [{v, s, e, kind, words}]  итоговые куски и что вырезано (pause|dup|filler|false-start|drop|weak-clip)
//  len, target                         фактическая длина и цель
//  design {style, title}              оформление 2b: стиль (lime|orloff) и хук-заголовок
//  caps [{T0, T1, text}]               фразы титров по времени ролика (во время ответа модели не приходят, после раскладки все)
//  inserts [{type, t, d, text, zone}]  вставки по смыслу (во время ответа модели: [{type, text}] без времени)
//  burned {on, where:[bottom|top|middle]}  в исходнике уже есть вшитые титры/графика: свои титры выключены (ai.capStyleOn вернёт их), без сплита
//  lenNote                             «материала меньше цели», если длина не добралась до цели
//  sfx [{t, name, id}]                 звуки на событиях; checks [{name, ok, note}] проверки оформления кодом
export function liveHub(obj) {
  if (!obj) obj = {};
  let last = 0, tm = 0;
  const fire = () => { tm = 0; last = performance.now(); obj.t = last; try { window.dispatchEvent(new CustomEvent('ai-live', {detail: obj})); } catch (e) {} };
  const ping = () => { if (tm) return; const d = performance.now() - last; if (d >= 200) fire(); else tm = setTimeout(fire, 200 - d); };
  return {
    obj,
    set(k, v) { obj[k] = v; ping(); },
    push(k, ...items) { (obj[k] = obj[k] || []).push(...items); ping(); },
    stage(st) { obj.stage = {...(obj.stage || {}), ...st}; ping(); },
    ping,
    flush() { if (tm) clearTimeout(tm); fire(); },
  };
}

// разбор незаконченного JSON из потока: целые объекты из массивов по ключам (строки и скобки учитываются)
export function partialArrays(text, keys) {
  const out = {};
  for (const k of keys) {
    const m = new RegExp('"' + k + '"\\s*:\\s*\\[').exec(text); if (!m) continue;
    const arr = []; let i = m.index + m[0].length, depth = 0, st = -1, inStr = false, esc = false;
    for (; i < text.length; i++) {
      const c = text[i];
      if (inStr) { if (esc) esc = false; else if (c == '\\') esc = true; else if (c == '"') inStr = false; continue; }
      if (c == '"') { inStr = true; continue; }
      if (c == '{') { if (depth == 0) st = i; depth++; }
      else if (c == '}') { depth--; if (depth == 0 && st >= 0) { try { arr.push(JSON.parse(text.slice(st, i + 1))); } catch (e) {} st = -1; } }
      else if (c == ']' && depth == 0) break;
    }
    out[k] = arr;
  }
  return out;
}
