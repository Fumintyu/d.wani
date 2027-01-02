// 波形モニター・ベクトルスコープ・ヒストグラム。目で見るだけではわかりにくい明るさや色の偏りを、グラフで確かめる。

import { prefs } from './store.js';
import { iconBtn, openMenu } from './ui.js';
import { h, rafOnce } from './util.js';

const KINDS = [['parade', 'RGBパレード', '赤・緑・青の明るさを、画面の左右の位置ごとに見ます'], ['wave', '波形（明るさ）', '画面の左から右へ、明るさの分布を見ます'], ['rgb', '波形（RGB）', '3色を重ねて見ます'], ['vector', 'ベクトルスコープ', '色合いの向きと、あざやかさを見ます'], ['hist', 'ヒストグラム', '暗い所から明るい所まで、どれだけあるかを見ます']];
const S = 256;

export class Scopes {
  #im = new Map(); #stop = null;
  constructor(A) {
    this.A = A;
    this.views = h('div', { class: 'scopes' });
    this.el = h('div', { class: 'pane' }, h('div', { class: 'pane-h' }, h('span', { class: 'note' }, 'スコープ'), h('span', { style: { flex: '1' } }), iconBtn('tune', '見るものを選ぶ', (e) => openMenu(KINDS.map(([v, n]) => ({ text: n, check: this.list.includes(v), run: () => { const l = this.list.includes(v) ? this.list.filter((x) => x !== v) : [...this.list, v]; if (!l.length) return; A.store.pref('scopes', l); this.#build(); } })), e.currentTarget), { class: 'mini' })), this.views);
    this.draw = rafOnce(() => { for (const [kind, cv] of this.cvs || []) this.#draw(kind, cv); });
    new ResizeObserver(() => this.draw()).observe(this.views);
  }
  get list() { const l = (prefs.scopes || []).filter((k) => KINDS.some((x) => x[0] === k)); return l.length ? l : ['parade', 'vector']; }
  show() { if (!this.cvs) this.#build(); this.#stop ||= this.A.probe.watch(() => this.draw()); }
  hide() { this.#stop?.(); this.#stop = null; }
  #build() { this.cvs = this.list.map((k) => [k, h('canvas', null)]); this.views.replaceChildren(...this.cvs.map(([k, cv]) => h('div', { class: 'scope', 'data-tip': KINDS.find((x) => x[0] === k)[2] }, cv, h('span', null, KINDS.find((x) => x[0] === k)[1])))); this.views.dataset.n = this.cvs.length; this.draw(); }

  #draw(kind, cv) {
    const got = this.A.probe.got, box = cv.parentNode, W = box.clientWidth, H = box.clientHeight, d = devicePixelRatio || 1;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = '#0a0c0b'; g.fillRect(0, 0, W, H); g.font = '9px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
    if (kind === 'vector') return this.#vector(g, W, H, got);
    const L = 24, T = 8, B = 8, w = W - L - 6, hh = H - T - B;
    if (kind === 'hist') {
      g.strokeStyle = 'rgba(255,255,255,.1)'; for (const k of [0, 0.25, 0.5, 0.75, 1]) { const x = 8 + k * (W - 16); g.beginPath(); g.moveTo(x, T); g.lineTo(x, H - 16); g.stroke(); g.fillStyle = '#7d8782'; g.textAlign = k === 1 ? 'right' : k ? 'center' : 'left'; g.fillText(k * 100, x, H - 7); }
      g.textAlign = 'left';
      if (!got) return;
      const n = { r: new Float32Array(S), g: new Float32Array(S), b: new Float32Array(S) }, { data: q } = got; for (let i = 0; i < q.length; i += 4) { n.r[q[i]]++; n.g[q[i + 1]]++; n.b[q[i + 2]]++; }
      const top = Math.max(...['r', 'g', 'b'].map((k) => [...n[k]].slice(2, -2).sort((a, b) => b - a)[6])) || 1;
      g.globalCompositeOperation = 'lighter'; for (const [k, c] of [['r', 'rgba(230,70,60,.75)'], ['g', 'rgba(60,190,100,.75)'], ['b', 'rgba(80,120,240,.8)']]) { g.fillStyle = c; g.beginPath(); g.moveTo(8, H - 16); for (let i = 0; i < S; i++) g.lineTo(8 + (i / 255) * (W - 16), H - 16 - Math.min(1, n[k][i] / top) * (H - 16 - T)); g.lineTo(W - 8, H - 16); g.fill(); } g.globalCompositeOperation = 'source-over';
      return;
    }
    g.fillStyle = '#7d8782'; g.strokeStyle = 'rgba(255,255,255,.1)'; g.textAlign = 'right';
    for (let k = 0; k <= 100; k += H > 150 ? 10 : 25) { const y = Math.round(T + (1 - k / 100) * hh) + 0.5; g.beginPath(); g.moveTo(L, y); g.lineTo(W - 6, y); g.stroke(); if (H > 230 || k % 50 === 0 || (H > 110 && k % 25 === 0)) g.fillText(k, L - 4, y); }
    g.textAlign = 'left';
    if (!got) return;
    const { data: q, w: gw, h: gh } = got, parade = kind === 'parade', cols = parade ? gw * 3 + 8 : gw, im = this.#image(kind, cols, S), o = im.data, gain = 2600 / gh;
    o.fill(0);
    const add = (x, v, r, gg, b) => { const i = ((255 - v) * cols + x) * 4; o[i] = Math.min(255, o[i] + r * gain); o[i + 1] = Math.min(255, o[i + 1] + gg * gain); o[i + 2] = Math.min(255, o[i + 2] + b * gain); o[i + 3] = 255; };
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = (y * gw + x) * 4, r = q[i], gg = q[i + 1], b = q[i + 2];
      if (kind === 'wave') add(x, Math.round(r * 0.2126 + gg * 0.7152 + b * 0.0722), 2.3, 3, 2.5); else if (parade) { add(x, r, 3.6, 0.9, 0.8); add(x + gw + 4, gg, 0.8, 3.3, 1.2); add(x + gw * 2 + 8, b, 1, 1.5, 3.9); } else { add(x, r, 3.4, 0.5, 0.5); add(x, gg, 0.5, 3.2, 0.5); add(x, b, 0.6, 0.9, 3.8); }
    }
    this.#put(g, im, L, T, w, hh);
  }
  #vector(g, W, H, got) {
    const R = Math.min(W, H) / 2 - 10, x0 = W / 2, y0 = H / 2, at = (r, gg, b, k = 1) => { const y = 0.2126 * r + 0.7152 * gg + 0.0722 * b, cb = (b - y) / 1.8556, cr = (r - y) / 1.5748; return [x0 + cb * 2 * R * k, y0 - cr * 2 * R * k]; };
    if (got) { const { data: q } = got, im = this.#image('vector', S, S), o = im.data; o.fill(0); const gain = 9000 / (q.length / 4) * 8; for (let i = 0; i < q.length; i += 4) { const r = q[i], gg = q[i + 1], b = q[i + 2], y = 0.2126 * r + 0.7152 * gg + 0.0722 * b, u = Math.round(127.5 + ((b - y) / 1.8556) * 1), v = Math.round(127.5 - ((r - y) / 1.5748) * 1), j = (v * S + u) * 4; const t = 60 + Math.max(r, gg, b) * 0.9; o[j] = Math.min(255, o[j] + (r + t) * gain * 0.02); o[j + 1] = Math.min(255, o[j + 1] + (gg + t) * gain * 0.02); o[j + 2] = Math.min(255, o[j + 2] + (b + t) * gain * 0.02); o[j + 3] = 255; } g.save(); g.beginPath(); g.arc(x0, y0, R + 4, 0, 7); g.clip(); this.#put(g, im, x0 - R, y0 - R, R * 2, R * 2); g.restore(); }
    g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 1; for (const k of [0.25, 0.5, 0.75, 1]) { g.beginPath(); g.arc(x0, y0, R * k, 0, 7); g.stroke(); } g.beginPath(); g.moveTo(x0 - R, y0); g.lineTo(x0 + R, y0); g.moveTo(x0, y0 - R); g.lineTo(x0, y0 + R); g.stroke();
    for (const [n, c, col] of [['R', [1, 0, 0], '#ff6a5c'], ['M', [1, 0, 1], '#e07be0'], ['B', [0, 0, 1], '#7c9bff'], ['C', [0, 1, 1], '#6fd6d6'], ['G', [0, 1, 0], '#6fd68f'], ['Y', [1, 1, 0], '#e8d24a']]) { const [x, y] = at(...c, 0.75); g.strokeStyle = col; g.strokeRect(x - 4, y - 4, 8, 8); const [tx, ty] = at(...c, 0.9); g.fillStyle = col; g.textAlign = 'center'; g.fillText(n, tx, ty); } g.textAlign = 'left';
    // 人の肌は、明るさがちがっても、だいたいこの線の上に集まる
    const [sx, sy] = at(0.87, 0.62, 0.48, 3.4); g.strokeStyle = 'rgba(255,200,160,.55)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(sx, sy); g.stroke(); g.setLineDash([]); if (H > 150) { g.fillStyle = 'rgba(255,200,160,.8)'; g.fillText('肌', sx - 12, sy - 7); }
  }
  #image(key, w, hh) { let x = this.#im.get(key); if (!x || x.im.width !== w || x.im.height !== hh) { const cv = document.createElement('canvas'); cv.width = w; cv.height = hh; x = { cv, im: new ImageData(w, hh) }; this.#im.set(key, x); } x.im.owner = x; return x.im; }
  #put(g, im, x, y, w, hh) { const { cv } = im.owner; cv.getContext('2d').putImageData(im, 0, 0); g.globalCompositeOperation = 'lighter'; g.imageSmoothingEnabled = true; g.drawImage(cv, x, y, w, hh); g.globalCompositeOperation = 'source-over'; }
}
