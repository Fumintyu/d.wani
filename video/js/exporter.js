// 完成した動画をファイルに書き出す。全部この端末の中で行う。

import * as MB from '../vendor/mediabunny.min.mjs';
import { Mixer, RATE } from './audio.js';
import { free } from './media.js';
import { srcTime, visibleAt } from './project.js';
import { neededSide, Renderer } from './render.js';
import { loadFont } from './text.js';
import { clamp, makeCanvas, sleep, yieldToUI } from './util.js';

export const SIZES = [
  { id: 480, name: '480p', note: '軽い' },
  { id: 720, name: '720p', note: 'ふつう' },
  { id: 1080, name: '1080p', note: 'きれい' },
  { id: 2160, name: '4K', note: 'くっきり' },
];
export const QUALITIES = [
  { id: 'light', name: '軽さ優先', bpp: 0.055 },
  { id: 'std', name: '標準', bpp: 0.1 },
  { id: 'high', name: '画質優先', bpp: 0.18 },
];
export const AUDIO_BPS = 192000;

/** 短い辺が short になる書き出しサイズ（動画の決まりで偶数にそろえる） */
export function outSize(p, short) {
  const k = short / Math.min(p.w, p.h);
  return { w: Math.round((p.w * k) / 2) * 2, h: Math.round((p.h * k) / 2) * 2 };
}
export const videoBps = (w, h, fps, q) =>
  Math.round(w * h * Math.min(fps, 30 + (fps - 30) * 0.5) * QUALITIES.find((x) => x.id === q).bpp);

/** 1秒あたりのデータ量（ビット）で画質を指定する */
const rate = (bps) => new MB.Quality({ bitrate: Math.round(bps) });

const videoOk = (codec, w, h, fps, bps) =>
  MB.canEncodeVideo(codec, { width: w, height: h, frameRate: fps, quality: rate(bps) }).catch(() => false);

/** この端末で使える形式を選ぶ。ふつうはMP4（H.264）。だめならWebM */
export async function pickFormat(w, h, fps, bps) {
  if (await videoOk('avc', w, h, fps, bps)) return { ext: 'mp4', mime: 'video/mp4', video: 'avc', audio: 'aac' };
  for (const c of ['vp9', 'vp8', 'av1']) if (await videoOk(c, w, h, fps, bps)) return { ext: 'webm', mime: 'video/webm', video: c, audio: 'opus' };
  return null;
}

let aac = null;
/** AACの変換機能がないブラウザ（FirefoxやLinuxなど）では、付属のものを使う */
async function prepareAudio(codec) {
  if (codec === 'aac' && aac) return aac;
  if (await MB.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: RATE, quality: rate(AUDIO_BPS) })) return true;
  if (codec !== 'aac') return false;
  // canEncodeAudio は一度目の結果を覚えているので、登録したあとに聞き直しても意味がない
  aac = import('../vendor/mediabunny-aac-encoder.min.mjs')
    .then((m) => { m.registerAacEncoder(); return true; })
    .catch((e) => { console.warn('音声の変換機能を読み込めませんでした', e); aac = null; return false; });
  return aac;
}

/** 書き出したデータを、少しずつBlobにためる。長い動画でもメモリを使いすぎない */
function blobTarget() {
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
      for (const s of parts.sort((a, b) => a.start - b.start)) {
        if (s.start > at) out.push(new Uint8Array(s.start - at));
        out.push(s.blob);
        at = s.start + s.blob.size;
      }
      return new Blob(out, { type });
    },
  };
}

/** 写真を開く。メモリが足りないときは、小さめで開き直す */
const openPhoto = (m, side) => m.photo(side).catch(() => m.photo(side / 2));

export class ExportCanceled extends Error {}

/**
 * 書き出す。返り値は { blob, ext, mime, w, h }
 * onProgress(割合 0〜1, 説明) が呼ばれる。signal（AbortSignal）で中止できる
 */
export async function exportVideo({ p, lay, mediaOf, w, h, fps, bps, onProgress, signal }) {
  const check = () => { if (signal?.aborted) throw new ExportCanceled(); };
  await Promise.race([Promise.all(p.items.filter((o) => o.kind === 'text').map(loadFont)), sleep(8000)]);
  check();

  const fmt = await pickFormat(w, h, fps, bps);
  if (!fmt) throw new Error('no-encoder');
  const mixer = new Mixer(lay, mediaOf, 0);
  const sound = mixer.parts.length > 0;
  if (sound && !(await prepareAudio(fmt.audio))) throw new Error('no-audio-encoder');
  check();

  const total = Math.max(1, Math.round(lay.duration * fps));
  const { target, finish } = blobTarget();
  const output = new MB.Output({
    target,
    format: fmt.ext === 'mp4' ? new MB.Mp4OutputFormat({ fastStart: 'reserve' }) : new MB.WebMOutputFormat(),
  });
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d', { alpha: false });
  const picture = new MB.CanvasSource(canvas, { codec: fmt.video, quality: rate(bps), keyFrameInterval: 2 });
  output.addVideoTrack(picture, { frameRate: fps, maximumPacketCount: total + 2 });
  let voice = null;
  const samples = Math.round((total / fps) * RATE);
  if (sound) {
    voice = new MB.AudioSampleSource({ codec: fmt.audio, quality: rate(AUDIO_BPS) });
    output.addAudioTrack(voice, { maximumPacketCount: Math.ceil(samples / 480) + 200 });
  }

  const renderer = new Renderer(), readers = new Map(), photos = new Map();
  const on = (e, t) => { const v = visibleAt(lay, t); return v.clips.includes(e) || v.items.includes(e); };
  const pick = (kind) => [...lay.clips, ...lay.items].filter((e) => e.o.kind === kind && mediaOf(e.o.media));
  const moving = pick('video'), still = pick('image');

  /** i コマ目から見え続けるあいだの、素材側の時刻 */
  function* stamps(e, m, i) {
    for (; i < total && on(e, i / fps); i++) yield m.stamp(srcTime(e.o, i / fps - e.start));
  }

  async function drawAll() {
    let rest = performance.now();
    for (let i = 0; i < total; i++) {
      check();
      const t = i / fps, now = new Map();
      for (const e of moving) {
        const { id } = e.o;
        // 出番の少し前から読み始めておく
        if (!readers.has(id) && e.start < t + 0.6 && e.cut > t) {
          let first = i;
          while (first < total && !on(e, first / fps)) first++;
          const m = mediaOf(e.o.media);
          readers.set(id, { first, it: m.frames(neededSide(p, e.o, m, w / p.w), 3).canvasesAtTimestamps(stamps(e, m, first)), m, canvas: null });
        }
        const r = readers.get(id);
        if (!r || r.done || i < r.first) continue;
        if (!on(e, t)) { r.done = true; r.it.return(); continue; }
        const got = await r.it.next();
        if (got.value) r.canvas = got.value.canvas;
        if (r.canvas) now.set(id, { img: r.canvas, w: r.m.w, h: r.m.h });
      }
      // 写真も、出番の少し前に開いて、終わったら手放す
      for (const e of still) {
        const { id } = e.o, m = mediaOf(e.o.media);
        if (!photos.has(id) && e.start < t + 0.6 && e.cut > t) {
          const job = openPhoto(m, neededSide(p, e.o, m, w / p.w));
          job.catch(() => {}); // 失敗は、使うときに受け取る
          photos.set(id, job);
        }
        const job = photos.get(id);
        if (!job) continue;
        if (e.cut <= t) { free(await job); photos.set(id, null); } else if (on(e, t)) now.set(id, { img: await job, w: m.w, h: m.h });
      }
      renderer.draw(ctx, p, lay, t, (o) => now.get(o.id) || null);
      await picture.add(t, 1 / fps);
      if (performance.now() - rest > 40) {
        onProgress?.(((i + 1) / total) * 0.98, canvas);
        await yieldToUI();
        rest = performance.now();
      }
    }
    picture.close();
  }

  async function mixAll() {
    for (let at = 0; at < samples;) {
      check();
      const n = Math.min(RATE / 2, samples - at);
      const [l, r] = await mixer.pull(n);
      const data = new Float32Array(n * 2);
      data.set(l);
      data.set(r, n);
      const s = new MB.AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: at / RATE });
      try { await voice.add(s); } finally { s.close(); }
      at += n;
      await yieldToUI();
    }
    voice.close();
  }

  try {
    await output.start();
    await Promise.all([drawAll(), sound && mixAll()]);
    check();
    await output.finalize();
    onProgress?.(1, canvas);
    return { blob: finish(fmt.mime), ext: fmt.ext, mime: fmt.mime, w, h };
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw signal?.aborted ? new ExportCanceled() : e;
  } finally {
    mixer.close();
    for (const r of readers.values()) r.it.return();
    for (const job of photos.values()) job?.then(free, () => {});
  }
}

/** 時刻 t の場面を1枚の画像にする */
export async function renderStill({ p, lay, mediaOf, t, w, h }) {
  const canvas = makeCanvas(w, h), images = new Map();
  const at = clamp(t, 0, Math.max(0, lay.duration - 0.5 / lay.fps));
  const now = visibleAt(lay, at);
  for (const e of [...now.clips, ...now.items]) {
    const m = e.o.media && mediaOf(e.o.media);
    if (!m) continue;
    const side = neededSide(p, e.o, m, w / p.w);
    const img = m.kind === 'image' ? await openPhoto(m, side) : (await m.frames(side).getCanvas(m.stamp(srcTime(e.o, at - e.start))))?.canvas;
    if (img) images.set(e.o.id, { img, w: m.w, h: m.h });
  }
  new Renderer().draw(canvas.getContext('2d', { alpha: false }), p, lay, at, (o) => images.get(o.id) || null);
  return canvas;
}
