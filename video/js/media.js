// 読み込んだ素材（動画・写真・音声）。中身を調べ、コマや波形を取り出す。
// ファイルは端末の中だけで扱い、どこにも送らない。

import * as MB from '../vendor/mediabunny.min.mjs';
import { clamp, makeCanvas, sleep, uid, yieldToUI } from './util.js';

/** 画面にそのまま出せる日本語の説明がついたエラー */
export class MediaError extends Error {}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|heic|heif|bmp|svg)$/i;
export const CODEC_NAME = { avc: 'H.264', hevc: 'H.265（HEVC）', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', prores: 'ProRes', aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC' };
const PHOTO_MAX = 4096; // 写真を開くときの、長い辺の上限
const PHOTO_STEPS = [720, 1080, 1620, 2430]; // プレビュー用に開く大きさ。拡大のたびに開き直さないよう、段階に分ける
const PHOTO_HOLD = 24e6; // プレビュー用に開いたままにしておく、写真の画素数の合計
const THUMB_H = 90, FINE = 500; // 小さな絵の高さと、あとから作った分を持っておく枚数

// コマの時刻はファイル内で丸められていることがある（33.33ms → 34ms など）。
// ちょうどの時刻で探すと1つ前のコマを拾うため、ほんの少し先を見る。
export const NUDGE = 0.003;

export const mediaOk = () => typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined';

/** 波形。1秒を200個に分けた大きさ（0〜255）と、それを8個ずつまとめたもの */
export const PEAKS = 200;
export class Peaks {
  constructor(sec) { this.n = Math.ceil(sec * PEAKS) + 1; this.ch = [0, 1].map(() => [0, 1, 2, 3].map((k) => new Uint8Array((this.n >> (k * 3)) + 1))); this.done = 0; }
  put(c, i, v) { if (i < 0 || i >= this.n) return; const x = Math.min(255, Math.ceil(v * 255)); for (let k = 0; k < 4; k++) { const a = this.ch[c][k], j = i >> (k * 3); if (a[j] < x) a[j] = x; else if (k) break; } }
  /** a〜b 秒のあいだの、いちばん大きな値（0〜1） */
  max(c, a, b) {
    const span = (b - a) * PEAKS, k = span >= 2048 ? 3 : span >= 256 ? 2 : span >= 32 ? 1 : 0, q = this.ch[c][k], z = PEAKS / 8 ** k, j = Math.min(q.length - 1, Math.max(Math.floor(a * z), Math.ceil(b * z) - 1));
    let m = 0;
    for (let i = Math.max(0, Math.floor(a * z)); i <= j; i++) if (q[i] > m) m = q[i];
    return m / 255;
  }
}

/** あとから作った小さな絵。たまりすぎたら、しばらく使っていないものから捨てる */
const fine = new Map();
const keepFine = (key, v) => { fine.delete(key); fine.set(key, v); if (fine.size > FINE) fine.delete(fine.keys().next().value); return v; };

export class Media {
  constructor(props) {
    Object.assign(this, {
      id: '', name: '', kind: 'video', blob: null, duration: 0, w: 0, h: 0, fps: 0, note: '', info: {},
      thumbs: [], peaks: null, hasAudio: false, saved: false, proxy: null,
      input: null, video: null, audio: null, base: 0, first: 0, alpha: false, rate: 48000, pcm: null, wish: new Map(),
    }, props);
  }

  /** 写真を、長い辺が side に収まる大きさで開く。使い終わったら free() で手放す */
  photo(side) {
    const k = Math.min(1, Math.min(side, PHOTO_MAX) / Math.max(this.w, this.h));
    return withImage(this.blob, (img) => shrink(img, this.w * k, this.h * k));
  }

  /** コマを取り出す装置。長い辺が maxSide を超えないように縮める */
  frames(maxSide, pool = 0) {
    const k = Math.min(1, maxSide / Math.max(this.w, this.h));
    return new MB.CanvasSink(this.video, {
      width: Math.max(2, Math.round(this.w * k)), height: Math.max(2, Math.round(this.h * k)),
      fit: 'fill', poolSize: pool, alpha: this.alpha,
    });
  }

  /** 素材の t 秒目を、ファイル内の時刻に直す */
  stamp(t) { return Math.max(this.first, this.base + clamp(t, 0, this.duration) + NUDGE); }

  /** t 秒目に近い小さな絵（すぐ返せるもの。無ければ null） */
  thumbAt(t) { const i = this.#near(t); return i < 0 ? null : this.thumbs[i].canvas; }
  #near(t) {
    const { thumbs } = this;
    if (!thumbs.length) return -1;
    let lo = 0, hi = thumbs.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (thumbs[mid].t <= t) lo = mid; else hi = mid - 1; }
    return lo + 1 < thumbs.length && thumbs[lo + 1].t - t < t - thumbs[lo].t ? lo + 1 : lo;
  }
  /** t 秒目の小さな絵。span 秒以内のものがなければ、近いものを返しつつ、あとで作ってもらう */
  thumbFor(t, span) {
    const i = this.#near(t);
    if (this.kind !== 'video' || i < 0) return i < 0 ? null : this.thumbs[i].canvas;
    if (Math.abs(this.thumbs[i].t - t) <= span / 2) return this.thumbs[i].canvas;
    const step = 2 ** Math.round(Math.log2(Math.max(1 / 60, span))), at = clamp(Math.round(t / step) * step, 0, this.duration), key = `${this.id}:${at}`, hit = fine.get(key);
    if (hit) return keepFine(key, hit);
    this.wish.set(at, performance.now());
    this.onwish?.(this);
    return this.thumbs[i].canvas;
  }

  dispose() {
    this.gone = true;
    this.input?.dispose();
    this.proxy?.dispose();
    this.thumbs = [];
    for (const k of [...fine.keys()]) if (k.startsWith(this.id + ':')) fine.delete(k);
  }
}

/**
 * stamps（ファイル内の時刻の並び）の順に、コマを1枚ずつ渡す。
 * 時間が戻っていく並び（逆再生）のときは、少しまとめて読んでから逆の順に渡す。hold は一度に持ってよい画素数
 */
export async function* supply(m, side, stamps, { pool = 3, hold = 24e6 } = {}) {
  const it = stamps[Symbol.iterator](), first = it.next(), second = first.done ? first : it.next();
  if (first.done) return;
  const back = !second.done && second.value < first.value - 1e-6;
  const all = (function* () { yield first.value; if (!second.done) yield second.value; yield* { [Symbol.iterator]: () => it }; })();
  if (!back) { yield* m.frames(side, pool).canvasesAtTimestamps(all); return; }
  const k = Math.min(1, side / Math.max(m.w, m.h)), n = clamp(Math.floor(hold / (m.w * m.h * k * k)), 4, 40), sink = m.frames(side, n * 2 + 4);
  let size = Math.min(n, 12); // 最初は少しだけ読んで、早く渡し始める
  const load = async () => {
    const want = [], k2 = size;
    size = Math.min(n, size * 2);
    while (want.length < k2) { const q = all.next(); if (q.done) break; want.push(q.value); }
    const got = [];
    for await (const f of sink.canvasesAtTimestamps([...want].reverse())) got.push(f);
    return got.reverse();
  };
  for (let next = load(); ;) {
    const got = await next;
    if (!got.length) return;
    next = load();
    next.catch(() => {}); // 失敗は、受け取るときに伝わる
    yield* got;
  }
}

// ---- 開く ------------------------------------------------------------------

async function withImage(blob, use) {
  const url = URL.createObjectURL(blob), img = new Image();
  img.src = url;
  try {
    await img.decode();
    return use(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function shrink(img, w, h) {
  const c = makeCanvas(w, h), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** 大きな絵のメモリを、すぐに返す */
export const free = (canvas) => { if (canvas) canvas.width = canvas.height = 0; };

async function openImage(id, name, blob) {
  try {
    return await withImage(blob, (img) => {
      // SVGはどれだけ広げてもぼやけないので、もとの大きさに関係なく大きめとして扱う
      const k = /svg/i.test(blob.type) ? 2048 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1) : 1;
      const w = Math.round((img.naturalWidth || 1) * k), t = Math.round((img.naturalHeight || 1) * k), small = Math.min(1, 180 / Math.min(w, t));
      return new Media({ id, name, blob, kind: 'image', w, h: t, thumbs: [{ t: 0, canvas: shrink(img, w * small, t * small) }] });
    });
  } catch {
    throw new MediaError(/hei[cf]/i.test(blob.type + name)
      ? 'このブラウザではHEIC形式の写真を開けません。JPEGに変換してから追加してください。'
      : 'この画像は開けませんでした。ファイルが壊れているか、対応していない形式です。');
  }
}

/**
 * プレビューで使う写真の置き場。大きいまま全部持つとスマホのメモリが足りなくなるので、
 * 映すときに開き、しばらく映っていないものから手放す
 */
export class Shelf {
  #held = new Map(); #turn = 0;
  idle = null; // 開いている途中なら、終わるまで待てる Promise

  /** ready() は、新しく開けたときに呼ばれる */
  constructor(ready) { this.ready = ready; }

  /** 画面を描くたびに呼ぶ。どれがしばらく映っていないかを知るために使う */
  turn() { this.#turn++; }

  /** いま出せるいちばん細かい絵。side に足りなければ、裏で開いておく */
  get(m, side) {
    let s = this.#held.get(m);
    if (!s) this.#held.set(m, (s = { canvas: null, side: 0, want: 0, turn: 0 }));
    s.turn = this.#turn;
    s.want = Math.min(PHOTO_STEPS.find((x) => x >= side) ?? PHOTO_MAX, Math.max(m.w, m.h));
    if (s.want > s.side) this.idle ??= this.#open().finally(() => { this.idle = null; });
    return s.canvas || m.thumbAt(0);
  }

  clear() {
    for (const s of this.#held.values()) free(s.canvas);
    this.#held.clear();
  }

  async #open() {
    for (;;) {
      // いちばん最近映したものから1枚ずつ。もう映っていないものは開かない
      const [next] = [...this.#held].filter(([, s]) => s.want > s.side && s.turn > this.#turn - 3).sort((a, b) => b[1].turn - a[1].turn);
      if (!next) return;
      const [m, s] = next, side = s.want;
      let canvas = null;
      try { canvas = await m.photo(side); } catch (e) { if (!m.gone) console.warn('写真を開けませんでした', m.name, e); }
      s.side = side; // 失敗したときも、同じ大きさでは繰り返さない
      if (canvas && this.#held.get(m) === s) { free(s.canvas); s.canvas = canvas; } else free(canvas);
      this.#trim();
      this.ready();
    }
  }

  #trim() {
    let sum = 0;
    for (const s of [...this.#held.values()].filter((x) => x.canvas).sort((a, b) => b.turn - a.turn)) {
      sum += s.canvas.width * s.canvas.height;
      if (sum > PHOTO_HOLD && s.turn < this.#turn - 2) { free(s.canvas); s.canvas = null; s.side = s.want = 0; }
    }
  }
}

/** ファイルを調べて Media にする。開けないときは MediaError */
export async function openMedia({ id = uid(), name, blob }) {
  if (blob.type.startsWith('image/') || IMAGE_EXT.test(name)) return openImage(id, name, blob);

  const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new MediaError('対応していない形式のファイルです。動画はMP4・MOV・WebM、音声はMP3・M4A・WAVなどが使えます。');
    const video = await input.getPrimaryVideoTrack();
    let audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) throw new MediaError('映像も音声も見つかりませんでした。');
    if (video && !(await video.canDecode())) {
      const codec = await video.getCodec();
      throw new MediaError(codec === 'hevc'
        ? 'この動画はH.265（HEVC）形式で、いまのブラウザでは開けません。iPhoneやMacのSafariで開くか、H.264形式に変換してください。'
        : `この動画の形式（${CODEC_NAME[codec] || '不明'}）は、いまのブラウザでは開けません。別のブラウザで試すか、MP4（H.264）に変換してください。`);
    }
    const m = new Media({ id, name, blob, input, video, kind: video ? 'video' : 'audio' });

    if (audio && !(await audio.canDecode())) {
      // 音声の読み取り機能がないSafari（バージョン25以前）では、別の方法で丸ごと読み取る
      m.pcm = typeof AudioDecoder === 'undefined' ? await decodeWhole(blob, !video) : null;
      if (!m.pcm) {
        if (!video) throw new MediaError('この音声の形式は、いまのブラウザでは開けません。MP3かM4Aに変換してください。');
        audio = null;
        m.note = '音声の形式に対応していないため、音なしで読み込みました。';
      }
    }
    m.audio = audio;
    m.hasAudio = !!audio;
    if (audio) { m.rate = m.pcm ? 48000 : await audio.getSampleRate(); m.info.audio = CODEC_NAME[await audio.getCodec()] || 'PCM'; m.info.rate = await audio.getSampleRate(); m.info.ch = await audio.getNumberOfChannels(); }

    const tracks = [video, audio].filter(Boolean);
    m.base = Math.max(0, await input.getFirstTimestamp(tracks));
    const main = video || audio;
    m.first = Math.max(0, await main.getFirstTimestamp());
    m.duration = (await input.computeDuration([main])) - m.base;
    if (!(m.duration > 0.02)) throw new MediaError('長さが0秒のファイルです。録画に失敗している可能性があります。');
    if (video) {
      [m.w, m.h, m.alpha] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight(), video.canBeTransparent()]);
      const st = await video.computePacketStats(120);
      m.fps = st.averagePacketRate || 30;
      m.info.video = CODEC_NAME[await video.getCodec()] || '';
      m.info.bps = st.averageBitrate || 0;
    }
    return m;
  } catch (e) {
    input.dispose();
    if (e instanceof MediaError) throw e;
    console.error(e);
    throw new MediaError('ファイルを読み込めませんでした。壊れているか、途中で切れている可能性があります。');
  }
}

/** ブラウザの decodeAudioData で音声を丸ごと読み取る。48kHzステレオの Int16 で返す */
async function decodeWhole(blob, audioOnly) {
  try {
    let data;
    if (audioOnly) data = await blob.arrayBuffer();
    else {
      // 映像つきのファイルからは、音声だけを（変換せずに）抜き出す
      const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
      const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() });
      const conv = await MB.Conversion.init({ input, output, video: { discard: true } });
      await conv.execute();
      input.dispose();
      data = output.target.buffer;
    }
    const buf = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(data);
    const l = buf.getChannelData(0), r = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1));
    const out = new Int16Array(buf.length * 2);
    for (let i = 0; i < buf.length; i++) {
      out[i * 2] = clamp(l[i], -1, 1) * 32767;
      out[i * 2 + 1] = clamp(r[i], -1, 1) * 32767;
    }
    return out;
  } catch (e) {
    console.warn('音声を読み取れませんでした', e);
    return null;
  }
}

// ---- タイムライン用の小さな絵と波形 ----------------------------------------

const thumbSink = (m, pool) => (m.proxy || m).frames((THUMB_H / m.h) * Math.max(m.w, m.h), pool);

async function makeThumbs(m, tick) {
  const n = clamp(Math.ceil(m.duration * 1.5), 4, 72);
  let times = Array.from({ length: n }, (_, i) => ((i + 0.5) * m.duration) / n);
  if (m.duration > 45) {
    // 長い動画は、すぐ取り出せるコマ（キーフレーム）を使って時間を節約する
    const packets = new MB.EncodedPacketSink(m.video), keys = [];
    for (const t of times) {
      const k = await packets.getKeyPacket(m.stamp(t), { metadataOnly: true });
      if (k && keys.at(-1) !== k.timestamp) keys.push(k.timestamp);
      if (!(await tick())) return;
    }
    if (keys.length > n / 2) times = keys.map((k) => k - m.base);
  }
  let i = 0;
  for await (const f of thumbSink(m).canvasesAtTimestamps(times.map((t) => m.stamp(t)))) {
    if (f) m.thumbs.push({ t: times[i], canvas: f.canvas });
    i++;
    if (!(await tick())) return;
  }
}

async function makePeaks(m, tick) {
  const peaks = (m.peaks = new Peaks(m.duration));
  if (m.pcm) {
    for (let i = 0, k = 0; i < m.pcm.length; k++) { let a = 0, b = 0; for (const e = Math.min(m.pcm.length, i + 480); i < e; i += 2) { a = Math.max(a, Math.abs(m.pcm[i])); b = Math.max(b, Math.abs(m.pcm[i + 1])); } peaks.put(0, k, a / 32768); peaks.put(1, k, b / 32768); }
    peaks.done = m.duration;
    await tick();
    return;
  }
  let buf = new Float32Array(4096);
  for await (const s of new MB.AudioSampleSink(m.audio).samples()) {
    const len = s.numberOfFrames, ch = Math.min(2, s.numberOfChannels), at = (s.timestamp - m.base) * PEAKS, step = PEAKS / s.sampleRate;
    if (buf.length < len) buf = new Float32Array(len);
    for (let c = 0; c < ch; c++) {
      s.copyTo(buf.subarray(0, len), { planeIndex: c, format: 'f32-planar' });
      for (let i = 0, b = Math.floor(at); i < len; b++) {
        const end = Math.min(len, Math.max(i + 1, Math.ceil((b + 1 - at) / step)));
        let top = 0;
        for (; i < end; i++) { const v = buf[i] < 0 ? -buf[i] : buf[i]; if (v > top) top = v; }
        peaks.put(c, b, top);
        if (ch === 1) peaks.put(1, b, top);
      }
    }
    peaks.done = s.timestamp - m.base + len / s.sampleRate;
    s.close();
    if (!(await tick())) return;
  }
  peaks.done = m.duration;
}

/** 小さな絵や波形を、手が空いているときに順番に作る */
export class Background {
  #jobs = []; #running = false;
  /** busy() が true の間（再生中・書き出し中）は待つ。update(media) は少しできるたびに呼ばれる */
  constructor(busy, update) { this.busy = busy; this.update = update; }

  add(m) {
    if (m.kind === 'video' && !m.thumbs.length) this.#jobs.push([m, makeThumbs]);
    if (m.hasAudio && !m.peaks) this.#jobs.push([m, makePeaks]);
    m.onwish = (x) => { if (!this.#jobs.some((j) => j[0] === x && j[1] === this.#wishes)) { this.#jobs.push([x, this.#wishes]); this.#run(); } };
    this.#run();
  }
  /** あとから頼まれた、こまかい位置の小さな絵。古い頼みは捨てる */
  #wishes = async (m, tick) => {
    await sleep(30);
    const now = performance.now(), want = [...m.wish].filter(([, at]) => now - at < 1500).map(([t]) => t).sort((a, b) => a - b).slice(0, 60);
    m.wish.clear();
    if (!want.length) return;
    let i = 0;
    for await (const f of thumbSink(m).canvasesAtTimestamps(want.map((t) => m.stamp(t)))) { if (f) keepFine(`${m.id}:${want[i]}`, f.canvas); i++; if (!(await tick())) return; }
  };

  async #run() {
    if (this.#running) return;
    this.#running = true;
    while (this.#jobs.length) {
      const [m, job] = this.#jobs.shift();
      let shown = 0;
      const tick = async () => {
        if (m.gone) return false;
        const now = performance.now();
        if (now - shown > 250) { shown = now; this.update(m); await yieldToUI(); }
        while (this.busy() && !m.gone) await sleep(200);
        return !m.gone;
      };
      try {
        while (this.busy() && !m.gone) await sleep(200);
        if (!m.gone) await job(m, tick);
      } catch (e) {
        if (!m.gone) console.warn('下ごしらえに失敗しました', m.name, e);
      }
      if (!m.gone) this.update(m);
    }
    this.#running = false;
  }
}
