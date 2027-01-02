// タイムラインの編集操作。シーケンスのデータを書き換えるだけで、画面には触らない。
//
//  env.dur(クリップ) … 元の素材の長さ（秒）。制限がなければ Infinity
//  「リップル」は、長さが変わった分だけ後ろを全部ずらすこと。同期がオンのトラックをまとめて動かすので、
//  重ねた文字や音楽の位置が場面とずれない。

import { sample, scaleKeys } from './anim.js';
import { createSeq, lengthOf, newClip, newTrack, spanOf, srcAt, typeOf } from './model.js';
import { exact } from './time.js';
import { clamp, uid } from './util.js';

export const endOf = (c) => c.f + c.n;
const copyOf = (c) => structuredClone(c);

// ---- 探す ------------------------------------------------------------------

export function find(s, id) {
  for (const t of s.tracks) {
    const i = t.clips.findIndex((c) => c.id === id);
    if (i >= 0) return { t, i, c: t.clips[i] };
  }
  return null;
}
export const allClips = (s) => s.tracks.flatMap((t) => t.clips);
export const tracksOf = (s, type) => s.tracks.filter((t) => t.type === type);
export const clipAt = (t, f) => t.clips.find((c) => c.f <= f && f < endOf(c)) || null;
export const order = (t) => { t.clips.sort((a, b) => a.f - b.f); return t; };
const resort = (s) => s.tracks.forEach(order);

/** 組になっている音声・グループの仲間も含めた id */
export function withLinked(s, ids, { link = true } = {}) {
  const out = new Set(ids), all = allClips(s);
  for (let more = true; more;) {
    more = false;
    const links = new Set(), grps = new Set();
    for (const c of all) if (out.has(c.id)) { if (c.link && link) links.add(c.link); if (c.grp) grps.add(c.grp); }
    for (const c of all) if (!out.has(c.id) && (links.has(c.link) || grps.has(c.grp))) { out.add(c.id); more = true; }
  }
  return [...out];
}

/** 素材の長さに限りがある部品か（文字や写真は好きなだけ伸ばせる） */
export const isLimited = (c) => (c.kind === 'video' || c.kind === 'audio' || c.kind === 'seq') && c.speed > 0;
/** 頭と後ろに、あと何コマ伸ばせるか */
export function room(c, s, env) {
  if (!isLimited(c)) return { head: Infinity, tail: Infinity };
  const fps = exact(s.fps), dur = env.dur(c), a = c.in, b = srcAt(c, c.n / fps), fr = (x, y) => Math.max(0, Math.floor(spanOf(c, x, y) * fps + 0.02));
  const head = c.rev ? (dur === Infinity ? Infinity : a < dur ? fr(a, dur) : 0) : a > 0 ? fr(0, a) : 0;
  const tail = c.rev ? (b > 0 ? fr(0, b) : 0) : dur === Infinity ? Infinity : b < dur ? fr(b, dur) : 0;
  return { head, tail };
}

// ---- 切る・縮める（1つのクリップ） ------------------------------------------

/** 頭を d コマ縮める（マイナスなら伸ばす） */
export function trimHead(c, s, d) {
  if (isLimited(c)) c.in = srcAt(c, d / exact(s.fps));
  c.f += d;
  c.n -= d;
  c.z += d;
}

/** at コマ目で2つに分け、後ろ側を返す */
function cutClip(c, s, at) {
  const r = copyOf(c);
  r.id = uid();
  trimHead(r, s, at - c.f);
  c.n = at - c.f;
  r.ti = null;
  if ('to' in c) c.to = null;
  if ('ao' in c) { c.ao = null; r.ai = null; }
  if ('fi' in c) { c.fo = 0; r.fi = 0; }
  return r;
}

/** ids のうち at をまたぐものを分ける。できた後ろ側の id を返す */
export function razor(s, ids, at) {
  const set = new Set(ids), made = [];
  for (const t of s.tracks) {
    if (t.lock) continue;
    for (const c of [...t.clips]) if (set.has(c.id) && c.f < at && at < endOf(c)) { const r = cutClip(c, s, at); t.clips.push(r); made.push(r); }
    order(t);
  }
  // 一緒に切った映像と音声は、後ろ側どうしを新しい組にする。切っていない相手とは、時間が重なる側だけが組のまま残る
  const links = new Map(), fresh = new Map(), cut = new Set(made.map((r) => r.id));
  for (const r of made) if (r.link) links.set(r.link, (links.get(r.link) || 0) + 1);
  for (const [k, n] of links) if (n > 1) fresh.set(k, uid());
  for (const r of made) {
    if (!r.link) continue;
    if (fresh.has(r.link)) { r.link = fresh.get(r.link); continue; }
    const mates = allClips(s).filter((c) => c.link === r.link && !cut.has(c.id)), left = mates.find((c) => endOf(c) === at && c.kind === r.kind && c.media === r.media);
    if (mates.some((c) => c !== left && c.f >= at)) { if (left) left.link = null; } else r.link = null;
  }
  return made.map((r) => r.id);
}

// ---- つなぎ直す ------------------------------------------------------------

/** 前後で変わっていて当たり前のもの（場所・長さ・端の効果）を除いた、設定の中身 */
const settings = ({ id, f, n, z, in: a, name, label, link, grp, ti, to, ai, ao, fi, fo, ...rest }) => rest;
const flat = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, y]) => y !== undefined).sort(([p], [q]) => (p < q ? -1 : 1))) : v));
/** 素材の中身が途切れずに続いている切れ目か（切っただけの所か）。描くたびに調べるので、設定までは比べない */
export function runsOn(s, a, b) {
  if (!a || !b || endOf(a) !== b.f || a.kind !== b.kind || !(a.media || a.seq) || a.media !== b.media || a.seq !== b.seq || (a.cam || '') !== (b.cam || '')) return false;
  if (!('speed' in a) || !a.speed) return !b.speed && (a.kind === 'image' || a.in === b.in);
  const fps = exact(s.fps), slack = (0.5 / fps) * Math.max(1, a.speed);
  if (!a.ramp?.length !== !b.ramp?.length || !!a.rev !== !!b.rev || (!a.ramp?.length && a.speed !== b.speed)) return false;
  return [0, 0.5, 1].every((i) => Math.abs(srcAt(a, (a.n + b.n * i) / fps) - srcAt(b, (b.n * i) / fps)) <= slack);
}
/** 切れ目をつなぎ直せるか。0 … つながらない / 1 … つながるが、前後で設定がちがう / 2 … 切っただけ */
export function seam(s, a, b) {
  if (!a || !b || endOf(a) !== b.f || a.kind !== b.kind) return 0;
  const own = a.media || a.seq, on = own ? runsOn(s, a, b) : true;
  if (!on) return 0;
  const keyed = Object.values(a.k || {}).some((l) => l?.length), same = flat(settings(a)) === flat(settings(b)) && (!keyed || b.z === a.z + a.n);
  // 文字や図形は、中身が同じときだけつながる
  return same ? (a.to || b.ti || a.ao || b.ai || a.fo || b.fi ? 1 : 2) : own ? 1 : 0;
}
/** pairs … [前, 後ろ] の id。前のクリップの設定のまま、1つにまとめる。まとめた数を返す */
export function heal(s, pairs) {
  let n = 0;
  const into = new Map(), now = (id) => { while (into.has(id)) id = into.get(id); return id; };
  for (const [p, q] of pairs) {
    const x = find(s, now(p)), y = find(s, now(q));
    if (!x || !y || x.t !== y.t || x.t.lock || !seam(s, x.c, y.c)) continue;
    const a = x.c, b = y.c;
    a.n += b.n;
    for (const k of ['to', 'ao', 'fo']) if (k in a) a[k] = b[k];
    x.t.clips.splice(x.t.clips.indexOf(b), 1);
    into.set(b.id, a.id); n++;
    // 後ろ側だけ組が別だったら、残った相手を前の組に入れる
    if (b.link && b.link !== a.link) { const mates = allClips(s).filter((c) => c.link === b.link); if (a.link) for (const c of mates) c.link = a.link; else if (mates.length) a.link = b.link; }
  }
  // つないで相手がいなくなった組をほどく
  if (n) { const k = new Map(); for (const c of allClips(s)) if (c.link) k.set(c.link, (k.get(c.link) || 0) + 1); for (const c of allClips(s)) if (c.link && k.get(c.link) < 2) c.link = null; }
  return n;
}
/** 切れ目の一覧。on(前, 後ろ) が真のものだけ */
export const cutsIn = (s, on = () => true) => s.tracks.filter((t) => !t.lock).flatMap((t) => t.clips.slice(1).map((b, i) => [t.clips[i], b]).filter(([a, b]) => endOf(a) === b.f && on(a, b)));

/** トラックの f0〜f1 を空ける。またがっているものは切り詰める。keep に入れた id には触らない。was … 2つに分かれたとき、後ろ側がもともと入っていた組 */
export function clear(s, t, f0, f1, keep = new Set(), was = new Map()) {
  if (f1 <= f0) return;
  const out = [];
  for (const c of t.clips) {
    const e = endOf(c);
    if (keep.has(c.id) || e <= f0 || c.f >= f1) { out.push(c); continue; }
    if (c.f < f0 && e > f1) { const r = cutClip(c, s, f1); was.set(r, was.get(c) || c.link); r.link = null; c.n = f0 - c.f; if ('to' in c) c.to = null; out.push(c, r); continue; }
    if (c.f < f0) { c.n = f0 - c.f; if ('to' in c) c.to = null; out.push(c); } else if (e > f1) { trimHead(c, s, f1 - c.f); c.ti = null; out.push(c); }
  }
  t.clips = out;
  order(t);
}

// ---- まとめてずらす --------------------------------------------------------

const live = (s, edited) => s.tracks.filter((t) => !t.lock && (t.sync !== false || edited.has(t.id)));

// トラックや全体の音量の動き（k）も、中身と一緒にずらす。元の並びは書きかえず、新しい並びに替える
const eachKeys = (x, fn) => { if (x.k) x.k = Object.fromEntries(Object.entries(x.k).map(([path, keys]) => [path, fn(keys)])); };
/** a〜b の時間がなくなったとき。つなぎ目の前と後ろで、それぞれの大きさが変わらないようにする */
const cutKeys = (x, a, b) => eachKeys(x, (keys) => {
  const left = keys.filter((q) => q.t < a), right = keys.filter((q) => q.t >= b).map((q) => ({ ...q, t: q.t - (b - a) }));
  if (left.length + right.length < keys.length) {
    const was = (t) => keys.findLast((q) => q.t <= t)?.e, e = (t) => (was(t) === 'hold' ? 'hold' : null);
    if (a > 0 && left.at(-1)?.t !== a - 1) left.push({ t: a - 1, v: sample(keys, a - 1), e: null });
    if (right[0]?.t !== a) right.unshift({ t: a, v: sample(keys, b), e: e(b) });
  }
  return [...left, ...right];
});
/** at に d コマのすき間ができたとき */
const openKeys = (x, at, d) => eachKeys(x, (keys) => {
  const i = keys.findIndex((q) => q.t >= at), a = keys[i - 1], b = keys[i];
  if (i < 0) return keys;
  const v = a && a.v !== b.v && a.e !== 'hold' ? sample(keys, at) : null;
  return [...keys.slice(0, i), ...(v === null ? [] : [{ t: at, v, e: null }, { t: at + d, v, e: null }].slice(0, b.t === at ? 1 : 2)), ...keys.slice(i).map((q) => ({ ...q, t: q.t + d }))];
});
/** 並べ替えのように、全体の長さが変わらない編集の間は、音量の動きをその場に残す */
function keepKeys(s, fn) { const was = [s, ...s.tracks].map((x) => [x, x.k]); try { return fn(); } finally { for (const [x, k] of was) if (k) x.k = k; } }

/**
 * f0〜f1 のすき間を詰める。edited は、そのすき間を作ったトラック。
 * 映像と音声がずれないことを優先し、詰められる分だけ詰める。詰めた量を返す
 */
export function closeUp(s, f0, f1, edited = new Set()) {
  const ts = live(s, edited), mates = new Map(), late = (c) => c.f >= f1;
  for (const t of ts) for (const c of t.clips) if (c.link) (mates.get(c.link) || mates.set(c.link, []).get(c.link)).push({ c, t });
  // 後ろのクリップと組になっているもののトラックも、同じだけ動かさなければならない
  const must = new Set(ts.filter((t) => edited.has(t.id)).map((t) => t.id)), stuck = (c) => !!c.link && mates.get(c.link).some((x) => !late(x.c));
  for (let more = true; more;) {
    more = false;
    for (const t of ts) if (must.has(t.id)) for (const c of t.clips) if (late(c) && c.link) for (const x of mates.get(c.link)) if (!must.has(x.t.id)) { must.add(x.t.id); more = true; }
  }
  let d = f1 - f0;
  for (const t of ts) {
    if (!must.has(t.id)) continue;
    const i = t.clips.findIndex(late);
    if (i < 0) continue;
    if (t.clips.some((c) => late(c) && stuck(c))) return 0;
    d = Math.min(d, t.clips[i].f - (i ? endOf(t.clips[i - 1]) : 0));
  }
  if (d <= 0) return 0;
  // ほかのトラックは、ぶつからない範囲でついてくる。すき間の中から始まるものは、じゃまになるときだけ左へよける
  const by = new Map();
  for (const t of ts) {
    let limit = Infinity;
    for (const c of [...t.clips].reverse()) {
      let x = 0;
      if (late(c)) x = stuck(c) ? 0 : d; else if (c.f >= f0 && !c.link) x = clamp(endOf(c) - limit, 0, d);
      by.set(c, x);
      limit = c.f - x;
    }
  }
  for (let more = true; more;) {
    more = false;
    const cap = (c, x) => { if (by.get(c) > x) { by.set(c, Math.max(0, x)); more = true; } };
    for (const t of ts) { let end = 0; for (const c of t.clips) { cap(c, c.f - end); end = endOf(c) - by.get(c); } }
    for (const l of mates.values()) { const x = Math.min(...l.map((y) => by.get(y.c))); for (const y of l) cap(y.c, x); }
  }
  for (const x of [s, ...ts.filter((t) => { const c = t.clips.find(late); return !c || by.get(c) === d; })]) cutKeys(x, f1 - d, f1);
  for (const [c, x] of by) c.f -= x;
  for (const m of s.marks) if (m.f >= f1) m.f -= d; else if (m.f > f0) m.f = f0;
  return d;
}

/** at の位置に d コマのすき間を作る。tracks に入れたトラックでは、またがっているクリップを分ける */
export function openUp(s, at, d, tracks = new Set()) {
  const ts = live(s, tracks), across = ts.flatMap((t) => t.clips.filter((c) => c.f < at && at < endOf(c)).map((c) => ({ c, t })));
  // 組の相手が後ろへずれる場合も、音ずれしないように一緒に分ける
  const links = new Set(across.filter((x) => tracks.has(x.t.id)).map((x) => x.c.link).filter(Boolean));
  for (const t of ts) for (const c of t.clips) if (c.f >= at && c.link) links.add(c.link);
  razor(s, across.filter((x) => tracks.has(x.t.id) || links.has(x.c.link)).map((x) => x.c.id), at);
  for (const t of ts) for (const c of t.clips) if (c.f >= at) c.f += d;
  for (const x of [s, ...ts]) openKeys(x, at, d);
  for (const m of s.marks) if (m.f >= at) m.f += d;
}

// ---- 置く ------------------------------------------------------------------

/** 指定した種類の i 番目のトラック。足りなければ作る */
export function ensureTrack(s, type, i) {
  let list = tracksOf(s, type);
  while (list.length <= i) { addTrack(s, type); list = tracksOf(s, type); }
  return list[i];
}
export function addTrack(s, type, at = Infinity) {
  const list = tracksOf(s, type), t = newTrack(type, ''), i = Math.min(at, list.length);
  const where = i < list.length ? s.tracks.indexOf(list[i]) : list.length ? s.tracks.indexOf(list[list.length - 1]) + 1 : type === 'v' ? 0 : type === 'a' ? s.tracks.findLastIndex((x) => x.type === 'v') + 1 : s.tracks.length;
  s.tracks.splice(where, 0, t);
  rename(s);
  if (type === 'v') s.tv ||= t.id;
  if (type === 'a') s.ta ||= t.id;
  return t;
}
export function removeTrack(s, id) {
  const t = s.tracks.find((x) => x.id === id);
  if (!t || (t.type === 'v' && tracksOf(s, 'v').length === 1)) return false;
  s.tracks.splice(s.tracks.indexOf(t), 1);
  if (s.tv === id) s.tv = tracksOf(s, 'v')[0].id;
  if (s.ta === id) s.ta = tracksOf(s, 'a')[0]?.id || null;
  rename(s);
  return true;
}
/** 自分で名前をつけていないトラックに、番号を振り直す */
function rename(s) {
  for (const type of ['v', 'a', 'c']) tracksOf(s, type).forEach((t, i) => { if (!t.name || /^(V|A|字幕)\d+$/.test(t.name)) t.name = (type === 'c' ? '字幕' : type.toUpperCase()) + (i + 1); });
}
export function moveTrack(s, id, d) {
  const t = s.tracks.find((x) => x.id === id), list = tracksOf(s, t.type), j = list.indexOf(t) + d;
  if (j < 0 || j >= list.length) return false;
  const a = s.tracks.indexOf(t), b = s.tracks.indexOf(list[j]);
  [s.tracks[a], s.tracks[b]] = [s.tracks[b], s.tracks[a]];
  rename(s);
  return true;
}
export const dropEmptyTracks = (s) => { for (const t of [...s.tracks]) if (!t.clips.length) removeTrack(s, t.id); };

const free = (t, f0, f1, skip = new Set()) => !t.clips.some((c) => !skip.has(c.id) && c.f < f1 && endOf(c) > f0);

/** これから一緒に置くもの（plan = [{ c, t }]）と、トラック t の f0〜f1 で重なるか */
const taken = (plan, t, f0, f1) => plan.some((x) => x.t === t && x.c.f < f1 && endOf(x.c) > f0);

/** f0〜f1 が空いているトラックを、from 番目から順に探す（なければ作る） */
export function freeTrack(s, type, f0, f1, from = 0, skip, plan = []) {
  const list = tracksOf(s, type);
  for (let i = from; i < list.length; i++) if (!list[i].lock && free(list[i], f0, f1, skip) && !taken(plan, list[i], f0, f1)) return list[i];
  return ensureTrack(s, type, list.length);
}

/**
 * クリップを置く。list は [{ c, t: トラック }]。
 * mode … 'over'（そこにあったものを上書き） / 'insert'（後ろをずらして割りこむ）
 */
export function place(s, list, mode = 'over') {
  if (!list.length) return [];
  const keep = new Set(list.map((x) => x.c.id));
  if (mode === 'insert') {
    const f0 = Math.min(...list.map((x) => x.c.f)), f1 = Math.max(...list.map((x) => endOf(x.c)));
    openUp(s, f0, f1 - f0, new Set(list.map((x) => x.t.id)));
  }
  const was = new Map(), sets = new Map();
  for (const { c, t } of list) { if (mode === 'over') clear(s, t, c.f, endOf(c), keep, was); t.clips.push(c); order(t); }
  // 映像と音声を一緒に上書きしたら、後ろ側に残った映像と音声どうしを、新しい組にする
  for (const [r, link] of was) if (link) { const k = `${link}@${r.f}`; (sets.get(k) || sets.set(k, []).get(k)).push(r); }
  for (const l of sets.values()) if (l.length > 1) { const k = uid(); for (const r of l) r.link = k; }
  return list.map((x) => x.c.id);
}

/**
 * 素材などから作ったクリップの組を、f コマ目に置く。
 * 映像は tv、音声は ta のトラックへ。返り値は置いた id
 */
export function insertClips(s, clips, f, { mode = 'over', tv = s.tv, ta = s.ta, avoid = false } = {}) {
  const list = [];
  for (const c of clips) {
    const type = typeOf(c.kind), at = f + c.f;
    let t = s.tracks.find((x) => x.id === (type === 'v' ? tv : type === 'a' ? ta : null)) || tracksOf(s, type)[0] || addTrack(s, type);
    if (t.lock || (avoid && (!free(t, at, at + c.n) || taken(list, t, at, at + c.n)))) t = freeTrack(s, type, at, at + c.n, Math.max(0, tracksOf(s, type).indexOf(t)), undefined, list);
    list.push({ c: { ...c, f: at }, t });
  }
  return place(s, list, mode);
}

// ---- 消す ------------------------------------------------------------------

export function remove(s, ids) {
  const set = new Set(ids), gone = [];
  for (const t of s.tracks) {
    if (t.lock) continue;
    gone.push(...t.clips.filter((c) => set.has(c.id)).map((c) => ({ f: c.f, e: endOf(c), t: t.id })));
    t.clips = t.clips.filter((c) => !set.has(c.id));
  }
  return gone;
}
/** 消して、できたすき間を詰める */
export function rippleRemove(s, ids) {
  const gone = remove(s, ids).sort((a, b) => a.f - b.f), spans = [];
  for (const g of gone) {
    const last = spans[spans.length - 1];
    if (last && g.f < last.e) { last.e = Math.max(last.e, g.e); last.t.add(g.t); } else spans.push({ f: g.f, e: g.e, t: new Set([g.t]) });
  }
  for (const g of spans.reverse()) closeUp(s, g.f, g.e, g.t);
  return gone.length;
}

/** トラックのすき間 [{ f, e }]。最後のクリップより後ろは含まない */
export function gapsOf(t) {
  const out = [];
  let end = 0;
  for (const c of t.clips) { if (c.f > end) out.push({ f: end, e: c.f }); end = Math.max(end, endOf(c)); }
  return out;
}
export const gapAt = (t, f) => gapsOf(t).find((g) => g.f <= f && f < g.e) || null;
/** そのトラックのすき間を全部詰める */
export function closeGaps(s, t) { let n = 0; for (const g of gapsOf(t).reverse()) if (closeUp(s, g.f, g.e, new Set([t.id]))) n++; return n; }

/** f0〜f1 の中身を取り除く。ripple ならその時間ごとなくして詰める */
export function cutOut(s, f0, f1, { ripple = false, tracks = null } = {}) {
  if (f1 <= f0) return;
  const ts = s.tracks.filter((t) => !t.lock && (!tracks || tracks.has(t.id)));
  const ids = ts.flatMap((t) => t.clips.filter((c) => c.f < f1 && endOf(c) > f0).map((c) => c.id));
  razor(s, ids, f0);
  razor(s, ts.flatMap((t) => t.clips.filter((c) => c.f < f1 && endOf(c) > f1).map((c) => c.id)), f1);
  for (const t of ts) t.clips = t.clips.filter((c) => c.f < f0 || c.f >= f1);
  if (ripple) closeUp(s, f0, f1, new Set(ts.map((t) => t.id)));
}

// ---- 端を動かす ------------------------------------------------------------

const neighbor = (t, i) => ({ prev: t.clips[i - 1] || null, next: t.clips[i + 1] || null });

/**
 * 端を d コマ動かす。side は 'in'（頭）か 'out'（後ろ）。実際に動いた量を返す。
 * mode … 'trim'（そのクリップだけ） / 'ripple'（後ろも一緒にずらす） / 'roll'（隣との境目を動かす）
 */
export function trim(s, env, ids, side, d, mode = 'trim') {
  const hits = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock);
  if (!hits.length) return 0;
  let lo = -Infinity, hi = Infinity;
  const limit = (a, b) => { lo = Math.max(lo, a); hi = Math.min(hi, b); };
  for (const { t, i, c } of hits) {
    const r = room(c, s, env), { prev, next } = neighbor(t, i);
    if (side === 'in') {
      limit(-r.head, c.n - 1);
      if (mode !== 'ripple') limit(-c.f, Infinity);
      if (mode === 'trim' && prev) limit(endOf(prev) - c.f, Infinity);
      if (mode === 'roll' && prev) { if (endOf(prev) === c.f) limit(-(prev.n - 1), room(prev, s, env).tail); else limit(endOf(prev) - c.f, Infinity); }
    } else {
      limit(-(c.n - 1), r.tail);
      if (mode === 'trim' && next) limit(-Infinity, next.f - endOf(c));
      if (mode === 'roll' && next) { if (next.f === endOf(c)) limit(-room(next, s, env).head, next.n - 1); else limit(-Infinity, next.f - endOf(c)); }
    }
  }
  d = Math.round(clamp(d, lo, Math.max(lo, hi)));
  if (!d) return 0;
  const edited = new Set(hits.map((x) => x.t.id));
  if (mode === 'ripple') {
    const at = side === 'in' ? hits[0].c.f : endOf(hits[0].c);
    if (side === 'in') {
      // 組の音声がもっと前から始まっているときは、頭を動かすと音ずれするので何もしない
      const mine = new Set(hits.map((x) => x.c));
      if (live(s, edited).some((t) => t.clips.some((c) => c.link && !mine.has(c) && c.f < at && endOf(c) > at && hits.some((x) => x.c.link === c.link)))) return 0;
      if (d < 0) openUp(s, at, -d, edited);
      for (const { c } of hits) trimHead(c, s, d);
      if (d > 0) closeUp(s, at, at + d, edited);
    } else {
      if (d > 0) openUp(s, at, d); // 後ろを先に空けてから伸ばす
      for (const { c } of hits) c.n += d;
      if (d < 0) closeUp(s, at + d, at, edited);
    }
    return d;
  }
  for (const { t, i, c } of hits) {
    const { prev, next } = neighbor(t, i);
    if (side === 'in') { if (mode === 'roll' && prev && endOf(prev) === c.f) prev.n += d; trimHead(c, s, d); } else {
      if (mode === 'roll' && next && next.f === endOf(c)) trimHead(next, s, d);
      c.n += d;
    }
  }
  return d;
}

/** 一緒に動かす、同じ位置に端がある組の相手 */
export function sameEdge(s, id, side, link = true) {
  const hit = find(s, id);
  if (!hit) return [];
  const at = side === 'in' ? hit.c.f : endOf(hit.c);
  return withLinked(s, [id], { link }).filter((x) => { const h = find(s, x); return x === id || (h && !h.t.lock && (side === 'in' ? h.c.f : endOf(h.c)) === at); });
}

/** 置いた場所も長さも変えずに、中身だけを d コマずらす（スリップ）。プラスで、より後ろの場面になる */
export function slip(s, env, ids, d) {
  const cs = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock && isLimited(x.c)).map((x) => x.c);
  for (const c of cs) { const r = room(c, s, env); d = clamp(d, -r.head, r.tail); }
  d = Math.round(d);
  if (d) for (const c of cs) c.in = srcAt(c, d / exact(s.fps));
  return cs.length ? d : 0;
}

/** 中身はそのままで、前後のクリップの長さを調整しながら位置をずらす（スライド） */
export function slide(s, env, ids, d) {
  const hits = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock);
  let lo = -Infinity, hi = Infinity;
  for (const { t, i, c } of hits) {
    const { prev, next } = neighbor(t, i), touchP = prev && endOf(prev) === c.f, touchN = next && next.f === endOf(c);
    lo = Math.max(lo, touchP ? -(prev.n - 1) : prev ? endOf(prev) - c.f : -c.f, touchN ? -room(next, s, env).head : -Infinity);
    hi = Math.min(hi, touchN ? next.n - 1 : next ? next.f - endOf(c) : Infinity, touchP ? room(prev, s, env).tail : Infinity);
  }
  d = Math.round(clamp(d, lo, Math.max(lo, hi)));
  if (!d || !hits.length) return 0;
  for (const { t, i, c } of hits) {
    const { prev, next } = neighbor(t, i);
    if (prev && endOf(prev) === c.f) prev.n += d;
    if (next && next.f === endOf(c)) trimHead(next, s, d);
  }
  for (const { c } of hits) c.f += d;
  return d;
}

/** 速さを変えながら端を動かす（レート調整）。中身の範囲は変わらない。ids の先頭がつかんだクリップで、組の相手は同じ割合で伸び縮みする */
export function stretch(s, ids, side, d) {
  const hits = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock);
  if (!hits.length) return 0;
  const lead = hits[0].c, anchor = side === 'in' ? endOf(lead) : lead.f, grow = (x) => lead.n + (side === 'in' ? -x : x);
  const plan = (x) => hits.map(({ c }) => { const k = grow(x) / lead.n, f = anchor + Math.round((c.f - anchor) * k); return { f, n: anchor + Math.round((endOf(c) - anchor) * k) - f, k }; });
  const fits = (x) => grow(x) >= 1 && plan(x).every((y, j) => {
    const { t, i, c } = hits[j], { prev, next } = neighbor(t, i), v = c.speed / y.k;
    return y.n >= 1 && y.f >= (prev ? endOf(prev) : 0) && (!next || y.f + y.n <= next.f) && (!isLimited(c) || (v >= MIN_SPEED && v <= MAX_SPEED));
  });
  d = Math.round(d);
  if (!fits(d)) { let good = 0, no = d; while (Math.abs(no - good) > 1) { const m = Math.trunc((good + no) / 2); if (fits(m)) good = m; else no = m; } d = good; }
  if (!d) return 0;
  plan(d).forEach((y, j) => {
    const { c } = hits[j];
    if (isLimited(c)) { c.speed = Math.round((c.speed / y.k) * 1e6) / 1e6; if (c.ramp) c.ramp = c.ramp.map((x) => ({ ...x, v: x.v / y.k })); }
    scaleKeys(c, y.k);
    c.f = y.f;
    c.n = y.n;
  });
  return d;
}
export const MIN_SPEED = 0.05, MAX_SPEED = 20;

// ---- 動かす ----------------------------------------------------------------

/**
 * クリップを df コマ、トラックを dt 段動かす。grab はつかんでいるクリップの id（その種類のトラックだけが dt 段動く）。
 * mode … 'over' / 'insert'。ripple なら、元の場所のすき間を詰める。返り値は { df, dt }
 */
export const move = (s, ids, df, dt, o = {}) => (o.ripple && o.mode === 'insert' ? keepKeys(s, () => moved(s, ids, df, dt, o)) : moved(s, ids, df, dt, o));
function moved(s, ids, df, dt, { grab = ids[0], mode = 'over', ripple = false } = {}) {
  const hits = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock), lead = hits.find((x) => x.c.id === grab) || hits[0];
  if (!lead) return { df: 0, dt: 0 };
  df = Math.max(df, -Math.min(...hits.map((x) => x.c.f)));
  const type = lead.t.type, index = (t) => tracksOf(s, t.type).indexOf(t);
  const mine = hits.filter((x) => x.t.type === type), others = hits.filter((x) => x.t.type !== type);
  dt = clamp(dt, -Math.min(...mine.map((x) => index(x.t))), tracksOf(s, type).length - Math.max(...mine.map((x) => index(x.t))));
  const moving = new Set(hits.map((x) => x.c.id)), plan = [];
  for (const x of mine) plan.push({ c: x.c, t: ensureTrack(s, type, index(x.t) + dt) });
  for (const x of others) plan.push({ c: x.c, t: x.t, other: true });
  if (plan.some((x) => x.t.lock)) return { df: 0, dt: 0, blocked: true };
  const from = hits.map((x) => ({ f: x.c.f, e: endOf(x.c), t: x.t.id }));
  for (const t of s.tracks) t.clips = t.clips.filter((c) => !moving.has(c.id));
  for (const { c } of plan) c.f += df;
  // 組の相手（音声など）が、行き先で別のクリップにぶつかるときは、空いているトラックへ逃がす
  if (mode === 'over') {
    for (const x of plan.filter((y) => y.other)) {
      const taken = plan.filter((y) => y !== x && y.done && y.t === x.t).some((y) => y.c.f < endOf(x.c) && x.c.f < endOf(y.c));
      if (dt && (taken || !free(x.t, x.c.f, endOf(x.c)))) x.t = freeTrack(s, x.t.type, x.c.f, endOf(x.c), index(x.t) + 1);
      x.done = true;
    }
  }
  if (ripple) {
    const f0 = Math.min(...from.map((g) => g.f)), f1 = Math.max(...from.map((g) => g.e)), to = Math.min(...plan.map((x) => x.c.f));
    const d = closeUp(s, f0, f1, new Set(from.map((g) => g.t)));
    if (to >= f1 && d) for (const { c } of plan) c.f -= d; else if (to > f0) for (const { c } of plan) c.f -= to - f0;
  }
  place(s, plan, mode);
  return { df, dt };
}

/** いちばん下の映像トラックのすき間を詰めておく（「自動でつめる」がオンのとき、編集のたびに呼ぶ） */
export function settle(s) {
  const t = tracksOf(s, 'v')[0];
  if (t && !t.lock) closeGaps(s, t);
}

/** 「自動でつめる」がオンのときの並べ替え。つかんだクリップを、at コマ目に近い切れ目へ差しこむ */
export const reorder = (s, ids, at) => keepKeys(s, () => reordered(s, ids, at));
function reordered(s, ids, at) {
  const main = tracksOf(s, 'v')[0], set = new Set(ids), lead = main.clips.filter((c) => set.has(c.id));
  if (!lead.length || main.lock) return;
  const f0 = lead[0].f, hits = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock), from = hits.map((x) => ({ f: x.c.f, e: endOf(x.c), t: x.t.id }));
  const len = lead.reduce((a, c) => a + c.n, 0), rest = main.clips.filter((c) => !set.has(c.id));
  // 抜いたあとの並びで、いちばん近い切れ目を探す
  let end = 0, best = 0, dist = Math.abs(at);
  const cuts = rest.map((c) => (end += c.n));
  for (const x of cuts) { const y = x <= f0 ? x : x + len; if (Math.abs(at - y) < dist) { dist = Math.abs(at - y); best = x; } }
  for (const t of s.tracks) t.clips = t.clips.filter((c) => !set.has(c.id));
  closeUp(s, Math.min(...from.map((g) => g.f)), Math.max(...from.map((g) => g.e)), new Set(from.map((g) => g.t)));
  closeGaps(s, main);
  let f = best;
  const d = new Map();
  for (const c of lead) { d.set(c.link || c.id, f - c.f); c.f = f; f += c.n; }
  const plan = hits.map(({ c, t }) => { if (!lead.includes(c)) c.f += d.get(c.link) ?? best - f0; return { c, t }; }).filter((x) => endOf(x.c) > 0);
  for (const { c } of plan) if (c.f < 0) trimHead(c, s, -c.f);
  openUp(s, best, len, new Set([main.id]));
  place(s, plan, 'over');
}

// ---- 速さ・静止・組・グループ ----------------------------------------------

/** 速さと向きを変える。ripple なら後ろをずらし、そうでなければ次のクリップまでに収める */
export function setSpeed(s, env, ids, { speed, rev, ramp, ripple = true }) {
  const fps = exact(s.fps), sets = new Map();
  for (const id of ids) { const x = find(s, id); if (x && !x.t.lock && ['video', 'audio', 'seq'].includes(x.c.kind)) { const k = x.c.link || id; (sets.get(k) || sets.set(k, []).get(k)).push(x); } }
  for (const list of [...sets.values()].sort((a, b) => b[0].c.f - a[0].c.f)) {
    list.sort((a, b) => a.c.f - b.c.f);
    const lead = list[0].c, f0 = lead.f, ends = list.map((x) => endOf(x.c));
    // 組の中での位置のちがい。音だけ先に始まる（後に残る）つなぎ方や、わざとずらしてあるときも保つ
    const gap = (c) => (c.media === lead.media && c.seq === lead.seq && c.speed && lead.speed ? Math.round(spanOf(c, lead.in, c.in) * fps) * ((c.in > lead.in) === !c.rev ? 1 : -1) : 0), off = list.map(({ c }) => c.f - f0 - gap(c));
    for (const { c } of list) {
      const a = c.in, b = srcAt(c, c.n / fps), was = c.n;
      if (rev !== undefined && rev !== c.rev) { c.rev = rev; c.in = b; }
      if (ramp !== undefined) c.ramp = ramp?.length ? structuredClone(ramp) : null;
      if (speed !== undefined) { const v = clamp(speed, MIN_SPEED, MAX_SPEED); if (c.ramp && ramp === undefined) c.ramp = c.ramp.map((x) => ({ ...x, v: (x.v * v) / c.speed })); c.speed = v; }
      c.n = clamp(Math.round(spanOf(c, a, b) * fps), 1, Math.max(1, Math.floor(spanOf(c, c.in, c.rev ? 0 : env.dur(c)) * fps + 0.02)));
      if (c.n !== was) scaleKeys(c, c.n / was);
    }
    list.forEach(({ c }, i) => { c.f = f0 + off[i] + gap(c); });
    const back = Math.min(...list.map((x) => x.c.f)) - f0;
    for (const { c } of list) c.f -= back;
    const d = Math.max(...list.map((x, i) => endOf(x.c) - ends[i])), at = Math.min(...ends);
    for (const { c, t } of list) t.clips.splice(t.clips.indexOf(c), 1);
    if (ripple && d > 0) openUp(s, at, d);
    for (const { c, t } of list) {
      const prev = t.clips.findLast((x) => x.f < c.f), over = Math.max(0, prev ? endOf(prev) : 0) - c.f;
      if (over >= c.n) continue;
      if (over > 0) trimHead(c, s, over);
      const next = t.clips.find((x) => x.f >= c.f);
      if (next?.f === c.f) continue;
      if (next) c.n = Math.min(c.n, next.f - c.f);
      t.clips.push(c);
      order(t);
    }
    if (ripple && d < 0) closeUp(s, at + d, at, new Set(list.map((x) => x.t.id)));
  }
}

/** at コマ目の絵を n コマ止めて見せる部分を割りこませる */
export function freeze(s, id, at, n) {
  const hit = find(s, id);
  if (!hit || hit.c.kind !== 'video' || at < hit.c.f || at >= endOf(hit.c)) return null;
  const { c, t } = hit, still = copyOf(c);
  Object.assign(still, { id: uid(), in: srcAt(c, (at - c.f) / exact(s.fps)), speed: 0, rev: false, ramp: null, f: at, n, link: null, z: c.z + at - c.f, k: {}, ti: null, to: null, ai: null, ao: null, name: `${c.name}（静止）` });
  openUp(s, at, n, new Set([t.id]));
  place(s, [{ c: still, t }], 'over');
  return still.id;
}

export function link(s, ids) {
  const hits = ids.map((id) => find(s, id)).filter(Boolean);
  if (hits.length < 2) return false;
  const k = uid();
  for (const { c } of hits) c.link = k;
  return true;
}
export function unlink(s, ids) { for (const id of withLinked(s, ids)) { const h = find(s, id); if (h) h.c.link = null; } }
export function group(s, ids) { const k = uid(); for (const id of ids) { const h = find(s, id); if (h) h.c.grp = k; } }
export function ungroup(s, ids) { for (const id of withLinked(s, ids, { link: false })) { const h = find(s, id); if (h) h.c.grp = null; } }

// ---- 写す・貼る ------------------------------------------------------------

/** 選んだクリップを、貼りつけられる形にする */
export function copyClips(s, ids) {
  const hits = ids.map((id) => find(s, id)).filter(Boolean);
  if (!hits.length) return null;
  const f0 = Math.min(...hits.map((x) => x.c.f)), low = {};
  for (const { t } of hits) { const i = tracksOf(s, t.type).indexOf(t); low[t.type] = Math.min(low[t.type] ?? Infinity, i); }
  // 切り抜く形のクリップも一緒に写したときは、貼った先でも組になるように、何段上だったかを覚えておく
  const shapes = {};
  for (const { c } of hits) for (const e of c.fx || []) { const j = e.type === 'matte' ? tracksOf(s, 'v').findIndex((t) => t.id === e.p.track) : -1; if (j >= 0) shapes[e.p.track] = j - low.v; }
  return { fps: s.fps, shapes, list: hits.map(({ c, t }) => ({ type: t.type, i: tracksOf(s, t.type).indexOf(t) - low[t.type], c: { ...copyOf(c), f: c.f - f0 } })) };
}
/** シーケンスの写しを作る。トラック・クリップ・組の番号は、写した先で新しくする。{ seq, tracks: 前のトラック → 新しいトラック } */
export function copySeq(s, props = {}) {
  const q = { ...structuredClone(s), id: uid(), ...props }, tracks = new Map(q.tracks.map((t) => [t.id, uid()])), ids = new Map(), re = (k) => { if (!k) return null; if (!ids.has(k)) ids.set(k, uid()); return ids.get(k); };
  q.tv = tracks.get(q.tv) || null; q.ta = tracks.get(q.ta) || null;
  for (const t of q.tracks) {
    t.id = tracks.get(t.id);
    for (const c of t.clips) { c.id = uid(); c.link = re(c.link); c.grp = re(c.grp); for (const e of c.fx || []) if (e.type === 'matte' && tracks.has(e.p.track)) e.p.track = tracks.get(e.p.track); }
  }
  return { seq: q, tracks };
}
/** f0〜f1 だけを残して、頭が 0 コマ目に来るように全部ずらす */
export function cropSeq(s, f0, f1) {
  const locks = s.tracks.map((t) => t.lock);
  for (const t of s.tracks) t.lock = false;
  for (const f of [f0, f1]) razor(s, allClips(s).map((c) => c.id), f);
  s.tracks.forEach((t, i) => {
    const l = t.clips.filter((c) => c.f >= f0 && endOf(c) <= f1);
    if (l[0]?.f === f0 && l[0].ti && prevOf(t, l[0])) l[0].ti = null; // 前のクリップからの切りかわりは、相手がいなくなるので外す
    t.clips = l; t.lock = locks[i];
    for (const c of l) c.f -= f0;
  });
  for (const o of [s, ...s.tracks]) for (const [path, keys] of Object.entries(o.k || {})) if (keys.length) o.k[path] = [{ t: 0, v: sample(keys, f0), e: keys.findLast((x) => x.t <= f0)?.e ?? null }, ...keys.filter((x) => x.t > f0).map((x) => ({ ...x, t: x.t - f0 }))];
  s.marks = s.marks.filter((m) => m.f < f1 && m.f + (m.n || 0) >= f0).map((m) => { const a = Math.max(m.f, f0), b = Math.min(m.f + (m.n || 0), f1); return { ...m, f: a - f0, n: Math.max(0, b - a) }; });
  s.in = s.out = null;
  return s;
}
/** 貼りつける。組とグループの番号は振り直す */
export function paste(s, clip, f, { mode = 'over', avoid = false } = {}) {
  const ids = new Map(), fresh = (k) => { if (!k) return null; if (!ids.has(k)) ids.set(k, uid()); return ids.get(k); };
  const k = exact(s.fps) / exact(clip.fps), base = { v: tracksOf(s, 'v').findIndex((t) => t.id === s.tv), a: tracksOf(s, 'a').findIndex((t) => t.id === s.ta), c: 0 };
  const list = clip.list.map(({ type, i, c }) => {
    const o = { ...copyOf(c), id: uid(), link: fresh(c.link), grp: fresh(c.grp), f: f + Math.round(c.f * k), n: Math.max(1, Math.round(c.n * k)) };
    if (k !== 1) scaleKeys(o, k, 0);
    return { c: o, type, i: Math.max(0, base[type]) + i, row: i };
  });
  const plan = []; // 先に置き場所の決まったもの。一緒に貼るものどうしが、同じトラックで重ならないように
  for (const x of list) {
    const t = ensureTrack(s, x.type, x.i), e = endOf(x.c);
    x.t = t.lock || (avoid && (!free(t, x.c.f, e) || taken(plan, t, x.c.f, e))) ? freeTrack(s, x.type, x.c.f, e, x.i, undefined, plan) : t;
    plan.push(x);
  }
  for (const { c } of list) for (const e of c.fx || []) { const up = e.type === 'matte' && list.find((x) => x.type === 'v' && x.row === clip.shapes?.[e.p.track]); if (up) e.p.track = up.t.id; }
  return place(s, list, mode);
}

/** 同じトラック（dv・da 段ずらした所）の f コマ目に、写しを置く。avoid なら、ふさがっているときは空いたトラックへ */
export function duplicate(s, ids, f, { mode = 'over', avoid = false, dv = 0, da = 0 } = {}) {
  const c = copyClips(s, ids), keep = { tv: s.tv, ta: s.ta };
  if (!c) return [];
  for (const [type, key, d] of [['v', 'tv', dv], ['a', 'ta', da]]) { const l = tracksOf(s, type), js = ids.map((id) => find(s, id)).filter((x) => x?.t.type === type).map((x) => l.indexOf(x.t)); if (js.length) s[key] = ensureTrack(s, type, Math.max(0, Math.min(...js) + d)).id; }
  const made = paste(s, c, f, { mode, avoid });
  Object.assign(s, keep);
  return made;
}

export const ATTRS = {
  motion: { name: 'モーション（位置・大きさ・回転）', keys: ['fit', 'back', 'x', 'y', 'uni', 'sx', 'sy', 'rot', 'ax', 'ay', 'flipH', 'flipV', 'crop'] },
  opacity: { name: '不透明度・合成・マスク', keys: ['op', 'blend', 'masks'] },
  fx: { name: 'エフェクト・カラー', keys: ['fx'] },
  move: { name: '出入りの動き', keys: ['ai', 'ao', 'al'] },
  look: { name: '文字・図形の見た目', keys: ['t', 's'] },
  sound: { name: '音量・パン・フェード', keys: ['vol', 'pan', 'fi', 'fo', 'pitch', 'ch'] },
  afx: { name: '音声エフェクト', keys: ['afx'] },
};
/** 見た目や音の設定だけを写す */
export function pasteAttrs(s, src, ids, which) {
  for (const id of ids) {
    const hit = find(s, id);
    if (!hit) continue;
    const { c } = hit;
    for (const w of which) {
      for (const key of ATTRS[w].keys) {
        if (!(key in src) || !(key in c) || (key === 's' && c.kind !== 'shape') || (key === 't' && c.kind !== 'text')) continue;
        for (const path of Object.keys(c.k)) if (path === key || path.startsWith(key + '.')) delete c.k[path];
        c[key] = key === 't' ? { ...structuredClone(src.t), s: c.t.s, emoji: c.t.emoji } : structuredClone(src[key]);
        for (const [path, keys] of Object.entries(src.k)) if (path === key || path.startsWith(key + '.')) c.k[path] = keys.map((x) => ({ ...structuredClone(x), t: x.t - src.z + c.z }));
      }
    }
  }
}

// ---- コマ数の変更 ----------------------------------------------------------

/** 1秒のコマ数を変える。見た目の時間が変わらないように、置き場所・長さ・キーフレームを換算する */
export function changeFps(s, fps) {
  const r = exact(fps) / exact(s.fps), R = (v) => Math.round(v * r);
  if (r === 1) return false;
  const fit = (x) => { for (const keys of Object.values(x.k || {})) { for (const q of keys) q.t = R(q.t); for (let i = keys.length - 1; i > 0; i--) if (keys[i].t <= keys[i - 1].t) keys.splice(i, 1); } };
  fit(s);
  for (const t of s.tracks) {
    for (const c of t.clips) {
      const end = R(c.f + c.n);
      c.f = R(c.f); c.n = Math.max(1, end - c.f); c.z = R(c.z);
      for (const k of ['fi', 'fo']) if (c[k]) c[k] = R(c[k]);
      for (const k of ['ti', 'to', 'ai', 'ao']) if (c[k]) c[k].n = Math.max(1, R(c[k].n));
      fit(c);
    }
    fit(t);
    t.clips.sort((a, b) => a.f - b.f);
    for (let i = t.clips.length - 1; i > 0; i--) { const a = t.clips[i - 1], b = t.clips[i]; if (a.f >= b.f) t.clips.splice(i, 1); else if (endOf(a) > b.f) a.n = b.f - a.f; }
  }
  for (const m of s.marks) { m.f = R(m.f); m.n = R(m.n); }
  if (s.in !== null) s.in = R(s.in);
  if (s.out !== null) s.out = Math.max(R(s.out), (s.in ?? 0) + 1);
  s.fps = fps;
  s.fixed = true;
  return true;
}

// ---- 入れ子 ----------------------------------------------------------------

/** 選んだクリップを新しいシーケンスにまとめ、1つのクリップに置きかえる */
export function nest(p, s, ids, name) {
  const hits = ids.map((id) => find(s, id)).filter((x) => x && !x.t.lock && x.t.type !== 'c');
  if (!hits.length) return null;
  const f0 = Math.min(...hits.map((x) => x.c.f)), f1 = Math.max(...hits.map((x) => endOf(x.c)));
  const inner = createSeq({ name, w: s.w, h: s.h, fps: s.fps, v: 0, a: 0 }), where = {}, moved = new Map();
  for (const type of ['v', 'a']) {
    const used = tracksOf(s, type).filter((t) => hits.some((x) => x.t === t));
    used.forEach((t, i) => { const q = ensureTrack(inner, type, i); moved.set(t.id, q.id); q.clips.push(...hits.filter((x) => x.t === t).map(({ c }) => ({ ...copyOf(c), f: c.f - f0 }))); });
    where[type] = used[0];
  }
  for (const c of allClips(inner)) for (const e of c.fx || []) if (e.type === 'matte' && moved.has(e.p.track)) e.p.track = moved.get(e.p.track);
  if (!tracksOf(inner, 'v').length) addTrack(inner, 'v');
  resort(inner);
  p.seqs.push(inner);
  remove(s, hits.map((x) => x.c.id));
  const k = where.a && where.v ? uid() : null, made = [];
  if (where.v) made.push({ c: newClip('seq', { seq: inner.id, name, f: f0, n: f1 - f0, link: k }), t: where.v });
  if (where.a) made.push({ c: newClip('audio', { seq: inner.id, name, f: f0, n: f1 - f0, link: k }), t: where.a });
  place(s, made, 'over');
  return made.map((x) => x.c.id);
}

// ---- トランジション --------------------------------------------------------

/** クリップの頭にぴったりくっついている、前のクリップ */
export function prevOf(t, c) {
  const i = t.clips.indexOf(c), p = t.clips[i - 1];
  return p && endOf(p) === c.f ? p : null;
}
export function nextOf(t, c) {
  const i = t.clips.indexOf(c), x = t.clips[i + 1];
  return x && x.f === endOf(c) ? x : null;
}
/** トランジションがかかっている範囲。side は 'ti'（頭）か 'to'（後ろ） */
export function transSpan(t, c, side) {
  const x = c[side];
  if (!x) return null;
  if (side === 'to') return nextOf(t, c)?.ti ? null : { a: c, b: null, f0: endOf(c) - Math.min(x.n, c.n), f1: endOf(c), x };
  const a = prevOf(t, c), pre = a ? Math.min(Math.round(x.n * (x.al ?? 0.5)), a.n) : 0, post = Math.min(a ? x.n - Math.round(x.n * (x.al ?? 0.5)) : x.n, c.n);
  return pre + post > 0 ? { a, b: c, f0: c.f - pre, f1: c.f + post, x } : null;
}
/** トランジションをつける・変える・外す（x が null） */
export function setTrans(s, id, side, x) {
  const hit = find(s, id);
  if (!hit || hit.t.type === 'c') return false;
  const { c, t } = hit;
  // 後ろの端につけるとき、隣がくっついていれば、その頭につける（同じ切れ目を2つの場所で持たない）
  if (side === 'to') { const next = nextOf(t, c); if (next) { next.ti = x && { al: 0.5, p: {}, ...x }; c.to = null; return next.id; } c.to = x && { p: {}, ...x }; return id; }
  c.ti = x && { al: 0.5, p: {}, ...x };
  const prev = prevOf(t, c);
  if (prev && x) prev.to = null;
  return id;
}

/** 途中を切って詰めた切れ目（コマの位置の一覧）に、モーフをつける。短いクリップでは、前後どうしがぶつからない長さにする */
export function morphs(s, tracks, at, n) {
  for (const t of tracksOf(s, 'v')) if (tracks.has(t.id) && !t.lock) for (const f of at) {
    const c = t.clips.find((x) => x.f === f), a = c && prevOf(t, c), m = a && Math.min(n, a.n - (a.n % 2), c.n - (c.n % 2));
    if (m >= 4 && a.media === c.media && a.seq === c.seq && ['video', 'seq'].includes(c.kind) && !c.ti) setTrans(s, c.id, 'ti', { type: 'morph', n: m, al: 0.5 });
  }
}

// ---- 検査（テストと、読み込んだデータの手当て） --------------------------------

/** おかしなところを文章で返す。問題がなければ空 */
export function problems(s, env) {
  const bad = [], ids = new Set();
  for (const t of s.tracks) {
    let end = 0;
    for (const c of t.clips) {
      if (ids.has(c.id)) bad.push(`idが重複 ${c.id}`);
      ids.add(c.id);
      if (!Number.isInteger(c.f) || !Number.isInteger(c.n) || !Number.isInteger(c.z)) bad.push(`整数でない ${t.name} ${c.f} ${c.n} ${c.z}`);
      if (c.n < 1) bad.push(`長さ ${t.name} ${c.n}`);
      if (c.f < end) bad.push(`重なり ${t.name} ${c.f} < ${end}`);
      if (typeOf(c.kind) !== t.type) bad.push(`種類 ${t.name} ${c.kind}`);
      end = endOf(c);
      if (env && isLimited(c)) {
        const b = srcAt(c, c.n / exact(s.fps)), lo = Math.min(c.in, b), hi = Math.max(c.in, b), slack = (1.5 / exact(s.fps)) * Math.max(1, c.speed);
        if (lo < -slack || hi > env.dur(c) + slack) bad.push(`素材の範囲 ${t.name} ${lo.toFixed(3)}〜${hi.toFixed(3)} / ${env.dur(c)}`);
      }
    }
  }
  return bad;
}
export { lengthOf };
