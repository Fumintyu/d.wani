// キーフレーム。どの項目も「いつ・どの値か」の並びで動かせる。
//
// クリップの k に { 項目の場所: [{ t, v, e }, …] } の形で持つ。
//   t … クリップの原点からのコマ数（頭を切っても絵に対してずれないよう、clip.z で調整する）
//   v … 値（数・色・数の並び）
//   e … 次のキーフレームまでの進み方。なし＝一定、'hold'＝止めておく、[x1,y1,x2,y2]＝ベジェ

import { clamp } from './util.js';

export const EASES = [
  { id: 'lin', name: 'リニア', e: null },
  { id: 'io', name: 'イーズ', e: [0.42, 0, 0.58, 1] },
  { id: 'in', name: 'イーズイン', e: [0.42, 0, 1, 1] },
  { id: 'out', name: 'イーズアウト', e: [0, 0, 0.58, 1] },
  { id: 'strong', name: '強いイーズ', e: [0.8, 0, 0.2, 1] },
  { id: 'snap', name: 'スナップ', e: [0.1, 0.9, 0.2, 1] },
  { id: 'over', name: 'いきすぎて戻る', e: [0.34, 1.56, 0.64, 1] },
  { id: 'back', name: 'ためて動く', e: [0.36, 0, 0.66, -0.56] },
  { id: 'hold', name: '停止', e: 'hold' },
];

/** ベジェの進み具合。x（時間 0〜1）に対する値を返す */
export function bezier([x1, y1, x2, y2], x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, at = (t) => ((ax * t + bx) * t + cx) * t;
  let t = x;
  for (let i = 0; i < 8; i++) {
    const d = at(t) - x, slope = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(d) < 1e-6) break;
    if (Math.abs(slope) < 1e-6) { t = null; break; }
    t -= d / slope;
  }
  if (t === null || t < 0 || t > 1) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) { t = (lo + hi) / 2; if (at(t) < x) lo = t; else hi = t; }
  }
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  return ((ay * t + by) * t + cy) * t;
}

export const ease = (e, k) => (!e ? k : e === 'hold' ? 0 : bezier(e, k));

const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const hex = (v) => '#' + v.map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');

/** 2つの値の間 */
export function mix(a, b, k) {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * k;
  if (typeof a === 'string' && a[0] === '#' && typeof b === 'string' && b[0] === '#') { const q = rgb(b); return hex(rgb(a).map((x, i) => x + (q[i] - x) * clamp(k, 0, 1))); }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.map((x, i) => mix(x, b[i], k));
  return k < 1 ? a : b;
}

/** キーフレームの並びから、t コマ目の値を求める */
export function sample(keys, t) {
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let lo = 0, hi = keys.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m].t <= t) lo = m; else hi = m; }
  const a = keys[lo], b = keys[hi];
  return mix(a.v, b.v, ease(a.e, (t - a.t) / (b.t - a.t)));
}

// ---- 項目の場所。'x'、'crop.l'、'fx.<id>.p.r' のように書く。並びの中は id で探す ----

const step = (o, key) => (Array.isArray(o) ? o.find((x) => x.id === key) : o?.[key]);
const split = (path) => { const parts = path.split('.'); return [parts, parts.pop()]; };

export function getAt(c, path) {
  const [parts, last] = split(path);
  let o = c;
  for (const k of parts) o = step(o, k);
  return o?.[last];
}
export function setAt(c, path, v) {
  const [parts, last] = split(path);
  let o = c;
  for (const k of parts) o = step(o, k);
  if (o) o[last] = v;
}

/** クリップの t コマ目の姿。動かしている項目だけを、その時の値に置きかえた写しを返す */
export function evaluate(c, t) {
  const { k } = c;
  let out = null, seen = null;
  for (const path in k) {
    if (!k[path].length) continue;
    out ||= { ...c };
    seen ||= new Set();
    const [parts, last] = split(path);
    let o = out, at = '';
    for (const key of parts) {
      const i = Array.isArray(o) ? o.findIndex((x) => x.id === key) : key;
      if (o[i] === undefined || o[i] === null) { o = null; break; }
      at += '.' + key;
      if (!seen.has(at)) { seen.add(at); o[i] = Array.isArray(o[i]) ? [...o[i]] : { ...o[i] }; }
      o = o[i];
    }
    if (o) o[last] = sample(k[path], t);
  }
  return out || c;
}

// ---- キーフレームの編集 ----------------------------------------------------

export const isAnimated = (c, path) => !!c.k?.[path]?.length;
/** t コマ目の値 */
export const valueAt = (c, path, t) => (isAnimated(c, path) ? sample(c.k[path], t) : getAt(c, path));
export const keyAt = (c, path, t) => c.k?.[path]?.find((x) => x.t === t) || null;

/** キーフレームを打つ（同じ場所にあれば値だけ変える） */
export function setKey(c, path, t, v, e) {
  const keys = (c.k[path] ||= []), hit = keys.find((x) => x.t === t);
  if (hit) { hit.v = v; if (e !== undefined) hit.e = e; return hit; }
  const i = keys.findIndex((x) => x.t > t), before = keys[i < 0 ? keys.length - 1 : i - 1];
  const key = { t, v, e: e !== undefined ? e : before?.e ?? null };
  keys.splice(i < 0 ? keys.length : i, 0, key);
  return key;
}
export function delKey(c, path, t) {
  const keys = c.k[path];
  if (!keys) return;
  const i = keys.findIndex((x) => x.t === t);
  if (i < 0) return;
  if (keys.length === 1) { setAt(c, path, keys[0].v); delete c.k[path]; } else keys.splice(i, 1);
}
/** 値を変える。動かしている項目なら、いまの位置にキーフレームを打つ */
export const setValue = (c, path, t, v) => { if (isAnimated(c, path)) setKey(c, path, t, v); else setAt(c, path, v); };
/** アニメーションの入・切（ストップウォッチ） */
export function toggleAnim(c, path, t) {
  if (isAnimated(c, path)) { setAt(c, path, sample(c.k[path], t)); delete c.k[path]; } else setKey(c, path, t, getAt(c, path), null);
}
/** 時間の並びが変わったとき（速度変更など）に、キーフレームの間隔も伸び縮みさせる */
export function scaleKeys(c, ratio, pivot = c.z) {
  for (const keys of Object.values(c.k)) {
    for (const x of keys) x.t = Math.round(pivot + (x.t - pivot) * ratio);
    for (let i = keys.length - 1; i > 0; i--) if (keys[i].t <= keys[i - 1].t) keys.splice(i - 1, 1);
  }
}
/** なくなったエフェクトやマスクのキーフレームを片づける */
export function dropKeys(c, prefix) { for (const path of Object.keys(c.k)) if (path.startsWith(prefix + '.')) delete c.k[path]; }
