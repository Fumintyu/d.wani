// 字幕のパネル。文章のように上から順に打ちこめて、時間と見た目もここで決める。
// 「文章で切る」では、いらない文を押して選ぶと、その部分を映像ごと切って詰められる。

import { speechTracks } from './auto.js';
import { pickFiles, safeName, saveFile } from './files.js';
import { CAP_STYLE, lengthOf, newClip } from './model.js';
import { timeField } from './monitor.js';
import * as O from './ops.js';
import { HolderRows, styleStrip, textLook } from './props.js';
import { parseSubs, wrapSubs, writeSubs } from './subs.js';
import { textSprite } from './text.js';
import { loadFont } from './fonts.js';
import { baseOf, frameOf } from './scene.js';
import { exact, nearFrame } from './time.js';
import { ask, askText, btn, iconBtn, openDialog, openMenu, segment, toast } from './ui.js';
import { clamp, h, rafOnce, uid } from './util.js';

/** これだけの字幕なら、消しても話が通じる言葉 */
const FILLER = /^(え+[ーっ〜～]*と?|えっ?と[ーぉ〜～]*|あ[ーっ〜～]+|あの[ーぉう〜～]*|う+[ー〜～]+ん?と?|ん[ーん〜～]+|まあ?[ーぁ〜～]*|その[ーぉ〜～]+|なんか|uh+|um+|er+m*|well|you know)$/i;
export const isFiller = (s) => { const l = s.split(/[\s、。，．,.!?！？…・]+/).filter(Boolean); return l.length > 0 && l.every((x) => FILLER.test(x)); };
const count = (s) => [...s.replace(/\s/g, '')].length;

export class CaptionPanel {
  #rows = new Map(); #sig = null; #now = null; #lookSig = '';
  constructor(A) {
    this.A = A;
    this.tabs = h('div', { class: 'strip-t cap-t', role: 'tablist' });
    this.list = h('div', { class: 'cap-list', role: 'list' });
    this.body = h('div', { class: 'scroll' }, this.list);
    this.look = h('div', { class: 'scroll props cap-look', hidden: true });
    this.cuts = h('div', { class: 'scroll cut-list', role: 'listbox', 'aria-label': '切りたい文を選ぶ', 'aria-multiselectable': 'true' });
    this.cutFoot = h('div', { class: 'cut-f' });
    this.trimmer = h('div', { class: 'cut-w', hidden: true }, h('p', { class: 'note' }, 'いらない文を押して選ぶと、その部分を映像と音ごと切って詰めます。'), this.cuts, this.cutFoot);
    this.lookB = btn('style', '見た目', () => this.#look(), { class: 'tiny', 'aria-pressed': 'false' });
    this.el = h('div', { class: 'pane caps' },
      h('div', { class: 'pane-h' }, btn('plus', '追加', () => this.add(), { class: 'tiny go' }), this.lookB, h('span', { style: { flex: '1' } }), this.cutB = iconBtn('scissors', '文章で切る（いらない文を選んで、映像ごと切る）', () => this.cutting(), { class: 'mini' }), iconBtn('sparkle', '話している所に枠を作る', () => A.emit('auto', 'caps'), { class: 'mini' }), iconBtn('menu', '字幕のメニュー', (e) => openMenu(this.#menu(), e.currentTarget), { class: 'mini' })),
      this.tabs, this.body, this.look, this.trimmer);
    const go = rafOnce(() => this.update());
    for (const e of ['change', 'select', 'prefs', 'load']) A.store.on(e, go);
    A.player.on('time', () => this.#mark());
    A.on('caption', (id) => { const t = O.find(A.s, id)?.t; if (t) this.tid = t.id; this.update(); this.focus(id); });
  }
  show() { this.shown = true; this.update(); }
  hide() { this.shown = false; }

  get tracks() { return O.tracksOf(this.A.s, 'c'); }
  get track() { const l = this.tracks; return l.find((t) => t.id === this.tid) || l[0] || null; }

  update() {
    const { A } = this;
    if (!this.shown || !A.s) return;
    const all = this.tracks, t = this.track;
    this.tabs.replaceChildren(...(all.length > 1 || (t && t.off) ? all.map((x) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(x === t), onclick: () => { this.tid = x.id; this.update(); }, ondblclick: () => askText({ title: '字幕トラックの名前', value: x.name }).then((v) => v && A.edit('名前を変える', (q) => { q.tracks.find((y) => y.id === x.id).name = v; })) }, x.name, x.off && h('small', null, '（非表示）'))) : []));
    this.tabs.hidden = !this.tabs.children.length;
    const clips = t?.clips || [], sig = (t?.id || '') + clips.map((c) => c.id).join();
    if (sig !== this.#sig) {
      const old = this.#rows, focus = this.list.contains(document.activeElement) ? document.activeElement : null, pos = focus?.selectionStart;
      this.#sig = sig; this.#rows = new Map();
      for (const c of clips) this.#rows.set(c.id, old.get(c.id) || this.#row(c.id));
      // 入力中の欄を外さないよう、順番が変わったものだけ動かす
      let at = this.list.firstChild;
      for (const r of this.#rows.values()) { if (r.el === at) at = at.nextSibling; else this.list.insertBefore(r.el, at); }
      while (at) { const next = at.nextSibling; at.remove(); at = next; }
      if (focus?.isConnected && document.activeElement !== focus) { focus.focus({ preventScroll: true }); focus.setSelectionRange?.(pos, pos); }
      if (!clips.length) this.list.append(h('div', { class: 'void' }, h('p', null, 'まだ字幕がありません'), h('small', null, '「追加」で再生位置に1つずつ足すか、文章をまとめて入れられます'), h('div', { class: 'btns' }, btn('sparkle', '話している所に枠を作る', () => A.emit('auto', 'caps')), btn('text', '文章をまとめて入れる', () => this.paste()), btn('folder', '字幕ファイルを読み込む', () => this.load()))));
    }
    for (const r of this.#rows.values()) r.sync();
    this.#mark();
    this.#lookSync();
    this.#cutSync();
  }
  #clip(id) { const hit = O.find(this.A.s, id); return hit?.t.type === 'c' ? hit.c : null; }

  #row(id) {
    const { A } = this, get = () => this.#clip(id), text = h('textarea', { rows: 1, spellcheck: false, 'aria-label': '字幕の文字', placeholder: '文字を入力' }), speed = h('small', { class: 'cap-n' });
    const grow = () => { text.style.height = 'auto'; text.style.height = text.scrollHeight + 'px'; };
    const time = (side) => timeField({ label: side ? '終わり' : '始まり', cls: 'mini', fps: () => A.s.fps, get: () => { const c = get(); return c ? (side ? O.endOf(c) : c.f) : 0; }, set: (f) => this.#time(id, side, f) });
    const a = time(0), b = time(1);
    const el = h('div', { class: 'cap-r', role: 'listitem', 'data-id': id }, h('div', { class: 'cap-time' }, a, b), h('div', { class: 'cap-s' }, text), h('div', { class: 'cap-b' }, speed, iconBtn('menu', 'この字幕のメニュー', (e) => openMenu(this.#rowMenu(id), e.currentTarget), { class: 'mini' })));
    text.addEventListener('input', () => { grow(); A.edit('字幕の文字', (q) => { const c = O.find(q, id)?.c; if (c) c.s = text.value; }, { tag: 'cap' + id }); });
    text.addEventListener('focus', () => { const c = get(); if (!c) return; if (!A.sel.has(id)) A.store.select([id]); if (A.f < c.f || A.f >= O.endOf(c)) A.player.seek(c.f); });
    text.addEventListener('blur', () => A.store.seal());
    text.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Enter' && mod) { e.preventDefault(); this.#step(id, 1, true); } else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); this.split(id, text.selectionStart); } else if (e.key === 'Tab') { e.preventDefault(); this.#step(id, e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); text.blur(); } else if (e.key === 'Backspace' && !text.value && !mod) { e.preventDefault(); this.#step(id, -1); this.remove(id); } else if (e.key === ' ' && mod) { e.preventDefault(); A.run('play'); } else if (e.key.toLowerCase() === 'z' && mod) { e.preventDefault(); A.run(e.shiftKey ? 'redo' : 'undo'); }
    });
    el.addEventListener('pointerdown', (e) => { if (e.target.closest('button,textarea,input')) return; const c = get(); A.store.select([id]); A.player.seek(c.f); });
    return { el, text, sync: () => {
      const c = get();
      if (!c) return;
      if (text.value !== c.s) { text.value = c.s; grow(); } else if (!text.dataset.ok && text.offsetParent) { text.dataset.ok = '1'; grow(); }
      a.sync(); b.sync();
      const n = count(c.s), v = n / (c.n / exact(A.s.fps));
      speed.textContent = n ? `${n}字` : ''; speed.classList.toggle('bad', v > 11); speed.dataset.tip = v > 11 ? `1秒に${v.toFixed(0)}文字。読みきれないかもしれません` : `1秒に${v.toFixed(1)}文字`;
      el.classList.toggle('on', A.sel.has(id)); el.classList.toggle('blank', !n);
    } };
  }
  #mark() {
    if (!this.shown || !this.A.s) return;
    const t = this.track, c = t && O.clipAt(t, this.A.player.shown), id = c?.id || null;
    if (this.#cut) this.#cutMark();
    if (id === this.#now) return;
    this.#rows.get(this.#now)?.el.classList.remove('now');
    this.#now = id;
    const r = this.#rows.get(id)?.el;
    if (!r) return;
    r.classList.add('now');
    if (this.A.player.playing && !this.list.contains(document.activeElement)) { const q = this.body.getBoundingClientRect(), b = r.getBoundingClientRect(); if (b.bottom > q.bottom - 20 || b.top < q.top) this.body.scrollBy({ top: b.top - q.top - q.height / 3, behavior: 'smooth' }); }
  }
  focus(id, pos = null) { requestAnimationFrame(() => requestAnimationFrame(() => { const r = this.#rows.get(id); if (!r) return; r.el.scrollIntoView({ block: 'nearest' }); r.text.focus({ preventScroll: true }); if (pos !== null) r.text.setSelectionRange(pos, pos); })); }
  #step(id, d, make = false) {
    const l = this.track.clips, i = l.findIndex((c) => c.id === id), to = l[i + d];
    if (to) this.focus(to.id); else if (make) this.add(O.endOf(l[i]));
  }

  // ---- 文章で切る ----

  #cut = null; #cutSig = '';
  get cutOn() { return !!this.#cut; }
  cutting(on = !this.#cut) {
    if (on && !this.track?.clips.some((c) => c.s.trim())) { toast('先に、話した言葉を字幕にしてください。'); return; }
    this.#cut = on ? { on: new Set(), last: null } : null;
    this.#cutSig = '';
    if (on && !this.look.hidden) this.#look();
    this.trimmer.hidden = !on; this.body.hidden = on; this.cutB.setAttribute('aria-pressed', String(on));
    this.#cutSync();
  }
  /** 上から順に、字幕と、字幕と字幕の間（0.4秒以上あいている所）。s が null なら間 */
  #parts() {
    const out = [], min = nearFrame(0.4, this.A.s.fps);
    for (const c of this.track?.clips || []) { const p = out.at(-1); if (p && c.f - p.e >= min) out.push({ key: 'g' + p.key, f: p.e, e: c.f, s: null }); out.push({ key: c.id, f: c.f, e: O.endOf(c), s: c.s.replace(/\s*\n\s*/g, ' ').trim() }); }
    return out;
  }
  /** 切る部分。両どなりの文を切るなら、間も一緒に切る */
  #struck(l = this.#parts()) { const { on } = this.#cut; return l.map((x, i) => on.has(x.key) || (x.s === null && on.has(l[i - 1]?.key) && on.has(l[i + 1]?.key))); }
  #spans() { const l = this.#parts(), hit = this.#struck(l), out = []; l.forEach((x, i) => { if (!hit[i]) return; if (i && hit[i - 1]) out.at(-1).b = x.e; else out.push({ a: x.f, b: x.e }); }); return out; }
  #cutSync() {
    if (!this.#cut || this.trimmer.hidden) return;
    const { A } = this, l = this.#parts(), sig = l.map((x) => x.key + x.f + '-' + x.e + x.s).join('|');
    if (!l.length) { this.cutting(false); return; }
    for (const k of [...this.#cut.on]) if (!l.some((x) => x.key === k)) this.#cut.on.delete(k);
    if (sig !== this.#cutSig) {
      this.#cutSig = sig;
      const y = this.cuts.scrollTop, fps = exact(A.s.fps);
      this.cuts.replaceChildren(...l.map((x, i) => h('button', { type: 'button', class: 'cut-r' + (x.s === null ? ' gap' : ''), role: 'option', onclick: (e) => this.#pickCut(i, e.shiftKey) }, h('small', null, A.tc(x.f)), h('span', null, x.s === null ? `${((x.e - x.f) / fps).toFixed(1)}秒の間` : x.s || '（文字なし）'))));
      this.cuts.scrollTop = y;
    }
    const hit = this.#struck(l), some = (f) => l.filter(f).map((x) => x.key), gaps = some((x) => x.s === null), fill = some((x) => x.s && isFiller(x.s)), sp = this.#spans(), sum = sp.reduce((a, q) => a + q.b - q.a, 0) / exact(A.s.fps), all = (ks) => ks.every((k) => this.#cut.on.has(k)), flip = (ks) => { const on = !all(ks); for (const k of ks) if (on) this.#cut.on.add(k); else this.#cut.on.delete(k); this.#cutSync(); };
    [...this.cuts.children].forEach((el, i) => el.setAttribute('aria-selected', String(hit[i])));
    this.cutFoot.replaceChildren(...[
      gaps.length > 0 && btn(all(gaps) ? 'check' : null, `間を全部（${gaps.length}）`, () => flip(gaps), { class: 'tiny', 'aria-pressed': String(all(gaps)) }),
      fill.length > 0 && btn(all(fill) ? 'check' : null, `えー・あのー（${fill.length}）`, () => flip(fill), { class: 'tiny', 'aria-pressed': String(all(fill)) }),
      h('p', null, sp.length ? `${sp.length}か所・${sum.toFixed(1)}秒` : '切る文を押して選びます'),
      h('div', { class: 'cut-go' }, btn(null, 'やめる', () => this.cutting(false), { class: 'tiny' }), btn('scissors', '切って詰める', () => this.#cutNow(), { class: 'tiny go', disabled: !sp.length })),
    ].filter(Boolean));
    this.#cutMark();
  }
  #cutMark() { const f = this.A.player.shown, l = this.#parts(); [...this.cuts.children].forEach((el, i) => el.classList.toggle('now', !!l[i] && f >= l[i].f && f < l[i].e)); }
  #pickCut(i, range) {
    const l = this.#parts(), { on, last } = this.#cut, x = l[i], was = this.#struck(l)[i];
    if (range && last !== null) { const [a, b] = [last, i].sort((p, q) => p - q); for (const y of l.slice(a, b + 1)) on.add(y.key); } else if (!was) on.add(x.key); else {
      on.delete(x.key);
      // 両どなりを切るので一緒に切れる「間」は、外すと両どなりも外れる
      if (this.#struck(l)[i]) { on.delete(l[i - 1].key); on.delete(l[i + 1].key); }
    }
    this.#cut.last = i;
    if (!this.A.player.playing) this.A.player.seek(x.f);
    this.#cutSync();
  }
  #cutNow() {
    const { A } = this, sp = this.#spans(), fps = exact(A.s.fps), was = lengthOf(A.s), tracks = speechTracks(A);
    if (!sp.length) return;
    A.edit('文章で切る', (q) => { for (const x of [...sp].reverse()) O.cutOut(q, x.a, x.b, { ripple: true, tracks }); });
    this.#cut.on.clear(); this.#cut.last = null;
    A.store.select([]);
    A.player.seek(Math.min(sp[0].a, lengthOf(A.s)));
    this.update();
    toast(`${sp.length}か所を切りました（${((was - lengthOf(A.s)) / fps).toFixed(1)}秒短くなりました）。`, { action: { text: '元に戻す', run: () => A.store.undo() } });
  }

  // ---- 変える ----

  /** 時間を変える。となりの字幕とぶつかるところで止める */
  #time(id, side, f) {
    this.A.edit('字幕の時間', (q) => {
      const { t, c } = O.find(q, id), p = O.prevOf(t, c), n = O.nextOf(t, c), min = Math.max(1, nearFrame(0.1, q.fps));
      if (side) c.n = clamp(f, c.f + min, n ? n.f : Infinity) - c.f; else { const e = O.endOf(c), a = clamp(f, p ? O.endOf(p) : 0, e - min); c.f = a; c.n = e - a; }
    });
  }
  /** 再生位置に1つ足す */
  add(f = this.A.f, s = '') {
    const { A } = this, t = this.track, here = t && O.clipAt(t, f);
    if (here) { this.focus(here.id); return here.id; }
    let id = null;
    A.edit('字幕を追加', (q) => {
      let u = q.tracks.find((x) => x.id === t?.id);
      if (!u) { u = O.addTrack(q, 'c'); this.tid = u.id; }
      const next = u.clips.find((c) => c.f > f), n = Math.min(nearFrame(2.5, q.fps), next ? next.f - f : Infinity), c = newClip('cap', { s, f, n: Math.max(1, n) });
      u.clips.push(c); u.clips.sort((x, y) => x.f - y.f); id = c.id;
    });
    A.store.select([id]); this.update(); this.focus(id);
    return id;
  }
  /** 文字の途中で2つに分ける。時間は、再生位置か、文字の量に合わせて分ける */
  split(id, pos) {
    const { A } = this, { c, t } = O.find(A.s, id), x = c.s.slice(0, pos).trimEnd(), y = c.s.slice(pos).trimStart(), k = count(x) / Math.max(1, count(c.s)), f = A.f > c.f && A.f < O.endOf(c) ? A.f : clamp(Math.round(c.f + c.n * k), c.f + 1, O.endOf(c) - 1);
    if (c.n < 2) return;
    let made = null;
    A.edit('字幕を分ける', (q) => { const u = q.tracks.find((z) => z.id === t.id), a = u.clips.find((z) => z.id === id), b = { ...structuredClone(a), id: uid(), f, n: O.endOf(a) - f, s: y }; a.n = f - a.f; a.s = x; u.clips.splice(u.clips.indexOf(a) + 1, 0, b); made = b.id; });
    this.update(); this.focus(made, 0);
  }
  /** 次の字幕とつなげる */
  merge(id) {
    const { A } = this;
    A.edit('字幕をつなげる', (q) => { const { t, c } = O.find(q, id), n = t.clips[t.clips.indexOf(c) + 1]; if (!n) return false; c.s = [c.s.trim(), n.s.trim()].filter(Boolean).join(c.s.includes('\n') || n.s.includes('\n') ? '\n' : ''); c.n = O.endOf(n) - c.f; t.clips.splice(t.clips.indexOf(n), 1); return true; });
    this.focus(id);
  }
  remove(id) { this.A.edit('字幕を消す', (q) => { const { t, c } = O.find(q, id); t.clips.splice(t.clips.indexOf(c), 1); }); }

  #rowMenu(id) {
    const { A } = this, c = this.#clip(id), t = this.track, last = t.clips.at(-1) === c, r = this.#rows.get(id);
    return [
      { text: 'カーソルの所で分ける', icon: 'split', key: 'Alt+Enter', run: () => this.split(id, r.text.selectionStart || Math.ceil(c.s.length / 2)) },
      { text: '次の字幕とつなげる', icon: 'link', on: !last, run: () => this.merge(id) },
      { text: 'この下に追加', icon: 'plus', run: () => this.add(O.endOf(c)) }, null,
      { text: '始まりを再生位置に', on: A.f < O.endOf(c), run: () => this.#time(id, 0, A.f) }, { text: '終わりを再生位置に', on: A.f > c.f, run: () => this.#time(id, 1, A.f) },
      { text: '次の字幕の直前までのばす', on: !last, run: () => this.#time(id, 1, t.clips[t.clips.indexOf(c) + 1].f) }, null,
      { text: 'この字幕だけ場所を変える', icon: 'place', sub: [[null, 'トラックと同じ'], [18, '上のほう'], [56, 'まん中'], [90, '下のほう']].map(([v, n]) => ({ text: n, check: (c.st?.pos ?? null) === v, run: () => A.edit('字幕の場所', (q) => { const x = O.find(q, id).c; if (v === null) { delete x.st?.pos; } else x.st = { ...x.st, pos: v }; }) })) },
      { text: '文字クリップに変える', icon: 'text', run: () => this.toText([id]) }, null,
      { text: '消す', icon: 'trash', danger: true, run: () => this.remove(id) },
    ];
  }
  #menu() {
    const { A } = this, t = this.track, any = !!t?.clips.length, empty = t?.clips.filter((c) => !c.s.trim()).length || 0;
    return [
      { text: '文章で切る（いらない文を選んで、映像ごと切る）', icon: 'scissors', on: any, check: this.cutOn, run: () => this.cutting() }, null,
      { text: '文章をまとめて入れる…', icon: 'text', run: () => this.paste() }, { text: '言葉をまとめて置きかえる…', icon: 'search', on: any, run: () => this.replace() }, null,
      { text: '字幕ファイルを読み込む（SRT・VTT など）…', icon: 'folder', run: () => this.load() },
      { text: '字幕ファイルに書き出す', icon: 'share', on: any, sub: [['srt', 'SRT（YouTube など）'], ['vtt', 'WebVTT'], ['txt', '文章だけ（TXT）']].map(([k, n]) => ({ text: n, run: () => this.save(k) })) }, null,
      { text: '別の言語などの字幕トラックを足す', icon: 'plus', run: () => { A.edit('字幕トラックを追加', (q) => { this.tid = O.addTrack(q, 'c').id; }); this.update(); } },
      { text: 'この字幕トラックを写して足す', icon: 'dup', on: any, run: () => { A.edit('字幕トラックを複製', (q) => { const a = q.tracks.find((x) => x.id === t.id), b = O.addTrack(q, 'c'); b.st = structuredClone(a.st); b.clips = a.clips.map((c) => ({ ...structuredClone(c), id: uid() })); a.off = true; this.tid = b.id; }); this.update(); } },
      { text: t?.off ? 'この字幕を表示する' : 'この字幕を隠す', icon: 'eye', on: !!t, run: () => A.edit('字幕の表示', (q) => { const x = q.tracks.find((y) => y.id === t.id); x.off = !x.off; }) }, null,
      { text: '間をなくす（次の字幕までのばす）', on: any, run: () => A.edit('字幕の間をなくす', (q) => { const x = q.tracks.find((y) => y.id === t.id), m = nearFrame(1.2, q.fps); x.clips.forEach((c, i) => { const n = x.clips[i + 1]; if (n && n.f - O.endOf(c) <= m) c.n = n.f - c.f; }); }) },
      { text: `空の枠を消す${empty ? `（${empty}個）` : ''}`, on: empty > 0, run: () => A.edit('空の枠を消す', (q) => { const x = q.tracks.find((y) => y.id === t.id); x.clips = x.clips.filter((c) => c.s.trim()); }) },
      { text: '全部を文字クリップに変える', on: any, run: () => this.toText(t.clips.map((c) => c.id)) },
      { text: 'この字幕を全部消す', icon: 'trash', danger: true, on: any, run: () => ask({ title: '字幕を全部消しますか？', text: `${t.clips.length}個の字幕が消えます。`, ok: '消す', danger: true }).then((y) => y && A.edit('字幕を全部消す', (q) => { q.tracks.find((x) => x.id === t.id).clips = []; })) },
    ];
  }

  // ---- 見た目 ----

  /** 見た目の設定を開く・閉じる */
  looks(on) { if (this.look.hidden === on) this.#look(); }
  #look() { const on = this.look.hidden; this.look.hidden = !on; this.lookB.setAttribute('aria-pressed', String(on)); this.el.classList.toggle('looking', on); this.#lookSig = ''; if (on && !this.track) { this.A.edit('字幕トラックを追加', (q) => { O.addTrack(q, 'c'); }); } this.#lookSync(); }
  #lookSync() {
    const t = this.track;
    if (this.look.hidden || !t) return;
    const s = t.st, sig = [t.id, !!s.bg, s.l1w > 0, s.l2w > 0, s.sh > 0, !!s.color2, s.vert, s.italic].join();
    if (sig !== this.#lookSig) {
      this.#lookSig = sig;
      const { A } = this, R = (this.R = new HolderRows(A, t.id, (q) => q.tracks.find((x) => x.id === t.id)));
      R.style = (st) => { A.edit('字幕の飾り', (q) => { const x = q.tracks.find((y) => y.id === t.id); x.st = { ...CAP_STYLE, ...structuredClone(st), pos: x.st.pos, size: x.st.size, align: x.st.align }; }); loadFont({ font: st.font, s: 'あ' }); };
      const y = this.look.scrollTop;
      this.look.replaceChildren(styleStrip(A, R, { cap: true }), R.el);
      R.line('場所', segment({ label: '場所', items: [[18, '上'], [56, 'まん中'], [90, '下']], get: () => R.get('st.pos'), set: (v) => R.set('st.pos', v, '字幕の場所') }));
      R.num('st.pos', '高さ', { min: 0, max: 100, unit: '%', def: 90, tip: '字幕の下の端が来る高さ' });
      textLook(R, 'st.', { cap: true });
      this.look.scrollTop = y;
    }
    this.R.sync();
  }

  // ---- まとめて ----

  /** 長い文章を、字幕に分けて入れる */
  paste(text = '') {
    const { A } = this, area = h('textarea', { class: 'field', rows: 9, placeholder: '話した内容をここに貼りつけます。\n改行したところで、次の字幕に分かれます。', 'aria-label': '文章' }), t = this.track, blank = (t?.clips || []).filter((c) => !c.s.trim());
    let mode = blank.length ? 'fill' : 'new', wrap = true;
    area.value = text;
    const info = h('p', { class: 'note' }), lines = () => (wrap ? wrapSubs(area.value, 24) : area.value.split('\n').map((x) => x.trim()).filter(Boolean)), show = () => { const n = lines().length; info.textContent = !n ? '' : mode === 'fill' ? `${n}個の文を、空の枠${blank.length}個に上から順に入れます。${n > blank.length ? `あまった${n - blank.length}個は、後ろに足します。` : ''}` : `${n}個の字幕を、${(t?.clips || []).some((c) => O.endOf(c) > A.f) ? '最後の字幕の後ろ' : '再生位置'}から順に並べます。時間は文字の数に合わせます。`; };
    area.addEventListener('input', show); area.addEventListener('keydown', (e) => e.stopPropagation());
    const seg = segment({ label: '入れ方', items: [['fill', '空の枠に入れる'], ['new', '新しく並べる']], get: () => mode, set: (v) => { mode = v; show(); } }), cut = h('label', { class: 'line' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { wrap = e.target.checked; show(); } }), '長い文は読みやすい所で分ける');
    const d = openDialog([h('h2', null, '文章をまとめて入れる'), area, blank.length ? seg : '', cut, info, h('div', { class: 'dialog-row' }, btn(null, 'やめる', () => d.close()), btn('check', '入れる', () => { const l = lines(); if (!l.length) return; d.close(); this.#pour(l, mode, blank.map((c) => c.id)); }, { class: 'go' }))], { title: '文章をまとめて入れる' });
    show(); area.focus();
  }
  #pour(lines, mode, ids) {
    const { A } = this, per = 0.16;
    A.edit('字幕をまとめて入れる', (q) => {
      let u = q.tracks.find((x) => x.id === this.track?.id);
      if (!u) { u = O.addTrack(q, 'c'); this.tid = u.id; }
      let i = 0, f = A.f;
      if (mode === 'fill') { for (const id of ids) { const c = u.clips.find((x) => x.id === id); if (c && i < lines.length) c.s = lines[i++]; } f = Math.max(0, ...u.clips.map(O.endOf)); } else if (u.clips.some((c) => O.endOf(c) > f)) f = Math.max(...u.clips.map(O.endOf)); // すでにある字幕は消さない
      const made = [];
      for (; i < lines.length; i++) { const n = nearFrame(clamp(count(lines[i]) * per + 0.5, 1.2, 7), q.fps); made.push(newClip('cap', { s: lines[i], f, n })); f += n; }
      O.place(q, made.map((c) => ({ c, t: u })), 'over');
    });
    this.update();
  }
  replace() {
    const a = h('input', { type: 'text', class: 'field', placeholder: 'さがす言葉', 'aria-label': 'さがす言葉' }), b = h('input', { type: 'text', class: 'field', placeholder: '置きかえる言葉', 'aria-label': '置きかえる言葉' }), { A } = this, info = h('p', { class: 'note' }), hits = () => (a.value ? A.s.tracks.filter((t) => t.type === 'c').flatMap((t) => t.clips).filter((c) => c.s.includes(a.value)).length : 0);
    a.addEventListener('input', () => { info.textContent = a.value ? `${hits()}個の字幕に見つかりました。` : ''; });
    const d = openDialog(h('form', { onsubmit: (e) => { e.preventDefault(); const n = hits(); if (!n) return; d.close(); A.edit('言葉を置きかえる', (q) => { for (const t of q.tracks) if (t.type === 'c') for (const c of t.clips) c.s = c.s.split(a.value).join(b.value); }); toast(`${n}個の字幕を直しました。`); } }, h('h2', null, '言葉をまとめて置きかえる'), a, b, info, h('div', { class: 'dialog-row' }, btn(null, 'やめる', () => d.close()), h('button', { type: 'submit', class: 'btn go' }, '置きかえる'))), { title: '言葉をまとめて置きかえる', className: 'small' });
    for (const x of [a, b]) x.addEventListener('keydown', (e) => e.stopPropagation());
    a.focus();
  }
  async load(file = null) {
    const { A } = this;
    file ||= (await pickFiles('.srt,.vtt,.sbv,.ass,.ssa,.txt', false))[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('shift_jis').decode(buf); }
    const l = parseSubs(text);
    if (!l.length) { if (/\.txt$/i.test(file.name) && text.trim()) this.paste(text.trim()); else toast('字幕が見つかりませんでした。', { bad: true }); return; }
    A.edit('字幕ファイルを読み込む', (q) => {
      let u = q.tracks.find((x) => x.type === 'c' && !x.clips.length);
      if (!u) { u = O.addTrack(q, 'c'); u.name = file.name.replace(/\.[^.]+$/, '').slice(0, 20); }
      this.tid = u.id;
      let end = 0;
      for (const x of l) { const a = Math.max(end, nearFrame(x.a, q.fps)), b = nearFrame(x.b, q.fps); if (b > a) { u.clips.push(newClip('cap', { s: x.s, f: a, n: b - a })); end = b; } }
    });
    A.emit('open', 'caps'); this.update();
    toast(`${l.length}個の字幕を読み込みました。`);
  }
  entries() { const fps = exact(this.A.s.fps); return (this.track?.clips || []).filter((c) => !c.off && c.s.trim()).map((c) => ({ a: c.f / fps, b: O.endOf(c) / fps, s: c.s })); }
  async save(kind = 'srt') { const l = this.entries(); if (!l.length) { toast('書き出す字幕がありません。'); return; } await saveFile(new Blob([writeSubs(l, kind)], { type: 'text/plain;charset=utf-8' }), `${safeName(this.A.p.name)}${this.tracks.length > 1 ? '_' + safeName(this.track.name) : ''}.${kind}`); }
  /** 字幕を、自由に動かせる文字クリップに変える */
  toText(ids) {
    const { A } = this;
    let made = [];
    A.edit('字幕を文字に変える', (q) => {
      const t = q.tracks.find((x) => x.clips.some((c) => ids.includes(c.id))), base = baseOf(q), W = q.w, H = q.h;
      for (const c of t.clips.filter((x) => ids.includes(x.id))) {
        const { pos, ...look } = { ...t.st, ...c.st }, tx = { ...look, s: c.s, runs: [], emoji: false }, z = textSprite(tx, frameOf(q), base), top = clamp((H * pos) / 100 - z.h * base, 0, H - z.h * base) + (z.h * base) / 2, room = (W * (1 - look.wrap / 100)) / 2, half = (z.w * base) / 2;
        const o = newClip('text', { t: tx, name: c.s.slice(0, 20), f: c.f, n: c.n, x: (look.align === 'left' ? room + half : look.align === 'right' ? W - room - half : W / 2) / W - 0.5, y: top / H - 0.5 });
        O.place(q, [{ c: o, t: O.freeTrack(q, 'v', o.f, O.endOf(o), 1) }], 'over'); made.push(o.id);
      }
      t.clips = t.clips.filter((x) => !ids.includes(x.id));
    });
    A.store.select(made);
  }
}
