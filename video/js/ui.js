// 画面の部品（ボタン・数値・スライダー・色・メニュー・お知らせ・確認など）

import { icon } from './icons.js';
import { COLORS } from './presets.js';
import { $, clamp, h } from './util.js';

/** アイコンだけのボタン。label は読み上げと、マウスを乗せたときの説明に使う */
export const iconBtn = (name, label, onclick, props = {}) => h('button', { type: 'button', 'aria-label': label, 'data-tip': label, onclick, html: icon(name), ...props, class: 'ib ' + (props.class || '') });
/** アイコンと文字のボタン */
export const btn = (name, text, onclick, props = {}) => { const b = h('button', { type: 'button', onclick, ...props, class: 'btn ' + (props.class || '') }); if (name) b.innerHTML = icon(name); b.append(h('span', null, text)); return b; };
export const svg = (name) => h('span', { class: 'ic', html: icon(name) });

// ---- 説明の吹き出し --------------------------------------------------------

let tip = null, tipId = 0;
const hideTip = () => { clearTimeout(tipId); tip?.remove(); tip = null; };
document.addEventListener('pointerover', (e) => {
  const el = e.target.closest?.('[data-tip]');
  hideTip();
  if (!el || e.pointerType === 'touch') return;
  tipId = setTimeout(() => {
    if (!el.isConnected) return;
    const r = el.getBoundingClientRect();
    tip = h('div', { class: 'tip', role: 'tooltip' }, el.dataset.tip, el.dataset.key && h('kbd', null, el.dataset.key));
    (el.closest('dialog') || document.body).append(tip);
    const w = tip.offsetWidth, t = tip.offsetHeight, side = el.dataset.side === 'right';
    tip.style.left = clamp(side ? r.right + 8 : r.left + r.width / 2 - w / 2, 6, innerWidth - w - 6) + 'px';
    tip.style.top = (side ? clamp(r.top + r.height / 2 - t / 2, 6, innerHeight - t - 6) : r.bottom + t + 10 > innerHeight ? r.top - t - 6 : r.bottom + 6) + 'px';
  }, 450);
});
for (const t of ['pointerdown', 'wheel', 'keydown']) document.addEventListener(t, hideTip, { capture: true, passive: true });

// ---- お知らせ --------------------------------------------------------------

/** 画面の下に短いお知らせを出す。action = { text, run } を渡すとボタンがつく */
export function toast(text, { bad = false, action = null, ms = bad ? 9000 : action ? 6000 : 3200 } = {}) {
  const box = $('#toasts'), front = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  if (box.parentNode !== front) front.append(box); // ダイアログの後ろに隠れないようにする
  // ふつうのお知らせは新しいものと入れ替え、困りごとのお知らせは2つまで残す
  for (const old of [...box.children]) if (old.dataset.text === text || !old.classList.contains('bad')) old.remove();
  while (box.children.length > 1) box.firstChild.remove();
  const close = () => { el.classList.add('bye'); setTimeout(() => el.remove(), 200); };
  const el = h('div', { class: 'toast' + (bad ? ' bad' : ''), 'data-text': text }, h('p', null, text), action && h('button', { type: 'button', class: 'link', onclick: () => { close(); action.run(); } }, action.text), iconBtn('close', '閉じる', close));
  box.append(el);
  setTimeout(close, ms);
  return close;
}

// ---- ダイアログ ------------------------------------------------------------

/** 中身を入れて開く。閉じたら onclose が呼ばれ、DOMからも消える */
export function openDialog(content, { title, className = '', onclose, locked = false } = {}) {
  const d = h('dialog', { class: 'dialog ' + className, 'aria-label': title });
  d.append(...[content].flat().filter(Boolean));
  // guard … 閉じようとしたときに呼ぶもの。保存していないものがあるときなど、聞いてから閉じるため
  const leave = () => { if (d.locked) return; if (d.guard) d.guard(); else d.close(); };
  d.addEventListener('cancel', (e) => { if (e.target !== d) return; e.preventDefault(); leave(); });
  let down = null;
  d.addEventListener('pointerdown', (e) => { down = e.target; });
  d.addEventListener('click', (e) => { if (e.target === d && down === d) leave(); });
  d.leave = leave;
  d.addEventListener('close', () => { const box = $('#toasts'); if (d.contains(box)) document.body.append(box); d.remove(); onclose?.(); });
  d.locked = locked;
  document.body.append(d);
  d.showModal();
  // 閉じるボタンが最初に光らないよう、決まった行き先がなければ小窓そのものに移る
  if (document.activeElement?.closest('.dialog-x, .dialog-head')) { d.tabIndex = -1; d.focus({ preventScroll: true }); }
  return d;
}
export const heading = (title, d) => h('header', { class: 'dialog-head' }, h('h2', null, title), iconBtn('close', '閉じる', () => d().close()));

/** はい・いいえを聞く。はいなら true */
export function ask({ title, text, ok, cancel = 'やめる', danger = false }) {
  return new Promise((resolve) => {
    let yes = false;
    const d = openDialog([h('h2', null, title), text && h('p', null, text), h('div', { class: 'dialog-row' }, btn(null, cancel, () => d.close()), btn(null, ok, () => { yes = true; d.close(); }, { class: danger ? 'danger' : 'go', autofocus: true }))], { title, className: 'small', onclose: () => resolve(yes) });
  });
}
/** 文字を入力してもらう。やめたら null */
export function askText({ title, value = '', ok = '決定', placeholder = '', note = '', max = 80 }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { type: 'text', class: 'field', value, placeholder, maxlength: max, 'aria-label': title });
    const d = openDialog(h('form', { onsubmit: (e) => { e.preventDefault(); result = input.value.trim(); d.close(); } }, h('h2', null, title), note && h('p', null, note), input, h('div', { class: 'dialog-row' }, btn(null, 'やめる', () => d.close()), h('button', { type: 'submit', class: 'btn go' }, ok))), { title, className: 'small', onclose: () => resolve(result) });
    input.select();
  });
}

// ---- メニュー --------------------------------------------------------------

/** スマホの画面か。一覧や色えらびを、画面の下から出す */
export const isPhone = () => document.documentElement.classList.contains('phone');
/** 下から出す板の、後ろの幕。出た直後の指ばなれは無視する */
function veil(el, close, cls = '') {
  const t = performance.now(), back = h('div', { class: 'menu-back ' + cls, 'data-menu-owner': '' }, el);
  back.addEventListener('click', (e) => { if (performance.now() - t < 320) { e.stopPropagation(); e.preventDefault(); } else if (e.target === back) close(); }, true);
  return back;
}
/** 指で長く押したとき。離しても、ふつうに押したことにはしない */
export function holdOn(el, fn) {
  let id = 0, x = 0, y = 0, done = false;
  const stop = () => clearTimeout(id);
  el.addEventListener('pointerdown', (e) => { done = false; if (e.pointerType === 'mouse') return; x = e.clientX; y = e.clientY; stop(); id = setTimeout(() => { done = true; navigator.vibrate?.(10); fn(e); }, 420); });
  el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 8) stop(); });
  for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, stop);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { if (done) { done = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}

let menus = [];
export const closeMenus = (from = 0) => { for (const m of menus.splice(from)) m.remove(); if (!menus.length) removeEventListener('pointerdown', outside, true); };
const outside = (e) => { if (!e.target.closest?.('.menu, [data-menu-owner]')) closeMenus(); };
/**
 * 一覧を出す。items … null（区切り） / { text, icon, key, run, on（false で押せない）, check, danger, sub: 下の一覧, color }
 * at … { x, y } か、そばに出したい要素
 */
export function openMenu(items, at, { level = 0, min = 0, title = 'メニュー' } = {}) {
  closeMenus(level);
  const low = isPhone(), list = h('div', { class: 'menu', role: 'menu', 'aria-label': title, style: min ? { minWidth: min + 'px' } : {} });
  let prev = true;
  for (const it of items.flat().filter((x) => x !== false && x !== undefined)) {
    if (it === null) { if (!prev) list.append(h('hr', null)); prev = true; continue; }
    if (it.head) { list.append(h('p', { class: 'menu-head' }, it.head)); continue; }
    prev = false;
    const b = h('button', { type: 'button', role: 'menuitem', class: 'mi' + (it.danger ? ' danger' : '') + (it.check ? ' checked' : ''), disabled: it.on === false, 'aria-haspopup': it.sub ? 'menu' : null },
      h('span', { class: 'mi-mark', html: it.check && !low ? icon('check') : it.icon ? icon(it.icon) : '', style: it.color ? { background: it.color } : {} }), h('span', { class: 'mi-text' }, it.text), low && it.check && h('span', { class: 'mi-ck', html: icon('check') }), it.key && h('kbd', null, it.key), it.sub && h('span', { class: 'mi-sub', html: icon('next') }));
    if (it.color) b.firstChild.classList.add('dot');
    const open = () => { const r = b.getBoundingClientRect(); openMenu(typeof it.sub === 'function' ? it.sub() : it.sub, { x: r.right - 3, y: r.top - 5, left: r.left + 3 }, { level: level + 1, title: it.text }); };
    b.addEventListener('click', () => { if (it.sub) { open(); return; } closeMenus(); it.run?.(); });
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'touch') return; if (it.sub) open(); else closeMenus(level + 1); });
    list.append(b);
  }
  if (list.lastChild?.tagName === 'HR') list.lastChild.remove();
  const front = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  if (low) {
    const back = veil(list, () => closeMenus());
    list.classList.add('low');
    if (level || title !== 'メニュー') list.prepend(h('header', { class: 'menu-top' }, level > 0 && iconBtn('back', '戻る', () => closeMenus(level)), h('b', null, title)));
    front.append(back);
    menus.push(back);
    list.querySelector('.mi.checked')?.scrollIntoView({ block: 'nearest' });
    return list;
  }
  front.append(list);
  const w = list.offsetWidth, t = list.offsetHeight, r = at.getBoundingClientRect?.();
  let x = r ? r.left : at.x, y = r ? r.bottom + 2 : at.y;
  if (x + w > innerWidth - 6) x = at.left !== undefined ? at.left - w : r ? r.right - w : innerWidth - w - 6;
  if (y + t > innerHeight - 6) y = r && r.top - t - 2 > 6 ? r.top - t - 2 : Math.max(6, innerHeight - t - 6);
  list.style.left = Math.max(6, x) + 'px';
  list.style.top = y + 'px';
  menus.push(list);
  addEventListener('pointerdown', outside, true);
  list.addEventListener('keydown', (e) => {
    const all = [...list.querySelectorAll('.mi:not(:disabled)')], i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    else if (e.key === 'ArrowRight' && document.activeElement.getAttribute('aria-haspopup')) { document.activeElement.click(); menus.at(-1)?.querySelector('.mi:not(:disabled)')?.focus(); } else if (e.key === 'ArrowLeft' && level) { closeMenus(level); menus.at(-1)?.querySelector('.mi')?.focus(); } else if (e.key === 'Escape') closeMenus(); else return;
    e.preventDefault(); e.stopPropagation();
  });
  if (!level) list.querySelector('.mi:not(:disabled)')?.focus({ preventScroll: true, focusVisible: false });
  return list;
}
addEventListener('blur', () => { if (!isPhone()) closeMenus(); });
addEventListener('resize', () => { if (!isPhone()) closeMenus(); });

/** 小さな窓を、要素のそばに出す（色えらびなど）。外を押すと閉じる */
export function popover(anchor, content, { className = '', onclose } = {}) {
  const box = h('div', { class: 'pop ' + className }, content), r = anchor.getBoundingClientRect(), front = anchor.closest('dialog') || document.body;
  if (isPhone()) {
    const back = veil(box, () => box.close(), 'clear');
    box.classList.add('low');
    front.append(back);
    box.close = () => { back.remove(); onclose?.(); }; box.place = () => {};
    return box;
  }
  front.append(box);
  const put = () => { const w = box.offsetWidth, t = box.offsetHeight; box.style.left = clamp(r.left + r.width / 2 - w / 2, 6, Math.max(6, innerWidth - w - 6)) + 'px'; box.style.top = (r.bottom + t + 8 < innerHeight ? r.bottom + 6 : r.top - t - 6 > 0 ? r.top - t - 6 : Math.max(6, innerHeight - t - 6)) + 'px'; };
  put();
  const off = (e) => { if (!box.contains(e.target) && !e.target.closest?.('.pop, .menu')) close(); }, esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
  function close() { removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc, true); box.remove(); onclose?.(); }
  setTimeout(() => { addEventListener('pointerdown', off, true); addEventListener('keydown', esc, true); });
  box.close = close; box.place = put;
  return box;
}

// ---- 値を変える部品 --------------------------------------------------------

/** 「100/3」「50+8」のような計算も受けつける。読めなければ null */
export function calc(text) {
  const s = text.replace(/[０-９．＋－＊／（）]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[×＊]/g, '*').replace(/÷/g, '/').replace(/ー|−/g, '-').replace(/[%°\s]|px|dB|秒|Hz|ms|コマ/gi, '');
  if (!s || !/^[\d.+\-*/()]+$/.test(s)) return null;
  let i = 0;
  const num = () => { if (s[i] === '(') { i++; const v = add(); i++; return v; } if (s[i] === '-') { i++; return -num(); } if (s[i] === '+') { i++; return num(); } const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i)); if (!m) throw 0; i += m[0].length; return parseFloat(m[0]); };
  const mul = () => { let v = num(); while (s[i] === '*' || s[i] === '/') v = s[i++] === '*' ? v * num() : v / num(); return v; };
  const add = () => { let v = mul(); while (s[i] === '+' || s[i] === '-') v = s[i++] === '+' ? v + mul() : v - mul(); return v; };
  try { const v = add(); return Number.isFinite(v) && i >= s.length ? v : null; } catch { return null; }
}
const digits = (step) => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);
export const show = (v, step = 1) => (Math.round(v * 1000) / 1000).toFixed(digits(step)).replace(/^-(0(\.0+)?)$/, '$1');

/**
 * 数値。左右にドラッグして変え、押すと直接打ちこめる。
 * o … { label, get, set(v, 途中か), done, min, max, step, unit, fmt, parse, speed（1画素で変わる量） }
 */
export function numField(o) {
  const { label, min = -Infinity, max = Infinity, step = 1, unit = '', speed = step } = o, fmt = o.fmt || ((v) => show(v, step) + unit), fix = (v) => clamp(Math.round(v / step) * step, min, max);
  const el = h('span', { class: 'num', tabindex: 0, role: 'spinbutton', 'aria-label': label, 'data-tip': o.tip || null });
  let drag = null, input = null;
  const put = (v, live) => { v = fix(v); o.set(v, live); el.sync(); };
  el.sync = () => { if (input) return; const v = o.get(), t = v === null || v === undefined ? '―' : fmt(v); if (el.textContent !== t) el.textContent = t; if (v !== null) el.setAttribute('aria-valuenow', v); };
  const type = () => {
    if (input || el.classList.contains('off')) return;
    const v = o.get();
    input = h('input', { type: 'text', class: 'num-in', value: v === null ? '' : o.text ? o.text(v) : show(v, step), inputmode: min < 0 || o.parse ? 'text' : 'decimal', 'aria-label': label });
    el.textContent = '';
    el.append(input);
    input.select();
    let gone = false;
    const end = (ok) => { if (gone) return; gone = true; const q = o.parse ? o.parse(input.value) : calc(input.value); input = null; el.textContent = ''; if (ok && q !== null && q !== undefined) { put(q, false); o.done?.(); } el.sync(); };
    input.addEventListener('blur', () => end(true));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { end(true); el.focus(); } else if (e.key === 'Escape') { end(false); el.focus(); } else if (e.key === 'Tab') { e.preventDefault(); end(true); const all = [...(el.closest('.panel, dialog, .sheet') || document).querySelectorAll('.num:not(.off)')].filter((x) => x.offsetParent), n = all[all.indexOf(el) + (e.shiftKey ? -1 : 1)]; n?.edit(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const q = (o.parse ? o.parse(input.value) : calc(input.value)) ?? 0, n = fix(q + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)); e.preventDefault(); o.set(n, true); input.value = o.text ? o.text(n) : show(n, step); }
    });
  };
  el.edit = type;
  el.addEventListener('pointerdown', (e) => { if (input || e.button || el.classList.contains('off')) return; e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId); const v = o.get(); drag = { x: e.clientX, v: v ?? 0, at: v ?? 0, moved: false }; });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const d = e.clientX - drag.x;
    if (!drag.moved && Math.abs(d) < 3) return;
    drag.moved = true;
    el.classList.add('drag');
    drag.v += d * speed * (e.shiftKey ? 10 : e.ctrlKey || e.metaKey ? 0.1 : 1);
    drag.x = e.clientX;
    drag.v = clamp(drag.v, min, max);
    const v = fix(drag.v);
    if (v !== drag.at) { drag.at = v; put(v, true); }
  });
  const up = (e) => { if (!drag) return; const { moved } = drag; drag = null; el.classList.remove('drag'); if (moved) o.done?.(); else if (e.type === 'pointerup') type(); };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('keydown', (e) => {
    if (input) return;
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (d) { e.preventDefault(); e.stopPropagation(); put((o.get() ?? 0) + d * step * (e.shiftKey ? 10 : 1), false); o.done?.(); } else if (e.key === 'Enter' || /^[\d.-]$/.test(e.key)) { type(); if (e.key !== 'Enter') { e.preventDefault(); e.stopPropagation(); input.value = e.key; input.setSelectionRange(1, 1); } }
  });
  el.sync();
  return el;
}

/** つまみ。pos / val で、つまみの位置（0〜1）と値を好きな形で対応づけられる。zero は塗りの起点 */
export function slider(o) {
  const { label, min = 0, max = 100, step = 1, log = false } = o, pos = o.pos || (log ? (v) => Math.log(v / min) / Math.log(max / min) : (v) => (v - min) / (max - min)), val = o.val || (log ? (k) => min * (max / min) ** k : (k) => min + k * (max - min)), zero = o.zero ?? (min < 0 && max > 0 ? 0 : min);
  const el = h('span', { class: 'sl', role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max }, h('i', null), h('b', null));
  if (o.track) el.style.setProperty('--track', o.track);
  const fix = (v) => clamp(Math.round(v / step) * step, min, max);
  el.sync = () => { const v = o.get(), k = clamp(pos(v ?? zero), 0, 1) * 100, z = clamp(pos(zero), 0, 1) * 100; el.style.setProperty('--a', Math.min(k, z) + '%'); el.style.setProperty('--b', Math.max(k, z) + '%'); el.style.setProperty('--n', k / 100); el.setAttribute('aria-valuenow', v ?? ''); el.classList.toggle('mixed', v === null); };
  let on = false, from = null;
  const go = (e) => { const r = el.getBoundingClientRect(), w = 7; let k = clamp(from ? from.k + (e.clientX - from.x) / (r.width - w * 2) : (e.clientX - r.left - w) / (r.width - w * 2), 0, 1); const z = clamp(pos(zero), 0, 1); if (o.zero === undefined && min < 0 && max > 0 && Math.abs(k - z) < 0.012) k = z; o.set(fix(val(k)), true); el.sync(); };
  // 指では、上下の送りとまちがえないよう横に動いてから始める。押しただけなら、そこへ移す
  el.addEventListener('pointerdown', (e) => { if (e.button) return; el.setPointerCapture(e.pointerId); el.focus({ preventScroll: true }); if (e.pointerType === 'touch') from = { x: e.clientX, k: clamp(pos(o.get() ?? zero), 0, 1) }; else { on = true; go(e); } });
  el.addEventListener('pointermove', (e) => { if (from && !on && Math.abs(e.clientX - from.x) > 5) { on = true; from.x = e.clientX; } if (on) go(e); });
  for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, (e) => { if (from && !on && t === 'pointerup') { from = null; go(e); on = true; } from = null; if (on) { on = false; o.done?.(); } });
  el.addEventListener('dblclick', () => { if (o.reset !== undefined) { o.set(o.reset, false); o.done?.(); el.sync(); } });
  el.addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const k = clamp(pos(o.get() ?? zero) + d * (e.shiftKey ? 0.1 : 0.01), 0, 1), v = fix((o.get() ?? 0) + d * step * (e.shiftKey ? 10 : 1)); o.set(log ? fix(val(k)) : v, false); o.done?.(); el.sync(); });
  el.sync();
  return el;
}

/** 入・切 */
export function check(o) {
  const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': o.label, onchange: () => { o.set(input.checked); o.done?.(); } }), el = h('label', { class: 'sw' }, input, h('i', null), o.text && h('span', null, o.text));
  el.sync = () => { const v = o.get(); input.checked = !!v; input.indeterminate = v === null; };
  el.sync();
  return el;
}
/** 一覧から選ぶ。items … [[値, 名前], …]（null は区切り、[文字列, [..]] は見出しつき） */
export function select(o) {
  const el = h('select', { class: 'sel', 'aria-label': o.label, onchange: () => { o.set(list[el.selectedIndex]); o.done?.(); } }), list = [];
  const add = (box, items) => { for (const it of items) { if (!it) { box.append(h('hr', null)); continue; } if (Array.isArray(it[1])) { const g = h('optgroup', { label: it[0] }); add(g, it[1]); box.append(g); continue; } list.push(it[0]); box.append(h('option', null, it[1])); } };
  add(el, typeof o.items === 'function' ? o.items() : o.items);
  el.sync = () => { const v = o.get(); el.selectedIndex = list.indexOf(v); };
  el.reload = () => { el.textContent = ''; list.length = 0; add(el, o.items()); el.sync(); };
  el.sync();
  return el;
}
/** 横に並んだボタンから1つ選ぶ。items … [[値, 名前か null, アイコン, 説明], …] */
export function segment(o) {
  const bs = o.items.map(([v, name, ic, note]) => [v, h('button', { type: 'button', 'data-tip': note || (name ? null : o.label), 'aria-label': note || name, onclick: () => { o.set(v); o.done?.(); el.sync(); } }, ic && svg(ic), name && h('span', null, name))]);
  const el = h('span', { class: 'seg' + (o.class ? ' ' + o.class : ''), role: 'group', 'aria-label': o.label }, bs.map((x) => x[1]));
  el.sync = () => { const v = o.get(); for (const [x, b] of bs) b.setAttribute('aria-pressed', String(x === v)); };
  el.sync();
  return el;
}

const hsv = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b), q = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4; return [q * 60, v ? d / v : 0, v]; };
const unhsv = ([a, s, v]) => { const f = (n) => { const k = (n + a / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0'); }; return '#' + f(5) + f(3) + f(1); };
let recent = [];
/** 色。none を渡すと「なし」も選べる（値は空文字） */
export function colorField(o) {
  const el = h('button', { type: 'button', class: 'col', 'aria-label': o.label, 'data-tip': o.tip || null, onclick: () => open() }, h('i', null));
  el.sync = () => { const v = o.get(); el.style.setProperty('--c', v || 'transparent'); el.classList.toggle('none', !v); };
  const open = () => {
    let now = hsv(o.get() || '#ffffff');
    const put = (c, live) => { o.set(c, live); el.sync(); paint(); }, pad = h('div', { class: 'cp-pad' }, h('i', null)), hue = h('div', { class: 'cp-hue' }, h('i', null)), text = h('input', { type: 'text', class: 'field cp-hex', maxlength: 7, 'aria-label': '色の番号' });
    const paint = () => { pad.style.setProperty('--h', `hsl(${now[0]} 100% 50%)`); pad.firstChild.style.left = now[1] * 100 + '%'; pad.firstChild.style.top = (1 - now[2]) * 100 + '%'; hue.firstChild.style.left = (now[0] / 360) * 100 + '%'; if (document.activeElement !== text) text.value = o.get() || ''; };
    const drag = (box, fn) => { const go = (e) => { const r = box.getBoundingClientRect(); fn(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)); put(unhsv(now), true); }; box.addEventListener('pointerdown', (e) => { box.setPointerCapture(e.pointerId); go(e); const end = () => { box.removeEventListener('pointermove', go); o.done?.(); }; box.addEventListener('pointermove', go); box.addEventListener('pointerup', end, { once: true }); box.addEventListener('pointercancel', end, { once: true }); }); };
    drag(pad, (x, y) => { now = [now[0], x, 1 - y]; });
    drag(hue, (x) => { now = [Math.min(359.9, x * 360), now[1], now[2]]; });
    text.addEventListener('input', () => { const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.value.trim()); if (!m) return; const c = '#' + (m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]).toLowerCase(); now = hsv(c); put(c, true); });
    text.addEventListener('change', () => o.done?.());
    text.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) box.close(); });
    const sw = (c) => h('button', { type: 'button', class: 'swatch' + (c ? '' : ' none'), style: c ? { background: c } : {}, 'aria-label': c ? `色 ${c}` : o.none, onclick: () => { if (c) now = hsv(c); put(c, false); o.done?.(); } });
    const box = popover(el, [pad, hue, h('div', { class: 'cp-row' }, text, window.EyeDropper && iconBtn('dropper', '画面から色を取る', async () => { try { const { sRGBHex } = await new window.EyeDropper().open(); now = hsv(sRGBHex); put(sRGBHex, false); o.done?.(); } catch { /* やめたとき */ } }), o.none !== undefined && btn(null, o.none || 'なし', () => { put('', false); o.done?.(); box.close(); }, { class: 'tiny' })), h('div', { class: 'swatches' }, COLORS.map(sw)), recent.length > 0 && h('div', { class: 'swatches' }, recent.map(sw))], { className: 'cp', onclose: () => { const c = o.get(); if (c && !COLORS.includes(c)) recent = [c, ...recent.filter((x) => x !== c)].slice(0, 12); } });
    paint();
  };
  el.sync();
  return el;
}

/** 検索らん */
export function search(placeholder, oninput) {
  const input = h('input', { type: 'search', placeholder, 'aria-label': placeholder, oninput: () => oninput(input.value.trim().toLowerCase()) });
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { input.value = ''; oninput(''); input.blur(); } });
  const el = h('label', { class: 'search' }, svg('search'), input);
  el.input = input;
  return el;
}
/** ひらがな・カタカナ・全角のちがいを気にせずに探す */
const plain = (s) => s.toLowerCase().normalize('NFKC').replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const matches = (q, ...texts) => { const t = plain(texts.filter(Boolean).join(' ')); return plain(q).split(/\s+/).every((w) => t.includes(w)); };

/** 押しっぱなしでつかめるようにする（ドラッグして別の場所へ運ぶ）。make(e) は { data, ghost } を返す */
export const carry = { data: null, ghost: null };
