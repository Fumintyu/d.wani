// 「いま何が、画面のどこに映るか」の計算。描画にも、プレビュー上のつまみにも、素材の先読みにも使う。

import { evaluate } from './anim.js';
import { camOf, seqOf, srcAt } from './model.js';
import { endOf, transSpan } from './ops.js';
import { layout } from './text.js';
import { exact, toFrame } from './time.js';
import { clamp } from './util.js';

/** 短い辺を1080とみなすための倍率 */
export const baseOf = (s) => Math.min(s.w, s.h) / 1080;
/** 文字を並べる画面の大きさ（単位は短い辺1080） */
export const frameOf = (s) => ({ w: s.w / baseOf(s), h: s.h / baseOf(s) });

/** トラック t の、f コマ目に映るもの。{ c }、または切り替え中なら { a, b, x, k } */
export function shownAt(t, f) {
  const i = t.clips.findLastIndex((c) => c.f <= f), c = t.clips[i], next = t.clips[i + 1];
  const live = c && f < endOf(c) ? c : null;
  for (const [o, side] of [[live, 'ti'], [next, 'ti'], [live, 'to']]) {
    const s = o && o[side] && !o.off ? transSpan(t, o, side) : null;
    if (s && f >= s.f0 && f < s.f1) return { a: s.a && !s.a.off ? s.a : null, b: s.b, x: s.x, k: (f - s.f0 + 0.5) / (s.f1 - s.f0), t };
  }
  return live && !live.off ? { c: live, t } : null;
}

/** クリップ c が、別のトラックの形で切り抜かれるようになっていれば、その設定を並べる */
export function mattesOf(s, c) {
  const out = [];
  for (const e of c.fx || []) { if (e.type !== 'matte' || e.on === false) continue; const t = s.tracks.find((x) => x.id === e.p.track); if (t?.type === 'v' && !t.off && !t.clips.includes(c)) out.push({ id: t.id, by: +e.p.by || 0, inv: !!e.p.inv }); }
  return out;
}
/**
 * f コマ目に映るものを、奥から順に並べる。切り抜く形に使っていて、それ自体は映さないものには matte の印がつく。
 * only … そのトラックだけを映すとき（カメラの束）の、トラックの id
 */
export function sceneAt(s, f, only = null) {
  const out = [];
  for (const t of s.tracks) { if (t.type !== 'v' || (only ? t.id !== only : t.off)) continue; const e = shownAt(t, f); if (e) out.push(e); }
  for (let i = 0; i < out.length; i++) for (const c of [out[i].c, out[i].a, out[i].b]) if (c) for (const m of mattesOf(s, c)) { let q = out.find((x) => x.t.id === m.id); if (!q && only && (q = shownAt(s.tracks.find((t) => t.id === m.id), f))) out.push(q); if (q) q.matte = true; }
  return out;
}
/** f コマ目の字幕 */
export const captionsAt = (s, f) => s.tracks.filter((t) => t.type === 'c' && !t.off).map((t) => ({ t, c: t.clips.find((c) => c.f <= f && f < endOf(c) && !c.off) })).filter((x) => x.c);

/** クリップ c の、シーケンスの f コマ目での素材の時刻（秒）。素材の端を越えたら端の絵で止める */
export function sourceTime(c, s, f, dur = Infinity) {
  const drop = c.fx?.find((x) => x.type === 'ptime' && x.on !== false);
  let u = (f - c.f) / exact(s.fps);
  if (drop) { const q = drop.p?.fps || 8; u = Math.floor(u * q + 1e-6) / q; }
  return clamp(srcAt(c, u), 0, Math.max(0, dur));
}
/** コマとコマの間の絵を作るクリップか */
export const tweened = (c) => c.kind === 'video' && !!c.tw && c.speed > 0 && !c.fx?.some((x) => x.type === 'ptime' && x.on !== false);
/** gather が挙げた e の、素材 m の中での時刻（ファイルの時刻）。next は「その次のコマ」 */
export const stampOf = (e, m) => m.stamp(sourceTime(e.c, e.seq, e.f, m.duration) + (e.next ? 1 / (m.fps || 30) : 0));

// ---- 置き場所 --------------------------------------------------------------

/** 拡大していないときの大きさ（シーケンスの画素）。size は素材の大きさ */
export function fitted(s, c, size) {
  if (c.kind === 'text') { const l = layout(c.t, frameOf(s)), k = baseOf(s); return { w: l.w * k, h: l.h * k }; }
  if (c.kind === 'shape') { const k = baseOf(s) * 10.8; return { w: Math.max(0.5, c.s.w * k), h: Math.max(0.5, c.s.h * k) }; }
  if (c.kind === 'color' || c.kind === 'adjust' || !size?.w) return { w: s.w, h: s.h };
  const turned = Math.round(c.rot / 90) % 2 !== 0 && (c.fit === 'cover' || c.fit === 'contain') && !c.k?.rot, W = turned ? s.h : s.w, H = turned ? s.w : s.h;
  if (c.fit === 'stretch') return { w: W, h: H };
  const k = c.fit === 'none' ? 1 : c.fit === 'cover' ? Math.max(W / size.w, H / size.h) : Math.min(W / size.w, H / size.h);
  return { w: size.w * k, h: size.h * k };
}

/** 部品の中心を原点とした座標を、画面の座標へ移す行列 [a, b, c, d, e, f]。m は出入りの動き */
export function matrixOf(s, c, box, m = null) {
  const r = ((c.rot + (m?.r || 0)) * Math.PI) / 180, k = m?.s ?? 1, sx = (c.sx / 100) * k * (m?.sx ?? 1) * (c.flipH ? -1 : 1), sy = ((c.uni ? c.sx : c.sy) / 100) * k * (c.flipV ? -1 : 1);
  const cos = Math.cos(r), sin = Math.sin(r), a = cos * sx, b = sin * sx, d = -sin * sy, e = cos * sy, px = c.ax * box.w, py = c.ay * box.h;
  const x = s.w * (0.5 + c.x) + (m?.dx || 0) * (m?.unit || s.w * 0.3), y = s.h * (0.5 + c.y) + (m?.dy || 0) * (m?.unit || s.h * 0.08);
  return [a, b, d, e, x - a * px - d * py, y - b * px - e * py];
}
export const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
export function invert([a, b, c, d, e, f]) { const k = a * d - b * c || 1e-12; return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]; }

/** f コマ目のクリップの姿（キーフレームを当てはめたもの） */
export const stateAt = (c, f) => evaluate(c, f - c.f + c.z);

/** その大きさで映すのに必要な、素材の長い辺の画素数。s は画面の倍率（書き出しの幅 ÷ シーケンスの幅） */
export function needed(seq, c, size, s) {
  const box = fitted(seq, c, size), k = Math.max(0.01, ...['sx', 'sy'].flatMap((p) => (c.k?.[p]?.length ? c.k[p].map((x) => x.v) : [c[p]])).map(Math.abs)) / 100;
  return clamp(Math.ceil(Math.max(box.w, box.h) * k * s), 32, Math.max(size.w, size.h));
}

// ---- 素材の先読み ----------------------------------------------------------

/**
 * f コマ目に必要な素材をすべて挙げる。入れ子の中も見る。
 * add({ c, key, sec, seq, f }) … key は「どこで使うか」を表す名前で、同じ場所ならコマが進んでも変わらない
 */
export function gather(p, s, f, add, path = '', only = null) {
  const one = (c, at) => {
    if (c.kind === 'seq') { const q = seqOf(p, c.seq); if (q && path.length < 200) gather(p, q, innerFrame(c, s, at, q), add, innerPath(s, c, path), camOf(q, c)); return; }
    if (c.media) add({ c, key: path + c.id, seq: s, f: at });
    if (tweened(c)) add({ c, key: `${path}${c.id}+`, seq: s, f: at, next: true });
  };
  for (const e of sceneAt(s, f, only)) if (e.c) one(e.c, f); else { if (e.a) one(e.a, f); if (e.b) one(e.b, f); }
}
/** 入れ子のシーケンスの、中でのコマ数 */
export const innerFrame = (c, s, f, q) => Math.max(0, toFrame(sourceTime(c, s, f), q.fps));
/**
 * 入れ子の中の部品につける名前の、頭の部分。カメラの束は、切り分けても時刻の合わせ方が同じなら同じ名前にする。
 * こうすると、カメラを切りかえた所でも、読んでいる途中の映像をそのまま使い続けられる
 */
export function innerPath(s, c, path) {
  if (!c.cam || c.speed !== 1 || c.rev || c.ramp?.length || c.fx?.some((x) => x.type === 'ptime' && x.on !== false)) return `${path}${c.id}/`;
  return `${path}~${c.seq}:${Math.round((c.f - c.in * exact(s.fps)) * 8)}/`;
}
