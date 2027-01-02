// 音のミキサー。素材の音を読み、速さ・音量・エフェクトをかけて、トラックごと・全体の順に混ぜる。
// プレビューも書き出しも、この Mixer から同じ音を受け取る。
//
//   クリップ … 素材 → 速さ → チャンネル → エフェクト → 音量・フェード・左右
//   トラック … クリップの合計 → エフェクト → フェーダー・左右
//   全体     … トラックの合計 → エフェクト → フェーダー → 音割れ防止
//
// 位置はすべて、シーケンスの先頭から数えたサンプル数（48kHz）。

import * as MB from '../vendor/mediabunny.min.mjs';
import { evaluate, sample } from './anim.js';
import { Chain, chainKey, db, learnNoise, Loudness, RATE, reach, resample, Sola, Tape } from './dsp.js';
import { camOf, newTrack, seqOf, srcAt } from './model.js';
import { endOf, nextOf, prevOf, transSpan } from './ops.js';
import { exact } from './time.js';
import { clamp, yieldToUI } from './util.js';

export { RATE };
const zeros = (n) => [new Float32Array(n), new Float32Array(n)];

// ---- 素材から読む ----------------------------------------------------------

/** 5.1chなどは左右2本にまとめる */
function toStereo(s) {
  const n = s.numberOfFrames, ch = s.numberOfChannels, plane = (i) => { const b = new Float32Array(n); s.copyTo(b, { planeIndex: i, format: 'f32-planar' }); return b; }, l = plane(0);
  if (ch === 1) return [l, l];
  const r = plane(1);
  if (ch >= 5) { const c = plane(2), ls = plane(ch === 5 ? 3 : 4), rs = plane(ch === 5 ? 4 : 5); for (let i = 0; i < n; i++) { l[i] = (l[i] + 0.7 * c[i] + 0.7 * ls[i]) * 0.5; r[i] = (r[i] + 0.7 * c[i] + 0.7 * rs[i]) * 0.5; } }
  return [l, r];
}

const WARM = 0.06; // 圧縮された音は直前の部分がないと正しく戻らないので、少し前から読み始める
/** 素材の from 秒目から順に読む。音のないところは無音で埋める */
class Reader {
  constructor(m, from) {
    this.m = m;
    this.rate = m.rate;
    this.pos = 0;
    if (m.pcm) { this.at = Math.round(from * RATE); return; }
    const t = m.base + from;
    this.start = Math.round(t * this.rate);
    this.it = new MB.AudioSampleSink(m.audio).samples(Math.max(0, t - WARM), m.base + m.duration + 1);
    this.next = null; // 次のかたまりが始まるはずの位置
  }
  async pull(n) {
    const [l, r] = zeros(n);
    if (this.m.pcm) {
      const { pcm } = this.m;
      for (let i = 0, k = (this.at + this.pos) * 2; i < n && k + 1 < pcm.length; i++, k += 2) if (k >= 0) { l[i] = pcm[k] / 32768; r[i] = pcm[k + 1] / 32768; }
      this.pos += n;
      return [l, r];
    }
    let done = 0;
    while (done < n) {
      if (!this.chunk) {
        const got = this.over ? { done: true } : await this.it.next();
        if (got.done) { this.over = true; break; }
        const s = got.value;
        let at = Math.round(s.timestamp * this.rate) - this.start;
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

/** from 秒目から、前へさかのぼって読む。open(秒) はそこから前向きに読む装置を返す関数 */
class Reverse {
  constructor(open, rate, from) { Object.assign(this, { open, rate, end: from, size: Math.round(rate * 0.8), at: 0, buf: null }); }
  async pull(n) {
    const [l, r] = zeros(n), { size } = this;
    for (let done = 0; done < n;) {
      if (!this.buf || this.at >= size) {
        if (this.end <= 0 || this.closed) break;
        const a = this.end - size / this.rate, src = this.open(a);
        try { this.buf = await src.pull(size); } finally { src.close(); }
        this.end = a;
        this.at = 0;
      }
      const k = Math.min(n - done, size - this.at), [a, b] = this.buf;
      for (let i = 0, j = size - 1 - this.at; i < k; i++, j--) { l[done + i] = a[j]; r[done + i] = b[j]; }
      done += k;
      this.at += k;
    }
    return [l, r];
  }
  close() { this.closed = true; }
}

/** 読む速さを変える。map(i) は、出力 i 番目にあたる入力の位置 */
class Vari {
  constructor(src, map) { this.src = src; this.map = map; this.tape = new Tape(); this.at = 0; }
  async pull(n) {
    const [l, r] = zeros(n), { tape, map } = this, K = 256, parts = [];
    let need = 0, low = Infinity;
    for (let i = 0; i < n; i += K) { const k = Math.min(K, n - i), a = map(this.at + i), ratio = Math.max(1e-6, (map(this.at + i + k) - a) / k), w = reach(ratio); parts.push([a, ratio, k, i]); need = Math.max(need, Math.ceil(a + k * ratio) + w); low = Math.min(low, Math.floor(a) - w); }
    if (need > tape.end) tape.push(...(await this.src.pull(need - tape.end)));
    for (const [a, ratio, k, i] of parts) resample(tape, a, ratio, k, l, r, i);
    this.at += n;
    tape.drop(Math.floor(map(this.at)) - 64 - (Math.floor(parts.at(-1)[0]) - low));
    return [l, r];
  }
  close() { this.src.close(); }
}
/** 声の高さを保ったまま速さを変える */
class Stretch {
  constructor(src, map) { this.src = src; this.sola = new Sola(map); this.at = 0; }
  async pull(n) {
    const { sola } = this;
    while (sola.out.end < this.at + n) { const need = sola.need - sola.tape.end; if (need > 0) sola.tape.push(...(await this.src.pull(need))); sola.step(); }
    const out = sola.out.slice(this.at, n);
    this.at += n;
    sola.out.drop(this.at);
    return out;
  }
  close() { this.src.close(); }
}
/** 入れ子のシーケンスの音 */
class Nested {
  /** only … 鳴らすトラックを1本にしぼるとき（カメラの束）の、トラックの id */
  constructor(x, q, sec, only = null) { const s = only ? { ...q, tracks: q.tracks.filter((t) => t.id === only).map((t) => ({ ...t, off: false, solo: false })) } : q; this.mixer = new Mixer({ p: x.p, s, media: x.media, pos: Math.round(sec * RATE), inner: true }); }
  pull(n) { return this.mixer.pull(n); }
  close() { this.mixer.close(); }
}

/** 先に読んでためておく。再生中に読み込みが遅れても、音が途切れにくくなる */
class Ahead {
  constructor(src) { this.src = src; this.tape = new Tape(); this.at = 0; this.want = 0; this.job = null; }
  fill(n) {
    this.want = Math.max(this.want, this.at + n);
    return (this.job ||= (async () => { try { while (this.tape.end < this.want && !this.closed) this.tape.push(...(await this.src.pull(clamp(this.want - this.tape.end, 1024, 12000)))); } finally { this.job = null; } })());
  }
  async pull(n) {
    while (this.tape.end < this.at + n && !this.closed) await this.fill(n);
    const out = this.closed ? zeros(n) : this.tape.slice(this.at, n);
    this.at += n;
    this.tape.drop(this.at);
    return out;
  }
  close() { this.closed = true; this.src.close(); }
}

const LEAD = 32; // 速さを変える計算では前後の音も使うので、少し手前から読んでおく
/** クリップ c の、先頭から u 秒目以降の音を 48kHz で読めるようにする */
export function openSound(x, c, u) {
  const q = c.seq ? seqOf(x.p, c.seq) : null, m = q ? null : x.media(c.media), rate = q ? RATE : m.rate, natural = rate / RATE, t0 = srcAt(c, u), dir = c.rev ? -1 : 1, curved = !!c.ramp?.length;
  const at = (sec) => (q ? new Nested(x, q, sec, camOf(q, c)) : new Reader(m, sec)), open = (sec) => (c.rev ? new Reverse(at, rate, sec) : at(sec));
  if (natural === 1 && c.speed === 1 && !curved) return open(t0);
  const go = curved ? (i) => Math.abs(srcAt(c, u + i / RATE) - t0) * RATE : (i) => i * c.speed;
  if (natural === 1 && c.pitch) return new Stretch(open(t0), go);
  // 素材の何番目の音から始まるか。端数も合わせて、分割したところで音がずれないようにする
  const k = ((m?.base || 0) + t0) * rate, from = LEAD + dir * (k - Math.round(k)), src = open(t0 - (dir * LEAD) / rate);
  if (!c.pitch || (c.speed === 1 && !curved)) return new Vari(src, (i) => from + go(i) * natural);
  return new Stretch(new Vari(src, (i) => from + i * natural), go);
}

/** その素材の静かな部分から、雑音の音色を調べておく（ノイズ除去用） */
export function noiseOf(m) {
  return (m.noise ||= (async () => {
    const total = m.duration, each = Math.min(4, total), k = Math.min(8, Math.max(1, Math.floor(total / each))), L = [], R = [];
    for (let i = 0; i < k; i++) { const c = { media: m.id, in: k > 1 ? ((total - each) * i) / (k - 1) : 0, speed: 1 }, s = openSound({ media: () => m }, c, 0); try { const [l, r] = await s.pull(Math.round(each * RATE)); L.push(l); R.push(r); } finally { s.close(); } await yieldToUI(); }
    const all = [L, R].map((list) => { const o = new Float32Array(list.reduce((a, b) => a + b.length, 0)); let at = 0; for (const b of list) { o.set(b, at); at += b.length; } return o; });
    return learnNoise(() => all, all[0].length);
  })().catch((e) => { console.warn('雑音を調べられませんでした', m.name, e); m.noise = null; return null; }));
}

// ---- 混ぜる ----------------------------------------------------------------

const EDGE = Math.round(RATE * 0.004); // つなぎ目の「プツッ」を防ぐごく短いフェード
const SHAPE = { power: (k) => Math.sin((clamp(k, 0, 1) * Math.PI) / 2), gain: (k) => clamp(k, 0, 1), exp: (k) => clamp(k, 0, 1) ** 2.2 };
const sides = (pan) => { const x = clamp(pan, -100, 100) / 100; return [x > 0 ? 1 - x : 1, x < 0 ? 1 + x : 1]; };

/** エフェクトの並びを通す。遅れる分は余分に読んで打ち消す */
class Bus {
  constructor(afx, pos, env) { this.chain = new Chain(afx, env); this.at = pos; this.skip = this.chain.latency; }
  /** input(位置, 数) から受け取って、次の n 個を返す */
  async render(n, afx, input) {
    const { skip } = this, [l, r] = await input(this.at, n + skip);
    this.at += n + skip;
    if (this.chain.procs.length) { const K = 1024; for (let i = 0; i < l.length; i += K) { this.chain.set(typeof afx === 'function' ? afx(this.at - l.length + i) : afx); this.chain.run(l.subarray(i, i + K), r.subarray(i, i + K)); } }
    this.skip = 0;
    return skip ? [l.slice(skip), r.slice(skip)] : [l, r];
  }
}

/** 音のクリップ1つ */
class Unit {
  constructor(x, c) { this.x = x; this.c = c; this.pos = null; }
  close() { this.sound?.close(); this.sound = this.bus = null; this.pos = null; }

  /** a から b までの音。呼ぶたびに位置が続いていれば、前の続きを読む */
  async render(a, b) {
    if (this.failed) return null;
    if (this.pos !== a) {
      this.close();
      const m = this.c.media && this.x.media(this.c.media), noise = m && (this.c.afx || []).some((e) => e.type === 'denoise' && e.on !== false) ? await noiseOf(m) : null;
      this.bus = new Bus(this.c.afx, a, { noise });
      this.pos = a;
    }
    const out = await this.bus.render(b - a, (at) => this.#state(at).afx, (at, n) => this.#read(at, n));
    this.#shape(a, out);
    this.pos = b;
    return out;
  }
  /** 出番の少し前から読み始めておく */
  prefetch(pos, n) {
    if (this.failed || pos + n <= this.s0 || pos >= this.s1) return;
    if (!this.sound) this.#open(Math.max(pos, this.s0));
    this.sound?.fill(n);
  }
  #open(at) {
    try { this.sound = new Ahead(openSound(this.x, this.c, at / RATE - this.c.f / exact(this.fps))); this.from = at; } catch (e) { this.#fail(e); }
  }
  #fail(e) { if (!this.x.closed) console.warn('音を読み込めませんでした', this.c.name, e); this.failed = true; }

  async #read(at, n) {
    const out = zeros(n), a = Math.max(at, this.s0), b = Math.min(at + n, this.s1);
    if (b <= a) return out;
    if (this.sound && this.from !== a) { this.sound.close(); this.sound = null; }
    if (!this.sound) this.#open(a);
    if (this.failed) return out;
    let l, r;
    try { [l, r] = await this.sound.pull(b - a); } catch (e) { this.#fail(e); return out; }
    this.from = b;
    const { ch } = this.c;
    if (ch && ch !== 'st') for (let i = 0; i < l.length; i++) { const x = l[i], y = r[i]; if (ch === 'l') r[i] = x; else if (ch === 'r') l[i] = y; else if (ch === 'mono') l[i] = r[i] = (x + y) / 2; else { l[i] = y; r[i] = x; } }
    for (let i = 0; i < l.length; i++) { const u = a + i - this.s0, v = this.s1 - a - i; let g = 1; if (u < EDGE && this.softIn) g = u / EDGE; if (v < EDGE && this.softOut) g *= v / EDGE; out[0][a - at + i] = l[i] * g; out[1][a - at + i] = r[i] * g; }
    return out;
  }

  #state(at) { const { c } = this, f = (at / RATE) * exact(this.fps); return evaluate(c, clamp(f, c.f, endOf(c)) - c.f + c.z); }
  /** 音量・左右・フェードをかける */
  #shape(from, [l, r]) {
    const { c, xi, xo } = this, moving = c.k && (c.k.vol?.length || c.k.pan?.length), fixed = moving ? null : [db(c.vol) * (c.vol <= -60 ? 0 : 1), ...sides(c.pan)];
    const gains = (at) => {
      let [g, a, b] = fixed || (() => { const s = this.#state(at); return [s.vol <= -60 ? 0 : db(s.vol), ...sides(s.pan)]; })();
      const u = at - this.c0, v = this.c1 - at;
      if (this.fi && u < this.fi) g *= SHAPE.power(u / this.fi);
      if (this.fo && v < this.fo) g *= SHAPE.power(v / this.fo);
      if (xi && at < xi.b) g *= SHAPE[xi.type]((at - xi.a) / (xi.b - xi.a));
      if (xo && at >= xo.a) g *= SHAPE[xo.type]((xo.b - at) / (xo.b - xo.a));
      return [g * a, g * b];
    };
    let p = gains(from);
    for (let i = 0, n; i < l.length; i += n) {
      n = Math.min(upTo(from + i), l.length - i);
      const q = gains(from + i + n), da = (q[0] - p[0]) / n, dz = (q[1] - p[1]) / n;
      for (let j = 0; j < n; j++) { l[i + j] *= p[0] + da * j; r[i + j] *= p[1] + dz * j; }
      p = q;
    }
  }
}

/** 入れ子のシーケンスの、音に関わる中身を表す短い印。中身が変わっていなければ、読んでいる音をそのまま使い続けられる */
function soundMark(p, id, seen, media) {
  if (seen.has(id)) return seen.get(id);
  seen.set(id, '');
  const q = seqOf(p, id);
  let m = '';
  if (q) { const l = q.tracks.filter((t) => t.type === 'a'), text = JSON.stringify([q.fps, q.vol, q.k, q.afx, l, l.map((t) => t.clips.map((c) => +!!(c.media && media(c.media)?.hasAudio)))]); let a = 5381, b = 52711; for (let i = 0; i < text.length; i++) { const k = text.charCodeAt(i); a = (a * 33) ^ k; b = (b * 31) ^ k; } m = [text.length, a >>> 0, b >>> 0, ...l.flatMap((t) => t.clips.filter((c) => c.seq).map((c) => soundMark(p, c.seq, seen, media)))].join('.'); }
  seen.set(id, m);
  return m;
}
const same = (a, b) => a.media === b.media && a.seq === b.seq && (a.cam || '') === (b.cam || '') && a.speed === b.speed && !!a.rev === !!b.rev && !a.ramp?.length && !b.ramp?.length && (a.speed === 1 || !(a.pitch || b.pitch));
/** 分割しただけで、音がそのまま続いているか */
const joined = (a, b, fps) => same(a, b) && Math.abs(srcAt(a, a.n / exact(fps)) - b.in) < 1e-3 && a.vol === b.vol && a.pan === b.pan && !a.fo && !b.fi && !chainKey(a.afx) && !chainKey(b.afx) && !a.k?.vol && !b.k?.vol;

/** トラックや全体の、ある時刻（サンプル）での [左, 右] の大きさを返す関数。キーフレームがなければ、いつも同じ大きさ */
function levelOf(x, fps) {
  const kv = x.k?.vol?.length ? x.k.vol : null, kp = x.k?.pan?.length ? x.k.pan : null, f = exact(fps) / RATE;
  const at = (i) => { const v = kv ? sample(kv, i * f) : x.vol, g = v <= -60 ? 0 : db(v), [a, b] = sides((kp ? sample(kp, i * f) : x.pan) || 0); return [g * a, g * b]; };
  if (kv || kp) return Object.assign(at, { moving: true });
  const g = at(0);
  return () => g;
}
/** 動いている値を求め直す区切り（256ごと）までの数。区切りを時刻に合わせておくと、読む長さや始める位置を変えても同じ音になる */
const upTo = (i) => 256 - (((i % 256) + 256) % 256);
/** go(時刻) の大きさへ、直前の大きさ was からなめらかにつないでかける。最後の大きさを返す */
function glide([l, r], from, go, was) {
  let p = was || go(from);
  for (let i = 0, n; i < l.length; i += n) {
    n = Math.min(go.moving ? upTo(from + i) : Infinity, l.length - i);
    const q = go(from + i + n), da = (q[0] - p[0]) / n, dz = (q[1] - p[1]) / n;
    for (let j = 0; j < n; j++) { l[i + j] *= p[0] + da * j; r[i + j] *= p[1] + dz * j; }
    p = q;
  }
  return p;
}

/** 大きすぎる音を、割れないようになめらかに抑える。−1dB までは何もしない */
const soft = (x) => { const a = Math.abs(x); return a <= 0.891 ? x : Math.sign(x) * (0.891 + 0.109 * Math.tanh((a - 0.891) / 0.109)); };

export class Mixer {
  #units = new Map(); #tracks = new Map(); #busy = null;
  /** media(id) は Media を返す関数、pos は始める位置。meters を true にすると、メーター用の値を levels にためる */
  constructor({ p, s, media, pos = 0, meters = false, inner = false }) {
    this.pos = pos;
    this.inner = inner;
    this.levels = meters ? [] : null;
    this.loud = meters ? new Loudness() : null;
    this.media = media;
    this.update(p, s);
    this.bus = new Bus(s.afx, pos);
    this.post = s.post ? new Bus(s.post, pos) : null; // 書き出しで音量をそろえるときの、いちばん最後の仕上げ
    this.masterKey = chainKey(s.afx);
  }

  /** 編集されたあとの内容に差しかえる。変わっていない部分は、そのまま続きを鳴らす */
  update(p, s) {
    this.p = p; this.s = s;
    const keep = new Set(), k = RATE / exact(s.fps), at = (f) => Math.round(f * k), marks = new Map();
    this.plan = s.tracks.filter((t) => t.type === 'a').map((t) => {
      const units = [];
      for (const c of t.clips) {
        const m = c.media && this.media(c.media);
        if (c.off || !c.speed || (c.seq ? !seqOf(p, c.seq) : !m?.hasAudio)) continue;
        const head = transSpan(t, c, 'ti'), next = nextOf(t, c), tail = next && !next.off && next.ti ? transSpan(t, next, 'ti') : c.to ? transSpan(t, c, 'to') : null, prev = prevOf(t, c);
        const key = JSON.stringify([c.media, c.seq && [c.seq, c.cam, soundMark(p, c.seq, marks, this.media)], c.f, c.in, c.speed, c.rev, c.ramp, c.pitch, c.ch, s.fps, chainKey(c.afx)]);
        let u = this.#units.get(c.id);
        if (u && u.key !== key) { u.close(); u = null; }
        u ||= new Unit(this, c);
        const x = (q, out) => q && { a: at(q.f0), b: Math.max(at(q.f0) + 1, at(q.f1)), type: SHAPE[q.x.type] ? q.x.type : 'power', out };
        Object.assign(u, { key, c, fps: s.fps, c0: at(c.f), c1: at(endOf(c)), s0: at(head ? head.f0 : c.f), s1: at(tail ? tail.f1 : endOf(c)), xi: x(head), xo: x(tail), fi: at(Math.min(c.fi || 0, c.n)), fo: at(Math.min(c.fo || 0, c.n)) });
        u.softIn = !(prev && !head && joined(prev, c, s.fps)); u.softOut = !(next && !tail && joined(c, next, s.fps));
        this.#units.set(c.id, u);
        keep.add(c.id);
        units.push(u);
      }
      return { t, units };
    });
    for (const [id, u] of this.#units) if (!keep.has(id)) { u.close(); this.#units.delete(id); }
    for (const id of this.#tracks.keys()) if (!this.plan.some((x) => x.t.id === id)) this.#tracks.delete(id);
    const solo = this.plan.some((x) => x.t.solo && !x.t.off);
    for (const x of this.plan) x.mute = x.t.off || (solo && !x.t.solo);
  }
  get empty() { return !this.plan.some((x) => !x.mute && x.units.length); }

  /** 続きの n 個分の音を [左, 右] で返す */
  async pull(n) {
    while (this.#busy) await this.#busy;
    let free;
    this.#busy = new Promise((r) => { free = r; });
    try { return await this.#pull(n); } finally { this.#busy = null; free(); }
  }
  /** トラックを合わせて、全体のエフェクトと音量をかける */
  async #sumUp(at, n) {
    const { s } = this, out = await this.bus.render(n, s.afx, (a, m) => this.#mix(a, m));
    this.gain = glide(out, at, levelOf({ vol: s.vol, k: s.k && { vol: s.k.vol } }, s.fps), this.gain);
    return out;
  }
  async #pull(n) {
    const { s } = this, key = chainKey(s.afx);
    if (key !== this.masterKey) { this.masterKey = key; this.bus = new Bus(s.afx, this.pos); }
    const [l, r] = this.post ? await this.post.render(n, s.post, (at, m) => this.#sumUp(at, m)) : await this.#sumUp(this.pos, n);
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      const x = Math.abs(l[i]), y = Math.abs(r[i]);
      if (x > a) a = x;
      if (y > b) b = y;
    }
    if (this.levels) { this.levels.push({ at: this.pos, n, master: [a, b], tracks: this.last, gr: this.bus.chain.reduction }); if (this.levels.length > 400) this.levels.splice(0, 200); this.loud.push(l, r); }
    if (!this.inner) for (let i = 0; i < n; i++) { l[i] = soft(l[i]); r[i] = soft(r[i]); }
    this.pos += n;
    return [l, r];
  }

  async #mix(at, n) {
    const { s } = this, [L, R] = zeros(n), last = (this.last = {});
    await Promise.all(this.plan.map(async ({ t, units, mute }) => {
      if (mute) { for (const u of units) u.close(); this.#tracks.delete(t.id); last[t.id] = [0, 0]; return; }
      let node = this.#tracks.get(t.id);
      const key = chainKey(t.afx);
      if (!node || node.key !== key || node.next !== at) { node = { key, bus: new Bus(t.afx, at), g: node?.key === key ? node.g : null }; this.#tracks.set(t.id, node); }
      if (!units.length && !key) { node.next = at + n; last[t.id] = [0, 0]; return; }
      const [l, r] = await node.bus.render(n, t.afx, (a, m) => this.#sum(units, a, m));
      node.next = at + n;
      node.g = glide([l, r], at, levelOf(t, s.fps), node.g);
      let pl = 0, pr = 0;
      for (let i = 0; i < n; i++) {
        const a = l[i], b = r[i], p = a < 0 ? -a : a, q = b < 0 ? -b : b;
        L[i] += a; R[i] += b;
        if (p > pl) pl = p;
        if (q > pr) pr = q;
      }
      last[t.id] = [pl, pr];
      if (this.levels) last[t.id].gr = node.bus.chain.reduction;
    }));
    return [L, R];
  }
  async #sum(units, at, n) {
    const [L, R] = zeros(n);
    await Promise.all(units.map(async (u) => {
      const a = Math.max(at, u.s0), b = Math.min(at + n, u.s1 + Math.round((u.bus?.chain.tail || 0) * RATE));
      if (b <= a) { if (at >= u.s1 && u.pos !== null) u.close(); return; }
      const got = await u.render(a, b);
      if (!got) return;
      for (let i = 0, k = a - at; i < b - a; i++, k++) { L[k] += got[0][i]; R[k] += got[1][i]; }
    }));
    return [L, R];
  }

  /** いまの位置から sec 秒先までに鳴る音を、裏で読んでおく */
  prefetch(sec) { const n = Math.round(sec * RATE); for (const { units, mute } of this.plan) if (!mute) for (const u of units) u.prefetch(this.pos, n); }

  close() { this.closed = true; for (const u of this.#units.values()) u.close(); }
}

// ---- まとめて調べる --------------------------------------------------------

/** クリップの音を、12kHz・モノラルで取り出す */
export async function mono(env, c, fps, tick) {
  const n = Math.round((c.n / fps) * RATE), out = new Float32Array(Math.floor(n / 4)), K = 15, fir = Float64Array.from({ length: K * 2 + 1 }, (_, i) => { const t = i - K, w = 0.5 + 0.5 * Math.cos((Math.PI * t) / (K + 1)); return (t ? Math.sin(Math.PI * t * 0.22) / (Math.PI * t) : 0.22) * w; }), snd = openSound(env, c, 0);
  let tail = new Float32Array(K * 2), w = 0;
  try {
    for (let at = 0; at < n;) {
      const k = Math.min(RATE, n - at), [l, r] = await snd.pull(k), x = new Float32Array(tail.length + k);
      x.set(tail); for (let i = 0; i < k; i++) x[tail.length + i] = (l[i] + r[i]) * 0.5;
      for (; w * 4 < at + k - K && w < out.length; w++) { const o = w * 4 - at + K * 2; if (o - K < 0) continue; let v = 0; for (let j = -K; j <= K; j++) v += fir[j + K] * (x[o + j] || 0); out[w] = v; }
      tail = x.slice(x.length - K * 2); at += k;
      await tick?.(at / n);
    }
  } finally { snd.close(); }
  return out;
}

/** from〜to コマの音の大きさを測る。{ lufs, peak（dB）, short（いちばん大きい3秒） } */
export async function measure({ p, s, media, from = 0, to, signal, onProgress }) {
  const k = RATE / exact(s.fps), a = Math.round(from * k), b = Math.round(to * k), mixer = new Mixer({ p, s, media, pos: a, inner: true }), loud = new Loudness();
  let short = -Infinity;
  try {
    for (let at = a; at < b;) { if (signal?.aborted) return null; const n = Math.min(RATE, b - at); loud.push(...(await mixer.pull(n))); short = Math.max(short, loud.short); at += n; onProgress?.((at - a) / (b - a)); await yieldToUI(); }
  } finally { mixer.close(); }
  return { lufs: loud.integrated, peak: loud.peakDb, short };
}
/** クリップ1つだけの大きさ（音量の設定やフェードは入れない） */
export function measureClip({ p, s, media, c, signal }) {
  const t = { ...newTrack('a', ''), clips: [{ ...c, f: 0, vol: 0, pan: 0, fi: 0, fo: 0, ti: null, to: null, off: false, k: Object.fromEntries(Object.entries(c.k || {}).filter(([x]) => x !== 'vol' && x !== 'pan')) }] };
  return measure({ p, s: { ...s, tracks: [t], afx: [], vol: 0, k: null }, media, to: c.n, signal });
}
