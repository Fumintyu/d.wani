// エフェクト・トランジション・ルック・テロップの見本の絵を作る。実際の描画と同じしくみで描くので、かけた結果と同じ見た目になる。

import { loadFont } from './fonts.js';
import { fxDefaults } from './fx.js';
import { createSeq, lengthOf, newClip, SHAPE, TEXT } from './model.js';
import * as O from './ops.js';
import { fromTemplate, TEXT_STYLES } from './presets.js';
import { Renderer } from './render.js';
import { lookOf } from './grade.js';
import { transDefaults } from './trans.js';
import { clamp, makeCanvas } from './util.js';

const W = 208, H = 117;
/** 初期値のままでは違いがわかりにくいエフェクトの、見本用の値 */
const DEMO = {
  blur: { r: 55 }, dirblur: { a: 20, len: 170 }, zoomblur: { amt: 45 }, spin: { ang: 26 }, sharpen: { amt: 400, r: 8 }, tilt: { r: 60, w: 16 }, mosaic: { size: 110 }, smooth: { amt: 100, r: 30 },
  color: { temp: 30, sat: 140, con: 25, sh: 15 }, hsl: { h: 130 }, lumakey: { v: 62 }, shake: { amt: 120, rot: 6 }, xf: { x: 10, y: -6, rot: 16, sc: 78 }, tilt3d: { ry: 42, rx: 8, z: 86 },
  corner: { tl: [14, 18], tr: [90, 2], br: [96, 96], bl: [4, 84] }, lens: { amt: 85 }, bulge: { amt: 85, r: 60 }, twirl: { a: 200 }, wave: { amp: 52, len: 420 }, ripple: { amp: 44, len: 260 }, turb: { amt: 130, size: 340 },
  glow: { amt: 220, r: 140 }, edge: { w: 4 }, comic: { w: 5 }, paint: { r: 18 }, halftone: { size: 46 }, emboss: { amt: 300 }, rgb: { amt: 46 }, glitch: { amt: 95, often: 100, size: 150 }, vhs: { amt: 100, noise: 60, bleed: 100 }, scan: { size: 30, amt: 80 },
  rays: { amt: 260, th: 55 }, vig: { amt: 90 }, grain: { amt: 170, size: 9 }, oldfilm: { amt: 100 }, leak: { amt: 130 }, outline: { w: 26 }, shadow: { op: 90, d: 46, soft: 60 }, round: { r: 55 }, strobe: { amt: 100 },
};

/** 見本の景色を描く。昼の沼と、夜の沼 */
function scenery(night) {
  const c = makeCanvas(416, 234), g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, 150);
  for (const [k, v] of night ? [[0, '#1b1446'], [0.7, '#7a3f8f'], [1, '#f08a5d']] : [[0, '#3f8fd6'], [1, '#d4effb']]) sky.addColorStop(k, v);
  g.fillStyle = sky; g.fillRect(0, 0, 416, 234);
  g.fillStyle = night ? '#fff6d8' : '#fffbe6'; g.beginPath(); g.arc(night ? 322 : 92, 52, night ? 21 : 25, 0, 7); g.fill();
  const hill = (pts, col) => { g.fillStyle = col; g.beginPath(); g.moveTo(0, 234); pts.forEach(([x, y], i) => (i ? g.quadraticCurveTo(pts[i - 1][0] + (x - pts[i - 1][0]) / 2, pts[i - 1][1] - 14, x, y) : g.lineTo(x, y))); g.lineTo(416, 234); g.fill(); };
  hill([[0, 128], [110, 92], [210, 130], [320, 86], [416, 122]], night ? '#3b2a63' : '#8cc6a0'); hill([[0, 152], [130, 134], [260, 156], [416, 138]], night ? '#2a1d4a' : '#4f9f63');
  const water = g.createLinearGradient(0, 160, 0, 234); water.addColorStop(0, night ? '#5a3f86' : '#5fb7c9'); water.addColorStop(1, night ? '#1c1538' : '#2c7f9c'); g.fillStyle = water; g.fillRect(0, 164, 416, 70);
  g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 2; for (const [x, y, w] of [[24, 182, 46], [330, 176, 58], [60, 214, 70], [300, 218, 52]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.stroke(); }
  // ワニ
  const body = night ? '#4fbf7a' : '#3f9a63', dark = night ? '#2f8c58' : '#2c7449'; g.fillStyle = body; g.beginPath(); g.ellipse(204, 186, 92, 25, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(278, 180, 40, 15, -0.06, 0, 7); g.fill();
  g.fillStyle = dark; for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(134 + i * 17, 168); g.lineTo(143 + i * 17, 154); g.lineTo(152 + i * 17, 168); g.fill(); }
  g.fillStyle = body; g.beginPath(); g.arc(240, 160, 13, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(242, 158, 8.5, 0, 7); g.fill(); g.fillStyle = '#16211b'; g.beginPath(); g.arc(244.5, 158, 4.2, 0, 7); g.fill();
  g.fillStyle = '#fffdf2'; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(262 + i * 10, 186); g.lineTo(267 + i * 10, 195); g.lineTo(272 + i * 10, 186); g.fill(); }
  // 赤い旗（色を変えるエフェクトの見本に使う）
  g.fillStyle = '#7a5a3a'; g.fillRect(352, 96, 5, 86); g.fillStyle = '#e03030'; g.beginPath(); g.moveTo(357, 98); g.lineTo(398, 112); g.lineTo(357, 127); g.fill();
  return c;
}
/** 緑の背景の前に立つ丸い顔（クロマキーの見本） */
function greenScreen() { const c = makeCanvas(416, 234), g = c.getContext('2d'); g.fillStyle = '#00b140'; g.fillRect(0, 0, 416, 234); g.fillStyle = '#ffb36b'; g.beginPath(); g.arc(208, 112, 54, 0, 7); g.fill(); g.fillStyle = '#4a5bd0'; g.beginPath(); g.roundRect(130, 168, 156, 90, 40); g.fill(); g.fillStyle = '#2b1b12'; g.beginPath(); g.arc(190, 106, 6, 0, 7); g.arc(226, 106, 6, 0, 7); g.fill(); g.lineWidth = 5; g.strokeStyle = '#2b1b12'; g.beginPath(); g.arc(208, 118, 20, 0.5, 2.6); g.stroke(); return c; }

export class Samples {
  #r = null; #pics = {}; #ver = 0; #cache = new Map(); #queue = new Map(); #timer = 0; #see; #mark = new WeakMap();
  constructor(A) {
    this.A = A;
    this.#see = new IntersectionObserver((l) => { for (const e of l) { const m = this.#mark.get(e.target); if (!m) continue; m.on = e.isIntersecting; if (m.on) this.#ask(e.target, m); } }, { rootMargin: '80px' });
    A.store.on('media', (m) => { if (!m) { for (const k of [...this.#cache.keys()]) if (/^(tmpl|style):/.test(k)) this.#cache.delete(k); this.#again(/^(tmpl|style)$/); } });
    A.store.on('lut', () => this.fresh());
  }
  /** いま映っている絵を、ルックの見本の元にする */
  fresh() {
    const { player, s } = this.A;
    if (!s || !lengthOf(s) || player.playing) { if (!this.#pics.now) return; } else { const c = player.snap(416, Math.max(2, Math.round((416 * s.h) / s.w)), true); this.#pics.now = !c || this.#empty(c) ? null : c; }
    this.#ver++;
    for (const k of [...this.#cache.keys()]) if (k.startsWith('look:')) this.#cache.delete(k);
    this.#again(/^look$/);
  }
  #empty(c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let m = 0; for (let i = 0; i < d.length; i += 404) m = Math.max(m, d[i], d[i + 1], d[i + 2]); return m < 12; }
  #again(re) { for (const el of this.live || []) { const m = this.#mark.get(el); if (m?.on && re.test(m.kind)) this.#ask(el, m); } }

  /** canvas に見本を描く。画面に入ったときに初めて作る */
  lazy(cv, kind, id) { cv.width = W; cv.height = H; (this.live ||= new Set()).add(cv); this.#mark.set(cv, { kind, id, on: false }); this.#see.observe(cv); return cv; }
  drop(box) { for (const cv of box.querySelectorAll('canvas')) { this.#see.unobserve(cv); this.live?.delete(cv); this.#queue.delete(cv); } }
  #ask(cv, m) { const hit = this.#cache.get(`${m.kind}:${m.id}`); if (hit) { cv.getContext('2d').drawImage(hit, 0, 0); return; } this.#queue.set(cv, m); this.#timer ||= setTimeout(() => this.#work(), 30); }
  #work() {
    this.#timer = 0;
    if (this.A.player.playing || this.A.busy) { this.#timer = setTimeout(() => this.#work(), 400); return; }
    const t0 = performance.now();
    for (const [cv, m] of this.#queue) { this.#queue.delete(cv); if (!cv.isConnected || !m.on) continue; const c = makeCanvas(W, H); if (this.paint(c, m.kind, m.id)) { this.#cache.set(`${m.kind}:${m.id}`, c); cv.getContext('2d').drawImage(c, 0, 0); } if (performance.now() - t0 > 12) break; }
    if (this.#queue.size) this.#timer = setTimeout(() => this.#work(), 16);
  }
  /** マウスを乗せている間、動く見本を見せる */
  hover(el, cv, kind, id) {
    let run = 0;
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch' || this.A.player.playing) return;
      const t0 = performance.now(), me = ++run, sec = kind === 'tmpl' ? 3.2 : 1.6;
      const go = () => { if (me !== run || !cv.isConnected) return; const k = (((performance.now() - t0) / 1000) % (sec + 0.35)) / sec; this.paint(cv, kind, id, Math.min(1, k)); requestAnimationFrame(go); };
      setTimeout(() => { if (me === run) go(); }, 120);
    });
    el.addEventListener('pointerleave', () => { run++; const hit = this.#cache.get(`${kind}:${id}`); if (hit) cv.getContext('2d').drawImage(hit, 0, 0); });
  }

  #scene(kind, id, k) {
    const s = createSeq({ v: 1, a: 0 }), t = s.tracks[0], pic = (media, o = {}) => newClip('image', { media, fit: 'cover', n: 60, ...o });
    s.bg = '#0c0e0d';
    if (kind === 'look') { const c = pic(this.#pics.now ? 'now' : 'day'); c.fx = [{ id: 'x', type: 'color', on: true, p: { ...fxDefaults('color'), look: id, lookA: 100, ...(lookOf(id)?.extra || {}) } }]; t.clips.push(c); return [s, 0]; }
    if (kind === 'fx') {
      const small = ['shadow', 'outline', 'round'].includes(id), c = pic(id === 'chroma' ? 'green' : 'day', small ? { sx: 68, sy: 68, fx: [] } : {});
      c.n = 300;
      c.fx = [{ id: 'x', type: id, on: true, p: { ...fxDefaults(id), ...(DEMO[id] || {}) } }];
      if (id === 'outline' || id === 'shadow') c.fx.unshift({ id: 'y', type: 'round', on: true, p: { r: 30 } });
      if (small) s.bg = '#8a948f';
      if (id === 'chroma') { O.addTrack(s, 'v').clips.push(c); t.clips.push(pic('night', { n: 300 })); } else t.clips.push(c);
      if (id === 'matte') { const up = O.addTrack(s, 'v'), tx = { ...TEXT, s: 'ワニ', size: 64, wrap: 200 }; loadFont(tx); up.clips.push(newClip('text', { t: tx, n: 300 })); c.fx[0].p.track = up.id; s.bg = '#f4f1e6'; }
      return [s, k === undefined ? (id === 'strobe' ? 0 : 22) : Math.round(k * 48)];
    }
    if (kind === 'trans') { t.clips.push(pic('day', { n: 30 }), pic('night', { f: 30, n: 30, ti: { type: id, n: 30, al: 0.5, p: transDefaults(id) } })); return [s, Math.round(15 + (k ?? 0.5) * 29)]; }
    if (kind === 'tmpl') { s.bg = '#3a4641'; const l = fromTemplate(id, s), end = Math.max(...l.map(O.endOf)); l.forEach((c, i) => { (s.tracks[i] || O.addTrack(s, 'v')).clips.push(c); if (c.t) loadFont(c.t); }); return [s, Math.round(end * (k ?? (id === 'credits' ? 0.55 : 0.5)))]; }
    if (kind === 'style') { s.bg = '#5a6b77'; const x = TEXT_STYLES.find((y) => y.id === id), tx = { ...TEXT, ...structuredClone(x.t), s: 'わに', size: 46, wrap: 200 }; loadFont(tx); t.clips.push(newClip('text', { t: tx, n: 60 })); return [s, 30]; }
    if (kind === 'shape') { s.bg = '#20302a'; t.clips.push(newClip('shape', { s: { ...SHAPE, type: id, w: id === 'line' ? 90 : id === 'focus' ? 178 : 64, h: id === 'line' ? 4 : id === 'focus' ? 100 : 64, ...(id === 'line' ? { lw: 4, line: '#ffd94a' } : { fill: '#ffd94a' }), inner: id === 'focus' ? 60 : 50, pts: id === 'focus' ? 9 : 5 }, n: 60 })); return [s, 0]; }
    return null;
  }
  #zoom = new Map();
  /** ひな型の、何か描いてある範囲 [x, y, 幅, 高さ]。小さな文字でも読めるように寄る */
  #frame(id, src, still) {
    const hit = this.#zoom.get(id), w = src.width, hh = src.height;
    if (hit && !still) return hit;
    const c = makeCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data, bg = [d[0], d[1], d[2]];
    let a = W, b = H, e = -1, f = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 24) { a = Math.min(a, x); e = Math.max(e, x); b = Math.min(b, y); f = Math.max(f, y); } }
    if (e < 0) return [0, 0, w, hh];
    const k = clamp(Math.min(W / (e - a + 16), H / (f - b + 14)), 1, 2.6), zw = w / k, zh = hh / k, q = w / W, z = [clamp(((a + e + 1) / 2) * q - zw / 2, 0, w - zw), clamp(((b + f + 1) / 2) * q - zh / 2, 0, hh - zh), zw, zh];
    this.#zoom.set(id, z);
    return z;
  }
  /** その場で1枚描く */
  paint(cv, kind, id, k) {
    try {
      const r = (this.#r ||= new Renderer(makeCanvas(W, H)));
      if (!this.#pics.day) Object.assign(this.#pics, { day: scenery(false), night: scenery(true), green: greenScreen() });
      const x = this.#scene(kind, id, k), big = kind === 'tmpl';
      if (!x || !r.ok) return false;
      for (const [q, v] of this.A.store.luts) r.luts.set(q, v);
      const w = big ? W * 3 : W, hh = big ? H * 3 : H;
      if (r.canvas.width !== w) { r.canvas.width = w; r.canvas.height = hh; }
      r.draw({ seqs: [x[0]], luts: this.A.p?.luts || [] }, x[0], x[1], ({ c }) => { const img = this.#pics[c.media]; return img && { img, key: `sample:${c.media}:${c.media === 'now' ? this.#ver : 0}`, w: img.width, h: img.height, alpha: false, still: true }; }, { high: false });
      const g = cv.getContext('2d'), z = big ? this.#frame(id, r.canvas, k === undefined) : [0, 0, w, hh];
      g.clearRect(0, 0, cv.width, cv.height); g.imageSmoothingQuality = 'high'; g.drawImage(r.canvas, ...z, 0, 0, cv.width, cv.height);
      return true;
    } catch (e) { console.warn('見本を作れませんでした', kind, id, e); return false; }
  }
}
