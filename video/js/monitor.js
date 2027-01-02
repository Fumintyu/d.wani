// 映像を見る窓。できあがりを見る「プレビュー」と、素材を見る「素材ビューアー」の共通部分。

import { icon } from './icons.js';

import { prefs } from './store.js';
import { parseTime, timecode } from './time.js';
import { clamp, h, rafOnce } from './util.js';
import { iconBtn, openMenu } from './ui.js';

/** 時間の表示。押すと、数字を打って移動できる */
export function timeField({ get, fps, set, label, cls = '' }) {
  const el = h('button', { type: 'button', class: 'tc ' + cls, 'aria-label': label, 'data-tip': `${label}（数字を打って移動。+10 や -1:00 も使えます）` });
  el.sync = () => { if (el.querySelector('input')) return; const t = timecode(get(), fps(), prefs.tc); if (el.textContent !== t) el.textContent = t; };
  el.addEventListener('click', () => {
    if (el.querySelector('input')) return;
    const input = h('input', { type: 'text', value: timecode(get(), fps(), prefs.tc), 'aria-label': label });
    el.textContent = ''; el.append(input); input.select();
    let gone = false;
    const end = (ok) => { if (gone) return; gone = true; const f = ok ? parseTime(input.value, fps(), get(), prefs.tc) : null; input.remove(); if (f !== null) set(f); el.sync(); };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Enter') end(true); else if (e.key === 'Escape') end(false); });
    input.addEventListener('blur', () => end(false));
  });
  return el;
}

const ZOOMS = [['fit', '全体'], [0.25, '25%'], [0.5, '50%'], [0.75, '75%'], [1, '100%'], [1.5, '150%'], [2, '200%'], [4, '400%']];
const QUALS = [[1, 'フル画質'], [0.5, '1/2画質'], [0.25, '1/4画質']];

export class Monitor {
  zoom = 'fit'; px = 0; py = 0; k = 1; pad = 10;

  /** id … 'program' か 'source'。seq() は映しているシーケンス */
  constructor(A, id, player) {
    Object.assign(this, { A, id, player });
    this.canvas = player.canvas;
    this.canvas.className = 'stage-pic';
    this.stage = h('div', { class: 'stage' }, this.canvas);
    this.view = h('div', { class: 'mon-view', tabindex: -1 }, this.stage);
    this.scrub = h('div', { class: 'mon-scrub' }, h('canvas', null));
    this.time = timeField({ get: () => player.shown, fps: () => this.seq?.fps || 30, set: (f) => this.seek(f), label: '再生位置', cls: 'hot' });
    this.total = h('span', { class: 'tc dim' });
    this.play = iconBtn('play', '再生・停止', () => this.toggle(), { class: 'big', 'data-key': 'スペース' });
    this.zoomB = h('button', { type: 'button', class: 'pick', 'data-tip': '表示の大きさ', onclick: () => openMenu(ZOOMS.map(([v, n]) => ({ text: n, check: this.zoom === v, run: () => this.setZoom(v) })), this.zoomB) });
    this.bar = h('div', { class: 'mon-ctl' });
    this.el = h('div', { class: `mon mon-${id}` }, this.view, this.scrub, this.bar);
    this.paintScrub = rafOnce(() => this.#drawScrub());
    new ResizeObserver(() => this.fit()).observe(this.view);
    new ResizeObserver(() => this.paintScrub()).observe(this.scrub);
    player.on('time', () => { this.time.sync(); this.paintScrub(); });
    player.on('state', () => { this.play.innerHTML = icon(player.playing ? 'pause' : 'play'); this.play.setAttribute('aria-label', player.playing ? '停止' : '再生'); });
    this.#scrubbing();
    this.#panning();
  }

  get seq() { return this.player.src.s; }
  get f() { return this.player.frame; }
  get len() { return this.player.length; }

  // ---- 操作（ショートカットからも呼ばれる） ----

  toggle() { this.A.stopOthers?.(this); this.player.toggle(); }
  shuttle(d) { this.A.stopOthers?.(this); this.player.shuttle(d); }
  pause() { this.player.pause(); }
  step(d) { const f = this.f + d; this.player.seek(f); if (prefs.scrub && Math.abs(d) < 6) this.player.scrub(this.f); }
  seek(f) { this.player.seek(f); }
  jump(d) { const { s } = this.player.src, l = [0, s.in, s.out, this.len].filter((x) => x !== null).sort((a, b) => a - b), to = d > 0 ? l.find((x) => x > this.f) : l.findLast((x) => x < this.f); if (to !== undefined) this.seek(to); }
  goMark(side) { const v = this.seq?.[side]; if (v !== null && v !== undefined) this.seek(side === 'out' ? Math.max(0, v - 1) : v); }
  playRange() { const { s } = this.player.src, a = s.in ?? 0, b = s.out ?? this.len; if (b > a) { this.A.stopOthers?.(this); this.player.preview(a, b, this.f); } }

  // ---- 大きさ ----

  setZoom(v) { this.zoom = v; if (v === 'fit') this.px = this.py = 0; this.fit(); }
  fit() {
    const s = this.seq, r = this.view.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    this.zoomB.textContent = this.zoom === 'fit' ? '全体' : Math.round(this.zoom * 100) + '%';
    if (!s || r.width < 4 || r.height < 4) return;
    const pad = this.zoom === 'fit' ? (document.fullscreenElement ? 0 : this.pad) : 0, k = this.zoom === 'fit' ? Math.min((r.width - pad * 2) / s.w, (r.height - pad * 2) / s.h) : this.zoom / dpr;
    const w = Math.max(2, s.w * k), hh = Math.max(2, s.h * k), mx = Math.max(0, (w - r.width) / 2 + 40), my = Math.max(0, (hh - r.height) / 2 + 40);
    this.k = k;
    this.px = this.zoom === 'fit' ? 0 : clamp(this.px, -mx, mx); this.py = this.zoom === 'fit' ? 0 : clamp(this.py, -my, my);
    Object.assign(this.stage.style, { width: w + 'px', height: hh + 'px', left: (r.width - w) / 2 + this.px + 'px', top: (r.height - hh) / 2 + this.py + 'px' });
    const q = Math.min(1, (w * dpr) / s.w) * (this.id === 'program' ? prefs.quality : 1);
    this.player.resize(s.w * q, s.h * q);
    this.onfit?.();
  }
  #panning() {
    this.view.addEventListener('wheel', (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl && this.zoom === 'fit') { if (Math.abs(e.deltaY) >= 1) { e.preventDefault(); this.step(Math.sign(e.deltaY || e.deltaX)); } return; }
      e.preventDefault();
      if (ctrl) {
        const r = this.view.getBoundingClientRect(), s = this.seq, dpr = devicePixelRatio || 1, x = e.clientX - r.left - r.width / 2 - this.px, y = e.clientY - r.top - r.height / 2 - this.py, now = this.k * dpr, z = clamp(now * Math.exp(-e.deltaY * 0.0025), 0.05, 8), all = Math.min((r.width - this.pad * 2) / s.w, (r.height - this.pad * 2) / s.h) * dpr;
        if (z <= all * 1.02) { this.setZoom('fit'); return; }
        this.zoom = z; this.px -= x * (z / now - 1); this.py -= y * (z / now - 1);
      } else { this.px -= e.deltaX; this.py -= e.deltaY; }
      this.fit();
    }, { passive: false });
    this.view.addEventListener('pointerdown', (e) => {
      if (e.button !== 1 && !(e.button === 0 && this.A.tool === 'h')) return;
      e.preventDefault(); e.stopPropagation();
      const x = e.clientX - this.px, y = e.clientY - this.py, move = (ev) => { this.px = ev.clientX - x; this.py = ev.clientY - y; this.fit(); };
      this.view.setPointerCapture(e.pointerId);
      this.view.addEventListener('pointermove', move);
      this.view.addEventListener('pointerup', () => this.view.removeEventListener('pointermove', move), { once: true });
    }, true);
  }
  full() { if (document.fullscreenElement) document.exitFullscreen(); else (this.el.requestFullscreen || this.el.webkitRequestFullscreen)?.call(this.el)?.catch?.(() => {}); }

  // ---- 下の細い帯 ----

  #scrubbing() {
    const el = this.scrub, at = (e) => { const r = el.getBoundingClientRect(); return clamp((e.clientX - r.left - 6) / (r.width - 12), 0, 1) * Math.max(1, this.len); };
    el.addEventListener('pointerdown', (e) => {
      if (e.button || !this.seq) return;
      el.setPointerCapture(e.pointerId);
      const s = this.seq, r = el.getBoundingClientRect(), X = (f) => 6 + (f / Math.max(1, this.len)) * (r.width - 12), px = e.clientX - r.left, edge = ['in', 'out'].find((k) => s[k] !== null && Math.abs(X(s[k]) - px) < 6 && e.clientY - r.top < 12);
      const go = (ev) => { const f = Math.round(at(ev)); if (edge) this.mark(edge, edge === 'in' ? Math.min(f, (s.out ?? Infinity) - 1) : Math.max(f, (s.in ?? 0) + 1)); else { this.player.seek(f); if (prefs.scrub && ev.type === 'pointermove') this.player.scrub(this.f); } };
      go(e);
      el.addEventListener('pointermove', go);
      el.addEventListener('pointerup', () => { el.removeEventListener('pointermove', go); this.A.store.seal(); }, { once: true });
    });
  }
  #drawScrub() {
    const s = this.seq, cv = this.scrub.firstChild, W = this.scrub.clientWidth, H = this.scrub.clientHeight, d = devicePixelRatio || 1;
    if (!W) return;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const c = cv.getContext('2d'), len = Math.max(1, this.len), X = (f) => 6 + (f / len) * (W - 12);
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, W, H);
    if (!s) return;
    c.fillStyle = '#121413'; c.beginPath(); c.roundRect(4, H / 2 - 3, W - 8, 6, 3); c.fill();
    const a = s.in ?? 0, b = s.out ?? len;
    c.fillStyle = s.in !== null || s.out !== null ? '#ffd94a' : '#47504b'; c.beginPath(); c.roundRect(X(a), H / 2 - 3, Math.max(2, X(Math.min(b, len)) - X(a)), 6, 2); c.fill();
    for (const m of s.marks || []) { c.fillStyle = m.color; c.fillRect(X(m.f) - 1.5, H / 2 - 6, 3, 5); }
    const x = X(Math.min(this.player.shown, len)); c.fillStyle = '#ff6a5c'; c.beginPath(); c.arc(x, H / 2, 5, 0, 7); c.fill(); c.fillRect(x - 0.75, 0, 1.5, H);
  }
  sync() { const s = this.seq; this.total.textContent = s ? timecode(s.in !== null || s.out !== null ? (s.out ?? this.len) - (s.in ?? 0) : this.len, s.fps, prefs.tc) : ''; this.time.sync(); this.paintScrub(); }
  quality() { const b = h('button', { type: 'button', class: 'pick', 'data-tip': '再生の画質。重いときは下げると、なめらかに動きます（書き出しには影響しません）', onclick: () => openMenu(QUALS.map(([v, n]) => ({ text: n, check: prefs.quality === v, run: () => { this.A.store.pref('quality', v); this.fit(); b.sync(); } })), b) }); b.sync = () => { b.textContent = QUALS.find((x) => x[0] === prefs.quality)?.[1] || 'フル画質'; }; b.sync(); return b; }
}

