// 設定パネル。選んでいるもの（クリップ・トランジション・マーカー・何もなければシーケンス）の項目を並べる。
// PCでは1枚のパネルに全部、スマホでは区分けごとに出す。どちらも同じ部品を使う。

import { getAt, isAnimated, keyAt, setAt, setKey, setValue, toggleAnim, valueAt } from './anim.js';
import { KIND_NAME, colorOf } from './app.js';
import { AFX, AFX_CATS, AFX_PRESETS, afxOf, EQ_DEF, eqCurve } from './dsp.js';
import { fontOf, FONTS, loadFont, localFonts, ownFonts } from './fonts.js';
import { FX, FX_CATS, fxDefaults, fxOf } from './fx.js';
import { icon } from './icons.js';
import { Lane } from './lane.js';
import { camOf, isVisual, lengthOf, seqOf, SHAPE, SIZES, srcAt, TWEENS } from './model.js';
import { ENTER, LOOPS } from './motion.js';
import { soundItems } from './cams.js';
import { TRIMS } from './cutview.js';
import { camsOf, setSound, soundNow } from './multi.js';
import * as O from './ops.js';
import { CAP_STYLES, LABELS, TEXT_STYLES } from './presets.js';
import { BLENDS } from './render.js';
import { SHAPES } from './shape.js';
import { prefs } from './store.js';
import { paintRun } from './text.js';
import { exact, FPS, nearFrame, parseTime } from './time.js';
import { TRANS, TRANS_CATS, transDefaults, transOf } from './trans.js';
import { ask, btn, check, colorField, iconBtn, numField, openMenu, segment, select, show, slider, svg, toast } from './ui.js';
import { clamp, h, rafOnce, uid } from './util.js';

const folded = new Set(['motion2', 'shadow', 'ramp']);

/** 項目の並びを作る。path のある項目には、キーフレーム（ストップウォッチ）と初期値に戻すボタンがつく */
export class Rows {
  items = []; lanes = [];
  constructor(A, id, { like = null } = {}) { Object.assign(this, { A, id, like }); this.el = h('div', { class: 'rows' }); this.box = this.el; }
  get c() { return O.find(this.A.s, this.id)?.c || null; }
  get t() { return this.A.local(this.c, this.A.player.shown); }
  sync() { if (this.id && !this.c) return; for (const x of this.items) x.sync(); }
  add(el, sync = el.sync) { this.box.append(el); if (sync) this.items.push({ sync }); return el; }
  note(text, cls = '') { return this.add(h('p', { class: 'note ' + cls }, text), null); }

  /** 見出しのついた、たためる区分け */
  sec(id, title, fn, { right = null, open = true, icon: ic = null, toggle = null } = {}) {
    const key = id, up = this.box, body = h('div', { class: 'sec-b' }), bare = this.flat && up === this.el, on = bare || (open && !folded.has(key));
    // 区分けが1つだけのスマホの板では、板の見出しがあるので、ここの見出しは出さない
    const head = bare ? (toggle || [right].flat().some(Boolean) ? h('header', { class: 'sec-h bare' }, toggle, right) : null) : h('header', { class: 'sec-h' }, h('button', { type: 'button', class: 'sec-t', 'aria-expanded': String(on), onclick: () => { const now = head.firstChild.getAttribute('aria-expanded') !== 'true'; head.firstChild.setAttribute('aria-expanded', String(now)); body.hidden = !now; if (now) folded.delete(key); else folded.add(key); if (now) this.sync(); } }, svg('chev'), ic && svg(ic), h('b', null, title)), toggle, right);
    body.hidden = !on;
    const el = h('section', { class: 'sec' + (bare ? ' flat' : ''), 'data-sec': id }, head, body);
    up.append(el);
    this.box = body;
    fn(this);
    this.box = up;
    return el;
  }

  // ---- 値の読み書き ----

  /** 変える前の用意（カラーのように、まだエフェクトがついていないとき用） */
  prep() {}
  base(c, path) { return getAt(c, path); }
  get(path) { const { c } = this; return c ? valueAt(c, path, this.t) : undefined; }
  set(path, v, label) { this.A.setProp(path, v, { label, tag: 'p:' + this.id + path, like: this.c, ids: this.like }); }
  done = () => this.A.store.seal();
  /** この相手だけを変える。fn には中身が渡る */
  tweak(label, fn, tag) { this.A.tweak(label, fn, { ids: [this.id], tag }); }
  dropFx(id, kind) { this.A.dropFx(id, kind); }

  /** 名前のついた1行。paths があれば、キーフレームの操作をつける */
  line(name, controls, { paths = null, def, tip, cls = '', graph = true, fmt, min, max } = {}) {
    const { A } = this, el = h('div', { class: 'row ' + cls }), keys = paths?.length ? h('span', { class: 'kf' }) : null, parts = [controls].flat().filter(Boolean);
    const back = def !== undefined && paths?.length !== 0 ? iconBtn('reset', `${name}を初期値に戻す`, () => { if (typeof def === 'function') def(); else A.edit(`${name}を戻す`, (q) => { for (const id of this.like || [this.id]) { const c = O.find(q, id)?.c; if (!c) continue; this.prep(c); paths.forEach((p, i) => { delete c.k[p]; setAt(c, p, structuredClone(Array.isArray(def) && paths.length > 1 ? def[i] : def)); }); } }); }, { class: 'mini back' }) : null;
    el.append(h('div', { class: 'row-l', 'data-tip': tip || null }, keys, h('span', { class: 'row-n' }, name)), h('div', { class: 'row-c' }, parts), h('div', { class: 'row-e' }, back));
    let lane = null, big = false, was = null;
    const sync = () => {
      for (const p of parts) p.sync?.();
      const { c } = this;
      if (!c || !paths) return;
      const on = paths.some((p) => isAnimated(c, p)), { t } = this, at = on && paths.some((p) => keyAt(c, p, t));
      const state = `${on}${at}`;
      if (keys && state !== was) {
        was = state;
        keys.textContent = '';
        keys.append(iconBtn('watch', on ? `${name}のアニメーションをやめる` : `${name}をアニメーションさせる（キーフレーム）`, () => { const go = () => A.tweak('アニメーション', (q) => { this.prep(q); for (const p of paths) if (isAnimated(q, p) === on) toggleAnim(q, p, A.local(q)); }, { ids: [this.id] }); const many = paths.some((p) => (c.k[p]?.length || 0) > 1); if (on && many) ask({ title: 'キーフレームを全部消しますか？', text: `「${name}」の動きがなくなり、いまの値で止まります。`, ok: '消す', danger: true }).then((y) => y && go()); else go(); }, { class: 'mini watch', 'aria-pressed': String(on) }));
        if (on) keys.append(iconBtn('prevF', '前のキーフレームへ', () => this.#hop(paths, -1), { class: 'mini' }), iconBtn(at ? 'key' : 'keyO', at ? 'このキーフレームを消す' : 'ここにキーフレームを打つ', () => A.tweak('キーフレーム', (q) => { const f = A.local(q); for (const p of paths) { const ks = q.k[p]; if (at) { if (ks?.some((k) => k.t === f)) { if (ks.length === 1) toggleAnim(q, p, f); else ks.splice(ks.findIndex((k) => k.t === f), 1); } } else if (isAnimated(q, p)) setKey(q, p, f, valueAt(q, p, f)); } }, { ids: [this.id] }), { class: 'mini dia' }), iconBtn('nextF', '次のキーフレームへ', () => this.#hop(paths, 1), { class: 'mini' }));
        el.classList.toggle('keyed', on);
      }
      if (back) { const d = typeof def === 'function' ? true : paths.every((p, i) => JSON.stringify(this.base(c, p)) === JSON.stringify(Array.isArray(def) && paths.length > 1 ? def[i] : def)) && !on; back.hidden = typeof def === 'function' ? false : d; }
      if (on && !lane) { const num = typeof this.get(paths[0]) === 'number'; const make = () => { lane?.el.remove(); lane = new Lane(A, this.id, paths, { graph: big, fmt, min, max }); wrap.prepend(lane.el); }; const wrap = h('div', { class: 'lane-row' }, num && graph && iconBtn('graph', 'グラフで見る・動き方を直す', (e) => { big = !big; make(); e.currentTarget.setAttribute('aria-pressed', String(big)); lane.sync(); }, { class: 'mini', 'aria-pressed': 'false' })); make(); el.after(wrap); lane.wrap = wrap; } else if (!on && lane) { lane.wrap.remove(); lane = null; }
      lane?.sync();
    };
    return this.add(el, sync);
  }
  #hop(paths, d) { const { c, A } = this, { t } = this, ts = [...new Set(paths.flatMap((p) => (c.k[p] || []).map((k) => k.t)))].sort((a, b) => a - b), to = d > 0 ? ts.find((x) => x > t) : ts.findLast((x) => x < t); if (to !== undefined) A.player.seek(c.f + clamp(to, c.z, c.z + c.n - 1) - c.z); }

  /** 数値。o … { min, max, step, unit, k: 表示は k 倍, slide: つまみをつける（[下, 上]で範囲を別にできる）, log, key, fmt, def } */
  num(path, name, o = {}) {
    const { min = -Infinity, max = Infinity, step = 1, k = 1, key = true, slide = Number.isFinite(min) && Number.isFinite(max), log = false, def } = o, put = (v) => this.set(path, v / k, name), get = () => { const v = this.get(path); return v === undefined ? null : v * k; };
    const n = numField({ label: name, get, set: put, done: this.done, min, max, step, unit: o.unit, fmt: o.fmt, parse: o.parse, text: o.text, speed: o.speed || (Number.isFinite(max - min) ? Math.max(step, (max - min) / 400) : step) });
    const [a, b] = Array.isArray(slide) ? slide : [min, max], s = slide && slider({ label: name, get, set: put, done: this.done, min: a, max: b, step, log, reset: def === undefined ? undefined : def * k, zero: o.zero, track: o.track, pos: o.pos, val: o.val });
    return this.line(name, [s, n], { paths: key ? [path] : null, def: key ? def : undefined, tip: o.tip, cls: s ? 'slide' : '', min: min / k, max: max / k });
  }
  /** 横と縦のように、2つで1組の数値 */
  pair(paths, name, { names = ['X', 'Y'], unit = '', step = 1, k = [1, 1], min = -Infinity, max = Infinity, def, set } = {}) {
    const f = paths.map((p, i) => numField({ label: `${name} ${names[i]}`, get: () => this.get(p) * k[i], set: set ? (v) => set(i, v / k[i]) : (v) => this.set(p, v / k[i], name), done: this.done, min, max, step, unit }));
    return this.line(name, f.flatMap((x, i) => [h('small', { class: 'ax' }, names[i]), x]), { paths, def, cls: 'two' });
  }
  bool(path, name, { def, tip, set } = {}) { return this.line(name, check({ label: name, get: () => !!this.get(path), set: (v) => (set ? set(v) : this.set(path, v, name)), done: this.done }), { tip, def, paths: def === undefined ? undefined : [] }); }
  pick(path, name, items, { def, tip, set } = {}) { return this.line(name, select({ label: name, items, get: () => this.get(path), set: (v) => (set ? set(v) : this.set(path, v, name)), done: this.done }), { tip, def, cls: 'wide' }); }
  color(path, name, { def, none, key = true } = {}) { return this.line(name, colorField({ label: name, none, get: () => this.get(path), set: (v) => this.set(path, v, name), done: this.done }), { paths: key && none === undefined ? [path] : null, def }); }
  buttons(...list) { return this.add(h('div', { class: 'btns' }, list.filter(Boolean)), null); }

  /** エフェクトの設定1つ。def は fx.js・dsp.js の p の項目 */
  param(x, path) {
    if (x.type === 'num') return this.num(path, x.name, { key: !x.fixed, min: x.min, max: x.max, step: x.step, unit: x.unit, log: x.log, def: x.def, zero: x.min < 0 && x.max > 0 ? 0 : undefined });
    if (x.type === 'bool') return this.line(x.name, check({ label: x.name, get: () => !!(this.get(path) ?? x.def), set: (v) => this.set(path, v, x.name), done: this.done }), { paths: [path], def: x.def });
    if (x.type === 'color') return this.color(path, x.name, { def: x.def });
    if (x.type === 'choice') return this.line(x.name, select({ label: x.name, items: x.items.map((n, i) => [i, n]), get: () => this.get(path) ?? x.def, set: (v) => this.set(path, v, x.name), done: this.done }), { def: x.def, paths: [path], cls: 'wide', graph: false });
    if (x.type === 'pt') { const at = (i) => numField({ label: `${x.name} ${'XY'[i]}`, get: () => (this.get(path) ?? x.def)[i], set: (v) => { const q = [...(this.get(path) ?? x.def)]; q[i] = v; this.set(path, q, x.name); }, done: this.done, step: 0.1, speed: 0.2, unit: '%' }); return this.line(x.name, [h('small', { class: 'ax' }, 'X'), at(0), h('small', { class: 'ax' }, 'Y'), at(1)], { paths: [path], def: x.def, cls: 'two', graph: false }); }
    if (x.type === 'lut') return this.line(x.name, [select({ label: x.name, items: () => [['', '選んでいません'], ...this.A.p.luts.map((l) => [l.id, l.name])], get: () => this.get(path), set: (v) => this.set(path, v, x.name) }), iconBtn('plus', 'LUTファイル（.cube）を読み込む', () => this.A.emit('lutfile', (id) => this.set(path, id, x.name)), { class: 'mini' })], { cls: 'wide' });
    if (x.type === 'eq') return this.add(eqEditor(this, path));
    if (x.type === 'track') return this.line(x.name, select({ label: x.name, items: () => { const { A, c } = this, own = A.s.tracks.find((t) => t.clips.includes(c)), name = (t) => { const q = t.clips.find((y) => y.f < c.f + c.n && c.f < y.f + y.n); return t.name + (q ? `（${(q.name || KIND_NAME[q.kind]).slice(0, 10)}）` : ''); }, now = this.get(path), l = O.tracksOf(A.s, 'v').filter((t) => t !== own).reverse().map((t) => [t.id, name(t)]); return [...(l.some(([id]) => id === now) ? [] : [[now, now ? '（前のトラックはもうありません）' : '選んでいません']]), ...l]; }, get: () => this.get(path), set: (v) => this.set(path, v, x.name), done: this.done }), { cls: 'wide' });
    return null;
  }
}

/** クリップ以外（トラック・シーケンスなど）の設定を、同じ部品で並べる。find(s) は相手を返す関数。キーフレームは使えない */
export class HolderRows extends Rows {
  constructor(A, id, find) { super(A, id); this.find = find; }
  get c() { return this.find(this.A.s) || null; }
  get t() { return 0; }
  get(path) { return this.c ? getAt(this.c, path) : undefined; }
  set(path, v, label) { this.tweak(label, (x) => setAt(x, path, v), 'h:' + this.id + path); }
  tweak(label, fn, tag) { this.A.edit(label, (q) => { const x = this.find(q); if (!x) return; const had = x.k; x.k ||= {}; fn(x); if (!had) delete x.k; }, { tag }); }
  dropFx(id, kind) { this.tweak('エフェクトを消す', (x) => { x[kind] = x[kind].filter((e) => e.id !== id); }); }
  line(name, controls, o = {}) { const { paths, def } = o; return super.line(name, controls, { ...o, paths: null, def: paths?.length && def !== undefined ? () => paths.forEach((p, i) => this.set(p, structuredClone(Array.isArray(def) && paths.length > 1 ? def[i] : def), name)) : undefined }); }
}

// ---- 図で変える部品 --------------------------------------------------------

/** イコライザーのグラフ。点をドラッグして変える */
export function eqEditor(R, path, own = null) {
  const cv = h('canvas', null), el = h('div', { class: 'eq' }, cv), get = own?.get || (() => R.get(path) || EQ_DEF), put = own?.set || ((v) => R.set(path, v, 'イコライザー')), done = own?.done || R.done, lo = Math.log(20), hi = Math.log(20000), G = 20;
  let cur = -1;
  const X = (f) => ((Math.log(f) - lo) / (hi - lo)) * el.clientWidth, F = (x) => Math.exp(lo + (x / el.clientWidth) * (hi - lo)), H = () => el.clientHeight, Y = (g) => H() / 2 - (g / G) * (H() / 2 - 6), names = { hp: '低い音を切る', lp: '高い音を切る', ls: '低音全体', hs: '高音全体', pk: '山・谷', no: '細く消す' };
  const draw = rafOnce(() => {
    const W = el.clientWidth, d = devicePixelRatio || 1, g = cv.getContext('2d'), b = get();
    if (!W) return;
    cv.width = W * d; cv.height = H() * d;
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H()); g.font = '9.5px system-ui'; g.fillStyle = '#7d8782'; g.strokeStyle = 'rgba(255,255,255,.09)';
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = Math.round(X(f)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H()); g.stroke(); g.fillText(f < 1000 ? f : f / 1000 + 'k', x + 2, H() - 3); }
    for (const v of [-12, 0, 12]) { g.beginPath(); g.moveTo(0, Math.round(Y(v)) + 0.5); g.lineTo(W, Math.round(Y(v)) + 0.5); g.stroke(); g.fillText(v, 2, Y(v) - 3); }
    const fs = Array.from({ length: Math.ceil(W / 2) + 1 }, (_, i) => F(i * 2)), v = eqCurve(b, fs);
    g.beginPath(); v.forEach((y, i) => (i ? g.lineTo(i * 2, Y(clamp(y, -40, 40))) : g.moveTo(0, Y(clamp(y, -40, 40))))); g.strokeStyle = '#7fd6a8'; g.lineWidth = 2; g.stroke(); g.lineTo(W, Y(0)); g.lineTo(0, Y(0)); g.fillStyle = 'rgba(127,214,168,.14)'; g.fill(); g.lineWidth = 1;
    b.forEach((x, i) => { g.beginPath(); g.arc(X(x.f), Y(x.t === 'hp' || x.t === 'lp' ? 0 : x.g), i === cur ? 7.5 : 6, 0, 7); g.fillStyle = x.on ? (i === cur ? '#ffd94a' : '#fff') : 'rgba(255,255,255,.28)'; g.fill(); g.strokeStyle = '#111'; g.stroke(); g.fillStyle = '#111'; g.textAlign = 'center'; g.fillText(i + 1, X(x.f), Y(x.t === 'hp' || x.t === 'lp' ? 0 : x.g) + 3.5); g.textAlign = 'left'; });
    wideRow.hidden = cur < 0 || !b[cur]; if (!wideRow.hidden) wide.sync();
    info.textContent = ''; const x = b[cur];
    if (x) info.append(`${cur + 1}：${names[x.t]}　${x.f < 1000 ? Math.round(x.f) + 'Hz' : (x.f / 1000).toFixed(1) + 'kHz'}${x.t === 'hp' || x.t === 'lp' ? '' : `　${x.g > 0 ? '+' : ''}${x.g.toFixed(1)}dB`}　幅 ${x.q.toFixed(2)}`); else info.append(R.A.phone ? '丸を動かします。2回つづけて押すと入・切' : '丸をドラッグ。ダブルクリックで入・切、ホイールで幅');
  });
  const wide = slider({ label: '効く幅（Q）', min: 0.1, max: 20, step: 0.01, log: true, get: () => get()[cur]?.q ?? 1, set: (v) => { if (cur < 0) return; const b = structuredClone(get()); b[cur].q = v; put(b); draw(); }, done }), wideRow = h('div', { class: 'row eq-q', hidden: true }, h('div', { class: 'row-l' }, h('span', { class: 'row-n' }, '効く幅')), h('div', { class: 'row-c' }, wide));
  const info = h('p', { class: 'note' }), near = (e) => { const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, b = get(), l = b.map((q, i) => [i, Math.hypot(X(q.f) - x, Y(q.t === 'hp' || q.t === 'lp' ? 0 : q.g) - y)]).sort((a, c) => a[1] - c[1])[0]; return l[1] < (R.A.phone ? 28 : 18) ? l[0] : -1; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    cur = near(e); draw();
    if (cur < 0) return;
    el.setPointerCapture(e.pointerId);
    const go = (ev) => { const r = el.getBoundingClientRect(), b = structuredClone(get()), x = b[cur]; x.f = Math.round(clamp(F(ev.clientX - r.left), 20, 20000)); if (x.t !== 'hp' && x.t !== 'lp') { const g = ((H() / 2 - (ev.clientY - r.top)) / (H() / 2 - 6)) * G; x.g = Math.abs(g) < 0.6 ? 0 : Math.round(clamp(g, -G, G) * 10) / 10; } x.on = true; put(b); draw(); };
    const up = () => { el.removeEventListener('pointermove', go); done(); };
    el.addEventListener('pointermove', go); el.addEventListener('pointerup', up, { once: true });
  });
  el.addEventListener('dblclick', (e) => { const i = near(e); if (i < 0) return; const b = structuredClone(get()); b[i].on = !b[i].on; put(b); done(); draw(); });
  el.addEventListener('wheel', (e) => { const i = near(e); if (i < 0) return; e.preventDefault(); cur = i; const b = structuredClone(get()); b[i].q = clamp(b[i].q * Math.exp(-e.deltaY * 0.002), 0.1, 20); put(b); draw(); }, { passive: false });
  new ResizeObserver(draw).observe(el);
  const box = h('div', { class: 'eqbox' }, el, info, wideRow);
  box.sync = draw;
  return box;
}

/** 速度カーブ。横は素材の時間、縦は速さ */
function rampEditor(R) {
  const { A } = R, cv = h('canvas', null), el = h('div', { class: 'ramp' }, cv), lo = Math.log(0.1), hi = Math.log(10), P = 10;
  const span = () => { const { c } = R, fps = exact(A.s.fps), a = c.in, b = srcAt(c, c.n / fps); return [Math.min(a, b), Math.max(a, b)]; }, H = () => el.clientHeight, W = () => el.clientWidth, X = (s, q) => P + ((s - q[0]) / (q[1] - q[0] || 1)) * (W() - P * 2), Y = (v) => P + ((hi - Math.log(clamp(v, 0.1, 10))) / (hi - lo)) * (H() - P * 2);
  const list = () => { const { c } = R, q = span(); return c.ramp?.length ? [...c.ramp].sort((a, b) => a.s - b.s) : [{ s: q[0], v: c.speed }, { s: q[1], v: c.speed }]; };
  let hold = null, frozen = null;
  const draw = rafOnce(() => {
    if (!R.c) return; // 選んでいたクリップが、描く前になくなった
    const d = devicePixelRatio || 1, g = cv.getContext('2d'), q = frozen || span(), l = hold || list();
    if (!W()) return;
    cv.width = W() * d; cv.height = H() * d; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W(), H()); g.font = '9.5px system-ui'; g.fillStyle = '#7d8782';
    for (const v of [0.25, 0.5, 1, 2, 4]) { g.strokeStyle = v === 1 ? 'rgba(255,255,255,.28)' : 'rgba(255,255,255,.09)'; g.beginPath(); g.moveTo(P, Y(v)); g.lineTo(W() - P, Y(v)); g.stroke(); g.fillText(v * 100 + '%', 2, Y(v) - 2); }
    g.strokeStyle = '#7fd6a8'; g.lineWidth = 2; g.beginPath();
    for (let x = P; x <= W() - P; x += 2) { const s = q[0] + ((x - P) / (W() - P * 2)) * (q[1] - q[0]), i = l.findLastIndex((z) => z.s <= s), a = l[Math.max(0, i)], b = l[i + 1]; let v = a.v; if (i >= 0 && b) { const k = (s - a.s) / (b.s - a.s || 1e-9), m = k * k * (3 - 2 * k); v = Math.exp(Math.log(a.v) + (Math.log(b.v) - Math.log(a.v)) * m); } x === P ? g.moveTo(x, Y(v)) : g.lineTo(x, Y(v)); }
    g.stroke(); g.lineWidth = 1;
    for (const z of l) { g.beginPath(); g.arc(clamp(X(z.s, q), 4, W() - 4), Y(z.v), 5.5, 0, 7); g.fillStyle = '#ffd94a'; g.fill(); g.strokeStyle = '#111'; g.stroke(); }
    const { c } = R, now = srcAt(c, clamp(A.f - c.f, 0, c.n) / exact(A.s.fps)), x = X(now, q); g.strokeStyle = '#ff6a5c'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H()); g.stroke();
  });
  const at = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }, near = (e) => { const [x, y] = at(e), q = span(); return list().findIndex((z) => Math.hypot(clamp(X(z.s, q), 4, W() - 4) - x, Y(z.v) - y) < (A.phone ? 22 : 12)); };
  const save = (l, label = '速度カーブ') => A.edit(label, (s) => { O.setSpeed(s, A.store.env, [R.id], { ramp: l }); });
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const i0 = near(e), q = span(); frozen = q; hold = list().map((z) => ({ ...z }));
    let i = i0; const [x, y] = at(e);
    if (i < 0) { const s = clamp(q[0] + ((x - P) / (W() - P * 2)) * (q[1] - q[0]), q[0], q[1]); hold.push({ s, v: 1 }); hold.sort((a, b) => a.s - b.s); i = hold.findIndex((z) => z.s === s); hold[i].v = Math.exp(hi - ((y - P) / (H() - P * 2)) * (hi - lo)); }
    el.setPointerCapture(e.pointerId);
    const go = (ev) => { const [px, py] = at(ev), v = Math.exp(hi - ((py - P) / (H() - P * 2)) * (hi - lo)); hold[i].v = Math.abs(v - 1) < 0.06 ? 1 : Math.round(clamp(v, 0.1, 10) * 100) / 100; if (i > 0 && i < hold.length - 1) hold[i].s = clamp(q[0] + ((px - P) / (W() - P * 2)) * (q[1] - q[0]), hold[i - 1].s + 0.02, hold[i + 1].s - 0.02); tip.textContent = `速さ ${Math.round(hold[i].v * 100)}%`; draw(); };
    go(e);
    el.addEventListener('pointermove', go);
    el.addEventListener('pointerup', () => { el.removeEventListener('pointermove', go); const l = hold; hold = null; frozen = null; tip.textContent = TXT; save(l); }, { once: true });
  });
  el.addEventListener('dblclick', (e) => { const i = near(e), l = list(); if (i > 0 && i < l.length - 1) save(l.filter((_, j) => j !== i), '速度の点を消す'); });
  const TXT = A.phone ? '線を上下に動かして速さを変えます。点を2回つづけて押すと消えます。' : '線をドラッグして速さを変えます。点はダブルクリックで消えます。', tip = h('p', { class: 'note' }, TXT);
  const pre = [['なし', null], ['だんだん速く', () => [[0, 0.5], [1, 2.5]]], ['だんだん遅く', () => [[0, 2.5], [1, 0.5]]], ['一瞬だけスロー', () => [[0, 1.6], [0.35, 1.6], [0.5, 0.25], [0.65, 1.6], [1, 1.6]]], ['一瞬だけ早送り', () => [[0, 1], [0.3, 1], [0.45, 5], [0.55, 5], [0.7, 1], [1, 1]]], ['ヒーロー登場', () => [[0, 3], [0.38, 3], [0.46, 0.3], [0.62, 0.3], [0.7, 3], [1, 3]]], ['弾丸', () => [[0, 4], [0.3, 4], [0.42, 0.4], [0.85, 0.4], [1, 4]]]];
  const menu = btn('graph', 'えらぶ', () => openMenu(pre.map(([text, fn]) => ({ text, run: () => { const q = span(); save(fn ? fn().map(([k, v]) => ({ s: q[0] + k * (q[1] - q[0]), v })) : null, fn ? `速度カーブ：${text}` : '速度カーブを外す'); } })), menu), { class: 'tiny' });
  new ResizeObserver(draw).observe(el);
  const box = h('div', { class: 'eqbox' }, el, tip, h('div', { class: 'btns' }, menu));
  box.sync = draw;
  return box;
}

// ---- 区分け ----------------------------------------------------------------

const secText = (sec) => `${show(sec, 0.1)}秒`;
/** 長さ（コマ数）を、秒やタイムコードで入力できる数値 */
const frames = (R, label, get, set, { min = 0, max = Infinity } = {}) => { const { A } = R; return numField({ label, get, set, done: R.done, min, max, step: 1, speed: 1, fmt: (v) => A.tc(v), text: (v) => A.tc(v), parse: (x) => parseTime(x, A.s.fps, get(), prefs.tc) }); };

export const SECTIONS = {
  /** 位置・大きさ */
  motion(R, { compact = false } = {}) {
    const { A } = R, { s } = A, { c } = R, size = A.pm?.sizeOf?.(c), fits = ['video', 'image', 'seq'].includes(c.kind);
    R.sec('motion', '位置と大きさ', () => {
      R.pair(['x', 'y'], '位置', { k: [s.w, s.h], unit: '', def: [0, 0] });
      R.num('sx', '大きさ', { min: 1, max: 1000, slide: [1, 300], step: 0.1, unit: '%', def: 100, pos: (v) => (v <= 100 ? v / 200 : 0.5 + (v - 100) / 400), val: (k) => (k <= 0.5 ? k * 200 : 100 + (k - 0.5) * 400) });
      if (!c.uni) R.num('sy', '大きさ（縦）', { min: 1, max: 1000, slide: [1, 300], step: 0.1, unit: '%', def: 100, pos: (v) => (v <= 100 ? v / 200 : 0.5 + (v - 100) / 400), val: (k) => (k <= 0.5 ? k * 200 : 100 + (k - 0.5) * 400) });
      if (!compact) R.bool('uni', '縦横比を固定', { set: (v) => A.tweak('縦横比を固定', (q) => { q.uni = v; if (v) { delete q.k.sy; q.sy = q.sx; } else { q.sy = q.sx; if (q.k.sx) q.k.sy = structuredClone(q.k.sx); } }, { ids: [R.id] }) });
      R.num('rot', '回転', { step: 0.1, unit: '°', speed: 0.5, def: 0, slide: [-180, 180], min: -36000, max: 36000, zero: 0 });
      const put = (i, v) => { A.tweak('アンカーポイント', (q) => { const t = A.local(q), g = A.pm?.geo(q); setValue(q, i ? 'ay' : 'ax', t, v); if (!g) return; const a = g.p(0.5 + valueAt(q, 'ax', t), 0.5 + valueAt(q, 'ay', t)); setValue(q, 'x', t, a[0] / s.w - 0.5); setValue(q, 'y', t, a[1] / s.h - 0.5); }, { ids: [R.id], tag: 'anchor' }); };
      if (!compact) { const box = A.pm?.geo(c)?.box || { w: s.w, h: s.h }; R.pair(['ax', 'ay'], '中心の点', { k: [box.w, box.h], def: [0, 0], set: put }); }
      if (fits) R.pick('fit', '画面への合わせ方', [['contain', '全体が入るように'], ['cover', '画面いっぱいに（はみ出しは切る）'], ['stretch', '引きのばして合わせる'], ['none', 'もとの大きさ']], { def: 'contain' });
      if (fits && size && Math.abs(size.w / size.h - s.w / s.h) > 0.01) R.pick('back', 'あいた所', [['', '何も置かない'], ['blur', 'ぼかした映像でうめる']], { def: '' });
      R.line('反転・回転', [iconBtn('flipH', '左右を反転', () => A.run('flipH'), { class: 'box' }), iconBtn('flipV', '上下を反転', () => A.run('flipV'), { class: 'box' }), iconBtn('rotate', '右に90°回す', () => A.run('rotR'), { class: 'box' }), iconBtn('place', '画面のまん中に置く', () => A.run('center'), { class: 'box' })]);
      if (!compact) R.num('mb', 'モーションブラー', { min: 0, max: 720, slide: [0, 360], unit: '°', def: 0, tip: '動きの残像。180° が映画くらいのなめらかさです（書き出しが少し遅くなります）' });
    }, { icon: 'place' });
  },
  crop(R) {
    const { A } = R;
    R.sec('crop', '切り抜き', () => {
      R.buttons(btn('crop', '画面の上で切り抜く', () => A.pm.setMode(A.pm.mode?.crop ? null : { id: R.id, crop: true }), { class: 'tiny' }));
      for (const [k, n] of [['l', '左'], ['r', '右'], ['t', '上'], ['b', '下']]) R.num('crop.' + k, n, { min: 0, max: 99, step: 0.1, unit: '%', def: 0 });
      R.num('crop.f', 'ふちのぼかし', { min: 0, max: 100, unit: '%', def: 0 });
    }, { icon: 'crop' });
  },
  opacity(R) {
    const { c } = R;
    R.sec('opacity', '不透明度と重ね方', () => {
      R.num('op', '不透明度', { min: 0, max: 100, step: 0.1, unit: '%', def: 100 });
      R.pick('blend', '描画モード', BLENDS, { def: 'normal' });
      masks(R, c.masks, 'masks', null);
      const cut = btn('matte', '', () => R.A.run('matte'), { class: 'tiny' }), word = cut.querySelector('span:last-child') || cut;
      cut.sync = () => { const t = R.A.matted.length ? '形での切り抜きをやめる' : ['text', 'shape'].includes(R.c.kind) ? 'この形で、下の映像を切り抜く' : '上の文字や図形の形で切り抜く'; if (word.textContent !== t) word.textContent = t; };
      R.buttons(cut); R.items.push(cut);
    }, { icon: 'blend' });
  },
  color(R) { // 単色
    R.sec('fill', '色', () => { R.color('color', '色'); R.color('color2', '2色目', { none: 'なし（1色）' }); if (R.c.color2) R.num('ga', '向き', { min: 0, max: 360, unit: '°', def: 90 }); }, { icon: 'paint' });
  },
  shape(R) {
    const { A } = R, { s } = R.c;
    R.sec('shape', '図形', () => {
      R.pick('s.type', '形', SHAPES.filter((x) => x.id !== 'path' || s.type === 'path').map((x) => [x.id, x.name]));
      R.pair(['s.w', 's.h'], '幅・高さ', { names: ['幅', '高さ'], step: 0.1, min: 0.1, unit: '%' });
      if (['rect', 'bubble'].includes(s.type)) R.num('s.r', '角の丸み', { min: 0, max: 100, unit: '%', def: 0 });
      if (['poly', 'star', 'burst', 'focus'].includes(s.type)) R.num('s.pts', s.type === 'focus' ? '線の数' : '角の数', { min: 3, max: 60, def: 5 });
      if (['star', 'burst', 'ring', 'focus', 'arrow', 'cross'].includes(s.type)) R.num('s.inner', { focus: '中央の広さ', arrow: '線の太さ', cross: '線の太さ' }[s.type] || '内側の大きさ', { min: 1, max: 99, unit: '%', def: 50 });
      if (s.type !== 'line') { R.color('s.fill', '塗り'); R.color('s.fill2', '塗りの2色目', { none: 'なし（1色）' }); if (s.fill2) R.num('s.ga', 'グラデーションの向き', { min: 0, max: 360, unit: '°', def: 90 }); R.num('s.fo', '塗りの濃さ', { min: 0, max: 100, unit: '%', def: 100 }); }
      R.color('s.line', '線の色'); R.num('s.lw', '線の太さ', { min: 0, max: 20, step: 0.1, unit: '%', def: 0 });
      if (s.lw > 0) R.bool('s.dash', '点線にする', { def: false });
      R.num('s.sh', '影', { min: 0, max: 100, unit: '%', def: 0 });
      if (s.sh > 0) { R.color('s.shc', '影の色'); R.num('s.shd', '影のずれ', { min: 0, max: 20, step: 0.1, unit: '%', def: 2 }); R.num('s.shb', '影のぼかし', { min: 0, max: 30, step: 0.1, unit: '%', def: 4 }); R.num('s.sha', '影の向き', { min: 0, max: 360, unit: '°', def: 90 }); }
    }, { icon: 'shape', right: iconBtn('reset', '図形を初期値に戻す', () => A.tweak('図形を戻す', (c) => { const keep = { type: c.s.type, w: c.s.w, h: c.s.h, path: c.s.path, open: c.s.open }; c.s = { ...SHAPE, ...keep }; for (const k of Object.keys(c.k)) if (k.startsWith('s.')) delete c.k[k]; }, { ids: [R.id] }), { class: 'mini' }) });
  },
  text(R, { styles = false } = {}) {
    const { A } = R, { c } = R;
    R.sec('text', '文字', () => {
      const ta = h('textarea', { class: 'field words', rows: 2, 'aria-label': '文字', spellcheck: false, oninput: () => { const v = ta.value; A.tweak('文字', (q) => { q.t.runs = (q.t.runs || []).filter((r) => r.b <= [...v].length); q.t.s = v; q.name = v.replace(/\n/g, ' ').slice(0, 20) || '文字'; loadFont(q.t); }, { ids: [R.id], tag: 'words' + R.id }); } });
      ta.addEventListener('keydown', (e) => e.stopPropagation()); ta.addEventListener('blur', () => A.store.seal());
      ta.sync = () => { const v = R.c.t.s; if (ta.value !== v) ta.value = v; };
      R.add(ta);
      if (!c.t.emoji) textLook(R, 't.', { styles });
      else R.num('t.size', '大きさ', { min: 1, max: 100, step: 0.1, unit: '%', def: 20 });
    }, { icon: 'text' });
  },
  move(R) {
    const { A } = R, { c } = R, fps = A.s.fps, text = c.kind === 'text';
    R.sec('move', '出入りの動き', () => {
      for (const [k, n] of [['ai', '出てくるとき'], ['ao', '消えるとき']]) {
        R.line(n, select({ label: n, items: [['', 'なし'], ...ENTER.filter((x) => text || !x.text).map((x) => [x.id, k === 'ai' ? x.name : x.out])], get: () => R.c[k]?.type || '', set: (v) => A.tweak(n, (q) => { q[k] = v ? { type: v, n: q[k]?.n || nearFrame(0.5, fps), ...(q[k]?.by ? { by: q[k].by } : {}) } : null; }, { ids: same(A, R.c) }) }), { cls: 'wide' });
        if (c[k]) {
          R.line('　長さ', [slider({ label: n + 'の長さ', min: 0.1, max: 5, step: 0.05, log: true, get: () => R.c[k].n / exact(fps), set: (v) => A.tweak(n, (q) => { if (q[k]) q[k].n = Math.max(1, nearFrame(v, fps)); }, { ids: same(A, R.c), tag: k + 'n' }), done: R.done }), h('span', { class: 'val' }, '')], { cls: 'slide' });
          const row = R.box.lastChild; R.items.push({ sync: () => { row.querySelector('.val').textContent = secText(R.c[k].n / exact(fps)); } });
          if (text && !ENTER.find((x) => x.id === c[k].type)?.whole) R.line('　1文字ずつ', check({ label: '1文字ずつ', get: () => R.c[k].by === 'char', set: (v) => A.tweak(n, (q) => { if (v) q[k].by = 'char'; else delete q[k].by; }, { ids: same(A, R.c) }) }));
        }
      }
      R.line('出ている間', select({ label: '出ている間の動き', items: [['', 'なし'], ...LOOPS.filter((x) => text || !x.text).map((x) => [x.id, x.name])], get: () => R.c.al?.type || '', set: (v) => A.tweak('出ている間の動き', (q) => { q.al = v ? { type: v, sp: q.al?.sp || 1 } : null; }, { ids: same(A, R.c) }) }), { cls: 'wide' });
      if (c.al) R.num('al.sp', '　速さ', { min: 0.2, max: 4, step: 0.05, unit: '倍', log: true, key: false, def: 1 });
    }, { icon: 'anim' });
  },
  speed(R) {
    const { A } = R, { c } = R;
    R.sec('speed', '速さ', () => {
      R.line('速さ', [slider({ label: '速さ', min: 0.1, max: 10, step: 0.01, log: true, get: () => R.c.speed, set: (v) => A.setSpeed({ speed: Math.abs(v - 1) < 0.03 ? 1 : v }), done: R.done, reset: 1, zero: 1 }), numField({ label: '速さ', get: () => R.c.speed * 100, set: (v) => A.setSpeed({ speed: v / 100 }), done: R.done, min: 1, max: 10000, step: 0.1, speed: 1, unit: '%' })], { cls: 'slide' });
      R.line('長さ', frames(R, '長さ', () => R.c.n, (v) => A.edit('長さ', (q) => { const x = O.find(q, R.id).c; O.setSpeed(q, A.store.env, [...A.sel], { speed: (x.speed * x.n) / Math.max(1, v) }); }), { min: 1 }));
      R.line('逆再生', check({ label: '逆再生', get: () => R.c.rev, set: (v) => A.setSpeed({ rev: v }, v ? '逆再生' : '逆再生をやめる') }));
      const sound = c.kind === 'audio' ? c : A.s.tracks.flatMap((t) => t.clips).find((x) => x.kind === 'audio' && c.link && x.link === c.link);
      if (sound) R.line('声の高さを保つ', check({ label: '声の高さを保つ', get: () => O.find(A.s, sound.id)?.c.pitch, set: (v) => A.tweak('声の高さを保つ', (q) => { q.pitch = v; }, { ids: [sound.id] }) }));
      if (c.kind === 'video') R.line('コマのつなぎ方', select({ label: 'コマのつなぎ方', items: TWEENS, get: () => R.c.tw || '', set: (v) => A.tweak('コマのつなぎ方', (q) => { q.tw = v; }, { ids: same(A, R.c).filter((id) => O.find(A.s, id).c.kind === 'video') }) }), { cls: 'wide', tip: 'ゆっくりにしたとき、もとの動画に足りないコマをどうするかを選べます。「間の絵を作る」は動きを調べて途中の絵を作るので、なめらかになります。書き出しには時間がかかります。' });
      R.sec('ramp', '速度カーブ（途中で速さを変える）', () => R.add(rampEditor(R)), {});
    }, { icon: 'speed' });
  },
  sound(R) {
    const { A } = R, { c } = R;
    R.sec('sound', '音量', () => {
      R.num('vol', '音量', { min: -60, max: 12, step: 0.1, unit: 'dB', def: 0, zero: 0, pos: (v) => ((v + 60) / 72) ** 2.2, val: (k) => k ** (1 / 2.2) * 72 - 60, fmt: (v) => (v <= -60 ? '無音' : `${v > 0 ? '+' : ''}${show(v, 0.1)}dB`) });
      R.num('pan', '左右', { min: -100, max: 100, step: 1, def: 0, zero: 0, fmt: (v) => (v ? `${v < 0 ? '左' : '右'}${Math.abs(v)}` : 'まん中') });
      for (const [k, n] of [['fi', 'フェードイン'], ['fo', 'フェードアウト']]) R.line(n, [slider({ label: n, min: 0, max: Math.max(1, Math.round(Math.min(c.n, exact(A.s.fps) * 10))), step: 1, get: () => R.c[k], set: (v) => A.tweak(n, (q) => { q[k] = Math.min(v, q.n - q[k === 'fi' ? 'fo' : 'fi']); }, { ids: same(A, R.c), tag: k }), done: R.done, reset: 0 }), frames(R, n, () => R.c[k], (v) => A.tweak(n, (q) => { q[k] = Math.min(v, q.n - q[k === 'fi' ? 'fo' : 'fi']); }, { ids: same(A, R.c), tag: k }))], { cls: 'slide' });
      R.pick('ch', 'チャンネル', [['st', 'ステレオ'], ['mono', 'モノラル'], ['l', '左だけを両方に'], ['r', '右だけを両方に'], ['sw', '左右を入れかえ']], { def: 'st' });
      R.buttons(btn('sparkle', '大きさをそろえる', () => A.emit('normalize'), { class: 'tiny', 'data-tip': '聞こえ方の大きさ（−16 LUFS）に合わせます' }), (A.store.env.dur(c) || 0) > 15 && btn('music', '曲の長さを映像に合わせる', () => A.run('remix'), { class: 'tiny', 'data-tip': '似ている所どうしをつないで、短くも長くもできます' }));
    }, { icon: 'volume' });
  },
  afx(R) { const { A, c } = R; effects(R, 'afx', c.afx, { title: '音声エフェクト', of: afxOf, add: (b) => openMenu([{ head: 'おすすめの組み合わせ' }, ...AFX_PRESETS.slice(0, 4).map((x, i) => ({ text: x.name, run: () => A.addAfxPreset(i, [R.id]) })), { text: 'もっと見る', sub: AFX_PRESETS.slice(4).map((x, i) => ({ text: x.name, run: () => A.addAfxPreset(i + 4, [R.id]) })) }, null, ...AFX_CATS.map((cat) => ({ text: cat, sub: AFX.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => A.addAfx([[x.id, {}]], [R.id]) })) }))], b) }); },
  fx(R) { const { A, c } = R; effects(R, 'fx', c.fx, { title: 'エフェクト', of: fxOf, add: (b) => openMenu([...prefs.recentFx.slice(0, 4).map(fxOf).filter(Boolean).map((x) => ({ text: x.name, run: () => A.addFx(x.id, same(A, R.c)) })), null, ...FX_CATS.map((cat) => ({ text: cat, sub: FX.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => A.addFx(x.id, same(A, R.c)) })) }))], b) }); },
  /** カメラの束のクリップ：どのカメラを映すか */
  cam(R) {
    const { A } = R, q = () => seqOf(A.p, R.c.seq);
    R.sec('cam', 'カメラ', () => {
      R.line('映すカメラ', select({ label: '映すカメラ', items: () => camsOf(q()).map((x) => [x.id, `${x.no}．${x.name}`]), get: () => camOf(q(), R.c), set: (v) => A.setCam(v) }), { cls: 'wide' });
      R.line('使う音', select({ label: '使う音', items: () => soundItems(q()), get: () => soundNow(q()), set: (v) => A.edit('使う音', (s, p) => setSound(p, seqOf(p, R.c.seq), v)) }), { cls: 'wide', tip: '束の全部のクリップに効きます' });
      R.buttons(btn('cams', '見ながら切りかえる', () => A.emit('open', 'cams'), { class: 'tiny' }), btn('nest', '束の中をひらく', () => A.store.enter(R.c.seq), { class: 'tiny' }), btn('flat', 'ばらす', () => A.run('flatcam'), { class: 'tiny' }));
    }, { icon: 'cams' });
  },
  /** シーケンスの設定 */
  seq(R) {
    const { A } = R, { s } = A, edit = (label, fn, tag) => A.edit(label, fn, { tag });
    R.sec('seq', 'シーケンスの設定', () => {
      const name = h('input', { type: 'text', class: 'field', value: s.name, 'aria-label': 'シーケンスの名前', onchange: () => edit('シーケンスの名前', (q) => { q.name = name.value.trim() || q.name; }) });
      name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); });
      R.line('名前', name, { cls: 'wide' });
      R.line('画面の形', select({ label: '画面の形', items: [...SIZES.map((x) => [x.id, `${x.id}　${x.name}`]), ['free', '自由']], get: () => { const q = SIZES.find((x) => Math.abs(x.w / x.h - A.s.w / A.s.h) < 0.004); return q?.id || 'free'; }, set: (v) => { const q = SIZES.find((x) => x.id === v); if (q) edit('画面の形', (z) => { const k = Math.min(z.w, z.h) / Math.min(q.w, q.h); z.w = Math.round((q.w * k) / 2) * 2; z.h = Math.round((q.h * k) / 2) * 2; z.fixed = true; }); } }), { cls: 'wide' });
      R.line('大きさ', [numField({ label: '幅', get: () => A.s.w, set: (v) => edit('画面の大きさ', (q) => { q.w = Math.round(v / 2) * 2; q.fixed = true; }, 'w'), done: R.done, min: 16, max: 7680, step: 2 }), h('small', { class: 'ax' }, '×'), numField({ label: '高さ', get: () => A.s.h, set: (v) => edit('画面の大きさ', (q) => { q.h = Math.round(v / 2) * 2; q.fixed = true; }, 'h'), done: R.done, min: 16, max: 7680, step: 2 }), iconBtn('menu', 'よく使う大きさ', (e) => openMenu([[2160, '4K'], [1440, '1440p'], [1080, 'フルHD'], [720, 'HD']].map(([n, t]) => ({ text: `${t}（短い辺 ${n}）`, run: () => edit('画面の大きさ', (q) => { const k = n / Math.min(q.w, q.h); q.w = Math.round((q.w * k) / 2) * 2; q.h = Math.round((q.h * k) / 2) * 2; q.fixed = true; }) })), e.currentTarget), { class: 'mini' })], { cls: 'two' });
      R.line('1秒のコマ数', select({ label: '1秒のコマ数', items: FPS.map((x) => [x, String(x)]), get: () => A.s.fps, set: (v) => A.changeFps(v) }), { cls: 'wide' });
      R.line('背景の色', colorField({ label: '背景の色', get: () => A.s.bg, set: (v) => edit('背景の色', (q) => { q.bg = v; }, 'bg'), done: R.done }));
      R.line('全体の長さ', h('span', { class: 'val' }, A.tc(lengthOf(s))));
      R.items.push({ sync: () => { R.el.querySelector('[data-sec=seq] .sec-b').lastChild.querySelector('.val').textContent = A.tc(lengthOf(A.s)); } });
    }, { icon: 'film' });
  },
};
/** 選んでいる同じ種類のクリップ。選んでいなければ自分だけ */
const same = (A, c) => { const l = A.store.clips.filter((x) => x.kind === c.kind || (isVisual(x) && isVisual(c))).map((x) => x.id); return l.includes(c.id) ? l : [c.id]; };

/** 文字の見た目。pre は項目の場所（クリップの 't.'、字幕トラックでは別の読み書きを渡す） */
export function textLook(R, pre, { styles = false, cap = false } = {}) {
  const { A } = R, t = () => (cap ? R.get(pre.slice(0, -1)) : R.c.t), p = (k) => pre + k, on = t();
  const part = () => (!cap && A.textSel?.id === R.id ? A.textSel : null), runs = (k, label) => ({ label, get: () => { const q = part(); if (q) { const r = R.c.t.runs.find((x) => x.a <= q.a && x.b > q.a && x[k] !== undefined); if (r) return r[k]; } return R.get(p(k)); }, set: (v) => { const q = part(); if (q) A.tweak(label, (c) => { c.t.runs = paintRun(c.t.runs, q.a, q.b, { [k]: v }); }, { ids: [R.id], tag: 'run' + k }); else R.set(p(k), v, label); }, done: R.done });
  R.line('書体', fontPick(R, p('font')), { cls: 'wide' });
  R.num(p('size'), '大きさ', { min: 0.5, max: 100, slide: [1, 40], step: 0.1, unit: '%', log: true, def: cap ? 5.4 : 8, key: !cap });
  if (styles) R.add(h('div', { class: 'btns' }, btn('style', '飾りをえらぶ', () => A.emit('open', 'titles'), { class: 'tiny' })), null);
  R.line('そろえ', [segment({ label: 'そろえ', items: [['left', null, 'left', '左そろえ'], ['center', null, 'center', '中央そろえ'], ['right', null, 'right', '右そろえ']], get: () => R.get(p('align')), set: (v) => R.set(p('align'), v, 'そろえ') }), !cap && iconBtn('vert', 'たて書き', () => R.set(p('vert'), !R.get(p('vert')), 'たて書き'), { class: 'box', 'aria-pressed': String(on.vert) }), iconBtn('italic', 'ななめ', () => R.set(p('italic'), !R.get(p('italic')), 'ななめ'), { class: 'box', 'aria-pressed': String(on.italic) }), iconBtn('underline', '下線', () => R.set(p('under'), !R.get(p('under')), '下線'), { class: 'box', 'aria-pressed': String(on.under) })], { cls: 'wr' });
  const col = colorField(runs('color', '文字の色'));
  R.line('文字の色', [col, h('small', { class: 'hint' }, '')]);
  const hint = R.box.lastChild.querySelector('.hint'); R.items.push({ sync: () => { hint.textContent = part() ? '選んだ文字だけ' : ''; } });
  R.color(p('color2'), 'グラデーション', { none: 'なし（1色）', key: false }); if (on.color2) R.num(p('ga'), '　向き', { min: 0, max: 360, unit: '°', def: 90, key: false });
  R.num(p('l1w'), 'ふちどり', { min: 0, max: 60, unit: '%', def: 0, key: !cap }); if (on.l1w > 0) R.color(p('l1'), '　ふちの色', { key: !cap });
  R.num(p('l2w'), '外側のふち', { min: 0, max: 60, unit: '%', def: 0, key: !cap }); if (on.l2w > 0) R.color(p('l2'), '　外側の色', { key: !cap });
  R.num(p('sh'), '影', { min: 0, max: 100, unit: '%', def: 0, key: !cap }); if (on.sh > 0) { R.color(p('shc'), '　影の色', { key: !cap }); R.num(p('shd'), '　ずれ', { min: 0, max: 60, unit: '%', def: 5, key: !cap }); R.num(p('shb'), '　ぼかし', { min: 0, max: 100, unit: '%', def: 16, key: !cap }); R.num(p('sha'), '　向き', { min: 0, max: 360, unit: '°', def: 90, key: !cap }); }
  R.color(p('bg'), 'ざぶとん', { none: 'なし', key: false }); if (on.bg) { R.num(p('bgo'), '　濃さ', { min: 0, max: 100, unit: '%', def: 85, key: !cap }); R.num(p('bgr'), '　角の丸み', { min: 0, max: 100, unit: '%', def: 20, key: false }); R.num(p('bgx'), '　左右の余白', { min: 0, max: 200, unit: '%', def: 38, key: false }); R.num(p('bgy'), '　上下の余白', { min: 0, max: 200, unit: '%', def: 20, key: false }); R.bool(p('bgl'), '　行ごとに敷く'); }
  R.num(p('ls'), '文字の間隔', { min: -200, max: 1000, slide: [-100, 400], def: 0, key: !cap }); R.num(p('lh'), '行の間隔', { min: 50, max: 300, unit: '%', def: 130, key: !cap }); R.num(p('wrap'), '折り返す幅', { min: 5, max: 200, slide: [5, 100], unit: '%', def: 90, key: false });
}
function fontPick(R, path) {
  const b = h('button', { type: 'button', class: 'sel fontb', 'aria-label': '書体', onclick: () => open() });
  b.sync = () => { const f = fontOf(R.get(path)); if (b.dataset.id !== f.id) { b.dataset.id = f.id; b.textContent = f.name; b.style.fontFamily = `"${f.family}"`; b.style.fontWeight = f.weight; loadFont({ font: f.id, s: f.name }); } };
  const item = (f) => ({ text: f.name, check: R.get(path) === f.id, run: () => { loadFont({ font: f.id, s: 'あ' + (R.c?.t?.s || '') }); R.set(path, f.id, '書体'); } });
  const open = () => {
    const mine = ownFonts(), cats = [...new Set(FONTS.map((f) => f.cat))];
    const m = openMenu([...cats.flatMap((cat) => [{ head: cat }, ...FONTS.filter((f) => f.cat === cat).map(item)]), ...(mine.length ? [{ head: '入れた書体' }, ...mine.map(item)] : []), null, { text: '書体ファイルを入れる…', icon: 'plus', run: () => R.A.emit('fontfile', (id) => R.set(path, id, '書体')) }, window.queryLocalFonts && { text: 'この端末の書体から選ぶ…', icon: 'text', run: () => localFonts().then((l) => l?.length ? openMenu(l.map(item), b) : toast('この端末の書体を読み取れませんでした。')).catch(() => toast('書体の読み取りが許可されませんでした。')) }], b, { min: 220, title: '書体' });
    // 一覧の名前を、その書体で見せる
    for (const el of m.querySelectorAll('.mi')) { const f = [...FONTS, ...mine].find((x) => x.name === el.querySelector('.mi-text').textContent); if (f) { loadFont({ font: f.id, s: f.name }); Object.assign(el.querySelector('.mi-text').style, { fontFamily: `"${f.family}"`, fontWeight: f.weight, fontSize: '15px' }); } }
    m.querySelector('[class="mi"] .mi-mark svg')?.closest('.mi')?.scrollIntoView({ block: 'center' });
  };
  b.sync();
  return b;
}

/** マスクの一覧。fx を渡すと、そのエフェクトだけにかかるマスク */
function masks(R, list, path, fx) {
  const { A } = R, { c } = R, write = (q) => (fx ? (q.fx.find((e) => e.id === fx).mask ||= []) : q.masks), shape = (sh) => { const id = uid(), g = A.pm?.geo(c)?.box || { w: 1, h: 1 }, k = Math.min(1, g.h / g.w), m = Math.min(1, g.w / g.h); A.tweak('マスクを追加', (q) => { write(q).push({ id, on: true, shape: sh, mode: 'add', x: 0.5, y: 0.5, w: 0.5 * k, h: 0.5 * m, rot: 0, r: 0, f: 20, ex: 0, op: 100, inv: false }); }, { ids: [R.id] }); A.pm.setMode({ id: R.id, mask: id, ...(fx ? { fx } : {}) }); };
  const row = h('div', { class: 'maskbar' }, h('span', null, fx ? '効果をかける範囲' : 'マスク（見せる範囲）'), iconBtn('maskE', '丸いマスク', () => shape('ellipse'), { class: 'box' }), iconBtn('maskR', '四角いマスク', () => shape('rect'), { class: 'box' }), iconBtn('maskP', 'ペンで描くマスク', () => { A.setTool('p'); A.pm.setMode({ id: R.id, draw: true, ...(fx ? { fx } : {}) }); A.docks?.open('program', { quiet: true }); toast(`プレビューの上を順に押して形を作り、最初の点を押すと閉じます。${A.phone ? '押したまま動かす' : 'ドラッグ'}と曲線になります。`); }, { class: 'box' }));
  R.add(row, null);
  (list || []).forEach((m, i) => {
    const mp = `${path}.${m.id}`, sel = iconBtn('edit', '画面の上で形を直す', () => A.pm.setMode(A.pm.mode?.mask === m.id ? null : { id: R.id, mask: m.id, ...(fx ? { fx } : {}) }), { class: 'mini' });
    R.sec('mask' + m.id, `マスク ${i + 1}（${{ ellipse: '丸', rect: '四角', path: 'ペン' }[m.shape]}）`, () => {
      R.pick(mp + '.mode', '重ね方', [['add', '足す'], ['sub', '引く'], ['int', '重なる所だけ']]);
      R.num(mp + '.f', 'ふちのぼかし', { min: 0, max: 500, slide: [0, 200], def: 20 }); R.num(mp + '.ex', '広げる', { min: -500, max: 500, slide: [-150, 150], def: 0, zero: 0 }); R.num(mp + '.op', 'こさ', { min: 0, max: 100, unit: '%', def: 100 });
      if (m.shape === 'rect') R.num(mp + '.r', '角の丸み', { min: 0, max: 100, unit: '%', def: 0 });
      if (m.shape !== 'path') { R.pair([mp + '.x', mp + '.y'], '位置', { k: [100, 100], unit: '%', step: 0.1 }); R.pair([mp + '.w', mp + '.h'], '大きさ', { k: [100, 100], unit: '%', step: 0.1, min: 0.1, names: ['幅', '高さ'] }); R.num(mp + '.rot', '回転', { step: 0.1, unit: '°', def: 0 }); } else R.line('形の動き', h('small', { class: 'hint' }, '形を変えるとキーフレームになります'), { paths: [mp + '.pts'], graph: false });
      R.buttons(c.kind === 'video' && btn('track', '動きを追いかける', () => A.emit('auto', 'track', { mask: m.id, fx }), { class: 'tiny' }));
    }, { toggle: check({ label: 'マスクを使う', get: () => getAt(R.c || {}, mp + '.on') !== false, set: (v) => A.tweak('マスクの入・切', (q) => setAt(q, mp + '.on', v), { ids: [R.id] }) }), right: [iconBtn('invert', '反転（外側を見せる）', () => A.tweak('マスクを反転', (q) => setAt(q, mp + '.inv', !getAt(q, mp + '.inv')), { ids: [R.id] }), { class: 'mini', 'aria-pressed': String(!!m.inv) }), sel, iconBtn('trash', 'マスクを消す', () => A.tweak('マスクを消す', (q) => { const l = write(q); l.splice(l.findIndex((x) => x.id === m.id), 1); for (const k of Object.keys(q.k)) if (k.startsWith(mp + '.')) delete q.k[k]; }, { ids: [R.id] }), { class: 'mini' })] });
  });
}

/** エフェクトの並び */
export function effects(R, kind, list, { title, of, add }) {
  const { A } = R;
  const plus = btn('plus', '追加', (e) => add(e.currentTarget), { class: 'tiny' });
  R.sec(kind, title, () => {
    if (!list.length) { R.note(kind === 'fx' && !A.phone ? '「追加」から選ぶか、エフェクトのパネルからドラッグします。' : '「追加」から選びます。', 'dim'); return; }
    list.forEach((e, i) => {
      const def = of(e.type);
      if (!def) { R.note('この版では使えないエフェクトです'); return; }
      const path = `${kind}.${e.id}`;
      const grip = h('span', { class: 'grip', html: icon('drag'), 'data-tip': 'ドラッグで順番を変える（上から順にかかります）' });
      const more = iconBtn('menu', 'メニュー', (ev) => openMenu([{ text: '初期値に戻す', icon: 'reset', run: () => R.tweak(`${def.name}を初期値に`, (q) => { const x = q[kind].find((y) => y.id === e.id); x.p = kind === 'fx' ? fxDefaults(e.type) : Object.fromEntries(def.p.map((y) => [y.k, structuredClone(y.def)])); for (const k of Object.keys(q.k)) if (k.startsWith(path + '.p')) delete q.k[k]; }) }, { text: '複製', icon: 'dup', run: () => R.tweak(`${def.name}を複製`, (q) => { const j = q[kind].findIndex((y) => y.id === e.id); q[kind].splice(j + 1, 0, { ...structuredClone(q[kind][j]), id: uid() }); }) }, { text: 'コピー', icon: 'copy', run: () => { A.fxClip = { kind, list: [structuredClone(e)] }; toast('エフェクトをコピーしました。'); } }, { text: '自分の一覧に保存…', icon: 'starOn', run: () => A.emit('keepfx', { kind, list: [structuredClone(e)], name: def.name }) }, null, { text: '上へ', icon: 'up', on: i > 0, run: () => move(i, i - 1) }, { text: '下へ', icon: 'down', on: i < list.length - 1, run: () => move(i, i + 1) }, null, { text: '消す', icon: 'trash', danger: true, run: () => R.dropFx(e.id, kind) }], ev.currentTarget), { class: 'mini' });
      const pts = kind === 'fx' && def.p.some((x) => x.type === 'pt');
      const el = R.sec(path, def.name, () => {
        if (e.type === 'color') R.buttons(btn('palette', 'カラーパネルで調整する', () => A.emit('open', 'color'), { class: 'tiny' }));
        else for (const x of def.p) R.param(x, `${path}.p.${x.k}`);
        if (def.made) { if (!e.d) R.note('まだカメラの動きを調べていません。', 'dim'); R.buttons(btn(def.made, e.d ? '調べ直す' : '調べる', () => A.emit('auto', def.made, { ids: [R.id] }), { class: 'tiny' })); }
        if (pts) R.buttons(btn('target', '画面の上で位置を決める', () => A.pm.setMode(A.pm.mode?.fx === e.id && !A.pm.mode.mask ? null : { id: R.id, fx: e.id }), { class: 'tiny' }));
        if (kind === 'fx' && !def.apart) masks(R, e.mask, `${path}.mask`, e.id);
        if (['comp', 'limit', 'gate', 'level'].includes(e.type)) { const m = h('div', { class: 'grbar' }, h('small', null, 'おさえている量'), h('i', null)); m.sync = () => {}; m.dataset.gr = e.id; R.add(m, null); }
      }, { toggle: check({ label: `${def.name}を使う`, get: () => getAt(R.c || {}, path + '.on') !== false, set: (v) => R.tweak(v ? `${def.name}を使う` : `${def.name}を止める`, (q) => setAt(q, path + '.on', v)) }), right: [more, iconBtn('trash', `${def.name}を消す`, () => R.dropFx(e.id, kind), { class: 'mini' })] });
      el.firstChild.prepend(grip);
      el.classList.add('fxsec');
      grip.addEventListener('pointerdown', (ev) => {
        ev.preventDefault(); grip.setPointerCapture(ev.pointerId);
        const all = [...el.parentNode.children].filter((x) => x.classList.contains('fxsec')); let to = i; el.classList.add('moving');
        const go = (m) => { const ys = all.map((x) => { const r = x.getBoundingClientRect(); return r.top + Math.min(r.height, 60) / 2; }); to = ys.filter((y) => y < m.clientY).length; to = clamp(to > i ? to - 1 : to, 0, all.length - 1); all.forEach((x, j) => { x.classList.toggle('above', to < i && j === to); x.classList.toggle('below', to > i && j === to); }); };
        grip.addEventListener('pointermove', go); grip.addEventListener('pointerup', () => { grip.removeEventListener('pointermove', go); el.classList.remove('moving'); all.forEach((x) => x.classList.remove('above', 'below')); if (to !== i) move(i, to); }, { once: true });
      });
    });
  }, { icon: kind === 'fx' ? 'fx' : 'eq', right: [A.fxClip?.kind === kind && iconBtn('copy', 'コピーしたエフェクトを貼る', () => R.tweak('エフェクトを貼る', (q) => { q[kind].push(...structuredClone(A.fxClip.list).map((x) => ({ ...x, id: uid() }))); }), { class: 'mini' }), plus] });
  function move(a, b) { R.tweak('エフェクトの順番', (q) => { const [x] = q[kind].splice(a, 1); q[kind].splice(b, 0, x); }); }
}

// ---- パネル本体 ------------------------------------------------------------

export class Inspector {
  #sig = ''; #rows = []; #wait = 0; #only = null;
  constructor(A) {
    this.A = A;
    this.body = h('div', { class: 'scroll props' });
    this.el = h('div', { class: 'pane' }, this.body);
    const { store, player } = A, go = rafOnce(() => this.update());
    store.on('change', go); store.on('select', go); store.on('media', go); store.on('prefs', go);
    A.on('textsel', go); A.on('mode', go);
    player.on('time', () => { if (!player.playing) go(); else { const t = performance.now(); if (t - this.#wait > 120) { this.#wait = t; go(); } } });
    A.on('added', ({ id, kind }) => requestAnimationFrame(() => { const el = this.body.querySelector(`[data-sec="${kind}.${id}"]`); el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }));
  }
  show() { this.on = true; this.update(); }
  hide() { this.on = false; }
  /** 出す区分けをしぼる（スマホ用）。null で全部 */
  only(list) { this.#only = list; this.#sig = ''; this.body.scrollTop = 0; }

  /** 作り直しが必要になる変化だけを文字にしたもの */
  #shape() {
    const { A } = this, { store, s } = A, { pick } = store;
    if (!s) return '';
    if (pick && ['trans', 'mark', 'gap', 'edge'].includes(pick.kind)) { const c = O.find(s, pick.id)?.c; return pick.kind + pick.id + (pick.side || '') + (c?.[pick.side]?.type || '') + (pick.f ?? ''); }
    const list = store.clips, fx = (l) => (l || []).map((e) => e.id + (e.mask || []).map((m) => m.id + m.shape + m.inv).join()).join();
    if (!list.length) return 'seq' + s.id + A.p.luts.length;
    return list.map((c) => c.id).join() + A.textSel?.a + list.slice(0, 2).concat(list.filter((c) => c.kind === 'audio').slice(0, 1)).map((c) => [c.id, c.uni, fx(c.fx), fx(c.afx), (c.masks || []).map((m) => m.id + m.shape + m.inv).join(), c.ai?.type, c.ao?.type, c.al?.type, !!c.color2, c.t && [c.t.emoji, !!c.t.color2, c.t.l1w > 0, c.t.l2w > 0, c.t.sh > 0, !!c.t.bg, c.t.vert, c.t.italic, c.t.under], c.s?.type && [c.s.type, !!c.s.fill2, c.s.lw > 0, c.s.sh > 0], c.media && A.store.medias.has(c.media)].join('/')).join('|') + s.w + s.h + A.p.luts.length + !!A.fxClip;
  }
  update() {
    if (!this.on || !this.A.s) return;
    const sig = this.#shape();
    if (sig !== this.#sig) { const keep = sig.split(',')[0].slice(0, 12) === this.#sig.split(',')[0].slice(0, 12) ? this.body.scrollTop : 0; this.#sig = sig; this.#build(); this.body.scrollTop = keep; }
    for (const r of this.#rows) r.sync();
  }
  #build() {
    const { A, body } = this, { store, s } = A, { pick } = store, only = this.#only, add = (id, ...secs) => { const R = new Rows(A, id); R.flat = !!only; for (const k of secs) if (!only || only.includes(k)) SECTIONS[k](R); body.append(R.el); this.#rows.push(R); return R; };
    body.textContent = '';
    this.#rows = [];
    if (pick?.kind === 'trans') { this.#trans(pick); return; }
    if (pick?.kind === 'mark') { this.#mark(pick); return; }
    if (pick?.kind === 'gap') { body.append(h('div', { class: 'who' }, h('b', null, 'すき間'), h('span', null, A.tc(pick.e - pick.f))), h('div', { class: 'btns' }, btn('ripple', 'すき間を詰める', () => A.closeGap(), { class: 'go' }))); return; }
    if (pick?.kind === 'edge') { const c = O.find(s, pick.id)?.c; if (c) { body.append(...[h('div', { class: 'who' }, h('b', null, pick.side === 'in' ? 'クリップの頭' : 'クリップの終わり'), h('span', null, c.name)), !A.phone && h('p', { class: 'note' }, 'Ctrl＋左右の矢印で1コマずつ、Shift も押すと5コマずつ動きます。'), segment({ label: '動かし方', items: TRIMS, get: () => pick.mode, set: (v) => { store.choose({ ...pick, mode: v }); this.#sig = ''; } }), h('div', { class: 'btns' }, [-5, -1, 1, 5].map((d) => btn(null, d > 0 ? `+${d}` : String(d), () => A.trimBy(d), { class: 'tiny' }))), h('div', { class: 'btns' }, btn('split', '2画面で見ながら直す', () => A.trimMode(), { class: 'tiny' }), A.seams.length > 0 && btn('join', 'つなぎ直す', () => A.join(), { class: 'tiny', 'data-tip': '切っただけの所を、1つのクリップに戻します' }), btn('trans', 'ここにトランジション', () => A.addTrans(), { class: 'tiny' }))].filter(Boolean)); } return; }
    const list = store.clips;
    if (!list.length || only?.includes('seq')) { add(null, 'seq'); if (!only) body.append(h('p', { class: 'note dim' }, 'クリップを選ぶと、ここに位置・大きさ・エフェクトなどの設定が出ます。')); return; }
    const v = list.find((c) => isVisual(c)), a = list.find((c) => c.kind === 'audio'), cap = !v && !a && list.find((c) => c.kind === 'cap'), m = v || a || cap;
    const info = m.media && store.medias.get(m.media), q = m.seq && seqOf(A.p, m.seq), label = h('button', { type: 'button', class: 'dot', style: { background: colorOf(m) }, 'aria-label': 'ラベルの色', 'data-tip': 'ラベルの色', onclick: (e) => openMenu(LABELS.map(([x, n]) => ({ text: n, color: x || '#555', run: () => A.setLabel(x) })), e.currentTarget) });
    if (!only) body.append(h('div', { class: 'who' }, label, h('b', { ondblclick: () => A.rename(m.id) }, list.length > (a && v && a.link === v.link ? 2 : 1) ? `${list.length}個のクリップ` : m.name || KIND_NAME[m.kind]), h('span', null, info ? (info.kind === 'audio' ? '音声' : `${info.w}×${info.h}`) + (info.kind === 'video' ? `・${Math.round(info.fps * 100) / 100}コマ` : '') : q ? `${q.w}×${q.h}` : KIND_NAME[m.kind])));
    if (m.media && store.missing.has(m.media)) body.append(h('div', { class: 'warn' }, h('p', null, 'この素材のファイルが見つかりません。'), btn('link', 'ファイルを選び直す', () => A.emit('relink', m.media), { class: 'go tiny' })));
    if (cap) { body.append(h('div', { class: 'btns' }, btn('cc', '字幕パネルで編集する', () => { A.emit('open', 'caps'); A.emit('caption', cap.id); }, { class: 'go' }))); return; }
    if (v) {
      const mid = v.kind === 'text' ? ['text'] : v.kind === 'shape' ? ['shape'] : v.kind === 'color' ? ['color'] : v.cam ? ['cam'] : [], time = ['video', 'seq'].includes(v.kind) ? ['speed'] : [];
      const R = add(v.id, ...mid, ...(v.kind === 'adjust' ? ['opacity', 'fx'] : ['motion', 'opacity', 'fx', 'crop', 'move', ...time]));
      if (v.kind === 'text') R.el.querySelector('[data-sec=text] .sec-b')?.append(styleStrip(A, R));
    }
    if (a) { if (v && !only) body.append(h('p', { class: 'split-t' }, svg('volume'), '音声')); add(a.id, 'sound', 'afx', ...(v && ['video', 'seq'].includes(v.kind) ? [] : ['speed'])); }
  }

  #trans({ id, side }) {
    const { A, body } = this, hit = O.find(A.s, id), x = hit?.c[side];
    if (!x) return;
    const snd = hit.t.type === 'a', cur = () => O.find(A.s, id)?.c[side], edit = (label, fn, tag) => { const p = A.store.pick; A.edit(label, (q) => { const y = O.find(q, id)?.c[side]; if (y) fn(y); }, { tag }); A.store.pick = p; }, R = new Rows(A, id), def = !snd && transOf(x.type), span = O.transSpan(hit.t, hit.c, side), two = !!span.a && !!span.b;
    this.#rows = [R];
    body.append(h('div', { class: 'who' }, svg('trans'), h('b', null, snd ? '音のトランジション' : def.name), h('span', null, two ? '2つのクリップの間' : side === 'ti' ? 'クリップの頭' : 'クリップの終わり')), R.el);
    R.sec('tr', '設定', () => {
      R.line('種類', snd ? select({ label: '種類', items: [['power', 'なめらか（一定の音量感）'], ['gain', '一定の変化'], ['exp', '急な変化']], get: () => cur()?.type, set: (v) => edit('種類', (y) => { y.type = v; }) }) : select({ label: '種類', items: TRANS_CATS.map((cat) => [cat, TRANS.filter((t) => t.cat === cat).map((t) => [t.id, t.name])]), get: () => cur()?.type, set: (v) => { edit('トランジションの種類', (y) => { y.type = v; y.p = transDefaults(v); }); A.store.emit('select'); } }), { cls: 'wide' });
      const lim = () => { const h2 = O.find(A.s, id); return Math.max(2, two ? Math.min(h2.c.n, O.prevOf(h2.t, h2.c)?.n || h2.c.n) * 2 : h2.c.n); };
      R.line('長さ', [slider({ label: '長さ', min: 0.05, max: 5, step: 0.01, log: true, get: () => (cur()?.n || 1) / exact(A.s.fps), set: (v) => edit('トランジションの長さ', (y) => { y.n = clamp(nearFrame(v, A.s.fps), 2, lim()); }, 'trn'), done: R.done }), frames(R, '長さ', () => cur()?.n ?? null, (v) => edit('トランジションの長さ', (y) => { y.n = clamp(v, 2, lim()); }, 'trn'))], { cls: 'slide' });
      if (two) R.line('かける位置', segment({ label: 'かける位置', items: [[0, '後ろだけ'], [0.5, '切れ目の中央'], [1, '前だけ']], get: () => cur()?.al ?? 0.5, set: (v) => edit('かける位置', (y) => { y.al = v; }) }), { cls: 'wide' });
      if (!snd && def.note) R.note(def.note);
      if (!snd) for (const p of def.p) {
        const g = () => cur()?.p?.[p.k] ?? p.def, put = (v) => edit(p.name, (y) => { y.p = { ...y.p, [p.k]: v }; }, 'trp' + p.k), o = { label: p.name, get: g, set: put, done: R.done };
        R.line(p.name, p.type === 'num' ? [slider({ ...o, min: p.min, max: p.max, step: p.step, zero: p.min < 0 ? 0 : undefined }), numField({ ...o, min: p.min, max: p.max, step: p.step, unit: p.unit, speed: Math.max(p.step, (p.max - p.min) / 400) })] : p.type === 'color' ? colorField(o) : p.type === 'bool' ? check(o) : p.type === 'choice' ? select({ ...o, items: p.items.map((n, i) => [i, n]) }) : [0, 1].flatMap((i) => [h('small', { class: 'ax' }, 'XY'[i]), numField({ label: `${p.name} ${'XY'[i]}`, get: () => g()[i], set: (v) => { const q = [...g()]; q[i] = v; put(q); }, done: R.done, unit: '%', step: 0.1, speed: 0.3 })]), { cls: p.type === 'num' ? 'slide' : p.type === 'choice' ? 'wide' : p.type === 'pt' ? 'two' : '' });
      }
    });
    body.append(h('div', { class: 'btns' }, btn('play', '見てみる', () => { const q = O.transSpan(O.find(A.s, id).t, O.find(A.s, id).c, side), m = A.sec(0.5); A.player.preview(Math.max(0, q.f0 - m), Math.min(lengthOf(A.s), q.f1 + m), q.f0); }, { class: 'tiny' }), btn('check', '「いつもの」にする', () => { if (snd) A.store.pref('transA', cur().type); else A.store.pref('transV', cur().type); A.store.pref('transN', Math.round((cur().n / exact(A.s.fps)) * 100) / 100); toast(`次からこの種類と長さで追加します${A.phone ? '' : '（Ctrl+D）'}。`); }, { class: 'tiny' }), btn('copy', 'すべての切れ目につける', () => { const t = structuredClone(cur()); A.edit('すべての切れ目に', (q) => { const tr = O.find(q, id).t; for (const c of tr.clips) if (O.prevOf(tr, c)) O.setTrans(q, c.id, 'ti', structuredClone({ ...t, al: 0.5 })); }); }, { class: 'tiny' }), btn('trash', '消す', () => A.del(), { class: 'tiny danger' })));
  }
  #mark({ id }) {
    const { A, body } = this, m = () => A.s.marks.find((x) => x.id === id), edit = (label, fn, tag) => { const p = A.store.pick; A.edit(label, (q) => { const x = q.marks.find((y) => y.id === id); if (x) fn(x); }, { tag }); A.store.pick = p; }, R = new Rows(A, null);
    if (!m()) return;
    this.#rows = [R];
    const name = h('input', { type: 'text', class: 'field', placeholder: '名前', value: m().name, 'aria-label': 'マーカーの名前', oninput: () => edit('マーカーの名前', (x) => { x.name = name.value; }, 'mn') }), note = h('textarea', { class: 'field', rows: 3, placeholder: 'メモ', 'aria-label': 'メモ', oninput: () => edit('マーカーのメモ', (x) => { x.note = note.value; }, 'mt') });
    note.value = m().note || ''; for (const x of [name, note]) { x.addEventListener('keydown', (e) => e.stopPropagation()); x.addEventListener('blur', R.done); }
    body.append(h('div', { class: 'who' }, svg('marker'), h('b', null, 'マーカー')), R.el);
    R.add(name, null);
    R.line('位置', frames(R, '位置', () => m()?.f ?? null, (v) => edit('マーカーを動かす', (x) => { x.f = v; }, 'mf')));
    R.line('長さ', frames(R, '長さ', () => m()?.n ?? null, (v) => edit('マーカーの長さ', (x) => { x.n = v; }, 'ml')));
    R.line('色', h('span', { class: 'swatches' }, LABELS.slice(1).map(([v, n]) => h('button', { type: 'button', class: 'swatch', style: { background: v }, 'aria-label': n, onclick: () => edit('マーカーの色', (x) => { x.color = v; }) }))), { cls: 'wide' });
    R.add(note, null);
    body.append(h('div', { class: 'btns' }, btn('goIn', 'ここへ移動', () => A.player.seek(m().f), { class: 'tiny' }), btn('trash', '消す', () => A.del(), { class: 'tiny danger' })));
  }
}
/** 文字の飾りを、小さな見本で選ぶ */
export function styleStrip(A, R, { cap = false } = {}) {
  const el = h('div', { class: 'chips' }, (cap ? CAP_STYLES.map((x, i) => ({ id: i, name: x.name, t: x.st })) : TEXT_STYLES.slice(0, 24)).map((x) => h('button', { type: 'button', class: 'chipb', 'data-tip': x.name, 'aria-label': `飾り：${x.name}`, onclick: () => (cap ? R.style(x.t) : A.applyStyle(x.t, same(A, R.c), x.name)) }, h('span', { style: chipCss(x.t) }, 'あ'))));
  el.sync = () => {};
  return h('div', { class: 'strip' }, h('small', null, '飾り'), el, !cap && h('button', { type: 'button', class: 'link note', onclick: () => A.emit('keepfx', { kind: 't', t: A.styleOf(R.c.t), name: R.c.t.s.split('\n')[0].slice(0, 10) }) }, 'いまの飾りを保存'));
}
/** 見本の文字の、だいたいの見た目（CSSで描く軽いもの） */
export function chipCss(t) {
  const px = 17, line = (c, w) => (w > 0 ? Array.from({ length: 12 }, (_, i) => `${(Math.cos((i / 12) * 6.283) * w * px).toFixed(1)}px ${(Math.sin((i / 12) * 6.283) * w * px).toFixed(1)}px 0 ${c}`) : []), sh = [...line(t.l1, Math.min(0.14, t.l1w / 200)), ...line(t.l2, t.l2w > 0 ? Math.min(0.22, (t.l1w + t.l2w) / 200) : 0), ...(t.sh > 0 ? [`${((t.shd / 100) * px * Math.cos((t.sha * Math.PI) / 180)).toFixed(1)}px ${((t.shd / 100) * px * Math.sin((t.sha * Math.PI) / 180)).toFixed(1)}px ${((t.shb / 100) * px).toFixed(1)}px ${t.shc}`] : [])];
  return { fontFamily: `"${fontOf(t.font).family}"`, fontWeight: fontOf(t.font).weight, fontStyle: t.italic ? 'italic' : 'normal', fontSize: px + 'px', textShadow: sh.join(',') || 'none', background: t.bg || 'none', borderRadius: (t.bgr / 100) * 12 + 'px', padding: t.bg ? '0 5px' : '0', ...(t.color2 ? { color: t.color, backgroundImage: '', WebkitTextFillColor: '' } : { color: t.color }) };
}
