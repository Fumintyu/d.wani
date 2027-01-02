// 色の自動調整。グレーディング前の絵を読み取って、明るさやホワイトバランスを決める。

import { gradeDefaults } from './grade.js';
import { lengthOf, newTrack } from './model.js';
import * as O from './ops.js';
import { renderStill } from './exporter.js';
import { clamp } from './util.js';

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), gam = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055), luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** クリップだけの絵を読み取る。raw を true にすると、カラー調整をかける前の絵。返り値は [r, g, b] の並び（0〜1） */
export async function readClip(A, c, f, { raw = true, side = 160 } = {}) {
  const s = structuredClone(A.s), q = { ...structuredClone(c), masks: [], ai: null, ao: null, al: null, ti: null, to: null, op: 100, blend: 'normal', x: 0, y: 0, rot: 0, fit: 'contain', sx: 100, sy: 100 };
  q.k = Object.fromEntries(Object.entries(q.k).filter(([k]) => k.startsWith('fx.')));
  q.fx = q.fx.filter((e) => !raw || e.type !== 'color');
  s.tracks = [Object.assign(newTrack('v', 'V1'), { clips: [q] })];
  const k = side / Math.max(s.w, s.h), w = Math.max(2, Math.round(s.w * k)), h = Math.max(2, Math.round(s.h * k)), cv = await renderStill({ p: A.p, s, media: A.store.media, luts: A.store.luts, f: clamp(f, c.f, O.endOf(c) - 1), w, h, clear: true });
  const d = cv.getContext('2d').getImageData(0, 0, w, h).data, out = [];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) out.push([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
  return out;
}
/** 画面のその点の色（カラー調整をかける前）。x, y は画面の画素 */
export async function colorAt(A, c, x, y) {
  const s = structuredClone(A.s), q = O.find(s, c.id).c, f = clamp(A.f, 0, Math.max(0, lengthOf(s) - 1));
  for (const e of q.fx) if (e.type === 'color') e.on = false;
  const k = Math.min(1, 640 / Math.max(s.w, s.h)), cv = await renderStill({ p: A.p, s, media: A.store.media, luts: A.store.luts, f, w: Math.round(s.w * k), h: Math.round(s.h * k) });
  const d = cv.getContext('2d').getImageData(clamp(Math.round(x * k) - 2, 0, cv.width - 5), clamp(Math.round(y * k) - 2, 0, cv.height - 5), 5, 5).data, sum = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) sum[j] += d[i + j] / 255 / 25;
  return sum;
}

/** その色が灰色になるホワイトバランス */
export function balance([r, g, b], k = 1) { const L = [r, g, b].map((v) => Math.log(Math.max(0.002, lin(v)))), t = (L[2] - L[0]) / 1.05, q = (L[1] - L[0] - 0.45 * t) / 0.46; return { temp: clamp(Math.round(t * 100 * k), -100, 100), tint: clamp(Math.round(q * 100 * k), -100, 100) }; }

/** シェーダーと同じ計算（基本補正の部分だけ） */
function tone(p) {
  const t = p.temp / 100, q = p.tint / 100, e = 2 ** p.exp, K = [Math.exp(t * 0.45 + q * 0.14), Math.exp(-q * 0.32), Math.exp(-t * 0.6 + q * 0.14)], con = p.con / 100, a = con * 6.5, lo = 1 / (1 + Math.exp(a / 2)), hi = 1 - lo, sh = p.sh / 100, hl = p.hi / 100, bl = p.bl / 100, wh = p.wh / 100;
  return ([r, g, b]) => {
    const c = [lin(r) * K[0], lin(g) * K[1], lin(b) * K[2]], n = luma(...K); let o = c.map((v) => gam((v / n) * e));
    o = o.map((x) => (con < 0 ? 0.5 + (x - 0.5) * (1 + con * 0.62) : a < 0.01 ? x : (1 / (1 + Math.exp(-a * (clamp(x, 0, 1) - 0.5))) - lo) / (hi - lo) + Math.max(x - 1, 0)));
    const l = Math.max(0, luma(...o)), m = Math.min(l, 1), z = (l + sh * 1.68 * m * (1 - m) ** 3 + hl * 1.68 * (1 - m) * m ** 3) / Math.max(l, 0.0008);
    return o.map((x) => { x *= z; x += bl * 0.16 * (1 - clamp(x, 0, 1)) ** 6; x += wh * 0.28 * clamp(x, 0, 1) ** 5; return Math.max(0, x); });
  };
}
const quant = (v, q) => v[clamp(Math.round(q * (v.length - 1)), 0, v.length - 1)];
const lumas = (px, p) => { const f = tone(p); return px.map((x) => luma(...f(x))).sort((a, b) => a - b); };
const thin = (px, n = 1600) => { const k = Math.max(1, Math.floor(px.length / n)); return px.filter((_, i) => i % k === 0); };

/** 明るさと色をほどよくそろえる値を決める */
export function autoTone(px, { color = true } = {}) {
  const l = thin(px), p = gradeDefaults();
  if (l.length < 20) return null;
  if (color) { // 白飛び・黒つぶれと、とてもあざやかな所を除いた平均を、少しだけ灰色に寄せる
    const mid = l.filter((c) => { const a = Math.max(...c), b = Math.min(...c); return a < 0.97 && a > 0.06 && (a - b) / a < 0.55; }), n = mid.length;
    if (n > l.length * 0.15) { const w = balance([0, 1, 2].map((i) => mid.reduce((s, c) => s + c[i], 0) / n), 0.5); p.temp = clamp(w.temp, -35, 35); p.tint = clamp(w.tint, -20, 20); }
  }
  const was = quant(lumas(l, p), 0.5), goal = was + (0.44 - was) * 0.62;
  let a = -1.6, b = 1.8; for (let i = 0; i < 12; i++) { p.exp = (a + b) / 2; if (quant(lumas(l, p), 0.5) < goal) a = p.exp; else b = p.exp; }
  let v = lumas(l, p);
  p.hi = -Math.round(clamp((quant(v, 0.94) - 0.84) * 260, 0, 60)); p.sh = Math.round(clamp((0.12 - quant(v, 0.12)) * 330, 0, 45));
  v = lumas(l, p); const spread = quant(v, 0.9) - quant(v, 0.1); p.con = Math.round(clamp((0.56 - spread) * 90, 0, 32));
  const fit = (k, q, to, up) => { let x = -70, y = 70; for (let i = 0; i < 8; i++) { const m = (x + y) / 2; p[k] = m; if (quant(lumas(l, p), q) < to === up) x = m; else y = m; } p[k] = Math.round((x + y) / 2); };
  fit('wh', 0.992, 0.955, true); fit('bl', 0.008, 0.022, true);
  p.exp = Math.round(p.exp * 20) / 20; p.vib = 8;
  return Object.fromEntries(['temp', 'tint', 'exp', 'con', 'hi', 'sh', 'wh', 'bl', 'vib'].map((k) => [k, p[k]]));
}

/** a の絵を b の絵の色合いに近づけるカーブ */
export function matchCurves(a, b) {
  const A = thin(a, 4000), B = thin(b, 4000), out = {};
  if (A.length < 20 || B.length < 20) return null;
  ['cr', 'cg', 'cb'].forEach((k, i) => {
    const x = A.map((c) => c[i]).sort((p, q) => p - q), y = B.map((c) => c[i]).sort((p, q) => p - q), pts = [];
    for (const q of [0.02, 0.12, 0.3, 0.5, 0.7, 0.88, 0.98]) { const u = quant(x, q), v = u + (quant(y, q) - u) * 0.9; if (!pts.length || u - pts.at(-1)[0] > 0.07) pts.push([u, Math.max(v, pts.at(-1)?.[1] ?? 0)]); }
    const f = pts[0], e = pts.at(-1), R = (v) => Math.round(clamp(v, 0, 1) * 1000) / 1000;
    out[k] = [...(f[0] > 0.03 ? [[0, R(f[0] > 0.001 ? f[1] * 0.35 : f[1])]] : []), ...pts, ...(e[0] < 0.97 ? [[1, R(Math.max(e[1], e[1] + (1 - e[0]) * 0.8))]] : [])].map(([u, v]) => [R(u), R(v)]);
    out[k][0][0] = 0; out[k].at(-1)[0] = 1;
  });
  return out;
}
