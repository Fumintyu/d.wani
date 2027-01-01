// 音の処理。素材の音を読み出し、速さを変え、音量をつけて1本に混ぜる。
// プレビューも書き出しも、この Mixer から同じ音を受け取る。

import * as MB from '../vendor/mediabunny.min.mjs';
import { hasSource } from './project.js';
import { clamp } from './util.js';

export const RATE = 48000;

/** 左右2本の音をためておく入れ物。先頭からの通し番号で読み出せる */
class Tape {
  constructor() { this.l = new Float32Array(16384); this.r = new Float32Array(16384); this.base = 0; this.len = 0; }
  get end() { return this.base + this.len; }
  push(l, r) {
    const n = l.length;
    if (this.len + n > this.l.length) {
      const size = Math.max(this.l.length * 2, this.len + n);
      for (const k of ['l', 'r']) { const b = new Float32Array(size); b.set(this[k].subarray(0, this.len)); this[k] = b; }
    }
    this.l.set(l, this.len);
    this.r.set(r, this.len);
    this.len += n;
  }
  /** at より前は捨てる */
  drop(at) {
    const k = clamp(at - this.base, 0, this.len);
    if (k < 8192 && k < this.len) return; // こまめに詰めると遅いので、ある程度たまってから
    this.l.copyWithin(0, k, this.len);
    this.r.copyWithin(0, k, this.len);
    this.base += k;
    this.len -= k;
  }
}

// ---- 素材から読む ----------------------------------------------------------

/** 5.1chなどは左右2本にまとめる */
function toStereo(s) {
  const n = s.numberOfFrames, ch = s.numberOfChannels;
  const plane = (i) => { const b = new Float32Array(n); s.copyTo(b, { planeIndex: i, format: 'f32-planar' }); return b; };
  const l = plane(0);
  if (ch === 1) return [l, l];
  const r = plane(1);
  if (ch >= 5) {
    const c = plane(2), ls = plane(ch === 5 ? 3 : 4), rs = plane(ch === 5 ? 4 : 5);
    for (let i = 0; i < n; i++) {
      l[i] = (l[i] + 0.7 * c[i] + 0.7 * ls[i]) * 0.5;
      r[i] = (r[i] + 0.7 * c[i] + 0.7 * rs[i]) * 0.5;
    }
  }
  return [l, r];
}

/** 素材の from 秒目から順に読む。音のないところは無音で埋める */
class Reader {
  constructor(m, from) {
    this.m = m;
    this.rate = m.rate;
    this.pos = 0;
    if (m.pcm) { this.at = Math.round(from * RATE); return; }
    this.t0 = m.base + from;
    this.it = new MB.AudioSampleSink(m.audio).samples(Math.max(0, this.t0), m.base + m.duration + 1);
    this.next = null; // 次のかたまりが始まるはずの位置
  }

  async pull(n) {
    const l = new Float32Array(n), r = new Float32Array(n);
    if (this.m.pcm) {
      const { pcm } = this.m;
      for (let i = 0, k = (this.at + this.pos) * 2; i < n && k + 1 < pcm.length; i++, k += 2) { l[i] = pcm[k] / 32768; r[i] = pcm[k + 1] / 32768; }
      this.pos += n;
      return [l, r];
    }
    let done = 0;
    while (done < n) {
      if (!this.chunk) {
        const got = this.over ? { done: true } : await this.it.next();
        if (got.done) { this.over = true; break; }
        const s = got.value;
        let at = Math.round((s.timestamp - this.t0) * this.rate);
        // 時刻の丸めによる小さなズレは、つながっているものとして扱う（プチプチ音を防ぐ）
        if (this.next !== null && Math.abs(at - this.next) < this.rate * 0.03) at = this.next;
        const [cl, cr] = toStereo(s);
        s.close();
        this.chunk = { l: cl, r: cr, at };
        this.next = at + cl.length;
      }
      const { chunk } = this, off = this.pos + done - chunk.at;
      if (off < 0) { done += Math.min(-off, n - done); continue; }
      if (off >= chunk.l.length) { this.chunk = null; continue; }
      const k = Math.min(chunk.l.length - off, n - done);
      l.set(chunk.l.subarray(off, off + k), done);
      r.set(chunk.r.subarray(off, off + k), done);
      done += k;
    }
    this.pos += n;
    return [l, r];
  }

  close() { this.over = true; this.it?.return(); }
}

// ---- サンプリング周波数の変換 ----------------------------------------------

const ZC = 12, RES = 512;
const SINC = new Float32Array(ZC * RES + 2);
for (let i = 0; i <= ZC * RES; i++) {
  const x = i / RES, w = x / ZC;
  const window = 0.42 + 0.5 * Math.cos(Math.PI * w) + 0.08 * Math.cos(2 * Math.PI * w);
  SINC[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * window;
}

/** ratio … 出力1個あたりに進む入力の個数。1より大きいと速く（高く）なる */
class Resampler {
  constructor(src, ratio) {
    this.src = src;
    this.ratio = ratio;
    this.scale = Math.min(1, 1 / ratio);
    this.half = Math.ceil(ZC / this.scale) + 1;
    this.tape = new Tape();
    this.tape.base = -this.half;
    this.tape.push(new Float32Array(this.half), new Float32Array(this.half));
    this.pos = 0;
  }

  async pull(n) {
    const { tape, ratio, scale, half } = this;
    const need = Math.floor(this.pos + (n - 1) * ratio) + half + 1 - tape.end;
    if (need > 0) tape.push(...(await this.src.pull(need)));
    const l = new Float32Array(n), r = new Float32Array(n), step = scale * RES;
    for (let i = 0; i < n; i++) {
      const c = this.pos + i * ratio, from = Math.ceil(c - ZC / scale), to = Math.floor(c + ZC / scale);
      let a = 0, b = 0;
      for (let k = from; k <= to; k++) {
        const x = Math.abs(k - c) * step, j = x | 0;
        const g = SINC[j] + (x - j) * (SINC[j + 1] - SINC[j]);
        a += tape.l[k - tape.base] * g;
        b += tape.r[k - tape.base] * g;
      }
      l[i] = a * scale;
      r[i] = b * scale;
    }
    this.pos += n * ratio;
    tape.drop(Math.floor(this.pos) - half - 1);
    return [l, r];
  }

  close() { this.src.close(); }
}

// ---- 声の高さを保ったまま速さを変える（WSOLA） -----------------------------

const WIN = 2048, HOP = WIN / 2, SEEK = 560;
const FADE = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));

class Stretcher {
  constructor(src, speed) {
    this.src = src;
    this.speed = speed;
    this.tape = new Tape();
    this.out = new Tape();
    this.k = 0;
    this.taken = 0;
    this.flow = 0; // 直前の切れ端の、自然な続きの位置
    this.tl = new Float32Array(HOP);
    this.tr = new Float32Array(HOP);
  }

  /** 直前の続きと波形が一番よく重なる位置を、target の前後から探す */
  #match(target) {
    const { l, r, base } = this.tape;
    const score = (d, stride) => {
      let dot = 0, energy = 1e-6;
      for (let i = 0; i < HOP; i += stride) {
        const a = l[this.flow + i - base] + r[this.flow + i - base], b = l[target + d + i - base] + r[target + d + i - base];
        dot += a * b;
        energy += b * b;
      }
      return dot / Math.sqrt(energy);
    };
    const low = -Math.min(SEEK, target - base);
    let best = 0, top = -Infinity;
    for (let d = low; d <= SEEK; d += 6) { const s = score(d, 6); if (s > top) { top = s; best = d; } }
    const mid = best;
    top = -Infinity;
    for (let d = Math.max(low, mid - 5); d <= Math.min(SEEK, mid + 5); d++) { const s = score(d, 3); if (s > top) { top = s; best = d; } }
    return target + best;
  }

  async #step() {
    const { tape } = this;
    const target = Math.round(this.k * HOP * this.speed);
    const need = Math.max(target + SEEK, this.flow) + WIN - tape.end;
    if (need > 0) tape.push(...(await this.src.pull(need)));
    const at = this.k === 0 ? 0 : this.#match(target);
    const l = new Float32Array(HOP), r = new Float32Array(HOP), off = at - tape.base;
    for (let i = 0; i < HOP; i++) {
      const up = this.k === 0 ? 1 : FADE[i], down = FADE[i + HOP];
      l[i] = this.tl[i] + tape.l[off + i] * up;
      r[i] = this.tr[i] + tape.r[off + i] * up;
      this.tl[i] = tape.l[off + HOP + i] * down;
      this.tr[i] = tape.r[off + HOP + i] * down;
    }
    this.out.push(l, r);
    this.flow = at + HOP;
    this.k++;
    tape.drop(Math.min(this.flow, Math.round(this.k * HOP * this.speed) - SEEK));
  }

  async pull(n) {
    const { out } = this;
    while (out.end < this.taken + n) await this.#step();
    const k = this.taken - out.base;
    const res = [out.l.slice(k, k + n), out.r.slice(k, k + n)];
    this.taken += n;
    out.drop(this.taken);
    return res;
  }

  close() { this.src.close(); }
}

/** 部品 o の、先頭から u 秒目以降の音を 48kHz で読めるようにする */
export function openSound(m, o, u) {
  const reader = new Reader(m, o.in + u * o.speed);
  const natural = reader.rate / RATE;
  if (o.speed === 1) return natural === 1 ? reader : new Resampler(reader, natural);
  if (!o.pitch) return new Resampler(reader, natural * o.speed);
  return new Stretcher(natural === 1 ? reader : new Resampler(reader, natural), o.speed);
}

// ---- 混ぜる ----------------------------------------------------------------

const EDGE = Math.round(RATE * 0.004); // つなぎ目の「プツッ」を防ぐごく短いフェード

/** 大きすぎる音を、割れないようになめらかに抑える */
const limit = (x) => {
  const a = Math.abs(x);
  return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
};

export class Mixer {
  /** lay は layout() の結果、mediaOf(id) は Media を返す関数、from は始める時刻（秒） */
  constructor(lay, mediaOf, from = 0) {
    this.pos = Math.round(from * RATE);
    this.parts = [];
    // 分割しただけで音が続いているところは、つなぎ目に何もしない
    const joined = (a, b) => a.f1 === b.f0 && !a.xOut && a.o.media === b.o.media && Math.abs(a.o.out - b.o.in) < 1e-3
      && a.o.speed === b.o.speed && (a.o.speed === 1 || !(a.o.pitch || b.o.pitch)) && a.o.vol === b.o.vol && !a.o.mute && !b.o.mute;
    for (const list of [lay.clips, lay.items, lay.audio]) {
      for (const e of list) {
        const m = hasSource(e.o) && mediaOf(e.o.media);
        if (!m || !m.hasAudio || e.o.mute || !(e.o.vol > 0)) continue;
        const s0 = Math.round(e.start * RATE), s1 = Math.round(e.cut * RATE);
        if (s1 <= Math.max(s0, this.pos)) continue;
        this.parts.push({
          o: e.o, m, s0, s1, xIn: e.xIn * RATE, xOut: e.xOut * RATE, sound: null,
          softIn: !list.some((x) => joined(x, e)), softOut: !list.some((x) => joined(e, x)),
        });
      }
    }
  }

  /** 続きの n 個分の音を [左, 右] で返す */
  async pull(n) {
    const L = new Float32Array(n), R = new Float32Array(n), { pos } = this;
    await Promise.all(this.parts.map(async (p) => {
      const a = Math.max(pos, p.s0), b = Math.min(pos + n, p.s1);
      if (b <= a || p.failed) return;
      let l, r;
      try {
        p.sound ||= openSound(p.m, p.o, (a - p.s0) / RATE);
        [l, r] = await p.sound.pull(b - a);
      } catch (e) {
        if (!this.closed) console.warn('音を読み込めませんでした', p.m.name, e);
        p.failed = true;
        return;
      }
      const { o } = p, len = p.s1 - p.s0;
      const fin = Math.min(o.fadeIn * RATE, len), fout = Math.min(o.fadeOut * RATE, len);
      for (let i = 0, u = a - p.s0, k = a - pos; i < b - a; i++, u++, k++) {
        const rest = len - u;
        let g = o.vol;
        if (u < fin) g *= u / fin;
        if (rest < fout) g *= rest / fout;
        if (u < p.xIn) g *= Math.sin((u / p.xIn) * (Math.PI / 2));
        else if (u < EDGE && p.softIn) g *= u / EDGE;
        if (rest < p.xOut) g *= Math.sin((rest / p.xOut) * (Math.PI / 2));
        else if (rest < EDGE && p.softOut) g *= rest / EDGE;
        L[k] += l[i] * g;
        R[k] += r[i] * g;
      }
      if (b === p.s1) p.sound.close();
    }));
    this.pos += n;
    for (let i = 0; i < n; i++) { L[i] = limit(L[i]); R[i] = limit(R[i]); }
    return [L, R];
  }

  close() {
    this.closed = true;
    for (const p of this.parts) p.sound?.close();
  }
}
