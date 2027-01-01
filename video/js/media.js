// 読み込んだ素材（動画・写真・音声）。中身を調べ、コマや波形を取り出す。
// ファイルは端末の中だけで扱い、どこにも送らない。

import * as MB from '../vendor/mediabunny.min.mjs';
import { clamp, makeCanvas, sleep, uid, yieldToUI } from './util.js';

/** 画面にそのまま出せる日本語の説明がついたエラー */
export class MediaError extends Error {}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|heic|heif|bmp|svg)$/i;
const CODEC_NAME = { avc: 'H.264', hevc: 'H.265/HEVC', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', prores: 'ProRes' };
const PHOTO_MAX = 4096; // 写真を開くときの、長い辺の上限
const PHOTO_STEPS = [720, 1080, 1620, 2430]; // プレビュー用に開く大きさ。拡大のたびに開き直さないよう、段階に分ける
const PHOTO_HOLD = 24e6; // プレビュー用に開いたままにしておく、写真の画素数の合計
export const PEAKS = 50; // 波形は1秒を50個に分けて持つ

// コマの時刻はファイル内で丸められていることがある（33.33ms → 34ms など）。
// ちょうどの時刻で探すと1つ前のコマを拾うため、ほんの少し先を見る。
const NUDGE = 0.003;

export const mediaOk = () => typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined';

export class Media {
  constructor(props) {
    Object.assign(this, {
      id: '', name: '', kind: 'video', blob: null, duration: 0, w: 0, h: 0, fps: 0, note: '',
      thumbs: [], peaks: null, hasAudio: false, saved: false,
      input: null, video: null, audio: null, base: 0, first: 0, alpha: false, rate: 48000, pcm: null,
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
  stamp(t) {
    return Math.max(this.first, this.base + clamp(t, 0, this.duration) + NUDGE);
  }

  /** t 秒目に近い小さな絵（すぐ返せるもの。無ければ null） */
  thumbAt(t) {
    const { thumbs } = this;
    if (!thumbs.length) return null;
    let lo = 0, hi = thumbs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (thumbs[mid].t <= t) lo = mid; else hi = mid - 1;
    }
    if (lo + 1 < thumbs.length && thumbs[lo + 1].t - t < t - thumbs[lo].t) lo++;
    return thumbs[lo].canvas;
  }

  dispose() {
    this.gone = true;
    this.input?.dispose();
    this.thumbs = [];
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
      const w = Math.round((img.naturalWidth || 1) * k), t = Math.round((img.naturalHeight || 1) * k), small = Math.min(1, 160 / Math.min(w, t));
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
    if (audio) m.rate = m.pcm ? 48000 : await audio.getSampleRate();

    const tracks = [video, audio].filter(Boolean);
    m.base = Math.max(0, await input.getFirstTimestamp(tracks));
    const main = video || audio;
    m.first = Math.max(0, await main.getFirstTimestamp());
    m.duration = (await input.computeDuration([main])) - m.base;
    if (!(m.duration > 0.02)) throw new MediaError('長さが0秒のファイルです。録画に失敗している可能性があります。');
    if (video) {
      [m.w, m.h, m.alpha] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight(), video.canBeTransparent()]);
      m.fps = (await video.computePacketStats(120)).averagePacketRate || 30;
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

const THUMB_H = 108;

async function makeThumbs(m, tick) {
  const n = clamp(Math.ceil(m.duration * 2), 6, 140);
  let times = Array.from({ length: n }, (_, i) => ((i + 0.5) * m.duration) / n);
  if (m.duration > 45) {
    // 長い動画は、すぐ取り出せるコマ（キーフレーム）を使って時間を節約する
    const packets = new MB.EncodedPacketSink(m.video);
    const keys = [];
    for (const t of times) {
      const k = await packets.getKeyPacket(m.stamp(t), { metadataOnly: true });
      if (k && keys.at(-1) !== k.timestamp) keys.push(k.timestamp);
      if (!(await tick())) return;
    }
    if (keys.length > n / 2) times = keys.map((k) => k - m.base);
  }
  const sink = m.frames((THUMB_H / m.h) * Math.max(m.w, m.h));
  let i = 0;
  for await (const f of sink.canvasesAtTimestamps(times.map((t) => m.stamp(t)))) {
    if (f) m.thumbs.push({ t: times[i], canvas: f.canvas });
    i++;
    if (!(await tick())) return;
  }
}

async function makePeaks(m, tick) {
  const n = Math.ceil(m.duration * PEAKS) + 1;
  const peaks = (m.peaks = new Uint8Array(n));
  const put = (at, v) => {
    const b = Math.floor(at * PEAKS);
    if (b >= 0 && b < n) peaks[b] = Math.max(peaks[b], Math.min(255, v * 255));
  };
  if (m.pcm) {
    for (let i = 0; i < m.pcm.length; i += 2) put(i / 96000, Math.abs(m.pcm[i]) / 32768);
    await tick();
    return;
  }
  let buf = new Float32Array(4096);
  for await (const s of new MB.AudioSampleSink(m.audio).samples()) {
    const len = s.numberOfFrames;
    if (buf.length < len) buf = new Float32Array(len);
    s.copyTo(buf.subarray(0, len), { planeIndex: 0, format: 'f32-planar' });
    const at = s.timestamp - m.base, step = 1 / s.sampleRate;
    s.close();
    let b = Math.floor(at * PEAKS), top = 0;
    for (let i = 0; i < len; i++) {
      const v = Math.abs(buf[i]), nb = Math.floor((at + i * step) * PEAKS);
      if (nb !== b) { put((b + 0.5) / PEAKS, top); b = nb; top = 0; }
      if (v > top) top = v;
    }
    put((b + 0.5) / PEAKS, top);
    if (!(await tick())) return;
  }
}

/** 小さな絵や波形を、手が空いているときに順番に作る */
export class Background {
  #jobs = []; #running = false;
  /** busy() が true の間（再生中・書き出し中）は待つ。update(media) は少しできるたびに呼ばれる */
  constructor(busy, update) { this.busy = busy; this.update = update; }

  add(m) {
    if (m.kind === 'video' && !m.thumbs.length) this.#jobs.push([m, makeThumbs]);
    if (m.hasAudio && !m.peaks) this.#jobs.push([m, makePeaks]);
    this.#run();
  }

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
        await job(m, tick);
      } catch (e) {
        if (!m.gone) console.warn('下ごしらえに失敗しました', m.name, e);
      }
      if (!m.gone) this.update(m);
    }
    this.#running = false;
  }
}
