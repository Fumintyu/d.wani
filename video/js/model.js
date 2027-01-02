// 編集データの形。画面には触らない。
//
//  プロジェクト … 素材の一覧と、いくつかのシーケンス（1本の動画）を持つ
//  シーケンス   … トラック（映像 v・音声 a・字幕 c）を重ねたもの。v は後ろにあるほど手前に映る
//  クリップ     … トラックに置く部品。f コマ目から n コマ分。時間はすべて整数のコマ数
//
// 動画の映像と音声は別々のクリップとして置き、link が同じものどうしをひと組として扱う。

import { exact, nearFrame, nearestFps } from './time.js';
import { uid } from './util.js';

export const VERSION = 2;

export const SIZES = [
  { id: '16:9', w: 1920, h: 1080, name: 'よこ長', note: 'YouTube・テレビ' },
  { id: '9:16', w: 1080, h: 1920, name: 'たて長', note: 'ショート・リール・TikTok' },
  { id: '1:1', w: 1080, h: 1080, name: '正方形', note: 'Instagramの投稿' },
  { id: '4:5', w: 1080, h: 1350, name: 'ややたて長', note: 'Instagramの投稿' },
  { id: '4:3', w: 1440, h: 1080, name: '昔のテレビ', note: 'スライドなど' },
  { id: '21:9', w: 2520, h: 1080, name: '映画', note: 'シネマスコープ' },
];
/** 形の近いものを選ぶ */
export const nearestSize = (w, h) => SIZES.slice(0, 3).reduce((a, b) =>
  (Math.abs(Math.log(a.w / a.h) - Math.log(w / h)) <= Math.abs(Math.log(b.w / b.h) - Math.log(w / h)) ? a : b));

// ---- クリップの初期値 ------------------------------------------------------

const BASE = { f: 0, n: 1, z: 0, off: false, label: '', name: '', link: null, grp: null, k: {} };
/** ゆっくりにした動画などで、コマとコマの間をどうつなぐか（clip.tw） */
export const TWEENS = [['', 'そのまま（いちばん近いコマ）'], ['mix', '前後のコマを重ねる'], ['flow', '間の絵を作る（なめらか）']];
const SRC = { in: 0, speed: 1, rev: false, ramp: null };
export const VIS = {
  fit: 'contain', back: '', x: 0, y: 0, uni: true, sx: 100, sy: 100, rot: 0, ax: 0, ay: 0, op: 100, blend: 'normal', mb: 0,
  flipH: false, flipV: false, crop: { l: 0, t: 0, r: 0, b: 0, f: 0 }, masks: [], fx: [], ti: null, to: null, ai: null, ao: null, al: null,
};
export const SND = { vol: 0, pan: 0, pitch: true, ch: 'st', fi: 0, fo: 0, afx: [], ti: null, to: null };

/** 文字の見た目。大きさなどは画面の短い辺に対する % で持つ */
export const TEXT = {
  s: '', emoji: false, font: 'gothic', size: 8, wrap: 90, align: 'center', vert: false, ls: 0, lh: 130, italic: false, under: false,
  color: '#ffffff', color2: '', ga: 90, l1: '#000000', l1w: 0, l2: '#ffffff', l2w: 0,
  sh: 0, shc: '#000000', sha: 90, shd: 5, shb: 16, bg: '', bgo: 85, bgr: 20, bgx: 38, bgy: 20, bgl: false, runs: [],
};
export const SHAPE = { type: 'rect', w: 40, h: 40, r: 0, pts: 5, inner: 50, fill: '#4db077', fill2: '', ga: 90, fo: 100, line: '#ffffff', lw: 0, sh: 0, shc: '#000000', sha: 90, shd: 2, shb: 4, dash: false, open: false, path: [] };

export const KINDS = {
  video: { ...SRC, tw: '', ...VIS }, image: { ...VIS }, seq: { ...SRC, cam: '', ...VIS }, audio: { ...SRC, ...SND },
  color: { ...VIS, color: '#000000', color2: '', ga: 90 }, adjust: { ...VIS }, text: { ...VIS, t: TEXT }, shape: { ...VIS, s: SHAPE }, cap: { s: '' },
};
const copy = (v) => (v && typeof v === 'object' ? structuredClone(v) : v);

export function newClip(kind, props = {}) {
  const c = { id: uid(), kind, ...copy(BASE), ...copy(KINDS[kind]), ...props };
  if (kind === 'text') c.t = { ...TEXT, ...props.t };
  if (kind === 'shape') c.s = { ...SHAPE, ...props.s };
  return c;
}
export const isVisual = (c) => c.kind !== 'audio' && c.kind !== 'cap';
export const typeOf = (kind) => (kind === 'audio' ? 'a' : kind === 'cap' ? 'c' : 'v');

// ---- トラック・シーケンス・プロジェクト --------------------------------------

export const TRACK_H = { v: 52, a: 52, c: 30 };
/** 字幕の見た目（字幕トラックごとに持つ） */
export const CAP_STYLE = { ...TEXT, font: 'gothic', size: 5.4, l1: '#000000', l1w: 10, pos: 90 };

export const newTrack = (type, name) => ({
  id: uid(), type, name, off: false, lock: false, sync: true, h: TRACK_H[type], clips: [],
  ...(type === 'a' ? { solo: false, vol: 0, pan: 0, afx: [] } : {}), ...(type === 'c' ? { st: { ...CAP_STYLE } } : {}),
});

export function createSeq({ name = 'シーケンス 1', w = 1920, h = 1080, fps = 30, v = 3, a = 3 } = {}) {
  const many = (type, n) => Array.from({ length: n }, (_, i) => newTrack(type, `${type.toUpperCase()}${i + 1}`));
  const tracks = [...many('v', v), ...many('a', a)];
  return { id: uid(), name, w, h, fps, bg: '#000000', tracks, tv: tracks.find((t) => t.type === 'v')?.id || null, ta: tracks[v]?.id || null, marks: [], in: null, out: null, vol: 0, afx: [] };
}

export function createProject(props) {
  const now = Date.now(), seq = createSeq(props);
  return { v: VERSION, id: uid(), name: '', assets: [], bins: [], seqs: [seq], cur: seq.id, luts: [], fonts: [], createdAt: now, updatedAt: now };
}
export const seqOf = (p, id = p.cur) => p.seqs.find((s) => s.id === id) || null;

/** 保存してあったデータに、あとから増えた項目の初期値を補う */
export function withDefaults(p) {
  const clip = (c) => {
    const o = { ...copy(BASE), ...copy(KINDS[c.kind] || {}), ...c };
    if (c.kind === 'text') o.t = { ...TEXT, ...c.t };
    if (c.kind === 'shape') o.s = { ...SHAPE, ...c.s };
    return o;
  };
  const track = (t) => ({ ...newTrack(t.type, t.name), ...t, ...(t.type === 'c' ? { st: { ...CAP_STYLE, ...t.st } } : {}), clips: t.clips.map(clip) });
  return { ...createProject(), ...p, assets: (p.assets || []).map((a) => ({ name: '', bin: null, label: '', note: '', at: 0, ...a })), seqs: p.seqs.map((s) => ({ ...createSeq({ v: 0, a: 0 }), ...s, tracks: s.tracks.map(track) })) };
}

/** カメラの束を置いたクリップ c が映す（鳴らす）、中のトラックの id。束として使っていなければ null */
export const camOf = (q, c) => (!c.cam ? null : q.tracks.some((t) => t.id === c.cam) ? c.cam : q.tracks.find((t) => t.type === (c.kind === 'audio' ? 'a' : 'v') && t.clips.length)?.id ?? null);

/** 素材から、映像と音声のクリップ（組）を作る。fps はシーケンスのコマ数 */
export function clipsFrom(m, fps, { from = 0, to = m.duration } = {}) {
  const name = m.name.replace(/\.[^.]+$/, '');
  if (m.kind === 'image') return [newClip('image', { media: m.id, name, n: nearFrame(5, fps) })];
  const n = Math.max(1, Math.floor((to - from) * exact(fps) + 0.02)), link = m.kind === 'video' && m.hasAudio ? uid() : null, both = { media: m.id, name, n, in: from, link };
  return [...(m.kind === 'video' ? [newClip('video', both)] : []), ...(m.hasAudio ? [newClip('audio', both)] : [])];
}
/** 最初に入れた動画に合わせて、シーケンスの大きさとコマ数を決める */
export const settingsFrom = (m) => ({ ...(({ w, h }) => ({ w, h }))(nearestSize(m.w || 16, m.h || 9)), fps: m.kind === 'video' ? nearestFps(m.fps) : 30 });

/** シーケンスの長さ（コマ数） */
export const lengthOf = (s) => s.tracks.reduce((a, t) => t.clips.reduce((b, c) => Math.max(b, c.f + c.n), a), 0);

/** ほかとかぶらない名前 */
export const freshName = (list, base) => { const have = new Set(list.map((x) => x.name)); let n = base; for (let i = 2; have.has(n); i++) n = `${base} ${i}`; return n; };

/** 使っている素材の id を全部集める */
export const mediaIn = (p) => [...new Set([...p.assets.map((a) => a.media), ...p.seqs.flatMap((s) => s.tracks.flatMap((t) => t.clips.map((c) => c.media)))].filter(Boolean))];

/** 入れ子にすると自分自身を含んでしまわないか */
export function contains(p, outer, inner) {
  if (outer === inner) return true;
  const s = seqOf(p, outer);
  return !!s && s.tracks.some((t) => t.clips.some((c) => c.kind === 'seq' && contains(p, c.seq, inner)));
}

// ---- 速度カーブ ------------------------------------------------------------
// ramp は [{ s: 素材の秒, v: 速さ }, …]。点の間はなめらかに速さが変わる

const tables = new Map();
function table(ramp) {
  const key = JSON.stringify(ramp);
  let t = tables.get(key);
  if (t) return t;
  const pts = [...ramp].sort((a, b) => a.s - b.s), a = pts[0], b = pts[pts.length - 1];
  const n = Math.min(20000, Math.max(2, Math.ceil((b.s - a.s) * 240))), ds = (b.s - a.s) / n || 1e-9, sum = new Float64Array(n + 1);
  const speed = (s) => {
    const i = Math.max(0, pts.findLastIndex((x) => x.s <= s)), p = pts[i], q = pts[i + 1];
    if (!q) return p.v;
    const x = Math.min(1, Math.max(0, (s - p.s) / (q.s - p.s || 1e-9))), k = x * x * (3 - 2 * x);
    return Math.exp(Math.log(p.v) + (Math.log(q.v) - Math.log(p.v)) * k);
  };
  for (let i = 1; i <= n; i++) sum[i] = sum[i - 1] + ds / speed(a.s + (i - 0.5) * ds);
  t = {
    speed,
    /** 素材の s 秒目までにかかる、タイムライン上の秒数 */
    at(s) {
      if (s <= a.s) return (s - a.s) / a.v;
      if (s >= b.s) return sum[n] + (s - b.s) / b.v;
      const x = (s - a.s) / ds, i = Math.min(n - 1, Math.floor(x));
      return sum[i] + (sum[i + 1] - sum[i]) * (x - i);
    },
    inv(u) {
      if (u <= 0) return a.s + u * a.v;
      if (u >= sum[n]) return b.s + (u - sum[n]) * b.v;
      let lo = 0, hi = n;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sum[m] <= u) lo = m; else hi = m; }
      return a.s + (lo + (u - sum[lo]) / (sum[hi] - sum[lo])) * ds;
    },
  };
  if (tables.size > 60) tables.clear();
  tables.set(key, t);
  return t;
}

/** クリップの先頭から u 秒の位置に映る（鳴る）、素材の時刻 */
export function srcAt(c, u) {
  if (!c.speed) return c.in || 0;
  const dir = c.rev ? -1 : 1;
  if (!c.ramp?.length) return c.in + dir * u * c.speed;
  const t = table(c.ramp);
  return t.inv(t.at(c.in) + dir * u);
}
/** 素材の a 秒目から b 秒目までが、タイムライン上で何秒になるか */
export function spanOf(c, a, b) {
  if (!c.speed) return Infinity;
  if (!c.ramp?.length) return Math.abs(b - a) / c.speed;
  const t = table(c.ramp);
  return Math.abs(t.at(b) - t.at(a));
}
/** u 秒の位置での速さ */
export const speedAt = (c, u) => (c.ramp?.length ? table(c.ramp).speed(srcAt(c, u)) : c.speed);
