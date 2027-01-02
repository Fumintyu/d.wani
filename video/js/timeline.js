// タイムライン。クリップは1枚のキャンバスに描き、左の見出しだけをふつうの部品で作る。
// 再生位置の線などは別の透明なキャンバスに描き、再生中に全体を描き直さなくて済むようにする。

import { isAnimated, keyAt, sample, setKey, valueAt } from './anim.js';
import { colorOf, KIND_NAME } from './app.js';
import { icon } from './icons.js';
import { camOf, isVisual, lengthOf, seqOf, srcAt, TRACK_H, typeOf } from './model.js';
import { camsOf } from './multi.js';
import * as O from './ops.js';
import { quickPic } from './quick.js';
import { drawRide, lineItems, rideAt, rideDouble, rideDown, rideDrag, rideMenu, volOf, volY } from './ride.js';
import { innerFrame } from './scene.js';
import { prefs } from './store.js';
import { exact } from './time.js';
import { transOf } from './trans.js';
import { askText, openMenu, toast } from './ui.js';
import { clamp, h, rafOnce } from './util.js';

export const RULER = 30, MIN_Z = 0.0008, MAX_Z = 60, HOT = '#ff6a5c', EYE = '#ffd94a';
const EDGE = 7;
export const FONT = '11px "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", system-ui, sans-serif';
const db = (v) => (v <= -60 ? 0 : 10 ** (v / 20));
const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16), f = (x) => Math.round(clamp(k < 0 ? x * (1 + k) : x + (255 - x) * k, 0, 255)); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; };
const cur = (body, x, y, back) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='26' height='26' fill='none' stroke-linecap='round' stroke-linejoin='round'><g stroke='#000' stroke-width='4'>${body}</g><g stroke='#fff' stroke-width='1.8'>${body}</g></svg>`)}") ${x} ${y}, ${back}`;
const BR = { in: "<path d='M14 5H9v16h5'/>", out: "<path d='M12 5h5v16h-5'/>" };
const CURSORS = {
  trimin: cur(`${BR.in}<path d='M14 13h7M18 10l3 3-3 3'/>`, 9, 13, 'ew-resize'), trimout: cur(`${BR.out}<path d='M12 13H5M8 10l-3 3 3 3'/>`, 17, 13, 'ew-resize'), roll: cur("<path d='M13 4v18M9 9l-4 4 4 4M17 9l4 4-4 4'/>", 13, 13, 'col-resize'),
  ripplein: cur(`<path d='M14 5H9v16h5M14 13h7M18 10l3 3-3 3M5 9v8'/>`, 9, 13, 'ew-resize'), rippleout: cur("<path d='M12 5h5v16h-5M12 13H5M8 10l-3 3 3 3M21 9v8'/>", 17, 13, 'ew-resize'), rate: cur("<path d='M6 5v16M20 5v16M9 13h8M11 10.5l-2.5 2.5 2.5 2.5M15 10.5l2.5 2.5-2.5 2.5'/>", 13, 13, 'ew-resize'),
  razor: cur("<path d='M13 3v20M8 8h10v6H8z'/>", 13, 13, 'crosshair'), slip: cur("<path d='M8 5v16M18 5v16M3 13h20M6 10l-3 3 3 3M20 10l3 3-3 3'/>", 13, 13, 'ew-resize'), slide: cur("<path d='M9 7h8v12H9zM6 10l-3 3 3 3M20 10l3 3-3 3'/>", 13, 13, 'ew-resize'), pen: cur("<path d='M5 21l2-6L18 4l4 4L11 19z'/>", 5, 21, 'crosshair'), line: 'ns-resize',
};
/** クリップごとに、線で見せる項目 */
const lineOf = (c) => (c.kind === 'audio' ? 'vol' : isVisual(c) ? 'op' : null);
const lineK = (path, v) => (path === 'vol' ? volY(v) : clamp(v / 100, 0, 1)), lineV = (path, k) => (path === 'vol' ? Math.round(volOf(k) * 10) / 10 : Math.round(clamp(k, 0, 1) * 100));
export const lineText = (path, v) => (path === 'vol' ? (v <= -60 ? '無音' : `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`) : `${Math.round(v)}%`);

/** 音の大きさ（0〜1）。入れ子のシーケンスは、中の音から求める */
export function peakOf(A, c, s, ch, u0, u1, depth = 0) {
  let a = srcAt(c, u0), b = srcAt(c, u1);
  if (b < a) [a, b] = [b, a];
  if (c.media) { const m = A.store.medias.get(c.media); return m?.peaks ? m.peaks.max(ch, Math.max(0, a), b) : 0; }
  const q = c.seq && depth < 4 && seqOf(A.p, c.seq);
  if (!q) return 0;
  const fps = exact(q.fps), f0 = a * fps, f1 = Math.max(b * fps, f0 + 0.01), only = camOf(q, c);
  let v = 0;
  for (const t of q.tracks) { if (t.type !== 'a' || (only ? t.id !== only : t.off)) continue; for (const x of t.clips) { if (x.off || x.f >= f1 || O.endOf(x) <= f0) continue; const l = Math.max(0, (f0 - x.f) / fps), r = Math.min(x.n, f1 - x.f) / fps; v += peakOf(A, x, q, ch, l, r, depth + 1) * db(valueAt(x, 'vol', Math.round(l * fps) + x.z) + t.vol); } }
  return Math.min(1, v);
}

/** カメラの番号につける色 */
const CAM_COLOR = ['#8fd8a8', '#ffc46b', '#9cc7ff', '#ff9d8f', '#cfb4ff', '#f4e06a', '#7fe0dd', '#ffb1da', '#c9d38c'];

export class Timeline {
  z = 4; x = 0; y = 0; rows = []; hover = null; snapAt = null; _cv; _top; _ru; _W = 0; _H = 0; _drag = null; _ghost = null; _space = false; _touches = new Map(); _pinch = null;
  /** 名前の帯や細かいつまみを出さず、絵を段いっぱいに見せる（スマホ用） */
  slim = false;

  constructor(A) {
    this.A = A;
    const cv = (n) => h('canvas', { class: n });
    this._cv = cv('tl-main'); this._top = cv('tl-top'); this._ru = cv('tl-ruler');
    this.heads = h('div', { class: 'tl-heads' });
    this.corner = h('div', { class: 'tl-corner' });
    this.body = h('div', { class: 'tl-body', tabindex: -1 }, this._cv, this._top);
    this.bar = h('div', { class: 'tl-hbar' }, h('div', { class: 'tl-thumb' }, h('i', { class: 'l' }), h('i', { class: 'r' })));
    this.vbar = h('div', { class: 'tl-vbar' }, h('div', null));
    this.tip = h('div', { class: 'tl-tip', hidden: true });
    this.empty = h('div', { class: 'tl-empty', hidden: true }, h('p', null, 'ここに素材をドラッグして編集を始めます'), h('small', null, '動画・写真・音楽のファイルを、直接ここに落としても大丈夫です'));
    this.el = h('div', { class: 'tl' }, this.corner, h('div', { class: 'tl-ruler-box' }, this._ru), h('div', { class: 'tl-heads-box' }, this.heads), this.body, this.vbar, this.empty, this.bar, this.tip);
    this.draw = rafOnce(() => this._draw());
    this.over = rafOnce(() => this._over());
    new ResizeObserver(() => this._size()).observe(this.body);
    new ResizeObserver(() => this._size()).observe(this._ru.parentNode);
    this._events();
    this._bar();
    const { store, player } = A;
    store.on('load', () => { this._sig = ''; this.fresh = true; });
    store.on('change', () => this.sync());
    store.on('select', () => { this.draw(); });
    store.on('media', () => this.draw());
    store.on('prefs', () => this.draw());
    store.on('leave', () => { store.views[store.p.cur] = { ...store.views[store.p.cur], z: this.z, x: this.x, y: this.y }; });
    store.on('seq', () => { const v = store.views[store.p.cur]; if (v?.z) Object.assign(this, { z: v.z, x: v.x, y: v.y }); else this.fresh = true; });
    player.on('time', () => { if (player.playing) this._follow(); this.over(); });
    player.on('state', () => this.over());
    A.on('tool', () => { this._cursor(); this.over(); });
    A.targets.push({ el: this.body, accept: (it) => ['media', 'seq', 'fx', 'afx', 'afxp', 'look', 'trans', 'atrans', 'template', 'style', 'text', 'shape', 'color', 'adjust', 'stamp', 'own', 'item'].includes(it.kind), over: (e, it) => this._dragOver(e, it), leave: () => { this._ghost = null; this.snapAt = null; this._say(null); this.over(); }, drop: (e, it) => this._drop(e, it) });
  }

  // ---- 座標 ----

  get s() { return this.A.s; }
  X = (f) => f * this.z - this.x;
  F = (px) => (px + this.x) / this.z;
  /** 再生位置の線を引く場所 */
  _at() { return this.X(this.A.f); }
  get view() { return this._W; }
  get _total() { return this.rows.reduce((a, r) => a + r.h, 0) + this.padT + this.padB; }
  padT = 22; padB = 30;

  _size() {
    const dpr = devicePixelRatio || 1, r = this.body.getBoundingClientRect(), q = this._ru.parentNode.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this._W = r.width; this._H = r.height;
    for (const c of [this._cv, this._top]) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    this._ru.width = Math.round(q.width * dpr); this._ru.height = Math.round(q.height * dpr);
    if (this.fresh && this.s) this.fit(true);
    this._clampY();
    this._draw(); this._over();
  }

  /** トラックの並びを作り直す。上から、字幕・映像（手前が上）・音声 */
  _layout() {
    const { s } = this, by = (type) => O.tracksOf(s, type), list = [...by('c').reverse(), ...by('v').reverse(), ...by('a')];
    let y = this.padT;
    this.rows = list.map((t, i) => { const r = { t, y, h: t.h || TRACK_H[t.type], i }; y += r.h; return r; });
  }
  rowAt(py) { const y = py + this.y; return this.rows.find((r) => y >= r.y && y < r.y + r.h) || null; }

  // ---- 見える範囲 ----

  _clampX() { const len = this.s ? lengthOf(this.s) : 0; this.x = clamp(this.x, 0, Math.max(0, Math.max(len, this.s?.out || 0) * this.z - this._W * 0.25)); }
  _clampY() { this.y = clamp(this.y, 0, Math.max(0, this._total - this._H)); }
  scroll(dx, dy = 0) { this.x += dx; this.y += dy; this._clampX(); this._clampY(); this.draw(); this.over(); }
  zoom(z, px = null) {
    const f = px === null ? this.A.f : this.F(px), at = px ?? (this.X(f) >= 0 && this.X(f) <= this._W ? this.X(f) : this._W / 2);
    this.z = clamp(z, MIN_Z, MAX_Z);
    this.x = f * this.z - at;
    this._clampX(); this.draw(); this.over();
  }
  /** 全体が見えるようにする。もう一度押すと元の大きさ */
  fit(first = false) {
    if (!this.s || !this._W) return;
    const len = lengthOf(this.s);
    if (!first && this.back && this.isFit) { ({ z: this.z, x: this.x } = this.back); this.back = null; this.isFit = false; this._clampX(); this.draw(); this.over(); return; }
    if (!first) this.back = { z: this.z, x: this.x };
    this.fresh = false;
    this.z = clamp(len ? (this._W - 40) / len : (this._W - 40) / (exact(this.s.fps) * 60), MIN_Z, MAX_Z);
    if (first && len) this.z = Math.min(this.z, 120 / exact(this.s.fps));
    this.x = 0; this.isFit = true;
    this.draw(); this.over();
  }
  show(f) { const p = this.X(f); if (p < 20 || p > this._W - 30) { this.x = f * this.z - this._W * 0.3; this._clampX(); this.draw(); } this.over(); }
  _follow() {
    if (this._drag || prefs.follow === 'none') return;
    const p = this.X(this.A.f);
    if (prefs.follow === 'smooth') { const want = this.A.f * this.z - this._W / 2; if (Math.abs(want - this.x) > 0.5 && want > 0) { this.x = want; this._clampX(); this.draw(); } } else if (p > this._W - 24 || p < 0) { this.x = this.A.f * this.z - (this.A.player.rate < 0 ? this._W - 60 : 40); this._clampX(); this.draw(); }
  }

  // ---- 左の見出し ----

  _sig = ''; _was = null;
  sync() {
    if (this.fresh && this.s && this._W) this.fit(true);
    const { s } = this;
    if (!s) return;
    // 空だったところに初めて置いたときは、置いたものがちょうどよく見える大きさにする
    const len = lengthOf(s);
    if (len && this._was === 0 && this._W) { this.z = clamp((this._W - 40) / (len * 1.5), MIN_Z, 120 / exact(s.fps)); this.x = 0; }
    this._was = len;
    this._layout();
    const sig = this.rows.map((r) => r.t.id + r.t.type + r.t.name).join() + s.id;
    if (sig !== this._sig) { this._sig = sig; this._heads(); }
    for (const r of this.rows) {
      const el = this._head.get(r.t.id), { t } = r;
      el.style.height = r.h + 'px';
      el.classList.toggle('small', r.h < 40);
      el.classList.toggle('on', t.id === s.tv || t.id === s.ta);
      el.classList.toggle('locked', t.lock);
      const set = (k, on, ic) => { const b = el.querySelector(`[data-b=${k}]`); if (b) { b.setAttribute('aria-pressed', String(on)); if (ic) b.innerHTML = icon(ic); } };
      set('lock', t.lock, t.lock ? 'lock' : 'unlock'); set('sync', t.sync !== false); set('eye', !t.off, t.off ? 'eyeOff' : 'eye'); set('mute', t.off); set('solo', t.solo); set('line', !!t.line);
    }
    this.heads.style.paddingTop = this.padT + 'px';
    this._clampX(); this._clampY();
    this.empty.hidden = s.tracks.some((t) => t.clips.length);
    this.draw(); this.over();
  }
  _head = new Map();
  _heads() {
    const { A } = this;
    this.heads.textContent = '';
    this._head.clear();
    for (const { t } of this.rows) {
      const b = (k, ic, label, run) => h('button', { type: 'button', class: 'tb', 'data-b': k, 'data-tip': label, 'aria-label': label, html: icon(ic), onclick: (e) => run(e) });
      const all = (fn, e) => A.edit('トラックの設定', (q) => { const x = q.tracks.find((y) => y.id === t.id); for (const y of e.shiftKey ? q.tracks.filter((z) => z.type === t.type) : [x]) fn(y, x); }, { settle: false });
      const flip = (k) => (e) => { const now = this.s.tracks.find((y) => y.id === t.id)[k]; all((y) => { y[k] = k === 'sync' ? now === false : !now; }, e); };
      const chip = h('button', { type: 'button', class: 'chip', 'data-tip': t.type === 'c' ? '字幕トラック' : '素材を置く先にする（ダブルクリックで名前を変える）', ondblclick: () => this._renameTrack(t.id), onclick: () => A.edit('置く先のトラック', (q) => { if (t.type === 'v') q.tv = t.id; if (t.type === 'a') q.ta = t.id; }, { settle: false }) }, t.type === 'c' ? 'C' : t.name.length > 3 ? `${t.type === 'v' ? 'V' : 'A'}${O.tracksOf(A.s, t.type).indexOf(t) + 1}` : t.name);
      const grip = h('div', { class: 'grip', 'data-tip': 'ドラッグで高さを変える' });
      const el = h('div', { class: `th th-${t.type}${t.type !== 'c' && t.name.length < 4 ? ' same' : ''}` }, chip, h('div', { class: 'th-b' }, b('lock', 'unlock', 'ロック（Shiftで全部）', flip('lock')), t.type !== 'c' && b('sync', 'sync', '挿入やリップルで一緒に動かす', flip('sync')), t.type === 'a' ? [b('line', 'graph', 'トラック全体の音量の線を出す（Shiftで全部）', (e) => { const now = this.s.tracks.find((y) => y.id === t.id).line; all((y) => { y.line = now ? '' : 'vol'; }, e); }), b('mute', 'mute', 'ミュート', flip('off')), b('solo', 'star', 'ソロ（これだけ聞く）', flip('solo'))] : b('eye', 'eye', '表示・非表示', flip('off'))), h('span', { class: 'th-name', ondblclick: () => this._renameTrack(t.id) }, t.name), t.type === 'a' && h('i', { class: 'th-m' }, h('b', null), h('b', null)), grip);
      if (t.type === 'a') { el.querySelector('[data-b=mute]').textContent = 'M'; el.querySelector('[data-b=solo]').textContent = 'S'; }
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); this._trackMenu(t.id, e); });
      grip.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        e.preventDefault(); grip.setPointerCapture(e.pointerId);
        const y0 = e.clientY, h0 = t.h, move = (ev) => { const v = clamp(Math.round(h0 + ev.clientY - y0), 22, 260); for (const x of this.s.tracks) if (x.id === t.id || (ev.shiftKey && x.type === t.type)) x.h = v; this.sync(); };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', () => grip.removeEventListener('pointermove', move), { once: true });
      });
      this._head.set(t.id, el);
      this.heads.append(el);
    }
  }
  _renameTrack(id) { const t = this.s.tracks.find((x) => x.id === id); askText({ title: 'トラックの名前', value: t.name }).then((v) => v && this.A.edit('トラックの名前', (q) => { q.tracks.find((x) => x.id === id).name = v; })); }
  _trackMenu(id, e) { openMenu(this._trackItems(id), { x: e.clientX, y: e.clientY }); }
  _trackItems(id) {
    const { A, s } = this, t = s.tracks.find((x) => x.id === id), name = { v: '映像', a: '音声', c: '字幕' }[t.type], i = O.tracksOf(s, t.type).indexOf(t), up = t.type === 'a' ? -1 : 1;
    return [
      { text: `${name}トラックを上に追加`, icon: 'plus', run: () => A.edit('トラックを追加', (q) => { O.addTrack(q, t.type, t.type === 'a' ? i : i + 1); }) }, { text: `${name}トラックを下に追加`, icon: 'plus', run: () => A.edit('トラックを追加', (q) => { O.addTrack(q, t.type, t.type === 'a' ? i + 1 : i); }) }, null,
      { text: '上へ移動', icon: 'up', run: () => A.edit('トラックの並べ替え', (q) => O.moveTrack(q, id, up)) }, { text: '下へ移動', icon: 'down', run: () => A.edit('トラックの並べ替え', (q) => O.moveTrack(q, id, -up)) }, { text: '名前を変える', icon: 'edit', run: () => this._renameTrack(id) }, null,
      { text: 'このトラックを全部選ぶ', run: () => A.store.select(t.clips.map((c) => c.id), { link: false }) }, t.type !== 'c' && { text: 'すき間を全部詰める', run: () => A.closeAll(id) }, t.type === 'a' && { text: 'トラックにエフェクトをかける', icon: 'eq', run: () => A.emit('open', 'mixer') }, t.type === 'a' && !this.slim && { text: 'タイムラインに出す線', icon: 'graph', sub: lineItems(A, id) }, t.type === 'c' && { text: '字幕の見た目', icon: 'style', run: () => A.emit('open', 'caps') }, null,
      ...(this.slim ? [] : [{ text: '大きく表示', run: () => { t.h = 110; this.sync(); } }, { text: '小さく表示', run: () => { t.h = 30; this.sync(); } }, null]),
      { text: '空のトラックを全部消す', run: () => A.edit('空のトラックを消す', (q) => O.dropEmptyTracks(q)) }, { text: 'トラックを消す', icon: 'trash', danger: true, on: t.type !== 'v' || O.tracksOf(s, 'v').length > 1, run: () => A.edit('トラックを消す', (q) => O.removeTrack(q, id)) },
    ];
  }
  heights(d) { for (const t of this.s.tracks) t.h = clamp(Math.round(t.h * (d > 0 ? 1.35 : 1 / 1.35)), 24, 220); this.sync(); }

  // ---- 描く ----

  _ctx(cv) { const c = cv.getContext('2d'), d = devicePixelRatio || 1; c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, cv.width / d, cv.height / d); c.font = FONT; c.textBaseline = 'middle'; return c; }

  _draw() {
    const { s, A } = this;
    if (!s || !this._W) return;
    const c = this._ctx(this._cv), W = this._W, H = this._H, f0 = this.F(0), f1 = this.F(W);
    this.heads.style.transform = `translateY(${-this.y}px)`;
    c.fillStyle = '#151716';
    c.fillRect(0, 0, W, H);
    c.translate(0, -this.y);
    let last = null;
    for (const r of this.rows) {
      const { t } = r;
      if (r.y + r.h < this.y || r.y > this.y + H) { last = t; continue; }
      c.fillStyle = t.type === 'a' ? '#1d2220' : t.type === 'c' ? '#232119' : '#1f2124';
      c.fillRect(0, r.y, W, r.h - 1);
      if (last && last.type !== t.type) { c.fillStyle = '#0c0d0d'; c.fillRect(0, r.y - 2, W, 3); }
      last = t;
    }
    if (s.in !== null || s.out !== null) { const a = s.in ?? 0, b = s.out ?? lengthOf(s); c.fillStyle = 'rgba(255,255,255,.045)'; c.fillRect(this.X(a), this.y, (b - a) * this.z, H); }
    const { pick } = A.store;
    for (const r of this.rows) {
      if (r.y + r.h < this.y || r.y > this.y + H) continue;
      for (const k of r.t.clips) if (k.f < f1 + 2 / this.z && O.endOf(k) > f0) this._clip(c, r, k, W);
      for (const k of r.t.clips) for (const side of ['ti', 'to']) { const q = k[side] && O.transSpan(r.t, k, side); if (q && q.f0 < f1 && q.f1 > f0) this._trans(c, r, k, side, q, pick); }
      // 切っただけで、中身が続いている切れ目の印（Ctrl+J でつなぎ直せる）
      if (!this.slim && r.h >= 28) for (let i = 1; i < r.t.clips.length; i++) { const a = r.t.clips[i - 1], b = r.t.clips[i]; if (b.f < f0 || b.f > f1 || a.to || b.ti || Math.min(a.n, b.n) * this.z < 14 || !O.runsOn(s, a, b)) continue; const x = this.X(b.f), y = r.y + r.h - 9; c.fillStyle = '#fff'; c.strokeStyle = 'rgba(0,0,0,.7)'; c.lineWidth = 1; for (const d of [-1, 1]) { c.beginPath(); c.moveTo(x + d * 1.5, y); c.lineTo(x + d * 7, y - 4); c.lineTo(x + d * 7, y + 4); c.closePath(); c.fill(); c.stroke(); } }
      if (this._lined(r)) drawRide(this, c, r, W); else if (this.slim && r.t.k?.vol) drawRide(this, c, r, W, 'vol');
      if (pick?.kind === 'gap' && pick.t === r.t.id) { c.fillStyle = 'rgba(255,217,74,.16)'; c.strokeStyle = EYE; c.lineWidth = 1; const x = this.X(pick.f), w = (pick.e - pick.f) * this.z; c.fillRect(x, r.y + 1, w, r.h - 3); c.strokeRect(x + 0.5, r.y + 1.5, w - 1, r.h - 4); }
      if (pick?.kind === 'edge') for (const id of O.sameEdge(s, pick.id, pick.side, prefs.linked)) { const k = r.t.clips.find((q) => q.id === id); if (k) this._bracket(c, r, pick.side === 'in' ? k.f : O.endOf(k), pick.side, pick.mode); }
      if (r.t.lock) { c.save(); c.beginPath(); c.rect(0, r.y, W, r.h - 1); c.clip(); c.strokeStyle = 'rgba(255,255,255,.07)'; c.lineWidth = 2; c.beginPath(); for (let x = -((this.x % 12) + 12); x < W + r.h; x += 12) { c.moveTo(x, r.y); c.lineTo(x - r.h, r.y + r.h); } c.stroke(); c.restore(); }
    }
    for (const m of s.marks) { const x = this.X(m.f); if (x < -2 || x > W + 2) continue; c.strokeStyle = m.color; c.globalAlpha = 0.35; c.lineWidth = 1; c.beginPath(); c.moveTo(x + 0.5, this.y); c.lineTo(x + 0.5, this.y + H); c.stroke(); c.globalAlpha = 1; }
    this._ruler();
    this._bars();
  }

  _clip(c, r, k, W) {
    const { A, s } = this, x0 = this.X(k.f), x1 = this.X(O.endOf(k)), w = Math.max(1, x1 - x0), y = r.y + 1, H = r.h - 3, sel = A.sel.has(k.id), base = colorOf(k), m = k.media && A.store.medias.get(k.media), gone = (k.media && !m && A.store.missing.has(k.media)) || (k.seq && !seqOf(A.p, k.seq));
    const vx0 = Math.max(x0, -4), vx1 = Math.min(x1, W + 4), rad = Math.min(4, w / 2);
    c.save();
    c.globalAlpha = k.off || r.t.off ? 0.45 : 1;
    c.beginPath(); c.roundRect(x0 + 0.5, y, Math.max(0.5, w - 1), H, rad); c.clip();
    c.fillStyle = gone ? '#7a2f2b' : sel ? shade(base, 0.24) : shade(base, -0.12);
    c.fillRect(vx0, y, vx1 - vx0, H);
    const { slim } = this, bar = !slim && H >= 34 && k.kind !== 'cap' ? 16 : 0, top = y + bar, body = H - bar, pic = (bar || (slim && H >= 26)) && w > 6 && (((k.kind === 'video' || k.kind === 'image') && m) || (k.kind === 'seq' && !gone)) && prefs.thumbs !== 'none';
    if (k.kind === 'audio') this._wave(c, r, k, vx0, vx1, top, body, base, sel);
    else if (pic && k.kind === 'seq') this._nested(c, k, x0, x1, top, body);
    else if (pic) this._thumbs(c, k, m, x0, x1, top, body);
    else if ((bar || slim) && k.kind === 'color') { const g = c.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, k.color); g.addColorStop(1, k.color2 || k.color); c.fillStyle = g; c.fillRect(vx0, top, vx1 - vx0, body); }
    if (bar) { c.fillStyle = sel ? 'rgba(0,0,0,.12)' : 'rgba(0,0,0,.28)'; c.fillRect(vx0, y, vx1 - vx0, bar); }
    // 線（音量・不透明度）とキーフレーム
    const path = this._lined(r) ? null : lineOf(k);
    if (path && !slim && H >= 40 && w > 14) this._line(c, k, path, vx0, vx1, top, body, sel);
    // 名前と印
    let tx = Math.max(x0, 0) + 5;
    const ty = bar ? y + bar / 2 + 0.5 : slim && (pic || k.kind === 'audio') ? y + 9.5 : y + H / 2 + 0.5, end = x1 - 4;
    const badge = (t, bg, fg = '#111') => { const q = c.measureText(t).width + 7; if (tx + q > end) return; c.fillStyle = bg; c.beginPath(); c.roundRect(tx, ty - 6, q, 12, 3); c.fill(); c.fillStyle = fg; c.font = '9.5px system-ui, sans-serif'; c.fillText(t, tx + 3.5, ty + 0.5); c.font = FONT; tx += q + 4; };
    if (w > 26) {
      const live = (k.fx || k.afx || []).filter((e) => e.on !== false).length + (k.masks?.length || 0);
      if (prefs.fxBadge && live && H >= 24) badge('fx', k.k && Object.keys(k.k).length ? '#ffd94a' : '#cfc2f2');
      if (k.kind !== 'cap' && 'speed' in k && (k.speed !== 1 || k.rev || k.ramp) && k.speed > 0) badge(`${k.rev ? '-' : ''}${k.ramp ? '可変' : Math.round(k.speed * 1000) / 10 + '%'}`, '#9fe3c0');
      if (k.link) { const d = this._off(k); if (d) badge(`${d > 0 ? '+' : ''}${d}`, '#ff6a5c', '#fff'); }
      const cam = k.kind === 'seq' && k.cam && !gone ? camsOf(seqOf(A.p, k.seq)).find((x) => x.id === camOf(seqOf(A.p, k.seq), k)) : null;
      if (cam) badge(String(cam.no), CAM_COLOR[(cam.no - 1) % CAM_COLOR.length]);
      if ((prefs.names && !(slim && pic && !gone)) || k.kind === 'text' || k.kind === 'cap') { const name = k.kind === 'text' ? (k.t.s || '').replace(/\n/g, ' ') : k.kind === 'cap' ? k.s.replace(/\n/g, ' ') : cam?.name || k.name || KIND_NAME[k.kind]; c.fillStyle = gone ? '#ffd6d2' : 'rgba(255,255,255,.94)'; c.save(); c.beginPath(); c.rect(tx - 2, y, Math.max(0, end - tx + 2), H); c.clip(); c.fillText(gone ? `素材が見つかりません：${name}` : name, tx, ty); c.restore(); }
    }
    c.restore();
    // ふち
    c.lineWidth = sel ? 2 : 1;
    c.strokeStyle = sel ? '#fff' : 'rgba(0,0,0,.55)';
    c.beginPath(); c.roundRect(x0 + (sel ? 1 : 0.5), y + (sel ? 1 : 0.5), Math.max(0.5, w - (sel ? 2 : 1)), H - (sel ? 2 : 1), rad); c.stroke();
    if (k.grp && w > 10) { c.fillStyle = '#c9a6ff'; c.fillRect(Math.max(x0 + 2, 0), y + H - 3, Math.min(w - 4, W), 2); }
    if (k.kind === 'audio' && (slim || H >= 34) && w > 22) this._fades(c, r, k, x0, x1, top, body, sel && !slim);
  }
  /** 組の相手とのずれ（コマ数） */
  _off(k) {
    if (!k.media || !k.speed || k.ramp) return 0;
    for (const t of this.s.tracks) for (const q of t.clips) if (q !== k && q.link === k.link && q.media === k.media && q.speed === k.speed && q.rev === k.rev && !q.ramp) { const fps = exact(this.s.fps), at = (o) => o.f - ((o.rev ? -1 : 1) * o.in * fps) / o.speed, d = Math.round(at(k) - at(q)); return Math.abs(d) < 1 ? 0 : d; }
    return 0;
  }

  _thumbs(c, k, m, x0, x1, y, H) {
    const a = (m.w || 16) / (m.h || 9), w = Math.max(8, H * a), fps = exact(this.s.fps), W = this._W;
    const put = (x, t) => { const pic = m.kind === 'image' ? m.thumbs[0]?.canvas : m.thumbFor(t, (w / this.z / fps) * Math.max(0.1, k.speed || 1)); if (pic) c.drawImage(pic, x, y, w, H); };
    if (prefs.thumbs === 'head' || m.kind === 'image') { const n = m.kind === 'image' ? Math.ceil((x1 - x0) / w) : 1; for (let i = Math.max(0, Math.floor(-x0 / w)); i < n && x0 + i * w < W; i++) put(x0 + i * w, k.in); if (m.kind !== 'image' && x1 - x0 > w * 2) put(x1 - w, srcAt(k, (k.n - 1) / fps)); return; }
    for (let i = Math.max(0, Math.floor(-x0 / w)); x0 + i * w < Math.min(x1, W); i++) put(x0 + i * w, srcAt(k, clamp((i * w + w / 2) / this.z, 0, k.n - 1) / fps));
  }

  /** 1つにまとめたクリップは、中の映像を組み合わせた絵を並べる */
  _nested(c, k, x0, x1, y, H) {
    const { A, s } = this, q = seqOf(A.p, k.seq), w = Math.max(12, (H * q.w) / q.h), W = this._W, only = camOf(q, k), put = (x, f) => quickPic(A, c, q, innerFrame(k, s, clamp(Math.round(f), k.f, O.endOf(k) - 1), q), x, y, w, H, { only });
    if (prefs.thumbs === 'head') { put(x0, k.f); if (x1 - x0 > w * 2) put(x1 - w, O.endOf(k) - 1); return; }
    for (let i = Math.max(0, Math.floor(-x0 / w)); x0 + i * w < Math.min(x1, W); i++) put(x0 + i * w, k.f + (i * w + w / 2) / this.z);
  }

  _wave(c, r, k, x0, x1, y, H, base, sel) {
    if (!prefs.waves || H < 12 || x1 - x0 < 2) return;
    const fps = exact(this.s.fps), two = H >= 46, n = two ? 2 : 1, hh = H / n, gain = db(k.vol), anim = isAnimated(k, 'vol');
    const a = Math.max(0, Math.floor(x0)), b = Math.min(Math.ceil(x1), this._W), at = (px) => clamp((px + this.x) / this.z - k.f, 0, k.n) / fps;
    c.fillStyle = sel ? 'rgba(12,40,26,.9)' : shade(base, 0.52);
    for (let i = 0; i < n; i++) {
      const mid = y + hh * (i + 0.5), up = [], half = hh / 2 - 1.5;
      for (let px = a; px < b; px++) { const u0 = at(px), u1 = at(px + 1), g = anim ? db(valueAt(k, 'vol', u0 * fps + k.z)) : gain, v = two ? peakOf(this.A, k, this.s, i, u0, u1) : Math.max(peakOf(this.A, k, this.s, 0, u0, u1), peakOf(this.A, k, this.s, 1, u0, u1)); up.push(Math.max(0.4, Math.min(1, v * g) ** 0.72 * half)); }
      if (!up.length) return;
      c.beginPath(); c.moveTo(a, mid);
      up.forEach((v, j) => c.lineTo(a + j + 0.5, mid - v));
      c.lineTo(b, mid);
      for (let j = up.length - 1; j >= 0; j--) c.lineTo(a + j + 0.5, mid + up[j]);
      c.closePath(); c.fill();
    }
  }

  _line(c, k, path, x0, x1, y, H, sel) {
    const at = (v) => y + 2 + (H - 4) * (1 - lineK(path, v)), keys = k.k[path];
    c.lineWidth = 1.3;
    c.strokeStyle = sel ? '#fff' : 'rgba(255,255,255,.55)';
    c.beginPath();
    if (!keys?.length) { c.moveTo(x0, at(k[path])); c.lineTo(x1, at(k[path])); } else for (let px = x0; px <= x1; px += 3) { const q = at(sample(keys, this.F(px) - k.f + k.z)); px === x0 ? c.moveTo(px, q) : c.lineTo(px, q); }
    c.stroke();
    const { pick } = this.A.store;
    for (const q of keys || []) {
      const px = this.X(k.f + q.t - k.z), py = at(q.v), on = pick?.kind === 'key' && pick.id === k.id && pick.path === path && pick.ts.includes(q.t);
      if (px < x0 - 6 || px > x1 + 6) continue;
      c.beginPath(); c.moveTo(px, py - 5); c.lineTo(px + 5, py); c.lineTo(px, py + 5); c.lineTo(px - 5, py); c.closePath();
      c.fillStyle = on ? EYE : '#fff'; c.strokeStyle = '#111'; c.lineWidth = 1; c.fill(); c.stroke();
    }
  }

  _fades(c, r, k, x0, x1, y, H, sel) {
    const show = sel || this.hover?.c?.id === k.id;
    for (const [side, n, x, d] of [['fi', k.fi, x0, 1], ['fo', k.fo, x1, -1]]) {
      const px = x + d * n * this.z;
      if (n > 0) { c.fillStyle = 'rgba(0,0,0,.42)'; c.beginPath(); c.moveTo(x, y); c.lineTo(px, y); c.lineTo(x, y + H); c.closePath(); c.fill(); c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1; c.beginPath(); c.moveTo(px, y); c.lineTo(x, y + H); c.stroke(); }
      if (show) { c.fillStyle = '#fff'; c.strokeStyle = '#111'; c.lineWidth = 1; c.beginPath(); c.arc(px + (n > 0 ? 0 : d * 5), y + 4, 3.6, 0, 7); c.fill(); c.stroke(); }
    }
  }

  _trans(c, r, k, side, q, pick) {
    const x0 = this.X(q.f0), w = (q.f1 - q.f0) * this.z, y = r.y + 1, H = r.h - 3, on = pick?.kind === 'trans' && pick.id === k.id && pick.side === side, th = Math.min(H, Math.max(14, H * 0.62)), yy = y + H - th - 1;
    c.save();
    c.beginPath(); c.roundRect(x0 + 0.5, yy, Math.max(2, w - 1), th, 3); c.clip();
    c.fillStyle = on ? '#fff1b0' : 'rgba(228,214,255,.86)'; c.fillRect(x0, yy, w, th);
    c.fillStyle = 'rgba(70,50,120,.28)'; c.beginPath();
    if (q.a && q.b) { c.moveTo(x0, yy); c.lineTo(x0 + w, yy + th); c.lineTo(x0, yy + th); } else if (q.b) { c.moveTo(x0, yy + th); c.lineTo(x0 + w, yy); c.lineTo(x0 + w, yy + th); } else { c.moveTo(x0, yy); c.lineTo(x0 + w, yy + th); c.lineTo(x0, yy + th); }
    c.fill();
    if (w > 30) { c.fillStyle = '#2a2140'; c.font = '10px system-ui, sans-serif'; c.fillText(r.t.type === 'a' ? { power: '音のクロスフェード', gain: '音（一定の変化）', exp: '音（急な変化）' }[q.x.type] || '音' : transOf(q.x.type).name, Math.max(x0, 0) + 5, yy + th / 2 + 0.5); c.font = FONT; }
    c.restore();
    c.strokeStyle = on ? EYE : 'rgba(0,0,0,.6)'; c.lineWidth = on ? 2 : 1; c.beginPath(); c.roundRect(x0 + 0.5, yy, Math.max(2, w - 1), th, 3); c.stroke();
  }
  _bracket(c, r, f, side, mode) { const x = this.X(f), y = r.y + 1, H = r.h - 3, d = side === 'in' ? 1 : -1; c.strokeStyle = mode === 'ripple' ? EYE : HOT; c.lineWidth = 3; c.beginPath(); if (mode === 'roll') { c.moveTo(x - 6, y + 1); c.lineTo(x + 6, y + 1); c.moveTo(x, y); c.lineTo(x, y + H); c.moveTo(x - 6, y + H - 1); c.lineTo(x + 6, y + H - 1); } else { c.moveTo(x + d * 7, y + 1.5); c.lineTo(x + d * 1.5, y + 1.5); c.lineTo(x + d * 1.5, y + H - 1.5); c.lineTo(x + d * 7, y + H - 1.5); } c.stroke(); }

  _ruler() {
    const { s } = this, c = this._ctx(this._ru), W = this._ru.clientWidth, fps = exact(s.fps), base = Math.round(s.fps);
    c.fillStyle = '#1b1d1c'; c.fillRect(0, 0, W, RULER);
    const steps = [1, 2, 5, 10, ...[1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].map((x) => x * base)], step = steps.find((x) => x * this.z >= 92) || 14400 * base;
    const sub = [10, 5, 4, 2].find((n) => step % n === 0 && (step / n) * this.z >= 7) || 1;
    c.font = '10.5px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
    for (let f = Math.floor(this.F(0) / step) * step; f * this.z - this.x < W; f += step) {
      if (f < 0) continue;
      const x = Math.round(this.X(f)) + 0.5;
      c.strokeStyle = 'rgba(255,255,255,.38)'; c.beginPath(); c.moveTo(x, RULER - 11); c.lineTo(x, RULER); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.16)'; c.beginPath(); for (let i = 1; i < sub; i++) { const q = Math.round(this.X(f + (step / sub) * i)) + 0.5; c.moveTo(q, RULER - 5); c.lineTo(q, RULER); } c.stroke();
      c.fillStyle = '#a9b0ac'; c.fillText(this.A.tc(f), x + 4, 10);
    }
    if (s.in !== null || s.out !== null) {
      const a = s.in ?? 0, b = s.out ?? Math.max(lengthOf(s), a + fps);
      c.fillStyle = 'rgba(255,217,74,.22)'; c.fillRect(this.X(a), RULER - 9, (b - a) * this.z, 9);
      c.fillStyle = EYE; for (const [f, d] of [[s.in, 1], [s.out, -1]]) if (f !== null) { const x = this.X(f); c.fillRect(d > 0 ? x : x - 3, RULER - 12, 3, 12); c.fillRect(d > 0 ? x : x - 7, RULER - 12, 7, 2); }
    }
    // 先に描いてある所は緑、再生が追いつかなかった所は赤
    const { bakes } = this.A, bar = (a, b, color) => { const x = this.X(a), w = (b - a) * this.z; if (x < W && x + w > 0) { c.fillStyle = color; c.fillRect(x, RULER - 3, Math.max(1, w), 3); } };
    for (const [a, b] of bakes.hot(s)) bar(a, b, '#ff5a4a');
    for (const g of bakes.ready(s)) bar(g.a, g.b, '#3ecb7f');
    for (const m of s.marks) {
      const x = this.X(m.f), on = this.A.store.pick?.kind === 'mark' && this.A.store.pick.id === m.id;
      if (m.n) { c.fillStyle = m.color; c.globalAlpha = 0.45; c.fillRect(x, 17, m.n * this.z, 5); c.globalAlpha = 1; }
      if (x < -8 || x > W + 8) continue;
      c.fillStyle = m.color; c.strokeStyle = on ? '#fff' : '#111'; c.lineWidth = on ? 2 : 1; c.beginPath(); c.moveTo(x - 5, 15); c.lineTo(x + 5, 15); c.lineTo(x + 5, 22); c.lineTo(x, 27); c.lineTo(x - 5, 22); c.closePath(); c.fill(); c.stroke();
      if (m.name) { c.fillStyle = '#e8ece9'; c.font = '10px system-ui, sans-serif'; c.fillText(m.name.slice(0, 16), x + 8, 21); c.font = '10.5px ui-monospace, Menlo, Consolas, monospace'; }
    }
    this._head2(c);
  }
  /** 目盛りの上の、再生位置のつまみ */
  _head2(c) { const x = Math.round(this._at()) + 0.5; c.fillStyle = HOT; c.beginPath(); c.moveTo(x - 6, RULER - 14); c.lineTo(x + 6, RULER - 14); c.lineTo(x + 6, RULER - 7); c.lineTo(x, RULER - 1); c.lineTo(x - 6, RULER - 7); c.closePath(); c.fill(); }

  _lastX = null;
  _over() {
    const { s, A } = this;
    if (!s || !this._W) return;
    const c = this._ctx(this._top), H = this._H, x = Math.round(this._at()) + 0.5;
    if (this._lastX !== x) { this._lastX = x; this._ruler(); }
    const line = (px, color, w = 1, dash) => { c.strokeStyle = color; c.lineWidth = w; c.setLineDash(dash || []); c.beginPath(); c.moveTo(px, 0); c.lineTo(px, H); c.stroke(); c.setLineDash([]); };
    if (this._ghost) this._paintGhost(c);
    if (this._drag?.box) { const { x0, y0, x1, y1 } = this._drag.box; c.fillStyle = 'rgba(255,217,74,.13)'; c.strokeStyle = EYE; c.lineWidth = 1; c.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); c.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0)); }
    if (this.snapAt !== null) { const q = Math.round(this.X(this.snapAt)) + 0.5; line(q, EYE, 1, [4, 3]); }
    if (A.tool === 'c' && this.hover?.c && !this._drag) { const r = this.rows.find((q) => q.t === this.hover.t) || this.rows.find((q) => q.t.id === this.hover.t.id); if (r) { const q = Math.round(this.X(this.hover.f)) + 0.5; c.strokeStyle = '#fff'; c.lineWidth = 1; c.beginPath(); c.moveTo(q, this.hover.all ? 0 : r.y - this.y); c.lineTo(q, this.hover.all ? H : r.y + r.h - this.y); c.stroke(); } }
    line(x, HOT, 1.4);
  }

  /** 再生中、音声トラックの見出しに出す小さなメーター */
  meters(levels) { for (const r of this.rows) { if (r.t.type !== 'a') continue; const el = this._head.get(r.t.id)?.querySelector('.th-m'), v = levels?.[r.t.id]; if (!el) continue; [0, 1].forEach((i) => { const k = v ? clamp(volY(20 * Math.log10(Math.max(1e-4, v[i]))) * 1.3, 0, 1) : 0; el.children[i].style.transform = `scaleY(${k.toFixed(3)})`; }); } }

  // ---- 下の帯（ズームとスクロール） ----

  _span() { return Math.max(lengthOf(this.s) * 1.15, this.F(this._W), 1); }
  _bars() {
    const all = this._span(), th = this.bar.firstChild, W = this.bar.clientWidth;
    th.style.left = (this.F(0) / all) * W + 'px';
    th.style.width = Math.max(26, (this._W / this.z / all) * W) + 'px';
    const t = this._total, v = this.vbar.firstChild;
    this.vbar.hidden = t <= this._H + 1;
    v.style.top = (this.y / t) * 100 + '%'; v.style.height = (this._H / t) * 100 + '%';
  }
  _bar() {
    const th = this.bar.firstChild;
    this.bar.addEventListener('pointerdown', (e) => {
      const side = e.target.className, W = this.bar.clientWidth, all = this._span(), x0 = e.clientX, a = this.F(0), b = this.F(this._W);
      if (e.target === this.bar) { this.x = ((e.offsetX / W) * all - (b - a) / 2) * this.z; this._clampX(); this.draw(); this.over(); return; }
      this.bar.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const d = ((ev.clientX - x0) / W) * all;
        if (side === 'l' || side === 'r') { const p = side === 'l' ? Math.max(0, Math.min(b - 3, a + d)) : a, q = side === 'r' ? Math.max(a + 3, b + d) : b; this.z = clamp(this._W / (q - p), MIN_Z, MAX_Z); this.x = p * this.z; } else this.x = (a + d) * this.z;
        this._clampX(); this.draw(); this.over();
      };
      this.bar.addEventListener('pointermove', move);
      this.bar.addEventListener('pointerup', () => this.bar.removeEventListener('pointermove', move), { once: true });
    });
    th.addEventListener('dblclick', () => this.fit());
    this.vbar.addEventListener('pointerdown', (e) => { const y0 = e.clientY, a = this.y; this.vbar.setPointerCapture(e.pointerId); const move = (ev) => { this.y = a + ((ev.clientY - y0) / this._H) * this._total; this._clampY(); this.draw(); this.over(); }; this.vbar.addEventListener('pointermove', move); this.vbar.addEventListener('pointerup', () => this.vbar.removeEventListener('pointermove', move), { once: true }); });
  }

  // ---- 何の上にいるか ----

  /** トラック全体の線を出しているか */
  _lined(r) { return r.t.type === 'a' && !!r.t.line && !this.slim && r.h >= 30; }
  hit(px, py) { const q = this._hit(px, py); if (q.r && !q.t.lock && this._lined(q.r)) q.ride = rideAt(this, q.r, px, py + this.y); return q; }
  _hit(px, py) {
    const r = this.rowAt(py), f = this.F(px), out = { px, py, f: Math.max(0, f), r, t: r?.t || null, c: null, part: 'empty' };
    if (!r) return out;
    const { t } = r, y = py + this.y, bar = r.h - 3 >= 34 && t.type !== 'c' ? 16 : 0, top = r.y + 1 + bar, H = r.h - 3 - bar;
    for (const c of t.clips) for (const side of ['ti', 'to']) {
      const q = c[side] && O.transSpan(t, c, side);
      if (!q) continue;
      const a = this.X(q.f0), b = this.X(q.f1), th = Math.min(r.h - 3, Math.max(14, (r.h - 3) * 0.62));
      if (px >= a - 3 && px <= b + 3 && y > r.y + r.h - 3 - th) { const e = Math.min(6, (b - a) / 4); return { ...out, c, part: px < a + e ? 'transIn' : px > b - e ? 'transOut' : 'trans', side, q }; }
    }
    let best = null;
    for (const c of t.clips) {
      const a = this.X(c.f), b = this.X(O.endOf(c)), e = Math.min(EDGE, (b - a) / 3);
      if (px < a - 4 || px > b + 4) continue;
      const near = [[Math.abs(px - a), 'in', px <= a + e], [Math.abs(px - b), 'out', px >= b - e]].filter((x) => x[2]).sort((p, q) => p[0] - q[0])[0];
      const inside = px >= a && px < b;
      if (!best || (inside && !best.inside)) best = { c, a, b, inside, edge: near?.[1] || null };
    }
    if (!best) return out;
    const { c, a, b } = best;
    Object.assign(out, { c, part: best.edge || 'body', a, b });
    if (!best.inside && !best.edge) return { ...out, c: null, part: 'empty' };
    if (c.kind === 'audio' && r.h - 3 >= 34 && b - a > 22) { for (const [part, n, x, d] of [['fi', c.fi, a, 1], ['fo', c.fo, b, -1]]) if (Math.hypot(px - (x + d * n * this.z + (n > 0 ? 0 : d * 5)), y - (top + 4)) < 7) return { ...out, part }; }
    const path = this._lined(r) ? null : lineOf(c);
    if (path && r.h - 3 >= 40 && b - a > 14) {
      const at = (v) => top + 2 + (H - 4) * (1 - lineK(path, v));
      for (const q of c.k[path] || []) if (Math.hypot(px - this.X(c.f + q.t - c.z), y - at(q.v)) < 7) return { ...out, part: 'key', path, key: q };
      const v = valueAt(c, path, clamp(f - c.f, 0, c.n - 1) + c.z), d = Math.abs(y - at(v));
      if (d < 4 && !best.edge) out.line = { path, v, top: top + 2, H: H - 4 };
    }
    return out;
  }

  /** 近くの切れ目に吸いつける。返り値は動かした量（コマ） */
  _snaps(skip = new Set(), { head = true } = {}) {
    const { s, A } = this, set = new Set([0]);
    for (const t of s.tracks) for (const c of t.clips) if (!skip.has(c.id)) { set.add(c.f); set.add(O.endOf(c)); }
    for (const m of s.marks) { set.add(m.f); if (m.n) set.add(m.f + m.n); }
    if (s.in !== null) set.add(s.in);
    if (s.out !== null) set.add(s.out);
    if (head) set.add(A.f);
    return [...set].sort((a, b) => a - b);
  }
  _snap(points, list, free = false) {
    this.snapAt = null;
    if (!prefs.snap || free) return 0;
    let best = 9 / this.z, d = 0;
    for (const p of points) for (const q of list) { const e = Math.abs(q - p); if (e < best || (e === best && q > p)) { best = e; d = q - p; this.snapAt = q; } }
    return d;
  }

  /** 指の近くに、いまの量を出す */
  _say(text, e) { this.tip.hidden = !text; if (!text) return; if (this.tip.textContent !== text) this.tip.textContent = text; const r = this.el.getBoundingClientRect(); this.tip.style.transform = `translate(${clamp(e.clientX - r.left + 14, 4, r.width - this.tip.offsetWidth - 6)}px, ${Math.max(2, e.clientY - r.top - 34)}px)`; }
  _delta(d) { return (d < 0 ? '−' : '+') + this.A.tc(Math.abs(d)); }

  // ---- マウス・指 ----

  _events() {
    const { A } = this, el = this.body, pos = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    this.pos = pos;
    el.addEventListener('pointerdown', (e) => this._down(e));
    el.addEventListener('pointermove', (e) => this._move(e));
    for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, (e) => this._up(e));
    el.addEventListener('pointerleave', () => { if (!this._drag) { this.hover = null; this.over(); this.draw(); } });
    el.addEventListener('dblclick', (e) => this._double(e));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!this._drag) this._menu(e); });
    const wheel = (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey || e.altKey) { this.zoom(this.z * Math.exp(-(dy || dx) * (e.ctrlKey && Math.abs(e.deltaY) < 30 ? 0.012 : 0.0022)), pos(e)[0]); this.isFit = false; return; }
      const tall = this._total > this._H + 1 && !e.shiftKey && Math.abs(dy) > Math.abs(dx) && e.currentTarget === el;
      if (tall) this.scroll(0, dy); else this.scroll(Math.abs(dx) > Math.abs(dy) ? dx : dy);
      if (this._drag?.again) this._drag.again();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    this.heads.parentNode.addEventListener('wheel', (e) => { e.preventDefault(); this.scroll(0, e.deltaY); }, { passive: false });
    const ru = this._ru.parentNode;
    ru.addEventListener('wheel', wheel, { passive: false });
    ru.addEventListener('pointerdown', (e) => this._rulerDown(e));
    ru.addEventListener('contextmenu', (e) => { e.preventDefault(); this._rulerMenu(e); });
    ru.addEventListener('dblclick', (e) => { const m = this._markAt(this.F(pos(e)[0])); if (m) A.emit('mark', m.id); });
    addEventListener('keydown', (e) => { if (e.key === ' ' && this._drag) this._space = true; this._keys(e); });
    addEventListener('keyup', (e) => { if (e.key === ' ') this._space = false; this._keys(e); });
  }
  /** ドラッグ中に Ctrl や Alt を押したら、その場で動きを変える */
  _keys(e) { if (this._drag?.again && ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) { if (e.key === 'Alt') e.preventDefault(); this._drag.mods = { ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey }; this._drag.again(); } else if (!this._drag && this.hover && ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) this._cursor(e); }

  _markAt(f) { return this.s.marks.find((m) => Math.abs(this.X(m.f) - this.X(f)) < 7); }
  _rulerDown(e) {
    if (e.button === 1) { this._pan(e, this._ru.parentNode); return; }
    if (e.button || !this.s) return;
    const { A, s } = this, box = this._ru.parentNode, [px, py] = this.pos(e), f = this.F(px), y = e.clientY - box.getBoundingClientRect().top, m = y > 11 && this._markAt(f);
    A.setFocus('timeline');
    box.setPointerCapture(e.pointerId);
    const edge = y > 16 && !m ? ['in', 'out'].find((k) => s[k] !== null && Math.abs(this.X(s[k]) - px) < 7) : null, list = this._snaps(new Set(), { head: !m && !edge ? false : true });
    let g = null, moved = false;
    const was = A.player.playing;
    const go = (ev) => {
      const q = Math.max(0, Math.round(this.F(this.pos(ev)[0]))), to = q + this._snap([q], list, !(edge || m) && !ev.shiftKey);
      if (Math.abs(ev.clientX - e.clientX) > 2) moved = true;
      if (m) { if (moved) { g ||= A.store.begin('マーカーを動かす'); g.apply((z) => { const x = z.marks.find((w) => w.id === m.id); x.f = to; }); } } else if (edge) { g ||= A.store.begin(edge === 'in' ? 'イン点を動かす' : 'アウト点を動かす'); g.apply((z) => { z[edge] = edge === 'in' ? Math.min(to, (z.out ?? Infinity) - 1) : Math.max(to, (z.in ?? 0) + 1); }); A.player.peek(edge === 'in' ? to : to - 1); } else if (ev.altKey && ev.type === 'pointermove') { A.store.edit('範囲を選ぶ', (z) => { const a = Math.round(f); z.in = Math.min(a, to); z.out = Math.max(a, to, Math.min(a, to) + 1); }, { tag: 'range' }); } else { A.player.seek(to); if (prefs.scrub && moved) A.player.scrub(to); }
      this._auto(ev, () => go(ev));
      this.over();
    };
    if (!m && !edge) go(e);
    const up = () => { box.removeEventListener('pointermove', go); this._auto(null); this.snapAt = null; if (g) g.commit(); if (edge) A.player.peek(null); if (m && !moved) { A.store.choose({ kind: 'mark', id: m.id }); A.player.seek(m.f); } A.store.seal(); if (was && !moved && !m && !edge) A.player.play(); this.over(); };
    box.addEventListener('pointermove', go);
    box.addEventListener('pointerup', up, { once: true });
    box.addEventListener('pointercancel', up, { once: true });
  }
  _pan(e, box = this.body) {
    const x0 = e.clientX, y0 = e.clientY, x = this.x, y = this.y;
    e.preventDefault(); box.setPointerCapture(e.pointerId); box.classList.add('grab');
    const move = (ev) => { this.x = x - (ev.clientX - x0); this.y = y - (ev.clientY - y0); this._clampX(); this._clampY(); this.draw(); this.over(); };
    const up = () => { box.removeEventListener('pointermove', move); box.classList.remove('grab'); };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up, { once: true });
    box.addEventListener('pointercancel', up, { once: true });
  }
  /** 端までドラッグしたら、自動でスクロールする */
  _autoId = 0;
  _auto(e, again) {
    cancelAnimationFrame(this._autoId);
    if (!e) return;
    const r = this.body.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, dx = x < 24 ? x - 24 : x > r.width - 24 ? x - r.width + 24 : 0, dy = e.currentTarget === this.body || this._drag?.mode ? (y < 10 ? y - 10 : y > r.height - 10 ? y - r.height + 10 : 0) : 0;
    if (!dx && !dy) return;
    this._autoId = requestAnimationFrame(() => { const a = this.x, b = this.y; this.scroll(clamp(dx, -60, 60) * 0.35, clamp(dy, -40, 40) * 0.25); if (this.x !== a || this.y !== b) again(); });
  }

  _cursor(e) {
    const { A, hover: q } = this, { tool } = A, ctrl = e && (e.ctrlKey || e.metaKey);
    let c = { v: '', a: 'e-resize', b: '', n: '', r: '', c: CURSORS.razor, y: CURSORS.slip, u: CURSORS.slide, p: CURSORS.pen, h: 'grab', z: e?.altKey ? 'zoom-out' : 'zoom-in', t: '' }[tool] || '';
    if (q?.ride && (tool === 'v' || tool === 'p' || tool === 't')) c = tool === 'p' ? CURSORS.pen : CURSORS.line; else if (q && !q.t?.lock) {
      const edge = q.part === 'in' || q.part === 'out';
      if (edge && (tool === 'v' || tool === 't')) c = ctrl ? CURSORS['ripple' + q.part] : CURSORS['trim' + q.part]; else if (edge && tool === 'b') c = CURSORS['ripple' + q.part]; else if (edge && tool === 'n') c = CURSORS.roll; else if (edge && tool === 'r') c = CURSORS.rate; else if (q.part === 'transIn' || q.part === 'transOut') c = 'ew-resize'; else if (q.part === 'fi' || q.part === 'fo') c = 'ew-resize'; else if ((q.line && (tool === 'p' || (tool === 'v' && A.sel.has(q.c.id)))) || q.part === 'key') c = tool === 'p' ? CURSORS.pen : CURSORS.line;
    }
    this.body.style.cursor = c;
  }

  _down(e) {
    const { A, s } = this;
    if (!s) return;
    this._touches.set(e.pointerId, e);
    if (this._touches.size === 2) { this._cancel(); this._startPinch(); return; }
    A.setFocus('timeline');
    this.body.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && A.tool === 'h')) { this._pan(e); return; }
    if (e.button) return;
    const [px, py] = this.pos(e), q = this.hit(px, py), mods = { ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey };
    this.body.setPointerCapture(e.pointerId);
    const d = (this._drag = { id: e.pointerId, e0: e, last: e, px, py, q, mods, on: false, mode: null, touch: e.pointerType === 'touch' });
    d.again = () => d.on && d.step?.(d.last);
    const tool = A.tool === 't' ? 'v' : A.tool;
    if (q.t?.lock && tool !== 'z' && tool !== 'v') { toast(`${q.t.name} はロックされています。`); this._drag = null; return; }
    if (tool === 'z') { d.mode = 'zoom'; return; }
    if (tool === 'c') { this._razor(q, mods); this._drag = null; return; }
    if (tool === 'a') { if (q.c) { A.selectFrom(mods.ctrl ? O.endOf(q.c) : q.c.f, mods.ctrl ? -1 : 1, mods.shift ? q.t.id : null); d.mode = 'move'; } return; }
    if (q.ride && (tool === 'v' || tool === 'p')) { rideDown(this, d, q.ride, mods); return; }
    if (!q.c) { d.mode = 'box'; d.sel = mods.shift || mods.ctrl ? [...A.sel] : []; return; }
    if (q.t.lock) { A.store.select(q.c.id); this._drag = null; return; }
    if (q.part.startsWith('trans')) { A.store.choose({ kind: 'trans', id: q.c.id, side: q.side }); d.mode = 'trans'; return; }
    if (q.part === 'key') { const { pick } = A.store, same = pick?.kind === 'key' && pick.id === q.c.id && pick.path === q.path, ts = same && (mods.shift || pick.ts.includes(q.key.t)) ? [...new Set([...pick.ts, q.key.t])] : [q.key.t]; if (!A.sel.has(q.c.id)) A.store.select(q.c.id); A.store.pick = { kind: 'key', id: q.c.id, path: q.path, ts }; A.store.emit('select'); d.mode = 'key'; return; }
    if (q.part === 'fi' || q.part === 'fo') { if (!A.sel.has(q.c.id)) A.store.select(q.c.id, { link: false }); d.mode = 'fade'; return; }
    if (q.line && (tool === 'p' || (tool === 'v' && A.sel.has(q.c.id) && !mods.shift))) { if (tool === 'p' || mods.ctrl) { const t = Math.round(clamp(q.f - q.c.f, 0, q.c.n - 1)) + q.c.z; A.tweak('キーフレームを打つ', (c) => { setKey(c, q.line.path, t, valueAt(c, q.line.path, t)); }, { ids: [q.c.id] }); A.store.pick = { kind: 'key', id: q.c.id, path: q.line.path, ts: [t] }; d.q = { ...q, part: 'key', path: q.line.path, key: { t } }; d.mode = 'key'; } else d.mode = 'line'; return; }
    if (tool === 'y' || tool === 'u') { if (!A.sel.has(q.c.id)) A.store.select(q.c.id, { link: !mods.alt }); d.mode = tool === 'y' ? 'slip' : 'slide'; return; }
    const edge = q.part === 'in' || q.part === 'out';
    if (edge && ['v', 'b', 'n', 'r'].includes(tool)) { d.mode = 'trim'; d.how = tool === 'b' ? 'ripple' : tool === 'n' ? 'roll' : tool === 'r' ? 'rate' : null; return; }
    d.mode = 'move';
    if (mods.shift) { d.toggle = true; if (!A.sel.has(q.c.id)) { A.store.select(q.c.id, { add: true, link: prefs.linked && !mods.alt }); d.toggle = false; } } else if (!A.sel.has(q.c.id)) A.store.select(q.c.id, { link: prefs.linked && !mods.alt }); else if (!mods.alt) d.only = true; else d.solo = true;
  }

  _move(e) {
    if (this._touches.has(e.pointerId)) this._touches.set(e.pointerId, e);
    if (this._pinch) { this._doPinch(); return; }
    const d = this._drag, [px, py] = this.pos(e);
    if (!d) {
      const was = this.hover, q = this.hit(px, py);
      if (this.A.tool === 'c' && q.c) { const f = Math.round(q.f); q.f = f + this._snap([f], [this.A.f, q.c.f, O.endOf(q.c)], false); this.snapAt = null; q.all = e.shiftKey; }
      this.hover = q;
      this._cursor(e);
      if (this.A.tool === 'c') this.over();
      if (was?.c !== q.c && (q.c?.kind === 'audio' || was?.c?.kind === 'audio')) this.draw();
      const t = q.part === 'empty' ? null : q.c; // 重なりで名前が見えないときのため、説明を出す
      this.body.title = t && (this.X(O.endOf(t)) - this.X(t.f) < 60 || this.A.store.missing.has(t.media)) ? `${t.name || KIND_NAME[t.kind]}　${this.A.tc(t.n)}` : '';
      return;
    }
    if (e.pointerId !== d.id) return;
    d.last = e;
    d.mods = { ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey };
    if (!d.on) {
      if (Math.hypot(px - d.px, py - d.py) < (d.touch ? 8 : 3)) return;
      if (d.touch && d.mode === 'box') { this._drag = null; this._pan(d.e0); return; } // 指で何もないところを動かしたら、画面を動かす
      d.on = true;
      this._start(d);
    }
    d.step?.(e);
  }

  /** ドラッグが始まったとき、種類ごとの動きを用意する */
  _start(d) {
    const { A, s } = this, { store, player } = A, { q } = d, f0 = this.F(d.px), at = (e) => this.F(this.pos(e)[0]), dur = (c) => `長さ ${A.tc(c.n)}`;
    const live = (fn) => { d.step = (e) => { const t = fn(e); this._say(t, e); this._auto(e, () => d.step?.(d.last)); this.over(); }; };
    if (d.mode === 'zoom' || d.mode === 'box') {
      const row0 = this.y + d.py;
      live((e) => {
        const [x, y] = this.pos(e), xs = f0 * this.z - this.x, y0 = row0 - this.y;
        d.box = { x0: xs, y0: d.mode === 'zoom' ? 0 : y0, x1: x, y1: d.mode === 'zoom' ? this._H : y };
        if (d.mode === 'box') {
          const a = Math.min(f0, this.F(x)), b = Math.max(f0, this.F(x)), t = Math.min(y0, y) + this.y, u = Math.max(y0, y) + this.y;
          store.sel = new Set(d.sel);
          const ids = this.rows.filter((r) => r.y + r.h > t && r.y < u && !r.t.lock).flatMap((r) => r.t.clips.filter((c) => c.f < b && O.endOf(c) > a).map((c) => c.id));
          if (ids.length || d.sel.length) store.select(ids, { add: true, link: prefs.linked && !e.altKey }); else store.select([]);
        }
        return null;
      });
      return;
    }
    if (d.mode === 'move') {
      const ids = [...A.sel], clips = ids.map((id) => O.find(s, id)?.c).filter(Boolean), g = (d.g = store.begin('移動')), pts = clips.flatMap((c) => [c.f, O.endOf(c)]), row0 = this.rows.findIndex((r) => r.t.id === q.t.id);
      let list = this._snaps(new Set(ids));
      const all = this._snaps();
      live((e) => {
        const raw = Math.round(at(e) - f0), copy = d.mods.alt, df = raw + this._snap(pts.map((p) => p + raw), copy ? all : list, false), y = this.pos(e)[1] + this.y;
        // 何段動いたか。いちばん上・下より外なら、新しいトラックに置く
        const same = this.rows.filter((r) => r.t.type === q.t.type), i0 = same.findIndex((r) => r.t.id === q.t.id);
        let i = same.findIndex((r) => y >= r.y && y < r.y + r.h);
        if (i < 0) i = y < same[0].y ? (q.t.type === 'v' ? -1 : 0) : same.length - (q.t.type === 'a' && y > same.at(-1).y + same.at(-1).h + 4 ? 0 : 1);
        const dt = (q.t.type === 'a' ? 1 : -1) * (i - i0), mode = d.mods.ctrl && !copy ? 'insert' : 'over';
        if (prefs.magnet && q.t === O.tracksOf(s, 'v')[0] && !dt && !copy) { g.apply((z) => O.reorder(z, ids, Math.max(0, q.c.f + raw))); return `並べ替え`; }
        const r = g.apply((z) => {
          if (!copy) return O.move(z, ids, df, dt, { grab: q.c.id, mode, ripple: mode === 'insert' });
          d.made = O.duplicate(z, ids, Math.max(0, Math.min(...clips.map((x) => x.f)) + df), { mode: d.mods.ctrl ? 'insert' : 'over', [q.t.type === 'a' ? 'da' : 'dv']: q.t.type === 'c' ? 0 : dt });
          return { df, dt };
        });
        if (r?.blocked) return 'ロックされたトラックには置けません';
        d.copied = copy;
        store.sel = new Set(copy ? d.made : ids);
        return `${copy ? '複製 ' : mode === 'insert' ? '差しこみ ' : ''}${this._delta(r?.df ?? df)}`;
      });
      d.end = () => { if (d.copied) g.label = '複製'; g.commit(); if (d.copied) store.select(d.made, { link: false }); };
      return;
    }
    if (d.mode === 'trim') {
      const side = q.part, edge = side === 'in' ? q.c.f : O.endOf(q.c), name = { ripple: 'リップル', roll: 'ローリング', rate: '速さで長さを調整' }, g = (d.g = store.begin('長さを調整'));
      if (!A.sel.has(q.c.id)) store.select(q.c.id, { link: prefs.linked && !d.mods.alt });
      const many = A.sel.size > 1 && store.clips.filter((c) => (side === 'in' ? c.f : O.endOf(c)) === edge).map((c) => c.id), ids = d.mods.alt ? [q.c.id] : [...new Set([...O.sameEdge(s, q.c.id, side, prefs.linked), ...(many || [])])], list = this._snaps(new Set(ids));
      store.pick = null;
      live((e) => {
        const how = d.how || (d.mods.ctrl ? (d.mods.shift ? 'roll' : 'ripple') : 'trim'), raw = Math.round(at(e) - f0), dd = raw + this._snap([edge + raw], list);
        const r = g.apply((z) => (how === 'rate' ? O.stretch(z, [q.c.id, ...ids.filter((x) => x !== q.c.id)], side, dd) : O.trim(z, store.env, ids, side, dd, how))), c = O.find(this.s, q.c.id).c;
        if (r !== dd) this.snapAt = null;
        A.peekCut(ids, side);
        g.label = name[how] || '長さを調整';
        return `${name[how] ? name[how] + ' ' : ''}${this._delta(r || 0)}　${dur(c)}${how === 'rate' ? `　${Math.round((c.speed || 1) * 100)}%` : ''}`;
      });
      d.end = () => { g.commit(); player.peek(null); };
      return;
    }
    if (d.mode === 'slip' || d.mode === 'slide') {
      const ids = [...A.sel], g = (d.g = store.begin(d.mode === 'slip' ? '中身をずらす' : 'スライド')), list = this._snaps(new Set(ids));
      live((e) => { const raw = Math.round(at(e) - f0), r = g.apply((z) => (d.mode === 'slip' ? O.slip(z, store.env, ids, -raw) : O.slide(z, store.env, ids, raw + this._snap([q.c.f + raw, O.endOf(q.c) + raw], list)))), c = O.find(this.s, q.c.id).c; this._slipView(d.mode, q.t.id, c); return `${d.mode === 'slip' ? 'スリップ' : 'スライド'} ${this._delta(r)}`; });
      d.end = () => { g.commit(); player.peek(null); };
      return;
    }
    if (d.mode === 'tline' || d.mode === 'tkey') { rideDrag(this, d, live); return; }
    if (d.mode === 'line') {
      const { path, H } = q.line, g = (d.g = store.begin(path === 'vol' ? '音量' : '不透明度')), y0 = this.pos(d.e0)[1], k0 = lineK(path, q.line.v), ids = store.clips.filter((c) => lineOf(c) === path).map((c) => c.id);
      live((e) => {
        const k = k0 - ((this.pos(e)[1] - y0) * (d.mods.shift ? 0.2 : 1)) / H, v = lineV(path, k), dv = v - q.line.v, snap = path === 'vol' && Math.abs(v) < 0.8 && !d.mods.shift ? -q.line.v : dv;
        // キーフレームがあるときは、つかんだ区間の両端を一緒に動かす
        g.apply((z) => { for (const id of ids) { const c = O.find(z, id).c, fix = (x) => clamp(Math.round((x + snap) * 10) / 10, path === 'vol' ? -60 : 0, path === 'vol' ? 12 : 100), keys = c.k[path]; if (keys?.length) { const t = Math.round(f0 - c.f + c.z), i = keys.findLastIndex((x) => x.t <= t), two = id === q.c.id ? [keys[i], keys[i + 1]].filter(Boolean) : keys; for (const x of two) x.v = fix(x.v); } else c[path] = fix(c[path]); } });
        return lineText(path, q.line.v + snap);
      });
      d.end = () => g.commit();

      return;
    }
    if (d.mode === 'key') {
      const { path } = q, { pick } = store, g = (d.g = store.begin('キーフレームを動かす')), r = this.rows.find((x) => x.t.id === q.t.id), H = r.h - 3 - 16 - 4, y0 = this.pos(d.e0)[1], c0 = O.find(s, q.c.id).c, v0 = keyAt(c0, path, q.key.t).v, list = this._snaps(), ts = pick.ts;
      live((e) => {
        const dt0 = Math.round(at(e) - f0), dt = d.mods.shift ? 0 : dt0 + this._snap([c0.f + q.key.t - c0.z + dt0], list), v = lineV(path, lineK(path, v0) - (this.pos(e)[1] - y0) / H), dv = d.mods.ctrl ? 0 : path === 'vol' && Math.abs(v) < 0.8 ? -v0 : v - v0;
        let now = null;
        g.apply((z) => { const c = O.find(z, q.c.id).c, keys = c.k[path], lo = c.z, hi = c.z + c.n, mine = keys.filter((x) => ts.includes(x.t)), rest = keys.filter((x) => !ts.includes(x.t)), m = clamp(dt, lo - Math.min(...mine.map((x) => x.t)), hi - Math.max(...mine.map((x) => x.t))); const moved = mine.map((x) => ({ ...x, t: x.t + m, v: clamp(Math.round((x.v + dv) * 10) / 10, path === 'vol' ? -60 : 0, path === 'vol' ? 12 : 100) })); c.k[path] = [...rest.filter((x) => !moved.some((y) => y.t === x.t)), ...moved].sort((a, b) => a.t - b.t); now = moved.map((x) => x.t); });
        store.pick = { kind: 'key', id: q.c.id, path, ts: now };
        return `${A.tc(c0.f + now[0] - c0.z)}　${lineText(path, clamp(v0 + dv, path === 'vol' ? -60 : 0, path === 'vol' ? 12 : 100))}`;
      });
      d.end = () => { const p = store.pick; g.commit(); store.pick = p; store.emit('select'); };
      return;
    }
    if (d.mode === 'fade') {
      const g = (d.g = store.begin(q.part === 'fi' ? 'フェードイン' : 'フェードアウト')), ids = store.clips.filter((c) => c.kind === 'audio').map((c) => c.id), n0 = q.c[q.part];
      live((e) => { const n = Math.max(0, n0 + Math.round(at(e) - f0) * (q.part === 'fi' ? 1 : -1)); g.apply((z) => { for (const id of ids) { const c = O.find(z, id).c; c[q.part] = Math.min(n, c.n - (q.part === 'fi' ? c.fo : c.fi)); } }); return `${q.part === 'fi' ? 'フェードイン' : 'フェードアウト'} ${A.tc(Math.min(n, q.c.n))}`; });
      d.end = () => g.commit();
      return;
    }
    if (d.mode === 'trans') {
      const g = (d.g = store.begin('トランジションを調整')), { c, side } = q, x0 = structuredClone(c[side]), two = !!q.q.a && !!q.q.b, pre = two ? Math.round(x0.n * (x0.al ?? 0.5)) : 0;
      live((e) => {
        const m = Math.round(at(e) - f0);
        let n = x0.n, al = x0.al ?? 0.5;
        if (q.part === 'trans') { if (!two) return null; al = clamp((pre - m) / n, 0, 1); if (Math.abs(al - 0.5) * n * this.z < 6) al = 0.5; } else if (!two) n = Math.max(2, x0.n + (side === 'ti' ? m : -m)); else if (d.mods.shift || Math.abs(al - 0.5) > 0.01) { const a = q.part === 'transIn' ? Math.max(0, pre - m) : pre, b = q.part === 'transOut' ? Math.max(0, x0.n - pre + m) : x0.n - pre; n = Math.max(2, a + b); al = a / n; } else n = Math.max(2, x0.n + (q.part === 'transIn' ? -m : m) * 2);
        const lim = two ? Math.min(c.n, O.prevOf(q.t, c)?.n || c.n) * 2 : c.n;
        g.apply((z) => { const y = O.find(z, c.id).c[side]; y.n = Math.min(n, lim); y.al = al; });
        return `トランジション ${A.tc(Math.min(n, lim))}`;
      });
      d.end = () => { const p = store.pick; g.commit(); store.pick = p; };
    }
  }

  /** 中身をずらしている間は、クリップの始まりと終わり。スライドの間は、前のクリップの終わりと次のクリップの始まり */
  _slipView(mode, track, c) {
    const { player } = this.A, t = this.s.tracks.find((x) => x.id === track), a = c.f, b = O.endOf(c);
    if (t.type !== 'v') { player.peek(a); return; }
    if (mode === 'slip') player.peek(a, b - 1, ['始まり', '終わり']); else if (t.clips.some((x) => O.endOf(x) === a) && t.clips.some((x) => x.f === b)) player.peek(a - 1, b, ['前の終わり', '次の始まり']); else player.peek(a);
  }

  _up(e) {
    this._touches.delete(e.pointerId);
    if (this._pinch) { if (!this._touches.size) this._pinch = null; return; }
    const d = this._drag, { A } = this;
    if (!d || e.pointerId !== d.id) return;
    this._drag = null;
    this._auto(null);
    this._say(null);
    this.snapAt = null;
    if (e.type === 'pointercancel') { d.g?.cancel(); A.player.peek(null); this.draw(); this.over(); return; }
    if (d.on) {
      if (d.mode === 'zoom') { const { x0, x1 } = d.box, a = this.F(Math.min(x0, x1)), b = this.F(Math.max(x0, x1)); if (Math.abs(x1 - x0) > 8) { this.z = clamp(this._W / (b - a), MIN_Z, MAX_Z); this.x = a * this.z; this._clampX(); } } else d.end?.();
    } else if (d.mode === 'zoom') this.zoom(this.z * (e.altKey ? 1 / 1.7 : 1.7), d.px);
    else this._click(d, e);
    this.isFit = false;
    this.draw(); this.over(); this.hover = null;
  }
  _click(d, e) {
    const { A } = this, { store } = A, { q } = d;
    if (d.mode === 'box') {
      const g = q.t && O.gapAt(q.t, Math.floor(q.f));
      if (g && !e.shiftKey) store.choose({ kind: 'gap', t: q.t.id, ...g }); else if (!e.shiftKey) { store.select([]); if (d.touch) A.player.seek(Math.round(q.f)); }
    } else if (d.mode === 'trim') {
      const how = d.how === 'rate' ? 'trim' : d.how || (e.ctrlKey || e.metaKey ? 'ripple' : 'trim');
      if (A.sel.has(q.c.id) && store.pick?.kind !== 'edge' && A.tool === 'v' && !e.ctrlKey) { store.choose({ kind: 'edge', id: q.c.id, side: q.part, mode: how }); } else if (store.pick?.kind === 'edge' && store.pick.id === q.c.id && store.pick.side === q.part) store.select(q.c.id); else store.choose({ kind: 'edge', id: q.c.id, side: q.part, mode: how });
    } else if (d.mode === 'move') { if (d.toggle) store.select(q.c.id, { toggle: true, link: prefs.linked && !e.altKey }); else if (d.only || d.solo) store.select(q.c.id, { link: prefs.linked && !e.altKey }); }
  }
  _cancel() { const d = this._drag; if (d) { d.g?.cancel(); this.A.player.peek(null); this._drag = null; this._say(null); this._auto(null); } }
  cancel() { if (!this._drag) return false; this._cancel(); this.snapAt = null; this.draw(); this.over(); return true; }
  get busy() { return !!this._drag?.on; }

  _startPinch() { const [a, b] = [...this._touches.values()]; this._pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: this.z, f: this.F(this.pos({ clientX: (a.clientX + b.clientX) / 2, clientY: 0 })[0]), y: (a.clientY + b.clientY) / 2, y0: this.y }; }
  _doPinch() { if (this._touches.size < 2) return; const p = this._pinch, [a, b] = [...this._touches.values()], k = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / Math.max(10, p.d); this.z = clamp(p.z * k, MIN_Z, MAX_Z); this.x = p.f * this.z - this.pos({ clientX: (a.clientX + b.clientX) / 2, clientY: 0 })[0]; this.y = p.y0 - ((a.clientY + b.clientY) / 2 - p.y); this._clampX(); this._clampY(); this.draw(); this.over(); }

  _razor(q, m) {
    const { A, s } = this;
    if (!q.c && !m.shift) return;
    const f0 = Math.round(q.f), f = f0 + this._snap([f0], [A.f, ...this._snaps()]);
    this.snapAt = null;
    const ids = m.shift ? O.allClips(s).map((c) => c.id) : m.alt || !prefs.linked ? [q.c.id] : O.withLinked(s, [q.c.id]);
    this.A.edit('カット', (z) => O.razor(z, ids, f).length > 0);
    this.over();
  }

  _double(e) {
    const { A } = this, [px, py] = this.pos(e), q = this.hit(px, py);
    if (q.ride && (A.tool === 'v' || A.tool === 't')) { rideDouble(this, q); return; }
    if (!q.c || A.tool === 'c' || A.tool === 'z') return;
    if (q.part.startsWith('trans')) { A.emit('open', 'props'); return; }
    if (q.part === 'key') return;
    if (q.c.kind === 'seq' || q.c.seq) { A.store.enter(q.c.seq); return; }
    if (q.c.kind === 'text') { A.player.seek(clamp(A.f, q.c.f, O.endOf(q.c) - 1)); A.emit('typing', q.c.id); } else if (q.c.kind === 'cap') { A.emit('open', 'caps'); A.emit('caption', q.c.id); } else if (q.c.media) A.emit('source', { media: q.c.media, clip: q.c }); else A.emit('open', 'props');
  }

  // ---- 右クリックの一覧 ----

  _menu(e) {
    const { A } = this, [px, py] = this.pos(e), q = this.hit(px, py);
    if (q.ride) { rideMenu(this, e, q); return; }
    if (q.part.startsWith('trans')) { A.store.choose({ kind: 'trans', id: q.c.id, side: q.side }); A.menu('trans', e); return; }
    if (q.c) { if (!A.sel.has(q.c.id)) A.store.select(q.c.id); if (q.part === 'key') { A.store.pick = { kind: 'key', id: q.c.id, path: q.path, ts: [q.key.t] }; A.store.emit('select'); A.menu('key', e); return; } A.menu('clip', e); return; }
    const g = q.t && O.gapAt(q.t, Math.floor(q.f));
    if (g) A.store.choose({ kind: 'gap', t: q.t.id, ...g });
    A.menu(g ? 'gap' : 'timeline', e, { f: Math.round(q.f), t: q.t });
  }
  _rulerMenu(e) { const f = Math.round(this.F(this.pos(e)[0])), m = this._markAt(f); if (m) { this.A.store.choose({ kind: 'mark', id: m.id }); this.A.menu('mark', e, { id: m.id }); } else this.A.menu('ruler', e, { f }); }

  // ---- 素材やエフェクトを落とす ----

  _dragOver(e, it) {
    const { A, s } = this, [px, py] = this.pos(e), q = this.hit(px, py), ctrl = e.ctrlKey || e.metaKey;
    this._auto(e, () => this._dragOver(e, it));
    if (['fx', 'afx', 'afxp', 'look', 'style', 'own'].includes(it.kind)) { const ok = q.c && !q.t.lock && (['afx', 'afxp'].includes(it.kind) || it.own?.sound ? q.c.kind === 'audio' || q.c.link : it.kind === 'style' ? q.c.kind === 'text' : isVisual(q.c) || q.c.link); this._ghost = ok ? { hit: q.c.id } : null; this._say(ok ? `${it.name} → ${q.c.name || KIND_NAME[q.c.kind]}` : null, e); this.over(); return !!ok; }
    if (it.kind === 'trans' || it.kind === 'atrans') {
      const r = q.r, want = it.kind === 'trans' ? 'v' : 'a';
      let near = null;
      if (r && r.t.type === want && !r.t.lock) for (const c of r.t.clips) for (const [side, f] of [['ti', c.f], ['to', O.endOf(c)]]) { const d = Math.abs(this.X(f) - px); if (d < Math.max(26, ((c.n * this.z) / 2) * 0.98) && (!near || d < near.d)) near = { d, c, side, f }; }
      this._ghost = near ? { edge: near, r } : null;
      this.over();
      return !!near;
    }
    const clips = this._making(it);
    if (!clips.length) return false;
    const f0 = Math.max(0, Math.round(this.F(px))), ends = [...new Set(clips.flatMap((c) => [c.f, c.f + c.n]))], f = Math.max(0, f0 + this._snap(ends.map((x) => f0 + x), this._snaps())), r = q.r, list = [];
    const vs = this.rows.filter((x) => x.t.type === 'v'), as = this.rows.filter((x) => x.t.type === 'a'), first = vs[0], low = as.at(-1) || vs.at(-1), y = py + this.y;
    let vt = r?.t.type === 'v' ? r.t.id : y < first.y ? 'new' : null, at = r?.t.type === 'a' ? r.t.id : as.length && y > low.y + low.h ? 'new' : null;
    const hasV = clips.some((c) => typeOf(c.kind) === 'v'), hasA = clips.some((c) => c.kind === 'audio');
    if (!vt) vt = s.tv;
    // 映像を置くトラックに合わせて、音声も同じ番号のトラックへ
    if (!at) { const i = O.tracksOf(s, 'v').findIndex((t) => t.id === vt), j = O.tracksOf(s, 'v').findIndex((t) => t.id === s.tv); at = i >= 0 && i !== j && hasV ? O.tracksOf(s, 'a')[i]?.id || 'new' : s.ta || 'new'; }
    for (const c of clips) { const v = typeOf(c.kind) === 'v', id = v ? vt : at, row = this.rows.find((x) => x.t.id === id); list.push({ c, f: f + c.f, y: row ? row.y : v ? first.y - 20 : low.y + low.h, h: row ? row.h : 18, stack: v && clips.length > 1 && it.stack }); }
    this._ghost = { list, f, vt, at, insert: ctrl, clips, hasV, hasA };
    this._say(`${ctrl ? '差しこみ' : '上書き'}　${A.tc(f)}`, e);
    this.over();
    return true;
  }
  _cache = null;
  _making(it) { if (this._cache?.it === it) return this._cache.clips; const clips = this.A.making(it); this._cache = { it, clips }; return clips; }
  _paintGhost(c) {
    const g = this._ghost;
    if (g.hit) { const r = this.rows.find((x) => x.t.clips.some((k) => k.id === g.hit)), k = r?.t.clips.find((x) => x.id === g.hit); if (k) { c.fillStyle = 'rgba(255,217,74,.25)'; c.strokeStyle = EYE; c.lineWidth = 2; const x = this.X(k.f); c.fillRect(x, r.y - this.y + 1, k.n * this.z, r.h - 3); c.strokeRect(x + 1, r.y - this.y + 2, k.n * this.z - 2, r.h - 5); } return; }
    if (g.edge) { const { f, side } = g.edge, x = this.X(f), w = Math.max(10, (exact(this.s.fps) * prefs.transN * this.z) / 2), two = side === 'ti' ? O.prevOf(g.r.t, g.edge.c) : O.nextOf(g.r.t, g.edge.c); c.fillStyle = 'rgba(228,214,255,.55)'; c.strokeStyle = EYE; c.lineWidth = 2; const a = two || side === 'to' ? x - w * (two ? 1 : 2) : x, b = two || side === 'ti' ? x + w * (two ? 1 : 2) : x; c.fillRect(a, g.r.y - this.y + 1, b - a, g.r.h - 3); c.strokeRect(a, g.r.y - this.y + 1, b - a, g.r.h - 3); return; }
    for (const { c: k, f, y, h: hh } of g.list) { const x = this.X(f), w = Math.max(2, k.n * this.z); c.fillStyle = colorOf(k); c.globalAlpha = 0.62; c.beginPath(); c.roundRect(x, y - this.y + 1, w, hh - 3, 4); c.fill(); c.globalAlpha = 1; c.strokeStyle = g.insert ? EYE : '#fff'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = '#fff'; if (w > 40) { c.save(); c.clip(); c.fillText(k.name || KIND_NAME[k.kind], Math.max(x, 0) + 6, y - this.y + Math.min(10, hh / 2)); c.restore(); } }
    if (g.insert) { const x = Math.round(this.X(g.f)) + 0.5; c.strokeStyle = EYE; c.lineWidth = 2; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, this._H); c.stroke(); c.fillStyle = EYE; for (const d of [10, this._H - 16]) { c.beginPath(); c.moveTo(x, d); c.lineTo(x + 7, d + 4); c.lineTo(x, d + 8); c.fill(); } }
  }
  _drop(e, it) {
    const { A } = this, ok = this._dragOver(e, it), g = this._ghost;
    this._auto(null); this._say(null); this.snapAt = null; this._ghost = null; this._cache = null; this.over();
    if (!ok || !g) { if (['fx', 'look', 'style'].includes(it.kind)) toast('クリップの上に落としてください。'); else if (it.kind.endsWith('trans')) toast('クリップの切れ目の近くに落としてください。'); return; }
    if (g.hit) { A.apply(it, O.find(this.s, g.hit).c); return; }
    if (g.edge) { A.apply(it, g.edge.c, g.edge.side); return; }
    A.landed(it, g);
  }
}
