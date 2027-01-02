// スマホの画面。上から、見出し・プレビュー・再生ボタン・タイムライン・道具の並び。
// 道具を押すと、タイムラインの所に設定の板が出て、プレビューを見ながら直せる。作品の形式も中身の部品も、PCの画面と同じもの。

import { delKey, EASES, isAnimated, keyAt, setKey, valueAt } from './anim.js';
import { Bin } from './bin.js';
import { CamPanel } from './cams.js';
import { CaptionPanel } from './caps.js';
import { BAR, contextMenu, menuOf } from './cmds.js';
import { ColorPanel } from './color.js';
import { importTo, pickFiles } from './files.js';
import { icon } from './icons.js';
import { effectsPanel, titlesPanel } from './library.js';
import { HistoryPanel, MarksPanel } from './lists.js';
import { runMeters } from './meters.js';
import { MixerPanel } from './mixer.js';
import { isVisual, lengthOf, newClip, SIZES } from './model.js';
import * as O from './ops.js';
import { Probe } from './probe.js';
import { Program } from './program.js';
import { Inspector } from './props.js';
import { Samples } from './samples.js';
import { Scopes } from './scopes.js';
import { Source } from './source.js';
import { prefs } from './store.js';
import { nearFrame } from './time.js';
import { nearCut, toMain, toOver, TouchTimeline } from './touch.js';
import { btn, iconBtn, openMenu, toast } from './ui.js';
import { clamp, h, rafOnce } from './util.js';

const vis = (l) => l.some((c) => isVisual(c) && c.kind !== 'adjust'), look = (l) => l.some(isVisual), snd = (l) => l.some((c) => c.kind === 'audio');
/** 下から出る板。only … 設定パネルのどの区分けか。need … 選んでいるクリップに必要なこと */
const SHEETS = {
  motion: { name: '配置', only: ['motion'], need: vis }, crop: { name: '切り抜き', only: ['crop'], need: vis }, opacity: { name: '重ね方・マスク', only: ['opacity'], need: look }, fx: { name: 'エフェクト', only: ['fx'], need: look },
  speed: { name: '速さ', only: ['speed'], need: (l) => l.some((c) => 'speed' in c) }, sound: { name: '音量', only: ['sound'], need: snd }, afx: { name: '音声エフェクト', only: ['afx'], need: snd }, move: { name: '出入りの動き', only: ['move'], need: vis },
  text: { name: '文字', only: ['text'], need: (l) => l.some((c) => c.kind === 'text') }, shape: { name: '図形', only: ['shape'], need: (l) => l.some((c) => c.kind === 'shape') }, fill: { name: '色', only: ['color'], need: (l) => l.some((c) => c.kind === 'color') },
  seq: { name: '画面の形', only: ['seq'] }, props: { name: '設定' },
  bin: { name: '素材' }, source: { name: '使う範囲を決める' }, effects: { name: 'エフェクト' }, titles: { name: '文字・スタンプ' }, caps: { name: '字幕' }, color: { name: '色を直す', need: look }, cams: { name: 'カメラ' }, mixer: { name: 'ミキサー' }, scopes: { name: 'スコープ' }, history: { name: '記録' }, marks: { name: 'マーカー' },
};

export class Mobile {
  sheet = null; #sig = ''; #panels = new Map(); #bars = new Map(); #tall = {}; #most = 0; #w = 0; #mark = '';

  constructor(A) {
    this.A = A;
    A.phone = true;
    A.multi = false;
    document.documentElement.classList.add('phone', 'touchy');
    // 文字を打つときに、画面が勝手に拡大されないようにする
    const meta = document.querySelector('meta[name=viewport]'); if (meta && !/maximum-scale/.test(meta.content)) meta.content += ', maximum-scale=1';
    const { store, player } = A;
    if (!prefs.mobileSet) { store.pref('mobileSet', true); store.pref('magnet', true); store.pref('scrub', false); store.pref('tc', 'sec'); }
    player.scrubSound = prefs.scrub;
    A.menu = (kind, e, data) => contextMenu(A, kind, e, data);
    const pm = (A.pm = new Program(A)), sm = (A.sm = new Source(A));
    A.samples = new Samples(A); A.probe = new Probe(A); A.bin = new Bin(A); A.caps = new CaptionPanel(A);
    this.props = new Inspector(A);
    const tl = (this.tl = A.tl = new TouchTimeline(A));
    pm.touch = true; pm.pad = 6; sm.pad = 6;
    pm.full = () => this.full();

    const tool = (id, ic, label) => iconBtn(ic, label, () => A.run(id), { 'data-cmd': id });
    this.name = h('button', { type: 'button', class: 'm-name', 'aria-label': '作品の名前を変える', onclick: () => A.run('name') }, h('b', null, ''), h('small', null, ''));
    this.top = h('header', { class: 'm-top' }, iconBtn('back', '作品の一覧へ', () => A.run('home')), this.name, iconBtn('search', '機能をさがす', () => A.run('find')), iconBtn('menu', 'メニュー', (e) => this.#more(e.currentTarget)), btn(null, '書き出し', () => A.run('export'), { class: 'go' }));
    this.view = h('div', { class: 'm-view' }, pm.el);
    this.keyB = iconBtn('keyO', 'キーフレーム', () => this.#key(), { class: 'm-key' });
    this.fullB = iconBtn('full', '大きく見る', () => this.full());
    this.bar = h('div', { class: 'm-bar' }, h('div', { class: 'm-time' }, pm.time, pm.total), pm.play, h('div', { class: 'm-acts' }, this.keyB, tool('undo', 'undo', '元に戻す'), tool('redo', 'redo', 'やり直す'), this.fullB));
    this.tools = h('nav', { class: 'm-tools', 'aria-label': '道具' });
    this.low = h('div', { class: 'm-low' }, tl.el, this.tools);
    this.left = iconBtn('back', '戻る', () => this.#back?.(), { hidden: true });
    this.title = h('b', null, '');
    this.slot = h('div', { class: 'm-st' }, this.title);
    this.head = h('header', { class: 'm-sh' }, this.left, this.slot, h('i', null), iconBtn('check', '閉じる', () => this.close(), { class: 'm-ok' }));
    this.box = h('div', { class: 'm-sb' });
    this.sheetEl = h('section', { class: 'm-sheet', hidden: true, 'aria-label': '設定' }, this.head, this.box);
    this.el = h('div', { class: 'mob' }, this.top, this.view, this.bar, this.low, this.sheetEl);

    const sync = rafOnce(() => this.sync());
    for (const e of ['change', 'saved', 'load', 'select', 'prefs']) store.on(e, sync);
    store.on('select', () => this.#check());
    store.on('change', () => this.#check());
    store.on('load', () => { this.#multi(false); this.close(); });
    player.on('time', () => { if (!player.playing) sync(); });
    player.on('state', sync);
    A.on('open', (id) => this.open(id));
    A.on('source', (o) => { this.open('source'); sm.open(o.media ? { media: o.media, asset: o.asset } : { seq: o.seq }, o); A.setFocus('source'); this.#range(); });
    A.on('sourced', () => this.#range());
    A.on('insert', (mode) => { if (sm.seq) this.#fromSource(mode === 'insert' ? 'insert' : 'over'); else this.open('bin'); });
    A.on('place', (items, how) => { this.close(); this.place(items, how); });
    A.on('typing', (id) => this.#type(id));
    A.on('added', (x) => this.#added(x));
    A.on('made', () => { if (this.sheet === 'titles') this.close(); });
    A.on('mode', () => this.paint());
    runMeters(A);
    this.#swipe();
    this.#screen();
  }

  start() { this.sync(); }
  opened() { this.full(false); this.close(); this.#multi(false); this.sync(); }

  // ---- 見出しと道具を、いまの状態に合わせる ----

  sync() {
    const { A } = this, { store } = A;
    if (!store.p) return;
    this.name.firstChild.textContent = store.p.name || '名前のない作品';
    const s = store.failed ? '保存できません' : store.saved ? '保存ずみ' : '保存中…', cur = store.p.seqs.length > 1 ? `${A.s.name}・` : '';
    this.name.lastChild.textContent = cur + s;
    this.name.classList.toggle('bad', !!store.failed);
    for (const b of this.bar.querySelectorAll('[data-cmd]')) b.disabled = !(b.dataset.cmd === 'undo' ? store.canUndo : store.canRedo);
    document.title = `${store.p.name || '名前のない作品'}｜ワニカット`;
    this.#keys();
    this.#paintTools();
  }
  paint() { this.#sig = ''; this.#paintTools(); }
  #paintTools() {
    const { A } = this, list = this.#list().filter(Boolean), sig = list.map((x) => x.name + !x.off + !!x.on).join() + A.store.sel.size + A.multi;
    if (sig === this.#sig) return;
    const key = (A.multi ? 'multi' : '') + (A.store.pick?.kind || '') + (A.store.main?.id || ''), same = key === this.#mark, x = this.tools.scrollLeft;
    this.#sig = sig; this.#mark = key;
    this.tools.replaceChildren(...list.map((q) => h('button', { type: 'button', class: 'mt' + (q.cls ? ' ' + q.cls : ''), 'data-t': q.name, disabled: !!q.off, 'aria-pressed': q.on === undefined ? null : String(!!q.on), onclick: (e) => q.run(e.currentTarget) }, h('span', { class: 'ic', html: icon(q.ic) }), h('span', null, q.name))));
    this.tools.scrollLeft = same ? x : 0;
  }
  #list() {
    const { A } = this, { store } = A, { pick } = store, c = store.main, t = (ic, name, run, o = {}) => ({ ic, name, run, ...o }), cmd = (id, ic, name) => t(ic, name, () => A.run(id), { off: !!A.cmds.find((x) => x.id === id)?.on && !A.cmds.find((x) => x.id === id).on() }), go = (id, ic, name, o) => t(ic, name, () => this.open(id, o));
    const back = (run = () => store.select([])) => t('back', '戻る', run, { cls: 'bk' }), menu = (kind, data = {}) => t('menu', 'その他', (b) => { const r = b.getBoundingClientRect(); A.menu(kind, { clientX: r.left, clientY: r.top }, data); });
    if (A.multi) return [back(() => this.#multi(false)), t('check', store.sel.size ? `${store.sel.size}個` : '押して選ぶ', () => {}, { cls: 'count', off: true }), cmd('del', 'trash', '消す'), cmd('dup', 'dup', '複製'), cmd('copy', 'copy', 'コピー'), cmd('group', 'link', 'グループ'), cmd('ungroup', 'detach', 'グループ解除'), cmd('nest', 'nest', '1つにまとめる'), go('color', 'palette', '色'), go('effects', 'fx', 'エフェクト'), cmd('syncA', 'sync', '音で合わせる'), t('grid', '全部選ぶ', () => A.selectAll()), cmd('after', 'forward', '後ろを全部')];
    if (pick?.kind === 'trans') { const hit = O.find(A.s, pick.id), isA = hit?.t.type === 'a'; return [back(() => store.choose(null)), !isA && t('trans', '種類', () => this.open('effects', { tab: 't' })), go('props', 'tune', '長さ・設定'), t('play', '見てみる', () => this.#show(pick)), cmd('del', 'trash', '消す')]; }
    if (pick?.kind === 'mark') return [back(() => store.choose(null)), go('props', 'edit', '名前・色'), t('goIn', 'ここへ移動', () => A.player.seek(A.s.marks.find((m) => m.id === pick.id)?.f ?? A.f)), cmd('del', 'trash', '消す')];
    if (pick?.kind === 'gap') return [back(() => store.choose(null)), t('ripple', 'すき間を詰める', () => A.closeGap()), cmd('gaps', 'repeat', '全部詰める'), cmd('paste', 'copy', '貼りつけ')];
    if (pick?.kind === 'edge') return [back(() => store.choose(null)), t('trans', '切りかえ', () => this.open('effects', { tab: 't' })), t('split', '2画面で直す', () => { A.trimMode(); this.paint(); }, { on: !!A.trimming }), ...[-5, -1, 1, 5].map((d) => t(d < 0 ? 'prevF' : 'nextF', `${d > 0 ? '+' : ''}${d}コマ`, () => A.trimBy(d))), t('play', '前後を再生', () => A.playCut()), A.seams.length > 0 && t('join', 'つなぎ直す', () => A.join()), go('props', 'tune', '動かし方')];
    if (!c) return [A.cam && go('cams', 'cams', 'カメラ'), go('bin', 'folder', '素材'), t('music', '音', (b) => this.#sounds(b)), go('titles', 'text', '文字', { tab: 't' }), go('caps', 'cc', '字幕'), go('titles', 'smile', 'スタンプ', { tab: 'e' }), go('titles', 'shape', '図形', { tab: 'g' }), go('effects', 'fx', 'エフェクト', { tab: 'v' }), go('color', 'palette', '色'), go('seq', 'ratio', '画面の形'), cmd('rec', 'mic', '録音'), t('sparkle', '自動', (b) => openMenu(menuOf(A, BAR.find((x) => x[0] === '自動')[1]), b, { title: '自動でやってもらう' })), cmd('adjust', 'adjust', '調整レイヤー'), go('mixer', 'volume', 'ミキサー'), go('marks', 'marker', 'マーカー'), go('history', 'history', '記録'), go('scopes', 'graph', 'スコープ'), t('check', 'いくつも選ぶ', () => this.#multi(true)), menu('timeline')];
    const main = O.tracksOf(A.s, 'v')[0], onMain = main.clips.some((x) => x.id === c.id), key = this.#at().on && t('fade', '進み方', (b) => openMenu(EASES.map((x) => ({ text: x.name, run: () => this.#ease(x.e) })), b, { title: '次のキーフレームまでの進み方' })), cut = [cmd('split', 'split', '分割'), cmd('del', 'trash', '消す')], sides = [cmd('trimIn', 'cutL', '前を削る'), cmd('trimOut', 'cutR', '後ろを削る')], layer = onMain ? t('layerUp', '上に重ねる', () => toOver(A)) : ['video', 'image', 'seq', 'color'].includes(c.kind) && t('layerDown', '本編に入れる', () => toMain(A)), fx = t('fx', 'エフェクト', () => this.open(c.fx?.length ? 'fx' : 'effects', { tab: 'v' }));
    switch (c.kind) {
      case 'cap': return [back(), t('edit', '文字を直す', () => { this.open('caps'); A.emit('caption', c.id); }), ...cut, t('style', '見た目', () => { this.open('caps'); A.caps.looks(true); }), cmd('dup', 'dup', '複製'), cmd('copy', 'copy', 'コピー'), menu('clip')];
      case 'audio': return [back(), ...cut, go('sound', 'volume', '音量'), go('afx', 'eq', '音を整える'), ...sides, go('speed', 'speed', '速さ'), cmd('norm', 'tune', '大きさをそろえる'), t('beat', '拍にマーカー', () => A.run('beats')), cmd('remix', 'music', '長さを合わせる'), cmd('duck', 'mic', '声の間小さく'), cmd('dup', 'dup', '複製'), cmd('replace', 'swap', '入れかえ'), key, menu('clip')];
      case 'adjust': return [back(), fx, go('color', 'palette', '色'), go('opacity', 'blend', '重ね方・マスク'), ...cut, cmd('dup', 'dup', '複製'), key, menu('clip')];
      case 'text': return [back(), t('edit', c.t.emoji ? '大きさ' : '文字を打つ', () => this.#type(c.id)), !c.t.emoji && go('titles', 'style', '飾り', { tab: 's' }), go('move', 'anim', '動き'), go('motion', 'place', '配置'), ...cut, cmd('dup', 'dup', '複製'), fx, cmd('matte', 'matte', '映像を切り抜く'), go('opacity', 'blend', '重ね方・マスク'), cmd('track', 'track', '追いかける'), key, menu('clip')];
      case 'shape': return [back(), go('shape', 'shape', '図形'), go('move', 'anim', '動き'), go('motion', 'place', '配置'), ...cut, cmd('dup', 'dup', '複製'), fx, cmd('matte', 'matte', '映像を切り抜く'), go('opacity', 'blend', '重ね方・マスク'), key, menu('clip')];
      default: {
        const timed = 'speed' in c && c.kind !== 'image', sound = snd(store.clips);
        return [back(), c.cam && go('cams', 'cams', 'カメラ'), ...cut, c.kind === 'color' && go('fill', 'paint', '色を変える'), timed && go('speed', 'speed', '速さ'), sound && go('sound', 'volume', '音量'), ...sides, go('motion', 'place', '配置'), go('crop', 'crop', '切り抜き'), go('color', 'palette', '色'), fx, go('move', 'anim', '動き'), onMain && t('trans', '切りかえ', () => this.open('effects', { tab: 't' })), go('opacity', 'blend', '重ね方・マスク'), layer, cmd('dup', 'dup', '複製'), c.media && cmd('replace', 'swap', '入れかえ'), timed && cmd('rev', 'undo', '逆再生'), c.kind === 'video' && cmd('freeze', 'camera', '静止画'), c.kind === 'video' && cmd('stab', 'stab', '手ぶれ'), c.kind !== 'color' && cmd('track', 'track', '追いかける'), sound && go('afx', 'eq', '音を整える'), sound && cmd('link', 'detach', '音を分ける'), key, menu('clip')];
      }
    }
  }
  #multi(on) { const { A } = this; if (A.multi === on) return; A.multi = on; if (on) toast('タイムラインのクリップを、順に押して選びます。', { ms: 2400 }); else A.store.select([]); this.paint(); A.tl.draw(); }

  // ---- キーフレーム。位置・大きさ・回転・濃さ（音なら音量）と、すでに動かしている項目をまとめて打つ ----

  #at() { const { A } = this, c = A.store.main, t = c && A.local(c), here = c && A.f >= c.f && A.f < O.endOf(c); return { c, t, here, on: here && Object.values(c.k).some((l) => l.some((x) => x.t === t)) }; }
  #keys() { const { c, here, on } = this.#at(), ok = !!c && c.kind !== 'cap' && here; this.keyB.disabled = !ok; if (this.keyB.dataset.on !== String(on)) { this.keyB.dataset.on = String(on); this.keyB.innerHTML = icon(on ? 'key' : 'keyO'); this.keyB.setAttribute('aria-label', on ? 'このキーフレームを消す' : 'ここにキーフレームを打つ'); } }
  #key() {
    const { A } = this, { c, t, here, on } = this.#at();
    if (!here) return;
    const base = c.kind === 'audio' ? ['vol'] : c.kind === 'adjust' ? ['op'] : ['x', 'y', 'sx', ...(c.uni ? [] : ['sy']), 'rot', 'op'];
    A.edit(on ? 'キーフレームを消す' : 'キーフレーム', (q) => { const x = O.find(q, c.id).c, all = new Set([...base, ...Object.keys(x.k)]); for (const p of all) if (on) { if (keyAt(x, p, t)) delKey(x, p, t); } else if (base.includes(p) || isAnimated(x, p)) setKey(x, p, t, valueAt(x, p, t)); });
    navigator.vibrate?.(8);
    if (!on && !prefs.keyTold) { A.store.pref('keyTold', true); toast('ここの状態を覚えました。時間を進めて位置や大きさを変えると、その間が動きになります。', { ms: 5200 }); }
  }
  #ease(e) { const { A } = this, { c, t } = this.#at(); if (c) A.edit('進み方', (q) => { for (const l of Object.values(O.find(q, c.id).c.k)) for (const x of l) if (x.t === t) x.e = structuredClone(e); }); }

  // ---- 下から出る板 ----

  #back = null;
  #panel(id) {
    const { A } = this, make = { bin: () => A.bin, caps: () => A.caps, source: () => this.#source(), effects: () => effectsPanel(A), titles: () => titlesPanel(A), history: () => new HistoryPanel(A), marks: () => new MarksPanel(A), color: () => new ColorPanel(A), cams: () => new CamPanel(A), mixer: () => new MixerPanel(A), scopes: () => new Scopes(A) }[id];
    if (!make) return this.props;
    if (!this.#panels.has(id)) this.#panels.set(id, make());
    return this.#panels.get(id);
  }
  open(id, o = {}) {
    const { A } = this, { store } = A, def = SHEETS[id];
    if (id === 'add') { this.#add(); return; }
    if (id === 'cut') { this.open('effects', { tab: 't' }); return; }
    if (!def) { this.close(); return; } // タイムラインやプレビューは、板を閉じれば見える
    if (def.need && !def.need(store.clips)) { if (!store.sel.size) A.selectAt(); if (!def.need(store.clips)) { toast(store.sel.size ? 'このクリップには使えません。' : '先に、タイムラインのクリップを選んでください。'); return; } }
    if (id === 'effects' && !store.pick && !store.sel.size && o.tab !== 't') A.selectAt();
    if (A.player.playing && !['mixer', 'scopes', 'cams'].includes(id)) A.player.pause();
    const again = this.sheet === id, p = this.#panel(id), first = !this.sheet;
    if (!again) {
      if (first) this.rest = this.low.offsetHeight;
      this.#hide();
      this.sheet = id;
      this.el.dataset.sheet = id;
      this.el.classList.add('has-sheet');
      this.low.hidden = true; this.sheetEl.hidden = false;
      this.sheetEl.style.setProperty('--sh', `${this.#tall[id] || Math.max(this.rest || 0, 250)}px`);
      this.box.replaceChildren(...(id === 'seq' ? [this.#ratios()] : []), p.el);
      this.sheetEl.setAttribute('aria-label', def.name);
      if (window.CloseWatcher && !this.watch) { this.watch = new CloseWatcher(); this.watch.onclose = () => { this.watch = null; this.close(); }; } // 端末の「戻る」で板だけ閉じる
    }
    this.title.textContent = def.name;
    // せまい画面では、一覧の上のボタンや種類の切りかえを、板の見出しに入れて高さをかせぐ
    if (!this.#bars.has(id)) this.#bars.set(id, p.strip || p.el.querySelector(':scope > .pane-h'));
    this.slot.replaceChildren(this.#bars.get(id) || this.title);
    this.#back = id === 'fx' ? () => this.open('effects', { tab: 'v' }) : id === 'afx' ? () => this.open('effects', { tab: 'a' }) : id === 'source' ? () => this.open('bin') : null;
    this.left.hidden = !this.#back;
    if (p === this.props) p.only(def.only || null);
    p.show?.();
    if (o.tab && p.go) p.go(o.tab);
    if (def.need && id !== 'color') this.#see();
    if (id === 'crop') A.pm.setMode({ id: store.clips.find((c) => isVisual(c) && c.kind !== 'adjust').id, crop: true });
  }
  #hide() { if (!this.sheet) return; const { A } = this, p = this.#panel(this.sheet); p.hide?.(); if (this.sheet === 'source') { A.sm.pause(); A.setFocus('timeline'); } if (['crop', 'opacity', 'fx'].includes(this.sheet)) { A.pm.setMode(null); if (A.tool === 'p') A.setTool('v'); } if (this.sheet === 'text') this.#blank(); }
  close() {
    if (!this.sheet) return;
    const { A } = this;
    document.activeElement?.blur?.();
    this.#hide();
    this.sheet = null;
    delete this.el.dataset.sheet;
    this.el.classList.remove('has-sheet');
    this.sheetEl.hidden = true; this.low.hidden = false;
    this.box.textContent = '';
    this.watch?.destroy(); this.watch = null;
    A.store.seal();
    requestAnimationFrame(() => { A.tl.draw(); A.tl.over(); });
  }
  /** 選んでいるものが変わって、開いている板に合わなくなったら閉じる */
  #check() { const def = this.sheet && SHEETS[this.sheet]; if (!def) return; if (def.need && !def.need(this.A.store.clips)) this.close(); else if (this.sheet === 'props' && !this.A.store.pick && !this.A.store.sel.size) this.close(); }
  /** 直しているクリップが見えるところへ、再生位置を移す */
  #see() { const { A } = this, c = A.store.main; if (c && (A.f < c.f || A.f >= O.endOf(c))) A.player.seek(A.f < c.f ? c.f : O.endOf(c) - 1); }
  /** 見出しをつかんで、板の高さを変える。下へはらうと閉じる */
  #swipe() {
    const { head, sheetEl, el } = this;
    let g = null;
    head.addEventListener('pointerdown', (e) => { if (e.button) return; g = { x: e.clientX, y: e.clientY, h: sheetEl.offsetHeight, to: sheetEl.offsetHeight, t: e.timeStamp, on: false }; });
    head.addEventListener('pointermove', (e) => {
      if (!g) return;
      if (!g.on) { const dy = Math.abs(e.clientY - g.y); if (dy < 7 || dy < Math.abs(e.clientX - g.x)) return; g.on = true; head.setPointerCapture(e.pointerId); }
      if (el.classList.contains('wide')) return;
      g.to = clamp(g.h - (e.clientY - g.y), 60, el.clientHeight - this.top.offsetHeight - this.bar.offsetHeight - 110); sheetEl.style.setProperty('--sh', g.to + 'px');
    });
    const up = (e) => { if (!g?.on) { g = null; return; } const { h: h0, to } = g, fast = e.clientY - g.y > 50 && e.timeStamp - g.t < 260, wide = el.classList.contains('wide'); g = null; if (wide ? fast : to < h0 * 0.62 || fast) { this.close(); return; } if (!wide && Math.abs(to - h0) > 4) this.#tall[this.sheet] = to; };
    head.addEventListener('pointerup', up); head.addEventListener('pointercancel', up);
  }

  /** 画面の形。よく使うものを絵で並べる */
  #ratios() {
    const { A } = this, el = h('div', { class: 'm-ratios' }), paint = () => { for (const b of el.children) { const q = SIZES.find((x) => x.id === b.dataset.id); b.setAttribute('aria-pressed', String(Math.abs(q.w / q.h - A.s.w / A.s.h) < 0.004)); } };
    el.append(...SIZES.map((x) => { const k = Math.min(30 / x.w, 30 / x.h); return h('button', { type: 'button', 'data-id': x.id, onclick: () => { A.edit('画面の形', (z) => { const r = Math.min(z.w, z.h) / Math.min(x.w, x.h); z.w = Math.round((x.w * r) / 2) * 2; z.h = Math.round((x.h * r) / 2) * 2; z.fixed = true; }); paint(); } }, h('i', { style: { width: x.w * k + 'px', height: x.h * k + 'px' } }), h('b', null, x.id), h('small', null, x.name)); }));
    paint();
    return el;
  }

  // ---- 素材を入れる ----

  #add() {
    const { A } = this;
    if (!A.p.assets.length) { this.#pick(); return; }
    openMenu([{ text: '写真・動画をえらぶ', icon: 'plus', run: () => this.#pick() }, { text: '読みこんだ素材から', icon: 'folder', run: () => this.open('bin') }, null, { text: '上に重ねる写真・動画をえらぶ', icon: 'pip', run: () => this.#pick('over') }, { text: '黒い画面を入れる', icon: 'card', run: () => this.#insert([newClip('color', { color: '#000000', n: nearFrame(3, A.s.fps), name: '単色' })], '黒い画面') }, { text: 'カメラや画面を録る', icon: 'camera', run: () => A.run('cam') }], this.tl.plus, { title: '追加する' });
  }
  async #pick(how = 'insert', accept) { const { A } = this, files = await pickFiles(accept), ok = files.length ? await importTo(A, files) : []; if (ok.length) this.place(ok.map((m) => ({ media: m.id })), how); }
  /** いちばん近い本編の切れ目と、そこで音を切らずにすむ音声トラック */
  #cut(end = false) { const { s, f } = this.A, main = O.tracksOf(s, 'v')[0], at = end ? O.endOf(main.clips.at(-1) || { f: 0, n: 0 }) : nearCut(s, f), ta = O.tracksOf(s, 'a').find((t) => !t.lock && !t.clips.some((c) => c.f < at && at < O.endOf(c)))?.id || 'new'; return { main, at, ta }; }
  #insert(clips, label) { const { A } = this, { main, at } = this.#cut(); A.edit(label, (q) => { O.insertClips(q, clips, at, { mode: 'insert', tv: main.id }); }); A.player.seek(at); A.store.select(clips.map((c) => c.id), { link: false }); }
  /** 素材を置く。how … 'insert'（本編の近い切れ目に差しこむ） / 'over'（再生位置に重ねる） / 'end'（本編の最後）。音だけのものは、いつも再生位置に */
  place(items, how = 'insert') {
    const { A } = this, sound = (x) => x.part === 'a' || (x.media && A.store.medias.get(x.media)?.kind === 'audio'), pics = items.filter((x) => !sound(x)), sounds = items.filter(sound), f = A.f;
    if (pics.length && how === 'over' && lengthOf(A.s)) {
      const clips = A.making({ kind: 'media', items: pics });
      for (const c of clips) if (isVisual(c) && c.kind !== 'seq') c.sx = c.sy = 55;
      if (clips.length) A.over(clips, { label: '素材を重ねる', from: 1 });
    } else if (pics.length) {
      const { main, at, ta } = this.#cut(how === 'end');
      if (main.lock) { toast('本編の段が固定されています。段の名前を押すと外せます。', { bad: true }); return; }
      A.put(pics, { f: at, mode: 'insert', tv: main.id, ta });
      A.store.select([]);
    }
    for (const x of sounds) { // 本編の音の段（いちばん上）とは分けて置く
      const l = O.tracksOf(A.s, 'a');
      A.put([x], { f: pics.length ? 0 : f, ta: l[1]?.id || 'new', avoid: true, seek: false });
    }
    if (pics.length && sounds.length) A.store.select([]);
  }
  #sounds(b) { const { A } = this; openMenu([{ text: '音楽・音声のファイルをえらぶ', icon: 'music', run: () => this.#pick('insert', 'audio/*') }, { text: '読みこんだ素材から', icon: 'folder', run: () => this.open('bin') }, { text: '声を録音する', icon: 'mic', run: () => A.run('rec') }, { text: '動画から音だけ取り出す', icon: 'detach', run: async () => { const f = await pickFiles('video/*'), ok = f.length ? await importTo(A, f) : [], l = ok.filter((m) => m.info?.audio); if (l.length) this.place(l.map((m) => ({ media: m.id, part: 'a' }))); else if (ok.length) toast('音の入っていない動画です。', { bad: true }); } }, null, { text: '話している間だけ音楽を小さく', icon: 'sparkle', run: () => A.run('duck') }, { text: '音楽の拍にマーカーを打つ', icon: 'beat', run: () => A.run('beats') }], b, { title: '音' }); }

  // ---- 素材ビューアー ----

  #source() {
    const { A } = this, { sm } = A, go = (how) => () => this.#fromSource(how);
    this.len = h('b', null, '');
    this.putB = [btn('insert', '本編に入れる', go('insert'), { class: 'go' }), btn('layerUp', '上に重ねる', go('over')), btn('music', '音だけ', go('a'))];
    const el = h('div', { class: 'm-src' }, sm.el, h('div', { class: 'm-sr' }, btn('markIn', 'ここから', () => { sm.mark('in'); this.#range(); }), sm.play, btn('markOut', 'ここまで', () => { sm.mark('out'); this.#range(); })), h('div', { class: 'm-sr' }, sm.time, this.len, this.subB = iconBtn('subclip', 'この範囲を別の素材として登録', () => { A.setFocus('source'); A.run('subclip'); }), iconBtn('reset', '範囲を消して全部使う', () => { sm.clear(); this.#range(); })), h('div', { class: 'm-sr put' }, this.putB));
    return { el, show: () => { sm.show(); this.#range(); }, hide: () => sm.pause() };
  }
  #range() { if (!this.len) return; const { sm } = this.A, { seq: s, media: m } = sm; if (!s) return; const a = s.in ?? 0, b = Math.min(s.out ?? sm.len, sm.len); this.len.textContent = `使う長さ ${this.A.sec ? ((b - a) / (s.fps || 30)).toFixed(1) : ''}秒`; this.putB[0].hidden = this.putB[1].hidden = m?.kind === 'audio'; this.subB.hidden = !m || m.kind === 'image' || (s.in === null && s.out === null); this.putB[2].hidden = !(m?.kind === 'audio' || m?.info?.audio); this.putB[2].lastChild.textContent = m?.kind === 'audio' ? '再生位置に入れる' : '音だけ'; }
  #fromSource(how) { const { A } = this, x = A.sm.item(how === 'a' && A.sm.media?.kind !== 'audio' ? 'a' : null); if (!x) return; this.close(); this.place([x], how === 'a' ? 'insert' : how); }

  // ---- 文字を打つ ----

  #type(id) {
    const { A } = this, c = O.find(A.s, id)?.c;
    if (!c || c.kind !== 'text') return;
    if (!A.sel.has(id) || A.store.sel.size > 1) A.store.select(id, { link: false });
    this.open('text');
    // 指で押した流れの中で入力らんに移らないと、iPhone ではキーボードが出ない
    const ta = this.props.body.querySelector('.words');
    if (!ta || c.t.emoji) return;
    ta.focus({ preventScroll: true });
    if (c.t.s === '文字を入力') ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  /** 何も書かずに閉じた文字は、残さない */
  #blank() { const { A } = this, l = A.s ? A.store.clips.filter((c) => c.kind === 'text' && !c.t.s.trim()).map((c) => c.id) : []; if (l.length) A.edit('空の文字を消す', (q) => { O.remove(q, l); }); }

  // ---- 足したあとの流れ ----

  #added({ id, kind, side }) {
    const { A } = this, { store } = A;
    if (kind === 'trans') { store.choose({ kind: 'trans', id, side }); this.#show({ id, side }); return; }
    if (this.sheet !== 'effects') return;
    if (kind === 'afx') { this.open('afx'); return; }
    const e = id && store.main?.fx?.find((x) => x.id === id);
    this.#see();
    if (e && e.type !== 'color') this.open('fx'); // ルックは、次々に試せるよう一覧のまま
  }
  /** 切れ目の前後を少しだけ再生する */
  #show({ id, side }) { const { A } = this, hit = O.find(A.s, id), q = hit && O.transSpan(hit.t, hit.c, side), m = A.sec(0.6); if (q) A.player.preview(Math.max(0, q.f0 - m), Math.min(lengthOf(A.s), q.f1 + m), Math.round((q.f0 + q.f1) / 2)); }

  #more(b) {
    const { A } = this, { store } = A, pref = (k, text, ic) => ({ text, icon: ic, check: !!prefs[k], run: () => { store.pref(k, !prefs[k]); if (k === 'magnet' && prefs.magnet) A.edit('すき間を詰める', () => true); } });
    openMenu([{ text: '画面の形・コマ数', icon: 'ratio', run: () => this.open('seq') }, { text: 'いくつも選ぶ', icon: 'check', run: () => this.#multi(true) }, pref('magnet', '本編のすき間をいつも詰める', 'ripple'), pref('snap', '切れ目に吸いつく', 'magnet'), pref('linked', '映像と音を一緒に選ぶ', 'link'), null, ...menuOf(A, ['still', 'versions', 'help', 'prefs']), null, { head: 'すべての機能' }, ...BAR.map(([name, list]) => ({ text: name, sub: () => menuOf(A, typeof list === 'function' ? list(A) : list) }))], b, { title: store.p.name || 'メニュー' });
  }

  // ---- 大きく見る・画面の大きさ ----

  full(on = !this.el.classList.contains('full')) {
    const { A, el } = this;
    if (on === el.classList.contains('full')) return;
    if (on) this.close();
    el.classList.toggle('full', on);
    A.pm.pad = on ? 0 : 6;
    this.fullB.innerHTML = icon(on ? 'down' : 'full'); this.fullB.setAttribute('aria-label', on ? '元の大きさに戻す' : '大きく見る');
    if (on) { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => {}); if (!this.offFull) { this.offFull = true; document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) this.full(false); }); A.pm.view.addEventListener('click', () => { if (el.classList.contains('full')) A.pm.toggle(); }); } A.store.select([]); } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    requestAnimationFrame(() => A.pm.fit());
  }
  /** 画面の大きさと向き、キーボードが出ているかを、見た目に伝える */
  #screen() {
    const vv = window.visualViewport, { el } = this, go = () => {
      const hh = Math.round(vv ? vv.height * vv.scale : innerHeight), w = innerWidth, edit = !!document.activeElement?.matches?.('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])');
      if (w !== this.#w) { this.#w = w; this.#most = 0; this.#tall = {}; }
      if (!edit || hh > this.#most) this.#most = hh;
      const typing = edit && hh < this.#most - 120, wide = w > this.#most * 1.15;
      el.style.setProperty('--vvh', hh + 'px'); el.style.setProperty('--vvt', Math.round(vv?.offsetTop || 0) + 'px');
      if (el.classList.contains('typing') !== typing) { el.classList.toggle('typing', typing); if (typing) requestAnimationFrame(() => document.activeElement?.scrollIntoView?.({ block: 'nearest' })); }
      el.classList.toggle('wide', wide);
    };
    (vv || window).addEventListener('resize', go); vv?.addEventListener('scroll', go); addEventListener('resize', go);
    document.addEventListener('focusin', go); document.addEventListener('focusout', () => setTimeout(go, 60));
    go();
  }
}
