// パネルの並び。つまみで大きさを変え、見出しをドラッグして好きな場所へ移せる。
//
// 並びは木の形で持つ。{ row: [左, 右, …], at: [割合, …] }、{ col: [上, 下, …], at }、{ tabs: [パネルのid, …], on: 見えているもの }

import { icon } from './icons.js';
import { prefs } from './store.js';
import { openMenu } from './ui.js';
import { clamp, h } from './util.js';

const row = (...k) => ({ row: k.map((x) => x[1]), at: k.map((x) => x[0]) }), col = (...k) => ({ col: k.map((x) => x[1]), at: k.map((x) => x[0]) }), tabs = (...ids) => ({ tabs: ids, on: ids[0] });
const TL = { tabs: ['timeline'], on: 'timeline' };
export const WORKS = [
  { id: 'edit', name: '基本', make: () => col([0.56, row([0.27, tabs('bin', 'effects', 'titles', 'caps', 'history')], [0.46, tabs('program', 'source')], [0.27, tabs('props', 'color', 'mixer')])], [0.44, TL]) },
  { id: 'two', name: '2画面', make: () => col([0.53, row([0.5, tabs('source', 'cams', 'props', 'mixer', 'scopes')], [0.5, tabs('program')])], [0.47, row([0.25, tabs('bin', 'effects', 'titles', 'caps', 'marks', 'history')], [0.75, TL])]) },
  { id: 'color', name: 'カラー', make: () => col([0.64, row([0.27, tabs('scopes', 'effects', 'bin')], [0.46, tabs('program', 'source')], [0.27, tabs('color', 'props')])], [0.36, TL]) },
  { id: 'audio', name: '音声', make: () => col([0.56, row([0.4, tabs('mixer', 'effects', 'bin')], [0.33, tabs('program', 'source')], [0.27, tabs('props')])], [0.44, TL]) },
  { id: 'text', name: '文字', make: () => col([0.58, row([0.29, tabs('titles', 'caps', 'bin')], [0.43, tabs('program', 'source')], [0.28, tabs('props')])], [0.42, TL]) },
];
const MIN = { w: 190, h: 120 };

export class Docks {
  #boxes = []; #big = null;
  /** panels … Map(id → { name, icon, el, show, hide }) */
  constructor(A, host, panels) {
    Object.assign(this, { A, host, panels });
    A.docks = this;
    this.use(prefs.work in Object.fromEntries(WORKS.map((w) => [w.id, 1])) ? prefs.work : 'edit');
    host.addEventListener('pointerdown', (e) => { const g = e.target.closest?.('.group'); if (g) this.focus(g); }, true);
  }

  use(id) {
    const w = WORKS.find((x) => x.id === id), kept = prefs.docks[id];
    this.work = id;
    this.tree = kept && this.#sane(kept) ? structuredClone(kept) : this.#only(w.make());
    this.#big = null;
    this.A.store.pref('work', id);
    this.render();
  }
  /** ここにないパネルを並びから外す */
  #only(t) { const walk = (n) => { if (n.tabs) { n.tabs = n.tabs.filter((id) => this.panels.has(id)); if (!n.tabs.includes(n.on)) n.on = n.tabs[0]; return n.tabs.length ? n : null; } const k = n.row || n.col, l = k.map(walk), at = n.at.filter((_, i) => l[i]), sum = at.reduce((a, b) => a + b, 0), kids = l.filter(Boolean); if (kids.length < 2) return kids[0] || null; n[n.row ? 'row' : 'col'] = kids; n.at = at.map((x) => x / sum); return n; }; return walk(t); }
  reset() { delete prefs.docks[this.work]; this.use(this.work); }
  /** 保存してあった並びが壊れていないか */
  #sane(t) { const seen = []; const walk = (n) => { if (!n) return false; if (n.tabs) { seen.push(...n.tabs); return n.tabs.length > 0 && n.tabs.every((id) => this.panels.has(id)); } const k = n.row || n.col; return Array.isArray(k) && k.length > 0 && Array.isArray(n.at) && n.at.length === k.length && k.every(walk); }; return walk(t) && ['timeline', 'program'].every((x) => seen.includes(x)) && new Set(seen).size === seen.length; }
  #keep() { this.A.store.pref('docks', { ...prefs.docks, [this.work]: structuredClone(this.tree) }); }

  #walk(fn, n = this.tree, up = null, i = 0) { if (n.tabs) return fn(n, up, i); for (const [j, k] of (n.row || n.col).entries()) { const r = this.#walk(fn, k, n, j); if (r) return r; } return null; }
  groupOf(id) { return this.#walk((n) => (n.tabs.includes(id) ? n : null)); }
  shown(id) { const g = this.groupOf(id); return !!g && g.on === id && (!this.#big || this.#big === g); }

  /** パネルを見えるようにする。閉じてあれば、似た仲間のいる場所に足す */
  open(id, { quiet = false } = {}) {
    if (!this.panels.has(id)) return;
    let g = this.groupOf(id);
    if (!g) { const mates = { cams: ['bin', 'source'], source: ['program'], scopes: ['bin', 'effects', 'source'], marks: ['bin', 'history'], history: ['bin'], caps: ['titles', 'bin'], titles: ['bin', 'effects'], effects: ['bin'], bin: ['effects'], color: ['props'], mixer: ['props', 'color'], props: ['color'] }[id] || ['props']; g = mates.map((x) => this.groupOf(x)).find(Boolean) || this.#walk((n) => (n.on === 'timeline' ? null : n)); g.tabs.push(id); g.on = id; this.#keep(); if (this.#big && this.#big !== g) this.#big = null; this.render(); } else if (g.on !== id || (this.#big && this.#big !== g)) { g.on = id; if (this.#big && this.#big !== g) this.#big = null; this.#keep(); this.render(); }
    if (!quiet) { const el = this.host.querySelector(`.group[data-has~="${id}"]`); if (el) this.focus(el); }
  }
  close(id) { const g = this.groupOf(id); if (!g || id === 'timeline' || id === 'program') return; this.#pull(id); this.#keep(); this.render(); }
  #pull(id) {
    const g = this.groupOf(id);
    g.tabs = g.tabs.filter((x) => x !== id);
    if (g.on === id) g.on = g.tabs[0];
    if (!g.tabs.length) this.#prune(g);
  }
  /** 空になった場所をなくして、となりに広さを譲る */
  #prune(g) { const fix = (n) => { const k = n.row || n.col; if (!k) return n; for (let i = k.length - 1; i >= 0; i--) { if (k[i] === g) { const w = n.at[i]; k.splice(i, 1); n.at.splice(i, 1); const t = n.at.reduce((a, b) => a + b, 0) || 1; n.at = n.at.map((x) => x + (w * x) / t); } else k[i] = fix(k[i]); } return k.length === 1 ? k[0] : n; }; this.tree = fix(this.tree); }
  max(id) { const g = this.groupOf(id) || this.groupOf('program'); this.#big = this.#big ? null : g; this.render(); }
  get isMax() { return !!this.#big; }

  focus(el) { const id = el.dataset.on; if (this.focused !== el) { this.focused?.classList.remove('focus'); el.classList.add('focus'); this.focused = el; } this.A.focusPanel = id; if (['program', 'source', 'timeline'].includes(id)) this.A.setFocus(id); }

  // ---- 画面を組み立てる ----

  render() {
    const keep = new Map(); // 見ていた位置を覚えておく
    for (const p of this.panels.values()) for (const el of [p.el, ...p.el.querySelectorAll('.scroll')]) if (el.scrollTop) keep.set(el, el.scrollTop);
    const was = new Set(this.#boxes), now = new Set(), focus = this.A.focusPanel;
    this.host.textContent = '';
    this.host.append(this.#big ? this.#group(this.#big, now) : this.#node(this.tree, now));
    this.#boxes = [...now];
    for (const [el, y] of keep) el.scrollTop = y;
    for (const id of was) if (!now.has(id)) this.panels.get(id)?.hide?.();
    for (const id of now) this.panels.get(id)?.show?.();
    const f = this.host.querySelector(`.group[data-has~="${focus}"]`) || this.host.querySelector('.group[data-has~="timeline"]');
    if (f) this.focus(f);
    this.A.emit('layout');
  }
  #node(n, now) {
    if (n.tabs) return this.#group(n, now);
    const dir = n.row ? 'row' : 'col', kids = n.row || n.col, el = h('div', { class: 'split ' + (n.row ? 'across' : 'down') }), cells = kids.map((k, i) => { const c = h('div', { class: 'cell' }, this.#node(k, now)); c.style.flexGrow = n.at[i] * 1000; return c; });
    cells.forEach((c, i) => { if (i) el.append(this.#bar(n, i, dir, cells)); el.append(c); });
    return el;
  }
  #bar(n, i, dir, cells) {
    const el = h('div', { class: 'gut ' + (dir === 'row' ? 'across' : 'down'), role: 'separator', 'aria-orientation': dir === 'row' ? 'vertical' : 'horizontal' });
    el.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('on');
      const k = dir === 'row' ? 'width' : 'height', p0 = dir === 'row' ? e.clientX : e.clientY, a = cells[i - 1].getBoundingClientRect()[k], b = cells[i].getBoundingClientRect()[k], sum = n.at[i - 1] + n.at[i], min = Math.min(MIN[dir === 'row' ? 'w' : 'h'], (a + b) / 2.2);
      const move = (ev) => { const d = (dir === 'row' ? ev.clientX : ev.clientY) - p0, x = clamp(a + d, min, a + b - min); n.at[i - 1] = (sum * x) / (a + b); n.at[i] = sum - n.at[i - 1]; cells[i - 1].style.flexGrow = n.at[i - 1] * 1000; cells[i].style.flexGrow = n.at[i] * 1000; };
      const up = () => { el.removeEventListener('pointermove', move); el.classList.remove('on'); this.#keep(); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up, { once: true });
      el.addEventListener('pointercancel', up, { once: true });
    });
    el.addEventListener('dblclick', () => { const def = WORKS.find((w) => w.id === this.work).make(), same = (def.row || def.col) && n === this.tree ? def.at : null; if (same && same.length === n.at.length) n.at = [...same]; else { const m = (n.at[i - 1] + n.at[i]) / 2; n.at[i - 1] = n.at[i] = m; } this.#keep(); this.render(); });
    return el;
  }
  #group(g, now) {
    const p = this.panels.get(g.on), solo = g.tabs.length === 1 && g.on === 'timeline';
    now.add(g.on);
    const list = h('div', { class: 'tabs', role: 'tablist' }, g.tabs.map((id) => {
      const q = this.panels.get(id), b = h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(id === g.on), 'data-tab': id }, q.name);
      b.addEventListener('pointerdown', (e) => this.#dragTab(e, id, g));
      b.addEventListener('click', () => { if (g.on !== id) { g.on = id; this.#keep(); this.render(); } });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); this.#menu(id, { x: e.clientX, y: e.clientY }); });
      b.addEventListener('dblclick', () => this.max(id));
      return b;
    }));
    const el = h('section', { class: 'group', 'data-on': g.on, 'data-has': g.tabs.join(' '), 'aria-label': p.name }, !solo && h('header', { class: 'bar' }, list, h('button', { type: 'button', class: 'ib mini', 'aria-label': 'パネルのメニュー', 'data-tip': 'パネルのメニュー', html: icon('menu'), onclick: (e) => this.#menu(g.on, e.currentTarget) })), h('div', { class: 'panel', role: 'tabpanel' }, p.el));
    list.addEventListener('wheel', (e) => { if (e.deltaY) { list.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    requestAnimationFrame(() => list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    return el;
  }
  #menu(id, at) {
    const closed = [...this.panels].filter(([k]) => !this.groupOf(k));
    openMenu([{ text: this.isMax ? '元の大きさに戻す' : '大きくする', icon: 'full', key: '`', run: () => this.max(id) }, { text: 'このパネルを閉じる', icon: 'close', on: id !== 'timeline' && id !== 'program', run: () => this.close(id) }, closed.length > 0 && null, ...closed.map(([k, p]) => ({ text: `${p.name}を開く`, icon: p.icon, run: () => this.open(k) })), null, { text: '画面の並びを元に戻す', icon: 'reset', run: () => this.reset() }], at);
  }

  /** 見出しをドラッグして、別の場所へ移す */
  #dragTab(e, id) {
    if (e.button || id === 'timeline') return;
    const x0 = e.clientX, y0 = e.clientY;
    let on = false, spot = null, mark = null, ghost = null;
    const move = (ev) => {
      if (!on) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return; on = true; mark = h('div', { class: 'dockmark' }); ghost = h('div', { class: 'ghost' }, h('span', null, this.panels.get(id).name)); document.body.append(mark, ghost); document.body.classList.add('carrying'); }
      ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
      const el = document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.closest?.('.group')).find((x) => x && this.host.contains(x));
      spot = null;
      mark.hidden = !el;
      if (!el) return;
      const r = el.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width, py = (ev.clientY - r.top) / r.height, tl = el.dataset.on === 'timeline', d = [['left', px], ['right', 1 - px], ['top', py], ['bottom', 1 - py]].sort((a, b) => a[1] - b[1])[0];
      const side = ev.clientY - r.top < 32 && !tl ? 'in' : d[1] < 0.26 || tl ? d[0] : 'in';
      spot = { to: el.dataset.has.split(' ')[0], side };
      const q = { in: [0, 0, 1, 1], left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5] }[side];
      Object.assign(mark.style, { left: r.left + q[0] * r.width + 'px', top: r.top + q[1] * r.height + 'px', width: q[2] * r.width + 'px', height: q[3] * r.height + 'px' });
    };
    const up = (ev) => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); mark?.remove(); ghost?.remove(); document.body.classList.remove('carrying'); if (on && spot && ev.type === 'pointerup') this.#drop(id, spot); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  #drop(id, { to, side }) {
    const g = this.groupOf(to);
    if (!g || (g.tabs.length === 1 && g.tabs[0] === id)) return;
    if (side === 'in') { if (g.tabs.includes(id)) { g.tabs = [...g.tabs.filter((x) => x !== id), id]; g.on = id; } else { this.#pull(id); g.tabs.push(id); g.on = id; } } else {
      this.#pull(id);
      const box = { tabs: [id], on: id }, dir = side === 'left' || side === 'right' ? 'row' : 'col', first = side === 'left' || side === 'top', put = (n) => { const k = n.row || n.col; if (!k) return n === g ? { [dir]: first ? [box, n] : [n, box], at: [0.5, 0.5] } : n; const i = k.indexOf(g); if (i >= 0 && n[dir]) { const w = n.at[i] / 2; k.splice(first ? i : i + 1, 0, box); n.at.splice(i, 1, w, w); return n; } for (let j = 0; j < k.length; j++) k[j] = put(k[j]); return n; };
      this.tree = put(this.tree);
    }
    this.#keep();
    this.render();
  }
}
