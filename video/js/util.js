// どのモジュールからも使う小さな道具

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-5);

/** 画面の更新やボタンの反応を止めないよう、いったんブラウザへ処理を返す */
export const yieldToUI = () => new Promise((r) => { channel(); waiting.push(r); ch.port2.postMessage(0); });
const waiting = [];
let ch = null;
function channel() { if (!ch) { ch = new MessageChannel(); ch.port1.onmessage = () => waiting.shift()?.(); } }

export const $ = (sel, root = document) => root.querySelector(sel);

/** h('button', {class:'x', onclick:fn}, '文字', 子要素) のようにDOMを作る */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [p, val] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, val) : (el.style[p] = val);
    } else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // アイコンなど、コード内に書いた固定のSVGだけに使う
    else if (k in el && typeof v !== 'string' && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function makeCanvas(w, h2) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h2));
  return c;
}

/** 83.27 → "1:23.27"（digits は小数の桁数） */
export function fmtTime(sec, digits = 2) {
  const unit = 10 ** digits;
  const total = Math.max(0, Math.round(sec * unit));
  const frac = total % unit;
  const s = Math.floor(total / unit);
  const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  const head = hh ? `${hh}:${String(mm).padStart(2, '0')}` : `${mm}`;
  return `${head}:${String(ss).padStart(2, '0')}` + (digits ? '.' + String(frac).padStart(digits, '0') : '');
}

/** 3.24 → "3.2秒"、75 → "1分15秒" */
export function fmtSpan(sec) {
  if (sec < 60) return `${(Math.round(sec * 10) / 10).toFixed(1)}秒`;
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}分${s % 60}秒`;
}

export function fmtBytes(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}GB`;
  if (n >= 1e6) return `${n >= 1e7 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(n / 1e3))}KB`;
}

export class Emitter {
  #map = new Map();
  on(type, fn) {
    if (!this.#map.has(type)) this.#map.set(type, new Set());
    this.#map.get(type).add(fn);
    return () => this.#map.get(type).delete(fn);
  }
  emit(type, ...data) {
    for (const fn of [...(this.#map.get(type) || [])]) fn(...data);
  }
}

/** 続けて呼ばれても、静かになってから1回だけ実行する */
export function debounce(fn, ms) {
  let id = 0;
  const run = (...a) => { clearTimeout(id); id = setTimeout(() => { id = 0; fn(...a); }, ms); };
  run.flush = (...a) => { if (id) { clearTimeout(id); id = 0; fn(...a); } };
  run.cancel = () => { clearTimeout(id); id = 0; };
  return run;
}

/** 続けて呼ばれても、次の描画タイミングで1回だけ実行する */
export function rafOnce(fn) {
  let id = 0;
  return () => { id ||= requestAnimationFrame(() => { id = 0; fn(); }); };
}
