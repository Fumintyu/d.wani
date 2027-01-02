// 手ぶれ補正。素材を調べて得たコマごとの動きを持っておき、なめらかにした道すじとの差だけ絵を動かす。
// 強さはあとから変えられる（調べ直さなくてよい）。

import { smooth } from './analyze.js';
import { clamp, uid } from './util.js';

const Q = [20000, 20000, 30000, 30000]; // ずれ（画面の幅に対する割合）・回転・拡大を、整数で持つときの細かさ
const K = 5;

/**
 * 動きの並びを、短い文字列にして持つ。list は [{ t, x, y, a, s }…]。
 * t は素材の秒、ほかは前のコマからの動き（x・y は画面の幅に対する割合）
 */
export function packPath(list) {
  const o = new Int16Array(list.length * K), rest = [0, 0, 0, 0], t0 = list[0].t;
  let at = 0;
  list.forEach((m, i) => {
    const d = clamp(Math.round((m.t - t0) * 10000) - at, 0, 65535);
    at += d; o[i * K] = d;
    [m.x, m.y, m.a, Math.log1p(m.s)].forEach((v, j) => { const w = v * Q[j] + rest[j], n = clamp(Math.round(w), -32767, 32767); rest[j] = clamp(w - n, -1, 1); o[i * K + 1 + j] = n; });
  });
  const b = new Uint8Array(o.buffer);
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return { id: uid(), t0, v: btoa(s) };
}
/**
 * コマの時刻 t と、最初のコマから見た動き p を取り出す。p は [x, y, re, im] の4本。
 * re・im は、拡大 k と回転 a を1つの複素数 k·e^(ia) で表したもの
 */
export function unpackPath({ v, t0 }) {
  const s = atob(v), b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  const o = new Int16Array(b.buffer), n = Math.floor(o.length / K), t = new Float64Array(n), p = [0, 1, 2, 3].map(() => new Float64Array(n));
  let at = 0, x = 0, y = 0, re = 1, im = 0;
  for (let i = 0; i < n; i++) {
    at += o[i * K] & 65535; t[i] = t0 + at / 10000;
    const [dx, dy, a, g] = Q.map((q, j) => o[i * K + 1 + j] / q), k = Math.exp(g), c = k * Math.cos(a), d = k * Math.sin(a);
    [x, y] = [c * x - d * y + dx, d * x + c * y + dy]; [re, im] = [c * re - d * im, d * re + c * im];
    p[0][i] = x; p[1][i] = y; p[2][i] = re; p[3][i] = im;
  }
  return { n, t, p };
}
/** t 秒目に映っているコマの番号（t 以前でいちばん後ろのもの） */
function indexAt(t, v) { let lo = 0, hi = t.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t[m] <= v + 0.0012) lo = m; else hi = m - 1; } return lo; }

/**
 * 補正 [x, y, a, s]（x・y は幅に対する割合）で、ふちが見えなくなる拡大率。r は 高さ/幅。
 * 絵は「回して・拡大縮小して・ずらして」から、全体を拡大する
 */
function needOf(x, y, a, s, r) {
  const c = Math.cos(a), n = Math.sin(a), k = Math.exp(s), cx = x * c + y * n, cy = y * c - x * n, one = (p, q, h) => { const d = h * k + (p > 0 ? q : -q); return d > 1e-6 ? Math.abs(p) / d : 99; };
  let z = 0;
  for (const u of [-0.5, 0.5]) for (const v of [-r / 2, r / 2]) z = Math.max(z, one(u * c + v * n, cx, 0.5), one(v * c - u * n, cy, r / 2));
  return z;
}

const paths = new Map(), plans = new Map();
const keep = (map, key, v, max) => { map.set(key, v); if (map.size > max) map.delete(map.keys().next().value); return v; };
/** コマごとの補正をまとめて計算する（同じ設定なら使い回す） */
function plan(d, { mode, sm, cap, r, from, to }) {
  const key = `${d.id}|${mode}|${sm}|${cap}|${r.toFixed(4)}|${from.toFixed(3)}|${to.toFixed(3)}`, hit = plans.get(key);
  if (hit) return hit;
  const { n, t, p } = paths.get(d.id) || keep(paths, d.id, unpackPath(d), 8), dt = n > 1 ? (t[n - 1] - t[0]) / (n - 1) : 1, i0 = indexAt(t, from), i1 = Math.max(i0, indexAt(t, to)), sigma = (0.08 + 2.2 * (sm / 100) ** 2) / dt;
  // ならした動き S と、実際の動き A の差（S・A の逆）が、そのコマにかける補正になる
  const S = p.map((l) => { if (mode !== 1) return smooth(l, sigma); let m = 0; for (let i = i0; i <= i1; i++) m += l[i]; return new Float64Array(n).fill(m / (i1 - i0 + 1)); }), c = [0, 1, 2, 3].map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) { const d = p[2][i] ** 2 + p[3][i] ** 2, re = (S[2][i] * p[2][i] + S[3][i] * p[3][i]) / d, im = (S[3][i] * p[2][i] - S[2][i] * p[3][i]) / d; c[0][i] = S[0][i] - (re * p[0][i] - im * p[1][i]); c[1][i] = S[1][i] - (im * p[0][i] + re * p[1][i]); c[2][i] = Math.atan2(im, re); c[3][i] = Math.log(Math.hypot(re, im)); }
  // 拡大しすぎになる所は、補正のほうを弱める。急に変わって見えないよう、前後もなだらかにつなぐ
  const g = new Float64Array(n).fill(1), need = (i, k) => needOf(c[0][i] * k, c[1][i] * k, c[2][i] * k, c[3][i] * k, r);
  let over = false;
  for (let i = i0; i <= i1; i++) if (need(i, 1) > cap) { let a = 0, b = 1; for (let q = 0; q < 14; q++) { const m = (a + b) / 2; if (need(i, m) > cap) b = m; else a = m; } g[i] = a; over = true; }
  if (over) {
    const w = Math.max(1, Math.round(0.6 / dt)), low = new Float64Array(n), q = [];
    for (let i = 0, j = 0; i < n; i++) { for (; j < Math.min(n, i + w + 1); j++) { while (q.length && g[q[q.length - 1]] >= g[j]) q.pop(); q.push(j); } while (q[0] < i - w) q.shift(); low[i] = g[q[0]]; }
    const sum = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + low[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - w), b = Math.min(n, i + w + 1), k = (sum[b] - sum[a]) / (b - a); for (const l of c) l[i] *= k; }
  }
  let zoom = 1;
  for (let i = i0; i <= i1; i++) zoom = Math.max(zoom, need(i, 1));
  return keep(plans, key, { c, t, zoom: Math.min(zoom * 1.002, cap * 1.01) }, 12);
}

/** 素材の src 秒目での補正。{ x, y（幅に対する割合）, a, k, zoom } */
export function stabAt(d, p, { src, from, to, ratio }) {
  if (!d?.v) return null;
  const q = plan(d, { mode: p.mode, sm: p.sm, cap: p.edge === 0 ? Math.max(1, p.cap / 100) : 9, r: ratio, from, to }), i = indexAt(q.t, src), [x, y, a, s] = q.c.map((l) => l[i]);
  return { x, y, a, k: Math.exp(s), zoom: p.edge === 0 ? q.zoom : 1 };
}
/** 補正 c で、絵の中の点（0〜1）がどこへ動くか。back なら逆向き */
export function stabPoint(c, [u, v], r, back = false) {
  if (!c) return [u, v];
  const n = Math.sin(c.a), m = Math.cos(c.a), { k, zoom: z } = c;
  let x = u - 0.5, y = (v - 0.5) * r;
  if (back) { x = (x / z - c.x) / k; y = (y / z - c.y) / k; return [x * m + y * n + 0.5, (y * m - x * n) / r + 0.5]; }
  return [((x * m - y * n) * k + c.x) * z + 0.5, (((x * n + y * m) * k + c.y) * z) / r + 0.5];
}
