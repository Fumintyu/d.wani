// 自動処理の小窓。設定 → 計算（進みぐあいと中止）→ 結果、の順に中身を入れかえて使う。

import { supply } from './media.js';
import { btn, heading, openDialog, slider } from './ui.js';
import { clamp, h, makeCanvas, sleep, yieldToUI } from './util.js';

export class Stopped extends Error { constructor() { super('やめました'); this.name = 'Stopped'; } }

/** 小窓の中の1行 */
export const line = (name, ...kids) => h('div', { class: 'fr' }, h('span', { class: 'fr-n' }, name), h('div', { class: 'fr-c' }, kids.filter(Boolean)));

/** つまみの1行。右に、いまの値を出す。text(値) は表示する文字 */
export function knob(name, { min, max, step = 1, get, set, text }, ...more) {
  const v = h('span', { class: 'au-v' });
  v.sync = () => { v.textContent = text(get()); };
  return line(name, slider({ label: name, min, max, step, get, set: (x) => { set(x); v.sync(); } }), v, ...more);
}

export class Job {
  #stop = new AbortController(); #bar = null;
  constructor(A, title, { className = 'auto', onclose } = {}) {
    this.A = A;
    A.player.pause();
    this.box = h('div', { class: 'dialog-b' });
    this.d = openDialog([heading(title, () => this.d), this.box], { title, className, onclose: () => { this.gone = true; this.#stop.abort(); onclose?.(); } });
    this.d.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && this.go && !e.target.closest('input[type=text],textarea,button,select,.num')) { e.preventDefault(); this.go(); } });
  }
  get signal() { return this.#stop.signal; }
  close() { if (!this.gone) this.d.close(); }
  fill(...kids) { const l = kids.flat().filter(Boolean); this.#bar = null; this.go = l.find((x) => x.start)?.start || null; this.box.replaceChildren(...l); this.sync(); return this; }
  sync() { for (const el of this.box.querySelectorAll('*')) el.sync?.(); }
  /** 下のボタン。left には、左に寄せて置くもの */
  foot(text, run, { icon = null, left = null, cancel = 'やめる' } = {}) { this.ok = btn(icon, text, () => this.go?.(), { class: 'go' }); const el = h('div', { class: 'dialog-row' }, left && h('span', { class: 'fl' }, left), btn(null, cancel, () => this.close()), this.ok); el.start = () => { if (!this.ok.disabled && run() !== false) this.close(); }; return el; }

  /** 時間のかかる計算をする。fn には tick(進みぐあい, 文字) を渡す。やめたときや失敗したときは null */
  async run(text, fn, { view = null, stop = '中止する', keep = false } = {}) {
    const num = h('b', null, ''), rem = h('span', null, text), bar = h('i', null), box = h('div', { class: 'ex-bar', role: 'progressbar', 'aria-label': '進みぐあい', 'aria-valuemin': 0, 'aria-valuemax': 100 }, bar);
    let half = false, last = 0, began = performance.now(), from = 0;
    this.#bar = box;
    this.box.replaceChildren(...[view && h('div', { class: 'ex-view small' }, view), box, h('p', { class: 'ex-num' }, num, rem), h('div', { class: 'dialog-row' }, btn(null, stop, () => { if (keep) half = true; else this.close(); }))].filter(Boolean));
    this.go = null;
    const tick = async (k, t) => {
      if (this.gone) throw new Stopped();
      const now = performance.now();
      if (now - last > 90 || k >= 1) {
        last = now; k = clamp(k, 0, 1);
        if (k < from) { began = now; }
        from = k;
        bar.style.width = k * 100 + '%'; num.textContent = Math.floor(k * 100) + '%'; box.setAttribute('aria-valuenow', Math.floor(k * 100));
        const left = k > 0.03 ? ((now - began) / k) * (1 - k) / 1000 : 0;
        rem.textContent = t || (left > 4 ? `${text}（あと およそ${left > 90 ? Math.round(left / 60) + '分' : Math.ceil(left) + '秒'}）` : text);
        await yieldToUI();
        if (this.gone) throw new Stopped();
      }
      return half; // keep のときは、ここまでの分を使って終わる合図
    };
    try { const r = await fn(tick); return this.gone ? null : r ?? null; } catch (e) {
      if (e instanceof Stopped || this.gone) return null;
      console.error(e);
      this.fill(h('p', { class: 'note bad' }, 'うまく調べられませんでした。'), h('p', { class: 'note' }, e?.message || String(e)), h('div', { class: 'dialog-row' }, btn(null, '閉じる', () => this.close(), { class: 'go' })));
      return null;
    }
  }
}

/** 素材の音の大きさの表ができるまで待つ */
export async function heard(A, list, tick) {
  const all = [...new Set(list)].filter((m) => m?.hasAudio), total = all.reduce((a, m) => a + m.duration, 0) || 1, got = () => all.reduce((a, m) => a + Math.min(m.duration, m.peaks?.done || 0), 0);
  let last = -1, since = performance.now();
  while (got() < total - 0.05 * all.length) {
    const now = got();
    if (now !== last) { last = now; since = performance.now(); } else if (performance.now() - since > 20000) break; // 途中で読めなくなった素材は、そこまでで使う
    await tick(now / total, '音を調べています…');
    await sleep(80);
  }
}

/** 素材 m の times（秒）の順に、縮めた絵を1枚ずつ渡す。{ i, data（RGBA）, w, h, canvas } */
export async function* looks(m, times, side) {
  const src = m.proxy && Math.max(m.proxy.w, m.proxy.h) >= side ? m.proxy : m, k = Math.min(1, side / Math.max(m.w, m.h)), w = Math.max(2, Math.round(m.w * k)), h2 = Math.max(2, Math.round(m.h * k)), cv = makeCanvas(w, h2), x = cv.getContext('2d', { willReadFrequently: true });
  let i = 0;
  x.imageSmoothingQuality = 'medium';
  for await (const f of supply(src, Math.max(w, h2), times.map((t) => src.stamp(t)), { pool: 2 })) {
    if (f) { x.clearRect(0, 0, w, h2); x.drawImage(f.canvas, 0, 0, w, h2); }
    yield { i, data: x.getImageData(0, 0, w, h2).data, w, h: h2, canvas: cv, none: !f };
    i++;
  }
}

/** 画面の点の細かさに合わせた、描くための板 */
export function board(height, draw) {
  const cv = h('canvas', { class: 'au-graph', style: { height: height + 'px' } });
  cv.sync = () => { const w = cv.clientWidth, r = Math.min(3, devicePixelRatio || 1); if (!w) return; cv.width = Math.round(w * r); cv.height = Math.round(height * r); const x = cv.getContext('2d'); x.scale(r, r); draw(x, w, height); };
  new ResizeObserver(() => cv.sync()).observe(cv);
  return cv;
}
