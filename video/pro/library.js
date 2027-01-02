// エフェクトの一覧と、文字・図形の一覧。ダブルクリックで選んでいるクリップにつき、ドラッグで好きな場所に置ける。

import { AFX, AFX_CATS, AFX_PRESETS } from './dsp.js';
import { FX, FX_CATS } from './fx.js';
import { LOOKS } from './grade.js';
import { icon } from './icons.js';
import { SHAPE } from './model.js';
import { STAMPS, TEMPLATES, TEXT_STYLES } from './presets.js';
import { SHAPES } from './shape.js';
import { prefs } from './store.js';
import { TRANS, TRANS_CATS } from './trans.js';
import { askText, btn, colorField, holdOn, iconBtn, matches, openMenu, search, toast } from './ui.js';
import { h } from './util.js';

const STRANS = [['power', 'なめらか（一定の音量感）'], ['gain', '一定の変化'], ['exp', '急な変化']];
const TOUCH = () => matchMedia('(hover:none)').matches;
const fold = new Set();

/** 見出しつきの棚。絵のついた札を並べる */
class Shelf {
  constructor(A, { id, tabs, hint }) {
    Object.assign(this, { A, id, tabs });
    this.tab = prefs['tab_' + id] && tabs.some((t) => t.id === prefs['tab_' + id]) ? prefs['tab_' + id] : tabs[0].id;
    this.find = search('さがす', (v) => { this.q = v; this.render(); });
    this.strip = h('div', { class: 'strip-t', role: 'tablist' }, tabs.map((t) => h('button', { type: 'button', role: 'tab', 'data-id': t.id, onclick: () => this.go(t.id) }, t.name)));
    this.body = h('div', { class: 'scroll shelf' });
    this.el = h('div', { class: 'pane lib' }, h('div', { class: 'pane-h' }, this.find), this.strip, this.body, hint && h('p', { class: 'note dim foot-note' }, hint));
    this.q = '';
    // スマホでは、さがす欄はふだんしまっておく（切りかえの並びは、板の見出しに入る）
    if (A.phone) this.strip.prepend(iconBtn('search', 'さがす', () => { if (this.el.classList.toggle('finding')) this.find.input.focus(); else if (this.q) { this.q = ''; this.find.input.value = ''; this.render(); } }));
  }
  go(id) { this.tab = id; this.A.store.pref('tab_' + this.id, id); this.q = ''; this.find.input.value = ''; this.render(); this.body.scrollTop = 0; }
  show() { if (!this.made) { this.made = true; this.render(); } this.onshow?.(); }
  render() {
    for (const b of this.strip.children) b.setAttribute('aria-selected', String(!this.q && b.dataset.id === this.tab));
    this.A.samples.drop(this.body);
    this.body.textContent = '';
    const list = this.q ? this.tabs : this.tabs.filter((t) => t.id === this.tab);
    for (const t of list) t.make.call(this, this.body, this.q);
    if (!this.body.children.length) this.body.append(h('div', { class: 'void' }, h('p', null, '見つかりませんでした')));
  }
  /** 名前のついたかたまり。中身が空なら出さない */
  group(box, name, tiles, { cls = '' } = {}) {
    const l = tiles.filter(Boolean);
    if (!l.length) return;
    const key = this.id + name, grid = h('div', { class: 'tiles ' + cls }, l), head = h('button', { type: 'button', class: 'shelf-h', 'aria-expanded': String(!fold.has(key) || !!this.q), onclick: () => { const on = fold.has(key); if (on) fold.delete(key); else fold.add(key); grid.hidden = !on; head.setAttribute('aria-expanded', String(on)); } }, h('span', { class: 'ic', html: icon('chev') }), name, h('small', null, String(l.length)));
    grid.hidden = fold.has(key) && !this.q;
    box.append(head, grid);
  }
  /** 札1枚。item はドラッグで運ぶもの、use はダブルクリック（指なら1回押す）でつけるとき */
  tile({ name, kind = null, id = '', item, use, fav = null, face = null, menu = null, tip = null, move = true, cls = '' }) {
    if (this.q && !matches(this.q, name, tip)) return null;
    const star = () => { const on = prefs.favFx.includes(fav); this.A.store.pref('favFx', on ? prefs.favFx.filter((x) => x !== fav) : [...prefs.favFx, fav]); el.querySelector('.fav').setAttribute('aria-pressed', String(!on)); };
    const cv = face || this.A.samples.lazy(h('canvas', null), kind, id), el = h('div', { class: 'lt ' + cls, role: 'button', tabindex: 0, 'aria-label': name, 'data-tip': tip, 'data-id': id || null }, h('div', { class: 'pic' }, cv, fav && h('button', { type: 'button', class: 'fav', 'aria-label': 'お気に入り', 'aria-pressed': String(prefs.favFx.includes(fav)), html: icon('starOn'), onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); star(); } })), h('span', null, name));
    if (kind && move && ['fx', 'trans', 'tmpl'].includes(kind)) this.A.samples.hover(el, cv, kind, id);
    let moved = false;
    if (item && !this.A.phone) el.addEventListener('pointerdown', (e) => { moved = false; this.A.carry(e, { name, ...item }, { onstart: () => { moved = true; }, img: cv.tagName === 'CANVAS' ? cv.toDataURL('image/png') : null }); });
    el.addEventListener('dblclick', () => use());
    el.addEventListener('click', (e) => { for (const x of this.body.querySelectorAll('.lt.on')) x.classList.remove('on'); el.classList.add('on'); if (!moved && (e.pointerType === 'touch' || TOUCH())) use(); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); use(); } });
    if (this.A.phone) { if (menu || fav) holdOn(el, (e) => openMenu([fav && { text: 'お気に入り', icon: 'star', check: prefs.favFx.includes(fav), run: star }, ...(menu?.() || [])], { x: e.clientX, y: e.clientY }, { title: name })); } else if (menu) el.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(menu(), { x: e.clientX, y: e.clientY }); });
    return el;
  }
}

/** 音の効果の札に描く絵 */
const face = (name) => h('span', { class: 'face', html: icon(name) });
const AFACE = { 音量をととのえる: 'volume', 音質: 'eq', 雑音を減らす: 'sparkle', '響き・変化': 'music', 左右: 'swap' };

export function effectsPanel(A) {
  const needs = (fn) => () => { if (!A.store.sel.size && A.phone) A.selectAt(); if (!A.store.sel.size) { toast(`先に、タイムラインのクリップを選んでください。${A.phone ? '' : 'ドラッグして直接のせることもできます。'}`); return; } fn(); };
  const fxTile = (S, x) => S.tile({ name: x.name, kind: 'fx', id: x.id, fav: 'fx:' + x.id, item: { kind: 'fx', id: x.id }, use: needs(() => A.addFx(x.id)), tip: x.en });
  const trTile = (S, x) => S.tile({ name: x.name, kind: 'trans', id: x.id, fav: 'trans:' + x.id, item: { kind: 'trans', id: x.id }, use: () => { if (A.store.pick?.kind === 'trans') A.swapTrans(x.id); else A.addTrans(x.id); }, tip: x.en, menu: () => [{ text: 'つける', icon: 'plus', run: () => A.addTrans(x.id) }, { text: `「いつもの」にする${A.phone ? '' : '（Ctrl+D でつく）'}`, icon: 'check', check: prefs.transV === x.id, run: () => A.store.pref('transV', x.id) }] });
  const afTile = (S, x) => S.tile({ name: x.name, id: x.id, face: face(AFACE[x.cat] || 'eq'), fav: 'afx:' + x.id, item: { kind: 'afx', id: x.id }, use: needs(() => A.addAfx([[x.id, {}]])), tip: x.en, cls: 'flat' });
  const lkTile = (S, x) => S.tile({ name: x.name, kind: 'look', id: x.id, fav: 'look:' + x.id, item: { kind: 'look', id: x.id }, use: needs(() => A.setLook(x.id)) });
  const ownTile = (S, o, i) => S.tile({ name: o.name, face: face(o.sound ? 'eq' : 'starOn'), cls: 'flat', item: { kind: 'own', own: o, sound: !!o.sound }, use: needs(() => A.addOwn(o)), menu: () => [{ text: '名前を変える…', icon: 'edit', run: () => askText({ title: '名前', value: o.name }).then((v) => { if (!v) return; const l = structuredClone(prefs.own || []); l[i].name = v; A.store.pref('own', l); S.render(); }) }, { text: '消す', icon: 'trash', danger: true, run: () => { A.store.pref('own', (prefs.own || []).filter((_, j) => j !== i)); S.render(); } }] });
  const S = new Shelf(A, {
    id: 'fx', hint: TOUCH() ? '押すと、選んでいるクリップにつきます' : 'ダブルクリックで選んだクリップに。ドラッグでもつけられます',
    tabs: [
      { id: 'v', name: '映像', make(box) { for (const c of FX_CATS) this.group(box, c, FX.filter((x) => x.cat === c).map((x) => fxTile(this, x))); } },
      { id: 't', name: '切りかえ', make(box) { for (const c of TRANS_CATS) this.group(box, c, TRANS.filter((x) => x.cat === c).map((x) => trTile(this, x))); this.group(box, '音のクロスフェード', STRANS.map(([id, name]) => this.tile({ name, id, face: face('fade'), cls: 'flat', item: { kind: 'atrans', id }, use: () => A.addTrans(null, { sound: id }) })), { cls: 'flats' }); } },
      { id: 'l', name: 'ルック', make(box) { for (const c of [...new Set(LOOKS.map((x) => x.cat))]) this.group(box, c, LOOKS.filter((x) => x.cat === c).map((x) => lkTile(this, x))); } },
      { id: 'a', name: '音', make(box) { this.group(box, 'おすすめの組み合わせ', AFX_PRESETS.map((x, i) => this.tile({ name: x.name, tip: x.note, face: face('mic'), cls: 'flat', item: { kind: 'afxp', id: i }, use: needs(() => A.addAfxPreset(i)) })), { cls: 'flats' }); for (const c of AFX_CATS) this.group(box, c, AFX.filter((x) => x.cat === c).map((x) => afTile(this, x)), { cls: 'flats' }); } },
      { id: 'o', name: 'マイ', make(box, q) { const fav = prefs.favFx.map((k) => { const [t, id] = k.split(':'), x = { fx: FX, trans: TRANS, afx: AFX, look: LOOKS }[t]?.find((y) => y.id === id); return x && { fx: fxTile, trans: trTile, afx: afTile, look: lkTile }[t](this, x); }); if (!q) this.group(box, 'お気に入り', fav); this.group(box, '保存した組み合わせ', (prefs.own || []).map((o, i) => (o.t ? null : ownTile(this, o, i))), { cls: 'flats' }); if (!q && !fav.filter(Boolean).length && !(prefs.own || []).length) box.append(h('div', { class: 'void' }, h('p', null, 'よく使うものを集めておけます'), h('small', null, A.phone ? '札を長く押して「お気に入り」を選ぶと、ここに入ります' : '札の星を押すか、設定パネルの「自分の一覧に保存」で、ここに入ります'))); } },
    ],
  });
  S.onshow = () => { if (S.tab === 'l') A.samples.fresh(); };
  const go = S.go.bind(S); S.go = (id) => { go(id); if (id === 'l') A.samples.fresh(); };
  let t = 0; A.player.on('time', () => { if (S.tab !== 'l' || A.player.playing || !S.el.isConnected) return; clearTimeout(t); t = setTimeout(() => A.samples.fresh(), 500); });
  A.on('kept', () => { if (S.made) S.render(); });
  return S;
}

export function titlesPanel(A) {
  const style = (x) => { const l = A.store.clips.filter((c) => c.kind === 'text' && !c.t.emoji); if (l.length) A.applyStyle(x.t, l.map((c) => c.id), x.name); else { const id = A.addText('文字を入力', { style: x.t }); if (A.phone) A.emit('typing', id); } };
  // スマホでは、置いたら一覧を閉じて、置いたものを見せる
  const put = (fn) => () => { fn(); A.emit('made'); };
  let col = '#000000';
  const S = new Shelf(A, {
    id: 'titles', hint: TOUCH() ? '押すと、再生位置に入ります' : 'ダブルクリックで再生位置に。ドラッグで好きな場所に置けます',
    tabs: [
      { id: 't', name: 'テロップ', make(box, q) { if (!q) box.append(h('div', { class: 'btns' }, btn('text', '文字を入れる', () => A.run('text'), { class: 'go' }), btn('cc', '字幕を作る', () => A.emit('open', 'caps')))); for (const c of [...new Set(TEMPLATES.map((x) => x.cat))]) this.group(box, c, TEMPLATES.filter((x) => x.cat === c).map((x) => this.tile({ name: x.name, kind: 'tmpl', id: x.id, item: { kind: 'template', id: x.id }, use: put(() => A.addTemplate(x.id)) }))); } },
      { id: 's', name: '飾り文字', make(box) { const own = (prefs.own || []).map((o, i) => [o, i]).filter(([o]) => o.t); this.group(box, '保存した飾り', own.map(([o, i]) => this.tile({ name: o.name, face: face('style'), cls: 'flat', item: { kind: 'text', t: o.t, s: '' }, use: () => style(o), menu: () => [{ text: '消す', icon: 'trash', danger: true, run: () => { A.store.pref('own', prefs.own.filter((_, j) => j !== i)); this.render(); } }] })), { cls: 'flats' }); for (const c of [...new Set(TEXT_STYLES.map((x) => x.cat))]) this.group(box, c, TEXT_STYLES.filter((x) => x.cat === c).map((x) => this.tile({ name: x.name, kind: 'style', id: x.id, item: { kind: 'text', t: x.t, s: '文字を入力' }, use: () => style(x) }))); } },
      { id: 'g', name: '図形', make(box) { this.group(box, '図形', SHAPES.filter((x) => x.id !== 'path').map((x) => this.tile({ name: x.name, kind: 'shape', id: x.id, item: { kind: 'shape', s: shapeOf(A, x.id) }, use: put(() => A.addShape(shapeOf(A, x.id))) }))); this.group(box, '背景など', [this.tile({ name: '単色の画面', face: h('span', { class: 'face', style: { background: col } }), item: { kind: 'color', color: col }, use: put(() => A.addColor(col)) }), this.tile({ name: 'グラデーション', face: h('span', { class: 'face', style: { background: 'linear-gradient(#3f9a63,#0e1713)' } }), use: put(() => A.addColor('#3f9a63', { color2: '#0e1713', name: 'グラデーション' })) }), this.tile({ name: '調整レイヤー', tip: '下にあるもの全部に、まとめてエフェクトをかけるための透明なクリップ', face: face('tune'), item: { kind: 'adjust' }, use: put(() => A.addAdjust()) }), this.tile({ name: 'ペンで描く', face: face('pen'), use: put(() => A.setTool('p')) })]); box.append(h('div', { class: 'row' }, h('div', { class: 'row-l' }, '単色の画面の色'), h('div', { class: 'row-c' }, colorField({ label: '単色の画面の色', get: () => col, set: (v) => { col = v; }, done: () => this.render() })))); } },
      { id: 'e', name: 'スタンプ', make(box, q) { if (q) return; box.append(h('div', { class: 'stamps' }, STAMPS.map((s) => { const b = h('button', { type: 'button', 'aria-label': `スタンプ ${s}`, ondblclick: () => A.addText(s, { emoji: true }), onclick: (e) => { if (e.pointerType === 'touch' || TOUCH() || A.phone) { A.addText(s, { emoji: true }); A.emit('made'); } } }, s); b.addEventListener('pointerdown', (e) => A.carry(e, { kind: 'stamp', s, name: s })); return b; }))); } },
    ],
  });
  A.on('kept', () => { if (S.made) S.render(); });
  return S;
}
/** 図形を置くときのはじめの形 */
function shapeOf(A, type) {
  const W = (A.s.w / Math.min(A.s.w, A.s.h)) * 100, H = (A.s.h / Math.min(A.s.w, A.s.h)) * 100;
  if (type === 'line') return { ...SHAPE, type, w: 60, h: 2, line: '#ffffff', lw: 1 };
  if (type === 'focus') return { ...SHAPE, type, w: W, h: H, pts: 9, inner: 60, fill: '#111111' };
  return { ...SHAPE, type, w: 40, h: type === 'bubble' ? 24 : 40 };
}
