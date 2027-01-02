// 音の大きさのメーター（緑 → 黄 → 赤）。いちばん大きかった所に線をしばらく残す。

import { clamp, h } from './util.js';

const LOW = -60, toDb = (v) => 20 * Math.log10(Math.max(1e-5, v));
/** dB を高さ（0〜1）に。上のほうを広く使う */
export const levelY = (d) => clamp((d - LOW) / -LOW, 0, 1) ** 1.7;

export class Meter {
  #hold = [0, 0]; #at = [0, 0]; #now = [0, 0]; #clip = 0;
  constructor({ scale = true, wide = false } = {}) { this.scale = scale; this.cv = h('canvas', null); this.el = h('div', { class: 'meter' + (wide ? ' wide' : ''), 'aria-hidden': 'true', onclick: () => { this.#clip = 0; this.#hold = [0, 0]; } }, this.cv); new ResizeObserver(() => this.draw(null)).observe(this.el); }
  /** v … [左, 右]（0〜1）。鳴っていなければ null */
  draw(v) {
    const W = this.el.clientWidth, H = this.el.clientHeight, d = devicePixelRatio || 1, t = performance.now(), g = this.cv.getContext('2d');
    if (!W || !H) return;
    if (this.cv.width !== Math.round(W * d) || this.cv.height !== Math.round(H * d)) { this.cv.width = Math.round(W * d); this.cv.height = Math.round(H * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
    const lab = this.scale ? 20 : 0, top = 8, h2 = H - top - 4, bw = Math.max(3, (W - lab - 6) / 2), grad = g.createLinearGradient(0, top + h2, 0, top);
    for (const [k, c] of [[0, '#2f8f5b'], [levelY(-18), '#47c07b'], [levelY(-9), '#e8d24a'], [levelY(-3), '#ff8a3c'], [1, '#ff4b3e']]) grad.addColorStop(k, c);
    for (const i of [0, 1]) {
      const q = v ? v[i] : 0;
      this.#now[i] = Math.max(q, this.#now[i] * 0.86);
      if (q >= this.#hold[i] || t - this.#at[i] > 1400) { this.#hold[i] = Math.max(q, t - this.#at[i] > 1400 ? q : this.#hold[i]); this.#at[i] = t; }
      if (q > 1.0) this.#clip = t;
      const x = 2 + i * (bw + 2), y = levelY(toDb(this.#now[i])) * h2, p = levelY(toDb(this.#hold[i])) * h2;
      g.fillStyle = '#0c0e0d'; g.fillRect(x, top, bw, h2);
      g.fillStyle = grad; g.fillRect(x, top + h2 - y, bw, y);
      if (p > 1) g.fillRect(x, top + h2 - p - 1, bw, 2);
      g.fillStyle = this.#clip ? '#ff3b2f' : '#2b1210'; g.fillRect(x, 2, bw, 4);
    }
    if (this.scale) { g.font = '8.5px ui-monospace, Menlo, monospace'; g.fillStyle = '#7d8782'; g.textBaseline = 'middle'; for (const q of [0, -3, -6, -9, -12, -18, -24, -36, -48]) { const y = top + h2 - levelY(q) * h2; if (h2 < 110 && ![0, -6, -12, -24, -48].includes(q)) continue; g.fillText(String(q), W - lab + 3, clamp(y, top + 3, H - 5)); g.fillRect(W - lab - 1, y, 2, 1); } }
  }
  get quiet() { return this.#now[0] < 1e-4 && this.#now[1] < 1e-4; }
}

/** 鳴っている間と、針が落ちきるまでだけ、メーターを動かす。main … いつも見えている大きなメーター（なければ null） */
export function runMeters(A, main = null) {
  const { player } = A;
  let run = false, rest = 0;
  const reduce = (m) => { const g = {}; for (const x of [m?.gr, ...Object.values(m?.tracks || {}).map((t) => t?.gr)]) Object.assign(g, x); for (const el of document.querySelectorAll('[data-gr]')) el.lastChild.style.setProperty('--g', `${Math.min(100, -(g[el.dataset.gr] || 0) * 4)}%`); };
  const tick = () => { const m = player.meter; main?.draw(m ? m.master : null); A.tl.meters(m?.tracks); A.emit('meter', m); reduce(m); rest = player.playing ? 30 : rest - 1; if (player.playing || (main ? !main.quiet : rest > 0)) requestAnimationFrame(tick); else { run = false; A.tl.meters(null); A.emit('meter', null); } };
  player.on('state', () => { if (!run) { run = true; requestAnimationFrame(tick); } });
}
