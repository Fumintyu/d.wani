// 音のエフェクト。48kHz・左右2本の音を、少しずつ受け取ってその場で書きかえる。
//
// make() が返す処理は { set(p) 設定を変える, run(L, R) 書きかえる, latency 遅れ（サンプル数）, tail 余韻（秒） } を持つ。
// 遅れは Chain を使う側（audio.js）が打ち消すので、エフェクトをかけても音の位置はずれない。

import { clamp } from './util.js';

export const RATE = 48000;
const db = (x) => 10 ** (x / 20), toDb = (x) => 20 * Math.log10(Math.max(1e-9, x)), coef = (ms) => Math.exp(-1 / Math.max(1, (ms / 1000) * RATE));

// ---- 部品 ------------------------------------------------------------------

/** 2次フィルター。type … hp lp bp notch pk（山） ls（低い側の棚） hs（高い側の棚） */
export class Biquad {
  #z = new Float64Array(4);
  constructor(type = 'pk', f = 1000, q = 0.707, g = 0) { this.set(type, f, q, g); }
  set(type, f, q, g = 0) {
    const key = `${type}${f}|${q}|${g}`;
    if (key === this.key) return this;
    this.key = key;
    const w = (2 * Math.PI * clamp(f, 5, RATE * 0.49)) / RATE, c = Math.cos(w), s = Math.sin(w), a = s / (2 * Math.max(0.05, q)), A = 10 ** (g / 40), r = 2 * Math.sqrt(A) * a;
    const [b0, b1, b2, a0, a1, a2] = {
      hp: () => [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a],
      lp: () => [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a],
      bp: () => [a, 0, -a, 1 + a, -2 * c, 1 - a],
      notch: () => [1, -2 * c, 1, 1 + a, -2 * c, 1 - a],
      pk: () => [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A],
      ls: () => [A * (A + 1 - (A - 1) * c + r), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - r), A + 1 + (A - 1) * c + r, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - r],
      hs: () => [A * (A + 1 + (A - 1) * c + r), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - r), A + 1 - (A - 1) * c + r, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - r],
    }[type]();
    this.c = [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
    return this;
  }
  run(L, R) {
    const [b0, b1, b2, a1, a2] = this.c, z = this.#z;
    let [l1, l2, r1, r2] = z;
    for (let i = 0; i < L.length; i++) {
      const x = L[i] + 1e-20, y = b0 * x + l1;
      l1 = b1 * x - a1 * y + l2; l2 = b2 * x - a2 * y; L[i] = y;
      const u = R[i] + 1e-20, v = b0 * u + r1;
      r1 = b1 * u - a1 * v + r2; r2 = b2 * u - a2 * v; R[i] = v;
    }
    z[0] = l1; z[1] = l2; z[2] = r1; z[3] = r2;
  }
  /** f Hz での音量の変化（dB）。グラフを描くために使う */
  at(f) {
    const [b0, b1, b2, a1, a2] = this.c, w = (2 * Math.PI * f) / RATE, c1 = Math.cos(w), c2 = Math.cos(2 * w), s1 = Math.sin(w), s2 = Math.sin(2 * w);
    return 10 * Math.log10(Math.max(1e-12, ((b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2) / ((1 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2)));
  }
}
const many = (fs) => ({ run: (L, R) => { for (const f of fs) f.run(L, R); } });

/** 高速フーリエ変換（長さは2の累乗） */
export class FFT {
  constructor(n) {
    this.n = n;
    this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    const bits = Math.log2(n);
    this.rev = Uint32Array.from({ length: n }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); return r; });
  }
  run(re, im, inverse = false) {
    const { n, cos, sin, rev } = this, sg = inverse ? 1 : -1;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) for (let j = i, k = 0; j < i + half; j++, k += step) {
        const c = cos[k], s = sg * sin[k], a = re[j + half] * c - im[j + half] * s, b = re[j + half] * s + im[j + half] * c;
        re[j + half] = re[j] - a; im[j + half] = im[j] - b; re[j] += a; im[j] += b;
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
}

const N = 2048, HOP = 512, BINS = N / 2 + 1;
const WINDOW = Float64Array.from({ length: N }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)));
let fft = null;
/** 音を周波数ごとに分けて、それぞれの大きさ（gain）を変える処理の土台 */
class Spectral {
  latency = N; tail = 0;
  #in = [new Float64Array(N), new Float64Array(N)]; #acc = [new Float64Array(N), new Float64Array(N)]; #out = [new Float64Array(HOP), new Float64Array(HOP)]; #at = N - HOP;
  #re = new Float64Array(N); #im = new Float64Array(N);
  power = new Float64Array(BINS); gain = new Float64Array(BINS).fill(1);
  run(L, R) {
    const [a, b] = this.#in, [x, y] = this.#out;
    for (let i = 0; i < L.length; i++) {
      const k = this.#at - (N - HOP);
      a[this.#at] = L[i]; b[this.#at] = R[i]; L[i] = x[k]; R[i] = y[k];
      if (++this.#at === N) { this.#at = N - HOP; this.#frame(); }
    }
  }
  #frame() {
    const re = this.#re, im = this.#im, [a, b] = this.#in, { gain: g, power: p } = this;
    fft ||= new FFT(N);
    for (let i = 0; i < N; i++) { re[i] = a[i] * WINDOW[i]; im[i] = b[i] * WINDOW[i]; }
    fft.run(re, im);
    for (let k = 0; k < BINS; k++) { const j = (N - k) % N; p[k] = (re[k] * re[k] + im[k] * im[k] + re[j] * re[j] + im[j] * im[j]) / 2; }
    this.shape();
    for (let k = 0; k < BINS; k++) { const j = (N - k) % N; re[k] *= g[k]; im[k] *= g[k]; if (j !== k) { re[j] *= g[k]; im[j] *= g[k]; } }
    fft.run(re, im, true);
    [re, im].forEach((s, c) => {
      const acc = this.#acc[c], out = this.#out[c], inp = this.#in[c];
      for (let i = 0; i < N; i++) acc[i] += (s[i] * WINDOW[i]) / 2; // 窓の2乗を4回重ねた合計が2になる
      for (let i = 0; i < HOP; i++) out[i] = acc[i];
      acc.copyWithin(0, HOP); acc.fill(0, N - HOP);
      inp.copyWithin(0, HOP);
    });
  }
}

/** 雑音だけを弱める。profile（素材の静かな部分の音色）があればそれを、なければ聞きながら推しはかる */
class Denoise extends Spectral {
  #noise; #prev = new Float64Array(BINS); #low = new Float64Array(BINS); #next = new Float64Array(BINS); #s = new Float64Array(BINS); #n = 0;
  constructor(profile) { super(); this.#noise = profile ? Float64Array.from(profile) : null; this.fixed = !!profile; }
  set(p) { this.over = 1 + (p.amt / 100) * 2.2; this.floor = db(-(p.amt / 100) * (p.max ?? 30)); this.focus = p.focus || 0; }
  shape() {
    const { power: P, gain: G } = this, s = this.#s;
    if (!this.fixed) { // 周波数ごとに、最近いちばん静かだったときの大きさを雑音とみなす
      const n = this.#n++;
      for (let k = 0; k < BINS; k++) { s[k] = n ? s[k] * 0.8 + P[k] * 0.2 : P[k]; if (!n || s[k] < this.#low[k]) this.#low[k] = s[k]; if (!n || s[k] < this.#next[k]) this.#next[k] = s[k]; }
      this.#noise ||= new Float64Array(BINS);
      for (let k = 0; k < BINS; k++) this.#noise[k] = Math.min(this.#low[k], this.#next[k]) * 1.9;
      if (n % 140 === 139) { this.#low.set(this.#next); this.#next.set(s); }
    }
    const nz = this.#noise;
    for (let k = 0; k < BINS; k++) {
      const hz = (k * RATE) / N, tilt = this.focus === 1 ? (hz < 400 ? 1.5 : 0.7) : this.focus === 2 ? (hz > 3000 ? 1.5 : 0.7) : 1, v = nz[k] * this.over * tilt + 1e-9, post = P[k] / v, prior = 0.97 * this.#prev[k] + 0.03 * Math.max(0, post - 1), w = prior / (1 + prior);
      this.#prev[k] = w * w * post;
      G[k] = Math.max(this.floor, w);
    }
    for (let k = 1; k < BINS - 1; k++) s[k] = this.fixed ? (G[k - 1] + 2 * G[k] + G[k + 1]) / 4 : G[k];
    if (this.fixed) for (let k = 1; k < BINS - 1; k++) G[k] = s[k];
  }
}
/** 素材の静かな部分から、雑音の音色を調べる。pull(n) は音を読む関数、n はサンプル数 */
export async function learnNoise(pull, n) {
  const f = (fft ||= new FFT(N)), all = [], re = new Float64Array(N), im = new Float64Array(N);
  const [L, R] = await pull(n);
  for (let at = 0; at + N <= L.length; at += N) {
    let e = 0;
    for (let i = 0; i < N; i++) { re[i] = L[at + i] * WINDOW[i]; im[i] = R[at + i] * WINDOW[i]; e += L[at + i] ** 2 + R[at + i] ** 2; }
    if (e < 1e-7) continue; // まったくの無音は数えない
    f.run(re, im);
    const p = new Float32Array(BINS);
    for (let k = 0; k < BINS; k++) { const j = (N - k) % N; p[k] = (re[k] * re[k] + im[k] * im[k] + re[j] * re[j] + im[j] * im[j]) / 2; }
    all.push({ e, p });
  }
  if (!all.length) return new Float32Array(BINS);
  all.sort((a, b) => a.e - b.e);
  const quiet = all.slice(0, Math.max(2, Math.ceil(all.length * 0.12))), out = new Float32Array(BINS);
  for (const { p } of quiet) for (let k = 0; k < BINS; k++) out[k] += p[k] / quiet.length;
  return out;
}

/** 部屋の響きを弱める。少し前に鳴った音の残りを、響きとみなして引く */
class Dereverb extends Spectral {
  #old = Array.from({ length: 6 }, () => new Float64Array(BINS)); #rev = new Float64Array(BINS); #g = new Float64Array(BINS).fill(1); #i = 0;
  set(p) { this.amt = (p.amt / 100) * 1.6; this.keep = Math.exp(-13.8 * (HOP / RATE) / Math.max(0.1, p.len)); this.floor = db(-(p.amt / 100) * 18); }
  shape() {
    const { power: P, gain: G } = this, past = this.#old[this.#i % 6];
    for (let k = 0; k < BINS; k++) { this.#rev[k] = Math.max(this.#rev[k] * this.keep, past[k] * 0.35); const w = Math.sqrt(Math.max(0, 1 - (this.amt * this.#rev[k]) / (P[k] + 1e-12))); G[k] = this.#g[k] = Math.max(this.floor, 0.5 * this.#g[k] + 0.5 * w); past[k] = P[k]; }
    this.#i++;
  }
}

/** 音量をそろえる・おさえる処理の土台。大きさを dB で追いかける */
class Dynamics {
  latency = 0; tail = 0; gr = 0; #e = -90; #g = 0;
  curve() { return 0; }
  set(p) { this.p = p; this.a = coef(p.att ?? 5); this.r = coef(p.rel ?? 120); this.up = db(p.gain || 0); }
  run(L, R) {
    const { a, r, up } = this;
    let e = this.#e, g = this.#g, most = 0;
    const d = coef(8);
    for (let i = 0; i < L.length; i += 4) {
      let m = 1e-9;
      const n = Math.min(4, L.length - i);
      for (let j = i; j < i + n; j++) m = Math.max(m, Math.abs(L[j]), Math.abs(R[j]));
      const x = toDb(m);
      e = x > e ? x : x + (e - x) * d ** 4; // 大きさ（ピーク）
      const want = this.curve(e), k = want < g ? a : r;
      g = want + (g - want) * k ** 4;
      const v = db(g) * up;
      for (let j = i; j < i + n; j++) { L[j] *= v; R[j] *= v; }
      if (g < most) most = g;
    }
    this.#e = e; this.#g = g; this.gr = most;
  }
}
class Comp extends Dynamics {
  curve(x) { const { th, ratio, knee } = this.p, o = x - th, s = 1 / ratio - 1; return o <= -knee / 2 ? 0 : o >= knee / 2 ? s * o : (s * (o + knee / 2) ** 2) / (2 * Math.max(0.01, knee)); }
}
class Gate extends Dynamics {
  #hold = 0; #open = false;
  set(p) { super.set({ ...p, att: p.rel, rel: p.att }); this.q = p; } // 閉じるのがゆっくり、開くのがすばやい
  curve(x) { const { th, range, hold } = this.q; if (x > th) { this.#open = true; this.#hold = (hold / 1000) * (RATE / 4); } else if (x < th - 4 && --this.#hold < 0) this.#open = false; return this.#open ? 0 : -range; }
}

/** 先の音を少し見て、決めた大きさを絶対に越えないようにする */
class Limiter {
  latency = 240; tail = 0; gr = 0; #l = new Float32Array(240); #r = new Float32Array(240); #g = new Float64Array(240).fill(1); #i = 0; #hold = 1; #avg = new Float64Array(240).fill(1); #sum = 240;
  set(p) { this.top = db(p.top); this.up = db(p.gain || 0); this.rel = coef(p.rel ?? 80); }
  run(L, R) {
    const { top, up, rel } = this, n = 240, g = this.#g, avg = this.#avg;
    let least = 1;
    for (let i = 0; i < L.length; i++) {
      const x = L[i] * up, y = R[i] * up, m = Math.max(Math.abs(x), Math.abs(y)), j = this.#i, want = m > top ? top / m : 1;
      g[j] = want;
      // 先の240サンプルでいちばん小さい値を保ち、さらに平均してなめらかにする
      let low = want;
      if (want < 1 || this.#hold < 1) { low = this.#hold + (1 - this.#hold) * (1 - rel); for (let q = 0; q < n; q += 1) if (g[q] < low) low = g[q]; }
      this.#hold = low;
      this.#sum += low - avg[j]; avg[j] = low;
      const v = Math.min(1, this.#sum / n);
      L[i] = this.#l[j] * v; R[i] = this.#r[j] * v; this.#l[j] = x; this.#r[j] = y;
      if (v < least) least = v;
      this.#i = (j + 1) % n;
    }
    for (let i = 0; i < L.length; i++) { L[i] = clamp(L[i], -top, top); R[i] = clamp(R[i], -top, top); }
    this.gr = toDb(least);
  }
}

/** ゆっくり音量を追いかけて、小さい声と大きい声をそろえる */
class Level {
  latency = 0; tail = 0; #e = 0; #g = 0; #n = 0;
  set(p) { this.p = p; }
  run(L, R) {
    const { target, amt, sp } = this.p, K = 64;
    for (let i = 0; i < L.length; i += K) {
      const n = Math.min(K, L.length - i); let s = 0;
      for (let j = i; j < i + n; j++) s += L[j] * L[j] + R[j] * R[j];
      s /= n * 2;
      const k = Math.min(1, 1 / ++this.#n + n / (RATE * 0.4));
      this.#e += (s - this.#e) * k;
      const x = 10 * Math.log10(this.#e + 1e-10), want = x < -52 ? Math.min(0, this.#g) : clamp((target - x) * (amt / 100), -18, 18), q = 1 - Math.exp(-n / (RATE * (want < this.#g ? 0.25 : 0.9) * (100 / sp))), from = this.#g;
      this.#g += (want - from) * q;
      const a = db(from), b = db(this.#g);
      for (let j = 0; j < n; j++) { const v = a + ((b - a) * j) / n; L[i + j] *= v; R[i + j] *= v; }
    }
  }
}

class Line { // 遅らせる入れ物
  constructor(n) { this.b = new Float32Array(2 ** Math.ceil(Math.log2(n + 4))); this.m = this.b.length - 1; this.i = 0; }
  put(x) { this.b[this.i] = x; this.i = (this.i + 1) & this.m; }
  at(d) { return this.b[(this.i - d) & this.m]; }
  near(d) { const k = Math.floor(d), f = d - k; return this.at(k) * (1 - f) + this.at(k + 1) * f; }
}

const ROOMS = [[1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797], [142, 107, 379, 277]];
class Reverb {
  latency = 0;
  #lines = ROOMS[0].map((n) => new Line(n * 2.2)); #lp = new Float64Array(8); #hp = new Float64Array(2); #pre = [new Line(RATE * 0.25), new Line(RATE * 0.25)]; #ap = [0, 1].map((c) => ROOMS[1].map((n) => new Line(n + c * 23 + 8))); #t = 0;
  set(p) { this.p = p; const k = 0.35 + (p.size / 100) * 1.6; this.len = ROOMS[0].map((n) => n * k); this.g = this.len.map((n) => 10 ** ((-3 * n) / (p.time * RATE))); this.tail = p.time * 1.1 + 0.1; }
  run(L, R) {
    const { p, len, g } = this, damp = clamp(p.damp / 100, 0, 0.95), mix = p.mix / 100, pre = Math.max(1, Math.round((p.pre / 1000) * RATE)), w = p.width / 100, low = 1 - Math.exp((-2 * Math.PI * p.low) / RATE), v = new Float64Array(8), ls = this.#lines, lp = this.#lp, hp = this.#hp;
    for (let i = 0; i < L.length; i++) {
      this.#pre[0].put(L[i]); this.#pre[1].put(R[i]);
      const x = [this.#pre[0].at(pre), this.#pre[1].at(pre)];
      for (let c = 0; c < 2; c++) for (let k = 0; k < 4; k++) { const a = this.#ap[c][k], d = a.at(ROOMS[1][k] + c * 23), y = d - 0.62 * x[c]; a.put(x[c] + 0.62 * y); x[c] = y; }
      this.#t += 1 / RATE;
      let sum = 0;
      for (let k = 0; k < 8; k++) { const d = ls[k].near(len[k] + Math.sin(this.#t * (0.5 + k * 0.13) * 6.28 + k) * 6); lp[k] += (d - lp[k]) * (1 - damp); v[k] = lp[k] * g[k]; sum += v[k]; }
      for (let k = 0; k < 8; k++) ls[k].put(v[k] - sum / 4 + x[k & 1] * 0.5 + 1e-20);
      let l = (v[0] - v[2] + v[4] - v[6]) * 0.9, r = (v[1] - v[3] + v[5] - v[7]) * 0.9;
      hp[0] += (l - hp[0]) * low; hp[1] += (r - hp[1]) * low; l -= hp[0]; r -= hp[1];
      const m = (l + r) / 2, s = ((l - r) / 2) * w;
      L[i] = L[i] * (1 - mix * 0.6) + (m + s) * mix * 1.5; R[i] = R[i] * (1 - mix * 0.6) + (m - s) * mix * 1.5;
    }
  }
}
class Delay {
  latency = 0; #a = new Line(RATE * 2.1); #b = new Line(RATE * 2.1); #f = [0, 0]; #d = 0;
  set(p) { this.p = p; this.tail = p.fb > 0 ? Math.min(12, (p.ms / 1000) * Math.ceil(Math.log(0.001) / Math.log(Math.max(0.01, p.fb / 100)))) : p.ms / 1000 + 0.05; }
  run(L, R) {
    const { ms, fb, mix, pong, tone } = this.p, want = (ms / 1000) * RATE, k = fb / 100, w = mix / 100, c = 1 - Math.exp((-2 * Math.PI * tone) / RATE), f = this.#f;
    this.#d ||= want;
    for (let i = 0; i < L.length; i++) {
      this.#d += (want - this.#d) * 0.0005;
      f[0] += (this.#a.near(this.#d) - f[0]) * c; f[1] += (this.#b.near(this.#d) - f[1]) * c;
      if (pong) { this.#a.put((L[i] + R[i]) * 0.5 + f[1] * k); this.#b.put(f[0] * k + (k ? 0 : f[0])); } else { this.#a.put(L[i] + f[0] * k); this.#b.put(R[i] + f[1] * k); }
      L[i] += f[0] * w; R[i] += f[1] * w;
    }
  }
}
class Chorus {
  latency = 0; tail = 0.1; #a = new Line(4096); #b = new Line(4096); #t = 0;
  set(p) { this.p = p; }
  run(L, R) {
    const { rate, depth, mix, fb } = this.p, w = mix / 100, d = (depth / 100) * 0.006 * RATE, base = 0.0015 * RATE + d, k = fb / 100;
    for (let i = 0; i < L.length; i++) {
      this.#t += (rate * 2 * Math.PI) / RATE;
      const a = (this.#a.near(base + d * Math.sin(this.#t)) + this.#a.near(base * 1.3 + d * Math.sin(this.#t * 0.83 + 2))) * 0.6, b = (this.#b.near(base + d * Math.sin(this.#t + 1.57)) + this.#b.near(base * 1.3 + d * Math.sin(this.#t * 0.83 + 3.6))) * 0.6;
      this.#a.put(L[i] + a * k); this.#b.put(R[i] + b * k);
      L[i] = L[i] * (1 - w * 0.4) + a * w; R[i] = R[i] * (1 - w * 0.4) + b * w;
    }
  }
}

// ---- 速さと高さを別々に変える（WSOLA） ----------------------------------------

/** 左右2本の音をためておく入れ物。先頭からの通し番号で読み出せる */
export class Tape {
  constructor() { this.l = new Float32Array(16384); this.r = new Float32Array(16384); this.base = 0; this.len = 0; }
  get end() { return this.base + this.len; }
  push(l, r) {
    const n = l.length;
    if (this.len + n > this.l.length) { const size = Math.max(this.l.length * 2, this.len + n); for (const k of ['l', 'r']) { const b = new Float32Array(size); b.set(this[k].subarray(0, this.len)); this[k] = b; } }
    this.l.set(l, this.len); this.r.set(r, this.len);
    this.len += n;
  }
  /** at より前は捨てる */
  drop(at) {
    const k = clamp(at - this.base, 0, this.len);
    if (k < 8192 && k < this.len) return; // こまめに詰めると遅いので、ある程度たまってから
    this.l.copyWithin(0, k, this.len); this.r.copyWithin(0, k, this.len);
    this.base += k; this.len -= k;
  }
  slice(at, n) { const k = at - this.base; return [this.l.slice(k, k + n), this.r.slice(k, k + n)]; }
}

const WIN = 2048, STEP = WIN / 2, SEEK = 560;
const FADE = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
/** tape にためた音を、高さを変えずにのび縮みさせて out へ出す。map(i) は出力 i 番目にあたる入力の位置 */
export class Sola {
  tape = new Tape(); out = new Tape(); k = 0; #flow = 0; #tl = new Float32Array(STEP); #tr = new Float32Array(STEP);
  constructor(map) { this.map = map; }
  /** 次の1回に必要な入力の終わり */
  get need() { return Math.max(Math.round(this.map(this.k * STEP)) + SEEK, this.#flow) + WIN; }
  /** 直前の続きと波形が一番よく重なる位置を、target の前後から探す */
  #match(target) {
    const { l, r, base } = this.tape, flow = this.#flow;
    const score = (d, stride) => { let dot = 0, e = 1e-6; for (let i = 0; i < STEP; i += stride) { const a = l[flow + i - base] + r[flow + i - base], b = l[target + d + i - base] + r[target + d + i - base]; dot += a * b; e += b * b; } return dot / Math.sqrt(e); };
    const low = -Math.min(SEEK, target - base);
    let best = 0, top = -Infinity;
    for (let d = low; d <= SEEK; d += 6) { const s = score(d, 6); if (s > top) { top = s; best = d; } }
    const mid = best;
    top = -Infinity;
    for (let d = Math.max(low, mid - 5); d <= Math.min(SEEK, mid + 5); d++) { const s = score(d, 3); if (s > top) { top = s; best = d; } }
    return target + best;
  }
  step() {
    const { tape } = this, target = Math.round(this.map(this.k * STEP)), at = this.k === 0 ? target : this.#match(target), l = new Float32Array(STEP), r = new Float32Array(STEP), off = at - tape.base;
    for (let i = 0; i < STEP; i++) {
      const up = this.k === 0 ? 1 : FADE[i], down = FADE[i + STEP];
      l[i] = this.#tl[i] + tape.l[off + i] * up; r[i] = this.#tr[i] + tape.r[off + i] * up;
      this.#tl[i] = tape.l[off + STEP + i] * down; this.#tr[i] = tape.r[off + STEP + i] * down;
    }
    this.out.push(l, r);
    this.#flow = at + STEP;
    this.k++;
    tape.drop(Math.min(this.#flow, Math.round(this.map(this.k * STEP)) - SEEK));
  }
}

const ZC = 12, RES = 512, SINC = new Float32Array(ZC * RES + 2);
for (let i = 0; i <= ZC * RES; i++) { const x = i / RES, w = x / ZC, k = 0.42 + 0.5 * Math.cos(Math.PI * w) + 0.08 * Math.cos(2 * Math.PI * w); SINC[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * k; }
/** tape の c 番目（小数でもよい）の値を求める幅 */
export const reach = (ratio) => Math.ceil(ZC / Math.min(1, 1 / ratio)) + 1;
/** tape から、at から ratio 刻みで n 個の値を読み、l・r の from 番目以降に書く */
export function resample(tape, at, ratio, n, l, r, from = 0) {
  const scale = Math.min(1, 1 / ratio), step = scale * RES, w = ZC / scale, { base, len } = tape;
  for (let i = 0; i < n; i++) {
    const c = at + i * ratio, a0 = Math.max(base, Math.ceil(c - w)), a1 = Math.min(base + len - 1, Math.floor(c + w));
    let a = 0, b = 0;
    for (let k = a0; k <= a1; k++) { const x = Math.abs(k - c) * step, j = x | 0, g = SINC[j] + (x - j) * (SINC[j + 1] - SINC[j]); a += tape.l[k - base] * g; b += tape.r[k - base] * g; }
    l[from + i] = a * scale; r[from + i] = b * scale;
  }
}

/** 長さはそのままで、声の高さだけを変える */
class Pitch {
  latency = 6144; tail = 0; #pos = 0; #n = 0;
  constructor(p) { const r = (this.r = 2 ** (p.semi / 12 + (p.cent || 0) / 1200)); this.sola = new Sola((i) => i / r); this.sola.out.push(new Float32Array(64), new Float32Array(64)); this.sola.out.base = -64; }
  set(p) { this.mix = (p.mix ?? 100) / 100; }
  run(L, R) {
    const { sola, r } = this, n = L.length;
    sola.tape.push(L, R);
    while (sola.tape.end >= sola.need) sola.step();
    const wait = Math.max(0, this.latency - this.#n), skip = Math.min(n, wait), k = n - skip;
    L.fill(0); R.fill(0);
    if (k > 0) { resample(sola.out, this.#pos, r, k, L, R, skip); this.#pos += k * r; sola.out.drop(Math.floor(this.#pos) - 64); }
    this.#n += n;
  }
}

// ---- エフェクトの一覧 --------------------------------------------------------

const num = (k, name, min, max, def, unit = '', step = 1, log = false) => ({ k, name, type: 'num', min, max, def, unit, step, log });
const pick = (k, name, items, def = 0) => ({ k, name, type: 'choice', items, def }), on = (k, name, def = false) => ({ k, name, type: 'bool', def });
/** fn(L, R, p) だけで済む処理 */
const plain = (fn, tail = 0) => () => { let p; return { latency: 0, tail, set: (q) => { p = q; }, run: (L, R) => fn(L, R, p) }; };
/** 設定からフィルターの並びを作る処理 */
const filters = (fn) => () => { const bank = []; let want = []; return { latency: 0, tail: 0.05, set: (p) => { want = fn(p); want.forEach((x, i) => { (bank[i] ||= new Biquad()).set(...x); }); }, run: (L, R) => { for (let i = 0; i < want.length; i++) bank[i].run(L, R); } }; };

export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_DEF = [{ t: 'hp', f: 80, g: 0, q: 0.71, on: false }, { t: 'ls', f: 120, g: 0, q: 0.71, on: true }, { t: 'pk', f: 400, g: 0, q: 1, on: true }, { t: 'pk', f: 1500, g: 0, q: 1, on: true }, { t: 'pk', f: 4500, g: 0, q: 1, on: true }, { t: 'hs', f: 9000, g: 0, q: 0.71, on: true }, { t: 'lp', f: 16000, g: 0, q: 0.71, on: false }];
const eqList = (b) => b.filter((x) => x.on && (x.g || x.t === 'hp' || x.t === 'lp')).map((x) => [x.t, x.f, x.q, x.g]);
/** イコライザーの全体の特性（dB）。グラフ用 */
export const eqCurve = (bands, fs) => { const q = eqList(bands).map((x) => new Biquad(...x)); return fs.map((f) => q.reduce((a, b) => a + b.at(f), 0)); };

const PLACES = [
  { name: '電話', f: [['hp', 380, 0.9], ['hp', 380, 0.7], ['lp', 3200, 0.9], ['lp', 3200, 0.7], ['pk', 1600, 1.2, 5]], d: 2.2 }, { name: '古いラジオ', f: [['hp', 260, 0.8], ['lp', 4200, 0.8], ['lp', 4200, 0.7], ['pk', 1100, 1.4, 6]], d: 3.4 }, { name: '拡声器', f: [['hp', 520, 1], ['lp', 4600, 1], ['pk', 2100, 2.2, 10]], d: 7 },
  { name: '水の中', f: [['lp', 420, 0.8], ['lp', 420, 0.8], ['pk', 260, 1.4, 4]], d: 0 }, { name: '壁の向こう', f: [['lp', 300, 0.7], ['lp', 360, 0.7]], d: 0 }, { name: '小さなスピーカー', f: [['hp', 480, 0.8], ['lp', 7500, 0.8], ['pk', 2600, 1.2, 4]], d: 1.2 }, { name: '無線', f: [['hp', 600, 1], ['hp', 600, 0.7], ['lp', 2600, 1], ['lp', 2600, 0.7]], d: 9 },
];
const shapeWave = (x, k) => Math.tanh(x * k) / Math.tanh(k);

export const AFX = [
  // 音量・ダイナミクス
  { id: 'amp', cat: '音量をととのえる', name: '音量', en: 'gain amplify ゲイン', p: [num('g', '音量', -60, 24, 0, 'dB', 0.1)], make: plain((L, R, p) => { const g = db(p.g); for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; } }) },
  { id: 'level', cat: '音量をととのえる', name: '声の大きさをそろえる', en: 'leveler auto gain 自動音量 均一', p: [num('target', 'めざす大きさ', -40, -6, -20, 'dB', 0.5), num('amt', '強さ', 0, 100, 70, '%'), num('sp', '追いかける速さ', 10, 400, 100, '%')], make: () => new Level() },
  { id: 'comp', cat: '音量をととのえる', name: 'コンプレッサー', en: 'compressor dynamics 圧縮', p: [num('th', 'しきい値', -60, 0, -22, 'dB', 0.5), num('ratio', '比率', 1, 20, 3, ':1', 0.1), num('att', 'アタック', 0.1, 200, 8, 'ms', 0.1, true), num('rel', 'リリース', 10, 2000, 140, 'ms', 1, true), num('knee', 'ニー', 0, 30, 8, 'dB', 0.5), num('gain', '持ち上げ', 0, 30, 5, 'dB', 0.1)], make: () => new Comp() },
  { id: 'mbc', cat: '音量をととのえる', name: 'マルチバンドコンプレッサー', en: 'multiband compressor', p: [num('f1', '低い境目', 60, 600, 200, 'Hz', 1, true), num('f2', '高い境目', 1000, 10000, 3000, 'Hz', 10, true), num('t1', '低音のしきい値', -60, 0, -24, 'dB', 0.5), num('t2', '中音のしきい値', -60, 0, -24, 'dB', 0.5), num('t3', '高音のしきい値', -60, 0, -28, 'dB', 0.5), num('ratio', '比率', 1, 10, 2.5, ':1', 0.1), num('gain', '持ち上げ', 0, 24, 4, 'dB', 0.1)],
    make: () => { const cs = [0, 1, 2].map(() => new Comp()), f = Array.from({ length: 4 }, () => new Biquad()); let p; return { latency: 0, tail: 0.05, set: (q) => { p = q; cs.forEach((c, i) => c.set({ th: [q.t1, q.t2, q.t3][i], ratio: q.ratio, att: [20, 8, 3][i], rel: [220, 140, 90][i], knee: 8, gain: 0 })); f[0].set('lp', q.f1, 0.5); f[1].set('lp', q.f1, 0.5); f[2].set('lp', q.f2, 0.5); f[3].set('lp', q.f2, 0.5); }, run: (L, R) => {
      const a = [L.slice(), R.slice()]; f[0].run(...a); f[1].run(...a); const m = [L.map((v, i) => v - a[0][i]), R.map((v, i) => v - a[1][i])], b = [m[0].slice(), m[1].slice()]; f[2].run(...b); f[3].run(...b); const c = [m[0].map((v, i) => v - b[0][i]), m[1].map((v, i) => v - b[1][i])], g = db(p.gain);
      cs[0].run(...a); cs[1].run(...b); cs[2].run(...c); for (let i = 0; i < L.length; i++) { L[i] = (a[0][i] + b[0][i] + c[0][i]) * g; R[i] = (a[1][i] + b[1][i] + c[1][i]) * g; } } }; } },
  { id: 'gate', cat: '音量をととのえる', name: 'ノイズゲート', en: 'noise gate 無音', p: [num('th', 'しきい値', -80, 0, -42, 'dB', 0.5), num('range', '下げる量', 0, 80, 40, 'dB'), num('att', '開く速さ', 0.1, 100, 3, 'ms', 0.1, true), num('hold', '待つ時間', 0, 1000, 120, 'ms'), num('rel', '閉じる速さ', 10, 2000, 180, 'ms', 1, true)], make: () => new Gate() },
  { id: 'limit', cat: '音量をととのえる', name: 'リミッター', en: 'hard limiter maximizer 音圧', p: [num('top', '最大の大きさ', -24, 0, -1, 'dB', 0.1), num('gain', '入力を上げる', 0, 24, 0, 'dB', 0.1), num('rel', 'リリース', 10, 1000, 80, 'ms', 1, true)], make: () => new Limiter() },

  // 音質
  { id: 'eq', cat: '音質', name: 'イコライザー', en: 'parametric equalizer EQ 低音 高音', p: [{ k: 'b', name: 'カーブ', type: 'eq', def: EQ_DEF }], make: filters((p) => eqList(p.b)) },
  { id: 'geq', cat: '音質', name: 'グラフィックイコライザー（10）', en: 'graphic equalizer', p: BANDS.map((f, i) => num('b' + i, f < 1000 ? `${f}Hz` : `${f / 1000}kHz`, -18, 18, 0, 'dB', 0.5)), make: filters((p) => BANDS.map((f, i) => ['pk', f, 1.3, p['b' + i]]).filter((x) => x[3])) },
  { id: 'tone', cat: '音質', name: '低音・高音', en: 'bass treble', p: [num('bass', '低音', -18, 18, 4, 'dB', 0.5), num('mid', '中音', -18, 18, 0, 'dB', 0.5), num('tre', '高音', -18, 18, 2, 'dB', 0.5)], make: filters((p) => [['ls', 160, 0.7, p.bass], ['pk', 1000, 0.6, p.mid], ['hs', 6000, 0.7, p.tre]]) },
  { id: 'hp', cat: '音質', name: 'ローカット（低い雑音を消す）', en: 'high pass low cut 風 ハイパス', p: [num('f', '周波数', 20, 2000, 90, 'Hz', 1, true), pick('sl', 'なだらかさ', ['ゆるやか', 'ふつう', '急'], 1)], make: filters((p) => Array.from({ length: p.sl + 1 }, () => ['hp', p.f, 0.707])) },
  { id: 'lp', cat: '音質', name: 'ハイカット（高い雑音を消す）', en: 'low pass high cut ローパス こもる', p: [num('f', '周波数', 200, 20000, 8000, 'Hz', 10, true), pick('sl', 'なだらかさ', ['ゆるやか', 'ふつう', '急'], 1)], make: filters((p) => Array.from({ length: p.sl + 1 }, () => ['lp', p.f, 0.707])) },
  { id: 'voice', cat: '音質', name: '声をはっきり', en: 'enhance speech vocal enhancer 会話', p: [pick('kind', '声', ['低めの声', '高めの声']), num('amt', '強さ', 0, 100, 60, '%')], make: () => { const f = many([0, 1, 2, 3].map(() => new Biquad())), bank = [0, 1, 2, 3].map(() => new Biquad()), c = new Comp(); f.run = (L, R) => { for (const b of bank) b.run(L, R); }; return { latency: 0, tail: 0.05, set: (p) => { const k = p.amt / 100, h = p.kind === 1; bank[0].set('hp', h ? 110 : 75, 0.707); bank[1].set('pk', h ? 420 : 280, 0.9, -4 * k); bank[2].set('pk', h ? 3800 : 3000, 0.8, 5 * k); bank[3].set('hs', 9500, 0.7, 3 * k); c.set({ th: -24, ratio: 1 + 2 * k, att: 6, rel: 120, knee: 10, gain: 4 * k }); }, run: (L, R) => { f.run(L, R); c.run(L, R); } }; } },

  // 修復
  { id: 'denoise', cat: '雑音を減らす', name: 'ノイズ除去（サー・ゴー）', en: 'denoise noise reduction 雑音 空調', p: [num('amt', '強さ', 0, 100, 55, '%'), num('max', '最大の下げ幅', 6, 60, 26, 'dB'), pick('focus', '重点', ['すべて', '低い音', '高い音'])], make: (p, env) => new Denoise(env?.noise) },
  { id: 'dehum', cat: '雑音を減らす', name: 'ハム音除去（ブーン）', en: 'dehum hum 50Hz 60Hz 電源', p: [pick('base', '周波数', ['50Hz（東日本）', '60Hz（西日本）']), num('n', '倍音の数', 1, 12, 6), num('q', '細さ', 5, 80, 30), num('amt', '強さ', 0, 60, 30, 'dB')], make: filters((p) => Array.from({ length: p.n }, (_, i) => ['pk', (p.base ? 60 : 50) * (i + 1), p.q, -p.amt])) },
  { id: 'deess', cat: '雑音を減らす', name: 'ディエッサー（サ行のささり）', en: 'deesser sibilance 歯擦音', p: [num('f', '周波数', 3000, 12000, 6000, 'Hz', 50, true), num('th', 'しきい値', -60, 0, -32, 'dB', 0.5), num('amt', '強さ', 0, 100, 60, '%')], make: () => { const a = new Biquad(), b = new Biquad(), c = new Comp(); return { latency: 0, tail: 0, set: (p) => { a.set('hp', p.f, 0.707); b.set('hp', p.f, 0.707); c.set({ th: p.th, ratio: 1 + (p.amt / 100) * 9, att: 1, rel: 60, knee: 6, gain: 0 }); }, run: (L, R) => { const l = L.slice(), r = R.slice(); a.run(l, r); b.run(l, r); for (let i = 0; i < L.length; i++) { L[i] -= l[i]; R[i] -= r[i]; } c.run(l, r); for (let i = 0; i < L.length; i++) { L[i] += l[i]; R[i] += r[i]; } } }; } },
  { id: 'dereverb', cat: '雑音を減らす', name: '響きを減らす', en: 'dereverb reverb reduction 反響 エコー除去', p: [num('amt', '強さ', 0, 100, 55, '%'), num('len', '響きの長さ', 0.1, 3, 0.6, '秒', 0.05)], make: () => new Dereverb() },

  // 空間・変化
  { id: 'reverb', cat: '響き・変化', name: 'リバーブ（響き）', en: 'reverb ホール 部屋 エコー', p: [num('time', '響きの長さ', 0.1, 10, 1.6, '秒', 0.1, true), num('size', '広さ', 0, 100, 45, '%'), num('pre', '遅れ', 0, 200, 12, 'ms'), num('damp', 'やわらかさ', 0, 100, 40, '%'), num('low', '低音を切る', 20, 1000, 160, 'Hz', 5, true), num('width', '広がり', 0, 150, 100, '%'), num('mix', '混ぜる量', 0, 100, 25, '%')], make: () => new Reverb() },
  { id: 'delay', cat: '響き・変化', name: 'ディレイ（やまびこ）', en: 'delay echo 反響', p: [num('ms', '間隔', 10, 2000, 320, 'ms', 1, true), num('fb', 'くり返し', 0, 95, 35, '%'), num('tone', '明るさ', 400, 20000, 6000, 'Hz', 50, true), on('pong', '左右に飛ばす'), num('mix', '混ぜる量', 0, 100, 35, '%')], make: () => new Delay() },
  { id: 'chorus', cat: '響き・変化', name: 'コーラス・フランジャー', en: 'chorus flanger ゆれ', p: [num('rate', '速さ', 0.05, 10, 0.8, 'Hz', 0.05, true), num('depth', '深さ', 0, 100, 45, '%'), num('fb', 'うねり', 0, 90, 0, '%'), num('mix', '混ぜる量', 0, 100, 50, '%')], make: () => new Chorus() },
  { id: 'pitch', cat: '響き・変化', name: '声の高さ（ピッチ）', en: 'pitch shifter voice changer ボイスチェンジャー ヘリウム', key: (p) => `${p.semi}/${p.cent}`, p: [num('semi', '半音', -24, 24, 5, '', 1), num('cent', 'こまかく', -100, 100, 0, '', 1)], make: (p) => new Pitch(p) },
  { id: 'robot', cat: '響き・変化', name: 'ロボット声', en: 'robot ring modulator vocoder 宇宙人', p: [num('f', '高さ', 20, 1000, 70, 'Hz', 1, true), num('mix', '強さ', 0, 100, 70, '%')], make: () => { let t = 0, p; const c = new Chorus(); c.set({ rate: 0.01, depth: 4, mix: 60, fb: 80 }); return { latency: 0, tail: 0.1, set: (q) => { p = q; }, run: (L, R) => { const w = p.mix / 100; for (let i = 0; i < L.length; i++) { t += p.f / RATE; const m = 1 - w + w * (t % 1 < 0.5 ? 1 : -1) * 0.9; L[i] *= m; R[i] *= m; } c.run(L, R); } }; } },
  { id: 'trem', cat: '響き・変化', name: 'トレモロ（音量のゆれ）', en: 'tremolo auto pan', p: [num('rate', '速さ', 0.1, 30, 5, 'Hz', 0.1, true), num('depth', '深さ', 0, 100, 60, '%'), on('pan', '左右にゆらす')], make: () => { let t = 0, p; return { latency: 0, tail: 0, set: (q) => { p = q; }, run: (L, R) => { const d = p.depth / 100; for (let i = 0; i < L.length; i++) { t += (2 * Math.PI * p.rate) / RATE; const s = Math.sin(t) * 0.5 + 0.5; L[i] *= 1 - d * s; R[i] *= 1 - d * (p.pan ? 1 - s : s); } } }; } },
  { id: 'place', cat: '響き・変化', name: '電話・ラジオ・水の中', en: 'telephone radio megaphone underwater 拡声器', p: [pick('kind', '種類', PLACES.map((x) => x.name)), num('mix', '強さ', 0, 100, 100, '%')], make: () => { const bank = Array.from({ length: 5 }, () => new Biquad()); let p; return { latency: 0, tail: 0.05, set: (q) => { p = q; PLACES[q.kind].f.forEach((x, i) => bank[i].set(...x)); }, run: (L, R) => { const a = L.slice(), b = R.slice(), x = PLACES[p.kind], w = p.mix / 100; for (let i = 0; i < a.length; i++) a[i] = b[i] = (a[i] + b[i]) / 2; for (let i = 0; i < x.f.length; i++) bank[i].run(a, b); for (let i = 0; i < L.length; i++) { const u = x.d ? shapeWave(a[i], x.d) * 0.75 : a[i], v = x.d ? shapeWave(b[i], x.d) * 0.75 : b[i]; L[i] += (u - L[i]) * w; R[i] += (v - R[i]) * w; } } }; } },
  { id: 'dist', cat: '響き・変化', name: 'ひずみ（ディストーション）', en: 'distortion overdrive 割れる', p: [num('drive', '強さ', 1, 60, 8, '', 0.5, true), num('tone', '明るさ', 500, 16000, 5000, 'Hz', 50, true), num('mix', '混ぜる量', 0, 100, 60, '%')], make: () => { const f = new Biquad(); let p; return { latency: 0, tail: 0, set: (q) => { p = q; f.set('lp', q.tone, 0.707); }, run: (L, R) => { const a = L.map((v) => shapeWave(v, p.drive) * 0.6), b = R.map((v) => shapeWave(v, p.drive) * 0.6), w = p.mix / 100; f.run(a, b); for (let i = 0; i < L.length; i++) { L[i] += (a[i] - L[i]) * w; R[i] += (b[i] - R[i]) * w; } } }; } },

  // 左右
  { id: 'width', cat: '左右', name: 'ステレオの広がり', en: 'stereo width expander', p: [num('w', '広がり', 0, 300, 140, '%'), num('mono', 'これより低い音は中央に', 0, 400, 120, 'Hz')], make: () => { const f = new Biquad(); let p; return { latency: 0, tail: 0, set: (q) => { p = q; f.set('hp', Math.max(5, q.mono), 0.707); }, run: (L, R) => { const s = L.map((v, i) => (v - R[i]) / 2), z = s.slice(), w = p.w / 100; if (p.mono > 5) f.run(s, z); for (let i = 0; i < L.length; i++) { const m = (L[i] + R[i]) / 2; L[i] = m + s[i] * w; R[i] = m - s[i] * w; } } }; } },
  { id: 'chan', cat: '左右', name: 'チャンネル', en: 'channel swap mono fill left right 左右入れ替え', p: [pick('mode', '動作', ['左右を入れかえる', 'モノラルにする', '左を両方に', '右を両方に', '位相を反転'])], make: plain((L, R, p) => { for (let i = 0; i < L.length; i++) { const l = L[i], r = R[i]; [L[i], R[i]] = p.mode === 0 ? [r, l] : p.mode === 1 ? [(l + r) / 2, (l + r) / 2] : p.mode === 2 ? [l, l] : p.mode === 3 ? [r, r] : [-l, -r]; } }) },
  { id: 'vocal', cat: '左右', name: '歌声を小さく（カラオケ）', en: 'center channel extractor vocal remover カラオケ', p: [num('amt', '強さ', 0, 100, 90, '%'), num('lo', 'これより低い音は残す', 20, 500, 140, 'Hz', 1, true), num('hi', 'これより高い音は残す', 2000, 20000, 9000, 'Hz', 50, true)], make: () => { const a = new Biquad(), b = new Biquad(); let p; return { latency: 0, tail: 0, set: (q) => { p = q; a.set('hp', q.lo, 0.6); b.set('lp', q.hi, 0.6); }, run: (L, R) => { const m = L.map((v, i) => (v + R[i]) / 2), z = m.slice(), w = p.amt / 100; a.run(m, z); b.run(m, z); for (let i = 0; i < L.length; i++) { L[i] -= m[i] * w; R[i] -= m[i] * w; } } }; } },
];
const byId = new Map(AFX.map((x) => [x.id, x]));
export const afxOf = (id) => byId.get(id) || null;
export const AFX_CATS = [...new Set(AFX.map((x) => x.cat))];
export const afxDefaults = (id) => structuredClone(Object.fromEntries((byId.get(id)?.p || []).map((x) => [x.k, x.def])));

const live = (list) => (list || []).filter((e) => e.on !== false && byId.has(e.type));
/** エフェクトの並びのうち、変わったら組み立て直しが必要な部分 */
export const chainKey = (list) => live(list).map((e) => `${e.id}:${e.type}:${byId.get(e.type).key?.({ ...afxDefaults(e.type), ...e.p }) || ''}`).join('|');

/** エフェクトを順番につないだもの */
export class Chain {
  constructor(list, env = {}) {
    this.key = chainKey(list);
    this.procs = live(list).map((e) => { const d = byId.get(e.type), p = { ...afxDefaults(e.type), ...e.p }, proc = d.make(p, env); proc.set(p); return { id: e.id, proc }; });
    this.latency = this.procs.reduce((a, x) => a + x.proc.latency, 0);
  }
  get tail() { return this.procs.reduce((a, x) => a + (x.proc.tail || 0), 0); }
  set(list) { const on2 = live(list); this.procs.forEach((x, i) => { const e = on2[i]; if (e) x.proc.set({ ...afxDefaults(e.type), ...e.p }); }); }
  run(L, R) { for (const x of this.procs) x.proc.run(L, R); }
  /** どれだけ音量をおさえているか（dB）。メーター用 */
  get reduction() { return Object.fromEntries(this.procs.filter((x) => x.proc.gr !== undefined).map((x) => [x.id, x.proc.gr])); }
}

/** よく使う組み合わせ */
export const AFX_PRESETS = [
  { name: '声をきれいに', note: '雑音を減らして、聞きやすく', fx: [['hp', { f: 80 }], ['denoise', { amt: 45 }], ['voice', { amt: 60 }], ['deess', { amt: 40 }]] },
  { name: '外で撮った声', note: '風や車の音をおさえる', fx: [['hp', { f: 130, sl: 2 }], ['denoise', { amt: 70 }], ['voice', { amt: 70 }], ['level', {}]] },
  { name: 'ラジオのパーソナリティー', note: '低音ゆたかで近い声', fx: [['hp', { f: 60 }], ['tone', { bass: 4, mid: -1, tre: 3 }], ['comp', { th: -26, ratio: 4, gain: 7 }]] },
  { name: 'ゲーム実況', note: '小さい声も大きい声も聞きやすく', fx: [['gate', { th: -46 }], ['voice', { amt: 70 }], ['level', { amt: 80 }], ['limit', { top: -2 }]] },
  { name: '高い声', fx: [['pitch', { semi: 5 }]] }, { name: '低い声', fx: [['pitch', { semi: -5 }]] }, { name: 'ヘリウム声', fx: [['pitch', { semi: 11 }]] }, { name: '怪獣', fx: [['pitch', { semi: -12 }], ['dist', { drive: 6, mix: 35 }], ['reverb', { mix: 20, time: 2 }]] }, { name: 'ロボット', fx: [['robot', {}]] }, { name: '匿名の声', note: 'だれの声かわかりにくく', fx: [['pitch', { semi: -6 }], ['place', { kind: 0, mix: 25 }]] },
  { name: '電話の声', fx: [['place', { kind: 0 }]] }, { name: '心の声', note: 'ふんわり響かせる', fx: [['hp', { f: 160 }], ['reverb', { time: 2.4, mix: 38, pre: 30 }]] }, { name: '洞くつ', fx: [['reverb', { time: 4, size: 90, mix: 45 }], ['delay', { ms: 260, fb: 30, mix: 25 }]] }, { name: 'おふろ', fx: [['reverb', { time: 1, size: 15, mix: 45, damp: 10 }]] },
  { name: '音楽を引きしめる', fx: [['mbc', {}], ['limit', { top: -1, gain: 2 }]] }, { name: '重低音', fx: [['tone', { bass: 9, mid: 0, tre: 1 }], ['limit', { top: -1 }]] }, { name: '遠くの音楽', fx: [['place', { kind: 4 }], ['reverb', { mix: 25, time: 1.4 }]] },
];

// ---- 音の大きさを測る（ITU-R BS.1770） ------------------------------------------

/** 人の聞こえ方に合わせた大きさ（LUFS）。100ミリ秒ごとにためておく */
export class Loudness {
  #a = new Biquad(); #b = new Biquad(); #sum = 0; #n = 0; blocks = []; peak = 0;
  constructor() { this.#a.c = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]; this.#b.c = [1, -2, 1, -1.99004745483398, 0.99007225036621]; }
  push(L, R) {
    const l = Float32Array.from(L), r = Float32Array.from(R);
    for (let i = 0; i < l.length; i++) { const m = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (m > this.peak) this.peak = m; }
    this.#a.run(l, r); this.#b.run(l, r);
    for (let i = 0; i < l.length; i++) { this.#sum += l[i] * l[i] + r[i] * r[i]; if (++this.#n === RATE / 10) { this.blocks.push(this.#sum / this.#n); this.#sum = this.#n = 0; } }
  }
  #mean(n) { const b = this.blocks.slice(-n); return b.length ? lufs(b.reduce((a, x) => a + x, 0) / b.length) : -Infinity; }
  get momentary() { return this.#mean(4); }
  get short() { return this.#mean(30); }
  get integrated() {
    const b = this.blocks, w = [];
    for (let i = 3; i < b.length; i++) w.push((b[i] + b[i - 1] + b[i - 2] + b[i - 3]) / 4);
    if (!w.length && b.length) w.push(b.reduce((a, x) => a + x, 0) / b.length);
    const mean = (x) => x.reduce((a, y) => a + y, 0) / x.length, one = w.filter((x) => lufs(x) > -70);
    if (!one.length) return -Infinity;
    const cut = lufs(mean(one)) - 10, two = one.filter((x) => lufs(x) > cut);
    return lufs(mean(two.length ? two : one));
  }
  get peakDb() { return toDb(this.peak); }
}
const lufs = (x) => (x > 0 ? -0.691 + 10 * Math.log10(x) : -Infinity);
export { db, toDb };
