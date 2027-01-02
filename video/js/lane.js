// キーフレームの帯とグラフ。1つの項目の「いつ・どの値か」を、クリップの長さの中で見せて動かせるようにする。

import { isAnimated, sample, setKey } from './anim.js';
import * as O from './ops.js';
import { clamp, h, rafOnce } from './util.js';

const HOT = '#ff6a5c', EYE = '#ffd94a', PAD = 8;

/** paths … 帯に出す項目（位置のように、横と縦を1本で扱うときは2つ）。graph … 値のグラフも出す */
export class Lane {
  #drag = null;
  constructor(A, id, paths, { graph = false, fmt = (v) => String(v), min = -Infinity, max = Infinity } = {}) {
    Object.assign(this, { A, id, paths, graph, fmt, min, max });
    this.cv = h('canvas', null);
    this.el = h('div', { class: 'lane' + (graph ? ' graph' : ''), 'data-tip': graph ? null : 'キーフレーム：ドラッグで移動、ダブルクリックで追加、右クリックで動き方' }, this.cv);
    this.draw = rafOnce(() => this.#draw());
    new ResizeObserver(() => this.draw()).observe(this.el);
    this.el.addEventListener('pointerdown', (e) => this.#down(e));
    this.el.addEventListener('pointermove', (e) => { if (!this.#drag) this.#hover(e); });
    this.el.addEventListener('dblclick', (e) => this.#add(e));
    this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); const k = this.#hit(e); if (k) { this.#pick(k, false); A.menu('key', e); } });
  }
  sync() { this.draw(); }
  get c() { return O.find(this.A.s, this.id)?.c || null; }
  get W() { return this.el.clientWidth; }
  get H() { return this.el.clientHeight; }
  X(c, t) { return PAD + ((t - c.z) / Math.max(1, c.n)) * (this.W - PAD * 2); }
  T(c, x) { return Math.round(((x - PAD) / (this.W - PAD * 2)) * c.n) + c.z; }
  times(c) { return [...new Set(this.paths.flatMap((p) => (c.k[p] || []).map((k) => k.t)))].sort((a, b) => a - b); }

  /** グラフの上下の範囲 */
  #range(c) {
    if (this.#drag?.r) return this.#drag.r;
    let lo = Infinity, hi = -Infinity;
    for (const p of this.paths) { const keys = c.k[p]; if (!keys) continue; for (let i = 0; i <= 60; i++) { const v = sample(keys, c.z + (c.n * i) / 60); lo = Math.min(lo, v); hi = Math.max(hi, v); } for (const k of keys) { lo = Math.min(lo, k.v); hi = Math.max(hi, k.v); } }
    if (!Number.isFinite(lo)) return [0, 1];
    const m = Math.max((hi - lo) * 0.2, Math.abs(hi) * 0.02, 1e-3);
    return [lo - m, hi + m];
  }
  #Y(r, v) { return this.H - 6 - ((v - r[0]) / (r[1] - r[0])) * (this.H - 12); }
  #V(r, y) { return r[0] + ((this.H - 6 - y) / (this.H - 12)) * (r[1] - r[0]); }

  #draw() {
    const { c, A, cv, W, H } = this;
    if (!c || !W) return;
    const d = devicePixelRatio || 1;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const g = cv.getContext('2d'), { pick } = A.store, on = (t) => pick?.kind === 'key' && pick.id === this.id && this.paths.includes(pick.path) && pick.ts.includes(t);
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,.1)'; g.lineWidth = 1;
    if (this.graph) {
      const r = this.#range(c);
      for (const k of [0.25, 0.5, 0.75]) { g.beginPath(); g.moveTo(PAD, Math.round(H * k) + 0.5); g.lineTo(W - PAD, Math.round(H * k) + 0.5); g.stroke(); }
      this.paths.forEach((p, i) => {
        const keys = c.k[p];
        if (!keys?.length) return;
        g.strokeStyle = ['#7fd6a8', '#8fb8ff'][i] || '#fff'; g.lineWidth = 1.6; g.beginPath();
        for (let x = PAD; x <= W - PAD; x += 2) { const y = this.#Y(r, sample(keys, c.z + ((x - PAD) / (W - PAD * 2)) * c.n)); x === PAD ? g.moveTo(x, y) : g.lineTo(x, y); }
        g.stroke();
        keys.forEach((k, j) => {
          const b = keys[j + 1], x = this.X(c, k.t), y = this.#Y(r, k.v);
          if (b && Array.isArray(k.e) && b.v !== k.v && (on(k.t) || on(b.t))) for (const q of this.#handles(c, r, k, b)) { g.strokeStyle = 'rgba(255,217,74,.7)'; g.lineWidth = 1; g.beginPath(); g.moveTo(q.x0, q.y0); g.lineTo(q.x, q.y); g.stroke(); g.fillStyle = EYE; g.beginPath(); g.arc(q.x, q.y, 3.5, 0, 7); g.fill(); }
          g.fillStyle = on(k.t) ? EYE : '#fff'; g.strokeStyle = '#111'; g.beginPath(); g.rect(x - 3.5, y - 3.5, 7, 7); g.fill(); g.stroke();
        });
      });
    } else {
      g.beginPath(); g.moveTo(PAD, H / 2 + 0.5); g.lineTo(W - PAD, H / 2 + 0.5); g.stroke();
      for (const t of this.times(c)) {
        const x = this.X(c, t), y = H / 2, k = this.paths.map((p) => c.k[p]?.find((q) => q.t === t)).find(Boolean), out = t < c.z || t >= c.z + c.n;
        if (x < -4 || x > W + 4) continue;
        g.globalAlpha = out ? 0.35 : 1; g.fillStyle = on(t) ? EYE : '#cfd6d2'; g.strokeStyle = '#111'; g.lineWidth = 1; g.beginPath();
        if (k.e === 'hold') g.rect(x - 4, y - 4, 8, 8); else if (k.e) { g.moveTo(x - 4.5, y - 5); g.lineTo(x + 4.5, y - 5); g.lineTo(x + 1, y); g.lineTo(x + 4.5, y + 5); g.lineTo(x - 4.5, y + 5); g.lineTo(x - 1, y); } else { g.moveTo(x, y - 5.5); g.lineTo(x + 5.5, y); g.lineTo(x, y + 5.5); g.lineTo(x - 5.5, y); }
        g.closePath(); g.fill(); g.stroke(); g.globalAlpha = 1;
      }
    }
    const x = Math.round(this.X(c, A.f - c.f + c.z)) + 0.5;
    if (x >= 0 && x <= W) { g.strokeStyle = HOT; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  }
  /** ベジェのつまみの位置 */
  #handles(c, r, a, b) { const [x1, y1, x2, y2] = a.e, dt = b.t - a.t, dv = b.v - a.v, P = (x, y) => [this.X(c, a.t + x * dt), this.#Y(r, a.v + y * dv)], [ax, ay] = P(x1, y1), [bx, by] = P(x2, y2); return [{ i: 0, x: ax, y: ay, x0: this.X(c, a.t), y0: this.#Y(r, a.v), a, b }, { i: 2, x: bx, y: by, x0: this.X(c, b.t), y0: this.#Y(r, b.v), a, b }]; }

  #pos(e) { const r = this.el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  #hit(e) {
    const { c } = this, [x, y] = this.#pos(e);
    if (!c) return null;
    if (!this.graph) { const t = this.times(c).map((q) => [q, Math.abs(this.X(c, q) - x)]).sort((a, b) => a[1] - b[1])[0]; return t && t[1] < 7 ? { t: t[0], path: this.paths.find((p) => c.k[p]?.some((k) => k.t === t[0])) } : null; }
    const r = this.#range(c);
    for (const path of this.paths) for (const k of c.k[path] || []) if (Math.hypot(this.X(c, k.t) - x, this.#Y(r, k.v) - y) < 8) return { t: k.t, path, v: k.v };
    return null;
  }
  #hitHandle(e) {
    const { c, A } = this, [x, y] = this.#pos(e), { pick } = A.store;
    if (!this.graph || !c || pick?.kind !== 'key') return null;
    const r = this.#range(c);
    for (const path of this.paths) { const keys = c.k[path] || []; for (let i = 0; i < keys.length - 1; i++) { const a = keys[i], b = keys[i + 1]; if (Array.isArray(a.e) && a.v !== b.v && (pick.ts.includes(a.t) || pick.ts.includes(b.t))) for (const q of this.#handles(c, r, a, b)) if (Math.hypot(q.x - x, q.y - y) < 8) return { path, t: a.t, i: q.i, r }; } }
    return null;
  }
  #hover(e) { const k = this.#hit(e); this.el.style.cursor = k || this.#hitHandle(e) ? 'grab' : 'pointer'; }
  #pick(k, add) { const { store } = this.A, { pick } = store, same = pick?.kind === 'key' && pick.id === this.id && this.paths.includes(pick.path); store.pick = { kind: 'key', id: this.id, path: k.path, also: this.paths, ts: same && (add || pick.ts.includes(k.t)) ? [...new Set([...pick.ts, k.t])] : [k.t] }; store.emit('select'); }

  #down(e) {
    const { A, c } = this;
    if (e.button || !c) return;
    e.preventDefault(); e.stopPropagation();
    this.el.setPointerCapture(e.pointerId);
    const end = (fn) => { const up = () => { this.el.removeEventListener('pointermove', go); this.#drag = null; fn?.(); this.draw(); }; let go; return (f) => { go = f; this.el.addEventListener('pointermove', go); this.el.addEventListener('pointerup', up, { once: true }); this.el.addEventListener('pointercancel', up, { once: true }); }; };
    const hd = this.#hitHandle(e);
    if (hd) {
      const g = A.store.begin('動き方のカーブ'), a = c.k[hd.path].find((k) => k.t === hd.t), b = c.k[hd.path][c.k[hd.path].indexOf(a) + 1], e0 = [...a.e];
      this.#drag = { r: hd.r };
      end(() => g.commit())((ev) => { const [x, y] = this.#pos(ev), nx = clamp(((x - this.X(c, a.t)) / (this.X(c, b.t) - this.X(c, a.t))), 0, 1), ny = (this.#V(hd.r, y) - a.v) / (b.v - a.v), q = [...e0]; q[hd.i] = Math.round(nx * 1000) / 1000; q[hd.i + 1] = Math.round(clamp(ny, -2, 3) * 1000) / 1000; g.apply((s) => { O.find(s, this.id).c.k[hd.path].find((k) => k.t === hd.t).e = q; }); });
      return;
    }
    const k = this.#hit(e);
    if (!k) { const go = (ev) => A.player.seek(clamp(this.T(c, this.#pos(ev)[0]), c.z, c.z + c.n - 1) - c.z + c.f); go(e); if (A.store.pick?.kind === 'key') { A.store.pick = null; A.store.emit('select'); } end()(go); return; }
    this.#pick(k, e.shiftKey);
    const { ts } = A.store.pick, [x0, y0] = this.#pos(e), r = this.graph ? this.#range(c) : null;
    let g = null, now = ts;
    this.#drag = { r };
    end(() => { const p = { ...A.store.pick, ts: now }; g?.commit(); if (g) { A.store.pick = p; A.store.emit('select'); } else A.player.seek(c.f + k.t - c.z); })((ev) => {
      const [x, y] = this.#pos(ev);
      if (!g && Math.hypot(x - x0, y - y0) < 3) return;
      g ||= A.store.begin('キーフレームを動かす');
      let dt = Math.round(((x - x0) / (this.W - PAD * 2)) * c.n);
      if (this.graph && ev.shiftKey) dt = 0;
      if (!ev.ctrlKey && Math.abs(this.X(c, k.t + dt) - this.X(c, A.f - c.f + c.z)) < 5) dt = A.f - c.f + c.z - k.t;
      dt = clamp(dt, c.z - Math.min(...ts), c.z + c.n - Math.max(...ts));
      const dv = this.graph ? this.#V(r, y) - this.#V(r, y0) : 0;
      g.apply((s) => { const q = O.find(s, this.id).c; for (const p of this.paths) { const keys = q.k[p]; if (!keys) continue; const mine = keys.filter((z) => ts.includes(z.t)), rest = keys.filter((z) => !ts.includes(z.t)), moved = mine.map((z) => ({ ...z, t: z.t + dt, v: dv && p === k.path ? clamp(z.v + dv, this.min, this.max) : z.v })); q.k[p] = [...rest.filter((z) => !moved.some((w) => w.t === z.t)), ...moved].sort((a, b) => a.t - b.t); } now = ts.map((t) => t + dt); });
      A.store.pick = { ...A.store.pick, ts: now };
    });
  }
  #add(e) {
    const { c, A } = this;
    if (!c || this.#hit(e)) return;
    const t = clamp(this.T(c, this.#pos(e)[0]), c.z, c.z + c.n - 1);
    A.tweak('キーフレームを追加', (q) => { for (const p of this.paths) if (isAnimated(q, p)) { const keys = q.k[p], i = keys.findLastIndex((k) => k.t <= t), a = keys[i], b = keys[i + 1]; setKey(q, p, t, a && b ? (a.e === 'hold' ? a.v : sample(keys, t)) : sample(keys, t)); } }, { ids: [this.id] });
  }
}
