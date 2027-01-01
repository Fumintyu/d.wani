// 編集中の動画（プロジェクト）のデータと、それを書き換える関数。画面には触らない。
//
//  clips … 本編。前から順にすき間なくつながる（動画・写真・無地）
//  items … 本編の上に重ねるもの（文字・写真・動画・モザイク）。好きな時間に置ける
//  audio … 音楽や声。好きな時間に置ける
//
// どの部品も「素材の in〜out 秒を speed 倍で使う」という形で長さを持つ。
// 文字や写真のように元の長さがないものは speed を 1 に固定し、out - in だけに意味がある。

import { clamp, uid } from './util.js';

export const RATIOS = [
  { id: '16:9', w: 1920, h: 1080, name: 'よこ長', note: 'YouTube・テレビ' },
  { id: '9:16', w: 1080, h: 1920, name: 'たて長', note: 'ショート・リール・TikTok' },
  { id: '1:1', w: 1080, h: 1080, name: '正方形', note: 'Instagramの投稿' },
  { id: '4:5', w: 1080, h: 1350, name: 'ややたて長', note: 'Instagramの投稿' },
  { id: '4:3', w: 1440, h: 1080, name: '昔のテレビ', note: 'スライドなど' },
];

/** 映像の大きさに一番近い画面の形を選ぶ */
export function nearestRatio(w, h) {
  const r = Math.log(w / h);
  return RATIOS.slice(0, 3).reduce((a, b) =>
    Math.abs(Math.log(a.w / a.h) - r) <= Math.abs(Math.log(b.w / b.h) - r) ? a : b);
}

export const ratioOf = (p) => RATIOS.find((r) => r.w === p.w && r.h === p.h);

export const SPEED_MIN = 0.25, SPEED_MAX = 4;
export const PHOTO_SEC = 4, TEXT_SEC = 3, MAX_FREE_SEC = 3600;

const LOOK = { filter: 'none', famt: 1, adj: {} };
const SOUND = { vol: 1, mute: false, pitch: true, fadeIn: 0, fadeOut: 0 };

const CLIP = {
  in: 0, out: PHOTO_SEC, speed: 1, ...SOUND, ...LOOK,
  fit: 'contain', x: 0, y: 0, scale: 1, rot: 0, flipH: false, flipV: false, move: 'none', trans: null,
};
const ITEM = {
  lane: 0, start: 0, in: 0, out: TEXT_SEC, speed: 1, follow: true, ...SOUND,
  x: 0.5, y: 0.5, rot: 0, opacity: 1, animIn: 'none', animOut: 'none',
};
export const DEFAULTS = {
  video: CLIP, image: CLIP, color: { ...CLIP, color: '#ffffff' },
  text: {
    ...ITEM, text: '', emoji: false, size: 8, font: 'gothic', align: 'center',
    color: '#ffffff', line1: '#000000', line1w: 8, line2: '#ffffff', line2w: 0, shadow: 0,
    bg: '', bgA: 0.85, bgR: 0.2,
  },
  pip: { ...ITEM, ...LOOK, scale: 0.4, shape: 'none', flipH: false, edge: '#ffffff', edgeW: 0 },
  mosaic: { ...ITEM, w: 0.2, h: 0.2, style: 'mosaic', amount: 0.5, shape: 'rect' },
  audio: { lane: 0, start: 0, in: 0, out: 1, speed: 1, follow: false, ...SOUND },
};

export function createProject(w = 1920, h = 1080) {
  const now = Date.now();
  return { v: 1, id: uid(), name: '', w, h, fps: 30, bg: '#000000', clips: [], items: [], audio: [], createdAt: now, updatedAt: now };
}

const make = (kind, base, props) => ({ id: uid(), kind, ...structuredClone(base), ...props });

export const newClip = (media, props) =>
  make(media.kind, CLIP, { media: media.id, out: media.kind === 'image' ? PHOTO_SEC : media.duration, ...props });
export const newColorClip = (color) => make('color', DEFAULTS.color, { color, out: 3 });
export const newText = (props) => make('text', DEFAULTS.text, props);
/** 本編に重ねる写真・動画（ワイプ） */
export const newPip = (media, props) =>
  make(media.kind, DEFAULTS.pip, { media: media.id, out: media.kind === 'image' ? PHOTO_SEC : media.duration, ...props });
export const newMosaic = (props) => make('mosaic', DEFAULTS.mosaic, props);
export const newAudio = (media, props) => make('audio', DEFAULTS.audio, { media: media.id, out: media.duration, ...props });

/** 保存してあったデータに、あとから増えた項目の初期値を補う */
export function withDefaults(p) {
  const fill = (list, pick) => (list || []).map((o) => ({ ...structuredClone(pick(o)), ...o }));
  return {
    ...createProject(), ...p,
    clips: fill(p.clips, (o) => DEFAULTS[o.kind] || CLIP),
    items: fill(p.items, (o) => (o.kind === 'text' || o.kind === 'mosaic' ? DEFAULTS[o.kind] : DEFAULTS.pip)),
    audio: fill(p.audio, () => DEFAULTS.audio),
  };
}

// ---- 長さと並び ------------------------------------------------------------

/** 元の長さが決まっている素材か（動画・音声）。文字や写真は好きなだけ伸ばせる */
export const hasSource = (o) => o.kind === 'video' || o.kind === 'audio';
/** 画面上での長さ（秒） */
export const lenOf = (o) => (o.out - o.in) / o.speed;

/**
 * すべての部品が何秒から何秒に来るかを計算する。
 * 誤差がたまらないよう、コマ数（整数）で数えてから秒に直す。
 */
export function layout(p) {
  const { fps } = p;
  const frames = (o) => Math.max(1, Math.round(lenOf(o) * fps));
  const n = p.clips.length;
  const len = p.clips.map(frames);
  const clips = [];
  let f = 0, before = 0;
  p.clips.forEach((o, i) => {
    let after = 0; // 次のクリップと重なる（切り替え効果の）コマ数
    if (i < n - 1 && o.trans) {
      after = Math.min(Math.round(o.trans.dur * fps), len[i] >> 1, len[i + 1] >> 1);
    }
    clips.push({ o, i, main: true, f0: f, f1: f + len[i], xIn: before / fps, xOut: after / fps });
    f += len[i] - after;
    before = after;
  });

  const place = (o) => {
    const f0 = Math.max(0, Math.round(o.start * fps));
    return { o, f0, f1: f0 + frames(o), xIn: 0, xOut: 0 };
  };
  const items = p.items.map(place).sort((a, b) => a.o.lane - b.o.lane || a.f0 - b.f0);
  const audio = p.audio.map(place).sort((a, b) => a.o.lane - b.o.lane || a.f0 - b.f0);

  // 動画全体の長さは本編に合わせる。音楽や文字が長くても、本編の終わりで切れる
  const total = n ? clips[n - 1].f1 : Math.max(0, ...[...items, ...audio].map((e) => e.f1));
  for (const e of [...clips, ...items, ...audio]) {
    e.start = e.f0 / fps;
    e.end = e.f1 / fps;
    e.dur = (e.f1 - e.f0) / fps;
    e.cut = Math.min(e.f1, total) / fps; // 実際に見える（聞こえる）終わり
  }
  return { fps, clips, items, audio, frames: total, duration: total / fps };
}

export function find(p, id) {
  for (const list of ['clips', 'items', 'audio']) {
    const i = p[list].findIndex((o) => o.id === id);
    if (i >= 0) return { list, i, o: p[list][i] };
  }
  return null;
}

export const entryOf = (lay, id) =>
  lay.clips.find((e) => e.o.id === id) || lay.items.find((e) => e.o.id === id) || lay.audio.find((e) => e.o.id === id) || null;

/** 時刻 t に見えている部品（本編は切り替え中だけ2つ）。奥から手前の順 */
export function visibleAt(lay, t) {
  const f = t * lay.fps + 1e-6;
  const on = (e) => f >= e.f0 && f < e.f1;
  return { clips: lay.clips.filter(on), items: lay.items.filter(on) };
}

/** 部品の中の位置 u 秒が、素材の何秒目にあたるか */
export const srcTime = (o, u) => o.in + u * o.speed;

// ---- 編集操作 --------------------------------------------------------------

/** 再生位置に一番近い、クリップのつなぎ目の番号 */
export function nearestGap(lay, t) {
  let best = 0, dist = Math.abs(t);
  for (const e of lay.clips) {
    const d = Math.abs(t - (e.end - e.xOut / 2));
    if (d <= dist) { best = e.i + 1; dist = d; }
  }
  return best;
}

/** 重ならずに置ける一番下の段を探す */
export function freeLane(list, fps, start, len, exceptId, from = 0) {
  const f0 = Math.round(start * fps), f1 = f0 + Math.max(1, Math.round(len * fps));
  for (let lane = from; ; lane++) {
    const hit = list.some((o) => {
      if (o.id === exceptId || o.lane !== lane) return false;
      const a = Math.round(o.start * fps), b = a + Math.max(1, Math.round(lenOf(o) * fps));
      return a < f1 && f0 < b;
    });
    if (!hit) return lane;
  }
}

/** 空いた段を詰める */
export function packLanes(list) {
  const used = [...new Set(list.map((o) => o.lane))].sort((a, b) => a - b);
  for (const o of list) o.lane = used.indexOf(o.lane);
}

export function addItem(p, o, list = 'items') {
  o.lane = freeLane(p[list], p.fps, o.start, lenOf(o), o.id);
  p[list].push(o);
}

/** t 秒で2つに分ける。端に近すぎて分けられないときは null。返り値は後ろ側のid */
export function splitAt(p, id, t) {
  const e = entryOf(layout(p), id);
  if (!e) return null;
  const cut = Math.round(t * p.fps) - e.f0; // 先頭から何コマ目で切るか
  if (cut < 1 || cut > e.f1 - e.f0 - 1) return null;
  const { o } = e;
  const at = o.in + (cut / p.fps) * o.speed;
  const back = { ...structuredClone(o), id: uid(), in: at, fadeIn: 0 };
  o.out = at;
  o.fadeOut = 0;
  if ('trans' in o) o.trans = null;
  if ('animOut' in o) { o.animOut = 'none'; back.animIn = 'none'; }
  if (!hasSource(back)) { back.out -= back.in; back.in = 0; }
  const { list, i } = find(p, id);
  if (list !== 'clips') back.start = (e.f0 + cut) / p.fps;
  p[list].splice(i + 1, 0, back);
  return back.id;
}

export function removeById(p, id) {
  const hit = find(p, id);
  if (!hit) return false;
  p[hit.list].splice(hit.i, 1);
  if (hit.list !== 'clips') packLanes(p[hit.list]);
  return true;
}

/** 複製を作る。本編なら直後に、それ以外も直後（入らなければ同じ時間の別の段）に置く */
export function duplicate(p, id) {
  const lay = layout(p), e = entryOf(lay, id), hit = find(p, id);
  const copy = { ...structuredClone(hit.o), id: uid() };
  if (hit.list === 'clips') p.clips.splice(hit.i + 1, 0, copy);
  else {
    copy.start = e.end < lay.duration - 0.1 ? e.end : e.start;
    copy.lane = freeLane(p[hit.list], p.fps, copy.start, lenOf(copy), copy.id, e.end < lay.duration - 0.1 ? hit.o.lane : 0);
    p[hit.list].push(copy);
  }
  return copy.id;
}

export function moveClip(p, from, to) {
  const [o] = p.clips.splice(from, 1);
  p.clips.splice(to, 0, o);
}

const MIN_SEC = 0.1;

/** 左端を dt 秒ぶん右へ（マイナスなら左へ）動かす。実際に動いた秒数を返す */
export function trimStart(o, dt) {
  const most = lenOf(o) - MIN_SEC;
  const least = hasSource(o) ? -o.in / o.speed : -MAX_FREE_SEC;
  const d = clamp(dt, least, Math.max(least, most));
  o.in += d * o.speed;
  return d;
}

/** 右端を dt 秒ぶん動かす。srcLen は素材の長さ */
export function trimEnd(o, dt, srcLen) {
  const most = hasSource(o) ? (srcLen - o.out) / o.speed : MAX_FREE_SEC;
  const d = clamp(dt, -(lenOf(o) - MIN_SEC), Math.max(0, most));
  o.out += d * o.speed;
  return d;
}

/** 同じ段の前後の部品にぶつからずに広げられる範囲（秒） */
export function roomOf(list, o) {
  const end = o.start + lenOf(o);
  let min = 0, max = Infinity;
  for (const x of list) {
    if (x.id === o.id || x.lane !== o.lane) continue;
    const a = x.start, b = x.start + lenOf(x);
    if (b <= o.start + 0.02) min = Math.max(min, b);
    else if (a >= end - 0.02) max = Math.min(max, a);
  }
  return { min, max };
}

/** 長さや位置を変えた部品が同じ段のものと重なったら、空いている段へ移す */
export function relane(p, id) {
  const { list, o } = find(p, id);
  o.lane = freeLane(p[list], p.fps, o.start, lenOf(o), id, o.lane);
  packLanes(p[list]);
}

/** 重なりの一番手前・一番奥へ移す（下の段ほど手前に描かれる） */
export function toFront(p, id) {
  const { o } = find(p, id);
  o.lane = Math.max(...p.items.map((x) => x.lane)) + 1;
  packLanes(p.items);
}
export function toBack(p, id) {
  const { o } = find(p, id);
  o.lane = Math.min(...p.items.map((x) => x.lane)) - 1;
  packLanes(p.items);
}

/**
 * 本編の並びや長さを変える操作 fn を行い、重ねた文字などを元の場面についていかせる。
 * 場面ごとなくなったものは消し、消した数を返す。
 * sameStart … 素材を入れ替えたクリップのid（素材の時刻ではなく、先頭からの秒数でそろえる）
 */
export function withFollowers(p, fn, sameStart = null) {
  const old = layout(p);
  const pins = [];
  for (const list of ['items', 'audio']) {
    for (const o of p[list]) {
      const e = o.follow && old.clips.findLast((c) => c.start <= o.start + 1e-6 && o.start < c.end - 1e-6);
      if (e) pins.push({ list, id: o.id, e, u: o.start - e.start, src: srcTime(e.o, o.start - e.start), end: o.start + lenOf(o) });
    }
  }
  fn(p);
  const now = new Map(layout(p).clips.map((e) => [e.o.id, e]));
  let gone = 0;
  for (const pin of pins) {
    const o = p[pin.list].find((x) => x.id === pin.id);
    if (!o) continue;
    const inside = pin.end <= pin.e.end + 0.1; // 元のクリップの中だけに出ていたか
    let e = now.get(pin.e.o.id), lost = 0, start;
    if (e) {
      const u = e.o.id === sameStart ? pin.u : (pin.src - e.o.in) / e.o.speed;
      if (u < -1e-6) { lost = -u; start = e.start; } // 出はじめの場面が切り落とされた
      else if (u < e.dur - 1e-6) start = e.start + u;
      else if (inside) lost = Infinity;
      else { lost = u - e.dur; start = e.end; }
    } else if (!inside) {
      // クリップごと消えたが、次の場面にもかかっていた → 残った分だけ次の場面の頭から出す
      e = old.clips.slice(pin.e.i + 1).map((c) => now.get(c.o.id)).find(Boolean);
      lost = e ? pin.e.end - (pin.end - lenOf(o)) : Infinity;
      start = e?.start;
    } else lost = Infinity;
    if (lenOf(o) - lost < 0.1) {
      p[pin.list].splice(p[pin.list].indexOf(o), 1);
      gone++;
      continue;
    }
    if (lost > 0) trimStart(o, lost);
    o.start = Math.round(start * p.fps) / p.fps;
  }
  for (const list of ['items', 'audio']) {
    // 動いた結果重なったものは、別の段に分ける
    p[list].forEach((o, i) => { o.lane = freeLane(p[list].slice(0, i), p.fps, o.start, lenOf(o), o.id, o.lane); });
    packLanes(p[list]);
  }
  return gone;
}

/** 音楽を、動画の終わりまで繰り返し並べる */
export function repeatAudio(p, id) {
  const { duration } = layout(p), { o } = find(p, id);
  let at = o.start + lenOf(o);
  for (let n = 0; n < 200 && at < duration - 0.05; n++) {
    const copy = { ...structuredClone(o), id: uid(), start: at, fadeIn: 0 };
    copy.lane = freeLane(p.audio, p.fps, at, lenOf(copy), copy.id, o.lane);
    p.audio.push(copy);
    at += lenOf(copy);
  }
}

/** 音の鳴り方に関わる部分だけを取り出した文字列。変わったら再生中の音を作り直す */
export function soundKey(p) {
  const s = (o) => [o.id, o.kind, o.media, o.start, o.in, o.out, o.speed, o.pitch, o.vol, o.mute, o.fadeIn, o.fadeOut, o.trans?.dur];
  return JSON.stringify([p.clips.map(s), p.items.filter((o) => o.kind === 'video').map(s), p.audio.map(s)]);
}

/** 動画の読み出し方に関わる部分 */
export function pictureKey(p) {
  const s = (o) => [o.id, o.kind, o.media, o.start, o.in, o.out, o.speed, o.trans?.dur];
  return JSON.stringify([p.clips.map(s), p.items.filter((o) => o.kind === 'video').map(s)]);
}
