// 書き出しの部品。設定から大きさや時間を計算し、実際に書き出して、ファイルにするところまで。
// 1本だけの書き出し（export-ui.js）と、続けての書き出し（queue.js）の両方で使う

import { exportMovie, formatOf, outSize, videoBps } from './exporter.js';
import { safeName, saveFile } from './files.js';
import { lengthOf } from './model.js';
import * as O from './ops.js';
import { writeSubs } from './subs.js';
import { exact } from './time.js';
import { toast } from './ui.js';
import { fmtSpan, h } from './util.js';

export const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canShare = (...files) => !window.wanicutHost && !!navigator.canShare?.({ files });
/** ファイル名に、いまの日時をつける */
export const named = (name, ext, tail = '') => { const now = new Date(), two = (n) => String(n).padStart(2, '0'); return `${safeName(name).slice(0, 48)}${tail}_${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}_${two(now.getHours())}${two(now.getMinutes())}.${ext}`; };
/** 端末に保存する。やめたときや、できなかったときは false */
export const keep = async (blob, name) => { try { return (await saveFile(blob, name)) !== false; } catch (e) { toast(e.message, { bad: true, ms: 12000 }); return false; } };

export const REASONS = {
  'no-encoder': 'このブラウザには、この大きさ・形式の動画を書き出す機能がありません。「1080p」と「MP4（H.264）」にするか、最新の Chrome・Edge・Safari で試してください。',
  'no-audio-encoder': '音声の変換機能を読み込めませんでした。電波のよいところで、もう一度試してください。',
  'gpu-lost': '映像の処理が途中で止まってしまいました。小さい大きさにするか、ほかのタブを閉じてから、もう一度試してください。',
};
export const reason = (e) => REASONS[e.message] || '書き出しの途中で問題が起きました。小さい大きさにするか、ほかのアプリを閉じてから、もう一度試してください。';

/** 分からないファイルの大きさを、だいたいで見積もる */
const guess = { gif: (w, t, n) => w * t * n * 0.32, wav: (w, t, n, sec) => sec * 192000 };
/** 設定から、できあがりの大きさ・時間・ファイルの大きさを計算する。part … 書き出す範囲 [はじめ, 終わり]（なければ全体） */
export function specOf(s, o, part = null) {
  const F = exact(s.fps), len = lengthOf(s), fmt = formatOf(o.format), short = o.size || Math.min(s.w, s.h), { w, h: t } = outSize(s, short), fps = o.fps || s.fps, [from, to] = part || [0, len], sec = (to - from) / F;
  const sound = s.tracks.some((x) => x.type === 'a' && x.clips.length), abps = sound && fmt.audio ? (fmt.audio.startsWith('pcm') ? 1536000 : o.abps) : 0;
  const bps = fmt.only ? 0 : o.by === 'bps' ? o.mbps * 1e6 : o.by === 'mb' ? Math.max(1e5, (o.mb * 7.7e6) / sec - abps) : videoBps(w, t, exact(fps), o.q, fmt), bytes = guess[fmt.id] ? guess[fmt.id](w, t, sec * exact(fps), sec) : ((bps + abps) * sec) / 8;
  return { fmt, w, h: t, fps, from, to, sec, abps: o.abps, bps, bytes, sound };
}

/** 実際に書き出す。q は specOf の答え */
export function produce(A, { s, o, q }, { signal, onProgress }) {
  const { store } = A, seq = o.caps ? s : { ...s, tracks: s.tracks.map((t) => (t.type === 'c' ? { ...t, off: true } : t)) };
  return exportMovie({ p: A.p, s: seq, media: store.media, luts: store.luts, format: q.fmt.id, w: q.w, h: q.h, fps: q.fps, bps: q.bps, abps: q.abps, from: q.from, to: q.to, alpha: o.alpha, lufs: o.lufs, signal, onProgress });
}

/** 書き出した範囲の字幕ファイル（SRT）。字幕がなければ null */
export function subsOf(A, s, q) {
  const F = exact(s.fps), t = (s.id === A.s.id && A.caps?.track) || s.tracks.find((x) => x.type === 'c' && !x.off && x.clips.length), list = (t?.clips || []).filter((c) => !c.off && c.s.trim()).map((c) => ({ a: Math.max(0, (c.f - q.from) / F), b: (O.endOf(c) - q.from) / F, s: c.s })).filter((x) => x.b > 0 && x.a < q.sec);
  return list.length ? new Blob([writeSubs(list, 'srt')], { type: 'text/plain;charset=utf-8' }) : null;
}

/** 書き出し中の絵と、進みぐあいの棒。show(進み 0〜1, いまの絵, 言葉, 題の頭) */
export class Pane {
  constructor(s, sound = false) {
    const k = Math.min(1, 480 / s.w, 300 / s.h);
    this.view = h('canvas', { width: Math.round(s.w * k) * 2, height: Math.round(s.h * k) * 2, style: { width: Math.round(s.w * k) + 'px' } }); this.num = h('b', null, '0%'); this.rem = h('span', null, '準備しています…'); this.bar = h('i', null);
    this.kids = [!sound && h('div', { class: 'ex-view' }, this.view), h('div', { class: 'ex-bar', role: 'progressbar', 'aria-label': '進みぐあい', 'aria-valuemin': 0, 'aria-valuemax': 100 }, this.bar), h('p', { class: 'ex-num' }, this.num, this.rem)];
    this.t0 = performance.now();
  }
  draw(pic) { if (!pic) return; const { width: w, height: t } = this.view, pen = this.view.getContext('2d'); pen.clearRect(0, 0, w, t); pen.drawImage(pic, 0, 0, w, t); }
  show(k, pic, text, head = '') {
    const spent = (performance.now() - this.t0) / 1000, left = (spent / Math.max(k, 1e-3)) * (1 - k), n = Math.floor(k * 100);
    this.num.textContent = `${n}%`; this.bar.style.width = k * 100 + '%'; this.bar.parentElement.setAttribute('aria-valuenow', n); document.title = `${head}${n}% 書き出し中 - ワニカット`;
    if (text !== null) this.rem.textContent = text || (k >= 0.98 ? '仕上げています…' : spent > 1.5 && k > 0.01 ? `あと およそ${fmtSpan(Math.max(1, left)).replace('.0', '')}` : '');
    this.draw(pic);
  }
}

/** 書き出している間、再生を止めて、画面が消えないようにする。戻り値を呼ぶと元に戻る */
export function hold(A) {
  const { player } = A, was = document.title;
  let lock = null, on = true;
  const awake = async () => { try { const l = await navigator.wakeLock?.request('screen'); if (on) lock = l; else l?.release(); } catch { /* 対応していない端末 */ } }, again = () => { if (!document.hidden) awake(); };
  A.busy = true; player.pause(); player.sleep(true); awake();
  document.addEventListener('visibilitychange', again);
  return (good = false) => {
    if (!on) return;
    on = false; A.busy = false; player.sleep(false); lock?.release().catch(() => {});
    document.removeEventListener('visibilitychange', again);
    document.title = good && document.hidden ? 'できあがり！ - ワニカット' : was;
    // ほかのタブを見ている間に終わったら、戻ってくるまで題で知らせる
    if (good && document.hidden) document.addEventListener('visibilitychange', () => { document.title = was; }, { once: true });
  };
}
