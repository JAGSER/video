// Один вход к Claude: в артефакте через встроенный вызов Claude, на сайте через сервер «Помощника».
import {askClaudeChat} from '../ai.js';

let sampleP = null;
function getSample() {
  if (sampleP) return sampleP;
  sampleP = (async () => { try { if (window.claude && window.claude.use) return await window.claude.use('sample'); } catch (e) {} return null; })();
  return sampleP;
}
export async function canAsk() { return !!(await getSample()) || /duetplay\.app|localhost|127\.0\.0\.1/.test(location.hostname) || location.protocol == 'file:'; }
const blobToB64 = (b) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(b); });

// prompt: текст, images: Blob[] (jpeg). Возвращает текст ответа.
export async function askLLM(prompt, images = [], onText) {
  if (window.__llmMock) return window.__llmMock(prompt, images);
  const s = await getSample();
  if (s) {
    let imgs = images;
    try { const lim = s.limits ? await s.limits() : null; if (lim && !lim.images) imgs = []; } catch (e) {}
    const r = await s(prompt, {images: imgs.length ? imgs : undefined, modelTier: 'complex', cache: false, onText: onText ? ({text}) => onText(text) : undefined});
    return r && r.text != null ? r.text : String(r || '');
  }
  const content = [];
  for (const b of images) content.push({type: 'image', source: {type: 'base64', media_type: b.type || 'image/jpeg', data: await blobToB64(b)}});
  content.push({type: 'text', text: prompt});
  return askClaudeChat({system: 'Ты опытный монтажёр коротких вертикальных роликов. Отвечай строго JSON без пояснений.', messages: [{role: 'user', content}], model: 'claude-opus-5-5', max_tokens: 16000});
}
export function parseJSONLoose(t) {
  t = String(t).trim().replace(/^```(?:json)?/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return JSON.parse(t.slice(a, b + 1));
}
