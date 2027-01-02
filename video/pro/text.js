// 文字（テロップ・字幕）を絵にする。
//
// 長さの単位は「短い辺を1080としたときの画素」。まず layout で1文字ずつの置き場所を決め、
// textSprite で絵にする。1文字ずつ動くときは、そのつど描き直す。

import { fontCss } from './fonts.js';
import { clamp, makeCanvas } from './util.js';

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
export const graphemes = (s) => (segmenter ? [...segmenter.segment(s)].map((x) => x.segment) : [...s]);

const NO_HEAD = /^[、。，．,.!！?？」』）)】〉》ー…‥・：；:;ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々〜～]/; // 行の頭に来てはいけない文字
const NO_TAIL = /^[「『（(【〈《]/; // 行の終わりに来てはいけない文字
const LATIN = /^[A-Za-z0-9\u00C0-\u024F'’\-]$/;
const TURN = /^[ー〜～…‥―–—\-=＝()（）「」『』【】［］[\]{}｛｝〈〉《》<>＜＞:：;；|｜→←↑↓]$/; // 縦書きで寝かせる文字
const PUNCT = /^[、。，．]$/, SMALL = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]$/;

let ruler = null;
const pen = () => (ruler ||= makeCanvas(1, 1).getContext('2d'));
const boxes = new Map(), sprites = new Map();
/** 書体が読みこめたときなど、測り直しが必要なときに呼ぶ */
export const clearText = () => { boxes.clear(); sprites.clear(); };
const remember = (map, key, v, max) => { map.set(key, v); if (map.size > max) map.delete(map.keys().next().value); return v; };
const recall = (map, key) => { const v = map.get(key); if (v) { map.delete(key); map.set(key, v); } return v; };

/** 部分的な色・大きさ（runs）を、文字ごとに引けるようにする */
const runAt = (t, i) => t.runs?.find((r) => i >= r.f && i < r.f + r.n) || null;

/** 1行を、折り返しの幅に合わせて分ける。gs は [{ s, i, w }] */
function wrap(gs, max, gap) {
  const words = [];
  for (const g of gs) { const last = words.at(-1); if (last && LATIN.test(g.s) && LATIN.test(last.at(-1).s)) last.push(g); else words.push([g]); }
  const rows = [];
  let row = [], w = 0;
  for (const word of words) {
    const ww = word.reduce((a, g) => a + g.w + gap, 0);
    if (row.length && w + ww - gap > max && !NO_HEAD.test(word[0].s)) {
      const carry = [];
      while (row.length > 1 && NO_TAIL.test(row.at(-1).s)) carry.unshift(row.pop());
      while (row.length && /^\s$/.test(row.at(-1).s)) row.pop();
      rows.push(row);
      row = carry;
      w = carry.reduce((a, g) => a + g.w + gap, 0);
      if (/^\s$/.test(word[0].s)) continue;
    }
    row.push(...word);
    w += ww;
  }
  rows.push(row);
  return rows;
}

/** 文字の置き場所を決める。frame は画面の大きさ（単位は短い辺1080） */
export function layout(t, frame = { w: 1920, h: 1080 }) {
  const key = JSON.stringify([t.s, t.emoji, t.font, t.size, t.wrap, t.align, t.vert, t.ls, t.lh, t.italic, t.bg && [t.bgx, t.bgy], t.bg && t.bgl, t.runs, frame.w, frame.h]), hit = recall(boxes, key);
  if (hit) return hit;
  const px = t.size * 10.8, c = pen(), gap = (t.ls / 1000) * px, max = ((t.vert ? frame.h : frame.w) * t.wrap) / 100, font = fontCss(t, px);
  c.font = font;
  let n = 0;
  const rows = (t.s || ' ').split('\n').flatMap((line) => {
    const gs = graphemes(line).map((s) => ({ s, i: n++ }));
    n++; // 改行も1文字と数える
    let x = 0, text = '', scale = 0;
    for (const g of gs) {
      const k = runAt(t, g.i)?.k || 1;
      if (k !== scale) { scale = k; x = 0; text = ''; }
      if (t.vert) { const w = c.measureText(g.s).width; g.turn = TURN.test(g.s) || (LATIN.test(g.s) && w < px * 0.8); g.w = (g.turn ? Math.max(w, LATIN.test(g.s) ? 0 : px * 0.9) : px) * k; } else { text += g.s; const e = c.measureText(text).width; g.w = (e - x) * k; x = e; }
      g.k = k;
    }
    return wrap(gs, max, gap);
  });
  const lead = (px * t.lh) / 100, high = rows.map((r) => Math.max(1, ...r.map((g) => g.k))), long = rows.map((r) => Math.max(0, r.reduce((a, g) => a + g.w + gap, 0) - (r.length ? gap : 0)));
  const padX = t.bg ? (t.bgx / 100) * px : 0, padY = t.bg ? (t.bgy / 100) * px : 0, most = Math.max(px * 0.5, ...long), cross = high.reduce((a, k) => a + lead * k, 0) - (lead - px), f = { left: 0, center: 0.5, right: 1 }[t.align] ?? 0.5;
  const w = (t.vert ? cross : most) + padX * 2, h = (t.vert ? most : cross) + padY * 2, glyphs = [], lines = [];
  let at = 0;
  rows.forEach((row, j) => {
    const size = lead * high[j], off = (most - long[j]) * f;
    let p = off;
    if (t.vert) lines.push({ x: w - padX - at - px * high[j], y: padY + off, w: px * high[j], h: long[j] }); else lines.push({ x: padX + off, y: padY + at, w: long[j], h: px * high[j] });
    for (const g of row) {
      const o = { s: g.s, i: g.i, k: g.k, line: j, w: g.w };
      if (t.vert) Object.assign(o, { x: w - padX - at - (px * high[j]) / 2, y: padY + p, turn: g.turn, vert: true }); else Object.assign(o, { x: padX + p, y: padY + at + px * 0.88 * high[j] + (px * 0.0) });
      glyphs.push(o);
      p += g.w + gap;
    }
    at += size;
  });
  return remember(boxes, key, { w, h, px, font, gap, glyphs, lines, count: glyphs.length, rows: rows.length }, 400);
}

const rad = (d) => (d * Math.PI) / 180;
/** 角度つきのグラデーション */
export function gradient(c, x, y, w, h, a, c1, c2) {
  const dx = Math.cos(rad(a)), dy = Math.sin(rad(a)), r = (Math.abs(dx) * w + Math.abs(dy) * h) / 2, mx = x + w / 2, my = y + h / 2, g = c.createLinearGradient(mx - dx * r, my - dy * r, mx + dx * r, my + dy * r);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  return g;
}

/**
 * 文字を1枚の絵にする。
 *  scale … 1単位あたりの画素数
 *  motion(文字の番号, 行, 数) … 1文字ずつの動き { a, s, dx, dy, r, b, hue } を返す関数（長さは文字の大きさに対する割合）
 * 返り値の w・h は文字の枠、pad は枠の外の余白（単位は短い辺1080）
 */
export function textSprite(t, frame, scale, { motion = null, key: extra = '', canvas: reuse = null, hide = null } = {}) {
  const l = layout(t, frame), { px } = l, sc = Math.round(scale * 1000) / 1000;
  const key = motion ? null : JSON.stringify([t, frame.w, frame.h, sc, extra]), hit = key && recall(sprites, key);
  if (hit) return hit;
  const r1 = (t.l1w / 100) * px, r2 = (t.l2w / 100) * px, pad = r1 + r2 + px * 0.35 + (t.sh > 0 ? ((t.shd + t.shb * 1.5) / 100) * px : 0) + (motion ? px * 1.6 : 0);
  const canvas = reuse || makeCanvas(1, 1), W = Math.max(1, Math.ceil((l.w + pad * 2) * sc)), H = Math.max(1, Math.ceil((l.h + pad * 2) * sc));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const c = canvas.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.filter = 'none';
  c.shadowColor = 'transparent';
  c.clearRect(0, 0, W, H);
  const root = () => c.setTransform(sc, 0, 0, sc, pad * sc, pad * sc);
  root();

  const moves = motion ? l.glyphs.map((g, i) => motion(i, g.line, l.count, l.rows, g)) : null;
  if (t.bg) {
    c.globalAlpha = t.bgo / 100;
    c.fillStyle = t.bg;
    const px2 = (t.bgx / 100) * px, py2 = (t.bgy / 100) * px, rects = t.bgl ? l.lines.filter((b) => (t.vert ? b.h : b.w) > 1).map((b) => [b.x - px2, b.y - py2, b.w + px2 * 2, b.h + py2 * 2]) : [[0, 0, l.w, l.h]];
    c.beginPath();
    for (const [x, y, w, h] of rects) c.roundRect(x, y, w, h, Math.min(w / 2, h / 2, (t.bgr / 100) * px * 1.6));
    const show = moves ? Math.max(0, ...moves.map((m) => m.a)) : 1;
    c.globalAlpha *= show;
    c.fill();
    c.globalAlpha = 1;
  }

  c.font = l.font;
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.lineJoin = c.lineCap = 'round';
  // 字間も動きもないときは、行ごとにまとめて描く（文字どうしのつながりがきれいになる）
  const whole = !motion && !t.vert && !l.gap && !t.runs?.length;
  const parts = whole ? Object.values(Object.groupBy ? Object.groupBy(l.glyphs, (g) => g.line) : l.glyphs.reduce((a, g) => { (a[g.line] ||= []).push(g); return a; }, {})).map((gs) => ({ ...gs[0], s: gs.map((g) => g.s).join('') })) : l.glyphs;
  const fillOf = t.color2 ? gradient(c, 0, 0, l.w, l.h, t.ga, t.color, t.color2) : t.color;
  const each = (paint) => parts.forEach((g, i) => {
    const m = moves?.[i];
    if (m && m.a <= 0.003) return;
    root();
    c.globalAlpha = m ? clamp(m.a, 0, 1) : 1;
    if (m?.b > 0.01 && 'filter' in c) c.filter = `blur(${m.b * px * sc}px)`;
    let x = g.x, y = g.y;
    if (m) {
      const cx = g.vert ? g.x : g.x + g.w / 2, cy = g.vert ? g.y + g.w / 2 : g.y - px * 0.36 * g.k;
      c.translate(cx + (m.dx || 0) * px, cy + (m.dy || 0) * px);
      if (m.r) c.rotate(rad(m.r));
      if (m.s !== undefined && m.s !== 1) c.scale(Math.max(0.001, m.sx ?? m.s), Math.max(0.001, m.s));
      c.translate(-cx, -cy);
    }
    if (g.vert) {
      if (g.turn) { c.translate(g.x, g.y); c.rotate(Math.PI / 2); x = 0; y = px * 0.36 * g.k; } else { const w = c.measureText(g.s).width * g.k; x = g.x - w / 2; y = g.y + px * 0.88 * g.k; if (PUNCT.test(g.s)) { x += px * 0.62 * g.k; y -= px * 0.6 * g.k; } else if (SMALL.test(g.s)) { x += px * 0.1 * g.k; y -= px * 0.1 * g.k; } }
    }
    if (g.k !== 1) { c.translate(x, y); c.scale(g.k, g.k); x = 0; y = 0; }
    paint(g, x, y, m);
    c.filter = 'none';
  });
  // 外側のふち → 内側のふち → 文字 の順に重ねる。影は一番下の層にだけつける
  const layers = [];
  if (r2 > 0) layers.push((g, x, y) => { c.strokeStyle = t.l2; c.lineWidth = ((r1 + r2) * 2) / g.k; c.strokeText(g.s, x, y); });
  if (r1 > 0) layers.push((g, x, y) => { c.strokeStyle = t.l1; c.lineWidth = (r1 * 2) / g.k; c.strokeText(g.s, x, y); });
  layers.push((g, x, y, m) => { const run = runAt(t, g.i); c.fillStyle = m?.hue !== undefined ? `hsl(${m.hue} 90% 62%)` : run?.c || fillOf; c.fillText(g.s, x, y); });
  layers.forEach((paint, i) => {
    if (!i && t.sh > 0) { c.shadowColor = t.shc + Math.round(clamp(t.sh, 0, 100) * 2.55).toString(16).padStart(2, '0'); c.shadowBlur = (t.shb / 100) * px * sc; c.shadowOffsetX = Math.cos(rad(t.sha)) * (t.shd / 100) * px * sc; c.shadowOffsetY = Math.sin(rad(t.sha)) * (t.shd / 100) * px * sc; } else c.shadowColor = 'transparent';
    each(paint);
  });
  c.shadowColor = 'transparent';
  c.globalAlpha = 1;
  if (t.under) { root(); c.strokeStyle = fillOf; c.lineWidth = px * 0.06; for (const b of l.lines) { c.beginPath(); if (t.vert) { c.moveTo(b.x - px * 0.12, b.y); c.lineTo(b.x - px * 0.12, b.y + b.h); } else { c.moveTo(b.x, b.y + b.h + px * 0.04); c.lineTo(b.x + b.w, b.y + b.h + px * 0.04); } c.stroke(); } }
  const out = { canvas, w: l.w, h: l.h, pad, count: l.count };
  return key ? remember(sprites, key, out, 60) : out;
}

/** 文字を打ち直したとき、部分的な色の範囲をずらす */
export function shiftRuns(runs, before, after) {
  if (!runs?.length || before === after) return runs;
  const a = graphemes(before), b = graphemes(after);
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const end = a.length - tail, d = b.length - a.length, move = (x) => (x <= head ? x : x >= end ? x + d : Math.min(x, head + Math.max(0, b.length - tail - head)));
  return runs.map((r) => { const f0 = move(r.f), f1 = r.f + r.n >= end ? r.f + r.n + d : move(r.f + r.n); return { ...r, f: f0, n: f1 - f0 }; }).filter((r) => r.n > 0);
}
/** f 文字目から n 文字に、色や大きさをつける（patch の値が null なら消す） */
export function paintRun(runs, f, n, patch) {
  const len = Math.max(f + n, ...(runs || []).map((r) => r.f + r.n)), cells = Array.from({ length: len }, (_, i) => { const r = runs?.find((x) => i >= x.f && i < x.f + x.n); return r ? { c: r.c, k: r.k } : {}; });
  for (let i = f; i < f + n; i++) { cells[i] = { ...cells[i], ...patch }; for (const k of ['c', 'k']) if (cells[i][k] == null) delete cells[i][k]; }
  const out = [];
  cells.forEach((x, i) => { if (!x.c && !x.k) return; const last = out.at(-1); if (last && last.f + last.n === i && last.c === x.c && last.k === x.k) last.n++; else out.push({ f: i, n: 1, ...x }); });
  return out;
}
