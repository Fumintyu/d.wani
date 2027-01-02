// 音楽の長さを変える計算。拍ごとの響きを比べて似ている所どうしをつなぎ、決めた長さになる並べ方を選ぶ。
// 画面にも素材にも触らないので、これだけで試せる

import { FFT } from './dsp.js';
import { clamp } from './util.js';

/** 拍が見つからない曲のための、等間隔の区切り */
export const grid = (sec, step = 0.5) => Array.from({ length: Math.max(0, Math.floor((sec - 0.1) / step)) }, (_, i) => 0.1 + i * step);

const SLOTS = 4, BANDS = 9;
/**
 * 拍ごとの特徴。x … 1本にした音、rate … 1秒の数（12000くらい）、beats … 拍の時刻（秒）
 * ch は音の高さ12種類の強さ、tm は拍を4つに分けたそれぞれの音色（低い音から高い音まで、dB）
 */
export async function portrait(x, rate, beats, tick) {
  const n = beats.length, per = n > 1 ? (beats[n - 1] - beats[0]) / (n - 1) : 0.5, edge = (i) => beats[i] ?? beats[n - 1] + per * (i - n + 1), out = beats.map(() => ({ ch: new Float32Array(12), tm: new Float32Array(SLOTS * BANDS) }));
  const pass = async (N, hop, put, k0, k1) => {
    const fft = new FFT(N), win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)), re = new Float64Array(N), im = new Float64Array(N), count = Math.max(0, Math.floor((x.length - N) / hop) + 1);
    let b = 0;
    for (let f = 0; f < count; f++) {
      const t = (f * hop + N / 2) / rate;
      while (b < n && t >= edge(b + 1)) b++;
      if (b >= n) break;
      if (t < edge(b)) continue;
      for (let i = 0; i < N; i++) { re[i] = x[f * hop + i] * win[i]; im[i] = 0; }
      fft.run(re, im);
      put(out[b], re, im, N, (t - edge(b)) / (edge(b + 1) - edge(b)));
      if (f % 300 === 299) await tick?.(k0 + (k1 - k0) * (f / count));
    }
  };
  // 音の高さ。となり合う半音を見分けられるよう、長めに区切って見る
  await pass(4096, 1024, (o, re, im, N) => { for (let k = Math.ceil((110 * N) / rate), e = Math.min(N / 2, (2200 * N) / rate); k < e; k++) { const p = 12 * Math.log2((k * rate) / N / 440) + 69, near = Math.round(p), w = 1 - Math.abs(p - near) * 1.6; if (w > 0) o.ch[((near % 12) + 12) % 12] += w * Math.hypot(re[k], im[k]); } }, 0, 0.5);
  // 音色とリズム。短く区切って見る
  const hits = out.map(() => new Uint16Array(SLOTS)), cut = (N) => Array.from({ length: BANDS + 1 }, (_, i) => Math.round((50 * (Math.min(5500, rate * 0.46) / 50) ** (i / BANDS) * N) / rate)), at = new Map(out.map((o, i) => [o, i]));
  let E = null;
  await pass(512, 192, (o, re, im, N, u) => { E ||= cut(N); const q = Math.min(SLOTS - 1, Math.floor(u * SLOTS)); hits[at.get(o)][q]++; for (let b = 0; b < BANDS; b++) { let s = 0; for (let k = E[b]; k < Math.max(E[b] + 1, E[b + 1]); k++) s += re[k] ** 2 + im[k] ** 2; o.tm[q * BANDS + b] += s / Math.max(1, E[b + 1] - E[b]); } }, 0.5, 1);
  out.forEach((o, i) => {
    let s = 0;
    for (let k = 0; k < 12; k++) { o.ch[k] = Math.sqrt(o.ch[k]); s += o.ch[k] ** 2; }
    s = Math.sqrt(s); o.loud = s;
    for (let k = 0; k < 12; k++) o.ch[k] = s > 1e-6 ? o.ch[k] / s : 0;
    for (let q = 0; q < SLOTS; q++) for (let b = 0; b < BANDS; b++) o.tm[q * BANDS + b] = 10 * Math.log10(1e-6 + o.tm[q * BANDS + b] / Math.max(1, hits[i][q]));
  });
  return out;
}

/** 拍どうしのちがいの表。0 … 同じ、1 … 曲の中のふつうの2か所くらい */
function table(fs) {
  const n = fs.length, D = new Float32Array(n * n), some = (f) => { const l = []; for (let i = 0; i < 400; i++) { const a = (i * 7919) % n, b = (i * 104729 + 13) % n; if (a !== b) l.push(f(a, b)); } l.sort((p, q) => p - q); return Math.max(1e-3, l[l.length >> 1] || 1); };
  const dc = (a, b) => { let s = 0; for (let k = 0; k < 12; k++) s += fs[a].ch[k] * fs[b].ch[k]; return 1 - s; }, dt = (a, b) => { let s = 0; const p = fs[a].tm, q = fs[b].tm; for (let k = 0; k < p.length; k++) { const d = p[k] - q[k]; s += d * d; } return Math.sqrt(s / p.length); };
  const mc = Math.max(0.03, some(dc)), mt = Math.max(1.5, some(dt));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) D[i * n + j] = D[j * n + i] = 0.5 * (dc(i, j) / mc + dt(i, j) / mt);
  return D;
}

/** 曲を調べた結果。beats は拍の時刻、sec は曲の長さ（秒） */
export function study(x, rate, beats, fs, sec) {
  const n = beats.length, D = table(fs), LOOK = [[-1, 1], [0, 1], [1, 0.5], [-2, 0.5], [2, 0.3], [-3, 0.3]];
  /** 「i の直前まで鳴らして、j から続ける」ときの、つなぎ目の目立ちやすさ */
  const gap = (i, j) => { let s = 0, w = 0; for (const [d, k] of LOOK) { const a = i + d, b = j + d; if (a < 0 || b < 0 || a >= n || b >= n) continue; s += k * D[a * n + b]; w += k; } return s / w; };
  return { x, rate, beats, sec, n, gap, fits: new Map(), per: (beats[n - 1] - beats[0]) / (n - 1) };
}

/** 拍 i と j のまわりの音を重ねて、ぴったり合うずれ（秒）をさがす */
export function align({ x, rate, beats, fits }, i, j, reach = 0.025) {
  const key = `${i},${j}`, hit = fits?.get(key);
  if (hit) return hit;
  const a = Math.round((beats[i] - 0.04) * rate), b = Math.round((beats[j] - 0.04) * rate), n = Math.round(0.14 * rate), R = Math.round(reach * rate);
  let best = -2, at = 0, real = 0;
  for (let d = -R; d <= R; d++) {
    let s = 0, p = 1e-9, q = 1e-9;
    for (let k = 0; k < n; k++) { const u = x[a + k] || 0, v = x[b + d + k] || 0; s += u * v; p += u * u; q += v * v; }
    const c = s / Math.sqrt(p * q), v = c - (0.15 * Math.abs(d)) / R; // 似たようなら、ずらさないほうを選ぶ
    if (v > best) { best = v; at = d; real = c; }
  }
  const r = { d: at / rate, same: real };
  fits?.set(key, r);
  return r;
}

/**
 * 決めた長さ want（秒）になる並べ方をさがす。avoid … 使いたくないつなぎ目の集まり（別のつなぎ方を出すとき）
 * 長くなりすぎたときは、曲の終わりの余韻（最後の拍のあと）の半分までなら切ってよいことにする
 * 答え … { parts: [{ a, b }]（元の曲の秒）, joins: [{ t: できあがりの秒, i, j, cost, same }], sec, cost }。つなげなければ null
 */
export function arrange(q, want, { avoid = [], run = 8 } = {}) {
  const { n, beats, sec, per, gap } = q, N = n - 1, tail = sec - beats[N], head = beats[0];
  if (N < 8) return null;
  const L = Math.max(2, Math.min(run, Math.floor(N / 3), Math.floor((want - head - tail) / per / 2.5))), K = Math.round((want - head - tail) / per), K1 = K + 6, W = N + 1;
  if (K < L * 2 || K1 * W > 9e6) return null;
  // つなぎ先の候補。小節の中の位置（4拍の何拍目か）がそろうものを選びやすくする
  const cand = Array.from({ length: W }, () => []), EACH = 0.12, back = want < sec ? 0.08 : 0; // 短くするときは、同じ所をくり返すより、先へ進むほうを選ぶ
  for (let i = L; i <= N; i++) {
    const l = [];
    for (let j = 0; j <= N - L; j++) {
      if (Math.abs(i - j) < 4) continue;
      const m = (((i - j) % 4) + 4) % 4;
      let c = gap(i, j) + (m === 0 ? 0 : m === 2 ? 0.25 : 0.6) + (j < i ? back : 0);
      for (const [u, v] of avoid) if (Math.abs(u - i) < 4 && Math.abs(v - j) < 4) c += 0.6;
      l.push([j, c]);
    }
    l.sort((a, b) => a[1] - b[1]);
    cand[i] = l.slice(0, 14);
  }
  const cost = new Float32Array((K1 + 1) * W).fill(Infinity), from = new Int32Array((K1 + 1) * W).fill(-1), step = (k, i, c, p) => { const at = k * W + i; if (c < cost[at]) { cost[at] = c; from[at] = p; } };
  cost[0] = 0;
  for (let k = 0; k < K1; k++) for (let i = 0; i <= N; i++) {
    const p = k * W + i, c = cost[p];
    if (c === Infinity) continue;
    if (i < N) step(k + 1, i + 1, c, p);
    // つないだあとは、L 拍つづけて鳴らす（細切れにしない）
    if (k >= L && k + L <= K1) for (const [j, d] of cand[i]) step(k + L, j + L, c + d + EACH, p);
  }
  let best = null;
  for (let k = Math.max(L * 2, K - 6); k <= K1; k++) {
    const c = cost[k * W + N];
    if (c === Infinity) continue;
    const joins = [];
    for (let at = k * W + N; from[at] >= 0; at = from[at]) { const p = from[at], k0 = Math.floor(p / W), i0 = p - k0 * W, k2 = Math.floor(at / W), i2 = at - k2 * W; if (k2 - k0 !== 1) joins.unshift({ i: i0, j: i2 - L }); }
    const parts = [];
    let a = 0, t = 0;
    for (const x of joins) {
      const al = align(q, x.i, x.j), lead = Math.min(0.03, beats[x.j] + al.d), b = beats[x.i] - lead; // 出だしの音をつぶさないよう、拍の少し前でつなぐ
      Object.assign(x, { same: al.same, cost: gap(x.i, x.j) });
      parts.push({ a, b }); t += b - a; x.t = t; a = beats[x.j] + al.d - lead;
    }
    parts.push({ a, b: sec }); t += sec - a;
    const over = t - want, score = c + Math.abs(over) * 0.18 + Math.max(0, over - tail * 0.5) * 1.5;
    if (!best || score < best.score) best = { parts, joins, sec: t, cost: joins.length ? Math.max(...joins.map((x) => x.cost)) : 0, score };
  }
  return best;
}
