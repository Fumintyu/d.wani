// 操作の記録と、マーカーの一覧。

import * as O from './ops.js';
import { LABELS } from './presets.js';
import { iconBtn, matches, openMenu, search, toast } from './ui.js';
import { h, rafOnce } from './util.js';
import { chapterText } from './chapters.js';

/** 操作の記録。押すと、その時点に戻る（進める） */
export class HistoryPanel {
  constructor(A) {
    this.A = A;
    this.list = h('ol', { class: 'hist' });
    this.el = h('div', { class: 'pane' }, h('div', { class: 'pane-h' }, h('span', { class: 'note' }, '押すと、その時点に戻ります'), h('span', { style: { flex: '1' } }), iconBtn('history', '自動バックアップから戻す', () => A.run('versions'), { class: 'mini' })), h('div', { class: 'scroll' }, this.list));
    const go = rafOnce(() => this.update());
    for (const e of ['change', 'load']) A.store.on(e, go);
  }
  show() { this.shown = true; this.update(); }
  hide() { this.shown = false; }
  update() {
    const { store } = this.A;
    if (!this.shown) return;
    const sig = store.hist.map((x) => x.label).join('|');
    if (sig !== this.sig) { this.sig = sig; this.list.replaceChildren(...store.hist.map((x, i) => h('li', null, h('button', { type: 'button', onclick: () => store.jump(i) }, x.label)))); }
    [...this.list.children].forEach((li, i) => { li.className = i === store.at ? 'now' : i > store.at ? 'undone' : ''; });
    if (store.at !== this.at) { this.at = store.at; this.list.children[store.at]?.scrollIntoView({ block: 'nearest' }); }
  }
}

/** マーカーの一覧 */
export class MarksPanel {
  constructor(A) {
    this.A = A; this.q = '';
    this.find = search('マーカーをさがす', (v) => { this.q = v; this.update(); });
    this.list = h('div', { class: 'mk-list', role: 'list' });
    this.el = h('div', { class: 'pane' }, h('div', { class: 'pane-h' }, this.find, iconBtn('plus', '再生位置に追加', () => A.run('marker'), { class: 'mini' }), iconBtn('menu', 'メニュー', (e) => openMenu([{ text: 'YouTube の目次をコピー', icon: 'copy', on: A.s.marks.length > 0, run: () => A.emit('chapters') }, { text: 'マーカーの所で全部切る', icon: 'split', on: A.s.marks.length > 0, run: () => this.cut() }, null, { text: 'マーカーを全部消す', icon: 'trash', danger: true, on: A.s.marks.length > 0, run: () => A.run('clearM') }], e.currentTarget), { class: 'mini' })), h('div', { class: 'scroll' }, this.list));
    const go = rafOnce(() => this.update());
    for (const e of ['change', 'load', 'select', 'prefs']) A.store.on(e, go);
    A.player.on('time', () => { if (!A.player.playing) go(); });
  }
  show() { this.shown = true; this.update(); }
  hide() { this.shown = false; }
  cut() { const { A } = this; A.edit('マーカーの所で切る', (q) => { for (const m of q.marks) O.razor(q, O.tracksOf(q, 'v').concat(O.tracksOf(q, 'a')).filter((t) => !t.lock).flatMap((t) => t.clips).filter((c) => c.f < m.f && O.endOf(c) > m.f).map((c) => c.id), m.f); }); }
  update() {
    const { A } = this;
    if (!this.shown || !A.s || this.list.contains(document.activeElement)) return;
    const l = A.s.marks.filter((m) => matches(this.q, m.name, m.note)), one = (m) => A.s.marks.find((x) => x.id === m.id), edit = (id, label, fn, tag) => A.edit(label, (q) => { const x = q.marks.find((y) => y.id === id); if (x) fn(x); }, { tag });
    this.list.replaceChildren(...l.map((m) => {
      const name = h('input', { type: 'text', value: m.name, placeholder: '名前', 'aria-label': 'マーカーの名前', oninput: () => edit(m.id, 'マーカーの名前', (x) => { x.name = name.value; }, 'mk' + m.id), onblur: () => A.store.seal() }), note = h('input', { type: 'text', class: 'mk-note', value: m.note || '', placeholder: 'メモ', 'aria-label': 'マーカーのメモ', oninput: () => edit(m.id, 'マーカーのメモ', (x) => { x.note = note.value; }, 'mm' + m.id), onblur: () => A.store.seal() });
      for (const x of [name, note]) x.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') x.blur(); });
      return h('div', { class: 'mk' + (A.store.pick?.kind === 'mark' && A.store.pick.id === m.id ? ' on' : '') + (A.f >= m.f && A.f < m.f + Math.max(1, m.n) ? ' now' : ''), role: 'listitem' }, h('button', { type: 'button', class: 'dot', style: { background: m.color || '#8fd18f' }, 'aria-label': '色', onclick: (e) => openMenu(LABELS.slice(1).map(([v, n]) => ({ text: n, color: v, run: () => edit(m.id, 'マーカーの色', (x) => { x.color = v; }) })), e.currentTarget) }), h('button', { type: 'button', class: 'mk-t', 'data-tip': 'ここへ移動', onclick: () => { A.player.seek(one(m).f); A.store.choose({ kind: 'mark', id: m.id }); } }, A.tc(m.f), m.n > 0 && h('small', null, `＋${A.tc(m.n)}`)), h('div', { class: 'mk-s' }, name, note), iconBtn('trash', '消す', () => A.edit('マーカーを消す', (q) => { q.marks = q.marks.filter((x) => x.id !== m.id); }), { class: 'mini' }));
    }));
    if (!l.length) this.list.append(h('div', { class: 'void' }, h('p', null, this.q ? '見つかりませんでした' : 'マーカーはまだありません'), !this.q && h('small', null, '再生しながら M キーを押すと、その場所に目印をつけられます')));
  }
}

/** YouTube の説明欄に貼る目次を、マーカーから作る */
export async function copyChapters(A) {
  const text = chapterText(A.s);
  if (!text) { toast('名前をつけたマーカーがありません。'); return; }
  try { await navigator.clipboard.writeText(text); toast('目次をコピーしました。動画の説明欄に貼りつけられます。'); } catch { A.emit('showtext', { title: 'YouTube の目次', text }); }
}
