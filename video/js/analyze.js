// 自動処理の計算。画面には触らず、数だけを扱う。

import { FFT } from './dsp.js';
import { clamp } from './util.js';

const toDb = (v) => 20 * Math.log10(Math.max(1e-5, v));
const median = (l) => { const a = [...l].sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; };

// ---- 静かな所 --------------------------------------------------------------

/** 静かさの境目（dB）を、音の大きさの散らばりから決める。lv は 0〜1 の並び（調べない所は null） */
export function guessLevel(lv) {
  const l = lv.filter((v) => v !== null).map(toDb).sort((a, b) => a - b);
  if (!l.length) return -40;
  const at = (k) => l[Math.floor((l.length - 1) * k)], lo = Math.max(-70, at(0.08)), hi = at(0.92);
  return clamp(Math.round(lo + (hi - lo) * 0.35), -60, -16);
}

/**
 * 静かな所の範囲 [{ a, b }]（番号。b は含まない）。min より短いものは数えず、両わきに pad だけ残す。
 * blip 以下の短い物音は、静かなうちに入れる
 */
export function quiet(lv, { thr, min, pad = 0, blip = 0 }) {
  const t = 10 ** (thr / 20), n = lv.length, s = Uint8Array.from(lv, (v) => (v === null ? 2 : v >= t ? 1 : 0)), out = [];
  const runs = (fn) => { for (let i = 0; i < n;) { let j = i + 1; while (j < n && s[j] === s[i]) j++; fn(i, j); i = j; } };
  if (blip > 0) runs((i, j) => { if (s[i] === 1 && j - i <= blip && (i === 0 || s[i - 1] === 0) && (j === n || s[j] === 0)) s.fill(0, i, j); });
  runs((i, j) => {
    if (s[i] !== 0 || j - i < min) return;
    const a = i > 0 && s[i - 1] === 1 ? i + pad : i, b = j < n && s[j] === 1 ? j - pad : j;
    if (b > a) out.push({ a, b });
  });
  return out;
}

/** 話している所の範囲。長すぎるものは、途中のいちばん静かな所で分ける */
export function spoken(lv, { thr, gap, min, max, pad = 0 }) {
  const t = 10 ** (thr / 20), n = lv.length, out = [];
  let a = -1, last = -1;
  for (let i = 0; i <= n; i++) {
    if (i < n && lv[i] !== null && lv[i] >= t) { if (a < 0) a = i; last = i; continue; }
    if (a >= 0 && (i === n || i - last > gap || lv[i] === null)) { if (last + 1 - a >= min) out.push({ a, b: last + 1 }); a = -1; }
  }
  const cut = ({ a, b }) => {
    if (b - a <= max) return [{ a, b }];
    // 端に寄りすぎない範囲で、音がいちばん小さくなる所をさがす
    const lo = Math.floor(a + Math.min(max * 0.35, (b - a) * 0.3)), hi = Math.ceil(Math.min(a + max, b - (b - a) * 0.15));
    let best = lo, v = Infinity;
    for (let i = lo; i < hi; i++) { let m = 0; for (let j = i - 2; j <= i + 2; j++) m += lv[clamp(j, a, b - 1)] || 0; m *= 1 + 0.25 * Math.abs((i - a) / (b - a) - 0.5); if (m < v) { v = m; best = i; } }
    return [{ a, b: best }, ...cut({ a: best, b })];
  };
  const list = out.flatMap(cut);
  return list.map((x, i) => ({ a: Math.max(i ? list[i - 1].b : 0, x.a - pad), b: Math.min(i + 1 < list.length ? Math.max(x.b, list[i + 1].a - pad) : n, x.b + pad) }));
}

// ---- 場面の変わり目 --------------------------------------------------------

/** 前のコマとのちがい（0〜1）を出していく。色の割合と、場所ごとの明るさの両方を見る */
export class Differ {
  #hist = null; #cell = null;
  constructor(w, h) { this.w = w; this.h = h; this.cx = 12; this.cy = Math.max(4, Math.round((12 * h) / w)); }
  push(d) {
    const { w, h, cx, cy } = this, hist = new Float32Array(125), cell = new Float32Array(cx * cy * 3), n = w * h;
    for (let y = 0, i = 0; y < h; y++) {
      const cj = Math.floor((y * cy) / h) * cx;
      for (let x = 0; x < w; x++, i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2], c = (cj + Math.floor((x * cx) / w)) * 3; hist[((r * 5) >> 8) * 25 + ((g * 5) >> 8) * 5 + ((b * 5) >> 8)]++; cell[c] += r; cell[c + 1] += g; cell[c + 2] += b; }
    }
    const per = n / (cx * cy);
    for (let i = 0; i < cell.length; i++) cell[i] /= per;
    let v = 0;
    if (this.#hist) {
      let a = 0, b = 0;
      for (let i = 0; i < 125; i++) a += Math.abs(hist[i] - this.#hist[i]);
      for (let i = 0; i < cell.length; i++) b += Math.abs(cell[i] - this.#cell[i]);
      v = 0.5 * (a / (2 * n)) + 0.5 * Math.min(1, b / cell.length / 70);
    }
    this.#hist = hist; this.#cell = cell;
    return v;
  }
}
/** ちがいの並びから、場面が変わったコマの番号を選ぶ。sens は 0（大きな変化だけ）〜1（小さな変化も） */
export function cutsOf(d, sens = 0.5, apart = 6) {
  const need = 0.42 * (0.14 ** clamp(sens, 0, 1)), out = [];
  for (let i = 1; i < d.length; i++) {
    if (d[i] < need) continue;
    const near = [];
    let top = true;
    for (let j = Math.max(1, i - 15); j <= Math.min(d.length - 1, i + 15); j++) if (j !== i) { near.push(d[j]); if (Math.abs(j - i) <= apart && (d[j] > d[i] || (d[j] === d[i] && j < i))) top = false; }
    // ずっと激しく動いている場面では、まわりより飛びぬけて大きいときだけ
    if (top && d[i] > median(near) * 3 + 0.02) out.push(i);
  }
  return out;
}

// ---- 拍 --------------------------------------------------------------------

const HOP = 128, WIN = 1024;
/** 音（モノラル）から、音の出だしの強さの並びを作る。rate は 12000 くらい */
export async function onsets(x, rate, tick) {
  const fft = new FFT(WIN), win = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN)), n = Math.max(1, Math.floor((x.length - WIN) / HOP) + 1), B = 26;
  const edge = Array.from({ length: B + 1 }, (_, i) => Math.max(1, Math.round((40 * (Math.min(5000, rate * 0.45) / 40) ** (i / B) * WIN) / rate)));
  for (let i = 1; i <= B; i++) edge[i] = Math.max(edge[i], edge[i - 1] + 1);
  const all = new Float32Array(n), low = new Float32Array(n), re = new Float64Array(WIN), im = new Float64Array(WIN);
  let prev = null, older = null;
  for (let f = 0; f < n; f++) {
    for (let i = 0; i < WIN; i++) { re[i] = (x[f * HOP + i] || 0) * win[i]; im[i] = 0; }
    fft.run(re, im);
    const band = new Float32Array(B);
    for (let b = 0; b < B; b++) { let s = 0; for (let k = edge[b]; k < edge[b + 1]; k++) s += Math.hypot(re[k], im[k]); band[b] = Math.log1p((s / (edge[b + 1] - edge[b])) * 8); }
    if (older) for (let b = 0; b < B; b++) { const d = Math.max(0, band[b] - older[b]); all[f] += d; if (b < 7) low[f] += d; }
    older = prev; prev = band;
    if (f % 400 === 399) await tick?.(f / n);
  }
  return { all, low, per: rate / HOP, lag: (WIN * 0.5) / HOP };
}
/** まわりの平均を引いて、大きさをそろえる */
function even(o, per) {
  const n = o.length, r = Math.round(per * 0.6), sum = new Float64Array(n + 1), out = new Float32Array(n);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + o[i];
  let sq = 0;
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - r), b = Math.min(n, i + r + 1); out[i] = Math.max(0, o[i] - (sum[b] - sum[a]) / (b - a)); sq += out[i] ** 2; }
  const k = 1 / (Math.sqrt(sq / n) || 1);
  for (let i = 0; i < n; i++) out[i] *= k;
  return out;
}
/** 拍をさがす。{ bpm, beats: [秒], down: 小節の頭の番号（0〜3）, sure: 確かさ 0〜1 } */
export function beatsOf({ all, low, per, lag }) {
  const o = even(all, per), n = o.length, none = { bpm: 0, beats: [], down: 0, sure: 0 };
  if (n < per * 2) return none;
  const ac = (L) => { let s = 0; for (let i = L; i < n; i++) s += o[i] * o[i - L]; return s / (n - L); }, zero = ac(0) || 1e-9;
  const lo = Math.floor((60 / 210) * per), hi = Math.min(Math.ceil((60 / 50) * per), (n / 3) | 0), r = new Float32Array(hi * 2 + 3);
  for (let L = lo - 1; L < r.length; L++) if (L > 0 && L < n - 2) r[L] = Math.max(0, ac(L) / zero);
  let best = 0, P = 0;
  for (let L = lo; L <= hi; L++) { const w = Math.exp(-0.5 * (Math.log2(((60 * per) / L) / 118) / 0.75) ** 2), v = (r[L] + 0.5 * Math.max(r[L * 2] || 0, r[L * 2 - 1] || 0, r[L * 2 + 1] || 0)) * w; if (v > best) { best = v; P = L; } }
  if (!P || best < 0.02) return none;
  // となりとの大きさから、番号の間の細かい位置まで求める。倍の長さでも測ってさらに細かくする
  const peak = (L) => { const a = ac(L - 1), b = ac(L), c = ac(L + 1), d = a - 2 * b + c; return L + (d < 0 ? clamp((0.5 * (a - c)) / d, -0.5, 0.5) : 0); };
  let p = peak(P);
  for (let m = 2; m <= 16 && P * m < n / 2; m *= 2) { const c = Math.round(p * m); let t = c, v = -1; for (let L = c - 2; L <= c + 2; L++) { const q = ac(L); if (q > v) { v = q; t = L; } } p = peak(t) / m; }
  // 強い出だしを通りながら、同じ間隔で進む道をさがす
  const C = new Float32Array(n), from = new Int32Array(n).fill(-1), A = 90;
  const log = []; for (let d = 0; d <= Math.ceil(p * 2); d++) log[d] = d < p / 2 ? Infinity : A * Math.log(d / p) ** 2;
  for (let i = 0; i < n; i++) {
    let v = 0, k = -1;
    for (let d = Math.ceil(p / 2); d <= Math.floor(p * 2) && d <= i; d++) { const s = C[i - d] - log[d]; if (s > v) { v = s; k = i - d; } }
    C[i] = o[i] + v; from[i] = k;
  }
  let end = n - 1, top = -1;
  for (let i = Math.max(0, Math.floor(n - p * 1.5)); i < n; i++) if (C[i] > top) { top = C[i]; end = i; }
  const idx = [];
  for (let i = end; i >= 0; i = from[i]) idx.push(i);
  idx.reverse();
  // 最初の拍より前にも、同じ間隔で足す
  while (idx.length > 1 && idx[0] - p > 0) idx.unshift(Math.round(idx[0] - p));
  const score = [0, 0, 0, 0], l2 = even(low, per);
  idx.forEach((i, k) => { score[k % 4] += Math.max(l2[i] || 0, l2[i - 1] || 0, l2[i + 1] || 0); });
  const fine = (i) => { const a = o[i - 1] || 0, b = o[i], c = o[i + 1] || 0, d = a - 2 * b + c; return i + (d < 0 ? clamp((0.5 * (a - c)) / d, -0.5, 0.5) : 0); };
  const gaps = idx.slice(1).map((v, i) => v - idx[i]), on = idx.reduce((a, i) => a + Math.max(o[i], o[i - 1] || 0, o[i + 1] || 0), 0) / (idx.length || 1);
  return { bpm: (60 * per) / (gaps.length > 7 ? (idx.at(-1) - idx[0]) / gaps.length : p), beats: idx.map((i) => (fine(i) + lag) / per), down: score.indexOf(Math.max(...score)), sure: clamp((on - 1) / 3, 0, 1) };
}

// ---- 2つの音の重なり -------------------------------------------------------

/**
 * 同じ場所で録った2つの音のずれをさがす。b の頭が、a の何番目にあたるか。
 * score は、いちばん合う所がどれだけ飛びぬけているか（5 くらいから信用できる）
 */
export function offsetOf(a, b, { from = -Infinity, to = Infinity } = {}) {
  const at = cross(a, b);
  let lag = 0, top = -Infinity, sum = 0, sq = 0, c = 0;
  for (let L = -b.length + 1; L < a.length; L++) { if (L < from || L > to) continue; const v = at(L); sum += v; sq += v * v; c++; if (v > top) { top = v; lag = L; } }
  const mean = sum / (c || 1), sd = Math.sqrt(Math.max(0, sq / (c || 1) - mean * mean)) || 1e-9;
  return { lag, score: (top - mean) / sd };
}
/** a と b を L だけずらしたときの似かたを返す関数を作る */
function cross(a, b) {
  const n = 2 ** Math.ceil(Math.log2(a.length + b.length)), fft = new FFT(n);
  const put = (x) => { const re = new Float64Array(n), im = new Float64Array(n); let m = 0; for (const v of x) m += v; m /= x.length || 1; for (let i = 0; i < x.length; i++) re[i] = x[i] - m; fft.run(re, im); return [re, im]; };
  const [ar, ai] = put(a), [br, bi] = put(b);
  // 周波数ごとの大きさを少しそろえると、低い音にだまされにくい
  for (let i = 0; i < n; i++) { const re = ar[i] * br[i] + ai[i] * bi[i], im = ai[i] * br[i] - ar[i] * bi[i], k = 1 / (Math.hypot(re, im) ** 0.5 + 1e-9); ar[i] = re * k; ai[i] = im * k; }
  fft.run(ar, ai, true);
  return (L) => ar[(L + n) % n];
}
/**
 * shapeOf の形にした2つの音が、いちばんよく合う所をさがす。rate は1秒あたりの数。{ lag, sure } を返す。
 * sure は「重なっている所の似かた（−1〜1）× √（重なる秒数）」。関係のない音では、長さによらず 0.7 くらいまでにしかならない
 */
export function matchOf(a, b, rate) {
  const at = cross(a, b), top = [], K = 12;
  for (let L = -b.length + 2; L < a.length - 1; L++) { // 似かたの山を、高いほうから K 個
    const v = at(L);
    if (!(v > at(L - 1) && v >= at(L + 1)) || (top.length === K && v <= top[K - 1].v)) continue;
    let i = top.length; while (i && top[i - 1].v < v) i--;
    top.splice(i, 0, { v, L }); if (top.length > K) top.pop();
  }
  const soft = (x) => Float32Array.from(x, (v, i) => ((x[i - 1] || 0) + 2 * v + (x[i + 1] || 0)) / 4), p = soft(a), q = soft(b);
  let best = { lag: 0, sure: 0 };
  for (const { L } of top) {
    const f = Math.max(0, L), t = Math.min(p.length, L + q.length), m = t - f;
    if (m < rate) continue; // 1秒も重ならない所は、当てにならない
    let mp = 0, mq = 0, pq = 0, pp = 0, qq = 0;
    for (let i = f; i < t; i++) { mp += p[i]; mq += q[i - L]; }
    mp /= m; mq /= m;
    for (let i = f; i < t; i++) { const x = p[i] - mp, y = q[i - L] - mq; pq += x * y; pp += x * x; qq += y * y; }
    const sure = (pq / (Math.sqrt(pp * qq) || 1e9)) * Math.sqrt(m / rate);
    if (sure > best.sure) best = { lag: L, sure };
  }
  return best;
}
/** 音の大きさの並びを、強弱の変わり方だけ残した形にする */
export function shapeOf(lv) {
  const l = Float32Array.from(lv, (v) => Math.max(-60, toDb(v || 0)) + 60), o = new Float32Array(l.length);
  for (let i = 2; i < l.length; i++) o[i] = Math.max(0, l[i] - l[i - 2]) + 0.15 * (l[i] - l[i - 1]);
  return o;
}

// ---- 画面全体の動き（手ぶれ） ----------------------------------------------

/** RGBA の絵を白黒にする */
export function gray(d, out) { for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return out; }

const SMALL = 4, BLOCK = 16, NEAR = 5, CHECK = 6;
/**
 * コマとコマの間で、画面がどれだけ動いたか（ずれ・回転・拡大）を測る。
 * 前のコマとだけ比べると小さな誤差がたまっていくので、6コマごとに少し前の1枚（基準のコマ）とも比べて、たまった分を返す
 */
export class Motion {
  #key = null; #prev = null; #est = null; #age = 0;
  constructor(w, h) { this.w = w; this.h = h; this.sw = Math.floor(w / SMALL); this.sh = Math.floor(h / SMALL); }
  #pack(g) { const { w, sw, sh } = this, o = new Uint8Array(sw * sh); for (let y = 0, i = 0; y < sh; y++) for (let x = 0; x < sw; x++, i++) { let s = 0; for (let a = 0; a < SMALL; a++) { const p = (y * SMALL + a) * w + x * SMALL; s += g[p] + g[p + 1] + g[p + 2] + g[p + 3]; } o[i] = s >> 4; } return { g, small: o, spots: null }; }
  #mark(k) { this.#key = k; this.#est = { re: 1, im: 0, x: 0, y: 0 }; this.#age = 0; }

  /**
   * 新しいコマ（白黒）を渡す。前のコマからの動き { x, y（画素）, a（ラジアン）, s（拡大率-1）, sure } を返す。
   * fix がついているときは、直前の fix.n コマにたまっていた誤差（均等に足して直す）
   */
  push(g) {
    const now = this.#pack(g), prev = this.#prev;
    this.#prev = now;
    const p = prev && this.#match(prev, now);
    if (!p) { this.#mark(now); return { x: 0, y: 0, a: 0, s: 0, sure: 0 }; }
    const e = this.#est, re = 1 + p.s, im = p.a;
    this.#est = { re: re * e.re - im * e.im, im: im * e.re + re * e.im, x: re * e.x - im * e.y + p.x, y: im * e.x + re * e.y + p.y };
    if (++this.#age % CHECK === 0) {
      const q = this.#match(this.#key, now), m = this.#est, near = q && q.sure > 0.5 && Math.hypot(q.x - m.x, q.y - m.y) < 3;
      if (near) { p.fix = { n: CHECK, x: q.x - m.x, y: q.y - m.y, a: Math.atan2(q.a, 1 + q.s) - Math.atan2(m.im, m.re), s: Math.hypot(1 + q.s, q.a) - Math.hypot(m.re, m.im) }; this.#est = { re: 1 + q.s, im: q.a, x: q.x, y: q.y }; }
      // 基準のコマから離れたら、いまのコマを新しい基準にする
      if (!near || this.#age >= 60 || Math.abs(m.x) > this.w * 0.07 || Math.abs(m.y) > this.h * 0.08) this.#mark(now);
    }
    return p;
  }
  #match(a, b) { return this.#solve(a.g, b.g, a.small, b.small, (a.spots ||= this.#pick(a.g))); }
  /** もようのはっきりした場所を、画面全体から選ぶ */
  #pick(g) {
    const { w, h } = this, out = [], nx = 14, ny = Math.max(5, Math.round((14 * h) / w)), m = NEAR + 14;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const cx = Math.round(m + ((w - BLOCK - m * 2) * (i + 0.5)) / nx), cy = Math.round(m + ((h - BLOCK - m * 2) * (j + 0.5)) / ny);
      let best = null;
      // 枠の中をいくつか試して、縦にも横にも濃淡のある所を採る
      for (const [ox, oy] of [[0, 0], [-7, -6], [7, -6], [-7, 6], [7, 6]]) {
        const x0 = clamp(cx + ox, m, w - BLOCK - m), y0 = clamp(cy + oy, m, h - BLOCK - m);
        let xx = 0, yy = 0, xy = 0;
        for (let y = y0; y < y0 + BLOCK; y += 2) for (let x = x0, p = y * w + x0; x < x0 + BLOCK; x += 2, p += 2) { const dx = g[p + 1] - g[p - 1], dy = g[p + w] - g[p - w]; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
        const e = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
        if (!best || e > best.e) best = { x: x0, y: y0, e };
      }
      if (best.e > 64 * 9) out.push(best);
    }
    return out;
  }
  #solve(p, g, ps, gs, spots) {
    const { w, h, sw, sh } = this, R = Math.round(sw * 0.13), Ry = Math.round(sh * 0.15);
    // まず縮めた絵で、大まかなずれをさがす
    let gx = 0, gy = 0, top = Infinity;
    for (let dy = -Ry; dy <= Ry; dy++) for (let dx = -R; dx <= R; dx++) {
      let s = 0, n = 0;
      for (let y = Math.max(0, -dy); y < Math.min(sh, sh - dy); y += 3) for (let x = Math.max(0, -dx), a = y * sw + x, b = (y + dy) * sw + x + dx; x < Math.min(sw, sw - dx); x += 2, a += 2, b += 2) { const v = ps[a] - gs[b]; s += v < 0 ? -v : v; n++; }
      const v = s / n + (Math.abs(dx) + Math.abs(dy)) * 0.01;
      if (v < top) { top = v; gx = dx; gy = dy; }
    }
    if (top > 42) return null; // 場面が変わっている
    gx *= SMALL; gy *= SMALL;
    const got = [], N = NEAR;
    /** 2つの絵の、ずらしたときのちがい。lim を超えたら途中でやめる */
    const cost = (x0, y0, dx, dy, lim) => { let s = 0; for (let y = 0; y < BLOCK && s < lim; y++) { let a = (y0 + y) * w + x0, b = (y0 + dy + y) * w + x0 + dx; for (const e = a + BLOCK; a < e; a++, b++) { const v = p[a] - g[b]; s += v * v; } } return s; };
    for (const { x: x0, y: y0 } of spots) {
      if (x0 + gx < N + 1 || y0 + gy < N + 1 || x0 + gx + BLOCK + N + 1 >= w || y0 + gy + BLOCK + N + 1 >= h) continue;
      let best = Infinity, ix = 0, iy = 0;
      for (let dy = -N; dy <= N; dy++) for (let dx = -N; dx <= N; dx++) { const s = cost(x0, y0, gx + dx, gy + dy, best); if (s < best) { best = s; ix = dx; iy = dy; } }
      if (Math.abs(ix) === N || Math.abs(iy) === N) continue;
      // となりとの差から、画素より細かいずれを出す。となりは最後まで計算する（途中でやめると片側にかたよる）
      const full = (dx, dy) => cost(x0, y0, gx + ix + dx, gy + iy + dy, Infinity), sub = (a, c) => { const d = a - 2 * best + c; return d > 0 ? clamp((0.5 * (a - c)) / d, -0.5, 0.5) : 0; };
      got.push({ x: x0 + BLOCK / 2 - w / 2, y: y0 + BLOCK / 2 - h / 2, u: gx + ix + sub(full(-1, 0), full(1, 0)), v: gy + iy + sub(full(0, -1), full(0, 1)), k: 1 / (1 + best / (BLOCK * BLOCK * 60)) });
    }
    if (got.length < 6) return { x: gx, y: gy, a: 0, s: 0, sure: 0.1 };
    return fit(got);
  }
}
/** ばらばらの動きから、多数派に合うずれ・回転・拡大を求める。手前を横切る人などは外れ値として効かなくなる */
export function fit(l) {
  let q = [median(l.map((p) => p.u)), median(l.map((p) => p.v)), 0, 0], sigma = Math.max(0.6, 1.5 * median(l.map((p) => Math.hypot(p.u - q[0], p.v - q[1]))));
  let inl = 0;
  for (let it = 0; it < 12; it++) {
    // u = tx + s*x - a*y,  v = ty + a*x + s*y を、重みつきの最小二乗で解く
    let W = 0, X = 0, Y = 0, U = 0, V = 0, Q = 0, A = 0, S = 0;
    const ws = l.map((p) => { const r = Math.hypot(p.u - (q[0] + q[3] * p.x - q[2] * p.y), p.v - (q[1] + q[2] * p.x + q[3] * p.y)); return p.k / (1 + (r / sigma) ** 2) ** 2; });
    l.forEach((p, i) => { const w = ws[i]; W += w; X += w * p.x; Y += w * p.y; U += w * p.u; V += w * p.v; });
    X /= W; Y /= W; U /= W; V /= W;
    l.forEach((p, i) => { const w = ws[i], x = p.x - X, y = p.y - Y, u = p.u - U, v = p.v - V; Q += w * (x * x + y * y); A += w * (x * v - y * u); S += w * (x * u + y * v); });
    const a = Q > 0 ? A / Q : 0, s = Q > 0 ? S / Q : 0, n = [U - s * X + a * Y, V - a * X - s * Y, a, s];
    const r = l.map((p) => Math.hypot(p.u - (n[0] + n[3] * p.x - n[2] * p.y), p.v - (n[1] + n[2] * p.x + n[3] * p.y)));
    q = n;
    sigma = clamp(1.5 * median(r), 0.12, 3);
    inl = r.filter((x) => x < 1).length / l.length;
  }
  return { x: q[0], y: q[1], a: q[2], s: q[3], sure: inl };
}

// ---- 1つのものを追いかける -------------------------------------------------

const T = 22;
/** 四角で囲んだものを、コマごとに探していく。座標は画素 */
export class Tracker {
  /** data … RGBA、box … { x, y（中心）, w, h } */
  constructor(w, h, data, box) { this.w = w; this.h = h; this.box = { ...box }; this.size = { w: box.w, h: box.h }; this.k = 1; this.v = [0, 0]; this.first = this.#take(data, box.x, box.y, 1, true); this.now = this.first; this.sure = 1; this.lost = 0; }
  /** 枠の中から、決まった数だけ色を拾う。smooth なら間の色も混ぜて正確に */
  #take(d, cx, cy, k, smooth, out = new Float32Array(T * T * 3)) {
    const { w, h, size } = this, sx = (size.w * k) / T, sy = (size.h * k) / T;
    for (let j = 0, o = 0; j < T; j++) for (let i = 0; i < T; i++, o += 3) {
      const x = clamp(cx + (i + 0.5 - T / 2) * sx - 0.5, 0, w - 1.001), y = clamp(cy + (j + 0.5 - T / 2) * sy - 0.5, 0, h - 1.001);
      if (!smooth) { const p = (Math.round(y) * w + Math.round(x)) * 4; out[o] = d[p]; out[o + 1] = d[p + 1]; out[o + 2] = d[p + 2]; continue; }
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, p = (yi * w + xi) * 4, q = p + w * 4, a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, e = fx * fy;
      for (let z = 0; z < 3; z++) out[o + z] = d[p + z] * a + d[p + 4 + z] * b + d[q + z] * c + d[q + 4 + z] * e;
    }
    return out;
  }
  /** 明るさのちがいに左右されない似かた（-1〜1） */
  static like(a, b) { let sa = 0, sb = 0; const n = a.length; for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; } sa /= n; sb /= n; let ab = 0, aa = 0, bb = 0; for (let i = 0; i < n; i++) { const x = a[i] - sa, y = b[i] - sb; ab += x * y; aa += x * x; bb += y * y; } return ab / Math.sqrt(aa * bb + 1e-6); }

  push(d) {
    const { box, size, w, h } = this, tmp = this.tmp || (this.tmp = new Float32Array(T * T * 3)), ease = this.lost ? 0.5 : 1;
    const score = (x, y, k, smooth) => { const t = this.#take(d, x, y, k, smooth, tmp); return 0.4 * Tracker.like(this.first, t) + 0.6 * Tracker.like(this.now, t); };
    const px = clamp(box.x + this.v[0] * ease, 0, w), py = clamp(box.y + this.v[1] * ease, 0, h), R = clamp(Math.max(size.w, size.h) * this.k * 0.7, 12, w * 0.14) * (1 + this.lost * 0.35), st = Math.max(1.5, R / 9);
    let best = { x: px, y: py, k: this.k, s: -2 };
    const look = (x, y, k, smooth, near) => { const s = score(x, y, k, smooth) - near; if (s > best.s) best = { x, y, k, s }; };
    for (let dy = -R; dy <= R; dy += st) for (let dx = -R; dx <= R; dx += st) look(px + dx, py + dy, this.k, false, 0.06 * ((dx * dx + dy * dy) / (R * R)));
    best.s = -2;
    { const c = { ...best }; for (const k of [0.95, 1, 1.053]) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) look(c.x + (dx * st) / 2.5, c.y + (dy * st) / 2.5, this.k * k, true, k === 1 ? 0 : 0.004); }
    for (let q = st / 4; q > 0.2; q /= 2) { const c = { ...best }; best.s = -2; for (const k of [0.99, 1, 1.01]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) look(c.x + dx * q, c.y + dy * q, c.k * k, true, k === 1 ? 0 : 0.0015); }
    const sub = (f) => { const a = f(-0.6), b = f(0), c = f(0.6), e = a - 2 * b + c; return e < 0 ? clamp((0.3 * (a - c)) / e, -0.6, 0.6) : 0; }, bx = best.x + sub((z) => score(best.x + z, best.y, best.k, true)), by = best.y + sub((z) => score(best.x, best.y + z, best.k, true));
    const s = score(bx, by, best.k, true);
    this.sure = s;
    if (s < 0.45) { this.lost++; this.v = [this.v[0] * 0.7, this.v[1] * 0.7]; this.box = { ...box, x: px, y: py }; return { ...this.box, k: this.k, sure: s, lost: this.lost }; } // かくれている間は、動いていた向きに少しだけ進める
    this.lost = 0;
    this.k = clamp(this.k + (best.k - this.k) * 0.7, 0.15, 8);
    this.v = [0.5 * this.v[0] + 0.5 * (bx - box.x), 0.5 * this.v[1] + 0.5 * (by - box.y)];
    this.box = { x: bx, y: by, w: size.w * this.k, h: size.h * this.k };
    if (s > 0.75) { const t = this.#take(d, bx, by, this.k, true); this.now = this.now.map((v, i) => v * 0.9 + t[i] * 0.1); }
    return { ...this.box, k: this.k, sure: s, lost: 0 };
  }
}

// ---- 値の並びを整える ------------------------------------------------------

/** なだらかにする。はしは折り返して、動いている向きが止まって見えないようにする */
export function smooth(l, sigma) {
  const n = l.length;
  if (sigma < 0.3 || n < 3) return Float64Array.from(l);
  const r = Math.ceil(sigma * 3), k = Float64Array.from({ length: r + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2)), sum = k[0] + 2 * k.slice(1).reduce((a, b) => a + b, 0), at = (i) => (i < 0 ? 2 * l[0] - l[Math.min(n - 1, -i)] : i >= n ? 2 * l[n - 1] - l[Math.max(0, 2 * n - 2 - i)] : l[i]), out = new Float64Array(n);
  for (let i = 0; i < n; i++) { let v = k[0] * l[i]; if (i >= r && i + r < n) for (let j = 1; j <= r; j++) v += k[j] * (l[i - j] + l[i + j]); else for (let j = 1; j <= r; j++) v += k[j] * (at(i - j) + at(i + j)); out[i] = v / sum; }
  return out;
}
/** 折れ線に近い所を間引いて、キーフレームの数を減らす。pts は [[t, v…]…] */
export function thin(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length), stack = [[0, pts.length - 1]];
  keep[0] = keep[pts.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop(), p = pts[a], q = pts[b];
    let top = 0, at = -1;
    for (let i = a + 1; i < b; i++) { const k = (pts[i][0] - p[0]) / (q[0] - p[0]); let e = 0; for (let j = 1; j < p.length; j++) e = Math.max(e, Math.abs(pts[i][j] - (p[j] + (q[j] - p[j]) * k))); if (e > top) { top = e; at = i; } }
    if (top > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * カメラマンのように、写すものを追う。少し動いただけでは止まったまま、大きくずれたら動きだす。
 * dead … 動きださない幅、tau … 追いつく速さ（番号の数）。前から・後ろからの両方で追って平均し、遅れを打ち消す
 */
export function chase(p, dead, tau) {
  const n = p.length, go = (at) => { let c = median(Array.from({ length: Math.min(n, 5) }, (_, i) => at(i))), on = false; const o = []; for (let i = 0; i < n; i++) { const e = at(i) - c; if (!on && Math.abs(e) > dead) on = true; if (on) { c += e * (1 - Math.exp(-1 / tau)); if (Math.abs(at(i) - c) < dead * 0.15) on = false; } o.push(c); } return o; }, a = go((i) => p[i]), b = go((i) => p[n - 1 - i]).reverse();
  return a.map((v, i) => (v + b[i]) / 2);
}

// ---- どこを写すか（画面の形を変えるとき） ----------------------------------

/** 目を引く所の中心（0〜1）。動き・はっきりした輪郭・肌の色を見る */
export class Interest {
  #prev = null;
  constructor(w, h) { this.w = w; this.h = h; }
  push(d) {
    const { w, h } = this, g = new Uint8Array(w * h), prev = this.#prev;
    gray(d, g);
    this.#prev = g;
    let sx = 0, sy = 0, sw = 0, move = 0;
    if (prev) { for (let i = 0; i < g.length; i += 3) move += Math.abs(g[i] - prev[i]); move /= g.length / 3; }
    const pan = clamp(1 - (move - 12) / 30, 0, 1), col = new Float64Array(w), row = new Float64Array(h); // 画面全体が動いているときは、動きを当てにしない
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const j = i * 4, r = d[j], gr = d[j + 1], b = d[j + 2], e = Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + w] - g[i - w]), m = prev ? Math.max(0, Math.abs(g[i] - prev[i]) - 8) * pan : 0, skin = r > 95 && gr > 40 && b > 20 && r > gr && r > b && r - Math.min(gr, b) > 15 && r - gr > 12 && r - gr < 90 ? 14 : 0;
      const cx = (x / w - 0.5) * 2, cy = (y / h - 0.5) * 2, v = (Math.min(60, e) * 0.35 + m * 2.2 + skin) * (1 - 0.35 * cx * cx - 0.25 * cy * cy); // 何もなければ、まん中寄り
      if (v > 6) { const q = v * v; sw += q; sx += q * x; sy += q * y; col[x] += q; row[y] += q; }
    }
    if (!sw) return { x: 0.5, y: 0.5, k: 0, col, row };
    return { x: sx / sw / w, y: sy / sw / h, k: Math.min(1, sw / (w * h * 60)), col, row };
  }
}
/** 幅 need（0〜1）の窓を、目を引くものがいちばん多く入る位置に置く。返り値は窓の中心 */
export function window1(col, need) {
  const n = col.length, m = Math.max(1, Math.round(n * need)), sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + col[i];
  let best = -1, a = 0, b = 0;
  for (let i = 0; i + m <= n; i++) { const v = sum[i + m] - sum[i]; if (v > best * 1.0005) { best = v; a = b = i; } else if (v > best * 0.9995) b = i; }
  return ((a + b) / 2 + m / 2) / n;
}
