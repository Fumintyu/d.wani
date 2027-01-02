// 指で使うタイムライン。再生位置の線はいつも画面の真ん中にあり、クリップのほうを指で動かす。
// 1本指の左右で時間を送り、2本指で拡大・縮小、長押しでクリップを持ち上げて動かす。

import { KIND_NAME } from './app.js';
import { icon } from './icons.js';
import { lengthOf } from './model.js';
import * as O from './ops.js';
import { prefs } from './store.js';
import { exact } from './time.js';
import { EYE, FONT, MAX_Z, MIN_Z, RULER, Timeline } from './timeline.js';
import { clamp, h } from './util.js';

const HEADS = 34, GRIP = 17, HOLD = 350, TILE = 50, ROW = { v: 40, a: 32, c: 26 }, MAIN = 56;
/** 本編（いちばん下の映像トラック）に入れられる種類 */
const SOLID = new Set(['video', 'image', 'seq', 'color']);
const buzz = (ms = 8) => navigator.vibrate?.(ms);

/** ほかのクリップを上書きせずに動かす。ふさがっていれば、空いている段（なければ新しい段）に置く。返り値は動いたコマ数 */
export function shift(s, ids, df, dt, grab, floor = 0) {
  const hits = ids.map((id) => O.find(s, id)).filter((x) => x && !x.t.lock), lead = hits.find((x) => x.c.id === grab) || hits[0];
  if (!lead) return 0;
  df = Math.max(df, -Math.min(...hits.map((x) => x.c.f)));
  const set = new Set(hits.map((x) => x.c.id)), list = hits.map(({ c, t }) => ({ c, type: t.type, i: O.tracksOf(s, t.type).indexOf(t) + (t.type === lead.t.type ? dt : 0) }));
  for (const t of s.tracks) t.clips = t.clips.filter((c) => !set.has(c.id));
  for (const { c, type, i } of list.sort((a, b) => a.i - b.i)) { c.f += df; O.place(s, [{ c, t: O.freeTrack(s, type, c.f, O.endOf(c), Math.max(type === 'v' ? floor : 0, i)) }], 'over'); }
  return df;
}
const mainOf = (s) => O.tracksOf(s, 'v')[0];
/** 本編の、f コマ目にいちばん近い切れ目 */
export function nearCut(s, f, skip = new Set()) { const l = mainOf(s).clips.filter((c) => !skip.has(c.id)); return [0, ...l.flatMap((c) => [c.f, O.endOf(c)])].filter((x) => !l.some((c) => c.f < x && x < O.endOf(c))).reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a), 0); }
/** 選んでいるクリップを、本編から上の段へ出す */
export function toOver(A, ids = [...A.sel]) { const lead = ids.find((id) => mainOf(A.s).clips.some((c) => c.id === id)); if (lead && A.edit('上に重ねる', (q) => { shift(q, ids, 0, 1, lead, 1); })) A.store.select(ids, { link: false }); }
/** 上の段のクリップを、本編の切れ目 at に差しこむ */
export function toMain(A, ids = [...A.sel], at = null) {
  const set = new Set(ids), ok = A.edit('本編に入れる', (q) => {
    const cs = ids.map((id) => O.find(q, id)).filter((x) => x && !x.t.lock).map((x) => x.c), f0 = Math.min(...cs.map((c) => c.f)), to = at ?? nearCut(q, f0, set);
    if (!cs.some((c) => SOLID.has(c.kind))) return false;
    O.remove(q, ids);
    O.insertClips(q, cs.map((c) => ({ ...c, f: c.f - f0 })), to, { mode: 'insert', tv: mainOf(q).id });
  });
  if (ok) A.store.select(ids, { link: false });
}

export class TouchTimeline extends Timeline {
  slim = true; padT = 12; padB = 16;
  /** 画面の位置をいま動かしているもの。null（再生位置についていく） / 'finger' / 'glide'（勢いで流れている） */
  _own = null; _run = 0; _order = null; _slot = null; _tapAt = null; _keys2 = [];

  constructor(A) {
    super(A);
    this.el.classList.add('touch');
    this.corner.append(h('button', { type: 'button', class: 'ib', 'aria-label': '全体を表示・元に戻す', html: icon('expand'), onclick: () => this.fit() }));
    this.plus = h('button', { type: 'button', class: 'tl-plus', 'aria-label': '動画や写真を追加', html: icon('plus'), onclick: () => A.emit('open', 'add') });
    this.empty.replaceChildren(h('button', { type: 'button', class: 'btn go', onclick: () => A.emit('open', 'add') }, h('span', { class: 'ic', html: icon('plus') }), h('span', null, '動画や写真を追加')));
    this.el.append(this.plus);
    const { player, store } = A;
    player.on('time', () => { if (!this._mine && this._own === 'glide') this._halt(); if (!player.playing) this.center(); }); // ほかの所から時刻が変わったら、流すのをやめてそこへ
    player.on('state', () => { if (player.playing) this._halt(); });
    store.on('select', () => this.over());
  }

  // ---- 見える範囲。いつも再生位置が真ん中 ----

  get mid() { return (this._W - HEADS) / 2; }
  _at() { return this.mid; }
  _limit(x) { const end = this.s ? Math.max(lengthOf(this.s), this.s.out || 0) : 0; return clamp(x, -this.mid, end * this.z - this.mid); }
  _clampX() { this.x = this._limit(this.x); }
  /** 再生位置が真ん中に来るようにする */
  center() { if (this._own || !this.s || !this._W) return; const x = this.A.f * this.z - this.mid; if (Math.abs(x - this.x) > 0.01) { this.x = x; this.draw(); } }
  _follow() { this.center(); }
  show() { this.center(); }
  _size() { super._size(); if (this.s) { this._layout(); this._clampY(); this._pad(); } this.center(); }
  _pad() { this.heads.style.paddingTop = this.padT + 'px'; }
  /** はじめの大きさ。1秒が親指の幅くらいになる */
  _start() { const fps = exact(this.s.fps), len = lengthOf(this.s); return len ? clamp((this._W * 0.62) / len, 46 / fps, 110 / fps) : 46 / fps; }
  fit(first = false) {
    if (!this.s || !this._W) return;
    const len = lengthOf(this.s), all = clamp((this._W - HEADS - 20) / Math.max(1, len), MIN_Z, MAX_Z), whole = Math.abs(this.z - all) < all * 0.02;
    if (first) { this.fresh = false; this.back = null; this.z = this._start(); } else if (whole) { this.z = this.back || this._start(); this.back = null; } else { this.back = this.z; this.z = all; }
    this._halt(); this.center(); this.draw(); this.over();
  }
  zoom(z) { this._halt(); this.z = clamp(z, this._least(), MAX_Z); this.x = this.A.f * this.z - this.mid; this.draw(); this.over(); }
  /** いちばん小さくしたとき。全体が画面の半分くらいになる */
  _least() { return Math.max(MIN_Z, Math.min(1, (this._W * 0.4) / Math.max(1, lengthOf(this.s)))); }
  scroll(dx, dy = 0) { this._halt(); this.y += dy; this._clampY(); if (dx) { this._own = 'finger'; this.x = this._limit(this.x + dx); this._seek(); clearTimeout(this._still); this._still = setTimeout(() => { this._own = null; this.center(); }, 160); } this.draw(); this.over(); }
  _seek(f = Math.round(this.F(this.mid))) { this._mine = true; this.A.player.seek(f); this._mine = false; }

  // ---- 段の並び。中身のある段だけを、低めの高さで出す ----

  _layout() {
    const { s } = this, by = (type) => O.tracksOf(s, type), main = by('v')[0], list = [...by('c').reverse(), ...by('v').reverse(), ...by('a')].filter((t) => t === main || t.clips.length), all = list.reduce((a, t) => a + (t === main ? MAIN : ROW[t.type]), 0);
    this.padT = clamp((this._H - all) * 0.4, 10, 60);
    let y = this.padT;
    this.rows = list.map((t, i) => { const r = { t, y, h: t === main ? MAIN : ROW[t.type], i }; y += r.h; return r; });
  }
  sync() {
    const was = this._was;
    super.sync();
    if (!this.s) return;
    if (was === 0 && lengthOf(this.s) && this._W) { this.z = this._start(); this.draw(); }
    for (const r of this.rows) { const el = this._head.get(r.t.id), st = r.t.lock ? 'lock' : r.t.off ? (r.t.type === 'a' ? 'mute' : 'eyeOff') : r.t.solo ? 'starOn' : ''; if (el.dataset.st !== st) { el.dataset.st = st; el.lastChild.innerHTML = st ? icon(st) : ''; } }
    this.center();
  }
  _heads() {
    this.heads.textContent = '';
    this._head.clear();
    for (const { t } of this.rows) { const el = h('button', { type: 'button', class: `thm th-${t.type}`, 'aria-label': `${t.name}の設定`, onclick: (e) => this._trackMenu(t.id, e) }, h('b', null, t.type === 'c' ? '字' : t.name.slice(0, 3)), h('i', null)); this._head.set(t.id, el); this.heads.append(el); }
  }
  _trackItems(id) {
    const { A } = this, t = this.s.tracks.find((x) => x.id === id), flip = (k, label) => () => A.edit(label, (q) => { const x = q.tracks.find((y) => y.id === id); x[k] = !x[k]; }, { settle: false });
    return [{ head: { v: '映像', a: '音声', c: '字幕' }[t.type] + 'トラック ' + t.name }, { text: t.type === 'a' ? '音を消す' : '隠す', check: !!t.off, run: flip('off', t.type === 'a' ? 'ミュート' : '表示・非表示') }, t.type === 'a' && { text: 'この段だけ聞く', check: !!t.solo, run: flip('solo', 'ソロ') }, t.type === 'a' && { text: '音量を時間で変える', icon: 'watch', run: () => A.emit('open', 'mixer') }, { text: '動かせないように固定', check: !!t.lock, run: flip('lock', 'ロック') }, null, ...super._trackItems(id)];
  }
  _bar() {}
  _bars() {}
  _cursor() {}

  // ---- 描く ----

  /** 長さを変えるつまみを出す相手。選んでいるのが1つ（映像と音の組も1つと数える）のとき */
  get _one() { const { store } = this.A, l = store.clips, c = store.main; return c && !this.A.multi && (l.length === 1 || (c.link && l.every((x) => x.link === c.link))) ? c : null; }
  _rowOf(c) { return this.rows.find((r) => r.t.clips.some((x) => x.id === c.id)); }
  /** 本編の切れ目に出す、トランジションのボタン */
  _cuts() {
    const r = this.rows.find((x) => x.t === mainOf(this.s)), out = [], one = this._one;
    if (!r || r.t.lock || this._drag?.on) return out;
    for (let i = 1; i < r.t.clips.length; i++) { const a = r.t.clips[i - 1], b = r.t.clips[i], x = this.X(b.f); if (O.endOf(a) !== b.f || a.to || b.ti || x < -16 || x > this._W + 16 || Math.min(a.n, b.n) * this.z < 26 || one === a || one === b) continue; out.push({ x, y: r.y + r.h / 2 - 1, r, a, b }); }
    return out;
  }

  _draw() {
    super._draw();
    if (!this.s || !this._W) return;
    const c = this._cv.getContext('2d'), d = devicePixelRatio || 1, { store } = this.A;
    c.setTransform(d, 0, 0, d, 0, -this.y * d);
    c.font = FONT; c.textBaseline = 'middle';
    const row = this.rows.find((x) => x.t === mainOf(this.s)), top = Math.round(RULER + row.y - this.y + (row.h - 3) / 2 - 20);
    if (this._plusY !== top) { this._plusY = top; this.plus.style.top = top + 'px'; }
    this.plus.hidden = !!this._order || !this.empty.hidden || top < 4 || top > this._H + RULER - 30;
    if (this._order) { this._paintOrder(c); return; }
    for (const q of this._cuts()) {
      const on = store.pick?.kind === 'edge' && (store.pick.id === q.b.id || store.pick.id === q.a.id);
      c.fillStyle = on ? EYE : '#f4f6f5'; c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 1; c.beginPath(); c.roundRect(q.x - 10, q.y - 10, 20, 20, 5); c.fill(); c.stroke();
      c.fillStyle = '#1b1f1d'; c.beginPath(); c.moveTo(q.x - 5.5, q.y - 5); c.lineTo(q.x, q.y); c.lineTo(q.x - 5.5, q.y + 5); c.moveTo(q.x + 5.5, q.y - 5); c.lineTo(q.x, q.y); c.lineTo(q.x + 5.5, q.y + 5); c.fill();
    }
    this._keys2 = [];
    const one = this._one, r = one && this._rowOf(one);
    if (r) {
      const x0 = this.X(one.f), x1 = this.X(O.endOf(one)), y = r.y + 1, H = r.h - 3, lift = this._drag?.mode === 'lift';
      if (!r.t.lock && !lift) for (const [x, side] of [[x0, -1], [x1, 1]]) {
        const a = side < 0 ? x - GRIP : x;
        c.fillStyle = '#fff'; c.beginPath(); c.roundRect(a, y, GRIP, H, side < 0 ? [7, 0, 0, 7] : [0, 7, 7, 0]); c.fill();
        c.strokeStyle = '#59615d'; c.lineWidth = 2; c.lineCap = 'round'; c.beginPath(); c.moveTo(a + GRIP / 2, y + H / 2 - 6); c.lineTo(a + GRIP / 2, y + H / 2 + 6); c.stroke(); c.lineCap = 'butt';
      }
      c.strokeStyle = lift ? EYE : '#fff'; c.lineWidth = lift ? 3 : 2.5; c.beginPath(); if (r.t.lock || lift) c.roundRect(x0 + 1, y + 1, Math.max(2, x1 - x0 - 2), H - 2, 5); else { c.moveTo(x0, y + 1.2); c.lineTo(x1, y + 1.2); c.moveTo(x0, y + H - 1.2); c.lineTo(x1, y + H - 1.2); } c.stroke();
      if (r.t === mainOf(this.s) || one.kind === 'audio') { const t = `${(one.n / exact(this.s.fps)).toFixed(1)}秒`, w = c.measureText(t).width + 8, tx = Math.min(x1 - w - 4, Math.max(x0 + 4, this._W - w - 52)); if (x1 - x0 > w + 30 && one.kind !== 'audio') { c.fillStyle = 'rgba(0,0,0,.62)'; c.beginPath(); c.roundRect(tx, y + 4, w, 15, 4); c.fill(); c.fillStyle = '#fff'; c.fillText(t, tx + 4, y + 12); } }
      // キーフレームのある時刻。押すとそこへ移る
      const ts = new Map(); for (const k of store.clips) for (const list of Object.values(k.k)) for (const q of list) { const f = k.f + q.t - k.z; if (f >= k.f && f <= O.endOf(k)) ts.set(f, true); }
      for (const f of ts.keys()) { const x = this.X(f), ky = y + H - 8; if (x < -8 || x > this._W + 8) continue; const on = f === this.A.f; c.beginPath(); c.moveTo(x, ky - 6); c.lineTo(x + 6, ky); c.lineTo(x, ky + 6); c.lineTo(x - 6, ky); c.closePath(); c.fillStyle = on ? EYE : '#fff'; c.strokeStyle = '#111'; c.lineWidth = 1; c.fill(); c.stroke(); this._keys2.push({ x, y: ky, f }); }
    }
    if (this._slot !== null) { const m = this.rows.find((x) => x.t === mainOf(this.s)), x = Math.round(this.X(this._slot)); c.fillStyle = EYE; c.beginPath(); c.roundRect(x - 2, m.y - 3, 4, m.h + 3, 2); c.fill(); c.beginPath(); c.arc(x, m.y - 4, 5, 0, 7); c.fill(); }
  }

  /** 並べ替えの間は、本編のクリップを同じ大きさの札にして並べる */
  _paintOrder(c) {
    const T = this._order, { rest, mine, row } = T, W = TILE + 4, H = row.h - 5, y = row.y + 1;
    c.fillStyle = 'rgba(12,14,13,.86)'; c.fillRect(0, this.y, this._W, this._H);
    const tile = (k, x, yy, w, hh) => {
      const m = k.media && this.A.store.medias.get(k.media), pic = m && (m.kind === 'image' ? m.thumbs[0]?.canvas : m.thumbFor(k.in + 0.1, 1));
      c.save(); c.beginPath(); c.roundRect(x, yy, w, hh, 6); c.clip(); c.fillStyle = k.kind === 'color' ? k.color : '#3a4a5c'; c.fillRect(x, yy, w, hh);
      if (pic) { const q = Math.max(w / pic.width, hh / pic.height), pw = pic.width * q, ph = pic.height * q; c.drawImage(pic, x + (w - pw) / 2, yy + (hh - ph) / 2, pw, ph); } else { c.fillStyle = '#fff'; c.fillText((k.name || KIND_NAME[k.kind]).slice(0, 4), x + 5, yy + hh / 2); }
      c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(x, yy + hh - 14, w, 14); c.fillStyle = '#fff'; c.font = '10px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText(`${(k.n / exact(this.s.fps)).toFixed(1)}`, x + w / 2, yy + hh - 6.5); c.textAlign = 'left'; c.font = FONT;
      c.restore();
    };
    let moving = false;
    rest.forEach((k, i) => { const to = T.off + (i < T.j || T.up ? i : i + 1) * W, was = T.pos.get(k.id) ?? T.off + (i < T.i0 ? i : i + 1) * W, x = Math.abs(to - was) < 0.5 ? to : was + (to - was) * 0.28; if (x !== to) moving = true; T.pos.set(k.id, x); if (x > -W && x < this._W) tile(k, x, y, TILE, H); });
    if (!T.up) { const x = T.off + T.j * W; c.strokeStyle = EYE; c.lineWidth = 2; c.setLineDash([4, 3]); c.beginPath(); c.roundRect(x + 1, y + 1, TILE - 2, H - 2, 6); c.stroke(); c.setLineDash([]); }
    mine.slice(0, 3).reverse().forEach((k, i, l) => { const n = (l.length - 1 - i) * 4, w = TILE * 1.16, hh = H * 1.16, x = T.px - w / 2 + n, yy = T.py + this.y - hh / 2 - 8 - n; c.save(); c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 12; c.fillStyle = '#000'; c.beginPath(); c.roundRect(x, yy, w, hh, 7); c.fill(); c.restore(); tile(k, x, yy, w, hh); c.strokeStyle = EYE; c.lineWidth = 2; c.beginPath(); c.roundRect(x, yy, w, hh, 7); c.stroke(); });
    if (moving) this.draw();
  }

  // ---- 何の上にいるか ----

  hit(px, py) {
    const r = this.rowAt(py), y = py + this.y, out = { px, py, f: Math.max(0, this.F(px)), r, t: r?.t || null, c: null, part: 'empty' };
    if (!r) return out;
    for (const k of this._keys2) if (Math.hypot(px - k.x, (y - k.y) * 0.8) < 13) return { ...out, c: this._one, part: 'key', at: k.f };
    for (const q of this._cuts()) if (q.r === r && Math.abs(px - q.x) < 17) return { ...out, c: q.b, part: 'cut' };
    for (const c of r.t.clips) for (const side of ['ti', 'to']) { const q = c[side] && O.transSpan(r.t, c, side); if (!q) continue; const a = this.X(q.f0), b = this.X(q.f1), pad = Math.max(3, (26 - (b - a)) / 2); if (px >= a - pad && px <= b + pad) return { ...out, c, part: 'trans', side, q }; }
    let best = null;
    for (const c of r.t.clips) { const a = this.X(c.f), b = this.X(O.endOf(c)), d = px < a ? a - px : px > b ? px - b : 0; if (d < 7 && (!best || d < best.d)) best = { c, a, b, d }; }
    return best ? { ...out, c: best.c, a: best.a, b: best.b, part: 'body' } : out;
  }
  /** 長さを変えるつまみの上か */
  _grip(px, py) {
    const c = this._one, r = c && this._rowOf(c), y = py + this.y;
    if (!r || r.t.lock || y < r.y - 8 || y > r.y + r.h + 8) return null;
    const a = this.X(c.f), b = this.X(O.endOf(c)), inner = Math.min(8, (b - a) / 4), l = [];
    if (px > a - GRIP - 12 && px < a + inner) l.push(['in', Math.abs(px - a + GRIP / 2)]);
    if (px < b + GRIP + 12 && px > b - inner) l.push(['out', Math.abs(px - b - GRIP / 2)]);
    return l.length ? { c, side: l.sort((p, q) => p[1] - q[1])[0][0] } : null;
  }

  // ---- 指の動き ----

  _rulerDown(e) { const [px] = this.pos(e), y = e.clientY - this._ru.getBoundingClientRect().top, m = y > 8 && this.s?.marks.find((x) => Math.abs(this.X(x.f) - px) < 14); this._down(e, { px, py: -1, f: Math.max(0, this.F(px)), r: null, t: null, c: null, part: m ? 'mark' : 'ruler', m }); }
  _down(e, q = null) {
    const { A, s } = this;
    if (!s || e.button) return;
    A.setFocus('timeline');
    const still = this._own === 'glide' && Math.abs(this._rest) > 8; // 流れているときに触ったら、止めるだけにする
    this._halt();
    this._touches.set(e.pointerId, e);
    this.body.setPointerCapture(e.pointerId);
    if (this._touches.size === 2) { this._cancel(); this._startPinch(); return; }
    if (this._pinch) return;
    const [px, py] = this.pos(e), g = (this._drag = { id: e.pointerId, e0: e, last: e, px, py, x0: this.x, y0: this.y, still, on: false, mode: null, pan: 0, log: [[e.timeStamp, px]], q: q || this.hit(px, py) }), grip = !q && this._grip(px, py);
    if (grip) Object.assign(g, { mode: 'trim', ...grip }); else g.hold = setTimeout(() => this._held(g), HOLD);
  }
  _held(g) {
    if (this._drag !== g || g.on) return;
    const { A } = this, { q } = g;
    buzz(12);
    g.mode = 'lift';
    if (q.c && !A.sel.has(q.c.id)) A.store.select(q.c.id);
    this.draw();
  }

  _move(e) {
    if (this._touches.has(e.pointerId)) this._touches.set(e.pointerId, e);
    if (this._pinch) { this._doPinch(); return; }
    const g = this._drag;
    if (!g || e.pointerId !== g.id) return;
    const [px, py] = this.pos(e), dx = px - g.px, dy = py - g.py;
    g.last = e;
    if (!g.on) {
      if (Math.hypot(dx, dy) < (g.mode === 'trim' ? 4 : 8)) return;
      clearTimeout(g.hold);
      g.on = true;
      if (g.mode === 'trim') this._trim(g); else if (g.mode === 'lift' && g.q.c && !g.q.t.lock) this._lift(g); else {
        g.mode = Math.abs(dy) > Math.abs(dx) * 1.2 && this._total > this._H + 1 ? 'rows' : 'scrub';
        Object.assign(g, { px, py });
        if (g.mode === 'scrub') { if (this.A.player.playing) this.A.player.pause(); this._own = 'finger'; }
      }
    }
    if (g.mode === 'scrub') {
      g.log.push([e.timeStamp, px]);
      if (g.log.length > 10) g.log.shift();
      this.x = this._limit(g.x0 - (px - g.px));
      this._seek();
      if (prefs.scrub) this.A.player.scrub(this.A.f);
      this.draw(); this.over();
    } else if (g.mode === 'rows') { this.y = g.y0 - (py - g.py); this._clampY(); this.draw(); this.over(); } else g.step?.(e);
  }

  _up(e) {
    this._touches.delete(e.pointerId);
    if (this._pinch) { if (!this._touches.size) { this._pinch = null; this._own = null; this.center(); } return; }
    const g = this._drag, bad = e.type === 'pointercancel';
    if (!g || e.pointerId !== g.id) return;
    clearTimeout(g.hold);
    this._drag = null;
    if (g.on && g.mode === 'scrub') { const l = g.log.filter((x) => e.timeStamp - x[0] < 90), a = l[0], b = l.at(-1); this._glide(!bad && l.length > 1 && b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0); return; }
    if (g.on && g.mode !== 'rows') { this._over2(); if (bad) { g.g?.cancel(); this.A.player.peek(null); } else g.end?.(); this._own = null; this._goTo(g.to ?? Math.round(this.F(this.mid))); return; }
    if (bad || g.on) { this.draw(); return; }
    if (g.mode === 'lift') { this._heldAt = performance.now(); this._press(g, e); } else if (!g.still) this._tap(g);
    this.draw(); this.over();
  }
  /** 動かし終わりの後かたづけ */
  _over2() { cancelAnimationFrame(this._autoId); cancelAnimationFrame(this._order?.raf); this._order = null; this._slot = null; this.snapAt = null; this._say(null); }
  _cancel() { const g = this._drag; if (!g) return; clearTimeout(g.hold); this._drag = null; if (g.on) { this._over2(); g.g?.cancel(); this.A.player.peek(null); } this._own = null; }

  // ---- 時間を送る ----

  /** 指をはなした後、勢いで流してから、ちょうどのコマ（切れ目が近ければ切れ目）に止める。v … 指の速さ（画素/ミリ秒） */
  _glide(v) {
    const fast = Math.abs(v) > 0.06, to = this._limit(this.x - (fast ? v * 325 : 0)), { z } = this;
    let f = Math.round((to + this.mid) / z);
    const near = prefs.snap ? this._snaps(new Set(), { head: false }).reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a), 0) : f;
    if (Math.abs(near - f) * z < (fast ? 14 : 5)) f = near;
    this._ease(f, fast ? 325 : 70);
  }
  _goTo(f) { this.A.player.seek(f); this._ease(this.A.f, 70, false); }
  _ease(f, T, live = true) {
    const { player } = this.A, to = clamp(f, 0, player.last) * this.z - this.mid, d = to - this.x, t0 = performance.now();
    cancelAnimationFrame(this._run);
    this._own = 'glide';
    const end = () => { this.x = to; this._own = null; if (live) this._seek(f); this.draw(); this.over(); };
    if (Math.abs(d) < 0.6) { end(); return; }
    // だんだん遅くなって、T の3倍の時間でぴたりと止まる（出だしの速さは指の速さと同じ）
    const tick = () => { const k = Math.max(0, 1 - (performance.now() - t0) / (T * 3)) ** 3; this._rest = d * k; if (Math.abs(this._rest) < 0.3) { end(); return; } this.x = to - this._rest; if (live) this._seek(); this.draw(); this.over(); this._run = requestAnimationFrame(tick); };
    this._rest = d;
    this._run = requestAnimationFrame(tick);
  }
  _halt() { if (this._own !== 'glide') return; cancelAnimationFrame(this._run); this._own = null; }

  _startPinch() { const [a, b] = [...this._touches.values()]; this._own = 'finger'; this._pinch = { d: Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), z: this.z, f: this.F(this.mid) }; }
  _doPinch() { if (this._touches.size < 2) return; const p = this._pinch, [a, b] = [...this._touches.values()]; this.z = clamp((p.z * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / p.d, this._least(), MAX_Z); this.x = p.f * this.z - this.mid; this.draw(); this.over(); }

  // ---- 押す ----

  _tap({ q }) {
    const { A } = this, { store } = A, now = performance.now(), again = q.c && this._tapAt?.id === q.c.id && now - this._tapAt.t < 330;
    this._tapAt = q.c ? { id: q.c.id, t: now } : null;
    if (q.part === 'mark') { store.choose({ kind: 'mark', id: q.m.id }); this._goTo(q.m.f); return; }
    if (q.part === 'ruler') { this._goTo(Math.round(q.f)); return; }
    if (q.part === 'key') { this._goTo(q.at); return; }
    if (q.part === 'cut') { store.choose({ kind: 'edge', id: q.c.id, side: 'in', mode: 'roll' }); A.emit('open', 'cut'); return; }
    if (q.part === 'trans') { store.choose({ kind: 'trans', id: q.c.id, side: q.side }); return; }
    if (!q.c) { const g = !A.multi && q.t && q.t === mainOf(this.s) && O.gapAt(q.t, Math.floor(q.f)); if (g) store.choose({ kind: 'gap', t: q.t.id, ...g }); else if (!A.multi) store.select([]); return; }
    if (A.multi) { store.select(q.c.id, { toggle: true }); return; }
    if (again && q.c.kind === 'text') { A.emit('typing', q.c.id); return; }
    if (again && q.c.kind === 'cap') { A.emit('open', 'caps'); A.emit('caption', q.c.id); return; }
    if (again && q.c.kind === 'seq') { store.enter(q.c.seq); return; }
    store.select(q.c.id);
  }
  /** 長押しして、動かさずにはなしたとき */
  _press({ q }, e) { if (q.part === 'mark') { this.A.store.choose({ kind: 'mark', id: q.m.id }); this.A.menu('mark', e, { id: q.m.id }); } else if (q.part === 'ruler') this.A.menu('ruler', e, { f: this.A.f }); else if (q.part === 'trans') { this.A.store.choose({ kind: 'trans', id: q.c.id, side: q.side }); this.A.menu('trans', e); } else this.A.menu(q.c ? 'clip' : 'timeline', e, { f: this.A.f, t: q.t }); }
  _menu(e) { if (performance.now() - (this._heldAt || 0) > 700 && e.pointerType !== 'touch') super._menu(e); }
  _rulerMenu(e) { if (e.pointerType !== 'touch') super._rulerMenu(e); }
  _double() {}

  // ---- 長さを変える ----

  /** 指が画面の端に来たら、タイムラインを送る */
  _edge(g) {
    cancelAnimationFrame(this._autoId);
    const [px] = this.pos(g.last), d = px < 30 ? px - 30 : px > this._W - 34 ? px - this._W + 34 : 0;
    if (d) this._autoId = requestAnimationFrame(() => { g.pan += clamp(d, -34, 34) * 0.22; g.step(g.last); });
  }
  _tick() { if (this.snapAt !== this._snapWas) { if (this.snapAt !== null) buzz(5); this._snapWas = this.snapAt; } }

  _trim(g) {
    const { A, s } = this, { store, player } = A, { c, side } = g, { t } = O.find(s, c.id), ripple = prefs.magnet && t === mainOf(s), how = ripple ? 'ripple' : 'trim', ids = O.sameEdge(s, c.id, side, prefs.linked), list = this._snaps(new Set(ids)), edge = side === 'in' ? c.f : O.endOf(c), w = (g.g = store.begin('長さを調整'));
    if (player.playing) player.pause();
    this._own = 'finger';
    g.step = (e) => {
      const px = this.pos(e)[0], raw = Math.round((px - g.px + g.pan) / this.z), dd = raw + this._snap([edge + raw], list), r = w.apply((z) => O.trim(z, store.env, ids, side, dd, how)) || 0, k = O.find(this.s, c.id).c;
      if (r !== dd) { this.snapAt = null; if (!g.end0 && Math.abs(r) < Math.abs(dd)) buzz(10); g.end0 = true; } else g.end0 = false;
      this._tick();
      // 本編の頭を削るときは、後ろが左へ詰まる。つまみが指についてくるよう、画面のほうをずらす
      this.x = g.x0 + g.pan - (ripple && side === 'in' ? r * this.z : 0);
      A.peekCut(ids, side);
      this._say(`長さ ${A.tc(k.n)}（${this._delta(side === 'in' ? -r : r)}）`, e);
      this._edge(g);
      this.draw(); this.over();
    };
    g.end = () => { w.commit(); player.peek(null); };
  }

  // ---- 持ち上げて動かす ----

  _lift(g) {
    const { A, s } = this, ids = [...A.sel], main = mainOf(s);
    if (A.player.playing) A.player.pause();
    this._own = 'finger';
    if (prefs.magnet && !main.lock && main.clips.some((c) => A.sel.has(c.id))) this._sort(g, ids, main); else this._float(g, ids);
  }
  /** 本編の並べ替え */
  _sort(g, ids, main) {
    const { A } = this, set = new Set(ids), mine = main.clips.filter((c) => set.has(c.id)), rest = main.clips.filter((c) => !set.has(c.id)), W = TILE + 4, all = (rest.length + 1) * W, lead = mine.find((c) => c.id === g.q.c.id) || mine[0], i0 = rest.filter((c) => c.f < lead.f).length, fits = all < this._W - 16, lim = (x) => (fits ? clamp(x, 8, this._W - 8 - all) : clamp(x, this._W - 8 - all, 8));
    const T = (this._order = { rest, mine, i0, j: i0, off: lim(g.px - (i0 + 0.5) * W), row: this.rows.find((r) => r.t === main), px: g.px, py: g.py, up: false, pos: new Map(), raf: 0 });
    g.step = (e) => {
      [T.px, T.py] = this.pos(e);
      const j = clamp(Math.round((T.px - T.off) / W - 0.5), 0, rest.length), up = T.py + this.y < T.row.y - 22;
      if (j !== T.j || up !== T.up) { buzz(6); T.j = j; T.up = up; }
      this._say(up ? 'はなすと、上に重ねます' : rest.length ? `${j + 1}番目へ` : '上へ動かすと重ねられます', e);
      cancelAnimationFrame(T.raf);
      const d = fits ? 0 : T.px < 44 ? 44 - T.px : T.px > this._W - 44 ? this._W - 44 - T.px : 0;
      if (d) T.raf = requestAnimationFrame(() => { const x = lim(T.off + clamp(d, -40, 40) * 0.2); if (x !== T.off) { T.off = x; g.step(g.last); } });
      this.draw();
    };
    g.end = () => {
      if (T.up) { toOver(A, ids); g.to = clamp(A.f, mine[0].f, O.endOf(mine[0]) - 1); return; }
      if (T.j === i0) return;
      const f0 = mine[0].f, len = mine.reduce((a, c) => a + c.n, 0), x = rest.slice(0, T.j).reduce((a, c) => a + c.n, 0);
      A.edit('並べ替え', (q) => O.reorder(q, ids, x <= f0 ? x : x + len));
      g.to = O.find(A.s, lead.id)?.c.f;
    };
    g.step(g.last);
  }
  /** 本編以外は、時間も段も自由に動かす。ほかのクリップは上書きしない */
  _float(g, ids) {
    const { A, s } = this, { store } = A, { q } = g, { type } = q.t, hits = ids.map((id) => O.find(s, id)).filter((x) => x && !x.t.lock), w = (g.g = store.begin('移動')), f0 = this.F(g.px), list = this._snaps(new Set(ids)), pts = hits.flatMap(({ c }) => [c.f, O.endOf(c)]), rows = this.rows.filter((r) => r.t.type === type).map((r) => ({ ...r, n: O.tracksOf(s, type).indexOf(r.t) })), own = O.tracksOf(s, type).indexOf(q.t), count = O.tracksOf(s, type).length, floor = prefs.magnet ? 1 : 0, solid = type === 'v' && hits.some((x) => SOLID.has(x.c.kind)) && hits.every((x) => x.t.type !== 'v' || SOLID.has(x.c.kind)), from = Math.min(...pts);
    g.step = (e) => {
      this.x = this._limit(g.x0 + g.pan); g.pan = this.x - g.x0;
      const [px, py] = this.pos(e), y = py + this.y, raw = Math.round(this.F(px) - f0), df = Math.max(-from, raw + this._snap(pts.map((p) => p + raw), list)), at = rows.find((r) => y >= r.y && y < r.y + r.h), up = type === 'v' && y < rows[0].y, down = type === 'a' && y > rows.at(-1).y + rows.at(-1).h, i = at ? at.n : up || down ? count : own;
      if (floor && solid && i === 0) { this.snapAt = null; w.apply(() => {}); const to = nearCut(s, this.F(px), new Set(ids)); if (to !== g.slot) buzz(6); this._slot = g.slot = to; this._say('はなすと、本編に入ります', e); } else {
        this._slot = g.slot = null;
        w.apply((z) => { shift(z, ids, df, i - own, q.c.id, floor); });
        this._tick();
        this._say(`${A.tc(from + df)}（${this._delta(df)}）`, e);
      }
      store.sel = new Set(ids);
      this._edge(g);
      this.draw(); this.over();
    };
    g.end = () => { if (g.slot !== null) { w.cancel(); toMain(A, ids, g.slot); } else w.commit(); store.select(ids, { link: false }); };
    g.step(g.last);
  }
}
