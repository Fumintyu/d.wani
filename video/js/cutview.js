// 切れ目の前と後ろの絵を、並べて見せる窓。クリップの端を動かしている間と、切れ目を細かく直すとき（トリム）に出す。

import { showKey } from './keys.js';
import { btn, iconBtn, segment } from './ui.js';
import { h } from './util.js';

/** 切れ目の動かし方 */
export const TRIMS = [['trim', 'この端だけ'], ['ripple', '後ろも一緒に'], ['roll', '切れ目ごと']];

export class CutView {
  /** view … プレビューの枠。ここに重ねて出す */
  constructor(A, view) {
    const { player } = A, one = () => { const cv = h('canvas', null), name = h('span', null), time = h('b', null); return { cv, name, time, el: h('figure', null, cv, h('figcaption', null, name, time)) }; };
    Object.assign(this, { A, view, sides: [one(), one()] });
    player.twoTo = this.sides.map((x) => x.cv);
    const by = (d) => btn(null, `${d > 0 ? '+' : '−'}${Math.abs(d)}`, () => A.trimBy(d), { class: 'tiny', 'data-tip': `${Math.abs(d)}コマ${d > 0 ? '後ろ' : '前'}へ`, 'data-key': showKey(['', 'Ctrl+←', 'Ctrl+→', 'Ctrl+Shift+←', 'Ctrl+Shift+→'][{ '-1': 1, 1: 2, '-5': 3, 5: 4 }[d]]) });
    this.how = segment({ label: '動かし方', items: TRIMS, get: () => A.store.pick?.mode, set: (v) => A.store.choose({ ...A.store.pick, mode: v }) });
    this.acts = h('div', { class: 'two-a' }, by(-5), by(-1), this.how, by(1), by(5), iconBtn('play', '切れ目の前後を再生', () => A.playCut(), { class: 'box' }), btn('check', '終わる', () => A.store.select([]), { class: 'tiny' }));
    this.el = h('div', { class: 'two-up', hidden: true, onpointerdown: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() }, h('div', { class: 'two-p' }, this.sides.map((x) => x.el)), this.acts);
    view.append(this.el);
    player.on('two', () => this.sync());
    new ResizeObserver(() => { if (!this.el.hidden) this.fit(); }).observe(view);
  }
  sync() {
    const { A } = this, { two } = A.player, was = this.el.hidden, full = !!A.trimming && !A.phone;
    this.el.hidden = !two;
    if (!two) return;
    this.sides.forEach((x, i) => { x.name.textContent = two.names[i]; x.time.textContent = A.tc(two.f[i]); });
    if (this.acts.hidden !== !full) { this.acts.hidden = !full; this.fit(); } else if (was) this.fit();
    this.how.sync();
  }
  /** 2枚が、いちばん大きく入る大きさにする */
  fit() {
    const { A, view, sides } = this, { s, player } = A, W = view.clientWidth - 28, H = view.clientHeight - 50 - (this.acts.hidden ? 0 : 46), k = Math.min((W / 2) / s.w, H / s.h);
    if (!(k > 0)) return;
    const w = Math.max(40, Math.round(s.w * k)), t = Math.max(24, Math.round(s.h * k)), d = Math.min(devicePixelRatio || 1, Math.max(0.5, player.canvas.width / w));
    for (const { cv } of sides) { cv.style.width = `${w}px`; cv.style.height = `${t}px`; cv.width = Math.round(w * d); cv.height = Math.round(t * d); }
    player.redraw();
  }
}
