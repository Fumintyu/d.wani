// 完成した動画・音声・画像をファイルに書き出す。全部この端末の中で行う。

import * as MB from '../vendor/mediabunny.min.mjs';
import { measure, Mixer, RATE } from './audio.js';
import { whenFontsReady } from './fonts.js';
import { encodeGif } from './gif.js';
import { NUDGE, free, supply } from './media.js';
import { lengthOf } from './model.js';
import { Renderer } from './render.js';
import { gather, needed, stampOf } from './scene.js';
import { exact } from './time.js';
import { clamp, makeCanvas, sleep, uid, yieldToUI } from './util.js';

export const SHORTS = [
  { id: 480, name: '480p', note: '軽い' }, { id: 720, name: '720p', note: 'ふつう' }, { id: 1080, name: '1080p', note: 'きれい' },
  { id: 1440, name: '1440p', note: 'とてもきれい' }, { id: 2160, name: '4K', note: 'くっきり' },
];
export const QUALITIES = [{ id: 'light', name: '軽さ優先', bpp: 0.055 }, { id: 'std', name: '標準', bpp: 0.1 }, { id: 'high', name: '画質優先', bpp: 0.18 }, { id: 'max', name: '最高画質', bpp: 0.32 }];
/** 書き出せる形式。audio は組み合わせる音声の形式 */
export const FORMATS = [
  { id: 'mp4', name: 'MP4（H.264）', note: 'どこでも再生できる', ext: 'mp4', mime: 'video/mp4', video: 'avc', audio: 'aac', eff: 1 },
  { id: 'hevc', name: 'MP4（H.265）', note: '同じ画質で軽い', ext: 'mp4', mime: 'video/mp4', video: 'hevc', audio: 'aac', eff: 0.65 },
  { id: 'av1', name: 'MP4（AV1）', note: 'いちばん軽い。書き出しは遅め', ext: 'mp4', mime: 'video/mp4', video: 'av1', audio: 'aac', eff: 0.55 },
  { id: 'mov', name: 'MOV（H.264）', note: 'ほかの編集ソフト向け', ext: 'mov', mime: 'video/quicktime', video: 'avc', audio: 'aac', eff: 1 },
  { id: 'webm', name: 'WebM（VP9）', note: '背景を透明にもできる', ext: 'webm', mime: 'video/webm', video: 'vp9', audio: 'opus', eff: 0.75, alpha: true },
  { id: 'gif', name: 'GIFアニメ', note: '短い動画をスタンプなどに', ext: 'gif', mime: 'image/gif', still: true },
  { id: 'wav', name: '音声だけ（WAV）', note: '音質そのまま', ext: 'wav', mime: 'audio/wav', audio: 'pcm-s16', only: 'audio' },
  { id: 'm4a', name: '音声だけ（M4A）', note: '軽い', ext: 'm4a', mime: 'audio/mp4', audio: 'aac', only: 'audio' },
];
export const formatOf = (id) => FORMATS.find((x) => x.id === id);
export const AUDIO_BPS = [128000, 192000, 256000, 320000];

/** 短い辺が short になる書き出しサイズ（動画の決まりで偶数にそろえる） */
export function outSize(s, short) { const k = short / Math.min(s.w, s.h); return { w: Math.round((s.w * k) / 2) * 2, h: Math.round((s.h * k) / 2) * 2 }; }
export const videoBps = (w, h, fps, q, fmt = FORMATS[0]) => Math.round(w * h * Math.min(fps, 30 + (fps - 30) * 0.5) * (QUALITIES.find((x) => x.id === q)?.bpp || 0.1) * (fmt.eff || 1));

/** 1秒あたりのデータ量（ビット）で画質を指定する */
const rate = (bps) => new MB.Quality({ bitrate: Math.round(bps) });
export const videoOk = (codec, w, h, fps, bps) => MB.canEncodeVideo(codec, { width: w, height: h, frameRate: fps, quality: rate(bps) }).catch(() => false);

let aac = null;
/** AACの変換機能がないブラウザ（FirefoxやLinuxなど）では、付属のものを使う */
async function prepareAudio(codec, bps) {
  if (codec.startsWith('pcm')) return true;
  if (codec === 'aac' && aac) return aac;
  if (await MB.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: RATE, quality: rate(bps) })) return true;
  if (codec !== 'aac') return false;
  // canEncodeAudio は一度目の結果を覚えているので、登録したあとに聞き直しても意味がない
  aac = import('../vendor/mediabunny-aac-encoder.min.mjs')
    .then((m) => { m.registerAacEncoder(); return true; })
    .catch((e) => { console.warn('音声の変換機能を読み込めませんでした', e); aac = null; return false; });
  return aac;
}

/** 書き出したデータを、少しずつBlobにためる。長い動画でもメモリを使いすぎない */
export function blobTarget() {
  let parts = [];
  const put = (start, blob) => {
    const end = start + blob.size, next = [];
    for (const s of parts) {
      const e = s.start + s.blob.size;
      if (e <= start || s.start >= end) { next.push(s); continue; }
      if (s.start < start) next.push({ start: s.start, blob: s.blob.slice(0, start - s.start) });
      if (e > end) next.push({ start: end, blob: s.blob.slice(end - s.start) });
    }
    next.push({ start, blob });
    parts = next;
  };
  const stream = new WritableStream({ write({ data, position }) { put(position, new Blob([data])); } });
  return {
    target: new MB.StreamTarget(stream, { chunked: true, chunkSize: 8 * 2 ** 20 }),
    finish(type) {
      const out = [];
      let at = 0;
      for (const s of parts.sort((a, b) => a.start - b.start)) { if (s.start > at) out.push(new Uint8Array(s.start - at)); out.push(s.blob); at = s.start + s.blob.size; }
      return new Blob(out, { type });
    },
  };
}

/** 写真を開く。メモリが足りないときは、小さめで開き直す */
const openPhoto = (m, side) => m.photo(side).catch(() => m.photo(side / 2));

export class ExportCanceled extends Error {}

/** 書き出し用に、コマを1枚ずつ正確に描く。at(i) は i 番目に描くシーケンスのコマ */
class Painter {
  #maps = new Map(); #readers = new Map(); #photos = new Map(); #now = new Map();
  constructor({ p, s, media, w, h, total, at, luts, clear = false }) {
    Object.assign(this, { p, s, media, w, total, at });
    this.canvas = makeCanvas(w, h);
    this.renderer = new Renderer(this.canvas, { clear });
    for (const [id, cube] of luts || []) this.renderer.luts.set(id, cube);
  }
  need(i) {
    let m = this.#maps.get(i);
    if (!m) { m = new Map(); gather(this.p, this.s, this.at(i), (e) => m.set(e.key, e)); this.#maps.set(i, m); }
    return m;
  }
  #side(e, m) { return needed(e.seq, e.c, m, (this.w / this.s.w) * (e.seq === this.s ? 1 : this.s.w / e.seq.w)); }
  /** i 番目のコマから見え続けるあいだの、素材側の時刻 */
  *#stamps(key, m, i) { for (; i < this.total; i++) { const e = this.need(i).get(key); if (!e) return; yield stampOf(e, m); } }
  #open(key, e, i) {
    const m = this.media(e.c.media);
    if (!m || this.#readers.has(key)) return;
    if (m.kind === 'image') { const side = this.#side(e, m), old = this.#photos.get(m); if (!old || old.side < side) { const job = openPhoto(m, side); job.catch(() => {}); this.#photos.set(m, { side, job, was: old?.job }); } return; } // 失敗は、使うときに受け取る
    if (m.kind === 'video') this.#readers.set(key, { m, i, it: supply(m, this.#side(e, m), this.#stamps(key, m, i), { pool: 3 }), canvas: null, n: 0 });
  }
  async draw(i) {
    const now = this.need(i), soon = Math.min(this.total - 1, i + 18), later = soon > i ? this.need(soon) : now;
    for (const [key, e] of now) this.#open(key, e, i);
    // 出番の少し前から読み始めておく
    for (const [key, e] of later) if (!now.has(key) && !this.#readers.has(key)) { let k = soon; while (k > i + 1 && this.need(k - 1).has(key)) k--; this.#open(key, e, k); }
    this.#now.clear();
    await Promise.all([...now].map(async ([key, e]) => {
      const m = this.media(e.c.media), r = this.#readers.get(key);
      if (m?.kind === 'image') { const x = this.#photos.get(m), img = await x.job; if (x.was) { x.was.then(free, () => {}); x.was = null; } this.#now.set(key, { img, key: `${m.id}:${img.width}`, w: m.w, h: m.h, alpha: true, still: true }); return; }
      if (!r) return;
      const got = await r.it.next();
      if (got.value) { r.canvas = got.value.canvas; r.at = got.value.timestamp; r.n++; }
      if (r.canvas) this.#now.set(key, { img: r.canvas, key: `${key}:${r.n}`, w: m.w, h: m.h, alpha: m.alpha, at: r.at, want: stampOf(e, m) - NUDGE });
    }));
    for (const [key, r] of this.#readers) if (!now.has(key) && !later.has(key) && r.i <= i) { r.it.return(); this.#readers.delete(key); }
    if (i % 30 === 0) { const used = new Set([...now.values(), ...later.values()].map((e) => this.media(e.c.media))); for (const [m, x] of this.#photos) if (!used.has(m)) { x.job.then(free, () => {}); this.#photos.delete(m); } }
    for (const k of this.#maps.keys()) if (k < i) this.#maps.delete(k); else break;
    if (!this.renderer.ok) throw new Error('gpu-lost');
    this.renderer.draw(this.p, this.s, this.at(i), (q) => this.#now.get(q.key) || null);
    return this.canvas;
  }
  close() { for (const r of this.#readers.values()) r.it.return(); for (const x of this.#photos.values()) x.job.then(free, () => {}); this.renderer.close(); free(this.canvas); }
}

/** 音量をそろえた（＋割れないようにした）シーケンスを返す */
async function leveled(opt, from, to, target, onProgress) {
  const r = await measure({ ...opt, from, to, onProgress });
  if (!r || !Number.isFinite(r.lufs)) return opt.s;
  const g = clamp(target - r.lufs, -30, 30);
  return { ...opt.s, post: [{ id: uid(), type: 'amp', on: true, p: { g } }, { id: uid(), type: 'limit', on: true, p: { top: -1.2, gain: 0, rel: 80 } }] };
}

/**
 * 書き出す。返り値は { blob, ext, mime, w, h }
 *  o … { p, s, media, luts, format, w, h, fps, bps, abps, from, to（コマ）, alpha, lufs（音量をそろえる目標）, onProgress(割合, canvas, 説明), signal }
 */
/**
 * 再生用に、決めた所だけを描いて、短い動画に分ける（音と字幕は入れない）。parts … [[はじめ, 終わり], …]
 * onpart(番号, できた動画) は1つできるたび、tick(描いた枚数, 絵) は1枚ごとに呼ぶ。tick が投げたら、そこでやめる
 */
export async function prerender({ p, s, media, luts, w, h, bps, parts, onpart, tick }) {
  const q = { ...s, tracks: s.tracks.filter((t) => t.type === 'v') }, F = exact(s.fps), list = parts.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));
  await Promise.race([whenFontsReady(p), sleep(8000)]);
  let codec = null;
  for (const x of ['avc', 'vp9', 'vp8']) if (await videoOk(x, w, h, F, bps)) { codec = x; break; }
  if (!codec) throw new Error('このブラウザでは、動画を作る機能が使えません。');
  const painter = new Painter({ p, s: q, media, w, h, total: list.length, at: (i) => list[i], luts });
  let at = 0, out = null;
  try {
    for (const [j, [a, b]] of parts.entries()) {
      const { target, finish } = blobTarget(), mp4 = codec === 'avc', src = new MB.CanvasSource(painter.canvas, { codec, quality: rate(bps), keyFrameInterval: 0.5 });
      out = new MB.Output({ target, format: mp4 ? new MB.Mp4OutputFormat({ fastStart: false }) : new MB.WebMOutputFormat() });
      out.addVideoTrack(src, { frameRate: F });
      await out.start();
      for (let i = 0; i < b - a; i++, at++) { await painter.draw(at); await src.add(i / F, 1 / F); await tick(at + 1, painter.canvas); }
      src.close();
      await out.finalize();
      out = null;
      await onpart(j, finish(mp4 ? 'video/mp4' : 'video/webm'));
    }
  } finally { if (out) await out.cancel().catch(() => {}); painter.close(); }
}

export async function exportMovie(o) {
  const { p, media, luts, format, w, h, fps, bps, abps = 192000, alpha = false, lufs = null, onProgress, signal } = o, fmt = formatOf(format), F = exact(o.s.fps), from = o.from ?? 0, to = o.to ?? lengthOf(o.s), sec = (to - from) / F;
  let { s } = o;
  const check = () => { if (signal?.aborted) throw new ExportCanceled(); };
  await Promise.race([whenFontsReady(p), sleep(8000)]);
  check();
  const out = exact(fps || s.fps), total = fmt.only ? 0 : Math.max(1, Math.round(sec * out - 1e-6)), at = (i) => Math.min(to - 1, from + Math.floor((i / out) * F + 1e-4));
  if (fmt.id === 'gif') return gif({ p, s, media, luts, w, h, total, at, fps: out, alpha, onProgress, check, signal });

  const probe = new Mixer({ p, s, media }), sound = !!fmt.only || !probe.empty;
  probe.close();
  if (sound && !(await prepareAudio(fmt.audio, abps))) throw new Error('no-audio-encoder');
  if (!fmt.only && !(await videoOk(fmt.video, w, h, out, bps))) throw new Error('no-encoder');
  check();
  if (sound && lufs !== null) { s = await leveled({ p, s, media, signal }, from, to, lufs, (k) => onProgress?.(k * 0.08, null, '音の大きさを測っています')); check(); }
  const base = sound && lufs !== null ? 0.08 : 0;

  const { target, finish } = blobTarget();
  const make = { mp4: () => new MB.Mp4OutputFormat({ fastStart: 'reserve' }), mov: () => new MB.MovOutputFormat({ fastStart: 'reserve' }), webm: () => new MB.WebMOutputFormat(), wav: () => new MB.WavOutputFormat(), m4a: () => new MB.Mp4OutputFormat({ fastStart: 'reserve' }) };
  const output = new MB.Output({ target, format: make[fmt.ext]() }), samples = Math.round(sec * RATE);
  const painter = fmt.only ? null : new Painter({ p, s, media, w, h, total, at, luts, clear: alpha });
  const picture = painter && new MB.CanvasSource(painter.canvas, { codec: fmt.video, quality: rate(bps), keyFrameInterval: 2, ...(alpha ? { alpha: 'keep' } : {}) });
  if (picture) output.addVideoTrack(picture, { frameRate: out, maximumPacketCount: total + 2 });
  let voice = null;
  if (sound) { voice = new MB.AudioSampleSource({ codec: fmt.audio, ...(fmt.audio.startsWith('pcm') ? {} : { quality: rate(abps) }) }); output.addAudioTrack(voice, fmt.ext === 'wav' || fmt.ext === 'webm' ? {} : { maximumPacketCount: Math.ceil(samples / 480) + 200 }); }
  const mixer = sound ? new Mixer({ p, s, media, pos: Math.round((from / F) * RATE) }) : null;

  async function drawAll() {
    let rest = performance.now();
    for (let i = 0; i < total; i++) {
      check();
      await painter.draw(i);
      await picture.add(i / out, 1 / out);
      if (performance.now() - rest > 40) { onProgress?.(base + ((i + 1) / total) * (0.98 - base), painter.canvas); await yieldToUI(); rest = performance.now(); }
    }
    picture.close();
  }
  async function mixAll() {
    for (let at2 = 0; at2 < samples;) {
      check();
      const n = Math.min(RATE / 2, samples - at2), [l, r] = await mixer.pull(n), data = new Float32Array(n * 2);
      data.set(l); data.set(r, n);
      const x = new MB.AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: at2 / RATE });
      try { await voice.add(x); } finally { x.close(); }
      at2 += n;
      if (!painter) onProgress?.(base + (at2 / samples) * (0.98 - base), null);
      await yieldToUI();
    }
    voice.close();
  }
  try {
    await output.start();
    await Promise.all([painter && drawAll(), sound && mixAll()]);
    check();
    await output.finalize();
    onProgress?.(1, painter?.canvas);
    return { blob: finish(fmt.mime), ext: fmt.ext, mime: fmt.mime, w, h };
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw signal?.aborted ? new ExportCanceled() : e;
  } finally { mixer?.close(); painter?.close(); }
}

async function gif({ p, s, media, luts, w, h, total, at, fps, alpha, onProgress, check }) {
  const painter = new Painter({ p, s, media, w, h, total, at, luts, clear: alpha }), cv = makeCanvas(w, h), x = cv.getContext('2d', { willReadFrequently: true });
  try {
    const blob = await encodeGif({
      w, h, n: total, fps,
      async frame(i) { check(); const c = await painter.draw(i); x.clearRect(0, 0, w, h); x.drawImage(c, 0, 0); onProgress?.(((i + 1) / total) * 0.99, c); await yieldToUI(); return x.getImageData(0, 0, w, h).data; },
    });
    onProgress?.(1, null);
    return { blob, ext: 'gif', mime: 'image/gif', w, h };
  } finally { painter.close(); }
}

/** f コマ目の場面を1枚の絵にする */
export async function renderStill({ p, s, media, luts, f, w, h, clear = false }) {
  await Promise.race([whenFontsReady(p), sleep(8000)]);
  const painter = new Painter({ p, s, media, w, h, total: 1, at: () => clamp(f, 0, Math.max(0, lengthOf(s) - 1)), luts, clear }), cv = makeCanvas(w, h);
  try { cv.getContext('2d').drawImage(await painter.draw(0), 0, 0); return cv; } finally { painter.close(); }
}
