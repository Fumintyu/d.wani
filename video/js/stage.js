// プレビュー画面。映っている文字や映像を、直接つまんで動かしたり大きさを変えたりできる。

import { icon } from './icons.js';
import { entryOf, find, visibleAt } from './project.js';
import { clipBox, itemBox } from './render.js';
import { clamp, h, rafOnce } from './util.js';

const TAG = 'stage';
const deg = (x, y) => (Math.atan2(y, x) * 180) / Math.PI;
const norm = (a) => ((((a + 180) % 360) + 360) % 360) - 180; // -180〜180 にそろえる

export class Stage {
  #pointers = new Map(); #grip = null; #k = 1; #lastTap = { id: null, at: 0 };

  /** actions … { remove(id), editText(id) } */
  constructor(root, canvas, store, player, actions) {
    Object.assign(this, { root, canvas, store, player, actions });
    const mini = (cls, name, label, run) => h('button', { type: 'button', class: 'knob ' + cls, 'aria-label': label, title: label, html: icon(name), onclick: run });
    this.knobs = {
      del: mini('del', 'close', '消す', () => actions.remove(store.picked.o.id)),
      edit: mini('edit', 'edit', '文字を直す', () => actions.editText(store.picked.o.id)),
      size: h('div', { class: 'knob size', title: '大きさ・角度を変える', html: icon('full') }),
    };
    this.frame = h('div', { class: 'frame', hidden: true }, Object.values(this.knobs));
    this.guideV = h('div', { class: 'guide v', hidden: true });
    this.guideH = h('div', { class: 'guide h', hidden: true });
    this.angle = h('div', { class: 'angle', hidden: true });
    this.marks = h('div', { class: 'marks' }, this.guideV, this.guideH, this.frame, this.angle);
    this.screen = h('div', { class: 'screen' }, canvas, this.marks);
    root.append(this.screen);
    this.refresh = rafOnce(() => this.#update());
    for (const t of ['change', 'select', 'media']) store.on(t, () => this.refresh());
    for (const t of ['time', 'state', 'paint']) player.on(t, () => this.refresh());
    store.on('change', () => this.fit());
    new ResizeObserver(() => this.fit(true)).observe(root);
    this.#listen();
  }

  /** 画面の形と空きに合わせて、プレビューの大きさを決める */
  fit(force = false) {
    const { p } = this.store;
    if (!p) return;
    const ratio = p.w / p.h;
    if (!force && ratio === this.ratio) return;
    const css = getComputedStyle(this.root);
    const W = this.root.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const H = this.root.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    if (W < 10 || H < 10) return;
    this.ratio = ratio;
    const w = Math.round(Math.min(W, H * ratio)), tall = Math.round(w / ratio);
    Object.assign(this.screen.style, { width: w + 'px', height: tall + 'px' });
    this.#k = w / p.w;
    const fine = Math.min(window.devicePixelRatio || 1, 2, 1920 / Math.max(w, tall));
    this.player.resize(w * fine, tall * fine);
    this.refresh();
  }

  // ---- 選んだものの枠 ----

  /** 部品の枠（プロジェクト単位）。映っていなければ null */
  #boxOf(o) {
    const { p, lay } = this.store, e = entryOf(lay, o.id), t = Math.min(this.player.shown, lay.duration - 0.5 / lay.fps);
    if (!e || t < e.start - 1e-6 || t >= e.end - 1e-6 || o.kind === 'audio' || o.kind === 'color') return null;
    const m = o.media && this.store.mediaOf(o.media);
    if (o.media && !m) return null;
    return 'fit' in o ? clipBox(p, o, m.w, m.h) : itemBox(p, o, m);
  }

  #update() {
    const { store, player, frame, knobs } = this, s = store.picked;
    const box = s && !s.cut && !player.playing ? this.#boxOf(s.o) : null;
    frame.hidden = !box;
    if (!box) return;
    const k = this.#k, { o } = s, clip = s.list === 'clips';
    let { x, y, rot } = box, w = box.w * k, tall = box.h * k;
    x *= k; y *= k;
    if (clip) {
      // 画面からはみ出すほど大きいときは、見えている範囲に枠を出す
      if (Math.round(rot / 90) % 2) [w, tall] = [tall, w];
      const W = this.screen.clientWidth, H = this.screen.clientHeight;
      const l = Math.max(2, x - w / 2), r = Math.min(W - 2, x + w / 2), t = Math.max(2, y - tall / 2), b = Math.min(H - 2, y + tall / 2);
      [x, y, w, tall, rot] = [(l + r) / 2, (t + b) / 2, Math.max(20, r - l), Math.max(20, b - t), 0];
    } else { w = Math.max(24, w + 8); tall = Math.max(24, tall + 8); }
    Object.assign(frame.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: tall + 'px', transform: `translate(-50%,-50%) rotate(${rot}deg)` });
    // 小さい文字でも読めるよう、ボタンは枠の外側へ離して置く
    frame.style.setProperty('--ox', Math.max(7, (100 - w) / 2) + 'px');
    frame.style.setProperty('--oy', Math.max(7, (62 - tall) / 2) + 'px');
    frame.classList.toggle('clip', clip);
    knobs.del.hidden = clip;
    knobs.edit.hidden = o.kind !== 'text';
  }

  // ---- つまむ ----

  #point(e) {
    const r = this.marks.getBoundingClientRect();
    return { x: (e.clientX - r.left) / this.#k, y: (e.clientY - r.top) / this.#k };
  }

  /** その位置に映っている一番手前のもの */
  #hit({ x, y }) {
    const now = visibleAt(this.store.lay, Math.min(this.player.time, this.store.lay.duration - 0.5 / this.store.lay.fps));
    const inside = (o) => {
      const b = this.#boxOf(o);
      if (!b) return false;
      const a = (-b.rot * Math.PI) / 180, dx = x - b.x, dy = y - b.y, slack = 10 / this.#k;
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      return Math.abs(lx) <= b.w / 2 + slack && Math.abs(ly) <= b.h / 2 + slack;
    };
    const items = now.items.map((e) => e.o), picked = this.store.picked?.o;
    if (picked && items.includes(picked) && inside(picked)) return picked; // 重なっていても、選んでいるものを優先
    return items.findLast(inside) || now.clips.at(-1)?.o || null;
  }

  #listen() {
    const { marks, store, player } = this;
    marks.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      if (document.getElementById('app').classList.contains('full')) { player.toggle(); return; } // 大きく表示中は、見るだけ
      if (player.playing) { player.pause(); return; }
      if (document.activeElement?.matches('input, textarea')) document.activeElement.blur();
      marks.setPointerCapture(e.pointerId);
      const at = this.#point(e);
      this.#pointers.set(e.pointerId, at);
      if (this.#pointers.size === 2) { this.#beginPinch(); return; }
      if (this.#pointers.size > 2) return;
      if (e.target.closest('.knob.size')) { this.#beginSize(at); return; }
      const o = this.#hit(at);
      this.#grip = { type: 'press', id: o?.id, main: !!o && 'fit' in o, at, from: o && { ...o }, moved: false };
    });
    marks.addEventListener('pointermove', (e) => {
      if (!this.#pointers.has(e.pointerId) || !this.#grip) return;
      this.#pointers.set(e.pointerId, this.#point(e));
      const g = this.#grip;
      if (g.type === 'pinch') this.#pinch();
      else if (g.type === 'size') this.#size(this.#point(e));
      else this.#drag(this.#point(e));
    });
    const up = (e) => {
      if (!this.#pointers.delete(e.pointerId)) return;
      const g = this.#grip;
      if (g?.type === 'press' && !g.moved && e.type === 'pointerup') this.#tap(g);
      if (g?.type === 'pinch' && this.#pointers.size) { g.type = 'done'; return; } // 指が1本残っても、飛び跳ねないように
      if (this.#pointers.size) return;
      this.#grip = null;
      this.guideV.hidden = this.guideH.hidden = this.angle.hidden = true;
      store.seal();
    };
    marks.addEventListener('pointerup', up);
    marks.addEventListener('pointercancel', up);
    marks.addEventListener('wheel', (e) => {
      const s = store.picked;
      if (!(e.ctrlKey || e.metaKey) || !s || s.cut || this.frame.hidden) return;
      e.preventDefault();
      const from = { ...s.o };
      this.#change(s.o.id, (o) => this.#scale(o, from, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.006))));
    }, { passive: false });
  }

  #tap(g) {
    const { store } = this, now = performance.now();
    const twice = this.#lastTap.id === g.id && now - this.#lastTap.at < 350;
    this.#lastTap = { id: g.id, at: now };
    if (!g.id) { store.select(null); return; }
    const { o } = find(store.p, g.id);
    if (twice && o.kind === 'text') { store.select(g.id); this.actions.editText(g.id); }
    else store.select(g.main && store.sel === g.id ? null : g.id);
  }

  #change(id, fn) { this.store.edit((p) => { const hit = find(p, id); if (hit) fn(hit.o, p); }, TAG); }

  /** 中央に近づいたら吸いつかせて、線を出す */
  #magnet(v, center, size) {
    const near = Math.abs(v - center) * size * this.#k < 7;
    return near ? [center, true] : [v, false];
  }

  #moveTo(o, x, y) {
    const { p } = this.store, mid = 'fit' in o ? 0 : 0.5, far = 'fit' in o ? 1.5 : 0.7;
    const [nx, v] = this.#magnet(clamp(x, mid - far, mid + far), mid, p.w), [ny, hh] = this.#magnet(clamp(y, mid - far, mid + far), mid, p.h);
    o.x = nx;
    o.y = ny;
    this.guideV.hidden = !v;
    this.guideH.hidden = !hh;
  }

  #drag(at) {
    const g = this.#grip, { p } = this.store;
    if (g.type !== 'press' || !g.id) return;
    const dx = at.x - g.at.x, dy = at.y - g.at.y;
    if (!g.moved) {
      if (Math.hypot(dx, dy) * this.#k < 5) return;
      g.moved = true;
      // 本編の映像は、先に選んでからでないと動かない（うっかりずらすのを防ぐ）
      if (g.main && this.store.sel !== g.id) { g.id = null; return; }
      this.store.select(g.id);
    }
    this.#change(g.id, (o) => this.#moveTo(o, g.from.x + dx / p.w, g.from.y + dy / p.h));
  }

  /** 部品の種類に合わせて、大きさを f 倍にする */
  #scale(o, from, f) {
    if (o.kind === 'text') o.size = clamp(from.size * f, 1.5, 80);
    else if (o.kind === 'mosaic') { o.w = clamp(from.w * f, 0.03, 1.5); o.h = clamp(from.h * f, 0.03, 1.5); }
    else o.scale = clamp(from.scale * f, 0.05, 6);
  }
  #turn(o, a) {
    if (!('rot' in o) || 'fit' in o || o.kind === 'mosaic') return;
    a = norm(a);
    const near = Math.round(a / 45) * 45;
    o.rot = Math.abs(a - near) < 4 ? norm(near) : Math.round(a);
    this.angle.textContent = `${o.rot}°`;
    this.angle.hidden = false;
  }

  #beginSize(at) {
    const { o } = this.store.picked, b = this.#boxOf(o);
    this.#grip = { type: 'size', id: o.id, from: { ...o }, c: b, d: Math.hypot(at.x - b.x, at.y - b.y), a: deg(at.x - b.x, at.y - b.y) };
  }
  #size(at) {
    const g = this.#grip, { p } = this.store, dx = at.x - g.c.x, dy = at.y - g.c.y;
    this.#change(g.id, (o) => {
      if (o.kind === 'mosaic') {
        o.w = clamp((Math.abs(dx) * 2) / p.w, 0.03, 1.5);
        o.h = clamp((Math.abs(dy) * 2) / p.h, 0.03, 1.5);
        return;
      }
      this.#scale(o, g.from, Math.hypot(dx, dy) / Math.max(1, g.d));
      this.#turn(o, (g.from.rot || 0) + deg(dx, dy) - g.a);
    });
  }

  #beginPinch() {
    const [a, b] = [...this.#pointers.values()], s = this.store.picked;
    const o = s && !s.cut && !this.frame.hidden ? s.o : this.#grip?.id && find(this.store.p, this.#grip.id)?.o;
    if (!o || !this.#boxOf(o)) { this.#grip = { type: 'done' }; return; }
    this.store.select(o.id);
    this.#grip = { type: 'pinch', id: o.id, from: { ...o }, d: Math.hypot(a.x - b.x, a.y - b.y), a: deg(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }
  #pinch() {
    const g = this.#grip, [a, b] = [...this.#pointers.values()], { p } = this.store;
    if (!b) return;
    this.#change(g.id, (o) => {
      this.#scale(o, g.from, Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, g.d));
      const da = norm(deg(a.x - b.x, a.y - b.y) - g.a);
      if (Math.abs(da) > 6 || o.rot !== g.from.rot) this.#turn(o, (g.from.rot || 0) + da);
      this.#moveTo(o, g.from.x + ((a.x + b.x) / 2 - g.mid.x) / p.w, g.from.y + ((a.y + b.y) / 2 - g.mid.y) / p.h);
    });
  }
}
