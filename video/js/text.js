// 文字（テロップ）の書体の読み込みと描画

import { FONTS, fontCss, fontOf } from './presets.js';
import { clamp, makeCanvas } from './util.js';

// ---- 書体の読み込み --------------------------------------------------------

const sheets = new Map(); // 書体名 → CSSの読み込み
const ready = new Map(); // 書体＋文字 → 読み込み

function sheet(family) {
  if (!sheets.has(family)) {
    const weights = [...new Set(FONTS.filter((f) => f.family === family).map((f) => f.weight))].sort((a, b) => a - b);
    const q = family.replaceAll(' ', '+') + (weights.length > 1 || weights[0] !== 400 ? `:wght@${weights.join(';')}` : '');
    sheets.set(family, new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${q}&display=swap`;
      link.onload = () => resolve(true);
      link.onerror = () => { link.remove(); sheets.delete(family); resolve(false); }; // 電波がないときは端末の書体で代用
      document.head.append(link);
    }));
  }
  return sheets.get(family);
}

/** 文字に必要な書体を読み込む。新しく読み込めたら true */
export function loadFont(o) {
  if (o.emoji) return Promise.resolve(false);
  const f = fontOf(o.font);
  const key = `${f.id}|${o.text}`;
  if (!ready.has(key)) {
    ready.set(key, (async () => {
      if (!(await sheet(f.family))) { ready.delete(key); return false; }
      try {
        await document.fonts.load(`${f.weight} 40px "${f.family}"`, o.text || 'あ');
      } catch { return false; }
      cache.clear();
      return true;
    })());
    return ready.get(key);
  }
  return ready.get(key).then(() => false);
}

// ---- 折り返し --------------------------------------------------------------

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
export const graphemes = (s) => (segmenter ? [...segmenter.segment(s)].map((x) => x.segment) : [...s]);

const NO_HEAD = /^[、。，．,.!！?？」』）)】〉》ー…・ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/; // 行の頭に来てはいけない文字
const ruler = makeCanvas(1, 1).getContext('2d');

function wrap(line, maxW) {
  const words = [];
  for (const g of graphemes(line)) {
    const latin = /^[A-Za-z0-9\u00C0-\u024F'’\-]$/.test(g);
    if (latin && words.length && words.at(-1).latin) words.at(-1).s += g;
    else words.push({ s: g, latin });
  }
  const out = [];
  let cur = '';
  for (const { s } of words) {
    if (cur && ruler.measureText(cur + s).width > maxW && !NO_HEAD.test(s)) {
      out.push(cur.trimEnd());
      cur = /^\s$/.test(s) ? '' : s;
    } else cur += s;
  }
  out.push(cur);
  return out;
}

// ---- 描画 ------------------------------------------------------------------

const cache = new Map();
const KEEP = 48;
const STYLE = ['text', 'emoji', 'size', 'font', 'align', 'color', 'line1', 'line1w', 'line2', 'line2w', 'shadow', 'bg', 'bgA', 'bgR'];

export const clearTextCache = () => cache.clear();

/**
 * 文字を1枚の絵にする。
 * scale … 1プロジェクト単位あたりの画素数、shown … 表示する文字数（1文字ずつ出すとき用）
 * 返り値の w・h は文字の枠、pad は枠の外の余白（どちらもプロジェクト単位）
 */
export function textSprite(o, maxW, scale, shown = Infinity) {
  const sc = Math.round(scale * 1000) / 1000;
  const key = JSON.stringify([STYLE.map((k) => o[k]), Math.round(maxW), sc, shown]);
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }

  const px = o.size * 10.8;
  const lh = px * 1.3;
  ruler.font = fontCss(o, px);
  const lines = (o.text || ' ').split('\n').flatMap((l) => wrap(l, maxW));
  const widths = lines.map((l) => ruler.measureText(l).width);
  const boxed = !!o.bg;
  const padX = boxed ? px * 0.38 : 0, padY = boxed ? px * 0.2 : 0;
  const w = Math.max(px * 0.5, ...widths) + padX * 2;
  const h = lines.length * lh - (lh - px) + padY * 2;
  const r1 = (o.line1w / 100) * px, r2 = (o.line2w / 100) * px;
  const pad = r1 + r2 + o.shadow * px * 0.3 + px * 0.35;

  const canvas = makeCanvas((w + pad * 2) * sc, (h + pad * 2) * sc);
  const c = canvas.getContext('2d');
  c.setTransform(sc, 0, 0, sc, 0, 0);
  c.translate(pad, pad);

  if (boxed) {
    c.globalAlpha = o.bgA;
    c.fillStyle = o.bg;
    c.beginPath();
    c.roundRect(0, 0, w, h, Math.min(h / 2, o.bgR * px * 1.6));
    c.fill();
    c.globalAlpha = 1;
  }

  c.font = fontCss(o, px);
  c.textBaseline = 'alphabetic';
  c.lineJoin = c.lineCap = 'round';
  const factor = { left: 0, center: 0.5, right: 1 }[o.align] ?? 0.5;
  let left = shown;
  const rows = lines.map((line, i) => {
    const gs = shown === Infinity ? null : graphemes(line);
    const s = gs ? gs.slice(0, Math.max(0, left)).join('') : line;
    if (gs) left -= gs.length;
    return { s, x: padX + (w - padX * 2 - widths[i]) * factor, y: padY + i * lh + px * 0.88 };
  }).filter((r) => r.s);

  // 外側のふち → 内側のふち → 文字 の順に重ねる。影は一番下の層にだけつける
  const layers = [];
  if (r2 > 0) layers.push((r) => { c.strokeStyle = o.line2; c.lineWidth = (r1 + r2) * 2; c.strokeText(r.s, r.x, r.y); });
  if (r1 > 0) layers.push((r) => { c.strokeStyle = o.line1; c.lineWidth = r1 * 2; c.strokeText(r.s, r.x, r.y); });
  layers.push((r) => { c.fillStyle = o.color; c.fillText(r.s, r.x, r.y); });
  layers.forEach((draw, i) => {
    if (i === 0 && o.shadow > 0) {
      c.shadowColor = `rgba(0,0,0,${clamp(o.shadow, 0, 1) * 0.85})`;
      c.shadowBlur = px * 0.16 * sc;
      c.shadowOffsetY = px * 0.05 * sc;
    } else c.shadowColor = 'transparent';
    rows.forEach(draw);
  });

  const sprite = { canvas, w, h, pad, count: shown === Infinity ? graphemes(lines.join('')).length : 0 };
  cache.set(key, sprite);
  if (cache.size > KEEP) cache.delete(cache.keys().next().value);
  return sprite;
}
