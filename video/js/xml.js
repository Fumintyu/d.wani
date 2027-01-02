// ほかの編集ソフト（Premiere Pro・DaVinci Resolve・Final Cut Pro 7）で開ける XML を作る。
// カットの位置・長さ・速さ・音量・不透明度・大きさ・クロスディゾルブ・マーカーが引きつがれる。

import { valueAt } from './anim.js';
import { lengthOf } from './model.js';
import { flatten } from './multi.js';
import * as O from './ops.js';
import { exact } from './time.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
/** 入れ子の配列から XML を書く：['名前', { 属性 }（なくてもよい）, 中身…]。中身は、文字か、同じ形の配列 */
function xml([tag, ...rest], d = 0) {
  const pad = '  '.repeat(d), attr = rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]) ? rest.shift() : {}, kids = rest.filter((k) => k !== null && k !== undefined && k !== false), head = `<${tag}${Object.entries(attr).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}`;
  if (!kids.length) return `${pad}${head}/>`;
  if (!Array.isArray(kids[0])) return `${pad}${head}>${esc(kids.join(''))}</${tag}>`;
  return `${pad}${head}>\n${kids.map((k) => xml(k, d + 1)).join('\n')}\n${pad}</${tag}>`;
}
const yes = (v) => (v ? 'TRUE' : 'FALSE');
const rate = (fps) => { const whole = Math.round(exact(fps)); return ['rate', ['timebase', whole], ['ntsc', yes(Math.abs(exact(fps) - whole) > 0.001)]]; };
const param = (id, name, v, min, max) => ['parameter', ['parameterid', id], ['name', name], min !== undefined && ['valuemin', min], max !== undefined && ['valuemax', max], Array.isArray(v) ? ['value', ['horiz', v[0]], ['vert', v[1]]] : ['value', v]];
const effect = (name, id, type, media, ...params) => ['filter', ['effect', ['name', name], ['effectid', id], ['effectcategory', type], ['effecttype', type], ['mediatype', media], ...params]];
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** シーケンスを XML にする。{ text, skipped: 引きつげなかったものの名前 } を返す */
export function toXml(A) {
  // カメラの束は、選んだカメラの素材に置きかえてから書く（作品のほうは変えない）
  const { store } = A, p = structuredClone(A.p), s = p.seqs.find((q) => q.id === p.cur), cams = s.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'seq' && c.cam), left = cams.length ? flatten(p, s, cams.map((c) => c.id)).left : 0;
  const seen = new Map(), skipped = new Set(), ids = new Map(), F = exact(s.fps);
  const clipId = (c) => { if (!ids.has(c.id)) ids.set(c.id, `clipitem-${ids.size + 1}`); return ids.get(c.id); };
  const fileOf = (m) => {
    if (seen.has(m.id)) return ['file', { id: seen.get(m.id) }];
    const id = `file-${seen.size + 1}`, still = m.kind === 'image', n = still ? Math.round(F * 3600) : Math.round(m.duration * F);
    seen.set(m.id, id);
    return ['file', { id }, ['name', m.name], ['pathurl', `file://localhost/${encodeURIComponent(m.name)}`], rate(s.fps), ['duration', n], ['timecode', rate(s.fps), ['string', '00:00:00:00'], ['frame', 0], ['displayformat', 'NDF']],
      ['media', m.kind !== 'audio' && ['video', ['duration', n], ['samplecharacteristics', rate(s.fps), ['width', m.w], ['height', m.h], ['anamorphic', 'FALSE'], ['pixelaspectratio', 'square'], ['fielddominance', 'none']]], m.hasAudio && ['audio', ['samplecharacteristics', ['depth', 16], ['samplerate', 48000]], ['channelcount', 2]]]];
  };
  const usable = (c) => c.media && store.media(c.media), tracks = { v: s.tracks.filter((t) => t.type === 'v'), a: s.tracks.filter((t) => t.type === 'a') }, places = new Map();
  for (const k of ['v', 'a']) tracks[k].forEach((t, ti) => { let i = 0; for (const c of t.clips) { if (usable(c)) places.set(c.id, { t: ti + 1, i: ++i, k }); else skipped.add({ text: '文字', shape: '図形', color: '色の画面', adjust: '調整レイヤー', seq: left && c.cam ? 'カメラの束（速さや効果を変えたもの）' : 'ネスト' }[c.kind] || '見つからない素材'); } });
  const item = (c, t) => {
    const m = store.media(c.media), sound = c.kind === 'audio', v = c.speed || 1, from = Math.round((c.rev ? m.duration - c.in : c.in) * F / v), f = (path) => valueAt(c, path, c.z), pals = s.tracks.flatMap((x) => x.clips).filter((x) => x.id === c.id || (c.link && x.link === c.link)).filter((x) => places.has(x.id)), out = [];
    if (c.ramp) skipped.add('速度カーブ（平均の速さになります）');
    if (Object.keys(c.k || {}).length) skipped.add('キーフレーム（最初の値になります）');
    if (!sound) {
      const box = c.fit === 'cover' ? Math.max(s.w / m.w, s.h / m.h) : c.fit === 'none' ? 1 : Math.min(s.w / m.w, s.h / m.h);
      if ((c.fx || []).some((e) => e.on)) skipped.add('エフェクトとカラー');
      if (c.masks?.length) skipped.add('マスク');
      if (c.ti || c.to) { const odd = [c.ti, c.to].some((x) => x && x.type !== 'dissolve'); if (odd) skipped.add('クロスディゾルブ以外のトランジション（ディゾルブになります）'); }
      out.push(effect('Basic Motion', 'basic', 'motion', 'video', param('scale', 'Scale', r4(box * f('sx')), 0, 1000), param('rotation', 'Rotation', r4(f('rot')), -8640, 8640), param('center', 'Center', [r4((f('x') * s.w) / m.w), r4((f('y') * s.h) / m.h)]), param('centerOffset', 'Anchor Point', [r4(c.ax || 0), r4(c.ay || 0)])));
      if (f('op') !== 100) out.push(effect('Opacity', 'opacity', 'motion', 'video', param('opacity', 'opacity', r4(f('op')), 0, 100)));
    } else { if ((c.afx || []).some((e) => e.on)) skipped.add('音声エフェクト'); out.push(effect('Audio Levels', 'audiolevels', 'audiolevels', 'audio', param('level', 'Level', r4(Math.min(3.98107, 10 ** (f('vol') / 20))), 0, 3.98109))); }
    if (Math.abs(v - 1) > 1e-3 || c.rev) out.push(effect('Time Remap', 'timeremap', 'motion', sound ? 'audio' : 'video', param('variablespeed', 'variablespeed', 0, 0, 1), param('speed', 'speed', r4(v * 100 * (c.rev ? -1 : 1)), -100000, 100000), param('reverse', 'reverse', yes(c.rev)), param('frameblending', 'frameblending', 'FALSE')));
    return ['clipitem', { id: clipId(c) }, ['name', c.name || m.name], ['enabled', yes(!c.off && !t.off)], ['duration', m.kind === 'image' ? Math.round(F * 3600) : Math.round((m.duration * F) / v)], rate(s.fps), ['start', c.f], ['end', O.endOf(c)], ['in', m.kind === 'image' ? 0 : from], ['out', (m.kind === 'image' ? 0 : from) + c.n], fileOf(m),
      sound && ['sourcetrack', ['mediatype', 'audio'], ['trackindex', 1]], ...out, ...(pals.length > 1 ? pals.map((x) => { const q = places.get(x.id); return ['link', ['linkclipref', clipId(x)], ['mediatype', q.k === 'v' ? 'video' : 'audio'], ['trackindex', q.t], ['clipindex', q.i]]; }) : [])];
  };
  const fade = (q, side, sound) => { const al = q.a && q.b ? (q.x.al <= 0.25 ? 'start' : q.x.al >= 0.75 ? 'end' : 'center') : side === 'ti' ? 'start-black' : 'end-black'; return ['transitionitem', ['start', q.f0], ['end', q.f1], ['alignment', al], rate(s.fps), ['effect', ['name', sound ? 'Cross Fade (+3dB)' : 'Cross Dissolve'], ['effectid', sound ? 'KGAudioTransCrossFade3dB' : 'Cross Dissolve'], ['effectcategory', 'Dissolve'], ['effecttype', 'transition'], ['mediatype', sound ? 'audio' : 'video'], ['wipecode', 0], ['wipeaccuracy', 100], ['startratio', 0], ['endratio', 1], ['reverse', 'FALSE']]]; };
  const track = (t) => {
    const out = [], sound = t.type === 'a';
    for (const c of t.clips.filter(usable)) { const a = O.transSpan(t, c, 'ti'), b = O.transSpan(t, c, 'to'); if (a) out.push(fade(a, 'ti', sound)); out.push(item(c, t)); if (b) out.push(fade(b, 'to', sound)); }
    return ['track', ...out, ['enabled', yes(!t.off)], ['locked', yes(t.lock)]];
  };
  if (s.vol || s.k || s.afx.length || s.tracks.some((t) => t.type === 'a' && t.clips.length && (t.vol || t.pan || t.afx.length || t.k))) skipped.add('ミキサーの設定（トラックと全体の音量・左右・エフェクト）');
  if (s.tracks.some((t) => t.type === 'c' && t.clips.length)) skipped.add('字幕（「字幕ファイルを書き出す」で SRT にできます）');
  const body = ['xmeml', { version: 4 }, ['sequence', { id: 'sequence-1' }, ['name', p.name || s.name], ['duration', lengthOf(s)], rate(s.fps), s.in !== null && ['in', s.in], s.out !== null && ['out', s.out], ['timecode', rate(s.fps), ['string', '00:00:00:00'], ['frame', 0], ['displayformat', 'NDF']],
    ['media', ['video', ['format', ['samplecharacteristics', rate(s.fps), ['width', s.w], ['height', s.h], ['anamorphic', 'FALSE'], ['pixelaspectratio', 'square'], ['fielddominance', 'none']]], ...tracks.v.map(track)], ['audio', ['numOutputChannels', 2], ['format', ['samplecharacteristics', ['depth', 16], ['samplerate', 48000]]], ...tracks.a.map(track)]],
    ...s.marks.map((m) => ['marker', ['name', m.name || 'マーカー'], ['comment', m.note || ' '], ['in', m.f], ['out', m.n ? m.f + m.n : -1]])]];
  return { text: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n${xml(body)}\n`, skipped: [...skipped], files: [...seen.keys()].map((id) => store.media(id).name) };
}
