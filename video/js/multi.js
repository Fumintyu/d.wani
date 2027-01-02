// 何台ものカメラで同時に撮った映像を、切りかえながら編集するためのデータの扱い。画面には触らない。
//
//  カメラの束（seq.multi） … カメラ1台を映像トラック1本にして、同じ時刻がそろうように並べたシーケンス
//  タイムラインに置いた束  … kind 'seq' のクリップ。cam に、いま映すカメラ（中の映像トラックの id）が入っている
//  束の音                  … kind 'audio' のクリップ。映像と一緒に切りかえるときだけ、cam に中の音声トラックの id が入る

import { camOf, createSeq, isVisual, lengthOf, newClip, newTrack, seqOf, SND, srcAt, VIS } from './model.js';
import { allClips, changeFps, endOf, find, order, razor, tracksOf, withLinked } from './ops.js';
import { gather, innerFrame, innerPath } from './scene.js';
import { exact } from './time.js';
import { clamp, uid } from './util.js';

const dB = (a, b) => (a <= -60 || b <= -60 ? -60 : clamp(a + b, -60, 12));

/** カメラ vt の音が入っている音声トラック（組になっているクリップがいちばん多いもの） */
export function soundOf(q, vt) {
  const links = new Set(vt.clips.map((c) => c.link).filter(Boolean));
  let best = null, top = 0;
  for (const t of q.tracks) if (t.type === 'a') { const n = t.clips.filter((c) => c.link && links.has(c.link)).length; if (n > top) { top = n; best = t; } }
  return best;
}
/** 束の中のカメラ。[{ id, name, no, t, a }]（a はそのカメラの音声トラックか null） */
export const camsOf = (q) => (q ? tracksOf(q, 'v').filter((t) => t.clips.length).map((t, i) => ({ id: t.id, name: t.name, no: i + 1, t, a: soundOf(q, t) })) : []);

/** f コマ目で切りかえの相手になるクリップ（いちばん手前で、ロックされていないもの）。{ c, t, q } か null */
export function camAt(p, s, f) {
  for (const t of tracksOf(s, 'v').reverse()) {
    if (t.off || t.lock) continue;
    const c = t.clips.find((x) => x.kind === 'seq' && x.cam && x.f <= f && f < endOf(x) && !x.off), q = c && seqOf(p, c.seq);
    if (q) return { c, t, q };
  }
  return null;
}

/** 再生位置の束の、全部のカメラに要る素材を挙げる（一覧で見くらべるため）。add は gather と同じ */
export function gatherCams(p, s, f, add) { const hit = camAt(p, s, f); if (hit) for (const x of camsOf(hit.q)) gather(p, hit.q, innerFrame(hit.c, s, f, hit.q), add, innerPath(s, hit.c, ''), x.id); }

/** 束のクリップと組になっている音を、いま映しているカメラの音に合わせる（音も一緒に切りかえる設定のとき） */
function follow(p, s, ids) {
  for (const id of ids) {
    const c = find(s, id)?.c;
    if (c?.kind !== 'audio' || !c.seq) continue;
    const q = seqOf(p, c.seq), v = q?.follow && c.link ? allClips(s).find((x) => x.kind === 'seq' && x.link === c.link && x.seq === c.seq && x.cam) : null, a = v && camsOf(q).find((x) => x.id === camOf(q, v))?.a;
    if (a) c.cam = a.id; else delete c.cam;
  }
}

/** f コマ目のカメラを id に替える。cut … そこで切って、後ろ側だけを替える。替えた映像クリップの id を返す */
export function switchCam(p, s, f, id, cut = false) {
  const hit = camAt(p, s, f);
  if (!hit || camOf(hit.q, hit.c) === id || !camsOf(hit.q).some((x) => x.id === id)) return null;
  let ids = withLinked(s, [hit.c.id]).filter((x) => find(s, x).c.seq === hit.c.seq);
  if (cut && hit.c.f < f) ids = razor(s, ids, f);
  const v = ids.map((x) => find(s, x).c).find((x) => x.kind === 'seq' && x.cam);
  v.cam = id;
  follow(p, s, ids);
  return v.id;
}

/** ids のうち、カメラの束のクリップが映すカメラを id に替える */
export function setCam(p, s, ids, id) {
  for (const x of ids) { const c = find(s, x)?.c; if (c?.kind === 'seq' && c.cam && seqOf(p, c.seq)?.tracks.some((t) => t.id === id)) { c.cam = id; follow(p, s, withLinked(s, [x])); } }
}

/** いま鳴らしているのは。'follow'（映像と一緒に切りかわる）・'all'（全部まぜる）・音声トラックの id */
export function soundNow(q) {
  if (q.follow) return 'follow';
  const l = tracksOf(q, 'a').filter((t) => t.clips.length && !t.off);
  return l.length === 1 ? l[0].id : 'all';
}
export function setSound(p, q, how) {
  q.follow = how === 'follow';
  for (const t of tracksOf(q, 'a')) t.off = how !== 'follow' && how !== 'all' && t.id !== how;
  for (const s of p.seqs) follow(p, s, allClips(s).filter((c) => c.kind === 'audio' && c.seq === q.id).map((c) => c.id));
}

/** シーケンスを、カメラの束として使うようにする（やめる）。置いてあるクリップも合わせる */
export function setMulti(p, q, on) {
  q.multi = on;
  if (!on) q.follow = false;
  const first = camsOf(q)[0]?.id || '';
  for (const s of p.seqs) for (const c of allClips(s)) if (c.seq === q.id) { if (c.kind === 'seq') c.cam = on ? c.cam || first : ''; else if (!on) delete c.cam; }
}

/**
 * カメラの束を作ってプロジェクトに足す。
 * list … [{ name, clips（f は束の頭からのコマ数。kind は video と audio） }]、sound … setSound と同じ。数字なら何台目の音か
 */
export function bundle(p, { name, w, h, fps, list, sound = 0, bin = null }) {
  const q = createSeq({ name, w, h, fps, v: 0, a: 0 }), snd = [];
  for (const x of list) {
    const links = new Map(), v = x.clips.filter(isVisual), a = x.clips.filter((c) => c.kind === 'audio');
    for (const c of x.clips) { c.id = uid(); if (c.link) { if (!links.has(c.link)) links.set(c.link, uid()); c.link = links.get(c.link); } }
    if (v.length) { const t = newTrack('v', x.name); t.clips = v; order(t); q.tracks.push(t); }
    let at = null;
    if (a.length) { at = newTrack('a', x.name); at.clips = a; order(at); q.tracks.push(at); }
    snd.push(at);
  }
  q.tracks.sort((a, b) => (a.type === b.type ? 0 : a.type === 'v' ? -1 : 1));
  q.tv = tracksOf(q, 'v')[0]?.id || null; q.ta = tracksOf(q, 'a')[0]?.id || null;
  Object.assign(q, { multi: true, fixed: true, bin });
  p.seqs.push(q);
  setSound(p, q, typeof sound === 'number' ? snd[sound]?.id || snd.find(Boolean)?.id || 'all' : sound);
  return q;
}
/** 束を置くためのクリップ（映像と音の組）。f と n はコマ数、from は束の中の秒 */
export function camClips(p, q, { f = 0, n, from = 0, cam = null, name = q.name }) {
  const cams = camsOf(q), one = cams.find((x) => x.id === cam) || cams[0], same = { seq: q.id, name, label: q.label || '', f, n, in: from, link: uid() }, l = [newClip('seq', { ...same, cam: one?.id || '' })];
  if (tracksOf(q, 'a').some((t) => t.clips.length)) l.push(newClip('audio', { ...same, ...(q.follow && one?.a && { cam: one.a.id }) })); else l[0].link = null;
  return l;
}

// ---- ばらす ----------------------------------------------------------------

const json = (v) => JSON.stringify(v ?? null);
/** 位置・効果などを何も変えていないか */
const plain = (c, base) => !Object.keys(c.k || {}).length && Object.keys(base).every((k) => ['ti', 'to'].includes(k) || json(c[k]) === json(base[k]));

/** 束の中のトラック t の、外側のクリップ c が使っている範囲を、外側に置けるクリップにする。まとめられない所があれば null */
function pieces(s, q, t, c, base) {
  const fps = exact(s.fps), out = [], mine = plain(c, base), e = c.f + c.n;
  for (const k of t.clips) {
    const r = (x) => c.f + Math.round(x - c.in * fps + 1e-6), a = r(k.f), b = r(endOf(k)), f0 = Math.max(c.f, a), f1 = Math.min(e, b);
    if (k.off || f1 <= f0) continue;
    if (!mine && !plain(k, base)) return null;
    const u = Math.max(0, c.in + (f0 - c.f - k.f) / fps), x = { ...structuredClone(k), id: uid(), f: f0, n: f1 - f0, link: null, grp: null, off: c.off };
    if ('in' in k) x.in = k.speed ? srcAt(k, u) : k.in;
    x.z = k.z + Math.round(u * fps);
    if (!mine) { for (const p of Object.keys(base)) x[p] = structuredClone(c[p]); x.k = structuredClone(c.k); x.z = c.z + (f0 - c.f); }
    // 切りかえの効果・出入りの動き・フェードは、その端が残っているときだけ
    if (a < f0) { x.ti = null; if (mine) { if ('ai' in x) x.ai = null; if ('fi' in x) x.fi = 0; } }
    if (b > f1) { x.to = null; if (mine) { if ('ao' in x) x.ao = null; if ('fo' in x) x.fo = 0; } }
    if (f0 === c.f) { if (c.ti) x.ti = structuredClone(c.ti); } else if (!mine && 'ai' in x) x.ai = null;
    if (f1 === e) { if (c.to) x.to = structuredClone(c.to); } else if (!mine && 'ao' in x) x.ao = null;
    out.push(x);
  }
  return out;
}

/** 束のクリップを、中の素材そのもののクリップに置きかえる。{ ids, left }（left は置きかえられなかった数） */
export function flatten(p, s, ids) {
  const made = [], pairs = new Map();
  let left = 0;
  for (const id of withLinked(s, ids)) {
    const hit = find(s, id), c = hit?.c, src = c?.seq && seqOf(p, c.seq);
    if (!src?.multi || hit.t.lock || !['seq', 'audio'].includes(c.kind)) continue;
    let q = src, parts = null, t;
    if (c.speed === 1 && !c.rev && !c.ramp?.length) {
      if (q.fps !== s.fps) { q = structuredClone(src); changeFps(q, s.fps); }
      if (c.kind === 'seq') { t = q.tracks.find((x) => x.id === camOf(q, c)); parts = t && !t.clips.some((k) => k.fx?.some((e) => e.type === 'matte')) ? pieces(s, q, t, c, VIS) : null; }
      else {
        const live = c.cam ? q.tracks.filter((x) => x.id === c.cam) : tracksOf(q, 'a').filter((x) => x.clips.length && !x.off);
        if (live.length === 1 && q.vol === 0 && !q.afx?.length) { [t] = live; parts = pieces(s, q, t, { ...c, vol: 0, pan: 0, k: {}, afx: [], fi: 0, fo: 0 }, SND); }
        for (const x of parts || []) { // 音量・左右・効果は、中と外とトラックの分を合わせる
          const k = c.k?.vol, zero = c.z + (x.f - c.f);
          if (k?.length && !x.k.vol) { x.k.vol = k.map((v) => ({ ...v, t: v.t - zero + x.z, v: dB(v.v, dB(x.vol, t.vol)) })); x.vol = dB(x.vol, dB(c.vol, t.vol)); } else { const g = dB(c.vol, t.vol); x.vol = dB(x.vol, g); for (const v of x.k.vol || []) v.v = dB(v.v, g); }
          x.pan = clamp(x.pan + c.pan + t.pan, -100, 100); x.afx = [...x.afx, ...structuredClone(t.afx || []), ...structuredClone(c.afx)].map((a) => ({ ...a, id: uid() }));
          if (x.f === c.f) x.fi = Math.max(x.fi, c.fi); if (endOf(x) === endOf(c)) x.fo = Math.max(x.fo, c.fo);
        }
      }
    }
    if (!parts) { left++; continue; }
    hit.t.clips.splice(hit.t.clips.indexOf(c), 1, ...parts);
    order(hit.t);
    for (const x of parts) { made.push(x.id); if (c.link) { const key = `${c.link}:${x.f}:${x.n}`; pairs.set(key, [...(pairs.get(key) || []), x]); } }
  }
  for (const l of pairs.values()) if (l.length > 1) { const link = uid(); for (const x of l) x.link = link; }
  return { ids: made, left };
}

/** 束の長さ（秒） */
export const secondsOf = (q) => lengthOf(q) / exact(q.fps);
export const isCam = (c) => c?.kind === 'seq' && !!c.cam;
