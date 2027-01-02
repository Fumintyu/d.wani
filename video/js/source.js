// 素材ビューアー。素材をひとつだけ映して、使う範囲（イン・アウト）を決めてからタイムラインに置く。

import { showKey } from './keys.js';
import { clipsFrom, createSeq, seqOf } from './model.js';
import { Monitor } from './monitor.js';
import { Player } from './player.js';
import { prefs } from './store.js';
import { exact, nearestFps } from './time.js';
import { clamp, h } from './util.js';
import { iconBtn, toast } from './ui.js';

export class Source extends Monitor {
  media = null; ref = null;
  /** 開いている素材の、一覧での1件（一部を登録したものなら、その1件） */
  get asset() { const { A, media, ref } = this; return media && (A.p.assets.find((a) => a.id === ref?.asset) || A.store.assetOf(media.id)); }
  constructor(A) {
    const src = { p: null, s: null, media: A.store.medias.get.bind(A.store.medias) };
    super(A, 'source', new Player(h('canvas', null), src));
    this.src = src;
    this.player.setVolume(prefs.volume);
    this.player.scrubSound = prefs.scrub;
    this.wave = h('canvas', { class: 'src-wave' });
    this.head = h('div', { class: 'src-head' }, h('b', null, ''), h('span', null, ''));
    this.none = h('div', { class: 'void' }, h('p', null, A.phone ? '素材の一覧で選ぶと、ここに出ます' : '素材の一覧でダブルクリックすると、ここに出ます'), h('small', null, '使う範囲を決めてから、タイムラインに置けます'));
    this.stage.append(this.wave);
    this.view.append(this.head, this.none);
    const c = (ic, label, run, cls = '', key = '') => iconBtn(ic, label, run, { class: cls, 'data-hint': key || null, 'data-key': key && showKey(A.keys?.keysOf(key)[0]) });
    const pull = (ic, label, part) => { const b = iconBtn(ic, label, () => this.place(prefs.magnet ? 'insert' : 'over', part), { class: 'w2' }); b.addEventListener('pointerdown', (e) => this.#carry(e, part)); return b; };
    this.bar.append(h('div', { class: 'mon-l' }, this.time, this.zoomB), h('div', { class: 'mon-c' }, c('markIn', 'インをマーク', () => this.mark('in'), '', 'in'), c('markOut', 'アウトをマーク', () => this.mark('out'), '', 'out'), c('goIn', 'インへ移動', () => this.goMark('in'), 'w3'), c('prevF', '1コマ戻る', () => this.step(-1), 'w1'), this.play, c('nextF', '1コマ進む', () => this.step(1), 'w1'), c('goOut', 'アウトへ移動', () => this.goMark('out'), 'w3'), c('insert', '差しこむ（後ろをずらす）', () => this.place('insert'), 'big', 'insert'), c('overwrite', '上書きで置く', () => this.place('over'), 'big', 'overwrite'), pull('film', '映像だけ使う（ドラッグもできます）', 'v'), pull('volume', '音だけ使う（ドラッグもできます）', 'a')), h('div', { class: 'mon-r' }, this.total));
    this.view.addEventListener('pointerdown', (e) => { A.setFocus('source'); if (this.seq && e.button === 0 && A.tool !== 'h') this.#carry(e, null); });
    this.view.addEventListener('dblclick', () => this.toggle());
    this.scrub.addEventListener('pointerdown', () => A.setFocus('source'), true);
    this.bar.addEventListener('pointerdown', () => A.setFocus('source'), true);
    this.onfit = () => this.#wave();
    A.store.on('load', () => this.open(null));
    A.store.on('media', (m) => { if (!m || m === this.media) { this.#wave(); this.player.changed(); } });
    A.store.on('change', () => { if (this.ref?.seq) { this.src.p = A.p; this.src.s = seqOf(A.p, this.ref.seq); if (!this.src.s) this.open(null); else this.player.changed(); } else if (this.media && !A.p.assets.some((a) => a.media === this.media.id)) this.open(null); else this.#marks(); });
    A.store.on('prefs', () => { this.sync(); this.player.setVolume(prefs.volume); this.player.scrubSound = prefs.scrub; });
    this.open(null);
  }
  show() { this.fit(); this.sync(); }

  /** ref … { media, asset } か { seq }。at はその素材の中での時刻（秒） */
  open(ref, { at = null, from = null, to = null } = {}) {
    const { A, src, player } = this;
    player.pause();
    this.ref = ref;
    this.media = ref?.media ? A.store.medias.get(ref.media) : null;
    if (ref?.media && !this.media) { toast('この素材のファイルが見つかりません。', { bad: true }); ref = this.ref = null; }
    if (ref?.seq) { src.p = A.p; src.s = seqOf(A.p, ref.seq); } else if (this.media) {
      const m = this.media, fps = m.kind === 'video' ? nearestFps(m.fps) || 30 : 30, s = createSeq({ name: m.name, w: Math.max(2, m.w || 1280), h: Math.max(2, m.h || 720), fps, v: 1, a: 1 }), l = clipsFrom(m, fps);
      for (const c of l) { if (m.kind === 'image') c.n = Math.round(exact(fps) * prefs.still); s.tracks.find((t) => t.type === (c.kind === 'audio' ? 'a' : 'v')).clips.push(c); }
      const a = this.asset; s.in = a?.in ?? null; s.out = a?.out ?? null; if (a?.sub) { s.name = a.name; if (at === null && from === null && s.in !== null) at = s.in / exact(fps); }
      if (from !== null) { s.in = Math.round(from * exact(fps)); s.out = Math.round(to * exact(fps)); }
      src.p = { v: 2, assets: [], bins: [], luts: [], fonts: [], seqs: [s], cur: s.id }; src.s = s;
    } else src.p = src.s = null;
    this.none.hidden = !!src.s;
    this.stage.hidden = !src.s;
    this.head.hidden = !src.s;
    this.head.firstChild.textContent = src.s?.name || '';
    this.head.lastChild.textContent = this.media ? (this.media.kind === 'audio' ? '音声' : `${this.media.w}×${this.media.h}`) : src.s ? 'シーケンス' : '';
    for (const b of (this.btns ||= [...this.bar.querySelectorAll('button')])) b.disabled = !src.s;
    player.forget?.();
    if (src.s) { player.reset(0); this.fit(); if (at !== null) player.seek(Math.round(at * exact(src.s.fps))); }
    this.#wave();
    this.sync();
    A.emit('sourced', ref);
  }
  /** 元に戻す・やり直しで変わった範囲を映す */
  #marks() { const a = this.asset, { s } = this.src; if (!a || !s) return; if (s.in !== (a.in ?? null) || s.out !== (a.out ?? null)) { s.in = a.in ?? null; s.out = a.out ?? null; this.sync(); } }

  mark(side, f = side === 'out' ? this.f + 1 : this.f) {
    const { s } = this.src;
    if (!s) return;
    if (side === 'out') f = clamp(f, 1, Math.max(1, this.len));
    let a = side === 'in' ? f : s.in, b = side === 'out' ? f : s.out;
    if (a !== null && b !== null && a >= b) { if (side === 'in') b = null; else a = null; }
    this.#set(a, b);
  }
  clear() { this.#set(null, null); }
  #set(a, b) {
    const { s } = this.src;
    if (this.ref.seq) { this.A.edit('イン・アウト', (q, p) => { const x = seqOf(p, this.ref.seq); x.in = a; x.out = b; }, { tag: 'srcm' }); return; }
    s.in = a; s.out = b;
    const id = this.asset?.id;
    this.A.edit('素材のイン・アウト', (q, p) => { const x = p.assets.find((y) => y.id === id); if (x) { x.in = a; x.out = b; } }, { tag: 'srcm' });
    this.sync();
  }
  /** いまの範囲を、タイムラインに置ける形にする */
  item(part = null) {
    const { s } = this.src;
    if (!s) return null;
    const fps = exact(s.fps), a = s.in ?? 0, b = Math.min(s.out ?? this.len, this.len);
    if (this.ref.seq) return { seq: this.ref.seq, from: a / fps, to: b / fps, part };
    const still = this.media.kind === 'image';
    return { media: this.media.id, asset: this.asset?.id, part, ...(still ? {} : { from: a / fps, to: b >= this.len ? this.media.duration : b / fps }) };
  }
  place(mode, part = null) { const x = this.item(part); if (!x) { toast('先に、素材の一覧から素材を開いてください。'); return; } const { A } = this, r = A.range(); A.put([x], { f: A.s.in !== null ? r.from : null, mode }); A.setFocus('timeline'); }
  #carry(e, part) { const x = this.item(part); if (x) this.A.carry(e, { kind: this.ref.seq ? 'seq' : 'media', items: [x], name: this.src.s.name }, { img: this.media?.thumbAt(this.f / exact(this.src.s.fps))?.toDataURL?.('image/jpeg', 0.6) }); }

  /** 音だけの素材は、波形を見せる */
  #wave() {
    const { media: m, wave: cv, stage } = this, on = m?.kind === 'audio';
    cv.hidden = !on;
    if (!on || !m.peaks) return;
    const W = stage.clientWidth, H = stage.clientHeight, d = devicePixelRatio || 1;
    if (!W) return;
    cv.width = W * d; cv.height = H * d;
    const g = cv.getContext('2d'); g.scale(d, d); g.fillStyle = '#101211'; g.fillRect(0, 0, W, H);
    const chs = m.info.ch > 1 ? 2 : 1;
    for (let c = 0; c < chs; c++) { const y = (H * (c + 0.5)) / chs, k = (H / chs / 2) * 0.86; g.fillStyle = '#3d8f65'; for (let x = 0; x < W; x++) { const v = Math.max(0.006, m.peaks.max(c, (x / W) * m.duration, ((x + 1) / W) * m.duration)); g.fillRect(x, y - v * k, 1, v * k * 2); } }
  }
}
