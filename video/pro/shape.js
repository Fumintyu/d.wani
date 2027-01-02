// 図形を絵にする（四角・丸・矢印・吹き出しなど）。大きさは画面の短い辺に対する %

import { gradient } from './text.js';
import { clamp, makeCanvas } from './util.js';

export const SHAPES = [
  { id: 'rect', name: '四角' }, { id: 'ellipse', name: '丸' }, { id: 'tri', name: '三角' }, { id: 'poly', name: '多角形' }, { id: 'star', name: '星' }, { id: 'heart', name: 'ハート' }, { id: 'arrow', name: '矢印' }, { id: 'line', name: '線' },
  { id: 'bubble', name: '吹き出し' }, { id: 'think', name: 'もくもく' }, { id: 'burst', name: 'ギザギザ' }, { id: 'ring', name: '輪' }, { id: 'check', name: 'チェック' }, { id: 'cross', name: 'バツ' }, { id: 'focus', name: '集中線' }, { id: 'path', name: 'ペンで描いた形' },
];

/** 図形の輪郭。w・h の枠の中に描く */
export function outline(s, w, h) {
  const p = new Path2D(), cx = w / 2, cy = h / 2, loop = (pts) => { pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); p.closePath(); };
  const around = (n, r) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2 - Math.PI / 2, k = r(i); return [cx + Math.cos(a) * cx * k, cy + Math.sin(a) * cy * k]; });
  const round = (s.r / 100) * Math.min(w, h) * 0.5;
  switch (s.type) {
    case 'ellipse': p.ellipse(cx, cy, cx, cy, 0, 0, Math.PI * 2); break;
    case 'tri': loop([[cx, 0], [w, h], [0, h]]); break;
    case 'poly': loop(around(clamp(Math.round(s.pts), 3, 40), () => 1)); break;
    case 'star': { const n = clamp(Math.round(s.pts), 3, 40); loop(around(n * 2, (i) => (i % 2 ? s.inner / 100 : 1))); break; }
    case 'burst': { const n = clamp(Math.round(s.pts), 5, 60); loop(around(n * 2, (i) => (i % 2 ? s.inner / 100 : 0.86 + 0.14 * Math.abs(Math.sin(i * 7.3))))); break; }
    case 'heart': p.moveTo(cx, h * 0.28); p.bezierCurveTo(w * 0.42, h * -0.06, w * 0.0, h * -0.04, 0, h * 0.33); p.bezierCurveTo(0, h * 0.6, w * 0.3, h * 0.78, cx, h); p.bezierCurveTo(w * 0.7, h * 0.78, w, h * 0.6, w, h * 0.33); p.bezierCurveTo(w, h * -0.04, w * 0.58, h * -0.06, cx, h * 0.28); p.closePath(); break;
    case 'arrow': { const hd = Math.min(w * 0.5, h * 0.9), t = h * (s.inner / 100) * 0.5; loop([[0, cy - t / 2], [w - hd, cy - t / 2], [w - hd, 0], [w, cy], [w - hd, h], [w - hd, cy + t / 2], [0, cy + t / 2]]); break; }
    case 'line': p.roundRect(0, 0, w, h, round); break;
    case 'bubble': { const b = h * 0.82, r = Math.min(w, b) * clamp(s.r / 100, 0, 1) * 0.5; p.roundRect(0, 0, w, b, r); p.moveTo(w * 0.24, b - 1); p.lineTo(w * 0.2, h); p.lineTo(w * 0.42, b - 1); p.closePath(); break; }
    case 'think': { const n = 11; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; p.moveTo(cx + Math.cos(a) * w * 0.33 + w * 0.17, h * 0.43 + Math.sin(a) * h * 0.27); p.ellipse(cx + Math.cos(a) * w * 0.33, h * 0.43 + Math.sin(a) * h * 0.27, w * 0.17, h * 0.16, 0, 0, Math.PI * 2); } p.moveTo(cx + w * 0.38, h * 0.43); p.ellipse(cx, h * 0.43, w * 0.38, h * 0.32, 0, 0, Math.PI * 2); p.moveTo(w * 0.3, h * 0.86); p.ellipse(w * 0.245, h * 0.86, w * 0.055, h * 0.05, 0, 0, Math.PI * 2); p.moveTo(w * 0.19, h * 0.96); p.ellipse(w * 0.16, h * 0.96, w * 0.03, h * 0.03, 0, 0, Math.PI * 2); break; }
    case 'ring': p.ellipse(cx, cy, cx, cy, 0, 0, Math.PI * 2); p.moveTo(cx + cx * (s.inner / 100), cy); p.ellipse(cx, cy, cx * (s.inner / 100), cy * (s.inner / 100), 0, 0, Math.PI * 2, true); break;
    case 'check': loop([[0, h * 0.55], [w * 0.13, h * 0.4], [w * 0.37, h * 0.66], [w * 0.86, h * 0.06], [w, h * 0.2], [w * 0.38, h * 0.96]]); break;
    case 'cross': { const t = 0.16; loop([[w * t, 0], [cx, h * (0.5 - t)], [w * (1 - t), 0], [w, h * t], [w * (0.5 + t), cy], [w, h * (1 - t)], [w * (1 - t), h], [cx, h * (0.5 + t)], [w * t, h], [0, h * (1 - t)], [w * (0.5 - t), cy], [0, h * t]]); break; }
    case 'focus': { const n = clamp(Math.round(s.pts * 10), 24, 160); let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; for (let i = 0; i < n; i++) { const a = ((i + rnd() * 0.8) / n) * Math.PI * 2, d = (0.25 + rnd() * 0.75) * (Math.PI / n), k = (s.inner / 100) * (0.9 + rnd() * 0.35), R = Math.hypot(cx, cy); p.moveTo(cx + Math.cos(a) * cx * k, cy + Math.sin(a) * cy * k); p.lineTo(cx + Math.cos(a - d) * R, cy + Math.sin(a - d) * R); p.lineTo(cx + Math.cos(a + d) * R, cy + Math.sin(a + d) * R); p.closePath(); } break; }
    case 'path': pathInto(p, s.path || [], w, h, s.open); break;
    default: p.roundRect(0, 0, w, h, round);
  }
  return p;
}

/** ペンで描いた形。点は { x, y, ix, iy, ox, oy }（枠に対する割合。i・o は曲線の取っ手） */
export function pathInto(p, pts, w, h, open = false) {
  pts.forEach((a, i) => {
    if (!i) { p.moveTo(a.x * w, a.y * h); return; }
    const b = pts[i - 1];
    p.bezierCurveTo((b.x + (b.ox || 0)) * w, (b.y + (b.oy || 0)) * h, (a.x + (a.ix || 0)) * w, (a.y + (a.iy || 0)) * h, a.x * w, a.y * h);
  });
  if (!open && pts.length > 2) { const a = pts[0], b = pts.at(-1); p.bezierCurveTo((b.x + (b.ox || 0)) * w, (b.y + (b.oy || 0)) * h, (a.x + (a.ix || 0)) * w, (a.y + (a.iy || 0)) * h, a.x * w, a.y * h); p.closePath(); }
}

const cache = new Map();
/** 図形を1枚の絵にする。返り値は textSprite と同じ形 */
export function shapeSprite(s, scale) {
  const sc = Math.round(scale * 1000) / 1000, key = JSON.stringify([s, sc]), hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const w = Math.max(0.5, s.w * 10.8), h = Math.max(0.5, s.h * 10.8), lw = s.lw * 10.8, sh = s.sh > 0 ? (s.shd + s.shb * 1.5) * 10.8 : 0, pad = lw / 2 + sh + 4;
  const canvas = makeCanvas((w + pad * 2) * sc, (h + pad * 2) * sc), c = canvas.getContext('2d'), p = outline(s, w, h);
  c.setTransform(sc, 0, 0, sc, pad * sc, pad * sc);
  c.lineJoin = c.lineCap = 'round';
  const shadow = (on) => { if (!on || !s.sh) { c.shadowColor = 'transparent'; return; } const a = (s.sha * Math.PI) / 180; c.shadowColor = s.shc + Math.round(s.sh * 2.55).toString(16).padStart(2, '0'); c.shadowBlur = s.shb * 10.8 * sc; c.shadowOffsetX = Math.cos(a) * s.shd * 10.8 * sc; c.shadowOffsetY = Math.sin(a) * s.shd * 10.8 * sc; };
  const filled = s.fo > 0 && !(s.type === 'path' && s.open);
  shadow(true);
  const under = s.type === 'think' && lw > 0; // 丸を重ねた形なので、内側の線が見えないよう先に外側だけ描く
  if (under) { c.strokeStyle = s.line; c.lineWidth = lw * 2; c.stroke(p); shadow(false); }
  if (filled) { c.globalAlpha = s.fo / 100; c.fillStyle = s.fill2 ? gradient(c, 0, 0, w, h, s.ga, s.fill, s.fill2) : s.fill; c.fill(p); c.globalAlpha = 1; shadow(false); }
  if (lw > 0 && !under) { c.strokeStyle = s.line; c.lineWidth = lw; if (s.dash) c.setLineDash([lw * 2.2, lw * 1.8]); c.stroke(p); }
  const out = { canvas, w, h, pad, count: 0 };
  cache.set(key, out);
  if (cache.size > 40) cache.delete(cache.keys().next().value);
  return out;
}
