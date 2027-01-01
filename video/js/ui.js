// 画面の部品（ボタン・つまみ・お知らせ・確認など）

import { icon } from './icons.js';
import { COLORS } from './presets.js';
import { $, clamp, h } from './util.js';

/** アイコンだけのボタン。label は読み上げと、マウスを乗せたときの説明に使う */
export const iconBtn = (name, label, onclick, props = {}) =>
  h('button', { type: 'button', 'aria-label': label, title: label, onclick, html: icon(name), ...props, class: 'ib ' + (props.class || '') });

/** アイコンと文字のボタン */
export const btn = (name, text, onclick, props = {}) => {
  const b = h('button', { type: 'button', onclick, ...props, class: 'btn ' + (props.class || '') });
  if (name) b.innerHTML = icon(name);
  b.append(h('span', null, text));
  return b;
};

// ---- お知らせ --------------------------------------------------------------

/** 画面の下に短いお知らせを出す。action = { text, run } を渡すとボタンがつく */
export function toast(text, { bad = false, action = null, ms = bad ? 9000 : action ? 6000 : 3500 } = {}) {
  const box = $('#toasts'), front = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  if (box.parentNode !== front) front.append(box); // ダイアログの後ろに隠れないようにする
  // ふつうのお知らせは新しいものと入れ替え、困りごとのお知らせは2つまで残す
  for (const old of [...box.children]) if (old.dataset.text === text || !old.classList.contains('bad')) old.remove();
  while (box.children.length > 1) box.firstChild.remove();
  const close = () => { el.classList.add('bye'); setTimeout(() => el.remove(), 200); };
  const el = h('div', { class: 'toast' + (bad ? ' bad' : ''), 'data-text': text },
    h('p', null, text),
    action && h('button', { type: 'button', class: 'link', onclick: () => { close(); action.run(); } }, action.text),
    iconBtn('close', '閉じる', close));
  box.append(el);
  setTimeout(close, ms);
  return close;
}

// ---- ダイアログ ------------------------------------------------------------

/** 中身を入れて開く。閉じたら onclose が呼ばれ、DOMからも消える */
export function openDialog(content, { title, className = '', onclose, locked = false } = {}) {
  const d = h('dialog', { class: 'dialog ' + className, 'aria-label': title });
  d.append(...[content].flat());
  d.addEventListener('cancel', (e) => { if (d.locked) e.preventDefault(); });
  d.addEventListener('click', (e) => { if (e.target === d && !d.locked) d.close(); });
  d.addEventListener('close', () => {
    const box = $('#toasts');
    if (d.contains(box)) document.body.append(box);
    d.remove();
    onclose?.();
  });
  d.locked = locked;
  document.body.append(d);
  d.showModal();
  return d;
}

/** はい・いいえを聞く。はいなら true */
export function ask({ title, text, ok, cancel = 'やめる', danger = false }) {
  return new Promise((resolve) => {
    let yes = false;
    const d = openDialog([
      h('h2', null, title),
      text && h('p', null, text),
      h('div', { class: 'dialog-row' },
        h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, cancel),
        h('button', { type: 'button', class: 'btn ' + (danger ? 'danger' : 'go'), autofocus: true, onclick: () => { yes = true; d.close(); } }, ok)),
    ], { title, className: 'small', onclose: () => resolve(yes) });
  });
}

/** 1行の文字を入力してもらう。やめたら null */
export function askText({ title, value = '', ok = '決定', placeholder = '' }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { type: 'text', class: 'field', value, placeholder, maxlength: 60, 'aria-label': title });
    const d = openDialog(h('form', { onsubmit: (e) => { e.preventDefault(); result = input.value.trim(); d.close(); } },
      h('h2', null, title), input,
      h('div', { class: 'dialog-row' },
        h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'やめる'),
        h('button', { type: 'submit', class: 'btn go' }, ok))),
    { title, className: 'small', onclose: () => resolve(result) });
    input.select();
  });
}

/** ボタンのそばに小さな一覧を出す。items = [{ icon, text, run, danger }] */
export function popMenu(anchor, items) {
  const r = anchor.getBoundingClientRect();
  const list = h('div', { class: 'menu' }, items.map((it) => btn(it.icon, it.text, () => { d.close(); it.run(); }, { class: it.danger ? 'danger' : '' })));
  const d = openDialog(list, { title: 'メニュー', className: 'menu-dialog' });
  const { offsetWidth: w, offsetHeight: hh } = list;
  list.style.left = clamp(r.right - w, 8, innerWidth - w - 8) + 'px';
  list.style.top = clamp(r.bottom + 4, 8, innerHeight - hh - 8) + 'px';
}

// ---- 設定の部品 ------------------------------------------------------------

/**
 * 設定パネルの部品を作る道具。作った部品は値の読み方（get）を覚えていて、
 * sync() を呼ぶと、元に戻したときなどに表示を今の値に合わせ直す。
 */
export class Kit {
  #syncs = [];
  busy = false; // つまみを動かしている最中か
  /** edit(fn, tag) … 値を書き換える関数。seal() … つまみから手を離したとき */
  constructor({ edit, seal }) {
    this.edit = edit;
    this.seal = () => { this.busy = false; seal(); };
  }

  track(fn) { this.#syncs.push(fn); fn(); }
  sync() { for (const fn of this.#syncs) fn(); }

  /**
   * つまみ。pos / val を渡すと、つまみの位置（0〜1）と値を好きな形で対応づけられる。
   * zero … 塗りの起点にする値（明るさのようにプラスマイナスがあるもの）
   */
  slider({ label, get, set, min = 0, max = 1, step = 0.01, fmt = String, pos, val, reset, zero, tag = label }) {
    const range = pos ? { min: 0, max: 1, step: 0.001 } : { min, max, step };
    const toPos = pos || ((v) => v), toVal = val || ((x) => x);
    const input = h('input', { type: 'range', ...range, 'aria-label': label });
    const out = h('output', null);
    const back = reset === undefined ? null : iconBtn('reset', `${label}を元に戻す`, () => { this.edit(() => set(reset), null); }, { class: 'mini' });
    const paint = (v) => {
      const k = (x) => clamp((toPos(x) - range.min) / (range.max - range.min), 0, 1) * 100;
      const a = k(zero ?? (pos ? val(0) : min)), b = k(v);
      el.style.setProperty('--a', Math.min(a, b) + '%');
      el.style.setProperty('--b', Math.max(a, b) + '%');
      out.textContent = fmt(v);
      input.setAttribute('aria-valuetext', fmt(v));
      if (back) back.classList.toggle('off', Math.abs(v - reset) < 1e-6);
    };
    input.addEventListener('input', () => { const v = toVal(+input.value); this.busy = true; this.edit(() => set(v), 'つまみ:' + tag); paint(get()); });
    input.addEventListener('change', () => this.seal());
    const el = h('div', { class: 'slider' }, h('div', { class: 'slider-top' }, h('span', null, label), back, out), input);
    this.track(() => { const v = get(); input.value = toPos(v); paint(v); });
    return el;
  }

  /** 1つだけ選ぶボタンの並び。options = [[値, 名前, アイコン?, 説明?], …] */
  chips({ label, options, get, set, wide = false }) {
    const bs = options.map(([v, name, ic, note]) => {
      const b = h('button', { type: 'button', class: 'chip', onclick: () => this.edit(() => set(v), null) });
      if (ic) b.innerHTML = icon(ic);
      b.append(h('span', null, name, note && h('small', null, note)));
      return [v, b];
    });
    this.track(() => { const now = get(); for (const [v, b] of bs) b.setAttribute('aria-pressed', String(v === now)); });
    return h('div', { class: 'group' }, label && h('span', { class: 'label' }, label),
      h('div', { class: 'chips' + (wide ? ' wide' : ''), role: 'group', 'aria-label': label }, bs.map((x) => x[1])));
  }

  /** 見本つきのタイルの並び。options = [{ id, name }]、draw(option) は見本の要素を返す */
  tiles({ label, options, get, set, draw, cols = '' }) {
    const bs = options.map((o) => [o.id, h('button', { type: 'button', class: 'tile', onclick: () => this.edit(() => set(o.id, o), null) },
      h('span', { class: 'tile-pic' }, draw(o)), h('span', { class: 'tile-name' }, o.name))]);
    this.track(() => { const now = get(); for (const [v, b] of bs) b.setAttribute('aria-pressed', String(v === now)); });
    return h('div', { class: 'group' }, label && h('span', { class: 'label' }, label),
      h('div', { class: 'tiles ' + cols, role: 'group', 'aria-label': label }, bs.map((x) => x[1])));
  }

  toggle({ label, get, set, note }) {
    const input = h('input', { type: 'checkbox', role: 'switch', onchange: () => this.edit(() => set(input.checked), null) });
    this.track(() => { input.checked = !!get(); });
    return h('label', { class: 'toggle' }, h('span', null, label, note && h('small', null, note)), input, h('i', null));
  }

  /** 色を選ぶ。none を渡すと「なし」も選べる（値は空文字） */
  colors({ label, get, set, none = null }) {
    const list = none ? ['', ...COLORS] : COLORS;
    const bs = list.map((c) => [c, h('button', {
      type: 'button', class: 'swatch' + (c ? '' : ' none'), style: c ? { background: c } : {}, 'aria-label': c ? `色 ${c}` : none, title: c ? c : none,
      onclick: () => this.edit(() => set(c), null),
    })]);
    const input = h('input', { type: 'color', 'aria-label': `${label || '色'}を自由に選ぶ` });
    input.addEventListener('input', () => { this.busy = true; this.edit(() => set(input.value), '色:' + label); });
    input.addEventListener('change', () => this.seal());
    const free = h('label', { class: 'swatch free', title: '自由に選ぶ' }, input);
    this.track(() => {
      const now = get();
      let hit = false;
      for (const [c, b] of bs) { const on = c === now; hit ||= on; b.setAttribute('aria-pressed', String(on)); }
      free.classList.toggle('on', !hit);
      free.style.setProperty('--c', hit ? 'transparent' : now);
      if (now) input.value = now;
    });
    return h('div', { class: 'group' }, label && h('span', { class: 'label' }, label), h('div', { class: 'swatches' }, bs.map((x) => x[1]), free));
  }

  /** 秒数を少しずつ増やしたり減らしたりする */
  seconds({ label, get, set, step = 0.1, min = 0, max = Infinity, fmt }) {
    const out = h('output', null);
    const go = (d) => this.edit(() => set(clamp(Math.round((get() + d) * 100) / 100, min, max)), '秒:' + label);
    const hold = (d, name, text) => {
      const b = iconBtn(name, text, null, { class: 'step' });
      let id = 0;
      const stop = () => { clearTimeout(id); if (id) this.seal(); id = 0; };
      const again = (ms) => { go(d); id = setTimeout(() => again(Math.max(40, ms * 0.85)), ms); };
      b.addEventListener('pointerdown', (e) => { if (e.button === 0) { b.setPointerCapture(e.pointerId); again(380); } });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, stop);
      b.addEventListener('click', (e) => { if (e.detail === 0) { go(d); this.seal(); } }); // キーボードで押したとき
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      return b;
    };
    this.track(() => { out.textContent = fmt(get()); });
    return h('div', { class: 'stepper' }, h('span', null, label), hold(-step, 'minus', `${label}を減らす`), out, hold(step, 'plus', `${label}を増やす`));
  }
}
