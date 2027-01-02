// PCの画面。上にメニュー、その下にパネルを並べる。

import { BAR, contextMenu, menuOf } from './cmds.js';
import { Bin } from './bin.js';
import { CaptionPanel } from './caps.js';
import { ColorPanel } from './color.js';
import { Docks, WORKS } from './dock.js';
import { LOGO } from './icons.js';
import { effectsPanel, titlesPanel } from './library.js';
import { showKey } from './keys.js';
import { Meter } from './meters.js';
import { HistoryPanel, MarksPanel } from './lists.js';
import { MixerPanel } from './mixer.js';
import { Probe } from './probe.js';
import { Program } from './program.js';
import { Inspector } from './props.js';
import { Samples } from './samples.js';
import { Scopes } from './scopes.js';
import { Source } from './source.js';
import { Timeline } from './timeline.js';
import { timeField } from './monitor.js';
import { ask, askText, btn, iconBtn, openMenu, slider } from './ui.js';
import { h, rafOnce } from './util.js';
import { TOOLS } from './app.js';

/** タイムラインの入ったパネル（シーケンスの見出し・道具・メーターを含む） */
class TimelinePane {
  constructor(A) {
    this.A = A;
    const tl = (this.tl = A.tl = new Timeline(A)), { store, player } = A, cmd = (id, ic, label, cls = '') => iconBtn(ic, label, () => A.run(id), { class: cls, 'data-cmd': id, 'data-key': showKey(A.keys?.keysOf(id)[0]) });
    this.tabs = h('div', { class: 'seqs', role: 'tablist', 'aria-label': 'シーケンス' });
    this.tools = h('div', { class: 'tools', role: 'toolbar', 'aria-label': '道具' }, TOOLS.map((t) => h('button', { type: 'button', class: 'ib', 'data-tool': t.id, 'data-tip': t.name, 'data-key': t.id.toUpperCase(), 'data-side': 'right', 'aria-label': t.name, html: cmd('tool-' + t.id, t.icon, t.name).innerHTML, onclick: () => A.setTool(t.id) })));
    this.time = timeField({ get: () => player.shown, fps: () => A.s?.fps || 30, set: (f) => player.seek(f), label: '再生位置', cls: 'hot big' });
    tl.corner.append(this.time);
    const zoom = slider({ label: 'タイムラインの拡大・縮小', min: 0.002, max: 40, step: 0.0001, log: true, get: () => tl.z, set: (v) => tl.zoom(v) });
    this.bar = h('div', { class: 'tl-bar' }, this.tabs, h('div', { class: 'tl-acts' }, cmd('snap', 'magnet', 'スナップ（吸いつく）'), cmd('linked', 'link', '映像と音声を一緒に選ぶ'), cmd('magnet', 'ripple', 'いつもすき間を詰めておく'), cmd('marker', 'marker', 'マーカーを追加'), h('i', { class: 'vr' }), cmd('split', 'split', '再生位置で切る'), cmd('trimIn', 'cutL', '再生位置まで頭を削って詰める'), cmd('trimOut', 'cutR', '再生位置から後ろを削って詰める'), cmd('rdel', 'trash', '消して詰める'), cmd('btrans', 'trans', 'トランジションをつける'), cmd('text', 'text', '文字を追加'), h('i', { class: 'vr' }), cmd('zout', 'minus', '縮小', 'mini'), zoom, cmd('zin', 'plus', '拡大', 'mini'), cmd('fit', 'expand', '全体を表示', 'mini')));
    this.meter = new Meter();
    this.el = h('div', { class: 'tlp' }, this.tools, h('div', { class: 'tlp-m' }, this.bar, tl.el), this.meter.el);
    const sync = rafOnce(() => { this.time.sync(); zoom.sync(); this.#tabs(); this.#marks(); });
    store.on('change', sync); store.on('select', sync); store.on('prefs', sync);
    A.on('tool', () => this.#marks());
    player.on('time', () => this.time.sync());
    const over = tl.over; tl.over = () => { over(); zoom.sync(); };
    // メーターは、鳴っている間と、針が落ちきるまでだけ動かす
    let run = false;
    const tick = () => { const m = player.meter; this.meter.draw(m ? m.master : null); tl.meters(m?.tracks); A.emit('meter', m); reduce(m); if (player.playing || !this.meter.quiet) requestAnimationFrame(tick); else { run = false; tl.meters(null); A.emit('meter', null); } };
    const reduce = (m) => { const g = {}; for (const x of [m?.gr, ...Object.values(m?.tracks || {}).map((t) => t?.gr)]) Object.assign(g, x); for (const el of document.querySelectorAll('[data-gr]')) el.lastChild.style.setProperty('--g', `${Math.min(100, -(g[el.dataset.gr] || 0) * 4)}%`); };
    player.on('state', () => { if (!run) { run = true; requestAnimationFrame(tick); } });
    this.#marks();
  }
  #marks() { const { A } = this; for (const b of this.tools.children) b.setAttribute('aria-pressed', String(b.dataset.tool === A.tool)); for (const b of this.el.querySelectorAll('[data-cmd]')) { const c = A.cmds.find((x) => x.id === b.dataset.cmd); if (c?.check) b.setAttribute('aria-pressed', String(!!c.check())); } }
  #sig = '';
  #tabs() {
    const { A } = this, { p } = A;
    if (!p) return;
    const open = (A.openSeqs ||= new Set()); // 開いているシーケンスだけを見出しに出す
    open.add(p.cur);
    for (const id of open) if (!p.seqs.some((s) => s.id === id)) open.delete(id);
    const list = p.seqs.filter((s) => open.has(s.id)), sig = list.map((s) => s.id + s.name).join() + p.cur;
    if (sig === this.#sig) return;
    this.#sig = sig;
    this.tabs.textContent = '';
    for (const s of list) this.tabs.append(h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(s.id === p.cur), onclick: () => A.store.enter(s.id), ondblclick: () => askText({ title: 'シーケンスの名前', value: s.name }).then((v) => v && A.edit('シーケンスの名前', (q, pr) => { pr.seqs.find((x) => x.id === s.id).name = v; })) }, s.name, list.length > 1 && h('span', { class: 'x', role: 'button', 'aria-label': '閉じる', onclick: (e) => { e.stopPropagation(); open.delete(s.id); if (s.id === p.cur) A.store.enter([...open].at(-1)); this.#sig = ''; this.#tabs(); } }, '×')));
    this.tabs.append(iconBtn('plus', '新しいシーケンス', () => A.run('newSeq'), { class: 'mini' }));
  }
}

/** メニューの並び（ファイル・編集・…） */
function menuBar(A) {
  const el = h('nav', { class: 'menubar', role: 'menubar', 'aria-label': 'メニュー', 'data-menu-owner': '' });
  let open = null;
  const show = (b, list) => { open = b; for (const x of el.children) x.setAttribute('aria-expanded', String(x === b)); const m = openMenu(menuOf(A, typeof list === 'function' ? list(A) : list), b, { title: b.textContent }); const ob = new MutationObserver(() => { if (!m.isConnected) { ob.disconnect(); if (open === b) { open = null; b.setAttribute('aria-expanded', 'false'); } } }); ob.observe(document.body, { childList: true }); };
  for (const [name, list] of BAR) {
    const b = h('button', { type: 'button', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onpointerdown: (e) => { if (open === b) e.stopPropagation(); }, onclick: () => show(b, list), onpointerenter: () => { if (open && open !== b) show(b, list); } }, name);
    el.append(b);
  }
  el.addEventListener('keydown', (e) => { const l = [...el.children], i = l.indexOf(document.activeElement); if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { l[(i + (e.key === 'ArrowRight' ? 1 : -1) + l.length) % l.length].focus(); e.preventDefault(); } else if (e.key === 'ArrowDown') { document.activeElement.click(); e.preventDefault(); } });
  return el;
}

export class Desk {
  constructor(A, panels = []) {
    A.player.beyond = true;
    this.A = A;
    A.menu = (kind, e, data) => contextMenu(A, kind, e, data);
    A.pm = new Program(A);
    A.sm = new Source(A);
    A.samples = new Samples(A);
    A.probe = new Probe(A);
    A.bin = new Bin(A);
    panels = [{ id: 'bin', name: '素材', icon: 'folder', el: A.bin.el, show: () => A.bin.show() }, { id: 'source', name: '素材ビューアー', icon: 'eye', el: A.sm.el, show: () => A.sm.show(), hide: () => A.sm.pause() }, { id: 'effects', name: 'エフェクト', icon: 'fx', part: effectsPanel }, { id: 'titles', name: '文字・図形', icon: 'text', part: titlesPanel }, { id: 'caps', name: '字幕', icon: 'cc', part: (a) => (a.caps = new CaptionPanel(a)) }, { id: 'history', name: '記録', icon: 'history', part: (a) => new HistoryPanel(a) }, { id: 'marks', name: 'マーカー', icon: 'marker', part: (a) => new MarksPanel(a) }, { id: 'color', name: 'カラー', icon: 'palette', part: (a) => new ColorPanel(a) }, { id: 'mixer', name: 'ミキサー', icon: 'volume', part: (a) => new MixerPanel(a) }, { id: 'scopes', name: 'スコープ', icon: 'graph', part: (a) => new Scopes(a) }, ...panels].map((p) => { if (!p.part) return p; const q = p.part(A); return { ...p, el: q.el, show: () => q.show?.(), hide: () => q.hide?.() }; });
    const tl = new TimelinePane(A), props = new Inspector(A);
    const map = new Map([['timeline', { name: 'タイムライン', icon: 'film', el: tl.el }], ['program', { name: 'プレビュー', icon: 'play', el: A.pm.el, show: () => A.pm.fit() }], ['props', { name: '設定', icon: 'tune', el: props.el, show: () => props.show(), hide: () => props.hide() }], ...panels.map((p) => [p.id, { name: p.name, icon: p.icon, el: p.el, show: () => p.show?.(), hide: () => p.hide?.() }])]);
    this.name = h('button', { type: 'button', class: 'pname', 'data-tip': '作品の名前を変える', onclick: () => A.run('name') });
    this.state = h('span', { class: 'saved', role: 'status' });
    this.works = h('div', { class: 'works', role: 'tablist', 'aria-label': '画面の並び' }, WORKS.map((w) => h('button', { type: 'button', role: 'tab', class: 'work', 'data-work': w.id, onclick: () => A.docks.use(w.id) }, w.name)));
    this.top = h('header', { class: 'top' }, h('button', { type: 'button', class: 'brand', 'aria-label': '作品の一覧へ', 'data-tip': '作品の一覧へ', html: LOGO, onclick: () => A.run('home') }), menuBar(A), this.works, h('div', { class: 'top-r' }, this.name, this.state, iconBtn('undo', '元に戻す', () => A.run('undo'), { 'data-cmd': 'undo' }), iconBtn('redo', 'やり直す', () => A.run('redo'), { 'data-cmd': 'redo' }), btn('share', '書き出し', () => A.run('export'), { class: 'go' })));
    this.host = h('main', { class: 'docks' });
    this.el = h('div', { class: 'desk' }, this.top, this.host);
    A.on('layout', () => { for (const b of this.works.children) b.setAttribute('aria-selected', String(b.dataset.work === A.docks.work)); });
    const sync = rafOnce(() => this.sync());
    for (const e of ['change', 'saved', 'load']) A.store.on(e, sync);
    A.on('open', (id) => A.docks.open(id));
    A.on('source', (o) => { A.docks.open('source', { quiet: true }); A.sm.open(o.media ? { media: o.media } : { seq: o.seq }, o); A.setFocus('source'); });
    A.on('insert', (mode) => { if (A.sm.seq && (A.focus === 'source' || A.docks.shown('source') || !A.bin.picked.length)) A.sm.place(mode); else if (A.bin.picked.length) A.put(A.bin.carryItem().items, { mode }); });
    A.on('resetws', () => ask({ title: '画面の並びを元に戻しますか？', text: 'いまの並び（パネルの場所と大きさ）が、はじめの状態に戻ります。', ok: '戻す' }).then((y) => y && A.docks.reset()));
    this.map = map;
  }
  /** 画面に出してから呼ぶ */
  start() { new Docks(this.A, this.host, this.map); this.sync(); }
  sync() {
    const { A } = this, { store } = A;
    if (!store.p) return;
    this.name.textContent = store.p.name || '名前のない作品';
    this.state.textContent = store.failed ? '保存できません' : store.saved ? '保存ずみ' : '保存中…';
    this.state.classList.toggle('bad', !!store.failed);
    for (const b of this.top.querySelectorAll('[data-cmd]')) b.disabled = !(b.dataset.cmd === 'undo' ? store.canUndo : store.canRedo);
    document.title = `${store.p.name || '名前のない作品'}｜ワニカット`;
  }
}
