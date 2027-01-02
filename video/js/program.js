// できあがりを見る窓。クリップをつかんで動かす・拡大する・回す・切り抜く・マスクを描く・文字を打つ、を画面の上で直接行う。

import { isAnimated, setKey, setValue, valueAt } from './anim.js';
import { CutView } from './cutview.js';
import { fontCss, loadFont } from './fonts.js';
import { fxOf } from './fx.js';
import { showKey } from './keys.js';
import { isVisual, lengthOf, seqOf } from './model.js';
import { Monitor } from './monitor.js';
import * as O from './ops.js';
import { apply, baseOf, captionsAt, fitted, frameOf, invert, matrixOf, sceneAt, stateAt } from './scene.js';
import { prefs } from './store.js';
import { graphemes, layout, shiftRuns } from './text.js';
import { iconBtn, toast } from './ui.js';
import { clamp, h, rafOnce, uid } from './util.js';

const rotCur = (a) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' fill='none' stroke-linecap='round'><g transform='rotate(${Math.round(a)} 12 12)'><path d='M5 15A9 9 0 0115 5M5 15l-1-4M5 15l4-1M15 5l-4-1M15 5l-1 4' stroke='#000' stroke-width='4'/><path d='M5 15A9 9 0 0115 5M5 15l-1-4M5 15l4-1M15 5l-4-1M15 5l-1 4' stroke='#fff' stroke-width='1.7'/></g></svg>`)}") 12 12, grab`;
const sizeCur = (deg) => ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round(deg / 45) % 4) + 4) % 4];

export class Program extends Monitor {
  /** 画面の上で直しているもの。null（ふつう） / { crop } / { mask, fx } / { draw: マスクを描く } / { fx: 点を動かすエフェクト } */
  mode = null; typing = null; #drag = null; #lines = []; #hover = null; #fingers = new Map(); #pinch = null;
  /** 指で使う画面では、つまみを大きくして、つかめる範囲をさらに広げる */
  touch = matchMedia('(pointer: coarse)').matches;

  constructor(A) {
    super(A, 'program', A.player);
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'ov');
    this.pen = h('textarea', { class: 'ov-text', hidden: true, spellcheck: false, 'aria-label': '文字を入力', autocapitalize: 'off' });
    this.stage.append(this.svg, this.pen);
    this.cutView = new CutView(A, this.view);
    this.paint = rafOnce(() => this.#paint());
    this.onfit = () => { this.paint(); this.#placePen(); };
    const c = (id, ic, label, cls = '') => iconBtn(ic, label, () => A.run(id), { class: cls, 'data-cmd': id, 'data-hint': id, 'data-key': showKey(A.keys?.keysOf(id)[0]) });
    this.qual = this.quality();
    this.bar.append(h('div', { class: 'mon-l' }, this.time, this.zoomB), h('div', { class: 'mon-c' }, c('marker', 'marker', 'マーカーを追加', 'w3'), c('in', 'markIn', 'インをマーク', 'w2'), c('out', 'markOut', 'アウトをマーク', 'w2'), c('goIn', 'goIn', 'インへ移動', 'w3'), c('prevE', 'prevE', '前の切れ目へ', 'w1'), c('prev', 'prevF', '1コマ戻る'), this.play, c('next', 'nextF', '1コマ進む'), c('nextE', 'nextE', '次の切れ目へ', 'w1'), c('goOut', 'goOut', 'アウトへ移動', 'w3'), c('lift', 'lift', 'リフト（範囲を消す）', 'w3'), c('extract', 'extract', '抽出（範囲を消して詰める）', 'w3'), c('still', 'camera', 'いまの画面を画像で保存', 'w2'), c('loop', 'loop', 'くり返し再生', 'w3'), c('safe', 'safe', 'セーフマージン', 'w3')), h('div', { class: 'mon-r' }, this.qual, iconBtn('full', '全画面', () => this.full(), { class: 'w2' }), this.total));
    const { store, player } = A;
    store.on('change', () => { this.#check(); this.fit(); this.sync(); this.paint(); this.#placePen(); });
    store.on('select', () => { if (this.mode && !store.sel.has(this.mode.id)) this.setMode(null); if (this.typing && !store.sel.has(this.typing)) this.stopTyping(); this.paint(); });
    store.on('media', () => this.paint());
    store.on('load', () => { this.setMode(null); this.stopTyping(true); this.fit(); this.sync(); });
    store.on('prefs', () => { this.qual.sync(); this.paint(); this.sync(); });
    player.on('time', () => { if (!player.playing) this.paint(); });
    player.on('state', () => { if (player.playing && this.typing) this.stopTyping(); this.paint(); });
    A.on('tool', (t) => { this.view.dataset.tool = t; if (this.mode?.draw && t !== 'p') this.setMode(null); });
    A.on('typing', (id) => { if (!A.phone) this.startTyping(id); });
    this.view.addEventListener('pointerdown', (e) => this.#down(e));
    this.view.addEventListener('pointermove', (e) => this.#move(e));
    for (const t of ['pointerup', 'pointercancel']) this.view.addEventListener(t, (e) => this.#up(e));
    this.view.addEventListener('pointerleave', () => { if (this.#hover) { this.#hover = null; this.paint(); } });
    this.view.addEventListener('dblclick', (e) => this.#double(e));
    this.view.addEventListener('contextmenu', (e) => { e.preventDefault(); const c = this.#hit(this.at(e)); if (c) { if (!A.sel.has(c.id)) store.select(c.id); A.menu('clip', e); } });
    this.#typingEvents();
    A.targets.push({ el: this.view, accept: (it) => it.kind !== 'afx' && it.kind !== 'atrans' && it.kind !== 'trans', over: () => { this.view.classList.add('drop'); return true; }, leave: () => this.view.classList.remove('drop'), drop: (e, it) => {
      this.view.classList.remove('drop');
      if (['fx', 'look', 'style', 'own'].includes(it.kind)) { const c = this.#hit(this.at(e)) || store.main; if (c) A.apply(it, c); else toast('クリップがある場所に落としてください。'); return; }
      if (it.kind === 'media' || it.kind === 'seq') { if (!lengthOf(A.s)) A.put(it.items, { mode: 'end' }); else this.#dropOver(it, this.at(e)); return; }
      const [x, y] = this.at(e), made = A.making(it), one = made.length === 1 && it.kind !== 'color' && it.kind !== 'adjust';
      A.over(one ? [{ ...made[0], x: x / A.s.w - 0.5, y: y / A.s.h - 0.5 }] : made, { label: `${it.name}を追加` });
    } });
  }
  /** プレビューに落とした素材は、再生位置に重ねる（写真や2本目の動画は小窓として置く） */
  #dropOver(it, [x, y]) { const { A } = this, clips = A.making(it); if (!clips.length) return; for (const c of clips) if (isVisual(c) && c.kind !== 'seq') { const s = A.s, size = this.sizeOf(c); if (size) { c.sx = c.sy = 45; c.x = clamp(x / s.w - 0.5, -0.4, 0.4); c.y = clamp(y / s.h - 0.5, -0.4, 0.4); } } A.over(clips, { label: '素材を重ねる' }); }

  get seq() { return this.A.s; }
  jump(d) { this.A.jump(d); }
  mark(side, f) { this.A.mark(side, f ?? (side === 'out' ? this.f + (this.f < this.len ? 1 : 0) : this.f)); }
  clear() { this.A.clearMarks(); }
  sync() { super.sync(); for (const b of this.bar.querySelectorAll('[data-cmd=loop],[data-cmd=safe]')) b.setAttribute('aria-pressed', String(b.dataset.cmd === 'loop' ? prefs.loop : prefs.safe)); }

  // ---- 座標 ----

  /** 画面の上の位置を、シーケンスの画素にする */
  at(e) { const r = this.stage.getBoundingClientRect(); return [(e.clientX - r.left) / this.k, (e.clientY - r.top) / this.k]; }
  sizeOf(c) { if (c.media) { const m = this.A.store.medias.get(c.media); return m ? { w: m.w, h: m.h } : null; } if (c.kind === 'seq') return seqOf(this.A.p, c.seq); return null; }
  /** クリップの、いまの姿と置き場所 */
  geo(c, f = this.A.player.shown) { const { s } = this.A, st = stateAt(c, clamp(f, c.f, O.endOf(c) - 1)), size = this.sizeOf(c); if (c.media && !size) return null; const box = fitted(s, st, size), m = matrixOf(s, st, box); return { c, st, box, m, p: (u, v) => apply(m, (u - 0.5) * box.w, (v - 0.5) * box.h), uv: (x, y) => { const q = apply(invert(m), x, y); return [q[0] / box.w + 0.5, q[1] / box.h + 0.5]; } }; }
  /** その位置にあるクリップ（手前から） */
  #hit([x, y], skip = null) {
    const { s, player } = this.A;
    for (const e of sceneAt(s, player.shown).reverse()) for (const c of [e.c, e.b, e.a]) {
      if (!c || c.kind === 'adjust' || c === skip) continue;
      if (O.find(s, c.id)?.t.lock) continue;
      const g = this.geo(c);
      if (!g) continue;
      const [u, v] = g.uv(x, y), q = g.st.crop, pad = c.kind === 'text' || c.kind === 'shape' ? 6 / this.k : 0;
      if (u >= q.l / 100 - pad / g.box.w && u <= 1 - q.r / 100 + pad / g.box.w && v >= q.t / 100 - pad / g.box.h && v <= 1 - q.b / 100 + pad / g.box.h) return c;
    }
    return null;
  }
  live(c) { const f = this.A.player.shown; return c.f <= f && f < O.endOf(c); }

  // ---- 何を直しているか ----

  setMode(m) { const a = JSON.stringify(this.mode), b = JSON.stringify(m); this.mode = m; if (a !== b) { if (a && JSON.parse(a)?.draw && !m) { if (this.A.tool === 'p') this.A.setTool('v'); } this.A.emit('mode', m); } this.paint(); }
  #check() { const m = this.mode; if (!m) return; const c = O.find(this.A.s, m.id)?.c, holder = m.fx ? c?.fx?.find((e) => e.id === m.fx) : c; if (!holder || (m.mask && !(m.fx ? holder.mask : holder.masks)?.some((x) => x.id === m.mask))) this.setMode(null); }
  escape() { if (this.typing) { this.stopTyping(); return true; } if (this.mode) { this.setMode(null); return true; } return false; }
  #masks(c) { const m = this.mode; return (m.fx ? c.fx.find((e) => e.id === m.fx)?.mask : c.masks) || []; }
  #maskPath() { const m = this.mode; return m.fx ? `fx.${m.fx}.mask.${m.mask}` : `masks.${m.mask}`; }

  // ---- 枠とつまみを描く ----

  #paint() {
    const { A } = this, { s, player } = A;
    if (!s) return;
    const W = s.w * this.k, H = s.h * this.k, out = [], k = this.k, P = ([x, y]) => `${(x * k).toFixed(1)},${(y * k).toFixed(1)}`;
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.style.width = W + 'px'; this.svg.style.height = H + 'px';
    if (prefs.guides) out.push(`<path class="g" d="M${W / 3} 0V${H}M${(W * 2) / 3} 0V${H}M0 ${H / 3}H${W}M0 ${(H * 2) / 3}H${W}"/>`);
    if (prefs.safe) out.push(`<rect class="g" x="${W * 0.05}" y="${H * 0.05}" width="${W * 0.9}" height="${H * 0.9}"/><rect class="g" x="${W * 0.1}" y="${H * 0.1}" width="${W * 0.8}" height="${H * 0.8}"/><path class="g" d="M${W / 2 - 9} ${H / 2}h18M${W / 2} ${H / 2 - 9}v18"/>`);
    for (const [x, y] of this.#lines) out.push(x !== null ? `<path class="snap" d="M${x * k} 0V${H}"/>` : `<path class="snap" d="M0 ${y * k}H${W}"/>`);
    if (!player.playing) {
      const sel = A.store.clips.filter((c) => isVisual(c) && c.kind !== 'adjust' && this.live(c)), main = sel.find((c) => c === A.store.main) || sel[0];
      if (this.#hover && !A.sel.has(this.#hover.id) && this.live(this.#hover) && !this.#drag) { const g = this.geo(this.#hover); if (g) out.push(`<polygon class="hov" points="${[[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => P(g.p(u, v))).join(' ')}"/>`); }
      for (const c of sel) { const g = this.geo(c); if (!g) continue; if (c !== main || this.typing) out.push(`<polygon class="box" points="${[[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => P(g.p(u, v))).join(' ')}"/>`); }
      const g = main && !this.typing && this.geo(main);
      if (g) { const m = this.mode; if (m?.crop) this.#paintCrop(out, g, P); else if (m?.draw || m?.mask) this.#paintMask(out, g, P); else { this.#paintPath(out, main, P); this.#paintBox(out, g, P); if (m?.fx) this.#paintPts(out, g, P, m); } } else if (main === undefined && this.mode?.mask) { const c = A.store.main; if (c?.kind === 'adjust' && this.live(c)) { const q = this.geo(c); this.#paintMask(out, q, P); } }
    }
    this.svg.innerHTML = out.join('');
  }
  #ang(g) { return (Math.atan2(g.m[1], g.m[0]) * 180) / Math.PI; }
  #paintBox(out, g, P) {
    const q = g.st.crop, a = [q.l / 100, q.t / 100, 1 - q.r / 100, 1 - q.b / 100], c = [[a[0], a[1]], [a[2], a[1]], [a[2], a[3]], [a[0], a[3]]], deg = this.#ang(g), pt = (u, v) => P(g.p(u, v)).split(',').map(Number), n = ['nw', 'ne', 'se', 'sw'], mid = [['n', 0, 1], ['e', 1, 2], ['s', 2, 3], ['w', 3, 0]];
    out.push(`<polygon class="box main" points="${c.map(([u, v]) => P(g.p(u, v))).join(' ')}"/>`);
    const ps = c.map(([u, v]) => pt(u, v)), small = Math.min(Math.hypot(ps[1][0] - ps[0][0], ps[1][1] - ps[0][1]), Math.hypot(ps[3][0] - ps[0][0], ps[3][1] - ps[0][1])) < 46;
    if (this.touch) {
      const low = ps[2][1] + ps[3][1] > ps[0][1] + ps[1][1] ? [2, 3] : [0, 1], bx = (ps[low[0]][0] + ps[low[1]][0]) / 2, by = (ps[low[0]][1] + ps[low[1]][1]) / 2, cx = (ps[0][0] + ps[2][0]) / 2, cy = (ps[0][1] + ps[2][1]) / 2, L = Math.hypot(bx - cx, by - cy) || 1, H = this.A.s.h * this.k, far = by + 34 > H + 20 ? -34 : 34, rx = bx + ((bx - cx) / L) * far, ry = by + ((by - cy) / L) * far;
      if (g.c.kind !== 'text' && !small) for (const [id, i, j] of mid) { const x = (ps[i][0] + ps[j][0]) / 2, y = (ps[i][1] + ps[j][1]) / 2, up = id === 'n' || id === 's'; out.push(`<g data-h="${id}"><circle class="void" cx="${x}" cy="${y}" r="17"/><rect class="hd" x="${x - (up ? 10 : 3)}" y="${y - (up ? 3 : 10)}" width="${up ? 20 : 6}" height="${up ? 6 : 20}" rx="3" transform="rotate(${deg} ${x} ${y})"/></g>`); }
      // 小さい枠では、見えないつかみ所を外へずらす
      const off = clamp(22 - Math.min(Math.hypot(ps[1][0] - ps[0][0], ps[1][1] - ps[0][1]), Math.hypot(ps[3][0] - ps[0][0], ps[3][1] - ps[0][1])) / 4, 0, 14);
      ps.forEach(([x, y], i) => out.push(`<g data-h="${n[i]}"><circle class="void" cx="${x + Math.sign(x - cx) * off * 0.7}" cy="${y + Math.sign(y - cy) * off * 0.7}" r="22"/><circle class="hd" cx="${x}" cy="${y}" r="8"/></g>`));
      out.push(`<g data-h="rot"><circle class="void" cx="${rx}" cy="${ry}" r="23"/><circle class="hd" cx="${rx}" cy="${ry}" r="12"/><path class="turn" d="M${rx - 5} ${ry + 2.5}a5.6 5.6 0 1 1 3 2.6M${rx - 5.6} ${ry - 1.5}v4.4h4.4"/></g>`);
      return;
    }
    ps.forEach(([x, y], i) => out.push(`<circle class="rot" data-h="rot" cx="${x}" cy="${y}" r="17" style="cursor:${rotCur(deg + i * 90).replace(/"/g, "'")}"/>`));
    if (g.c.kind !== 'text' && !small) for (const [id, i, j] of mid) { const x = (ps[i][0] + ps[j][0]) / 2, y = (ps[i][1] + ps[j][1]) / 2; out.push(`<rect class="hd" data-h="${id}" x="${x - 4.5}" y="${y - 4.5}" width="9" height="9" rx="2" transform="rotate(${deg} ${x} ${y})" style="cursor:${sizeCur(deg + (id === 'n' || id === 's' ? 90 : 0))}"/>`); }
    ps.forEach(([x, y], i) => out.push(`<circle class="hd" data-h="${n[i]}" cx="${x}" cy="${y}" r="5.5" style="cursor:${sizeCur(deg + (i % 2 ? 135 : 45))}"/>`));
    const [ax, ay] = P([this.A.s.w * (0.5 + g.st.x), this.A.s.h * (0.5 + g.st.y)]).split(',').map(Number);
    out.push(`<g class="anc" data-h="anchor"><circle cx="${ax}" cy="${ay}" r="9" class="void"/><path d="M${ax - 7} ${ay}h14M${ax} ${ay - 7}v14"/><circle cx="${ax}" cy="${ay}" r="4"/></g>`);
  }
  #paintCrop(out, g, P) {
    const q = g.st.crop, a = [q.l / 100, q.t / 100, 1 - q.r / 100, 1 - q.b / 100], c = [[a[0], a[1]], [a[2], a[1]], [a[2], a[3]], [a[0], a[3]]], full = [[0, 0], [1, 0], [1, 1], [0, 1]], deg = this.#ang(g), ps = c.map(([u, v]) => P(g.p(u, v)).split(',').map(Number));
    out.push(`<path class="shade" fill-rule="evenodd" d="M${full.map(([u, v]) => P(g.p(u, v))).join('L')}ZM${ps.map((p) => p.join(',')).join('L')}Z"/><polygon class="cropbox" points="${ps.map((p) => p.join(',')).join(' ')}"/>`);
    for (const t of [1 / 3, 2 / 3]) { const L = (i, j, u) => [ps[i][0] + (ps[j][0] - ps[i][0]) * u, ps[i][1] + (ps[j][1] - ps[i][1]) * u].join(','); out.push(`<path class="g" d="M${L(0, 1, t)}L${L(3, 2, t)}M${L(0, 3, t)}L${L(1, 2, t)}"/>`); }
    ['ct', 'cr', 'cb', 'cl'].forEach((id, i) => { const A2 = ps[i], B = ps[(i + 1) % 4]; out.push(`<path class="crop-e" data-h="${id}" d="M${A2.join(',')}L${B.join(',')}" style="cursor:${sizeCur(deg + (i % 2 ? 0 : 90))}"/>`); });
    if (this.touch) { ['ctl', 'ctr', 'cbr', 'cbl'].forEach((id, i) => { const [x, y] = ps[i], a = ps[(i + 1) % 4], b = ps[(i + 3) % 4], arm = (q) => { const l = Math.hypot(q[0] - x, q[1] - y) || 1, r = Math.min(20, l / 2); return `${x + ((q[0] - x) / l) * r},${y + ((q[1] - y) / l) * r}`; }; out.push(`<g data-h="${id}"><circle class="void" cx="${x}" cy="${y}" r="24"/><path class="crop-a" d="M${arm(a)}L${x},${y}L${arm(b)}"/></g>`); }); return; }
    ['ctl', 'ctr', 'cbr', 'cbl'].forEach((id, i) => out.push(`<rect class="crop-c" data-h="${id}" x="${ps[i][0] - 6}" y="${ps[i][1] - 6}" width="12" height="12" transform="rotate(${deg} ${ps[i][0]} ${ps[i][1]})" style="cursor:${sizeCur(deg + (i % 2 ? 135 : 45))}"/>`));
  }
  #paintMask(out, g, P) {
    const m = this.mode, list = this.#masks(g.st), cur = list.find((x) => x.id === m.mask), line = (q) => {
      if (q.shape === 'path') { const a = q.pts || []; if (!a.length) return ''; const d = a.map((p, i) => { if (!i) return `M${P(g.p(p.x, p.y))}`; const b = a[i - 1]; return `C${P(g.p(b.x + (b.ox || 0), b.y + (b.oy || 0)))} ${P(g.p(p.x + (p.ix || 0), p.y + (p.iy || 0)))} ${P(g.p(p.x, p.y))}`; }).join(''); const x = a.at(-1), y = a[0]; return d + (m.draw ? '' : `C${P(g.p(x.x + (x.ox || 0), x.y + (x.oy || 0)))} ${P(g.p(y.x + (y.ix || 0), y.y + (y.iy || 0)))} ${P(g.p(y.x, y.y))}Z`); }
      const pts = []; const n = q.shape === 'rect' ? 4 : 48; for (let i = 0; i < n; i++) { const [x, y] = n === 4 ? [[-1, -1], [1, -1], [1, 1], [-1, 1]][i] : [Math.cos((i / n) * 6.2832), Math.sin((i / n) * 6.2832)]; pts.push(P(g.p(...this.#maskUV(g, q, x, y)))); } return `M${pts.join('L')}Z`;
    };
    for (const q of list) if (q.on !== false) out.push(`<path class="mask${q.id === m.mask ? ' cur' : ''}" ${q.id === m.mask ? 'data-h="mmove"' : `data-h="mpick" data-i="${q.id}"`} d="${line(q)}"/>`);
    if (!cur) return;
    if (cur.shape === 'path') {
      (cur.pts || []).forEach((p, i) => {
        const [x, y] = P(g.p(p.x, p.y)).split(',');
        for (const [a, b, id] of [[p.ix, p.iy, 'mi'], [p.ox, p.oy, 'mo']]) if (a || b) { const [hx, hy] = P(g.p(p.x + a, p.y + b)).split(','); out.push(`<path class="tan" d="M${x},${y}L${hx},${hy}"/><circle class="hd mini" data-h="${id}" data-i="${i}" cx="${hx}" cy="${hy}" r="3.5"/>`); }
        out.push(this.touch ? `<g data-h="mp" data-i="${i}"><circle class="void" cx="${x}" cy="${y}" r="20"/><circle class="hd" cx="${x}" cy="${y}" r="7"/></g>` : `<rect class="hd" data-h="mp" data-i="${i}" x="${x - 4.5}" y="${y - 4.5}" width="9" height="9"/>`);
      });
      return;
    }
    const deg = this.#ang(g) + (cur.rot || 0);
    [['mnw', -1, -1, 45], ['mne', 1, -1, 135], ['mse', 1, 1, 45], ['msw', -1, 1, 135], ['mn', 0, -1, 90], ['me', 1, 0, 0], ['ms', 0, 1, 90], ['mw', -1, 0, 0]].forEach(([id, x, y, a]) => { const q = P(g.p(...this.#maskUV(g, cur, x, y))).split(','); out.push(this.touch ? `<g data-h="${id}"><circle class="void" cx="${q[0]}" cy="${q[1]}" r="20"/><circle class="hd" cx="${q[0]}" cy="${q[1]}" r="6.5"/></g>` : `<rect class="hd" data-h="${id}" x="${q[0] - 4.5}" y="${q[1] - 4.5}" width="9" height="9" rx="2" style="cursor:${sizeCur(deg + a)}"/>`); });
    const top = P(g.p(...this.#maskUV(g, cur, 0, -1))).split(',').map(Number), mid = P(g.p(cur.x, cur.y)).split(',').map(Number), d = Math.hypot(top[0] - mid[0], top[1] - mid[1]) || 1, r = [top[0] + ((top[0] - mid[0]) / d) * (this.touch ? 38 : 26), top[1] + ((top[1] - mid[1]) / d) * (this.touch ? 38 : 26)];
    out.push(`<path class="tan" d="M${top}L${r}"/>${this.touch ? `<circle class="void" data-h="mrot" cx="${r[0]}" cy="${r[1]}" r="21"/>` : ''}<circle class="hd" data-h="mrot" cx="${r[0]}" cy="${r[1]}" r="${this.touch ? 8 : 5.5}" style="cursor:${rotCur(deg + 45).replace(/"/g, "'")}"/>`);
  }
  /** マスクの中の位置（-1〜1）を、クリップの割合の座標にする */
  #maskUV(g, q, x, y) { const a = ((q.rot || 0) * Math.PI) / 180, px = (x * q.w * g.box.w) / 2, py = (y * q.h * g.box.h) / 2; return [q.x + (px * Math.cos(a) - py * Math.sin(a)) / g.box.w, q.y + (px * Math.sin(a) + py * Math.cos(a)) / g.box.h]; }
  #paintPts(out, g, P, m) { const e = g.st.fx?.find((x) => x.id === m.fx), def = e && fxOf(e.type); for (const q of def?.p || []) { if (q.type !== 'pt') continue; const v = e.p[q.k] ?? q.def, [x, y] = P(g.p(v[0] / 100, v[1] / 100)).split(',').map(Number); out.push(`<g class="pt" data-h="pt" data-i="${q.k}"><circle cx="${x}" cy="${y}" r="${this.touch ? 24 : 11}" class="void"/><circle cx="${x}" cy="${y}" r="7"/><path d="M${x - 11} ${y}h22M${x} ${y - 11}v22"/><text x="${x + 13}" y="${y - 8}">${q.name}</text></g>`); } }
  /** 位置を動かしているときの通り道 */
  #paintPath(out, c, P) {
    if (!isAnimated(c, 'x') && !isAnimated(c, 'y')) return;
    const { s } = this.A, at = (t) => [s.w * (0.5 + valueAt(c, 'x', t)), s.h * (0.5 + valueAt(c, 'y', t))], ts = [...new Set([...(c.k.x || []), ...(c.k.y || [])].map((k) => k.t))].sort((a, b) => a - b), step = Math.max(1, Math.round((ts.at(-1) - ts[0]) / 120)), d = [];
    for (let t = ts[0]; t < ts.at(-1); t += step) d.push(P(at(t)));
    d.push(P(at(ts.at(-1))));
    out.push(`<path class="way" d="M${d.join('L')}"/>`);
    const now = this.A.local(c, this.A.player.shown), [nx, ny] = P(at(now)).split(',').map(Number), big = this.touch;
    for (const t of ts) {
      const [x, y] = P(at(t)).split(',').map(Number), q = big ? 5.5 : 4, mark = `<rect class="key${t === now ? ' on' : ''}" x="${x - q}" y="${y - q}" width="${q * 2}" height="${q * 2}" transform="rotate(45 ${x} ${y})"/>`;
      // いまの位置に重なっている印は、つかめないようにする（別の時刻の位置を、知らずに変えてしまうため）
      out.push(Math.hypot(x - nx, y - ny) < (big ? 18 : 9) ? mark : `<g data-h="way" data-i="${t}"><circle class="void" cx="${x}" cy="${y}" r="${big ? 18 : 8}"/>${mark}</g>`);
    }
  }

  // ---- つかむ ----

  #down(e) {
    const { A } = this, { store } = A;
    if (e.pointerType === 'touch') { this.#fingers.set(e.pointerId, e); if (this.#pinch || (this.#fingers.size === 2 && this.#startPinch())) return; }
    if (e.button || !A.s || e.target === this.pen || this.#drag) return;
    if (A.tool === 'h') return;
    if (A.player.playing) { if (!e.target.dataset?.h) A.player.pause(); }
    if (this.typing) { this.stopTyping(); }
    const el = e.target.closest?.('[data-h]'), p = this.at(e), what = el?.dataset.h;
    const start = (o) => { this.view.setPointerCapture(e.pointerId); this.#drag = { id: e.pointerId, p, e0: e, moved: false, ...o }; };
    if (A.tool === 'z') { const z = this.k * (devicePixelRatio || 1); this.setZoom(clamp(z * (e.altKey ? 1 / 1.5 : 1.5), 0.05, 8)); return; }
    if (A.tool === 't' && !what) { const hit = this.#hit(p); if (hit?.kind === 'text') { store.select(hit.id); this.startTyping(hit.id); return; } start({ step: (q) => { this.#box = [p, q]; }, end: () => this.#newText(p, this.#box?.[1]), click: () => this.#newText(p) }); return; }
    if (this.mode?.draw) { this.#drawPoint(e, p, el, start); return; }
    if (A.tool === 'p' && !what && !this.mode) { this.#drawShape(e, p, start); return; }
    if (what) { const c = store.clips.find((x) => x === store.main && isVisual(x)) || store.clips.find((x) => isVisual(x) && this.live(x)); const g = c && this.geo(c); if (g && !(e.pointerType === 'touch' && !this.mode && /^[nsew]{1,2}$/.test(what) && this.#core(g, p)) && this.#grab(what, el, g, p, e, start)) return; }
    const c = this.#hit(p), cur = store.clips.find((x) => isVisual(x) && this.live(x) && this.geo(x) && this.#inside(x, p));
    if (this.mode?.mask || this.mode?.crop) { if (!c) this.setMode(null); return; }
    // 選んでいるものの上なら、それを動かす（手前に別のものがあっても）
    if (cur && !e.shiftKey && (!c || c === cur || cur.kind !== 'video')) { start({ click: () => { if (c && c !== cur) store.select(c.id); }, ...this.#mover(p) }); return; }
    if (!c) { start({ click: () => store.select([]), step: () => {} }); return; }
    // 指では、時間を送るつもりで映像を動かしてしまわないよう、まず選ぶだけにする（文字や図形はすぐ動かせる）
    if (this.touch && e.pointerType === 'touch' && !A.sel.has(c.id) && !['text', 'shape'].includes(c.kind)) { start({ click: () => store.select(c.id, { toggle: !!A.multi }), step: () => {} }); return; }
    if (e.shiftKey || A.multi) store.select(c.id, { toggle: true }); else if (!A.sel.has(c.id)) store.select(c.id);
    start(this.#mover(p));
  }

  /** 枠の内側か。枠が小さくて角のつまみが重なっていても、まん中を押したら「動かす」にする */
  #core(g, [x, y]) {
    const q = g.st.crop, [u, v] = g.uv(x, y), len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]) * this.k, W = len(g.p(q.l / 100, 0.5), g.p(1 - q.r / 100, 0.5)), H = len(g.p(0.5, q.t / 100), g.p(0.5, 1 - q.b / 100)), w = len(g.p(0, 0.5), g.p(1, 0.5)), t = len(g.p(0.5, 0), g.p(0.5, 1));
    return Math.min(u - q.l / 100, 1 - q.r / 100 - u) * w > Math.min(22, W * 0.25) && Math.min(v - q.t / 100, 1 - q.b / 100 - v) * t > Math.min(22, H * 0.25);
  }
  /** 2本の指で、選んでいるもの（なければ指の下のもの）を、動かす・拡大する・回す */
  #startPinch() {
    const { A } = this, { store, s } = A;
    if (!s || this.typing || this.mode?.draw || this.mode?.crop) return false;
    const [a, b] = [...this.#fingers.values()], mid = this.at({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
    this.#drag?.stop?.(); this.#drag = null; this.#lines = [];
    if (A.player.playing) A.player.pause();
    let c = store.clips.find((x) => isVisual(x) && x.kind !== 'adjust' && this.live(x));
    if (!c) { c = this.#hit(mid); if (!c) return false; store.select(c.id); }
    const g = this.geo(c), mask = this.mode?.mask ? this.#masks(g?.st || c).find((x) => x.id === this.mode.mask && x.shape !== 'path') : null;
    if (!g) return false;
    this.#pinch = { g, mask, path: mask && this.#maskPath(), mid, d: Math.max(24, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), a: Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX), turn: 0, was: 0, on: false, w: null };
    return true;
  }
  #doPinch() {
    const P = this.#pinch, { A } = this, { s, store } = A, [a, b] = [...this.#fingers.values()];
    if (!b || P.w === undefined) return;
    const mid = this.at({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }), { c, st } = P.g, round = (v, q) => Math.round(v * q) / q;
    let k = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / P.d, d = ((Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) - P.a) * 180) / Math.PI;
    while (d - P.was > 180) d -= 360; while (d - P.was < -180) d += 360;
    P.was = d;
    // 少しのねじれでは回さない。回り始めたら、その分を引いてなめらかにつなぐ
    if (!P.on && Math.abs(d) > 7) { P.on = true; P.turn = Math.sign(d) * 7; navigator.vibrate?.(5); }
    d = P.on ? d - P.turn : 0;
    P.w ||= store.begin(P.mask ? 'マスクを調整' : '位置と大きさ');
    if (P.mask) { const m = P.mask, [u0, v0] = P.g.uv(...P.mid), [u, v] = P.g.uv(...mid); P.w.apply((q) => { const x = O.find(q, c.id).c, t = A.local(x); for (const [key, val] of [['x', m.x + u - u0], ['y', m.y + v - v0], ['w', Math.max(0.01, m.w * k)], ['h', Math.max(0.01, m.h * k)], ['rot', round((m.rot || 0) + d, 1)]]) setValue(x, `${P.path}.${key}`, t, val); }); this.paint(); return; }
    let size = Math.max(1, st.sx * k), rot = st.rot + d;
    if (Math.abs(size - 100) < 2) size = 100;
    if (P.on && Math.abs(rot - Math.round(rot / 90) * 90) < 3) rot = Math.round(rot / 90) * 90;
    k = size / st.sx; d = rot - st.rot;
    const r = (d * Math.PI) / 180, px = s.w * (0.5 + st.x) - P.mid[0], py = s.h * (0.5 + st.y) - P.mid[1];
    let x1 = mid[0] + k * (px * Math.cos(r) - py * Math.sin(r)), y1 = mid[1] + k * (px * Math.sin(r) + py * Math.cos(r));
    this.#lines = [];
    if (prefs.snap && !st.ax && !st.ay) { if (Math.abs(x1 - s.w / 2) < 8 / this.k) { x1 = s.w / 2; this.#lines.push([x1, null]); } if (Math.abs(y1 - s.h / 2) < 8 / this.k) { y1 = s.h / 2; this.#lines.push([null, y1]); } }
    P.w.apply((q) => { const x = O.find(q, c.id).c, t = A.local(x); setValue(x, 'x', t, x1 / s.w - 0.5); setValue(x, 'y', t, y1 / s.h - 0.5); setValue(x, 'sx', t, round(size, 10)); if (!x.uni) setValue(x, 'sy', t, round(Math.max(1, st.sy * k), 10)); if (P.on || isAnimated(x, 'rot')) setValue(x, 'rot', t, round(rot, 10)); });
    this.paint();
  }
  #box = null;
  #inside(c, p) { const g = this.geo(c), [u, v] = g.uv(...p); return u >= 0 && u <= 1 && v >= 0 && v <= 1; }

  /** 選んでいるものを動かす */
  #mover(p0) {
    const { A } = this, { s, store } = A, ids = store.clips.filter((c) => isVisual(c) && c.kind !== 'adjust' && this.live(c)).map((c) => c.id), base = ids.map((id) => { const c = O.find(s, id).c, g = this.geo(c); return { id, x: g?.st.x ?? 0, y: g?.st.y ?? 0, g }; }).filter((b) => b.g);
    let g = null;
    const all = base.flatMap(({ g: q }) => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => { const c = q.st.crop; return q.p(c.l / 100 + u * (1 - c.l / 100 - c.r / 100), c.t / 100 + v * (1 - c.t / 100 - c.b / 100)); })), bx = [Math.min(...all.map((a) => a[0])), Math.max(...all.map((a) => a[0]))], by = [Math.min(...all.map((a) => a[1])), Math.max(...all.map((a) => a[1]))];
    return {
      step: (p, e) => {
        if (!base.length) return;
        g ||= store.begin('位置');
        let dx = p[0] - p0[0], dy = p[1] - p0[1];
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        this.#lines = [];
        if (prefs.snap && !(e.ctrlKey || e.metaKey)) {
          const near = (list, goals) => { let best = 7 / this.k, d = 0, at = null; for (const a of list) for (const b of goals) { const q = Math.abs(a - b); if (q < best) { best = q; d = b - a; at = b; } } return [d, at]; }, safe = prefs.safe ? [0.05, 0.1, 0.9, 0.95] : [];
          const [sx, lx] = near([bx[0] + dx, (bx[0] + bx[1]) / 2 + dx, bx[1] + dx], [0, s.w / 2, s.w, ...safe.map((v) => v * s.w)]), [sy, ly] = near([by[0] + dy, (by[0] + by[1]) / 2 + dy, by[1] + dy], [0, s.h / 2, s.h, ...safe.map((v) => v * s.h)]);
          dx += sx; dy += sy;
          if (lx !== null) this.#lines.push([lx, null]);
          if (ly !== null) this.#lines.push([null, ly]);
        }
        g.apply((q) => { for (const b of base) { const c = O.find(q, b.id).c, t = A.local(c); setValue(c, 'x', t, b.x + dx / s.w); setValue(c, 'y', t, b.y + dy / s.h); } });
      },
      end: () => g?.commit(), stop: () => g?.cancel(),
    };
  }

  /** つまみをつかんだとき */
  #grab(what, el, g, p0, e, start) {
    const { A } = this, { s, store } = A, { c, st, box } = g, a = [s.w * (0.5 + st.x), s.h * (0.5 + st.y)], ang = (Math.atan2(g.m[1] * (c.flipH ? -1 : 1), g.m[0] * (c.flipH ? -1 : 1))), put = (label, fn) => { let w = null; return { step: (p, ev) => { w ||= store.begin(label); w.apply((q) => { const x = O.find(q, c.id).c; fn(x, A.local(x), p, ev); }); }, end: () => w?.commit(), stop: () => w?.cancel() }; };
    const unrot = ([x, y]) => [Math.cos(-ang) * x - Math.sin(-ang) * y, Math.sin(-ang) * x + Math.cos(-ang) * y];
    if (what === 'rot') {
      const a0 = Math.atan2(p0[1] - a[1], p0[0] - a[0]);
      start(put('回転', (x, t, p, ev) => { let d = st.rot + ((Math.atan2(p[1] - a[1], p[0] - a[0]) - a0) * 180) / Math.PI; while (d - st.rot > 180) d -= 360; while (d - st.rot < -180) d += 360; d = ev.shiftKey ? Math.round(d / 15) * 15 : Math.abs(d - Math.round(d / 90) * 90) < 2.5 ? Math.round(d / 90) * 90 : Math.round(d * 10) / 10; setValue(x, 'rot', t, d); }));
      return true;
    }
    if (what === 'anchor') { start(put('アンカーポイント', (x, t, p) => { let [u, v] = g.uv(...p); for (const q of [0, 0.5, 1]) { if (Math.abs(u - q) * box.w * (st.sx / 100) * this.k < 7) u = q; if (Math.abs(v - q) * box.h * (st.sx / 100) * this.k < 7) v = q; } const at = g.p(u, v); setValue(x, 'ax', t, u - 0.5); setValue(x, 'ay', t, v - 0.5); setValue(x, 'x', t, at[0] / s.w - 0.5); setValue(x, 'y', t, at[1] / s.h - 0.5); })); return true; }
    if (/^[ns]?[we]?$/.test(what)) {
      const side = what.length === 1, sy = what.includes('n') ? -1 : what.includes('s') ? 1 : 0, sx = what.includes('w') ? -1 : what.includes('e') ? 1 : 0, shape = c.kind === 'shape', q = unrot([p0[0] - a[0], p0[1] - a[1]]), len = Math.hypot(...q);
      if (side && shape) { // 図形は、線の太さを変えずに幅と高さを変える
        const k = (baseOf(s) * 10.8 * st.sx) / 100, w0 = st.s.w, h0 = st.s.h;
        start(put('図形の大きさ', (x, t, p) => { const d = unrot([p[0] - p0[0], p[1] - p0[1]]), dw = (d[0] * sx) / k, dh = (d[1] * sy) / k, w = Math.max(0.3, w0 + dw), hh = Math.max(0.3, h0 + dh); if (sx) x.s.w = Math.round(w * 100) / 100; if (sy) x.s.h = Math.round(hh * 100) / 100; const mx = ((w - w0) * k * sx) / 2, my = ((hh - h0) * k * sy) / 2, r = [Math.cos(ang) * mx * (sx ? 1 : 0) - Math.sin(ang) * my * (sy ? 1 : 0), Math.sin(ang) * mx * (sx ? 1 : 0) + Math.cos(ang) * my * (sy ? 1 : 0)]; setValue(x, 'x', t, st.x + r[0] / s.w); setValue(x, 'y', t, st.y + r[1] / s.h); }));
        return true;
      }
      if (side) { const i = sx ? 0 : 1, one = sx ? 'sx' : 'sy', was = st.uni ? st.sx : st[one]; if (Math.abs(q[i]) < 4) return true; start(put('拡大・縮小', (x, t, p) => { const d = unrot([p[0] - a[0], p[1] - a[1]]); if (x.uni) { x.uni = false; x.sy = x.sx; if (x.k.sx) x.k.sy = structuredClone(x.k.sx); } setValue(x, one, t, Math.max(1, Math.round(was * (d[i] / q[i]) * 10) / 10)); })); return true; }
      if (len < 4) return true;
      // 置き場所（アンカー）を中心に、つかんだ向きへ伸び縮みさせる
      start(put('拡大・縮小', (x, t, p) => { const d = unrot([p[0] - a[0], p[1] - a[1]]), k = Math.max(0.01, (d[0] * q[0] + d[1] * q[1]) / (len * len)), v = Math.max(1, Math.round(st.sx * k * 10) / 10), full = Math.abs(v - 100) < 1.2 ? 100 : v; setValue(x, 'sx', t, full); if (!x.uni) setValue(x, 'sy', t, Math.max(1, Math.round(st.sy * (full / st.sx) * 10) / 10)); }));
      return true;
    }
    if (/^c[tb]?[lr]?$/.test(what) && what !== 'c') {
      const q0 = st.crop;
      start(put('切り抜き', (x, t, p) => { const [u, v] = g.uv(...p), r1 = (z) => Math.round(z * 1000) / 10; if (what.includes('l')) setValue(x, 'crop.l', t, clamp(r1(u), 0, 99 - q0.r)); if (what.endsWith('r') && what !== 'cbr' ? true : what === 'cbr') setValue(x, 'crop.r', t, clamp(r1(1 - u), 0, 99 - q0.l)); if (what[1] === 't') setValue(x, 'crop.t', t, clamp(r1(v), 0, 99 - q0.b)); if (what[1] === 'b') setValue(x, 'crop.b', t, clamp(r1(1 - v), 0, 99 - q0.t)); }));
      return true;
    }
    if (what === 'pt') { const key = el.dataset.i, path = `fx.${this.mode.fx}.p.${key}`; start(put('点の位置', (x, t, p) => { const [u, v] = g.uv(...p); setValue(x, path, t, [Math.round(u * 1000) / 10, Math.round(v * 1000) / 10]); })); return true; }
    if (what === 'way') { const t0 = +el.dataset.i, v = [valueAt(c, 'x', t0), valueAt(c, 'y', t0)]; start({ ...put('通り道', (x, t, p) => { const n = [v[0] + (p[0] - p0[0]) / s.w, v[1] + (p[1] - p0[1]) / s.h]; for (const [k, z] of [['x', n[0]], ['y', n[1]]]) if (isAnimated(x, k)) setKey(x, k, t0, z); else x[k] = z; }), click: () => A.player.seek(c.f + t0 - c.z) }); return true; }
    if (what === 'mpick') { this.setMode({ ...this.mode, mask: el.dataset.i }); return true; }
    if (what[0] === 'm' && this.mode?.mask) return this.#grabMask(what, el, g, p0, e, start, put);
    return false;
  }

  #grabMask(what, el, g, p0, e, start, put) {
    const path = this.#maskPath(), cur = this.#masks(g.st).find((x) => x.id === this.mode.mask), { box } = g, [u0, v0] = g.uv(...p0), set = (x, t, o) => { for (const k in o) setValue(x, `${path}.${k}`, t, o[k]); };
    const a = ((cur.rot || 0) * Math.PI) / 180, local = (u, v) => { const x = (u - cur.x) * box.w, y = (v - cur.y) * box.h; return [x * Math.cos(-a) - y * Math.sin(-a), x * Math.sin(-a) + y * Math.cos(-a)]; };
    if (what === 'mmove') { start(put('マスクを動かす', (x, t, p) => { const [u, v] = g.uv(...p), du = u - u0, dv = v - v0; if (cur.shape === 'path') set(x, t, { pts: cur.pts.map((q) => ({ ...q, x: q.x + du, y: q.y + dv })) }); else set(x, t, { x: cur.x + du, y: cur.y + dv }); })); return true; }
    if (what === 'mrot') { const c0 = g.p(cur.x, cur.y); start(put('マスクを回す', (x, t, p, ev) => { let d = (Math.atan2(p[1] - c0[1], p[0] - c0[0]) * 180) / Math.PI + 90 - this.#ang(g); d = ((d + 540) % 360) - 180; set(x, t, { rot: ev.shiftKey ? Math.round(d / 15) * 15 : Math.round(d) }); })); return true; }
    if (['mp', 'mi', 'mo'].includes(what)) {
      const i = +el.dataset.i, q0 = cur.pts[i];
      if (what === 'mp' && (e.altKey || e.ctrlKey || e.metaKey)) { if (cur.pts.length > 3) this.A.tweak('マスクの点を消す', (x) => { set(x, this.A.local(x), { pts: cur.pts.filter((_, j) => j !== i) }); }, { ids: [g.c.id] }); return true; }
      start({ ...put('マスクの形', (x, t, p, ev) => { const [u, v] = g.uv(...p), pts = cur.pts.map((q) => ({ ...q })), q = pts[i]; if (what === 'mp') { if (ev.shiftKey) { q.ox = u - q0.x; q.oy = v - q0.y; q.ix = -q.ox; q.iy = -q.oy; } else { q.x = u; q.y = v; } } else { const [X, Y, x2, y2] = what === 'mi' ? ['ix', 'iy', 'ox', 'oy'] : ['ox', 'oy', 'ix', 'iy']; q[X] = u - q0.x; q[Y] = v - q0.y; if (!ev.altKey) { q[x2] = -q[X]; q[y2] = -q[Y]; } } set(x, t, { pts }); }), click: () => { if (what === 'mp' && e.detail === 2) { const on = q0.ox || q0.oy, n = cur.pts.length, b = cur.pts[(i + n - 1) % n], c = cur.pts[(i + 1) % n]; this.A.tweak('角を丸める・とがらせる', (x) => set(x, this.A.local(x), { pts: cur.pts.map((q, j) => (j !== i ? q : on ? { x: q.x, y: q.y } : { ...q, ox: (c.x - b.x) / 6, oy: (c.y - b.y) / 6, ix: -(c.x - b.x) / 6, iy: -(c.y - b.y) / 6 })) }), { ids: [g.c.id] }); } } });
      return true;
    }
    const sx = what.includes('w') ? -1 : what.includes('e') ? 1 : 0, sy = what.includes('n') ? -1 : what.includes('s') && what !== 'm' ? 1 : 0;
    start(put('マスクの大きさ', (x, t, p, ev) => { const [u, v] = g.uv(...p), q = local(u, v); let w = sx ? Math.max(0.01, (q[0] * sx * 2) / box.w) : cur.w, hh = sy ? Math.max(0.01, (q[1] * sy * 2) / box.h) : cur.h; if (ev.shiftKey && sx && sy) { const k = Math.max(w / cur.w, hh / cur.h); w = cur.w * k; hh = cur.h * k; } set(x, t, { w, h: hh }); }));
    return true;
  }

  /** ペンでマスクの形を描く。最初の点を押すと閉じる */
  #drawPoint(e, p, el, start) {
    const { A } = this, c = O.find(A.s, this.mode.id).c, g = this.geo(c), [u, v] = g.uv(...p), cur = this.#masks(c).find((x) => x.id === this.mode.mask);
    if (cur && el?.dataset.h === 'mp' && +el.dataset.i === 0 && cur.pts.length > 2) { this.setMode({ ...this.mode, draw: undefined }); A.setTool('v'); return; }
    const pts = [...(cur?.pts || []), { x: u, y: v }], i = pts.length - 1, id = cur?.id || uid(), { fx } = this.mode;
    const write = (q) => { const x = O.find(q, c.id).c, box = fx ? x.fx.find((y) => y.id === fx) : x, key = fx ? 'mask' : 'masks', l = (box[key] ||= []), m = l.find((y) => y.id === id); if (m) m.pts = pts; else l.push({ id, on: true, shape: 'path', mode: 'add', pts, f: 0, ex: 0, op: 100, inv: false }); };
    const w = A.store.begin('マスクを描く');
    w.apply(write);
    this.mode = { ...this.mode, mask: id };
    start({ step: (q) => { const [a, b] = g.uv(...q); Object.assign(pts[i], { ox: a - u, oy: b - v, ix: u - a, iy: v - b }); w.apply(write); }, click: () => w.commit(), end: () => w.commit(), stop: () => w.cancel() });
  }
  /** ペンで自由な形の図形を描く */
  #shape = null;
  #drawShape(e, p, start) {
    const { A } = this, { s } = A, k = baseOf(s) * 10.8;
    let d = this.#shape && O.find(s, this.#shape.id)?.c === A.store.main ? this.#shape : null;
    if (d && d.pts.length > 2 && Math.hypot(p[0] - d.pts[0].X, p[1] - d.pts[0].Y) < 12 / this.k) { A.tweak('図形を閉じる', (c) => { c.s.open = false; c.s.fo = 100; }, { ids: [d.id] }); this.#shape = null; A.setTool('v'); return; }
    if (!d) { d = { id: null, pts: [] }; }
    d.pts.push({ X: p[0], Y: p[1], ox: 0, oy: 0 });
    const i = d.pts.length - 1, build = () => { const xs = d.pts.flatMap((q) => [q.X, q.X + q.ox, q.X - q.ox]), ys = d.pts.flatMap((q) => [q.Y, q.Y + q.oy, q.Y - q.oy]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(k * 0.5, Math.max(...xs) - x0), hh = Math.max(k * 0.5, Math.max(...ys) - y0); return { o: { x: (x0 + w / 2) / s.w - 0.5, y: (y0 + hh / 2) / s.h - 0.5 }, s: { type: 'path', w: w / k, h: hh / k, open: true, fill: '#ff6a5c', fo: 0, line: '#ffffff', lw: 0.8, path: d.pts.map((q) => ({ x: (q.X - x0) / w, y: (q.Y - y0) / hh, ox: q.ox / w, oy: q.oy / hh, ix: -q.ox / w, iy: -q.oy / hh })) } }; };
    if (!d.id) { const b = build(); d.id = A.addShape(b.s, b.o); } else { const b = build(); A.tweak('図形を描く', (c) => { Object.assign(c, b.o); c.s.path = b.s.path; c.s.w = b.s.w; c.s.h = b.s.h; }, { ids: [d.id] }); }
    this.#shape = d;
    start({ step: (q) => { d.pts[i].ox = q[0] - p[0]; d.pts[i].oy = q[1] - p[1]; const b = build(); A.tweak('図形を描く', (c) => { Object.assign(c, b.o); c.s.path = b.s.path; c.s.w = b.s.w; c.s.h = b.s.h; }, { ids: [d.id], tag: 'shape' + i }); }, end: () => A.store.seal() });
  }

  #move(e) {
    if (this.#fingers.has(e.pointerId)) { this.#fingers.set(e.pointerId, e); if (this.#pinch) { this.#doPinch(); return; } }
    const d = this.#drag, p = this.at(e);
    if (!d) {
      if (this.A.player.playing || this.mode || e.buttons) return;
      const c = ['v', 't'].includes(this.A.tool) && !e.target.dataset?.h ? this.#hit(p) : null;
      this.view.style.cursor = this.A.tool === 't' ? 'text' : this.A.tool === 'p' ? 'crosshair' : this.A.tool === 'z' ? (e.altKey ? 'zoom-out' : 'zoom-in') : this.A.tool === 'h' ? 'grab' : c ? 'move' : '';
      if (c !== this.#hover) { this.#hover = c; this.paint(); }
      return;
    }
    if (e.pointerId !== d.id) return;
    if (!d.moved) { if (Math.hypot(e.clientX - d.e0.clientX, e.clientY - d.e0.clientY) < 3) return; d.moved = true; }
    d.step?.(p, e);
    this.paint();
  }
  #up(e) {
    this.#fingers.delete(e.pointerId);
    if (this.#pinch) { if (this.#fingers.size < 2 && this.#pinch.w !== undefined) { this.#pinch.w?.commit(); this.#pinch.w = undefined; this.#lines = []; this.paint(); } if (!this.#fingers.size) this.#pinch = null; return; }
    const d = this.#drag;
    if (!d || e.pointerId !== d.id) return;
    this.#drag = null;
    this.#lines = [];
    if (e.type === 'pointercancel') d.stop?.(); else if (d.moved) d.end?.(); else d.click?.();
    this.#box = null;
    this.paint();
  }
  #double(e) { const c = this.#hit(this.at(e)); if (this.mode?.crop) { this.setMode(null); return; } if (c?.kind === 'text') { this.A.store.select(c.id); this.startTyping(c.id); } else if (c?.kind === 'seq') this.A.store.enter(c.seq); else if (!c) { const cap = captionsAt(this.A.s, this.f)[0]; if (cap) { this.A.emit('open', 'caps'); this.A.emit('caption', cap.c.id); } } }

  // ---- 文字を直接打つ ----

  #newText(p, to) {
    const { A } = this, { s } = A, wide = to && Math.abs(to[0] - p[0]) > 20 / this.k, x = wide ? (p[0] + to[0]) / 2 : p[0];
    const id = A.addText('', { at: [x / s.w - 0.5, p[1] / s.h - 0.5], style: { sh: 55, ...(wide ? { wrap: clamp((Math.abs(to[0] - p[0]) / s.w) * 100, 5, 100) } : {}) } });
    A.setTool('v');
    this.startTyping(id, { fresh: true });
  }
  startTyping(id, { fresh = false } = {}) {
    const { A } = this, c = O.find(A.s, id)?.c;
    if (!c || c.kind !== 'text') return;
    if (A.phone) { A.emit('typing', id); return; } // スマホでは、下の板で打つ
    if (this.typing) this.stopTyping();
    A.player.pause();
    if (!this.live(c)) A.player.seek(c.f);
    if (!A.sel.has(id)) A.store.select(id);
    A.docks?.open('program', { quiet: true });
    this.typing = id;
    this.was = c.t.s;
    this.fresh = fresh || c.t.s === '文字を入力';
    A.player.renderer.rest = id;
    A.player.redraw();
    this.pen.hidden = false;
    this.pen.value = c.t.s;
    this.#placePen();
    this.paint();
    requestAnimationFrame(() => { this.pen.focus({ preventScroll: true }); if (this.fresh || c.t.s === '文字を入力') this.pen.select(); else this.pen.setSelectionRange(c.t.s.length, c.t.s.length); });
  }
  stopTyping(quiet = false) {
    const id = this.typing, { A } = this;
    if (!id) return;
    this.typing = null;
    A.textSel = null;
    this.pen.hidden = true;
    A.player.renderer.rest = null;
    A.store.seal();
    const c = A.s && O.find(A.s, id)?.c;
    if (c && !c.t.s.trim()) A.edit('空の文字を消す', (q) => { O.remove(q, [id]); });
    if (!quiet) { A.player.redraw(); this.paint(); A.emit('textsel'); }
  }
  #placePen() {
    const c = this.typing && O.find(this.A.s, this.typing)?.c, g = c && this.geo(c);
    if (!g) return;
    const { s } = this.A, t = g.st.t, b = baseOf(s), l = layout(t, frameOf(s)), px = l.px * b, lead = (px * t.lh) / 100, padX = t.bg ? (t.bgx / 100) * px : 0, padY = t.bg ? (t.bgy / 100) * px : 0, k = this.k, max = ((t.vert ? s.h : s.w) * t.wrap) / 100 + px * 0.2, { box } = g;
    const long = Math.max(max, (t.vert ? box.h : box.w)), cross = (t.vert ? box.w : box.h) + lead, al = { left: 0, center: 0.5, right: 1 }[t.align], off = (size, pad) => -size / 2 + pad + (size - pad * 2 - long) * al;
    const w = t.vert ? cross : long, hh = t.vert ? long : cross, x = t.vert ? box.w / 2 - padX - cross + (lead - px) / 2 : off(box.w, padX), y = t.vert ? off(box.h, padY) : -box.h / 2 + padY - (lead - px) / 2;
    Object.assign(this.pen.style, { width: w + 'px', height: hh + 'px', font: fontCss(t, px), lineHeight: lead + 'px', letterSpacing: (t.ls / 1000) * px + 'px', textAlign: t.align, writingMode: t.vert ? 'vertical-rl' : 'horizontal-tb', transform: `matrix(${g.m.map((v) => v * k).join(',')}) translate(${x}px, ${y}px)` });
    if (this.pen.value !== c.t.s) this.pen.value = c.t.s;
  }
  #typingEvents() {
    const { A } = this, el = this.pen, sel = () => { if (!this.typing) return; const a = graphemes(el.value.slice(0, el.selectionStart)).length, b = graphemes(el.value.slice(0, el.selectionEnd)).length; A.textSel = b > a ? { id: this.typing, a, b } : null; A.emit('textsel'); };
    el.addEventListener('input', () => { const id = this.typing; if (!id) return; A.tweak('文字', (c) => { c.t.runs = shiftRuns(c.t.runs, c.t.s, el.value); c.t.s = el.value; c.name = el.value.replace(/\n/g, ' ').slice(0, 20) || '文字'; loadFont(c.t); }, { ids: [id], tag: 'typing' + id }); sel(); });
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); this.stopTyping(); this.view.focus({ preventScroll: true }); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.stopTyping(); } });
    for (const t of ['select', 'keyup', 'pointerup']) el.addEventListener(t, sel);
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
  }
  /** 画面の上の1点を選んでもらう。{ x, y }（画面の画素）か、やめたら null */
  pickPoint(text) {
    this.#picking?.(null);
    return new Promise((done) => {
      const veil = h('div', { class: 'veil' }, h('p', null, text)), key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); } }, end = (v) => { this.#picking = null; veil.remove(); removeEventListener('keydown', key, true); done(v); };
      this.#picking = end;
      veil.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); const [x, y] = this.at(e); end(x < 0 || y < 0 || x > this.A.s.w || y > this.A.s.h ? null : { x, y }); });
      addEventListener('keydown', key, true);
      this.view.append(veil);
    });
  }
  #picking = null;
  cancel() { if (this.#drag?.moved) { this.#drag.stop?.(); this.#drag = null; this.#lines = []; this.paint(); return true; } return false; }
}

