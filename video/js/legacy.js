// 前の版（1列の動画に部品を重ねるしくみ）で作った編集データを、いまの形に直す

import { fxDefaults } from './fx.js';
import { lookOf } from './grade.js';
import { createProject, newClip, newTrack, TEXT } from './model.js';
import { exact } from './time.js';
import { clamp, uid } from './util.js';

const dB = (v) => (v <= 0.0001 ? -60 : Math.round(Math.max(-60, 20 * Math.log10(v)) * 10) / 10);
const TRANS = { dissolve: 'dissolve', black: 'black', white: 'white', slide: 'push', cover: 'cover', wipe: 'wipe', iris: 'iris', zoom: 'zoom', bite: 'bite' };

export function isLegacy(p) { return !p.v || p.v < 2 || Array.isArray(p.clips); }

/** info(id) … 素材の { name, w, h, duration, hasAudio, kind }（わからなければ null） */
export function upgrade(old, info = () => null) {
  const fps = old.fps || 30, F = exact(fps), n = (sec) => Math.max(1, Math.round(sec * F)), at = (sec) => Math.max(0, Math.round(sec * F));
  const p = createProject({ w: old.w || 1920, h: old.h || 1080, fps, v: 1, a: 1 }), s = p.seqs[0];
  Object.assign(p, { id: old.id, name: old.name || '', createdAt: old.createdAt || Date.now(), updatedAt: old.updatedAt || Date.now() });
  s.name = old.name || 'シーケンス 1';
  s.bg = old.bg || '#000000';
  const clips = old.clips || [];

  const grade = (o) => {
    const q = {}, a = o.adj || {}, look = o.filter && o.filter !== 'none' ? lookOf(o.filter) : null;
    if (look) { const k = o.famt ?? 1; Object.assign(q, { look: look.id, lookA: Math.round(k * 100) }); for (const [x, v] of Object.entries(look.extra || {})) q[x] = Math.round((x === 'va' ? -Math.abs(v) : v) * k); }
    const set = (k, v) => { if (Math.abs(v) > 0.001) q[k] = Math.round(v * 100) / 100; };
    if (a.bri) set('exp', a.bri * 1.3);
    if (a.con) set('con', a.con * 100);
    if (a.sat) set('sat', 100 + a.sat * 100);
    if (a.temp) set('temp', a.temp * 100);
    if (a.shad) set('sh', a.shad * 100);
    if (a.sharp) set('sharp', a.sharp * 100);
    if (a.vig) q.va = clamp((q.va || 0) - Math.round(a.vig * 100), -100, 100);
    return Object.keys(q).length ? [{ id: uid(), type: 'color', on: true, p: { ...fxDefaults('color'), ...q } }] : [];
  };
  const mapAnim = (c, o) => {
    const t = (sec) => Math.min(c.n, n(sec));
    if (o.animIn && o.animIn !== 'none') c.ai = o.animIn === 'type' ? { type: 'type', n: Math.min(c.n, n(Math.max(0.5, [...(o.text || '')].length * 0.06))) } : { type: o.animIn === 'slide' ? 'left' : o.animIn, n: t(0.4) };
    if (o.animOut && o.animOut !== 'none') c.ao = { type: o.animOut === 'slide' ? 'right' : o.animOut, n: t(0.4) };
  };

  // ---- メインの列 ----
  const loud = clips.map((c) => c.kind === 'video' && info(c.media)?.hasAudio !== false);
  const len = clips.map((c) => n((c.out - c.in) / (c.speed || 1)));
  const lap = clips.map((c, i) => (i < clips.length - 1 && c.trans && c.trans.type && c.trans.type !== 'none' ? Math.min(Math.round(c.trans.dur * F), len[i] >> 1, len[i + 1] >> 1) : 0));
  let f = 0;
  clips.forEach((c, i) => {
    const size = info(c.media), still = c.kind === 'image' || c.kind === 'color', before = i ? lap[i - 1] : 0, head = before - (before >> 1), tail = lap[i] >> 1;
    const m = Math.max(1, len[i] - head - tail), start = f + head, sp = c.speed || 1;
    f += len[i] - lap[i];
    const o = {
      f: start, n: m, name: c.name || '', fit: c.fit === 'blur' ? 'contain' : c.fit || 'contain', back: c.fit === 'blur' ? 'blur' : '',
      x: c.x || 0, y: c.y || 0, sx: (c.scale ?? 1) * 100, rot: c.rot || 0, flipH: !!c.flipH, flipV: !!c.flipV, fx: grade(c), ...(still ? {} : { in: (c.in || 0) + (head / F) * sp, speed: sp }),
    };
    const v = c.kind === 'color' ? newClip('color', { ...o, color: c.color || '#000000' }) : newClip(still ? 'image' : 'video', { ...o, media: c.media });
    if (c.move && c.move !== 'none') {
      const a = { t: 0, e: null }, z = { t: m, e: null }, k = v.sx;
      if (c.move === 'in') v.k.sx = [{ ...a, v: k }, { ...z, v: k * 1.18 }]; else if (c.move === 'out') v.k.sx = [{ ...a, v: k * 1.18 }, { ...z, v: k }];
      else { const d = (c.move === 'left' ? 1 : -1) * 0.075; v.sx = k * 1.16; v.k.x = [{ ...a, v: v.x + d }, { ...z, v: v.x - d }]; }
    }
    if (before && TRANS[clips[i - 1].trans.type]) v.ti = { type: TRANS[clips[i - 1].trans.type], n: before, al: 0.5, p: {} };
    s.tracks[0].clips.push(v);
    if (loud[i]) {
      v.link = uid();
      // 隣に音があれば、切れ目で入れかわるように。なければ、重なっていた分まで鳴らして消えていくように
      const join = before && loud[i - 1], a0 = before && !join ? head : 0, z0 = lap[i] && !loud[i + 1] ? tail : 0;
      const a = newClip('audio', { media: c.media, name: v.name, f: start - a0, n: m + a0 + z0, link: v.link, in: v.in - (a0 / F) * sp, speed: sp, pitch: c.pitch !== false, vol: dB(c.mute ? 0 : c.vol ?? 1), off: !!c.mute, fi: Math.max(at(c.fadeIn || 0), a0 && before), fo: Math.max(at(c.fadeOut || 0), z0 && lap[i]) });
      if (join) a.ti = { type: 'power', n: before, al: 0.5 };
      s.tracks[1].clips.push(a);
    }
  });

  // ---- 重ねた部品 ----
  const lanes = [...new Set((old.items || []).map((x) => x.lane || 0))].sort((a, b) => a - b);
  for (const lane of lanes) {
    const t = newTrack('v', `V${s.tracks.filter((x) => x.type === 'v').length + 1}`);
    s.tracks.splice(s.tracks.filter((x) => x.type === 'v').length, 0, t);
    for (const o of old.items.filter((x) => (x.lane || 0) === lane).sort((a, b) => a.start - b.start)) {
      const last = t.clips.at(-1), f0 = Math.max(at(o.start), last ? last.f + last.n : 0), sp = o.speed || 1, m = Math.max(1, at(o.start) + n((o.out - o.in) / sp) - f0);
      const pos = { f: f0, n: m, x: (o.x ?? 0.5) - 0.5, y: (o.y ?? 0.5) - 0.5, rot: o.rot || 0, op: Math.round((o.opacity ?? 1) * 100) };
      let c;
      if (o.kind === 'text') {
        c = newClip('text', { ...pos, name: o.text || '', sx: (o.scale ?? 1) * 100, t: { ...TEXT, s: o.text || '', emoji: !!o.emoji, font: o.font || 'gothic', size: o.size ?? 8, color: o.color || '#ffffff', align: o.align || 'center', l1: o.line1 || '#000000', l1w: o.line1w || 0, l2: o.line2 || '#ffffff', l2w: o.line2w || 0, sh: Math.round((o.shadow || 0) * 85), bg: o.bg || '', bgo: Math.round((o.bgA ?? 0.85) * 100), bgr: Math.round((o.bgR ?? 0.2) * 100) } });
      } else if (o.kind === 'mosaic') {
        const size = Math.round(14 + 78 * (o.amount ?? 0.5)), type = o.style === 'blur' ? { type: 'blur', p: { r: size } } : o.style === 'fill' ? { type: 'tint', p: { c1: o.color || '#000000', c2: o.color || '#000000', amt: 100 } } : { type: 'mosaic', p: { size } };
        c = newClip('adjust', { f: f0, n: m, name: 'モザイク', op: pos.op, fx: [{ id: uid(), on: true, type: type.type, p: { ...fxDefaults(type.type), ...type.p } }], masks: [{ id: uid(), name: 'マスク 1', shape: o.shape === 'circle' ? 'ellipse' : 'rect', x: o.x ?? 0.5, y: o.y ?? 0.5, w: o.w ?? 0.3, h: o.h ?? 0.3, rot: o.rot || 0, r: 0, f: 2, ex: 0, op: 100, inv: false, mode: 'add' }] });
      } else {
        const size = info(o.media), still = o.kind === 'image', round = o.shape === 'round' ? 24 : 0;
        c = newClip(still ? 'image' : 'video', { ...pos, media: o.media, name: o.name || '', sx: (o.scale ?? 0.4) * 100, fx: grade(o), ...(still ? {} : { in: o.in || 0, speed: sp }), flipH: !!o.flipH });
        if (round) c.fx.push({ id: uid(), type: 'round', on: true, p: { r: round } });
        if (o.shape === 'circle') { const k = size ? Math.min(size.w, size.h) : 1; c.masks.push({ id: uid(), name: 'マスク 1', shape: 'ellipse', x: 0.5, y: 0.5, w: size ? k / size.w : 1, h: size ? k / size.h : 1, rot: 0, r: 0, f: 0, ex: 0, op: 100, inv: false, mode: 'add' }); }
        if (o.edgeW) c.fx.push({ id: uid(), type: 'outline', on: true, p: { ...fxDefaults('outline'), c: o.edge || '#ffffff', w: Math.round(((o.edgeW * 10.8) / (c.sx / 100)) * 10) / 10 } });
        if (!still && size?.hasAudio && (o.vol ?? 1) > 0 && !o.mute) { c.link = uid(); late.push(newClip('audio', { media: o.media, name: c.name, f: f0, n: m, in: c.in, speed: sp, link: c.link, vol: dB(o.vol ?? 1) })); }
      }
      mapAnim(c, o);
      t.clips.push(c);
    }
  }
  return finish(s, p, old, { n, at, late: late.splice(0), info });
}
const late = [];

/** 音楽や重ねた動画の音を、空いている音声トラックへ置く */
function finish(s, p, old, { n, at, late: extra, info }) {
  const sounds = [...(old.audio || []).map((o) => newClip('audio', { media: o.media, name: o.name || '', f: at(o.start), n: n((o.out - o.in) / (o.speed || 1)), in: o.in || 0, speed: o.speed || 1, pitch: o.pitch !== false, vol: dB(o.mute ? 0 : o.vol ?? 1), off: !!o.mute, fi: at(o.fadeIn || 0), fo: at(o.fadeOut || 0) })), ...extra].sort((a, b) => a.f - b.f);
  for (const c of sounds) {
    let t = s.tracks.filter((x) => x.type === 'a').slice(1).find((x) => x.clips.every((q) => q.f + q.n <= c.f || c.f + c.n <= q.f));
    if (!t) { t = newTrack('a', `A${s.tracks.filter((x) => x.type === 'a').length + 1}`); s.tracks.push(t); }
    t.clips.push(c);
  }
  while (s.tracks.filter((x) => x.type === 'v').length < 3) s.tracks.splice(s.tracks.filter((x) => x.type === 'v').length, 0, newTrack('v', `V${s.tracks.filter((x) => x.type === 'v').length + 1}`));
  while (s.tracks.filter((x) => x.type === 'a').length < 3) s.tracks.push(newTrack('a', `A${s.tracks.filter((x) => x.type === 'a').length + 1}`));
  s.tv = s.tracks.find((t) => t.type === 'v').id;
  s.ta = s.tracks.find((t) => t.type === 'a').id;
  const used = new Set(s.tracks.flatMap((t) => t.clips.map((c) => c.media)).filter(Boolean));
  // 前の版では、クリップにも素材にも名前を付けていなかった
  for (const t of s.tracks) for (const c of t.clips) if (c.media && !c.name) c.name = info(c.media)?.name?.replace(/\.[^.]+$/, '') || '';
  p.assets = [...used].map((media, i) => ({ id: uid(), media, name: info(media)?.name || '見つからない素材', bin: null, label: '', note: '', at: p.createdAt + i }));
  return p;
}
