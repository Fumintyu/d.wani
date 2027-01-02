// 素材の一覧。読み込んだ動画・写真・音と、シーケンスが並ぶ。フォルダーで分けられる。

import { importTo, pickFiles } from './files.js';
import { icon } from './icons.js';
import { lengthOf, seqOf, srcAt } from './model.js';
import { LABELS } from './presets.js';
import { setMulti } from './multi.js';
import { quickPic } from './quick.js';
import { prefs } from './store.js';
import { exact, nearestFps } from './time.js';
import { ask, askText, btn, heading, holdOn, iconBtn, matches, openDialog, openMenu, search, toast } from './ui.js';
import { clamp, debounce, fmtBytes, fmtSpan, fmtTime, h, rafOnce, uid } from './util.js';

const SORTS = [['at', '読み込んだ順'], ['name', '名前'], ['dur', '長さ'], ['kind', '種類'], ['used', '使った回数']];
const KIND = { video: '動画', image: '写真', audio: '音声' };
const COLS = [['name', '名前'], ['dur', '長さ'], ['size', '大きさ'], ['fps', 'コマ数'], ['type', '形式'], ['used', '使用']];

export class Bin {
  folder = null; sel = new Set(); q = ''; #sig = ''; #last = null; #els = new Map();

  constructor(A) {
    this.A = A;
    const { store } = A;
    this.find = search('素材をさがす', (v) => { this.q = v; this.render(); });
    this.tools = h('div', { class: 'pane-h' }, btn('plus', '読み込む', () => this.import(), { class: 'tiny go' }), iconBtn('folder', '新しいフォルダー', () => this.newFolder(), { class: 'mini' }), iconBtn('film', '新しいシーケンス', () => A.run('newSeq'), { class: 'mini' }), this.find, iconBtn('sort', '並べかえ', (e) => openMenu(SORTS.map(([v, n]) => ({ text: n, check: (prefs.binSort || 'at') === v, run: () => { store.pref('binDesc', prefs.binSort === v ? !prefs.binDesc : false); store.pref('binSort', v); } })), e.currentTarget), { class: 'mini' }), (this.viewB = iconBtn('list', '表で見る', () => store.pref('binView', prefs.binView === 'list' ? 'grid' : 'list'), { class: 'mini' })));
    this.path = h('div', { class: 'crumbs', hidden: true });
    this.list = h('div', { class: 'scroll binlist', tabindex: 0, role: 'listbox', 'aria-label': '素材', 'aria-multiselectable': 'true' });
    this.el = h('div', { class: 'pane bin' }, this.tools, this.path, this.list);
    if (A.phone) {
      this.find.input.placeholder = 'さがす';
      this.tools.replaceChildren(btn('plus', '読み込む', () => this.import(), { class: 'tiny go' }), this.find, btn(null, '選ぶ', () => this.#many(!this.many), { class: 'tiny' }), iconBtn('menu', '素材の一覧のメニュー', (e) => openMenu(this.#blank(), e.currentTarget, { title: '素材の一覧' })));
      this.foot = h('div', { class: 'bin-many', hidden: true }, h('b', null, ''), btn(null, '本編に入れる', () => this.#putMany('insert'), { class: 'tiny go' }), btn(null, '重ねる', () => this.#putMany('over'), { class: 'tiny' }), iconBtn('close', 'やめる', () => this.#many(false)));
      this.el.append(this.foot);
    }
    const go = rafOnce(() => this.render());
    // シーケンスの小さな絵は、編集が落ち着いてから描き直す
    const seqs = debounce(() => { if (!this.el.isConnected || !A.p) return; for (const x of this.items || []) if (x.kind === 'seq') { const s = seqOf(A.p, x.s.id); if (s) { x.s = s; this.#draw(x); } } }, 350);
    store.on('change', () => { go(); seqs(); }); store.on('prefs', go);
    store.on('load', () => { this.folder = null; this.sel.clear(); this.#sig = ''; go(); });
    store.on('media', (m) => { if (m) this.#paint(m.id); go(); seqs(); });
    A.on('reveal', (id) => this.reveal(id));
    this.list.addEventListener('pointerdown', (e) => { if (e.target === this.list && !e.button) this.#band(e); });
    this.list.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.target === this.list) openMenu(this.#blank(), { x: e.clientX, y: e.clientY }); });
    this.list.addEventListener('keydown', (e) => this.#key(e));
    A.targets.push({ el: this.el, accept: (it) => !!it.bin, over: (e) => this.#over(e), leave: () => this.#mark(null), drop: (e, it) => { const to = this.#to(e); this.#mark(null); if (to !== undefined) this.move(it.bin, to); } });
  }
  show() { this.render(); }

  // ---- 中身 ----

  get all() {
    const { A } = this, { p, store } = A, used = this.#used(), S = (c) => (c ? { label: c } : {});
    return [
      ...p.bins.map((b) => ({ id: b.id, kind: 'bin', name: b.name, up: b.up || null, ...S(b.label), at: b.at || 0, n: p.assets.filter((a) => a.bin === b.id).length + p.seqs.filter((s) => s.bin === b.id).length })),
      ...p.seqs.map((s) => ({ id: 'seq:' + s.id, kind: 'seq', s, name: s.name, up: s.bin || null, ...S(s.label), at: 0, dur: lengthOf(s) / exact(s.fps), size: `${s.w}×${s.h}`, fps: s.fps, type: s.multi ? 'カメラの束' : 'シーケンス', used: used.get(s.id) || 0 })),
      ...p.assets.map((a) => { const m = store.medias.get(a.media); return { id: a.id, kind: 'media', a, m, name: a.name, up: a.bin || null, ...S(a.label), at: a.at, gone: !m && store.missing.has(a.media), dur: m && m.kind !== 'image' ? (a.sub ? spanOf(a, m)[1] - spanOf(a, m)[0] : m.duration) : 0, size: m?.w ? `${m.w}×${m.h}` : '', fps: m?.kind === 'video' ? Math.round(m.fps * 100) / 100 : '', type: m ? (a.sub ? '一部・' : '') + ([m.info.video, m.info.audio].filter(Boolean).join('・') || KIND[m.kind]) : '', used: a.sub ? 0 : used.get(a.media) || 0 }; }),
    ];
  }
  #used() { const n = new Map(); for (const s of this.A.p.seqs) for (const t of s.tracks) for (const c of t.clips) { if (c.kind === 'audio' && c.link && s.tracks.some((u) => u.type === 'v' && u.clips.some((x) => x.link === c.link))) continue; const k = c.media || c.seq; if (k) n.set(k, (n.get(k) || 0) + 1); } return n; }
  #items() {
    const rank = { bin: 0, seq: 1, media: 2 }, by = prefs.binSort || 'at', d = prefs.binDesc ? -1 : 1, list = this.all.filter((x) => (this.q ? x.kind !== 'bin' && matches(this.q, x.name, x.a?.note, x.type) : x.up === this.folder));
    const val = { at: (x) => x.at, name: (x) => x.name, dur: (x) => x.dur || 0, kind: (x) => x.m?.kind || '', used: (x) => x.used || 0 }[by];
    return list.sort((a, b) => rank[a.kind] - rank[b.kind] || d * (typeof val(a) === 'string' ? val(a).localeCompare(val(b), 'ja', { numeric: true }) : val(a) - val(b)) || a.name.localeCompare(b.name, 'ja', { numeric: true }));
  }

  render() {
    const { A, list } = this;
    if (!A.p) return;
    if (this.folder && !A.p.bins.some((b) => b.id === this.folder)) this.folder = null;
    const items = this.#items().filter((x) => !(A.phone && x.kind === 'seq' && A.p.seqs.length === 1)), grid = prefs.binView !== 'list', cur = A.p.cur;
    const sig = JSON.stringify([grid, prefs.binSort, prefs.binDesc, this.q, this.folder, cur, items.map((x) => [x.id, x.name, x.label, x.used, x.n, x.gone, x.dur && Math.round(x.dur * 10), x.size, x.type, !!x.a?.note, !!x.m?.proxy, x.up])]);
    for (const id of this.sel) if (!items.some((x) => x.id === id)) this.sel.delete(id);
    if (sig !== this.#sig) {
      this.#sig = sig;
      this.items = items;
      this.#els.clear();
      list.classList.toggle('grid', grid); list.classList.toggle('table', !grid);
      this.viewB.innerHTML = icon(grid ? 'list' : 'grid'); this.viewB.dataset.tip = grid ? '表で見る' : '絵で見る'; this.viewB.setAttribute('aria-label', this.viewB.dataset.tip);
      const empty = !items.length && !this.q && !this.folder;
      list.replaceChildren(...(items.length ? [!grid && this.#head(), ...items.map((x) => (grid ? this.#tile(x) : this.#row(x)))].filter(Boolean) : [this.#empty(empty)]));
      // 素材がまだ1つもなければ、シーケンスだけの一覧の下に案内を出す
      if (!A.p.assets.length && items.length && !this.q && !this.folder) list.append(this.#empty(true));
      this.#crumbs();
      for (const x of items) this.#draw(x);
    }
    this.#marks();
  }
  #empty(first) { return first ? h('div', { class: 'void drop' }, svgBig('import'), h('p', null, this.A.phone ? '動画・写真・音楽を読み込む' : 'ここに、動画・写真・音楽を放りこむ'), btn('plus', 'ファイルをえらぶ', () => this.import(), { class: 'go' }), h('small', null, 'ファイルはこの端末の中だけで使い、どこにも送られません')) : h('div', { class: 'void' }, h('p', null, this.q ? '見つかりませんでした' : 'このフォルダーは空です')); }
  #crumbs() {
    const { A, path } = this, l = [];
    for (let id = this.folder; id; ) { const b = A.p.bins.find((x) => x.id === id); if (!b) break; l.unshift(b); id = b.up || null; }
    path.hidden = !l.length || !!this.q;
    path.replaceChildren(h('button', { type: 'button', 'data-bin': '', onclick: () => this.go(null) }, '素材'), ...l.flatMap((b) => [h('i', null, '›'), h('button', { type: 'button', 'data-bin': b.id, onclick: () => this.go(b.id) }, b.name)]));
  }
  go(id) { this.folder = id; this.sel.clear(); this.render(); this.list.scrollTop = 0; }

  #on(el, x) {
    this.#els.set(x.id, el);
    if (this.A.phone) { el.addEventListener('click', () => this.#tap(x, el)); holdOn(el, () => { if (!this.sel.has(x.id)) this.#pick(x.id, {}); openMenu(this.#menu(x), el, { title: x.name }); }); return el; }
    el.addEventListener('pointerdown', (e) => this.#down(e, x));
    el.addEventListener('dblclick', () => this.open(x));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); if (!this.sel.has(x.id)) this.#pick(x.id, {}); openMenu(this.#menu(x), { x: e.clientX, y: e.clientY }); });
    if (x.kind === 'bin') el.dataset.bin = x.id;
    return el;
  }
  #tile(x) {
    const cv = x.kind === 'bin' ? h('span', { class: 'folder', html: icon('folder') }) : h('canvas', null);
    const el = h('div', { class: 'tile k-' + (x.m?.kind || x.kind), role: 'option', 'data-tip': x.a?.note || null }, h('div', { class: 'pic' }, cv, x.dur > 0 && h('em', null, fmtTime(x.dur, 0)), x.gone && h('strong', null, 'ファイルなし'), x.used > 0 && h('u', null, String(x.used)), x.m?.proxy && h('s', null, '軽'), x.a?.sub && h('i', { class: 'part', html: icon('subclip') })), h('div', { class: 'cap' }, x.label && h('i', { style: { background: x.label } }), h('span', null, x.name), x.kind === 'bin' && h('small', null, String(x.n))));
    // 絵の上でマウスを左右に動かすと、中身が早送りで見える
    if (x.m?.kind === 'video') { const pic = el.firstChild; pic.addEventListener('pointermove', (e) => { if (e.pointerType === 'touch') return; const r = pic.getBoundingClientRect(); this.#draw(x, clamp((e.clientX - r.left) / r.width, 0, 1)); }); pic.addEventListener('pointerleave', () => this.#draw(x)); }
    return this.#on(el, x);
  }
  #head() { return h('div', { class: 'tr th0' }, COLS.map(([k, n]) => h('button', { type: 'button', class: 'c-' + k, onclick: () => { const s = { name: 'name', dur: 'dur', type: 'kind', used: 'used' }[k]; if (!s) return; this.A.store.pref('binDesc', prefs.binSort === s ? !prefs.binDesc : false); this.A.store.pref('binSort', s); } }, n))); }
  #row(x) { return this.#on(h('div', { class: 'tr', role: 'option', 'data-tip': x.a?.note || null }, h('div', { class: 'c-name' }, h('span', { class: 'mi-mark', html: icon({ bin: 'folder', seq: 'film' }[x.kind] || (x.a?.sub && 'subclip') || { video: 'film', image: 'image', audio: 'music' }[x.m?.kind] || 'film') }), x.label && h('i', { class: 'lab', style: { background: x.label } }), h('span', null, x.name)), h('div', { class: 'c-dur' }, x.dur ? fmtSpan(x.dur) : ''), h('div', { class: 'c-size' }, x.size || ''), h('div', { class: 'c-fps' }, String(x.fps || '')), h('div', { class: 'c-type' }, x.gone ? 'ファイルなし' : x.type || ''), h('div', { class: 'c-used' }, x.used ? String(x.used) : '')), x); }

  #paint(id) { for (const x of this.items || []) if (x.a?.media === id) { x.m = this.A.store.medias.get(id); this.#draw(x); } }
  /** 一覧の小さな絵。k は動画の中の位置（0〜1） */
  #draw(x, k = null) {
    const cv = this.#els.get(x.id)?.querySelector('canvas');
    if (!cv) return;
    const d = Math.min(2, devicePixelRatio || 1), W = (cv.width = Math.round(150 * d)), H = (cv.height = Math.round(84 * d)), g = cv.getContext('2d'), { m } = x;
    g.fillStyle = '#0c0e0d'; g.fillRect(0, 0, W, H);
    if (x.kind === 'seq') { const { s } = x, c = s.tracks.filter((t) => t.type === 'v').flatMap((t) => t.clips).filter((y) => y.media || y.seq).sort((a, b) => a.f - b.f)[0], q = Math.min(W / s.w, H / s.h); if (c) quickPic(this.A, g, s, c.f + Math.min(c.n - 1, Math.round(s.fps / 2)), (W - s.w * q) / 2, (H - s.h * q) / 2, s.w * q, s.h * q); g.fillStyle = 'rgba(10,12,11,.55)'; g.fillRect(0, H - 17 * d, W, 17 * d); const len = Math.max(1, lengthOf(x.s)); x.s.tracks.filter((t) => t.clips.length).slice(0, 5).forEach((t, i) => { g.fillStyle = t.type === 'a' ? '#3d8f65' : '#5f86b8'; for (const c of t.clips) g.fillRect((c.f / len) * W, H - (15 - i * 3) * d, Math.max(1, (c.n / len) * W - d), 2 * d); }); return; }
    if (!m) return;
    const [t0, t1] = x.a && m.kind !== 'image' ? (x.a.sub ? spanOf(x.a, m) : [0, m.duration]) : [0, 0], at = (v) => t0 + (t1 - t0) * v;
    if (m.kind === 'audio') { if (!m.peaks) return; g.fillStyle = '#3d8f65'; for (let i = 0; i < W; i += 2) { const v = Math.max(0.01, m.peaks.max(0, at(i / W), at((i + 2) / W))); g.fillRect(i, H / 2 - v * H * 0.44, 1.4, v * H * 0.88); } return; }
    const im = m.thumbFor(m.kind === 'video' ? (k === null && x.a?.sub ? t0 : at(k ?? Math.min(0.1, 1 / Math.max(1, m.duration)))) : 0, m.duration / 20);
    if (im) fitDraw(g, im, W, H);
    if (k !== null) { g.fillStyle = '#ff6a5c'; g.fillRect(k * W - d, 0, 2 * d, H); }
  }

  // ---- 選ぶ・動かす ----

  #marks() { for (const [id, el] of this.#els) { const on = this.sel.has(id); el.setAttribute('aria-selected', String(on)); el.classList.toggle('now', id === 'seq:' + this.A.p.cur); } }
  #pick(id, { shift, ctrl }) {
    const ids = this.items.map((x) => x.id);
    if (shift && this.#last && ids.includes(this.#last)) { const [a, b] = [ids.indexOf(this.#last), ids.indexOf(id)].sort((x, y) => x - y); if (!ctrl) this.sel.clear(); for (const x of ids.slice(a, b + 1)) this.sel.add(x); } else if (ctrl) { if (this.sel.has(id)) this.sel.delete(id); else this.sel.add(id); this.#last = id; } else { this.sel = new Set([id]); this.#last = id; }
    this.#marks();
  }
  /** 指で押したとき。いくつも選んでいる途中なら選ぶ・外す、そうでなければ使い方を選んでもらう */
  #tap(x, el) {
    const { A } = this, sound = x.m?.kind === 'audio', put = (how) => () => A.emit('place', this.carryItem([x]).items, how);
    if (x.kind === 'bin') { this.go(x.id); return; }
    this.#pick(x.id, { ctrl: this.many });
    if (this.many) { this.#count(); return; }
    if (x.gone) { A.emit('relink', x.a.media); return; }
    openMenu([x.kind === 'seq' && { text: 'ひらいて編集する', icon: 'nest', run: () => this.open(x) }, sound ? { text: '再生位置に入れる', icon: 'insert', run: put('insert') } : { text: '本編に入れる', icon: 'insert', run: put('insert') }, !sound && { text: '上に重ねる', icon: 'layerUp', run: put('over') }, !sound && { text: '最後につなげる', icon: 'next', run: put('end') }, null, { text: '見る・使う範囲を決める', icon: 'markIn', run: () => A.emit('source', x.kind === 'seq' ? { seq: x.s.id } : { media: x.a.media, asset: x.a.id }) }, { text: 'そのほか', icon: 'menu', sub: () => this.#menu(x) }], el, { title: x.name });
  }
  #many(on) { this.many = on; this.foot.hidden = !on; this.sel.clear(); this.el.classList.toggle('many', on); this.#marks(); this.#count(); }
  #count() { this.foot.firstChild.textContent = this.sel.size ? `${this.sel.size}個` : '使うものを押す'; for (const b of this.foot.querySelectorAll('.btn')) b.disabled = !this.sel.size; }
  #putMany(how) { const { items } = this.carryItem(); this.#many(false); this.A.emit('place', items, how); }
  get picked() { return (this.items || []).filter((x) => this.sel.has(x.id)); }
  /** タイムラインに運べる形。part で映像だけ・音だけ */
  carryItem(l = this.picked) { const items = l.filter((x) => x.kind !== 'bin' && !x.gone).map((x) => { if (x.kind === 'seq') return { seq: x.s.id }; const { a, m } = x, fps = m?.kind === 'video' ? exact(nearestFps(m.fps) || 30) : 30; return { media: a.media, asset: a.id, ...(a.in !== undefined && a.in !== null && m?.kind !== 'image' ? { from: a.in / fps } : {}), ...(a.out !== undefined && a.out !== null && m?.kind !== 'image' ? { to: a.out / fps } : {}) }; }); return { kind: l.length === 1 && l[0].kind === 'seq' ? 'seq' : 'media', items, name: l.length > 1 ? `${l.length}個の素材` : l[0]?.name || '', bin: l.map((x) => x.id) }; }
  #down(e, x) {
    if (e.button) return;
    this.list.focus({ preventScroll: true });
    const ctrl = e.ctrlKey || e.metaKey, was = this.sel.has(x.id);
    if (!was || ctrl || e.shiftKey) this.#pick(x.id, { shift: e.shiftKey, ctrl });
    if (!this.sel.has(x.id)) return;
    const pic = this.#els.get(x.id).querySelector('canvas');
    this.A.carry(e, this.carryItem(), { img: pic && x.kind !== 'bin' ? pic.toDataURL('image/jpeg', 0.6) : null, onend: (moved) => { if (!moved && was && !ctrl && !e.shiftKey) this.#pick(x.id, {}); } });
  }
  /** 何もない所からドラッグして、囲んで選ぶ */
  #band(e) {
    this.list.focus({ preventScroll: true });
    const box = h('div', { class: 'band' }), r = this.list.getBoundingClientRect(), x0 = e.clientX - r.left, y0 = e.clientY - r.top + this.list.scrollTop, keep = e.ctrlKey || e.metaKey || e.shiftKey ? new Set(this.sel) : new Set();
    this.sel = new Set(keep); this.#marks();
    const move = (ev) => { const x = ev.clientX - r.left, y = ev.clientY - r.top + this.list.scrollTop; if (!box.isConnected) { if (Math.hypot(x - x0, y - y0) < 4) return; this.list.append(box); } Object.assign(box.style, { left: Math.min(x, x0) + 'px', top: Math.min(y, y0) + 'px', width: Math.abs(x - x0) + 'px', height: Math.abs(y - y0) + 'px' }); const b = box.getBoundingClientRect(); this.sel = new Set(keep); for (const [id, el] of this.#els) { const q = el.getBoundingClientRect(); if (q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top) this.sel.add(id); } this.#marks(); };
    const up = () => { removeEventListener('pointermove', move); box.remove(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up, { once: true });
  }
  #to(e) { const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-bin]'); if (!el || !this.el.contains(el)) return undefined; return el.dataset.bin || null; }
  #over(e) { const to = this.#to(e); this.#mark(to); return to !== undefined; }
  #mark(id) { for (const el of this.el.querySelectorAll('[data-bin]')) el.classList.toggle('into', id !== undefined && id !== null ? el.dataset.bin === id : id === null && el.dataset.bin === '' && !!this.folder); }
  move(ids, to) {
    const { p } = this.A, inside = (id) => { for (let b = to; b; b = p.bins.find((x) => x.id === b)?.up || null) if (b === id) return true; return false; }, l = ids.filter((id) => !inside(id));
    if (!l.length) return;
    this.A.edit('フォルダーに移す', (s, q) => { for (const id of l) { const a = q.assets.find((x) => x.id === id), b = q.bins.find((x) => x.id === id), z = id.startsWith('seq:') && q.seqs.find((x) => 'seq:' + x.id === id); if (a) a.bin = to; if (b) b.up = to; if (z) z.bin = to; } });
  }
  /** 一覧を選んでいるときに、一覧のほうで受け持つキーか（消す・矢印など。タイムラインには伝えない） */
  owns(e) { const c = e.ctrlKey || e.metaKey; return e.target === this.list && !e.altKey && (c ? e.key.toLowerCase() === 'a' : ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter', 'Delete', 'Backspace', 'F2'].includes(e.key)); }
  #key(e) {
    const k = e.key, l = this.items || [], i = l.findIndex((x) => x.id === this.#last), ctrl = e.ctrlKey || e.metaKey, grid = prefs.binView !== 'list';
    const cols = grid ? Math.max(1, Math.round(this.list.clientWidth / (this.#els.get(l[0]?.id)?.offsetWidth || 120))) : 1, d = { ArrowDown: cols, ArrowUp: -cols, ArrowRight: grid ? 1 : 0, ArrowLeft: grid ? -1 : 0 }[k];
    if (d && !ctrl && !e.altKey) { const x = l[clamp(i < 0 ? 0 : i + d, 0, l.length - 1)]; if (x) { this.#pick(x.id, { shift: e.shiftKey }); this.#last = x.id; this.#els.get(x.id)?.scrollIntoView({ block: 'nearest' }); } } else if (k === 'Enter' && this.picked.length) this.open(this.picked[0]); else if ((k === 'Delete' || k === 'Backspace') && this.picked.length) this.remove(); else if (ctrl && k.toLowerCase() === 'a') { this.sel = new Set(l.map((x) => x.id)); this.#marks(); } else if (k === 'F2' && this.picked.length) this.rename(this.picked[0]); else return;
    e.preventDefault(); e.stopPropagation();
  }

  // ---- 命令 ----

  import() { return pickFiles().then((f) => importTo(this.A, f, { bin: this.folder })); }
  open(x) { const { A } = this; if (x.kind === 'bin') this.go(x.id); else if (x.kind === 'seq') A.store.enter(x.s.id); else if (x.gone) A.emit('relink', x.a.media); else A.emit('source', { media: x.a.media, asset: x.a.id }); }
  newFolder() { const id = uid(); this.A.edit('新しいフォルダー', (s, p) => { p.bins.push({ id, name: 'フォルダー', up: this.folder, at: Date.now() }); }); this.render(); askText({ title: 'フォルダーの名前', value: '', placeholder: '例：旅行1日目', ok: '決める' }).then((v) => v && this.A.edit('フォルダーの名前', (s, p) => { p.bins.find((b) => b.id === id).name = v; })); }
  rename(x) { askText({ title: '名前を変える', value: x.name }).then((v) => v && this.A.edit('名前を変える', (s, p) => { const o = x.kind === 'bin' ? p.bins.find((b) => b.id === x.id) : x.kind === 'seq' ? seqOf(p, x.s.id) : p.assets.find((a) => a.id === x.id); o.name = v; })); }
  #label(color) { const ids = [...this.sel]; this.A.edit('ラベルの色', (s, p) => { for (const id of ids) { const o = p.assets.find((a) => a.id === id) || p.bins.find((b) => b.id === id) || p.seqs.find((q) => 'seq:' + q.id === id); if (o) o.label = color; } }); }
  async remove(l = this.picked) {
    // 一部を登録した素材があれば、片方を消しても、ファイルとタイムラインのクリップは残る
    const { A } = this, gone = new Set(l.filter((x) => x.kind === 'media').map((x) => x.a.id)), left = new Set(A.p.assets.filter((a) => !gone.has(a.id)).map((a) => a.media)), media = new Set(l.filter((x) => x.kind === 'media' && !left.has(x.a.media)).map((x) => x.a.media)), seqs = new Set(l.filter((x) => x.kind === 'seq').map((x) => x.s.id)), bins = new Set(l.filter((x) => x.kind === 'bin').map((x) => x.id));
    if (seqs.size && seqs.size >= A.p.seqs.length) { toast('最後のシーケンスは消せません。'); return; }
    const uses = A.p.seqs.filter((s) => !seqs.has(s.id)).flatMap((s) => s.tracks.flatMap((t) => t.clips)).filter((c) => media.has(c.media) || seqs.has(c.seq)).length;
    if (uses && !(await ask({ title: 'タイムラインで使っています', text: `消すと、タイムラインの${uses}個のクリップも消えます。（元に戻せます）`, ok: '消す', danger: true }))) return;
    if (seqs.has(A.p.cur)) A.store.enter(A.p.seqs.find((s) => !seqs.has(s.id)).id);
    A.edit('素材を消す', (s, p) => {
      p.assets = p.assets.filter((a) => !gone.has(a.id));
      p.seqs = p.seqs.filter((q) => !seqs.has(q.id));
      for (const b of bins) { const up = p.bins.find((x) => x.id === b)?.up || null; for (const o of p.assets) if (o.bin === b) o.bin = up; for (const o of p.seqs) if (o.bin === b) o.bin = up; for (const o of p.bins) if (o.up === b) o.up = up; }
      p.bins = p.bins.filter((b) => !bins.has(b.id));
      if (uses) for (const q of p.seqs) for (const t of q.tracks) t.clips = t.clips.filter((c) => !media.has(c.media) && !seqs.has(c.seq));
    });
    this.sel.clear(); this.render();
  }
  /** id … 素材ファイルか、一覧の1件 */
  reveal(id) { const { A } = this, a = A.p.assets.find((x) => x.id === id) || A.store.assetOf(id); if (!a) return; A.emit('open', 'bin'); this.q = ''; this.find.input.value = ''; this.folder = a.bin || null; this.sel = new Set([a.id]); this.#last = a.id; this.render(); this.#els.get(a.id)?.scrollIntoView({ block: 'center' }); }
  /** 一部を登録した素材の範囲に、かかっているクリップか */
  #within(c, x) { const [a, b] = spanOf(x.a, x.m), u = c.in, v = c.speed ? srcAt(c, c.n / exact(this.A.s.fps)) : u; return Math.min(u, v) < b - 0.02 && Math.max(u, v) > a + 0.02; }
  /** この素材を使っている場所を、いまのシーケンスで選ぶ */
  #uses(x) { const { A } = this, l = A.s.tracks.flatMap((t) => t.clips).filter((c) => (x.a ? c.media === x.a.media && (!x.a.sub || !x.m || this.#within(c, x)) : c.seq === x.s.id)); if (!l.length) { toast('いまのシーケンスでは使っていません。'); return; } A.store.select(l.map((c) => c.id)); A.player.seek(Math.min(...l.map((c) => c.f))); A.tl?.show(A.f); }
  #part(x) { const [from, to] = spanOf(x.a, x.m), { A } = this; askText({ title: '素材の一部を登録', value: A.freeName(x.name.replace(/\.[^.]+$/, '')), ok: '登録' }).then((name) => name && A.addParts([{ media: x.a.media, from, to, name }], { bin: x.a.bin || null })); }
  #seqFrom(l) { const { A } = this, it = this.carryItem(l); A.newSeq({ name: l[0].name.replace(/\.[^.]+$/, '') }); A.edit('新しいシーケンス', (s) => { s.fixed = false; s.bin = this.folder; }); A.put(it.items, { f: 0, seek: false }); }
  #blank() { const { A } = this; return [{ text: '読み込む…', icon: 'plus', run: () => this.import() }, { text: 'ほかの作品から取り込む…', icon: 'folder', run: () => A.run('adopt') }, { text: '新しいフォルダー', icon: 'folder', run: () => this.newFolder() }, { text: '新しいシーケンス…', icon: 'film', run: () => A.run('newSeq') }, null, { text: '並べかえ', sub: SORTS.map(([v, n]) => ({ text: n, check: (prefs.binSort || 'at') === v, run: () => A.store.pref('binSort', v) })) }, { text: prefs.binView === 'list' ? '絵で見る' : '表で見る', run: () => A.store.pref('binView', prefs.binView === 'list' ? 'grid' : 'list') }, null, { text: '使っていない素材を選ぶ', run: () => { this.sel = new Set((this.items || []).filter((x) => x.kind === 'media' && !x.used).map((x) => x.id)); this.#marks(); if (!this.sel.size) toast('使っていない素材はありません。'); } }]; }
  #menu(x) {
    const { A } = this, l = this.picked, many = l.length > 1, it = () => this.carryItem().items, one = (o) => !many && o, usable = l.some((y) => y.kind !== 'bin' && !y.gone);
    return [
      one(x.kind === 'bin' && { text: 'ひらく', run: () => this.go(x.id) }), one(x.kind === 'seq' && { text: 'ひらいて編集', icon: 'film', run: () => this.open(x) }), one(x.kind === 'seq' && { text: 'カメラの束として使う', icon: 'cams', check: !!x.s.multi, run: () => A.edit('カメラの束', (s, p) => { const q = seqOf(p, x.s.id); setMulti(p, q, !q.multi); }) }), l.filter((y) => y.m?.kind === 'video').length > 1 && { text: 'カメラの束を作る（切りかえ編集）…', icon: 'cams', run: () => A.run('multicam') }, one(x.kind !== 'bin' && !x.gone && { text: '素材ビューアーで見る', icon: 'eye', run: () => A.emit('source', x.kind === 'seq' ? { seq: x.s.id } : { media: x.a.media }) }), x.kind !== 'bin' && null,
      ...(usable ? [{ text: '再生位置に差しこむ', icon: 'insert', key: ',', run: () => A.put(it(), { mode: 'insert' }) }, { text: '再生位置に上書きで置く', icon: 'overwrite', key: '.', run: () => A.put(it(), { mode: 'over' }) }, { text: '最後につなげる', run: () => A.put(it(), { mode: 'end' }) }, { text: 'これで新しいシーケンスを作る', run: () => this.#seqFrom(l) }, null] : []),
      one({ text: '名前を変える…', icon: 'edit', key: 'F2', run: () => this.rename(x) }), l.every((y) => y.kind === 'seq') && { text: 'シーケンスを複製', icon: 'dup', run: () => A.dupSeq(l.map((y) => y.s.id)) }, { text: 'ラベルの色', icon: 'tag', sub: LABELS.map(([v, n]) => ({ text: n, color: v || '#555', check: (x.label || '') === v, run: () => this.#label(v) })) }, one(x.a && { text: 'メモ…', run: () => askText({ title: '素材のメモ', value: x.a.note || '', ok: '保存', blank: true }).then((v) => v !== null && A.edit('素材のメモ', (s, p) => { p.assets.find((a) => a.id === x.id).note = v; })) }), { text: 'フォルダーに移す', icon: 'folder', sub: [{ text: 'いちばん上', run: () => this.move([...this.sel], null) }, ...A.p.bins.filter((b) => !this.sel.has(b.id)).map((b) => ({ text: b.name, run: () => this.move([...this.sel], b.id) }))] }, null,
      one(x.a && !x.a.sub && x.m && x.m.kind !== 'image' && (x.a.in ?? x.a.out ?? null) !== null && { text: 'イン〜アウトを、別の素材として登録…', icon: 'subclip', run: () => this.#part(x) }), one(x.a?.sub && A.p.assets.some((a) => a.media === x.a.media && !a.sub) && { text: 'もとの素材を見つける', icon: 'search', run: () => this.reveal(A.store.assetOf(x.a.media).id) }),
      one(x.kind !== 'bin' && { text: '使っている場所を選ぶ', icon: 'target', run: () => this.#uses(x) }), l.some((y) => y.m?.kind === 'video') && { text: l.every((y) => !y.m || y.m.proxy || y.m.kind !== 'video') ? '軽いコピーを消す' : '編集用の軽いコピーを作る', icon: 'speed', run: () => A.emit('auto', 'proxy', { ids: l.filter((y) => y.m?.kind === 'video').map((y) => y.m.id) }) }, one(x.a && { text: 'ファイルを選び直す…', icon: 'link', run: () => A.emit('relink', x.a.media) }), one(x.m && { text: '素材の情報', icon: 'info', run: () => this.info(x) }), null,
      { text: many ? `${l.length}個を消す` : '消す', icon: 'trash', danger: true, key: 'Del', run: () => this.remove() },
    ].filter((y) => y !== false && y !== undefined);
  }
  info(x) {
    const { m, a } = x, d = openDialog([], { title: '素材の情報', className: 'small' }), span = a.sub && spanOf(a, m), rows = [['種類', KIND[m.kind] + (a.sub ? '（一部を登録したもの）' : '')], ['ファイル', m.name], span && ['使う範囲', `${fmtTime(span[0], 2)} 〜 ${fmtTime(span[1], 2)}（${fmtSpan(span[1] - span[0])}）`], ['ファイルの大きさ', fmtBytes(m.blob.size)], m.duration && m.kind !== 'image' && ['長さ', fmtSpan(m.duration)], m.w && ['画面の大きさ', `${m.w}×${m.h}`], m.kind === 'video' && ['1秒のコマ数', String(Math.round(m.fps * 1000) / 1000)], m.info.video && ['映像の形式', m.info.video + (m.info.bps ? `（約${(m.info.bps / 1e6).toFixed(1)}Mbps）` : '')], m.info.audio && ['音の形式', `${m.info.audio}・${m.info.rate}Hz・${m.info.ch === 1 ? 'モノラル' : m.info.ch === 2 ? 'ステレオ' : m.info.ch + 'チャンネル'}`], m.kind === 'video' && ['透明な部分', m.alpha ? 'あり' : 'なし'], m.kind === 'video' && ['軽いコピー', m.proxy ? `あり（${m.proxy.w}×${m.proxy.h}）` : 'なし'], a.note && ['メモ', a.note], m.note && ['注意', m.note]].filter(Boolean);
    d.append(heading('素材の情報', () => d), h('dl', { class: 'facts' }, rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
  }
}
/** 一部を登録した素材の、始まりと終わり（秒） */
const spanOf = (a, m) => { const fps = m.kind === 'video' ? exact(nearestFps(m.fps) || 30) : 30; return [clamp((a.in ?? 0) / fps, 0, m.duration), clamp(a.out === null || a.out === undefined ? m.duration : a.out / fps, 0, m.duration)]; };
const svgBig = (name) => h('span', { class: 'bigi', html: icon(name) });
function fitDraw(g, im, W, H) { const k = Math.min(W / im.width, H / im.height), w = im.width * k, hh = im.height * k; g.drawImage(im, (W - w) / 2, (H - hh) / 2, w, hh); }
