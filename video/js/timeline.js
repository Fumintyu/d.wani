// タイムライン。部品の並びと長さを見せ、指やマウスで動かせるようにする。
//
// 2つの見せ方がある。
//  center = true（スマホ）  … 再生位置の線は真ん中に固定。指で流すと、その分だけ時間が進む
//  center = false（PC）     … 線のほうが動く。目盛りや何もないところを押すと、そこへ移動する

import { icon } from './icons.js';
import { PEAKS } from './media.js';
import {
  entryOf, find, freeLane, hasSource, lenOf, moveClip, packLanes, roomOf, srcTime, trimEnd, trimStart, withFollowers,
} from './project.js';
import { clamp, fmtSpan, fmtTime, h, makeCanvas, rafOnce } from './util.js';

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
const SIZES = {
  phone: { ruler: 24, main: 58, item: 34, audio: 38, gap: 7 },
  wide: { ruler: 26, main: 68, item: 34, audio: 44, gap: 8 },
};
const ROW_GAP = 4;
const PPS_MAX = 480; // 1秒あたりの最大の画素数
const CHUNK = 256; // 小さな絵は、この幅ごとに区切って描き直す
const SNAP = 9; // この画素数まで近づいたら吸いつく
const MOSAIC_NAME = { mosaic: 'モザイク', blur: 'ぼかし', fill: '黒ぬり' };

export class Timeline {
  pps = 60;
  center = false;
  pad = 20;
  vw = 0;
  #parts = new Map(); #cuts = new Map();
  #drag = false; #mute = false; #byScroll = false; #expect = -1; #headX = 0; #pinch = null;

  /** actions … { addClips, addOverlay, addAudio, editText, menu, toast } 画面全体に関わる操作 */
  constructor(root, store, player, actions) {
    Object.assign(this, { root, store, player, actions });
    this.rulerPic = h('canvas', null);
    this.ruler = h('div', { class: 'tl-ruler' }, this.rulerPic);
    this.hintItem = h('button', { type: 'button', class: 'tl-hint', onclick: () => actions.addOverlay() }, h('span', null, '＋ 文字やスタンプを重ねる'));
    this.hintAudio = h('button', { type: 'button', class: 'tl-hint audio', onclick: () => actions.addAudio() }, h('span', null, '＋ 音楽を入れる'));
    this.add = h('button', { type: 'button', class: 'tl-add', 'aria-label': '動画・写真を最後に追加', title: '動画・写真を最後に追加', html: icon('plus'), onclick: () => actions.addClips() });
    this.over = h('div', { class: 'tl-over', title: 'ここから先は、動画が終わっているので入りません' });
    this.grips = ['l', 'r'].map((side) => h('div', { class: 'grip ' + side, 'data-side': side }, h('i', null)));
    this.snap = h('div', { class: 'tl-snap', hidden: true });
    this.head = h('div', { class: 'tl-head' }, h('i', null));
    this.tracks = h('div', { class: 'tl-tracks' }, this.hintItem, this.hintAudio, this.over, this.add, this.grips);
    this.body = h('div', { class: 'tl-body' }, this.ruler, this.tracks, this.snap, this.head);
    this.scroll = h('div', { class: 'tl-scroll' }, this.body);
    this.tip = h('div', { class: 'tl-tip', hidden: true });
    root.append(this.scroll, this.tip);

    this.refresh = rafOnce(() => this.render());
    this.#paintSoon = rafOnce(() => this.#paint());
    store.on('change', () => this.refresh());
    store.on('select', () => { this.refresh(); this.#reveal = !!store.sel; });
    store.on('media', () => this.#paintSoon());
    store.on('load', () => { for (const q of [this.#parts, this.#cuts]) { for (const x of q.values()) (x.el || x).remove(); q.clear(); } });
    player.on('time', () => this.follow());
    this.#listen();
    new ResizeObserver(() => this.measure()).observe(this.scroll);
  }
  #paintSoon;
  #reveal = false; // 次に並べたとき、選んだ部品が見えるところまで縦に動かす

  get size() { return this.center ? SIZES.phone : SIZES.wide; }
  /** 時刻 → タイムラインの中の横位置 */
  x(t) { return this.pad + t * this.pps; }
  /** 画面上の横位置 → 時刻 */
  timeAt(clientX) { return (this.#inner(clientX) - this.pad) / this.pps; }
  #inner(clientX) { return clientX - this.scroll.getBoundingClientRect().left + this.scroll.scrollLeft; }

  setCenter(on) {
    if (this.center === on) return;
    this.center = on;
    if (on) this.head.style.left = '';
    this.root.classList.toggle('center', on);
    this.measure(true);
  }

  measure(force = false) {
    const w = this.scroll.clientWidth;
    if (!w || (w === this.vw && !force)) return;
    this.vw = w;
    this.pad = this.center ? w / 2 : 20;
    this.render();
    this.follow();
  }

  // ---- 拡大・縮小 ----

  #ppsMin() { return Math.min(12, (this.vw * 0.5) / Math.max(1, this.player.duration)); }

  /** 全体がちょうど収まる大きさにする */
  fit(max = 120) {
    const room = this.vw - (this.center ? 90 : this.pad + 90);
    this.pps = clamp(room / Math.max(1, this.player.duration), this.#ppsMin(), max);
    this.render();
    this.#scrollTo(this.center ? this.player.time * this.pps : 0);
    this.follow();
  }

  /** k 倍に拡大する。clientX の位置（省略時は再生位置）が動かないようにする */
  zoom(k, clientX = null) {
    const r = this.scroll.getBoundingClientRect();
    let at = this.center ? this.vw / 2 : clientX === null ? this.x(this.player.time) - this.scroll.scrollLeft : clientX - r.left;
    if (at < 0 || at > this.vw) at = this.vw / 2;
    const t = this.center ? this.player.time : this.timeAt(r.left + at);
    const pps = clamp(this.pps * k, this.#ppsMin(), PPS_MAX);
    if (pps === this.pps) return;
    this.pps = pps;
    this.render();
    this.#scrollTo(this.x(t) - at);
    this.follow();
  }

  // ---- 再生位置 ----

  #scrollTo(x) { this.#expect = Math.max(0, x); this.scroll.scrollLeft = x; }

  /** 再生位置に合わせて、線または中身を動かす */
  follow() {
    const t = this.player.time;
    if (this.center) {
      if (!this.#byScroll && !this.#drag) this.#scrollTo(t * this.pps);
      return;
    }
    const x = this.x(t), left = this.scroll.scrollLeft;
    const seen = (v) => v >= left && v <= left + this.vw - 24;
    const was = seen(this.#headX);
    this.#headX = x;
    this.head.style.left = x + 'px';
    if (this.#drag || seen(x)) return;
    if (!this.player.playing || was) this.scroll.scrollLeft = x < left ? x - 80 : this.player.playing ? x - 60 : x - this.vw + 90;
  }

  // ---- 並べる ----

  render() {
    const { p, lay } = this.store;
    if (!p || !this.vw) return;
    const S = this.size, sel = this.store.picked;
    const rows = (list) => Math.max(1, ...list.map((o) => o.lane + 1));
    const y = (this.y = { main: S.gap });
    y.item = y.main + S.main + S.gap;
    y.audio = y.item + rows(p.items) * (S.item + ROW_GAP) - ROW_GAP + S.gap;
    const tall = y.audio + rows(p.audio) * (S.audio + ROW_GAP) - ROW_GAP + S.gap;
    this.root.style.setProperty('--ruler', S.ruler + 'px');
    this.tracks.style.height = tall + 'px';

    // 動画の終わりより長くはみ出した音楽や文字も、触れるように見せる
    const last = Math.max(lay.duration, ...[...lay.items, ...lay.audio].map((e) => e.end));
    const wide = this.center ? this.vw + lay.duration * this.pps : Math.max(this.vw, this.x(last) + 120);
    if (!this.#drag || wide > this.body.offsetWidth) this.body.style.width = wide + 'px';

    const alive = new Set();
    const put = (e, row, top, tallness) => {
      const { o } = e;
      alive.add(o.id);
      let part = this.#parts.get(o.id);
      if (!part) this.#parts.set(o.id, (part = this.#make(o, row)));
      const a = e.start + e.xIn / 2, b = e.end - e.xOut / 2;
      Object.assign(part, { e, t0: a, x: this.x(a) + 1, w: Math.max(3, (b - a) * this.pps - 2), h: tallness });
      const { el } = part, { style } = el;
      style.left = part.x + 'px';
      style.top = top + 'px';
      style.width = part.w + 'px';
      style.height = tallness + 'px';
      const on = !!sel && !sel.cut && sel.o.id === o.id;
      el.classList.toggle('sel', on);
      el.setAttribute('aria-pressed', String(on));
      this.#label(part, on);
    };
    for (const e of lay.clips) put(e, 'main', y.main, S.main);
    for (const e of lay.items) put(e, 'item', y.item + e.o.lane * (S.item + ROW_GAP), S.item);
    for (const e of lay.audio) put(e, 'audio', y.audio + e.o.lane * (S.audio + ROW_GAP), S.audio);
    for (const [id, part] of this.#parts) if (!alive.has(id)) { part.el.remove(); this.#parts.delete(id); }

    this.#joints(lay, sel);
    this.#frame(sel);
    if (this.#reveal && !this.#drag) { this.#reveal = false; this.#showRow(sel, S.ruler); }

    const band = (el, show, top, height) => {
      el.hidden = !show;
      if (show) Object.assign(el.style, { left: this.x(0) + 'px', width: Math.max(230, lay.duration * this.pps) + 'px', top: top + 'px', height: height + 'px' });
    };
    band(this.hintItem, lay.clips.length && !p.items.length, y.item, S.item);
    band(this.hintAudio, lay.clips.length && !p.audio.length, y.audio, S.audio);
    Object.assign(this.add.style, { left: this.x(lay.duration) + (lay.clips.length ? 8 : 0) + 'px', top: y.main + 'px', height: S.main + 'px' });
    this.add.classList.toggle('big', !lay.clips.length);
    this.over.hidden = !(lay.clips.length && last > lay.duration + 1e-6);
    Object.assign(this.over.style, { left: this.x(lay.duration) + 'px', width: (last - lay.duration) * this.pps + 2 + 'px', top: y.item - 2 + 'px', height: tall - y.item + 'px' });
    this.#paint();
  }

  /** 段が多くて隠れているときに、選んだ部品の段まで縦に動かす */
  #showRow(sel, ruler) {
    const part = sel && this.#parts.get(sel.o.id), { scroll } = this;
    if (!part || !scroll.clientHeight) return;
    const top = part.el.offsetTop, low = top + part.h + ruler + 8 - scroll.clientHeight;
    const to = scroll.scrollTop > top - 6 ? top - 6 : scroll.scrollTop < low ? low : scroll.scrollTop;
    if (Math.abs(to - scroll.scrollTop) > 1) scroll.scrollTo({ top: to, behavior: 'smooth' });
  }

  #make(o, row) {
    const pic = h('canvas', null), label = h('span', { class: 'part-label' });
    const el = h('div', { class: `part ${row} k-${o.kind}`, 'data-id': o.id, role: 'button', tabindex: 0 }, pic, label);
    this.tracks.append(el);
    return { el, pic, label, row, key: '', sig: '' };
  }

  /** 部品の上に出す名前や印 */
  #label(part, on) {
    const { e, row, el } = part, { o } = e, m = o.media && this.store.mediaOf(o.media);
    const lost = !!o.media && !m;
    const len = fmtSpan(lenOf(o));
    const name = o.kind === 'text' ? o.text.replace(/\s+/g, ' ') || '（文字なし）' : o.kind === 'mosaic' ? MOSAIC_NAME[o.style] : o.kind === 'color' ? '無地' : m?.name || '素材が見つかりません';
    const marks = [];
    if (row === 'main' && on) marks.push(len);
    if (o.speed !== 1) marks.push(`${Math.round(o.speed * 100) / 100}倍`);
    const silent = hasSource(o) && m?.hasAudio && (o.mute || o.vol === 0);
    const sig = [name, marks.join(), silent, lost, o.color, len].join('|');
    if (part.sig === sig) return;
    part.sig = sig;
    const ic = row === 'item' ? { text: o.emoji ? null : 'text', mosaic: 'mosaic', image: 'image', video: 'film' }[o.kind] : row === 'audio' ? 'music' : null;
    part.label.innerHTML = (ic ? icon(ic) : '') + (silent ? icon('mute') : '');
    if (row !== 'main' || lost) part.label.append(h('b', null, name));
    for (const t of marks) part.label.append(h('em', null, t));
    el.classList.toggle('lost', lost);
    if (o.kind === 'color') el.style.background = o.color;
    const kind = { main: '本編', item: '重ねたもの', audio: '音' }[row];
    el.setAttribute('aria-label', `${kind}：${name}、長さ${len}`);
    el.title = `${name}（${len}）`;
  }

  /** クリップのつなぎ目に、切り替え効果のボタンを置く */
  #joints(lay, sel) {
    const alive = new Set(), S = this.size;
    for (const e of lay.clips.slice(0, -1)) {
      const { id, trans } = e.o;
      const a = this.#parts.get(id), b = this.#parts.get(lay.clips[e.i + 1].o.id);
      if (Math.min(a.w, b.w) < 30) continue;
      alive.add(id);
      let el = this.#cuts.get(id);
      if (!el) {
        el = h('button', { type: 'button', class: 'cut', 'data-cut': id, html: icon('trans') });
        this.#cuts.set(id, el);
        this.tracks.append(el);
      }
      el.style.left = a.x + a.w + 1 + 'px';
      el.style.top = this.y.main + S.main / 2 + 'px';
      el.classList.toggle('on', !!trans);
      el.classList.toggle('sel', !!sel?.cut && sel.o.id === id);
      el.hidden = !!sel && !sel.cut && [id, lay.clips[e.i + 1].o.id].includes(sel.o.id); // 長さを変えるつまみと重なるので隠す
      const name = `${e.i + 1}番目と${e.i + 2}番目の間の切り替え${trans ? '（設定ずみ）' : ''}`;
      el.setAttribute('aria-label', name);
      el.title = name;
    }
    for (const [id, el] of this.#cuts) if (!alive.has(id)) { el.remove(); this.#cuts.delete(id); }
  }

  /** 選んだ部品の両端に、長さを変えるつまみを出す */
  #frame(sel) {
    const part = sel && !sel.cut && this.#parts.get(sel.o.id);
    for (const g of this.grips) {
      g.hidden = !part;
      if (!part) continue;
      g.style.top = part.el.style.top;
      g.style.height = part.h + 'px';
      g.style.left = (g.dataset.side === 'l' ? part.x : part.x + part.w) + 'px';
    }
  }

  // ---- 絵を描く（見えている範囲だけ） ----

  #paint() {
    const { lay } = this.store;
    if (!lay || !this.vw) return;
    const from = this.scroll.scrollLeft - CHUNK, to = this.scroll.scrollLeft + this.vw + CHUNK;
    this.#paintRuler(from, to);
    for (const part of this.#parts.values()) {
      const { o } = part.e, m = o.media && this.store.mediaOf(o.media);
      if (!m) continue;
      const a = clamp(Math.floor((from - part.x) / CHUNK) * CHUNK, 0, part.w), b = clamp(Math.ceil((to - part.x) / CHUNK) * CHUNK, 0, part.w);
      if (b - a < 1) continue;
      const key = [a, b, part.h, this.pps, part.t0 - part.e.start, o.in, o.speed, o.vol, o.mute, o.media, m.rev].join();
      if (key === part.key) continue;
      part.key = key;
      const c = this.#canvas(part.pic, a, b - a, part.h);
      c.translate(-a, 0);
      if (part.row !== 'audio') this.#film(c, part, m, a, b);
      if (m.hasAudio && m.peaks) this.#wave(c, part, m, a, b);
    }
  }

  #canvas(el, x, w, height) {
    const k = Math.min(window.devicePixelRatio || 1, 2);
    el.width = Math.round(w * k);
    el.height = Math.round(height * k);
    Object.assign(el.style, { left: x + 'px', width: w + 'px', height: height + 'px' });
    const c = el.getContext('2d');
    c.setTransform(k, 0, 0, k, 0, 0);
    return c;
  }

  #film(c, part, m, a, b) {
    const { e, h: tall } = part, w = Math.max(18, (tall * m.w) / m.h);
    for (let i = Math.floor(a / w); i * w < b; i++) {
      const u = part.t0 - e.start + clamp((i + 0.5) * w, 0, part.w) / this.pps;
      const img = m.thumbAt(srcTime(e.o, u));
      if (img) c.drawImage(img, i * w, 0, w + 0.5, tall);
    }
  }

  #wave(c, part, m, a, b) {
    const { e, h: tall, row } = part, { o } = e, low = row !== 'audio';
    const room = low ? Math.min(20, tall * 0.5) : tall - 12, base = low ? tall - 1 : tall / 2 + 3;
    if (low) {
      const g = c.createLinearGradient(0, tall - room - 6, 0, tall);
      g.addColorStop(0, 'rgba(10,18,14,0)');
      g.addColorStop(1, 'rgba(10,18,14,.72)');
      c.fillStyle = g;
      c.fillRect(a, tall - room - 6, b - a, room + 6);
    }
    c.fillStyle = low ? 'rgba(255,253,242,.82)' : 'rgba(255,253,242,.72)';
    const vol = o.mute ? 0 : Math.min(o.vol, 1.5), step = 3;
    const at = (px) => srcTime(o, part.t0 - e.start + px / this.pps) * PEAKS;
    for (let x = Math.floor(a / step) * step; x < b; x += step) {
      let top = 0;
      for (let i = Math.floor(at(x)), n = Math.floor(at(x + step)); i <= n; i++) if (m.peaks[i] > top) top = m.peaks[i];
      const v = Math.max(1, Math.min(1, (top / 255) ** 0.7 * vol) * room);
      c.fillRect(x, low ? base - v : base - v / 2, 2, v);
    }
  }

  #paintRuler(from, to) {
    const S = this.size, tall = S.ruler;
    const a = Math.max(0, Math.floor(from / CHUNK) * CHUNK), b = Math.min(this.body.offsetWidth, Math.ceil(to / CHUNK) * CHUNK);
    const key = [a, b, this.pps, this.pad, tall].join();
    if (key === this.rulerKey || b <= a) return;
    this.rulerKey = key;
    const c = this.#canvas(this.rulerPic, a, b - a, tall);
    c.translate(-a, 0);
    const css = getComputedStyle(this.root);
    c.font = `500 11px ${css.fontFamily}`;
    c.fillStyle = css.getPropertyValue('--sub');
    c.textBaseline = 'middle';
    const big = STEPS.find((s) => s * this.pps >= 64) || STEPS.at(-1);
    const split = { 15: 3, 30: 3, 60: 6 }[big] || 5, small = (big * this.pps) / split >= 7 ? split : 1;
    for (let i = Math.max(0, Math.floor((a - this.pad) / this.pps / big)); this.x(i * big) < b; i++) {
      const x = this.x(i * big);
      c.globalAlpha = 1;
      c.fillText(fmtTime(i * big, big < 1 ? 1 : 0), x + (i ? 5 : 12), tall / 2);
      c.globalAlpha = 0.55;
      c.fillRect(x, tall - 11, 1, 11);
      for (let k = 1; k < small; k++) c.fillRect(x + (k * big * this.pps) / small, tall - 5, 1, 5);
    }
  }

  // ---- 操作を受け取る ----

  #listen() {
    const { scroll, tracks } = this;
    scroll.addEventListener('scroll', () => {
      this.#paintSoon();
      if (!this.center || this.#drag || this.#pinch || Math.abs(scroll.scrollLeft - this.#expect) < 1.5) return;
      this.#expect = -1;
      this.#byScroll = true;
      this.player.seek(scroll.scrollLeft / this.pps);
      this.#byScroll = false;
    }, { passive: true });

    scroll.addEventListener('pointerdown', (ev) => {
      this.#mute = false;
      if (this.center && this.player.playing) this.player.pause();
      const grip = ev.target.closest('.grip'), part = ev.target.closest('.part');
      if (grip) { if (ev.button === 0) { ev.preventDefault(); this.#trim(ev, grip.dataset.side); } return; }
      if (part) {
        if (ev.pointerType !== 'mouse') this.#hold(ev, part.dataset.id);
        else if (ev.button === 0) this.#press(ev, part.dataset.id);
        return;
      }
      // PC：目盛り・線・何もないところは、押したまま動かして場面を探せる
      const r = scroll.getBoundingClientRect(); // スクロールバーの上では何もしない
      if (!this.center && ev.button === 0 && !ev.target.closest('button') && ev.clientY < r.top + scroll.clientHeight && ev.clientX < r.left + scroll.clientWidth) {
        if (ev.pointerType !== 'mouse' && !ev.target.closest('.tl-ruler, .tl-head')) return;
        if (!ev.target.closest('.tl-ruler, .tl-head')) this.store.select(null);
        ev.preventDefault();
        this.player.seek(this.timeAt(ev.clientX));
        this.#track(ev, { move: (e) => this.player.seek(this.timeAt(e.clientX)) });
      }
    });

    scroll.addEventListener('click', (ev) => {
      if (this.#mute) { this.#mute = false; return; }
      const cut = ev.target.closest('.cut'), part = ev.target.closest('.part');
      if (cut) {
        const e = entryOf(this.store.lay, cut.dataset.cut);
        this.store.select('cut:' + cut.dataset.cut);
        this.player.seek(e.end - e.xOut / 2);
        this.actions.editCut();
      } else if (part) this.#pick(part.dataset.id, ev.clientX);
      else if (this.center && !ev.target.closest('button, .grip')) this.store.select(null);
    });
    scroll.addEventListener('dblclick', (ev) => {
      const o = find(this.store.p, ev.target.closest('.part')?.dataset.id)?.o;
      if (o?.kind === 'text') this.actions.editText(o.id);
    });
    scroll.addEventListener('contextmenu', (ev) => {
      const part = ev.target.closest('.part');
      if (!part) return;
      ev.preventDefault();
      if (ev.pointerType === 'touch' || this.#drag) return;
      this.store.select(part.dataset.id);
      this.actions.menu({ getBoundingClientRect: () => ({ right: ev.clientX + 180, bottom: ev.clientY - 4 }) });
    });
    tracks.addEventListener('keydown', (ev) => {
      const part = ev.target.closest('.part');
      if (part && ev.key === 'Enter') { ev.preventDefault(); this.#pick(part.dataset.id); }
    });

    // 長押しで持ち上げたあとは、指を動かしても画面が流れないようにする
    scroll.addEventListener('touchmove', (ev) => { if ((this.#drag || this.#pinch) && ev.cancelable) ev.preventDefault(); }, { passive: false });
    this.#zoomers();
  }

  #zoomers() {
    const { scroll } = this;
    scroll.addEventListener('wheel', (ev) => {
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        this.zoom(Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.008)), ev.clientX);
      } else if (!ev.shiftKey && Math.abs(ev.deltaY) > Math.abs(ev.deltaX) && scroll.scrollHeight <= scroll.clientHeight + 1) {
        ev.preventDefault();
        scroll.scrollLeft += ev.deltaY * (ev.deltaMode ? 16 : 1);
      }
    }, { passive: false });
    // 2本指で広げる・つまむ
    const gap = (ts) => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
    scroll.addEventListener('touchstart', (ev) => {
      if (ev.touches.length !== 2 || this.#drag) return;
      ev.preventDefault();
      this.#pinch = { gap: gap(ev.touches), pps: this.pps };
    }, { passive: false });
    scroll.addEventListener('touchmove', (ev) => {
      if (!this.#pinch || ev.touches.length !== 2) return;
      const mid = (ev.touches[0].clientX + ev.touches[1].clientX) / 2;
      this.zoom((this.#pinch.pps * gap(ev.touches)) / this.#pinch.gap / this.pps, mid);
    }, { passive: true });
    for (const t of ['touchend', 'touchcancel']) scroll.addEventListener(t, (ev) => { if (ev.touches.length < 2) this.#pinch = null; });
  }

  /** 部品を選ぶ。再生位置がその部品の外にあるときは、見えるところまで動かす */
  #pick(id, clientX = null) {
    if (this.center && this.store.sel === id) { this.store.select(null); return; }
    this.store.select(id);
    const e = entryOf(this.store.lay, id), t = this.player.time, lastFrame = Math.max(e.start, e.cut - 1 / this.store.lay.fps);
    if (!this.center && clientX !== null) this.player.seek(clamp(this.timeAt(clientX), e.start, lastFrame));
    else if (t < e.start || t > lastFrame) this.player.seek(t < e.start ? e.start + e.xIn : lastFrame);
  }

  #press(ev, id) {
    const move = (e) => { if (Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) > 4) { off(); this.#lift(ev, id); } };
    const off = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', off); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', off);
  }

  #hold(ev, id) {
    const off = () => {
      clearTimeout(timer);
      for (const [t, f] of ons) removeEventListener(t, f);
    };
    const ons = [
      ['pointermove', (e) => { if (Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) > 9) off(); }],
      ['pointerup', off], ['pointercancel', off],
    ];
    const timer = setTimeout(() => { off(); navigator.vibrate?.(12); this.#lift(ev, id); }, 330);
    for (const [t, f] of ons) addEventListener(t, f);
  }

  #lift(ev, id) {
    this.store.select(id);
    if (find(this.store.p, id).list === 'clips') this.#sort(ev, id);
    else this.#move(ev, id);
  }

  /** 押している間の動きを追いかける。端まで来たら自動で流す。end(ok) は離したとき（Escなら ok = false） */
  #track(ev, { move, end, edge = true }) {
    this.#drag = true;
    this.#mute = true;
    const { scroll } = this, r = scroll.getBoundingClientRect();
    let last = ev, dirty = false, raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const near = Math.min(56, r.width * 0.15);
      const d = last.clientX < r.left + near ? last.clientX - r.left - near : last.clientX > r.right - near ? last.clientX - r.right + near : 0;
      if (edge && d && dirty !== null) {
        const before = scroll.scrollLeft;
        scroll.scrollLeft += clamp(d / near, -1, 1) * 14;
        if (scroll.scrollLeft !== before) dirty = true;
      }
      if (dirty) { dirty = false; move(last); }
    };
    const onMove = (e) => { if (e.pointerId === ev.pointerId) { last = e; dirty = true; } };
    const stop = (ok) => {
      cancelAnimationFrame(raf);
      for (const [t, f] of ons) removeEventListener(t, f, true);
      if (ok && dirty) move(last);
      this.#drag = false;
      this.#hideTip();
      end?.(ok);
      setTimeout(() => { this.#mute = false; }, 60); // 離した直後の click は無視する
    };
    const ons = [
      ['pointermove', onMove],
      ['pointerup', (e) => { if (e.pointerId === ev.pointerId) stop(true); }],
      ['pointercancel', (e) => { if (e.pointerId === ev.pointerId) stop(true); }],
      ['keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(false); } }],
    ];
    for (const [t, f] of ons) addEventListener(t, f, true);
    dirty = null; // 動き出すまでは自動で流さない
    loop();
  }

  #showTip(text, clientX, clientY) {
    this.tip.textContent = text;
    this.tip.hidden = false;
    const w = this.tip.offsetWidth, top = this.root.getBoundingClientRect().top;
    this.tip.style.left = clamp(clientX - w / 2, 6, innerWidth - w - 6) + 'px';
    this.tip.style.top = Math.max(6, Math.min(clientY - 64, top - 40)) + 'px';
  }
  #hideTip() { this.tip.hidden = true; this.snap.hidden = true; this.snapAt = null; }

  /** 吸いつく先の時刻。id の部品と、それについて動くものは除く */
  #targets(id, main) {
    const { lay } = this.store, at = [0, this.player.time];
    for (const list of [lay.clips, lay.items, lay.audio]) {
      for (const e of list) {
        if (e.o.id === id || (main && (list === lay.clips || e.o.follow))) continue;
        at.push(e.start + e.xIn / 2, e.end - e.xOut / 2);
      }
    }
    return at;
  }
  /** edges のどれかが targets に近ければ、ずらす秒数を返す */
  #pull(edges, targets) {
    let best = null;
    for (const a of edges) for (const t of targets) { const d = t - a; if (Math.abs(d) * this.pps < SNAP && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t }; }
    if (best && best.t !== this.snapAt) navigator.vibrate?.(6);
    this.snapAt = best?.t ?? null;
    return best;
  }
  #showSnap(t) {
    this.snap.hidden = t === null;
    if (t !== null) this.snap.style.left = this.x(t) + 'px';
  }

  // ---- 長さを変える ----

  #trim(ev, side) {
    const { store, player } = this, { list, o: first, entry } = store.picked, { id } = first;
    const main = list === 'clips', left = side === 'l', { fps } = store.p;
    const kept = JSON.stringify(store.p), startT = player.time;
    const srcLen = store.mediaOf(first.media)?.duration ?? Infinity;
    const room = main ? { min: -Infinity, max: Infinity } : roomOf(store.p[list], first);
    const targets = this.#targets(id, main), edge = left ? entry.start + entry.xIn / 2 : entry.end - entry.xOut / 2;
    const grabX = this.#inner(ev.clientX);
    if (player.playing) player.pause();
    this.root.classList.add('busy');
    let shift = 0;
    const restore = (p) => Object.assign(p, JSON.parse(kept));
    const move = (e) => {
      let to = edge + (this.#inner(e.clientX) - grabX) / this.pps;
      const snap = this.#pull([to], targets);
      if (snap) to += snap.d;
      to = clamp(to, room.min, room.max);
      const dt = Math.round((to - edge) * fps) / fps;
      let real = 0;
      store.edit((p) => {
        restore(p);
        const cut = () => {
          const { o } = find(p, id);
          real = left ? trimStart(o, dt) : trimEnd(o, dt, srcLen);
          if (left && !main) o.start += real;
        };
        if (main) withFollowers(p, cut); else cut();
      }, 'trim');
      // 本編の左端を動かすときは、残る側の絵が画面上で動かないように全体をずらす
      shift = main && left ? real : 0;
      this.tracks.style.transform = shift ? `translateX(${shift * this.pps}px)` : '';
      this.render();
      const now = entryOf(store.lay, id);
      this.#showSnap(snap && Math.abs(real - dt) < 1e-3 ? snap.t : null);
      player.peek(left ? now.start + now.xIn : Math.max(now.start, now.end - now.xOut - 1 / fps));
      const diff = lenOf(now.o) - lenOf(first);
      this.#showTip(`${fmtSpan(lenOf(now.o))}（${diff < -0.04 ? '−' : '＋'}${Math.abs(diff).toFixed(1)}）`, e.clientX, e.clientY);
    };
    this.#track(ev, {
      move,
      end: (ok) => {
        if (!ok) { store.edit(restore, 'trim'); shift = 0; }
        store.seal();
        this.root.classList.remove('busy');
        const glide = shift && !this.center;
        this.tracks.style.transform = '';
        if (glide) this.tracks.animate([{ transform: `translateX(${shift * this.pps}px)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
        this.render();
        player.peek(null);
        const e = entryOf(store.lay, id);
        // 切ったあとも、線の下に同じ場面が残るようにする。切った外側にいたときは、残した端に寄せる
        const inside = main && startT > entry.start && startT < entry.end;
        player.seek(!inside ? Math.min(startT, store.lay.duration) : left ? Math.max(e.start, startT - shift) : Math.min(startT, Math.max(e.start, e.end - e.xOut - 1 / fps)));
        this.follow();
      },
    });
  }

  // ---- 重ねた文字や音楽を動かす ----

  #move(ev, id) {
    const { store } = this, { list, o: first } = find(store.p, id), { fps } = store.p;
    const len = lenOf(first), kept = JSON.stringify(store.p), targets = this.#targets(id, false);
    const grab = this.#inner(ev.clientX) - this.x(first.start);
    const top = list === 'items' ? this.y.item : this.y.audio, row = (list === 'items' ? this.size.item : this.size.audio) + ROW_GAP;
    const rect = this.tracks.getBoundingClientRect();
    const grabY = ev.clientY - rect.top - top - first.lane * row;
    const most = Math.max(-1, ...store.p[list].filter((x) => x.id !== id).map((x) => x.lane)) + 1;
    const { el } = this.#parts.get(id);
    el.classList.add('lift');
    this.root.classList.add('busy');
    const move = (e) => {
      let start = Math.max(0, (this.#inner(e.clientX) - grab - this.pad) / this.pps);
      const snap = this.#pull([start, start + len], targets);
      if (snap) start = Math.max(0, start + snap.d);
      start = Math.round(start * fps) / fps;
      const y = e.clientY - this.tracks.getBoundingClientRect().top - top - grabY;
      const lane = clamp(Math.round(y / row), 0, most);
      store.edit((p) => {
        const { o } = find(p, id);
        o.start = start;
        o.lane = freeLane(p[list], fps, start, len, id, lane);
      }, 'move');
      this.render();
      this.#showSnap(snap ? snap.t : null);
      this.#showTip(`${fmtTime(start, 1)} から`, e.clientX, e.clientY);
    };
    this.#track(ev, {
      move,
      end: (ok) => {
        store.edit((p) => { if (ok) packLanes(p[list]); else Object.assign(p, JSON.parse(kept)); }, 'move');
        store.seal();
        el.classList.remove('lift');
        this.root.classList.remove('busy');
        this.render();
        const e = entryOf(store.lay, id), t = this.player.time;
        if (this.center) this.player.seek(clamp(t, 0, store.lay.duration));
        else if (t < e.start || t >= e.cut) this.player.seek(Math.min(e.start, store.lay.duration));
        this.follow();
      },
    });
  }

  // ---- 本編の順番を入れ替える ----

  #sort(ev, id) {
    const { store } = this, { clips } = store.p, n = clips.length, from = clips.findIndex((o) => o.id === id);
    if (n < 2) return;
    const size = this.size.main, cell = size + 8, box = this.scroll.getBoundingClientRect();
    const tiles = clips.map((o, i) => {
      const m = store.mediaOf(o.media), pic = makeCanvas(size * 2, size * 2), c = pic.getContext('2d');
      c.fillStyle = o.kind === 'color' ? o.color : '#1d2d25';
      c.fillRect(0, 0, size * 2, size * 2);
      const img = m?.thumbAt(srcTime(o, lenOf(o) / 2));
      if (img) { const k = Math.max((size * 2) / img.width, (size * 2) / img.height); c.drawImage(img, size - (img.width * k) / 2, size - (img.height * k) / 2, img.width * k, img.height * k); }
      return h('div', { class: 'tl-tile', style: { width: size + 'px', height: size + 'px' } }, pic, h('b', null, i + 1));
    });
    const strip = h('div', { class: 'tl-sort', style: { top: this.size.ruler + 'px' } }, tiles, h('p', null, '左右に動かして、順番を入れ替えます'));
    this.root.append(strip);
    let off = clamp(ev.clientX - box.left - from * cell - size / 2, Math.min(0, box.width - n * cell - 20), Math.max(20, box.width - n * cell - 20)), to = from;
    const place = (x) => {
      tiles.forEach((el, i) => {
        const slot = i === from ? to : i + (i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0);
        el.style.transform = `translate(${i === from ? x - size / 2 : off + slot * cell}px, ${i === from ? 2 : 12}px) scale(${i === from ? 1.08 : 1})`;
        el.classList.toggle('on', i === from);
      });
    };
    place(ev.clientX - box.left);
    requestAnimationFrame(() => strip.classList.add('ready'));
    let tick = 0, x = ev.clientX - box.left;
    const scroll = () => {
      tick = requestAnimationFrame(scroll);
      const d = x < 50 ? 50 - x : x > box.width - 50 ? box.width - 50 - x : 0;
      const next = clamp(off + clamp(d / 5, -9, 9), Math.min(20, box.width - n * cell - 20), 20);
      if (!d || next === off || n * cell < box.width - 40) return;
      off = next;
      to = clamp(Math.round((x - off - size / 2) / cell), 0, n - 1);
      place(x);
    };
    scroll();
    this.#track(ev, {
      edge: false,
      move: (e) => {
        x = e.clientX - box.left;
        to = clamp(Math.round((x - off - size / 2) / cell), 0, n - 1);
        place(x);
      },
      end: (ok) => {
        cancelAnimationFrame(tick);
        strip.remove();
        if (ok && to !== from) {
          store.edit((p) => withFollowers(p, () => moveClip(p, from, to)));
          this.render();
          this.player.seek(entryOf(store.lay, id).start);
        }
        this.follow();
      },
    });
  }

  /** 分割したところに、ワニが一口かじる動きを出す */
  bite(t) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = h('div', { class: 'tl-bite', style: { left: this.x(t) + 'px', top: this.y.main + 'px', height: this.size.main + 'px' } }, h('i', null), h('i', null));
    this.tracks.append(el);
    setTimeout(() => el.remove(), 420);
  }
}
