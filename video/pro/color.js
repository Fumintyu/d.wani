// カラーのパネル。明るさ・ルック・カーブ・カラーホイール・特定の色だけの補正を、上から順にかける。

import { getAt, valueAt } from './anim.js';
import { GRADE, gradeDefaults, isGraded, LOOKS } from './grade.js';
import { autoTone, balance, colorAt, matchCurves, readClip } from './match.js';
import { isVisual } from './model.js';
import * as O from './ops.js';
import { Rows } from './props.js';
import { btn, iconBtn, openMenu, toast } from './ui.js';
import { clamp, h, rafOnce } from './util.js';
import { curveEd, grayBack, hueBack, rangeEd, wheel } from './wheels.js';

const DEF = gradeDefaults(), G = Object.fromEntries(GRADE.map((x) => [x.k, x]));
const TRACK = { temp: 'linear-gradient(90deg,#3f78d8,#6b6f6d 50%,#e59a35)', tint: 'linear-gradient(90deg,#4fae5c,#6b6f6d 50%,#c557b5)', sat: 'linear-gradient(90deg,#6b6f6d,#d0554c)', vib: 'linear-gradient(90deg,#6b6f6d,#d0554c)', stemp: 'linear-gradient(90deg,#3f78d8,#6b6f6d 50%,#e59a35)', stint: 'linear-gradient(90deg,#4fae5c,#6b6f6d 50%,#c557b5)', ssat: 'linear-gradient(90deg,#6b6f6d,#d0554c)', shue: 'linear-gradient(90deg,#2bb,#22c,#c2c,#c22,#cc2,#2c2,#2bb)' };

/** カラーの項目。まだエフェクトがついていなくても、初期値を見せて、動かしたときに足す */
class GRows extends Rows {
  constructor(A, c, ids) { super(A, c.id, { like: ids }); this.gid = A.gradeId(c); }
  path(k) { return `fx.${this.gid}.p.${k}`; }
  key(path) { return path.split('.p.')[1]; }
  prep(q) { this.A.readyGrade(q); }
  base(c, path) { return getAt(c, path) ?? DEF[this.key(path)]; }
  get(path) { const { c } = this; return c ? valueAt(c, path, this.t) ?? DEF[this.key(path)] : DEF[this.key(path)]; }
  set(path, v, label) { const k = this.key(path); this.A.setGrade({ [k]: v }, label || G[k].name, 'g' + this.id + k, this.like); }
  n(k, o = {}) { const x = G[k]; return this.num(this.path(k), x.name, { min: x.min, max: x.max, step: x.step, unit: x.unit, def: x.def, zero: x.min < 0 ? 0 : undefined, track: TRACK[k], ...o }); }
  val(k) { return this.get(this.path(k)); }
  put(k, v) { this.set(this.path(k), v, G[k].name); }
}

export class ColorPanel {
  #sig = ''; tabC = 'cm';
  constructor(A) {
    this.A = A;
    const { store, player } = A;
    this.who = h('b', null, '');
    this.before = iconBtn('split', '前と後を見比べる（押している間だけ、調整前を表示）', () => {}, { class: 'mini' });
    const plain = (on) => { player.renderer.plain = on; player.redraw(); this.before.setAttribute('aria-pressed', String(on)); };
    this.before.addEventListener('pointerdown', (e) => { this.before.setPointerCapture(e.pointerId); plain(true); });
    for (const t of ['pointerup', 'pointercancel']) this.before.addEventListener(t, () => plain(false));
    this.on = iconBtn('eye', 'カラー調整の入・切', () => { const c = this.target, e = c && A.gradeOf(c); if (e) A.edit(e.on === false ? 'カラーを使う' : 'カラーを止める', (q) => { const x = O.find(q, c.id).c.fx.find((y) => y.id === e.id); x.on = x.on === false; }); }, { class: 'mini' });
    this.head = h('div', { class: 'pane-h' }, this.who, h('span', { style: { flex: '1' } }), this.before, this.on, iconBtn('menu', 'カラーのメニュー', (e) => openMenu(this.#menu(), e.currentTarget), { class: 'mini' }));
    this.body = h('div', { class: 'scroll props color' });
    this.el = h('div', { class: 'pane' }, this.head, this.body);
    const go = rafOnce(() => this.update());
    for (const e of ['change', 'select', 'media', 'prefs', 'lut']) store.on(e, go);
    player.on('time', () => { if (!player.playing) go(); });
    player.on('state', go);
  }
  show() { this.shown = true; this.update(); this.stop ||= this.A.probe.watch(() => this.hist?.()); }
  hide() { this.shown = false; this.stop?.(); this.stop = null; }

  /** 調整する相手。選んでいるもの、いなければ再生位置でいちばん手前の映像 */
  get target() { const { A } = this; if (!A.s) return null; const l = A.store.clips.filter(isVisual); return l.find((c) => A.f >= c.f && A.f < O.endOf(c)) || l[0] || [...O.tracksOf(A.s, 'v')].reverse().filter((t) => !t.off && !t.lock).map((t) => O.clipAt(t, A.f)).find((c) => c && !c.off && !['text', 'shape'].includes(c.kind)) || null; }
  get ids() { const l = this.A.store.clips.filter(isVisual).map((c) => c.id); return l.length ? l : this.target ? [this.target.id] : []; }

  update() {
    if (!this.shown || !this.A.s) return;
    const { A } = this, c = this.target, e = c && A.gradeOf(c), ids = this.ids;
    this.who.textContent = c ? (ids.length > 1 ? `${ids.length}個のクリップ` : c.name) : 'カラー';
    this.before.disabled = this.on.disabled = !e;
    this.on.setAttribute('aria-pressed', String(!!e && e.on !== false));
    const sig = c ? [ids.join(), A.gradeId(c), Object.keys(c.k).filter((k) => k.startsWith('fx.')).join(), A.p.luts.length, this.tabC, e?.p.so].join('|') : '';
    if (sig !== this.#sig) { this.#sig = sig; const y = this.body.scrollTop; this.#build(c, ids); this.body.scrollTop = y; }
    this.R?.sync();
  }

  #build(c, ids) {
    const { A, body } = this;
    A.samples?.drop(body);
    body.textContent = '';
    this.R = null; this.hist = null;
    if (!c) { body.append(h('div', { class: 'void' }, h('p', null, 'クリップを選ぶと、色を調整できます'), h('small', null, '全体にまとめてかけたいときは「追加」→「調整レイヤー」を使います'))); return; }
    const R = (this.R = new GRows(A, c, ids)), reset = (keys) => iconBtn('reset', 'この区分けを初期値に戻す', () => A.setGrade(Object.fromEntries(keys.map((k) => [k, structuredClone(DEF[k])])), 'カラーを初期値に', undefined, ids), { class: 'mini' }), of = (g) => GRADE.filter((x) => x.g === g).map((x) => x.k);
    body.append(R.el);
    R.sec('g-basic', '基本補正', () => {
      R.buttons(btn('sparkle', '自動で整える', () => this.auto(), { class: 'tiny' }), btn('dropper', '白い所を選んで色を直す', () => this.white(), { class: 'tiny' }));
      for (const k of ['temp', 'tint', 'sat', 'vib', 'exp', 'con', 'hi', 'sh', 'wh', 'bl']) R.n(k);
    }, { right: reset([...of('basic'), ...of('light')]), icon: 'tune' });
    R.sec('g-look', 'ルック', () => {
      const tiles = [['', 'なし'], ...A.p.luts.map((l) => [l.id, l.name]), ...LOOKS.map((l) => [l.id, l.name])], grid = h('div', { class: 'looks scroll', role: 'listbox', 'aria-label': 'ルック' }, tiles.map(([id, name]) => h('button', { type: 'button', role: 'option', 'data-id': id, 'data-tip': name, onclick: () => { const l = LOOKS.find((x) => x.id === id); A.setGrade({ look: id, lookA: 100, ...(l?.extra || {}) }, id ? `ルック：${name}` : 'ルックを外す', undefined, ids); } }, A.samples.lazy(h('canvas', null), 'look', id), h('span', null, name))));
      grid.sync = () => { const v = R.val('look'); for (const b of grid.children) b.setAttribute('aria-selected', String(b.dataset.id === v)); };
      R.add(grid);
      R.buttons(btn('plus', 'LUT（.cube）を読み込む', () => A.emit('lutfile', (id) => A.setGrade({ look: id, lookA: 100 }, 'LUTを使う', undefined, ids)), { class: 'tiny' }));
      R.n('lookA'); R.n('faded'); R.n('sharp');
      R.add(h('div', { class: 'wheels two' }, this.#wheel(R, 'ts', false), this.#wheel(R, 'th', false)), () => { for (const w of R.el.querySelectorAll('.wheels.two .wheelone > :first-child')) w.sync?.(); });
      R.n('tb');
      A.samples.fresh();
    }, { right: reset(of('look')), icon: 'palette' });
    R.sec('g-curve', 'カーブ', () => {
      const tabs = [['cm', '全体', '#ffffff'], ['cr', '赤', '#ff6f63'], ['cg', '緑', '#63d186'], ['cb', '青', '#7c9bff'], ['hs', '色ごとの鮮やかさ'], ['hh', '色ごとの色合い'], ['hl', '色ごとの明るさ'], ['ls', '明るさ別の鮮やかさ'], ['ss', '鮮やかさの伸び']];
      R.add(h('div', { class: 'ctabs' }, tabs.map(([k, n]) => h('button', { type: 'button', 'aria-pressed': String(this.tabC === k), onclick: () => { this.tabC = k; this.update(); } }, n))), null);
      const k = this.tabC, rgb = k[0] === 'c', kind = rgb ? 'rgb' : k[0] === 'h' ? 'hue' : 'span';
      const ed = curveEd({ label: G[k].name, kind, get: () => R.val(k), set: (v) => R.put(k, v), done: R.done, color: () => tabs.find((t) => t[0] === k)[2] || '#fff', hist: rgb ? () => A.probe.hist({ cm: 'y', cr: 'r', cg: 'g', cb: 'b' }[k]) : null, under: rgb ? () => tabs.slice(0, 4).filter((t) => t[0] !== k && JSON.stringify(R.val(t[0])) !== JSON.stringify(DEF[t[0]])).map((t) => [R.val(t[0]), t[2] + '66']) : null, back: k === 'ls' ? grayBack(false) : k === 'ss' ? grayBack(true) : rgb ? null : hueBack({ hs: 'sat', hh: 'hue', hl: 'lum' }[k]) });
      this.hist = rgb ? () => ed.sync() : null;
      R.add(h('div', { class: 'edbox' }, ed), () => ed.sync());
      R.note(rgb ? `線を押すと点が増えます。点を${A.phone ? '2回つづけて押す' : 'ダブルクリックする'}か、外へ引っぱると消えます。` : '変えたい色の所を押して、上下に動かします。');
      R.buttons(btn('reset', 'このカーブを戻す', () => A.setGrade({ [k]: structuredClone(DEF[k]) }, 'カーブを戻す', undefined, ids), { class: 'tiny' }), !rgb && kind === 'hue' && btn('dropper', '画面から色を選ぶ', () => this.#pick().then((v) => { if (!v) return; const u = hslOf(v)[0], pts = R.val(k).filter((q) => Math.abs(q[0] - u) > 0.03); A.setGrade({ [k]: [...pts, [Math.round(u * 1000) / 1000, k === 'hs' ? 0.7 : 0.6]].sort((a, b) => a[0] - b[0]) }, G[k].name, undefined, ids); }), { class: 'tiny' }), rgb && btn('graph', 'えらぶ', (e) => openMenu([['S字（くっきり）', [[0, 0], [0.25, 0.18], [0.75, 0.83], [1, 1]]], ['逆S字（やわらか）', [[0, 0], [0.25, 0.32], [0.75, 0.69], [1, 1]]], ['マット', [[0, 0.1], [0.25, 0.25], [0.75, 0.78], [1, 0.94]]], ['明るく', [[0, 0], [0.45, 0.58], [1, 1]]], ['暗く', [[0, 0], [0.55, 0.42], [1, 1]]], ['ネガ（反転）', [[0, 1], [1, 0]]]].map(([text, v]) => ({ text, run: () => A.setGrade({ [k]: v }, `カーブ：${text}`, undefined, ids) })), e.currentTarget), { class: 'tiny' }));
    }, { right: reset(of('curve')), icon: 'graph' });
    R.sec('g-wheel', 'カラーホイール', () => {
      R.add(h('div', { class: 'wheels' }, ['ws', 'wm', 'wt'].map((k) => this.#wheel(R, k))), () => { for (const w of R.el.querySelectorAll('.wheels:not(.two) .wheelone > :first-child')) w.sync?.(); });
      R.buttons(btn('blend', 'ほかのクリップに色を合わせる', (e) => this.#matchMenu(e.currentTarget), { class: 'tiny' }));
    }, { right: reset(of('wheel')), icon: 'target' });
    R.sec('g-sec', '特定の色だけ補正', () => {
      R.buttons(btn('dropper', '画面から色を選ぶ', () => this.#pick().then((v) => { if (!v) return; const [u, s, l] = hslOf(v), q = (x) => Math.round(clamp(x, 0, 1) * 1000) / 1000; A.setGrade({ so: true, sk: [q(u), 0.05, 0.04, q(s - 0.28), 1, 0.08, q(l - 0.3), q(l + 0.3), 0.08] }, '対象の色を選ぶ', undefined, ids); }), { class: 'tiny' }), btn('plus', '色を足す', () => this.#pick().then((v) => { if (!v) return; const [u, s, l] = hslOf(v), k = [...R.val('sk')], d = ((u - k[0] + 1.5) % 1) - 0.5, a = Math.min(-k[1], d - 0.01), b = Math.max(k[1], d + 0.01); k[0] = (k[0] + (a + b) / 2 + 1) % 1; k[1] = (b - a) / 2; k[3] = Math.min(k[3], s - 0.02); k[6] = Math.min(k[6], l - 0.03); k[7] = Math.max(k[7], l + 0.03); A.setGrade({ so: true, sk: k.map((x) => Math.round(clamp(x, 0, 1) * 1000) / 1000) }, '対象の色を足す', undefined, ids); }), { class: 'tiny' }));
      R.bool(R.path('so'), 'この補正を使う'); R.bool(R.path('sview'), '対象だけを色つきで表示'); R.bool(R.path('sinv'), '対象を反転');
      const key = (i, j, s) => ({ get: () => { const k = R.val('sk'); return i === 0 ? { a: k[0] - k[1], b: k[0] + k[1], s: k[2] } : { a: k[i], b: k[j], s: k[s] }; }, set: ({ a, b, s: q }) => { const k = [...R.val('sk')]; if (i === 0) { k[0] = Math.round((((a + b) / 2 + 2) % 1) * 1000) / 1000; k[1] = Math.round(((b - a) / 2) * 1000) / 1000; k[2] = q; } else { k[i] = a; k[j] = b; k[s] = q; } A.setGrade({ so: true, sk: k }, '対象の色', 'gsk', ids); }, done: R.done });
      R.add(h('h4', null, 'えらぶ色の範囲'));
      const hueNow = () => R.val('sk')[0];
      for (const [name, o, paint, wrap] of [['色合い', key(0), (g, x, y, w, hh) => { const c = g.createLinearGradient(x, 0, x + w, 0); for (let i = 0; i <= 12; i++) c.addColorStop(i / 12, `hsl(${i * 30} 75% 48%)`); g.fillStyle = c; g.fillRect(x, y, w, hh); }, true], ['鮮やかさ', key(3, 4, 5), (g, x, y, w, hh) => { const c = g.createLinearGradient(x, 0, x + w, 0), u = hueNow() * 360; c.addColorStop(0, '#777'); c.addColorStop(1, `hsl(${u} 90% 48%)`); g.fillStyle = c; g.fillRect(x, y, w, hh); }], ['明るさ', key(6, 7, 8), (g, x, y, w, hh) => { const c = g.createLinearGradient(x, 0, x + w, 0), u = hueNow() * 360; c.addColorStop(0, '#000'); c.addColorStop(0.5, `hsl(${u} 70% 48%)`); c.addColorStop(1, '#fff'); g.fillStyle = c; g.fillRect(x, y, w, hh); }]]) R.line(name, rangeEd({ label: name, ...o, paint, wrap }), { cls: 'wide rng' });
      R.add(h('h4', null, 'えらんだ色の補正'));
      for (const k of ['sexp', 'stemp', 'stint', 'scon', 'ssat', 'shue']) R.n(k);
    }, { right: reset(of('sec')), open: false, icon: 'target' });
    R.sec('g-vig', '周辺光量・粒子', () => { for (const k of of('vig')) R.n(k); }, { right: reset(of('vig')), open: false, icon: 'safe' });
  }
  #wheel(R, k, lum = true) { const w = wheel({ label: G[k].name, get: () => R.val(k), set: (v) => R.put(k, v), done: R.done, lum }); return h('div', { class: 'wheelone' }, w, !lum && h('span', null, G[k].name)); }

  // ---- 自動 ----

  async #read(c, o) { try { return await readClip(this.A, c, this.A.f, o); } catch (e) { console.warn(e); toast('絵を読み取れませんでした。', { bad: true }); return []; } }
  async auto() {
    const { A } = this, c = this.target;
    if (!c) return;
    const v = autoTone(await this.#read(c));
    if (v) A.setGrade(v, '色を自動で整える', undefined, this.ids); else toast('この場面からは決められませんでした。');
  }
  async #pick(text = '色を選びたい所を押してください') { const { A } = this, c = this.target; A.emit('open', 'program'); const at = await A.pm.pickPoint(text); return at && c ? colorAt(A, c, at.x, at.y) : null; }
  async white() { const { A } = this, ids = this.ids, v = await this.#pick('白か灰色のはずの所を押してください'); if (v) A.setGrade(balance(v), 'ホワイトバランス', undefined, ids); }
  #matchMenu(at) {
    const { A } = this, c = this.target, t = O.find(A.s, c.id).t, others = A.store.clips.filter((x) => x !== c && isVisual(x)), item = (x, text) => x && { text: `${text}（${x.name}）`, run: () => this.match(x) };
    openMenu([item(O.prevOf(t, c) || t.clips.filter((x) => O.endOf(x) <= c.f).at(-1), '前のクリップに'), item(O.nextOf(t, c) || t.clips.find((x) => x.f >= O.endOf(c)), '次のクリップに'), ...others.slice(0, 5).map((x) => item(x, '選んでいる')), { head: '同じトラックのクリップ' }, ...t.clips.filter((x) => x !== c).slice(0, 12).map((x) => ({ text: x.name, key: A.tc(x.f), run: () => this.match(x) }))].filter(Boolean), at);
  }
  /** ほかのクリップの、いまの見た目に近づける */
  async match(other) {
    const { A } = this, c = this.target, mid = (x) => (A.f >= x.f && A.f < O.endOf(x) ? A.f : Math.round(x.f + x.n / 2)), a = await readClip(A, c, mid(c)).catch(() => []), b = await readClip(A, other, mid(other), { raw: false }).catch(() => []), v = matchCurves(a, b);
    if (!v) { toast('絵を読み取れませんでした。', { bad: true }); return; }
    A.setGrade({ ...DEF, ...v }, '色を合わせる', undefined, [c.id]);
    toast(`「${other.name}」の色に近づけました。`);
  }

  #menu() {
    const { A } = this, c = this.target, e = c && A.gradeOf(c);
    return [
      { text: 'カラーをコピー', icon: 'copy', on: !!e, run: () => { A.gradeClip = structuredClone(e.p); toast('カラーをコピーしました。'); } },
      { text: 'カラーを貼りつけ', on: !!A.gradeClip && !!c, run: () => A.setGrade(A.gradeClip, 'カラーを貼りつけ', undefined, this.ids) },
      { text: '同じトラックの全部に貼りつけ', on: !!e, run: () => A.setGrade(e.p, 'カラーを全部に', undefined, O.find(A.s, c.id).t.clips.filter(isVisual).map((x) => x.id)) }, null,
      { text: 'この色を調整レイヤーにする', icon: 'tune', on: !!e, run: () => { const p = structuredClone(e.p); A.addAdjust(); A.setGrade(p, '調整レイヤー'); } },
      { text: '自分の一覧に保存…', icon: 'starOn', on: !!e, run: () => A.emit('keepfx', { kind: 'fx', list: [structuredClone(e)], name: 'マイカラー' }) },
      { text: 'LUTファイル（.cube）を読み込む…', run: () => A.emit('lutfile', (id) => A.setGrade({ look: id, lookA: 100 }, 'LUTを使う', undefined, this.ids)) }, null,
      { text: 'すべて初期値に戻す', icon: 'reset', on: !!e && isGraded(e.p), danger: true, run: () => A.setGrade(structuredClone(DEF), 'カラーを初期値に', undefined, this.ids) },
    ];
  }
}
/** 0〜1 の色を [色相, 彩度, 明るさ] に */
function hslOf([r, g, b]) { const a = Math.max(r, g, b), c = Math.min(r, g, b), l = (a + c) / 2, d = a - c; if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)), u = a === r ? ((g - b) / d + 6) % 6 : a === g ? (b - r) / d + 2 : (r - g) / d + 4; return [u / 6, Math.min(1, s), l]; }
