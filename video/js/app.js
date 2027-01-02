// 編集アプリの中心。作品・再生・選んでいる道具を1か所に集め、よく使う編集をひとまとめの命令にする。
// PCの画面からもスマホの画面からも、同じものを使う。

import { delKey, dropKeys, getAt, keyAt, setKey, setValue, toggleAnim, valueAt } from './anim.js';
import { Bakes } from './bake.js';
import { afxDefaults, afxOf, AFX_PRESETS } from './dsp.js';
import { renderStill } from './exporter.js';
import { fxDefaults, fxOf } from './fx.js';
import { gradeDefaults, lookOf } from './grade.js';
import { camOf, clipsFrom, createSeq, freshName, isVisual, lengthOf, newClip, seqOf, settingsFrom, srcAt, TEXT, typeOf } from './model.js';
import { camAt, camClips, camsOf, flatten, setCam, setMulti, setSound, switchCam } from './multi.js';
import * as O from './ops.js';
import { Player } from './player.js';
import { fromTemplate, STYLE_KEYS, styleOf } from './presets.js';
import { loadFont } from './fonts.js';
import { holder, Rides } from './ride.js';
import { prefs, Store } from './store.js';
import { exact, nearestFps, nearFrame, timecode } from './time.js';
import { transDefaults, transOf } from './trans.js';
import { askText, carry, toast } from './ui.js';
import { clamp, Emitter, h, makeCanvas, uid } from './util.js';

export const KIND_NAME = { video: '動画', image: '写真', seq: 'シーケンス', audio: '音声', color: '単色', adjust: '調整レイヤー', text: '文字', shape: '図形', cap: '字幕' };
/** 種類ごとの色（タイムラインのクリップなど） */
export const KIND_COLOR = { video: '#4a72a8', image: '#6f63b8', seq: '#3c8f95', audio: '#358a62', color: '#a07a3a', adjust: '#8a6aa6', text: '#b0577e', shape: '#b5713c', cap: '#9c8a32' };
export const colorOf = (c) => c.label || KIND_COLOR[c.kind] || '#666';
export const TOOLS = [
  { id: 'v', icon: 'cursor', name: '選択' }, { id: 'a', icon: 'trackSel', name: 'ここから後ろを全部選ぶ' }, { id: 'b', icon: 'ripple', name: 'リップル（後ろも一緒に動かして長さ調整）' }, { id: 'n', icon: 'roll', name: 'ローリング（切れ目を動かす）' }, { id: 'r', icon: 'rate', name: 'レート調整（速さで長さを合わせる）' },
  { id: 'c', icon: 'razor', name: 'レーザー（切る）' }, { id: 'y', icon: 'slip', name: 'スリップ（中身をずらす）' }, { id: 'u', icon: 'slide', name: 'スライド（位置をずらして前後で調整）' }, { id: 'p', icon: 'pen', name: 'ペン（キーフレーム・マスク・図形）' },
  { id: 'h', icon: 'hand', name: '手のひら（画面を動かす）' }, { id: 'z', icon: 'zoom', name: 'ズーム（Altで縮小）' }, { id: 't', icon: 'text', name: '文字（画面をクリックして入力）' },
];

export class App extends Emitter {
  tool = 'v'; focus = 'timeline'; busy = false; targets = [];

  constructor(canvas) {
    super();
    const store = (this.store = new Store());
    this.player = new Player(canvas, { get p() { return store.p; }, get s() { return store.s; }, media: (id) => store.media(id) || this.bakes?.media(id) });
    const { player } = this;
    player.loop = prefs.loop; player.scrubSound = prefs.scrub; player.useProxy = prefs.proxy; player.setVolume(prefs.volume); player.showAlpha = prefs.transparent;
    // 切れ目の2画面は、ほかのものを選んだら閉じる。再生し終わったら、また出す
    store.on('select', () => { if (store.pick?.kind === 'edge') { if (this.trimming && !player.playing) this.#atCut(); } else if (this.trimming || (player.two && !store.dragging)) { this.trimming = false; player.peek(null); } });
    player.on('state', () => { if (!player.playing && this.trimming) queueMicrotask(() => { if (!player.playing && this.trimming) this.#atCut(); }); });
    player.renderer.luts && store.on('lut', (id) => { player.renderer.luts.set(id, store.luts.get(id)); player.renderer.forgetLut(id); player.redraw(); });
    store.busy = () => player.playing || this.busy;
    store.thumb = () => this.#thumb();
    store.on('load', () => { player.renderer.luts.clear(); player.forget(); player.reset(0); });
    store.on('leave', () => { store.views[store.p.cur] = { ...store.views[store.p.cur], frame: player.frame }; });
    store.on('seq', () => player.reset(store.views[store.p.cur]?.frame || 0));
    store.on('change', () => player.changed());
    store.on('media', () => player.changed());
    this.rides = new Rides(this);
    this.bakes = new Bakes(this);
  }

  get p() { return this.store.p; }
  get s() { return this.store.s; }
  get f() { return this.player.frame; }
  get sel() { return this.store.sel; }
  edit(...a) { return this.store.edit(...a); }
  setTool(id) { if (this.tool === id) return; this.tool = id; this.emit('tool', id); }
  setFocus(id) { if (this.focus === id) return; this.focus = id; this.emit('focus', id); }
  tc(f, style = prefs.tc) { return timecode(f, this.s?.fps || 30, style); }
  sec(sec) { return nearFrame(sec, this.s.fps); }

  /** 一覧に出す小さな絵 */
  async #thumb() {
    const { s } = this, len = lengthOf(s);
    if (!len || this.busy || this.player.playing) return this.thumbNow || null;
    try {
      const k = 320 / Math.max(s.w, s.h), f = Math.min(len - 1, Math.max(0, this.f >= len ? 0 : this.f || Math.round(len * 0.1)));
      const c = await renderStill({ p: this.p, s, media: this.store.media, luts: this.store.luts, f, w: Math.round(s.w * k), h: Math.round(s.h * k) });
      this.thumbNow = c.toDataURL('image/jpeg', 0.72);
    } catch (e) { console.warn('一覧用の絵を作れませんでした', e); }
    return this.thumbNow || null;
  }

  // ---- 切る・消す ----

  /** 再生位置で切る。選んでいればそのクリップ、いなければ操作対象のトラック（all なら全部） */
  split(all = false, f = this.f) {
    const { s, store } = this, across = (c) => c.f < f && f < O.endOf(c), pool = O.allClips(s).filter(across);
    let ids = pool.filter((c) => this.sel.has(c.id)).map((c) => c.id);
    if (all) ids = pool.map((c) => c.id);
    else if (!ids.length) { const t = s.tracks.filter((x) => x.id === s.tv || x.id === s.ta).flatMap((x) => x.clips).filter(across), top = t.length ? t : pool.filter((c) => c.kind !== 'audio').slice(-1); ids = O.withLinked(s, (top.length ? top : pool).map((c) => c.id), { link: prefs.linked }); }
    if (!ids.length) { toast('ここには切れるクリップがありません。'); return; }
    this.edit('カット', (q) => { const made = O.razor(q, ids, f); if (!made.length) return false; if (store.sel.size) store.sel = new Set([...store.sel, ...made].filter((id) => { const c = O.find(q, id)?.c; return c && c.f >= f; })); return true; });
    store.emit('select');
  }
  /** 選んでいるものを消す */
  del(ripple = false) {
    const { store, s } = this, { pick } = store;
    if (pick?.kind === 'trans') { this.edit('トランジションを消す', (q) => { O.setTrans(q, pick.id, pick.side, null); }); store.choose(null); return; }
    if (pick?.kind === 'gap') { this.edit('すき間を詰める', (q) => (O.closeUp(q, pick.f, pick.e, new Set([pick.t])) ? true : false)) || toast('ほかのトラックのクリップと音ずれするため、詰められません。'); store.choose(null); return; }
    if (pick?.kind === 'mark') { this.edit('マーカーを消す', (q) => { q.marks = q.marks.filter((m) => m.id !== pick.id); }); store.choose(null); return; }
    if (pick?.kind === 'edge') { this.join(); return; }
    if (pick?.kind === 'key') { this.edit('キーフレームを消す', (q) => { const c = O.find(q, pick.id)?.c; if (c) for (const t of pick.ts) delKey(c, pick.path, t); }); store.pick = null; store.emit('select'); return; }
    if (pick?.kind === 'tkey') { this.edit('キーフレームを消す', (q) => { const x = holder(q, pick.id); if (x?.k) { for (const t of pick.ts) delKey(x, pick.path, t); if (!Object.keys(x.k).length) delete x.k; } }); store.choose(null); return; }
    if (!store.sel.size) { toast('消したいクリップを選んでください。'); return; }
    const ids = [...store.sel], at = Math.min(...store.clips.map((c) => c.f));
    if (ids.every((id) => O.find(s, id)?.t.lock)) { toast('ロックされているトラックのクリップは消せません。'); return; }
    this.edit(ripple ? '消して詰める' : '消す', (q) => { if (ripple) O.rippleRemove(q, ids); else O.remove(q, ids); });
    if (ripple && this.f > at && this.f > lengthOf(this.s)) this.player.seek(at);
  }
  /** 再生位置までの部分を削る。side は 'in'（頭側）か 'out'（後ろ側） */
  trimTo(side, ripple = true) {
    const { s, f, store } = this, hit = (c) => c.f <= f && f <= O.endOf(c) && (side === 'in' ? c.f < f : f < O.endOf(c));
    let list = store.clips.filter(hit);
    if (!list.length) list = (s.tracks.find((t) => t.id === s.tv)?.clips || []).filter(hit);
    if (!list.length) list = (s.tracks.find((t) => t.id === s.ta)?.clips || []).filter(hit);
    if (!list.length) { toast('再生位置にクリップがありません。'); return; }
    const c = list[0], ids = O.sameEdge(s, c.id, side, prefs.linked), d = side === 'in' ? f - c.f : f - O.endOf(c);
    this.edit(side === 'in' ? '頭を削る' : '後ろを削る', (q) => (O.trim(q, store.env, ids, side, d, ripple ? 'ripple' : 'trim') ? true : false));
    if (ripple && side === 'in') this.player.seek(c.f);
  }
  /** 選んでいる切れ目（または近い端）を、再生位置まで動かす */
  extend() {
    const { s, f, store } = this, { pick } = store;
    let id, side, mode = 'trim';
    if (pick?.kind === 'edge') ({ id, side, mode } = pick);
    else { const c = store.main || O.clipAt(s.tracks.find((t) => t.id === s.tv), Math.min(f, lengthOf(s) - 1)); if (!c) return; id = c.id; side = Math.abs(c.f - f) < Math.abs(O.endOf(c) - f) ? 'in' : 'out'; }
    const c = O.find(s, id)?.c;
    if (!c) return;
    const d = f - (side === 'in' ? c.f : O.endOf(c));
    if (!this.edit('端を再生位置まで', (q) => (O.trim(q, store.env, O.sameEdge(q, id, side, prefs.linked), side, d, mode) ? true : false))) toast('これ以上は伸ばせません。');
  }
  /** ids（同じ所にある端）の、切れ目の前と後ろの絵を並べて見せる。片方が空いていれば、クリップの端だけ */
  peekCut(ids, side) {
    const l = ids.map((id) => O.find(this.s, id)).filter(Boolean), hit = l.find((x) => x.t.type === 'v') || l[0];
    if (!hit) return;
    const { c, t } = hit, f = side === 'in' ? c.f : O.endOf(c), pair = t.type === 'v' && f > 0 && t.clips.some((x) => x !== c && (side === 'in' ? O.endOf(x) : x.f) === f);
    if (pair) this.player.peek(f - 1, f, ['前の終わり', '次の始まり']); else this.player.peek(side === 'in' ? f : f - 1);
  }
  /** 切れ目を2画面で見ながら、細かく直す（トリム）。切れ目を選んでいなければ、再生位置にいちばん近いものを選ぶ */
  trimMode() {
    const { store, s } = this;
    if (this.trimming && store.pick?.kind === 'edge') { store.select([]); return; }
    if (store.pick?.kind !== 'edge') {
      const on = store.clips.filter((c) => this.s.tracks.some((t) => !t.lock && t.type !== 'c' && t.clips.includes(c))), l = (on.length ? on : s.tracks.find((t) => t.id === s.tv && !t.lock)?.clips || []).flatMap((c) => [{ c, side: 'in', f: c.f }, { c, side: 'out', f: O.endOf(c) }]), two = ({ c, side, f }) => O.find(s, c.id).t.clips.some((x) => x !== c && (side === 'in' ? O.endOf(x) : x.f) === f);
      // 前後にクリップがある切れ目を先に選ぶ
      const e = l.sort((a, b) => Math.abs(a.f - this.f) - Math.abs(b.f - this.f) || two(b) - two(a))[0];
      if (!e) { toast('直したい切れ目の近くに、再生位置を合わせてください。'); return; }
      store.choose({ kind: 'edge', id: e.c.id, side: e.side, mode: two(e) ? 'roll' : 'ripple' });
    }
    this.trimming = true;
    this.#atCut();
  }
  #atCut() { const { pick } = this.store; if (pick?.kind !== 'edge' || !O.find(this.s, pick.id)) { this.trimming = false; return; } this.peekCut(O.sameEdge(this.s, pick.id, pick.side, prefs.linked), pick.side); }
  /** いまの状態でつなぎ直せる切れ目。切れ目を選んでいればそこ、クリップを選んでいればその間か両どなり、なければ再生位置にいちばん近い所 */
  get seams() {
    const { s, store } = this, { pick } = store, ok = (a, b) => O.seam(s, a, b) > 0;
    if (pick?.kind === 'edge') { const ids = new Set(O.sameEdge(s, pick.id, pick.side, prefs.linked)); return O.cutsIn(s, (a, b) => (pick.side === 'in' ? ids.has(b.id) : ids.has(a.id)) && ok(a, b)); }
    const sel = store.sel, among = O.cutsIn(s, (a, b) => sel.has(a.id) && sel.has(b.id) && ok(a, b));
    if (among.length || sel.size) return among.length ? among : O.cutsIn(s, (a, b) => (sel.has(a.id) || sel.has(b.id)) && ok(a, b));
    const near = O.cutsIn(s, (a, b) => Math.abs(b.f - this.f) <= this.sec(1)).sort((x, y) => Math.abs(x[1].f - this.f) - Math.abs(y[1].f - this.f));
    return near.filter(([a, b]) => b.f === near[0][1].f && ok(a, b));
  }
  /** 切っただけの所をつなぎ直して、1つのクリップに戻す */
  join() {
    const l = this.seams, odd = l.filter(([a, b]) => O.seam(this.s, a, b) === 1).length;
    if (!l.length) { toast('つなぎ直せる切れ目がありません。同じ素材が、途切れずに続いている所だけつなげます。'); return; }
    const keep = [...new Set(l.map(([a]) => a.id))], at = l[0][1].f;
    let n = 0;
    this.edit('切れ目をつなぎ直す', (q) => { n = O.heal(q, l.map(([a, b]) => [a.id, b.id])); return n > 0; });
    if (!n) return;
    this.store.select(keep.filter((id) => O.find(this.s, id)), { link: prefs.linked });
    if (!this.player.playing && Math.abs(this.f - at) > this.sec(3)) this.player.seek(at);
    if (odd) toast('前後で設定がちがったので、前のクリップの設定にそろえました。', { ms: 4200 });
  }
  /** 設定も同じまま切れている所を、全部つなぎ直す */
  joinAll() {
    const l = O.cutsIn(this.s, (a, b) => O.seam(this.s, a, b) === 2);
    if (!l.length) { toast('切っただけの所はありません。'); return; }
    this.edit('切っただけの所を全部つなぐ', (q) => { O.heal(q, l.map(([a, b]) => [a.id, b.id])); });
    this.store.select([]);
    toast(`${l.length}か所をつなぎ直しました。`);
  }
  /** 選んでいるクリップと同じ色（ラベル）のものを、全部選ぶ */
  sameLabel() {
    const on = new Set(this.store.clips.map(colorOf)), ids = O.allClips(this.s).filter((c) => on.has(colorOf(c))).map((c) => c.id);
    this.store.select(ids, { link: false });
    toast(`同じ色のクリップを${ids.length}個選びました。`, { ms: 1800 });
  }
  /** 直している切れ目の、前後1.5秒を再生する */
  playCut() { const { pick } = this.store, c = pick?.kind === 'edge' && O.find(this.s, pick.id)?.c, f = c && (pick.side === 'in' ? c.f : O.endOf(c)), m = this.sec(1.5); if (c) this.player.preview(Math.max(0, f - m), Math.min(lengthOf(this.s), f + m), this.player.frame); }
  /** 選んでいる切れ目を1コマずつ動かす */
  trimBy(d) {
    const { pick } = this.store;
    if (pick?.kind !== 'edge') return this.nudge(d);
    const g = this.edit('端を調整', (q) => O.trim(q, this.store.env, O.sameEdge(q, pick.id, pick.side, prefs.linked), pick.side, d, pick.mode) !== 0, { tag: 'trimby' });
    if (g) this.#atCut(); else toast('これ以上は動かせません。', { ms: 1400 });
  }
  /** Ctrl＋矢印：切れ目を選んでいればそれを、そうでなければ画面の上の位置を動かす */
  shift(dx, dy) {
    if (this.store.pick?.kind === 'edge') { if (dx) this.trimBy(dx); return; }
    const l = this.store.clips.filter(isVisual), { s } = this;
    if (!l.length) return;
    this.edit('位置を調整', (q) => { for (const c0 of l) { const c = O.find(q, c0.id).c, t = this.local(c); if (dx) setValue(c, 'x', t, valueAt(c, 'x', t) + dx / s.w); if (dy) setValue(c, 'y', t, valueAt(c, 'y', t) + dy / s.h); } }, { tag: 'shift' });
  }
  nudge(d) { if (this.sel.size) this.edit('位置を調整', (q) => { const r = O.move(q, [...this.sel], d, 0); return r.df !== 0; }, { tag: 'nudge' }); }
  nudgeTrack(d) { if (this.sel.size) this.edit('トラックを移動', (q) => { const r = O.move(q, [...this.sel], 0, d, { grab: this.store.main.id }); return r.dt !== 0; }); }
  slipBy(d) { if (this.sel.size) this.edit('中身をずらす', (q) => O.slip(q, this.store.env, [...this.sel], d) !== 0, { tag: 'slip' }); }
  closeGap() {
    const { s, f, store } = this, t = s.tracks.find((x) => x.id === (store.pick?.kind === 'gap' ? store.pick.t : s.tv)), g = store.pick?.kind === 'gap' ? store.pick : O.gapAt(t, f) || O.gapsOf(t)[0];
    if (!g) { toast('すき間はありません。'); return; }
    this.edit('すき間を詰める', (q) => O.closeUp(q, g.f, g.e, new Set([t.id])) > 0) || toast('ほかのトラックのクリップと音ずれするため、詰められません。');
    store.choose(null);
  }
  /** すべてのすき間を詰める */
  closeAll(tid = this.s.tv) { let n = 0; this.edit('すき間を全部詰める', (q) => { n = O.closeGaps(q, q.tracks.find((t) => t.id === tid)); return n > 0; }); toast(n ? `${n}か所のすき間を詰めました。` : '詰められるすき間はありません。'); }

  // ---- 選ぶ ----

  selectAll() { const ids = this.s.tracks.filter((t) => !t.lock).flatMap((t) => t.clips.map((c) => c.id)); this.store.select(ids); }
  selectFrom(f, dir = 1, tid = null) { this.store.select(this.s.tracks.filter((t) => !t.lock && (!tid || t.id === tid)).flatMap((t) => t.clips.filter((c) => (dir > 0 ? c.f >= f : O.endOf(c) <= f)).map((c) => c.id)), { link: !tid }); }
  selectAt() { const { s, f } = this, c = [...s.tracks.filter((t) => t.type === 'v')].reverse().map((t) => O.clipAt(t, f)).find(Boolean) || s.tracks.filter((t) => t.type === 'a').map((t) => O.clipAt(t, f)).find(Boolean); if (c) this.store.select(c.id); }

  // ---- 写す・貼る ----

  copy() { const c = O.copyClips(this.s, [...this.sel]); if (!c) { toast('写したいクリップを選んでください。'); return false; } this.store.clip = c; this.store.attrs = structuredClone(this.store.main); this.emit('clip'); return true; }
  cut() { if (this.copy()) { const ids = [...this.sel]; this.edit('切り取り', (q) => { O.remove(q, ids); }); } }
  paste(mode = 'over', f = this.f) {
    const { clip } = this.store;
    if (!clip) { toast('先にクリップを写して（コピーして）ください。'); return; }
    let ids;
    this.edit(mode === 'insert' ? '差しこみで貼りつけ' : '貼りつけ', (q, p) => { const list = clip.list.filter((x) => !x.c.seq || seqOf(p, x.c.seq)); if (!list.length) return false; ids = O.paste(q, { ...clip, list }, f, { mode }); return true; });
    if (!ids) { toast('貼りつけられるクリップがありません。'); return; }
    this.store.select(ids, { link: false });
    this.player.seek(Math.max(...ids.map((id) => O.endOf(O.find(this.s, id).c))));
  }
  /** すぐ後ろに写しを置く。ふさがっていれば、上の空いたトラックに */
  duplicate() { if (!this.sel.size) return; const at = Math.max(...this.store.clips.map(O.endOf)); let ids; this.edit('複製', (q) => { ids = O.duplicate(q, [...this.sel], at, { avoid: true }); }); this.store.select(ids, { link: false }); }
  pasteAttrs(which) { const src = this.store.attrs; if (!src) { toast('先に、もとにするクリップを写して（コピーして）ください。'); return; } this.edit('属性を貼りつけ', (q) => { O.pasteAttrs(q, src, [...this.sel], which); }); }

  // ---- 置く ----

  /** まだ何も置いていなければ、最初の素材に画面の大きさとコマ数を合わせる */
  #match(q, m) {
    if (!m || m.kind === 'audio' || q.fixed || O.allClips(q).length) return null;
    const was = { w: q.w, h: q.h, fps: q.fps }, now = settingsFrom(m);
    if (m.kind === 'image') now.fps = q.fps;
    Object.assign(q, now);
    return was.w !== now.w || was.h !== now.h || was.fps !== now.fps ? { was, now } : null;
  }
  /**
   * 素材を置く。items … [{ media, from, to, part }] や [{ seq }]。f を省くと再生位置。
   * mode … 'over' / 'insert' / 'end'（いちばん後ろ）
   */
  put(items, { f = null, mode = 'over', tv, ta, avoid = false, seek = true, label = '素材を置く' } = {}) {
    let ids = [], changed = null, end = 0;
    const ok = this.edit(label, (q, p) => {
      const first = items.map((x) => this.store.medias.get(x.media)).find((m) => m && m.kind !== 'audio');
      changed = this.#match(q, first);
      let at = mode === 'end' ? lengthOf(q) : (f ?? this.f);
      if (tv === 'new') tv = O.addTrack(q, 'v').id;
      if (ta === 'new') ta = O.addTrack(q, 'a').id;
      for (const it of items) {
        const clips = this.clipsOf(it, q, p);
        if (!clips.length) continue;
        const made = O.insertClips(q, clips, at, { mode: mode === 'insert' ? 'insert' : 'over', tv, ta, avoid });
        ids.push(...made);
        at += Math.max(...clips.map((c) => c.f + c.n));
      }
      end = at;
      return ids.length > 0;
    });
    if (!ok) return [];
    this.store.select(ids, { link: false });
    // 置いたら、次のキー操作はタイムラインに効くように
    this.setFocus('timeline');
    if (this.bin?.el.contains(document.activeElement)) this.tl?.body?.focus({ preventScroll: true });
    if (seek) this.player.seek(mode === 'end' ? O.find(this.s, ids[0]).c.f : f === null ? end : f);
    if (changed) { this.emit('size'); toast(`画面を素材に合わせました（${changed.now.w}×${changed.now.h}・${changed.now.fps}コマ）。`, { action: { text: '元の大きさに', run: () => this.edit('画面の設定', (q) => { Object.assign(q, { w: changed.was.w, h: changed.was.h, fixed: true }); }) } }); }
    return ids;
  }
  /** 素材・シーケンス・作ったものから、置けるクリップを作る */
  clipsOf(it, q = this.s, p = this.p) {
    if (it.clips) return it.clips.map((c) => ({ ...structuredClone(c), id: uid() }));
    if (it.seq) {
      const inner = seqOf(p, it.seq);
      if (!inner || !this.store.canNest(it.seq)) { toast('シーケンスの中に、自分自身を入れることはできません。', { bad: true }); return []; }
      const all = lengthOf(inner) / exact(inner.fps), from = clamp(it.from ?? 0, 0, all), n = Math.max(1, Math.round((clamp(it.to ?? all, from, all) - from) * exact(q.fps))), same = { seq: inner.id, name: inner.name, n, in: from, label: inner.label || '', link: uid() };
      if (inner.multi && camsOf(inner).length) { const l = camClips(p, inner, { n, from }).filter((c) => it.part !== (c.kind === 'audio' ? 'v' : 'a')); return l.length > 1 ? l : l.map((c) => ({ ...c, link: null })); }
      const sound = O.tracksOf(inner, 'a').some((t) => t.clips.length) || inner.tracks.some((t) => t.clips.some((c) => c.kind === 'seq')), l = [it.part !== 'a' && newClip('seq', same), it.part !== 'v' && sound && newClip('audio', same)].filter(Boolean);
      return l.length > 1 ? l : l.map((c) => ({ ...c, link: null }));
    }
    const m = this.store.medias.get(it.media);
    if (!m) return [];
    let l = clipsFrom(m, q.fps, { from: it.from ?? 0, to: it.to ?? m.duration });
    if (m.kind === 'image') l[0].n = nearFrame(prefs.still, q.fps);
    if (it.part) l = l.filter((c) => typeOf(c.kind) === it.part).map((c) => ({ ...c, link: null }));
    const a = this.p.assets.find((x) => x.id === it.asset) || this.store.assetOf(m.id);
    return l.map((c) => ({ ...c, name: a?.name?.replace(/\.[^.]+$/, '') || c.name, label: a?.label || '' }));
  }
  /** 素材の一部を、名前をつけて別の素材として登録する。list … { media, from, to（秒）, name } */
  addParts(list, { bin, quiet = false, tag } = {}) {
    const made = list.map((x) => {
      const m = this.store.medias.get(x.media), a = m && this.store.assetOf(x.media);
      if (!a || m.kind === 'image') return null;
      const fps = m.kind === 'video' ? exact(nearestFps(m.fps) || 30) : 30, lo = clamp(Math.round(Math.min(x.from, x.to) * fps), 0, Math.max(0, Math.floor(m.duration * fps) - 1)), hi = clamp(Math.round(Math.max(x.from, x.to) * fps), lo + 1, Math.max(lo + 1, Math.ceil(m.duration * fps)));
      return { id: uid(), media: x.media, name: x.name, bin: bin !== undefined ? bin : a.bin || null, label: x.label ?? a.label ?? '', note: '', at: Date.now(), sub: true, in: lo, out: hi };
    }).filter(Boolean);
    if (!made.length) { toast('動画や音の、使う範囲を決めてから登録してください。'); return []; }
    this.edit(made.length > 1 ? `素材の一部を${made.length}個登録` : '素材の一部を登録', (q, p) => { p.assets.push(...made.map((x) => ({ ...x }))); }, { tag });
    if (!quiet) toast(made.length > 1 ? `${made.length}個を、別の素材として登録しました。` : `「${made[0].name}」を、別の素材として登録しました。`, { action: { text: '見る', run: () => this.emit('reveal', made[0].id) } });
    return made.map((x) => x.id);
  }
  /** 素材ビューアーで決めた範囲か、タイムラインで選んだクリップの範囲を、別の素材にする */
  async subclip() {
    const { store, sm } = this, src = this.focus === 'source' && sm?.media && sm.seq;
    if (src) {
      if (src.in === null && src.out === null) { toast('先に、素材ビューアーで使う範囲（イン・アウト）を決めてください。'); return; }
      const x = sm.item(), base = store.assetOf(x.media)?.name.replace(/\.[^.]+$/, '') || '素材', name = await askText({ title: '素材の一部を登録', value: this.freeName(base), ok: '登録' });
      if (name) this.addParts([{ ...x, name }]);
      return;
    }
    const fps = exact(this.s.fps), seen = new Set(), l = store.clips.filter((c) => c.media && c.speed > 0).sort((a, b) => a.f - b.f || (a.kind === 'audio') - (b.kind === 'audio')).filter((c) => { const k = c.link || c.id; if (seen.has(k)) return false; seen.add(k); return true; });
    if (!l.length) { toast('登録したい動画や音のクリップを選んでください。'); return; }
    if (l.length === 1) { const c = l[0], name = await askText({ title: '素材の一部を登録', value: this.freeName(c.name), ok: '登録' }); if (name) this.addParts([{ media: c.media, from: c.in, to: srcAt(c, c.n / fps), name }]); return; }
    const n = new Map();
    this.addParts(l.map((c) => { const i = (n.get(c.name) || 0) + 1; n.set(c.name, i); return { media: c.media, from: c.in, to: srcAt(c, c.n / fps), name: `${c.name} ${i}`, label: c.label }; }));
  }
  /** ほかの素材と重ならない名前（〜 2、〜 3 …） */
  freeName(base) { const have = new Set(this.p.assets.map((a) => a.name)); base = base.replace(/ \d+$/, ''); for (let i = 1; ; i++) { const n = `${base} ${i}`; if (!have.has(n)) return n; } }
  /** 作ったクリップを、再生位置の空いているトラックに重ねる */
  over(clips, { label, f = this.f, from = null, seek = false } = {}) {
    let ids;
    this.edit(label, (q) => {
      const vs = O.tracksOf(q, 'v'), top = vs.findLastIndex((t) => t.clips.some((c) => c.f < f + Math.max(...clips.map((x) => x.f + x.n)) && O.endOf(c) > f));
      let i = from ?? Math.max(top + 1, 0);
      const list = [];
      for (const c of clips) { const o = { ...c, f: c.f + f }, type = typeOf(o.kind), t = type === 'v' ? O.freeTrack(q, 'v', o.f, O.endOf(o), i) : O.freeTrack(q, type, o.f, O.endOf(o)); if (type === 'v' && !clips.some((x) => x !== c && x.f !== c.f)) i = O.tracksOf(q, 'v').indexOf(t) + 1; list.push({ c: o, t }); O.place(q, [list.at(-1)], 'over'); }
      ids = list.map((x) => x.c.id);
    });
    this.store.select(ids, { link: false });
    if (seek) this.player.seek(f);
    return ids;
  }
  /** ドラッグして運んでいるものから、置く形のクリップを作る */
  making(it) {
    const { s } = this, n = nearFrame(4, s.fps);
    switch (it.kind) {
      case 'media': case 'seq': { const out = []; let at = 0; for (const x of it.items) { const l = this.clipsOf(x); out.push(...l.map((c) => ({ ...c, f: c.f + at }))); at += Math.max(0, ...l.map((c) => c.f + c.n)); } return out; }
      case 'template': return fromTemplate(it.id, s);
      case 'text': return [newClip('text', { t: { ...TEXT, sh: 55, size: 8, ...(it.t || {}), s: it.s || '文字を入力' }, n, name: it.s || '文字' })];
      case 'stamp': return [newClip('text', { t: { ...TEXT, size: 20, s: it.s, emoji: true }, n, name: it.s })];
      case 'shape': return [newClip('shape', { s: it.s, n, name: it.name })];
      case 'color': return [newClip('color', { color: it.color || '#000000', n: nearFrame(5, s.fps), name: '単色' })];
      case 'adjust': return [newClip('adjust', { n: nearFrame(5, s.fps), name: '調整レイヤー' })];
      default: return [];
    }
  }
  /** タイムラインの決まった場所に落とされたとき。g … { f, vt, at, insert } */
  landed(it, g) {
    if (it.kind === 'media' || it.kind === 'seq') { this.put(it.items, { f: g.f, mode: g.insert ? 'insert' : 'over', tv: g.hasV ? g.vt : undefined, ta: g.hasA ? g.at : undefined, seek: false }); return; }
    const made = this.making(it), i = g.vt === 'new' ? O.tracksOf(this.s, 'v').length : O.tracksOf(this.s, 'v').findIndex((t) => t.id === g.vt);
    if (g.insert) this.edit(`${it.name}を差しこむ`, (q) => { O.openUp(q, g.f, Math.max(...made.map((c) => c.f + c.n)), new Set(O.tracksOf(q, 'v').slice(i).map((t) => t.id))); });
    if (made.length === 1 && !g.insert && i < O.tracksOf(this.s, 'v').length) { const c = { ...made[0], f: g.f }; this.edit(`${it.name}を追加`, (q) => { O.place(q, [{ c, t: O.tracksOf(q, 'v')[i] }], 'over'); }); this.store.select(c.id, { link: false }); } else this.over(made, { label: `${it.name}を追加`, f: g.f, from: i });
  }
  /** 命令を実行する */
  run(id) { const c = this.cmds?.find((x) => x.id === id); if (!c || (c.on && !c.on())) return false; c.run(); this.emit('ran', id); return true; }
  /** 右クリックの一覧。画面側（cmds.js）が中身を決める */
  menu() {}

  addText(s = '文字を入力', { style = null, at = null, emoji = false, n = nearFrame(4, this.s.fps) } = {}) {
    const t = { ...TEXT, sh: emoji ? 0 : 55, size: emoji ? 20 : 8, ...(style || {}), s, emoji }, c = newClip('text', { t, n, name: s.slice(0, 20), ...(at ? { x: at[0], y: at[1] } : {}) });
    return this.over([c], { label: emoji ? 'スタンプを追加' : '文字を追加' })[0];
  }
  addTemplate(id) { return this.over(fromTemplate(id, this.s), { label: 'テロップを追加' }); }
  addShape(s, o = {}) { return this.over([newClip('shape', { s, n: nearFrame(4, this.s.fps), name: '図形', ...o })], { label: '図形を追加' })[0]; }
  addColor(color = '#000000', o = {}) { return this.over([newClip('color', { color, n: nearFrame(5, this.s.fps), name: '単色', ...o })], { label: '単色を追加' })[0]; }
  addAdjust() { const { s } = this, r = this.range(), f = s.in !== null && s.out !== null ? s.in : this.f; return this.over([newClip('adjust', { n: s.in !== null && s.out !== null ? r.to - r.from : nearFrame(5, s.fps), name: '調整レイヤー' })], { label: '調整レイヤーを追加', f })[0]; }

  // ---- 効果 ----

  /** 映像エフェクトをつける。ids を省くと、選んでいるクリップ */
  addFx(type, ids = [...this.sel], p = {}) {
    if (type === 'matte' && !p.track) return this.matte(true, ids);
    const def = fxOf(type), list = this.#take(ids, (c) => isVisual(c));
    if (!def || !list.length) { toast('エフェクトをつけたい映像を選んでください。'); return null; }
    if (def.made) { const v = list.filter((x) => O.find(this.s, x).c.kind === 'video'); if (!v.length) { toast(`${def.name}は、動画につけられます。`); return null; } this.emit('auto', def.made, { ids: v }); return null; }
    let id;
    this.edit(`${def.name}を追加`, (q) => { for (const x of list) { const c = O.find(q, x)?.c; if (!c) continue; if (type === 'color' && c.fx.some((e) => e.type === 'color')) { Object.assign(c.fx.find((e) => e.type === 'color').p, p); continue; } c.fx.push({ id: (id = uid()), type, on: true, p: { ...fxDefaults(type), ...structuredClone(p) } }); } });
    prefs.recentFx = [type, ...prefs.recentFx.filter((x) => x !== type)].slice(0, 12);
    this.store.pref('recentFx', prefs.recentFx);
    this.emit('added', { id, kind: 'fx' });
    return id;
  }
  /** 切り抜いているか（選んでいる映像か、形に使っている文字・図形） */
  get matted() { const { s } = this; return this.store.clips.flatMap((c) => { const t = O.find(s, c.id).t; return [c, ...O.tracksOf(s, 'v').flatMap((q) => q.clips).filter((x) => x.f < O.endOf(c) && c.f < O.endOf(x) && x.fx.some((e) => e.type === 'matte' && e.p.track === t.id))]; }).filter((c) => c.fx?.some((e) => e.type === 'matte')); }
  /** 上に重なっている文字や図形の形で、下の映像を切り抜く。on を省くと、切り抜いてあればやめる */
  matte(on = !this.matted.length, ids = [...this.sel]) {
    const { s } = this, vs = O.tracksOf(s, 'v'), at = (c) => vs.findIndex((t) => t.clips.includes(c)), meet = (a, b) => a.f < O.endOf(b) && b.f < O.endOf(a);
    if (!on) { const l = this.matted.map((c) => c.id); this.edit('切り抜きをやめる', (q) => { for (const id of l) { const c = O.find(q, id).c; for (const e of c.fx) if (e.type === 'matte') dropKeys(c, `fx.${e.id}`); c.fx = c.fx.filter((e) => e.type !== 'matte'); } }); return null; }
    const l = ids.map((id) => O.find(s, id)?.c).filter((c) => c && isVisual(c)).sort((a, b) => at(a) - at(b)), c = l[0];
    if (!c) { toast('切り抜きたい映像か、形にする文字・図形を選んでください。'); return null; }
    let top = l.at(-1), low = l.filter((x) => at(x) < at(top));
    if (!low.length) { // 1つだけ選んでいるとき。文字と図形は「形」に、ほかは「中身」にする
      const up = vs.slice(at(c) + 1).find((t) => t.clips.some((x) => meet(x, c))), down = vs.slice(0, at(c)).findLast((t) => t.clips.some((x) => meet(x, c)));
      if (down && (['text', 'shape'].includes(c.kind) || !up)) low = down.clips.filter((x) => meet(x, c)); else if (up) { top = up.clips.find((x) => meet(x, c)); low = l; } else { toast('切り抜くには、映像と、その上のトラックに重ねた文字や図形が必要です。'); return null; }
    }
    const track = vs[at(top)].id, go = low.map((x) => x.id);
    let id;
    this.edit('形で切り抜く', (q) => { for (const x of go) { const k = O.find(q, x).c, e = k.fx.find((y) => y.type === 'matte'); if (e) { e.on = true; e.p.track = track; id = e.id; } else k.fx.push({ id: (id = uid()), type: 'matte', on: true, p: { ...fxDefaults('matte'), track } }); } });
    this.store.select(go);
    this.emit('added', { id, kind: 'fx' });
    toast(`「${(top.name || KIND_NAME[top.kind]).slice(0, 12)}」の形で切り抜きました。映像は、その形が出ている間だけ見えます。`, { ms: 4200 });
    return id;
  }
  addAfx(list, ids = [...this.sel], label = null) {
    const to = this.#take(ids, (c) => c.kind === 'audio');
    if (!to.length) { toast('音声エフェクトをつけたい音声を選んでください。'); return; }
    this.edit(label || `${afxOf(list[0][0]).name}を追加`, (q) => { for (const x of to) { const c = O.find(q, x)?.c; c?.afx.push(...list.map(([type, p]) => ({ id: uid(), type, on: true, p: { ...afxDefaults(type), ...structuredClone(p) } }))); } });
    this.emit('added', { kind: 'afx' });
  }
  addAfxPreset(i, ids) { const x = AFX_PRESETS[i]; this.addAfx(x.fx, ids, `${x.name}を追加`); }
  /** ルックを当てる（カラーエフェクトの設定の1つ） */
  setLook(id, ids = [...this.sel]) { const l = lookOf(id); this.addFx('color', ids, { look: id, lookA: 100, ...(l?.extra || {}) }); }
  /** いまの見た目のまま、カラーの設定を読み書きする */
  gradeOf(c) { return c?.fx?.find((e) => e.type === 'color') || null; }
  gradeId(c) { return this.gradeOf(c)?.id || 'g' + c.id; }
  /** カラーの設定がなければ、初期値で足す */
  readyGrade(c) { let e = this.gradeOf(c); if (!e) { e = { id: 'g' + c.id, type: 'color', on: true, p: gradeDefaults() }; c.fx.push(e); } return e; }
  setGrade(patch, label, tag, list = [...this.sel]) {
    const ids = this.#take(list, isVisual);
    if (!ids.length) return;
    this.edit(label, (q) => { for (const id of ids) { const c = O.find(q, id)?.c, e = this.readyGrade(c); e.on = true; for (const k in patch) setValue(c, `fx.${e.id}.p.${k}`, this.local(c), structuredClone(patch[k])); } }, { tag });
  }
  #take(ids, ok) { const { s } = this, out = new Set(); for (const id of ids) { const c = O.find(s, id)?.c; if (!c) continue; if (ok(c)) out.add(id); else if (c.link) for (const x of O.withLinked(s, [id])) if (ok(O.find(s, x).c)) out.add(x); } return [...out]; }
  /**
   * トランジションをつける。切れ目 → 選んでいるクリップの両端 → 再生位置に近い切れ目、の順に探す。
   * type … 映像の種類（null でいつもの種類）。sound … true で音だけ、文字列なら音の種類、null で（type がなければ）両方
   */
  addTrans(type = null, { sound = null } = {}) {
    const { s, store, f } = this, { pick } = store, n = nearFrame(prefs.transN, s.fps), marks = new Map(), wantA = sound === true || typeof sound === 'string' || (sound === null && type === null), wantV = sound !== true && typeof sound !== 'string';
    const add = (id, side) => { const hit = O.find(s, id); if (!hit || hit.t.lock || hit.t.type === 'c') return; const next = side === 'to' && O.nextOf(hit.t, hit.c); if (next) marks.set(next.id + 'ti', [next.id, 'ti']); else marks.set(id + side, [id, side]); };
    const both = (id, side) => { for (const x of O.sameEdge(s, id, side === 'ti' ? 'in' : 'out', prefs.linked)) add(x, side); };
    if (pick?.kind === 'edge') both(pick.id, pick.side === 'in' ? 'ti' : 'to');
    else if (store.sel.size) for (const c of store.clips) { add(c.id, 'ti'); add(c.id, 'to'); } else {
      const near = s.tracks.find((x) => x.id === s.tv).clips.flatMap((c) => [[c, 'ti', c.f], [c, 'to', O.endOf(c)]]).sort((a, b) => Math.abs(a[2] - f) - Math.abs(b[2] - f))[0];
      if (near) both(near[0].id, near[1]);
    }
    let done = 0, last = null;
    this.edit('トランジション', (q) => {
      for (const [id, side] of marks.values()) {
        const isA = O.find(q, id).t.type === 'a';
        if (isA ? !wantA : !wantV) continue;
        const x = isA ? (typeof sound === 'string' ? sound : prefs.transA) : type || prefs.transV;
        O.setTrans(q, id, side, { type: x, n: Math.max(2, type && !isA ? nearFrame(transOf(x).dur * prefs.transN, q.fps) : n), p: isA ? {} : transDefaults(x) });
        done++;
        if (!last || (last.isA && !isA)) last = { id, side, isA };
      }
      return done > 0;
    });
    if (!done) toast('トランジションをつける切れ目を選んでください。'); else this.emit('added', { kind: 'trans', ...last });
  }

  /** 選んでいるトランジションを、別の種類に変える */
  swapTrans(type) { const { pick } = this.store; if (pick?.kind !== 'trans') return; this.edit('トランジションの種類', (q) => { const c = O.find(q, pick.id)?.c, x = c?.[pick.side]; if (x) Object.assign(x, { type, p: transDefaults(type) }); }); this.store.choose(pick); this.emit('added', { kind: 'trans', id: pick.id, side: pick.side }); }
  /** 選んでいるキーフレームの、次までの進み方を変える */
  easeKeys(e) { const { pick } = this.store, of = { key: (q) => O.find(q, pick.id)?.c, tkey: (q) => holder(q, pick.id) }[pick?.kind]; if (of) this.edit('進み方', (q) => { for (const x of of(q)?.k?.[pick.path] || []) if (pick.ts.includes(x.t)) x.e = structuredClone(e); }); }

  // ---- 速さ・まとめ ----

  setSpeed(o, label = '速さ') { const ids = [...this.sel]; return this.edit(label, (q) => { O.setSpeed(q, this.store.env, ids, o); }); }
  freeze(sec = 2) { const c = this.store.clips.find((x) => x.kind === 'video') || O.tracksOf(this.s, 'v').map((t) => O.clipAt(t, this.f)).findLast((x) => x?.kind === 'video'); if (!c || this.f < c.f || this.f >= O.endOf(c)) { toast('止めたい場面に再生位置を合わせてください。'); return; } let id; this.edit('静止画をはさむ', (q) => { id = O.freeze(q, c.id, this.f, nearFrame(sec, q.fps)); return !!id; }); if (id) this.store.select(id); }
  link() { const ids = [...this.sel], on = this.store.clips.some((c) => c.link); this.edit(on ? 'リンクを解除' : 'リンク', (q) => { if (on) O.unlink(q, ids); else return O.link(q, ids); }); }
  group() { const ids = [...this.sel]; if (ids.length > 1) this.edit('グループ', (q) => O.group(q, ids)); }
  ungroup() { const ids = [...this.sel]; this.edit('グループを解除', (q) => O.ungroup(q, ids)); }
  toggleOff() { const l = this.store.clips, on = l.some((c) => c.off), ids = l.map((c) => c.id); if (ids.length) this.edit(on ? '有効にする' : '無効にする', (q) => { for (const id of ids) O.find(q, id).c.off = !on; }); }
  async nest() { if (!this.sel.size) { toast('まとめたいクリップを選んでください。'); return; } const name = await askText({ title: 'ネストの名前', value: `ネスト ${this.p.seqs.length}` }); if (!name) return; const ids = [...this.sel]; let made; this.edit('ネスト化', (q, p) => { made = O.nest(p, q, ids, name); return !!made; }); if (made) this.store.select(made); }
  // ---- カメラの切りかえ ----

  /** 再生位置にあるカメラの束 { c, t, q }。なければ null */
  get cam() { return this.s ? camAt(this.p, this.s, this.f) : null; }
  /** 再生位置のカメラを n 番目（0から）に替える。再生中と cut のときは、そこで切って後ろ側だけを替える */
  camTo(n, { cut = this.player.playing || prefs.camCut } = {}) {
    const { cam, f } = this, to = cam && camsOf(cam.q)[n];
    if (!cam) { toast('再生位置に、カメラの束がありません。'); return false; }
    if (!to || camOf(cam.q, cam.c) === to.id) return !!to;
    return !!this.edit(`カメラ${n + 1}に切りかえ`, (q, p) => !!switchCam(p, q, f, to.id, cut));
  }
  /** 選んでいるクリップ（ids）のカメラを id に替える */
  setCam(id, ids = [...this.sel]) { this.edit('カメラを替える', (q, p) => setCam(p, q, ids, id)); }
  /** 選んでいる（なければ再生位置の）カメラの束を、中の素材のクリップに置きかえる */
  flatCam() {
    const ids = this.store.clips.filter((c) => c.seq && seqOf(this.p, c.seq)?.multi).map((c) => c.id), l = ids.length ? ids : this.cam ? [this.cam.c.id] : [];
    if (!l.length) { toast('ばらしたいカメラの束を選んでください。'); return; }
    let r;
    this.edit('カメラの束をばらす', (q, p) => { r = flatten(p, q, l); return r.ids.length > 0; });
    if (r.ids.length) this.store.select(r.ids, { link: false });
    if (r.left) toast(r.ids.length ? `${r.left}個は、そのままでは置きかえられないので残しました（速さを変えたものや、束の中と外の両方で効果をつけたもの）。` : 'この束は、そのままでは置きかえられません（速さを変えたものや、束の中と外の両方で効果をつけたもの、いくつもの音をまぜているもの）。', { ms: 6000 });
  }
  /** タイムラインで重ねて選んだクリップを、いまの並びのままカメラの束にする */
  toCams() {
    const { s } = this, ids = [...this.sel], on = O.tracksOf(s, 'v').filter((t) => !t.lock && t.clips.some((c) => ids.includes(c.id)));
    if (on.length < 2) return false;
    let made = null;
    this.edit('カメラの束にする', (q, p) => {
      made = O.nest(p, q, ids, `カメラの束 ${p.seqs.filter((x) => x.multi).length + 1}`);
      if (!made) return false;
      const inner = p.seqs.at(-1);
      for (const t of inner.tracks) if (t.clips.length) t.name = t.clips[0].name || t.name;
      setMulti(p, inner, true);
      setSound(p, inner, camsOf(inner).find((x) => x.a)?.a.id || 'all');
      return true;
    });
    if (made) { this.store.select(made); this.emit('open', 'cams'); }
    return !!made;
  }

  setLabel(color) { const ids = [...this.sel]; this.edit('ラベルの色', (q) => { for (const id of ids) O.find(q, id).c.label = color; }); }
  rename(id) { const c = O.find(this.s, id)?.c; if (c) askText({ title: 'クリップの名前', value: c.name }).then((v) => v && this.edit('名前の変更', (q) => { for (const x of O.withLinked(q, [id])) O.find(q, x).c.name = v; })); }

  // ---- イン・アウト、マーカー ----

  mark(side, f = this.f) { this.edit(side === 'in' ? 'インをマーク' : 'アウトをマーク', (q) => { q[side] = f; if (q.in !== null && q.out !== null && q.in >= q.out) q[side === 'in' ? 'out' : 'in'] = null; }, { tag: 'mark' + side }); }
  markClip() { const l = this.store.clips.length ? this.store.clips : [O.clipAt(this.s.tracks.find((t) => t.id === this.s.tv), this.f)].filter(Boolean); if (l.length) this.edit('クリップをマーク', (q) => { q.in = Math.min(...l.map((c) => c.f)); q.out = Math.max(...l.map(O.endOf)); }); }
  clearMarks() { this.edit('イン・アウトを消去', (q) => { q.in = q.out = null; }); }
  range() { const { s } = this, len = lengthOf(s); return { from: s.in ?? 0, to: Math.min(s.out ?? len, Math.max(len, s.out ?? 0)), set: s.in !== null || s.out !== null }; }
  /** イン〜アウトの中身を取る。ripple なら詰める */
  lift(ripple) { const { from, to, set } = this.range(); if (!set) { toast('先に、取りたい範囲をイン（I）とアウト（O）で決めてください。'); return; } this.edit(ripple ? '抽出' : 'リフト', (q) => { O.cutOut(q, from, to, { ripple }); q.in = q.out = null; }); this.player.seek(from); }
  addMark(f = this.f, o = {}) { const old = this.s.marks.find((m) => m.f === f); if (old) { this.store.choose({ kind: 'mark', id: old.id }); return old.id; } const id = uid(); this.edit('マーカーを追加', (q) => { q.marks.push({ id, f, n: 0, name: '', note: '', color: '#46a86e', ...o }); q.marks.sort((a, b) => a.f - b.f); }); return id; }

  // ---- 移動 ----

  /** 前後の切れ目・マーカーへ */
  jump(dir, marks = false) {
    const { s, f } = this, set = new Set();
    if (marks) for (const m of s.marks) { set.add(m.f); if (m.n) set.add(m.f + m.n); } else { const ts = s.tracks.filter((t) => t.id === s.tv || t.id === s.ta || this.store.clips.some((c) => t.clips.includes(c))); for (const t of ts.some((x) => x.clips.length) ? ts : s.tracks) for (const c of t.clips) { set.add(c.f); set.add(O.endOf(c)); } set.add(0); }
    const list = [...set].sort((a, b) => a - b), to = dir > 0 ? list.find((x) => x > f) : list.findLast((x) => x < f);
    if (to !== undefined) this.player.seek(to);
  }

  // ---- 値とキーフレーム ----

  /** クリップの中での、いまのコマ（キーフレームの時刻） */
  local(c, f = this.f) { return clamp(f, c.f, c.f + c.n - 1) - c.f + c.z; }
  valueOf(c, path) { return valueAt(c, path, this.local(c)); }
  /** 選んでいる同じ種類のクリップ全部の値を変える */
  setProp(path, v, { label = '設定', tag = null, ids = null, like = null } = {}) {
    const main = like || this.store.main;
    if (!main) return;
    const list = ids || this.store.clips.filter((c) => c === main || (c.kind === main.kind || (isVisual(c) && isVisual(main))) && !/^(fx|afx|masks)\./.test(path)).map((c) => c.id), fn = typeof v === 'function' ? v : () => v;
    this.edit(label, (q) => { for (const id of list) { const c = O.find(q, id)?.c; if (c && getAt(c, path) !== undefined) setValue(c, path, this.local(c), fn(valueAt(c, path, this.local(c)), c)); } }, { tag });
  }
  /** 構造の変更（エフェクトの並びなど） */
  tweak(label, fn, { tag = null, ids = null } = {}) { const list = ids || [this.store.main?.id].filter(Boolean); return this.edit(label, (q) => { for (const id of list) { const c = O.find(q, id)?.c; if (c) fn(c, q); } }, { tag }); }
  toggleKey(path, c = this.store.main) { this.tweak('アニメーション', (x) => toggleAnim(x, path, this.local(x)), { ids: [c.id] }); }
  addKey(path, c = this.store.main) { this.tweak('キーフレーム', (x) => { const t = this.local(x), hit = keyAt(x, path, t); if (hit) { const keys = x.k[path]; if (keys.length === 1) toggleAnim(x, path, t); else keys.splice(keys.indexOf(hit), 1); } else setKey(x, path, t, valueAt(x, path, t)); }, { ids: [c.id] }); }
  dropFx(id, kind = 'fx') { this.tweak('エフェクトを消す', (c) => { c[kind] = c[kind].filter((e) => e.id !== id); dropKeys(c, `${kind}.${id}`); }); }

  // ---- シーケンス ----

  /** シーケンスを写して増やす。開いているシーケンスは、そのまま */
  dupSeq(ids = [this.s.id]) {
    const made = [];
    this.edit('シーケンスを複製', (s, p) => { for (const id of ids) { const q = seqOf(p, id), { seq } = O.copySeq(q, { name: freshName(p.seqs, `${q.name} のコピー`) }); p.seqs.splice(p.seqs.indexOf(q) + 1, 0, seq); made.push(seq.id); } });
    return this.#tellSeq(made);
  }
  #tellSeq(made) {
    const names = made.map((id) => `「${seqOf(this.p, id).name}」`);
    toast(names.length > 2 ? `シーケンスを${names.length}個作りました。` : `${names.join('と')}を作りました。`, { action: { text: 'ひらく', run: () => this.store.enter(made[0]) } });
    return made;
  }
  /** イン〜アウト（なければ、選んでいるクリップの範囲）だけの、新しいシーケンスを作る */
  partSeq() {
    const io = this.range(), l = this.store.clips, [a, b] = io.set ? [io.from, io.to] : l.length ? [Math.min(...l.map((c) => c.f)), Math.max(...l.map(O.endOf))] : [0, 0], made = [];
    if (b <= a) { toast(this.phone ? '先に、使いたいクリップを選んでください。' : '先に、使いたい範囲をイン（I）とアウト（O）で決めるか、クリップを選んでください。'); return made; }
    this.edit('範囲を新しいシーケンスにする', (q, p) => { const { seq } = O.copySeq(q, { name: freshName(p.seqs, `${q.name} の一部`) }); p.seqs.splice(p.seqs.indexOf(q) + 1, 0, O.cropSeq(seq, a, b)); made.push(seq.id); });
    return this.#tellSeq(made);
  }
  newSeq(props, go = true) { const q = createSeq({ name: `シーケンス ${this.p.seqs.length + 1}`, ...props }); q.fixed = true; this.edit('新しいシーケンス', (s, p) => { p.seqs.push(q); }); if (go) this.store.enter(q.id); return q.id; }

  /** 1秒のコマ数を変える。再生位置も同じ時刻に合わせ直す */
  changeFps(fps) { const t = this.f / exact(this.s.fps); if (this.edit('コマ数の変更', (q) => O.changeFps(q, fps), { settle: false })) this.player.seek(Math.round(t * exact(fps))); }
  /** 見ている窓（素材ビューアーを使っているときは、そちら） */
  get monitor() { return this.focus === 'source' && this.sm?.seq ? this.sm : this.pm; }
  stopOthers(m) { for (const x of [this.pm, this.sm]) if (x && x !== m) x.player.pause(); }

  // ---- 持ち運び（ドラッグして別の場所へ） ----

  /** item … { kind, name, … }。離した場所が受け取れるときだけ、drop が呼ばれる */
  carry(e, item, { onstart, onend, img } = {}) {
    if (e.button || this.phone) return;
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId, touch = e.pointerType === 'touch';
    let on = false, over = null, wait = 0;
    const begin = (ev) => { on = true; carry.data = item; onstart?.(); document.body.classList.add('carrying'); carry.ghost = h('div', { class: 'ghost' }, img && (img.nodeType ? img : h('img', { src: img, alt: '' })), h('span', null, item.name)); document.body.append(carry.ghost); move(ev); };
    const at = (ev) => { const els = document.elementsFromPoint(ev.clientX, ev.clientY); for (const el of els) { const t = this.targets.find((q) => q.el === el || q.el.contains(el)); if (t && t.accept(item)) return t; if (el.closest?.('dialog')) return null; } return null; };
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      if (!on) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < (touch ? 9 : 4)) return; if (touch) { stop(); return; } begin(ev); return; }
      ev.preventDefault();
      carry.ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
      const t = at(ev);
      if (over && over !== t) over.leave?.();
      over = t;
      carry.ghost.classList.toggle('ok', !!t && t.over(ev, item) !== false);
    };
    const up = (ev) => { if (ev.pointerId !== id) return; const t = on ? at(ev) : null; over?.leave?.(); stop(); if (t && ev.type === 'pointerup') t.drop(ev, item); };
    const key = (ev) => { if (ev.key === 'Escape' && on) { ev.preventDefault(); ev.stopPropagation(); over?.leave?.(); stop(); } else if (on && (ev.key === 'Control' || ev.key === 'Meta' || ev.key === 'Alt') && over) over.over({ clientX: lastX, clientY: lastY, ctrlKey: ev.type === 'keydown' && ev.key !== 'Alt', metaKey: false, altKey: ev.type === 'keydown' && ev.key === 'Alt' }, item); };
    let lastX = x0, lastY = y0;
    const keep = (ev) => { lastX = ev.clientX; lastY = ev.clientY; move(ev); };
    const block = (ev) => { if (on) ev.preventDefault(); };
    const stop = () => { clearTimeout(wait); removeEventListener('pointermove', keep); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('keydown', key, true); removeEventListener('keyup', key, true); removeEventListener('touchmove', block); carry.ghost?.remove(); carry.ghost = null; carry.data = null; document.body.classList.remove('carrying'); onend?.(on); };
    addEventListener('pointermove', keep);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    addEventListener('keydown', key, true);
    addEventListener('keyup', key, true);
    if (touch) { addEventListener('touchmove', block, { passive: false }); wait = setTimeout(() => { if (!on) { navigator.vibrate?.(10); begin(e); } }, 350); }
  }

  /** エフェクトなどを、クリップに直接落としたとき */
  apply(item, clip, side = null) {
    const ids = this.sel.has(clip.id) ? [...this.sel] : [clip.id];
    if (item.kind === 'fx') { this.store.select(ids, { link: false }); this.addFx(item.id, ids); } else if (item.kind === 'look') { this.store.select(ids, { link: false }); this.setLook(item.id, ids); } else if (item.kind === 'afx') this.addAfx([[item.id, {}]], ids); else if (item.kind === 'afxp') this.addAfxPreset(item.id, ids); else if (item.kind === 'trans') { const q = transOf(item.id); this.edit('トランジション', (s) => { O.setTrans(s, clip.id, side || 'ti', { type: item.id, n: Math.max(2, nearFrame(q.dur * prefs.transN, s.fps)), p: transDefaults(item.id) }); }); } else if (item.kind === 'atrans') this.edit('音のトランジション', (s) => { O.setTrans(s, clip.id, side || 'ti', { type: item.id, n: Math.max(2, nearFrame(prefs.transN, s.fps)), p: {} }); }); else if (item.kind === 'style') this.applyStyle(item.t, ids, item.name); else if (item.kind === 'own') this.addOwn(item.own, ids);
  }
  /** 自分で保存した効果の組み合わせ */
  addOwn(own, ids = [...this.sel]) { const to = this.#take(ids, own.sound ? (c) => c.kind === 'audio' : isVisual); if (!to.length) { toast('クリップを選んでください。'); return; } this.edit(`${own.name}を追加`, (q) => { for (const id of to) { const c = O.find(q, id).c; if (own.fx) c[own.sound ? 'afx' : 'fx'].push(...structuredClone(own.fx).map((e) => ({ ...e, id: uid() }))); if (own.t && c.t) Object.assign(c.t, structuredClone(own.t)); if (own.move) Object.assign(c, structuredClone(own.move)); } }); }
  /** 文字の飾りを当てる。前の飾りのアニメーションは外す */
  applyStyle(t, ids, name = '') { this.tweak(`飾り：${name}`, (c) => { if (!c.t) return; for (const k of STYLE_KEYS) delete c.k['t.' + k]; Object.assign(c.t, structuredClone(t)); c.t.runs = []; loadFont(c.t); }, { ids }); }
  styleOf = styleOf;
  blank = makeCanvas;
}
