// 自動処理のうち、音を手がかりにするもの。無音カット・拍・音楽を小さくする・字幕の枠・音で位置合わせ。
// 絵を調べるものは auto-pic.js、軽いコピーは proxy.js にある。

import { beatsOf, Differ, cutsOf, guessLevel, matchOf, offsetOf, onsets, quiet, shapeOf, spoken, thin } from './analyze.js';
import { reframe, stabilize, track } from './auto-pic.js';
import { mono, openSound } from './audio.js';
import { board, heard, Job, knob, line, looks } from './job.js';
import { CAP_STYLE, isVisual, lengthOf, newClip, seqOf, srcAt } from './model.js';
import * as O from './ops.js';
import { PEAKS } from './media.js';
import { bakeDialog } from './bake.js';
import { proxies } from './proxy.js';
import { remix, songOf } from './remix.js';
import { canHear, transcribe } from './speech.js';
import { prefs } from './store.js';
import { exact, nearFrame, timecode } from './time.js';
import { peakOf } from './timeline.js';
import { btn, check, segment, select, toast } from './ui.js';
import { clamp, h, makeCanvas, uid } from './util.js';

const RATE = 48000;
const db = (v) => 10 ** (v / 20), toDb = (v) => 20 * Math.log10(Math.max(1e-5, v));
const keep = (k, o) => prefs.autoSet?.[k] && Object.assign(o, prefs.autoSet[k]), save = (A, k, o) => A.store.pref('autoSet', { ...(prefs.autoSet || {}), [k]: o });
const undoable = (A, text) => toast(text, { action: { text: '元に戻す', run: () => A.store.undo() } });
const dBs = (v) => `${v}dB`, sec2 = (v) => `${v.toFixed(2)}秒`;
const secs = (x) => (x < 60 ? `${x.toFixed(1)}秒` : `${Math.floor(x / 60)}分${Math.round(x % 60)}秒`);

/** 自動処理を始める */
export function runAuto(A, kind, o = {}) {
  if (document.querySelector('dialog[open]')) return undefined;
  return { silence, scenes, beats, remix: fitSong, duck, caps, sync, track, stab: stabilize, reframe, proxy: proxies, bake: bakeDialog }[kind]?.(A, o || {});
}

// ---- 音の大きさ ------------------------------------------------------------

/** クリップの音のもとになっている素材（入れ子の中も） */
function mediasOf(A, clips, out = new Set(), depth = 0) {
  for (const c of clips) { if (c.media) { const m = A.store.medias.get(c.media); if (m?.hasAudio) out.add(m); } else if (c.seq && depth < 4) { const q = seqOf(A.p, c.seq); if (q) mediasOf(A, O.tracksOf(q, 'a').flatMap((t) => t.clips), out, depth + 1); } }
  return out;
}
/** f0〜f1 コマの音の大きさ（0〜1）。音のクリップがない所は null */
function levelsOf(A, clips, f0, f1) {
  const { s } = A, fps = exact(s.fps), lv = Array(Math.max(0, f1 - f0)).fill(null);
  for (const c of clips) {
    if (c.off) continue;
    const g = c.k?.vol?.length ? 1 : db(c.vol || 0);
    for (let f = Math.max(f0, c.f); f < Math.min(f1, O.endOf(c)); f++) { const u = (f - c.f) / fps, v = Math.min(1, Math.max(peakOf(A, c, s, 0, u, u + 1 / fps), peakOf(A, c, s, 1, u, u + 1 / fps)) * g), i = f - f0; if (lv[i] === null || v > lv[i]) lv[i] = v; }
  }
  return lv;
}
/** そのトラックは声か音楽か（映像と組になっている音や、録音した声なら声とみなす） */
function roleOf(A, t) {
  let voice = 0, all = 0;
  for (const c of t.clips) { all += c.n; const m = A.store.medias.get(c.media); if ((c.link && O.withLinked(A.s, [c.id]).some((id) => id !== c.id)) || /録音|声|voice|ナレ/i.test(c.name + t.name) || (m && m.duration < 20)) voice += c.n; }
  return voice > all / 2 ? 'voice' : 'music';
}
const soundTracks = (A) => O.tracksOf(A.s, 'a').filter((t) => t.clips.length);
/** 話している所を切るときに、一緒に切るトラック（声・その映像・字幕）。音楽などは切らずに、後ろへ続ける */
export function speechTracks(A) {
  const { s } = A, voice = soundTracks(A).filter((t) => roleOf(A, t) === 'voice'), from = voice.length ? voice : s.tracks.filter((t) => t.id === s.tv);
  return new Set([...O.withLinked(s, from.flatMap((t) => t.clips.map((c) => c.id))).map((id) => O.find(s, id).t), ...from, ...O.tracksOf(s, 'c')].filter((t) => !t.lock).map((t) => t.id));
}

/** 音の大きさの図。spans は塗る範囲、line は境目（dB）。押すと、その場所を聞ける */
function graph(A, { lv, f0, thr, spans, color = 'rgba(255, 92, 72, .34)', high = 84, extra, clips = null }) {
  const cv = board(high, (x, w, ht) => {
    const l = lv(), n = l.length || 1, top = (v) => ht - clamp((toDb(v) + 66) / 66, 0, 1) * (ht - 6), t = thr?.(), lim = t === undefined ? 0 : db(t);
    x.clearRect(0, 0, w, ht);
    for (let i = 0; i < w; i++) { const a = Math.floor((i * n) / w), b = Math.max(a + 1, Math.floor(((i + 1) * n) / w)); let v = null; for (let j = a; j < b && j < n; j++) if (l[j] !== null && (v === null || l[j] > v)) v = l[j]; if (v === null) continue; x.fillStyle = t === undefined || v >= lim ? '#7fd0a0' : '#5c6b64'; const y = top(v); x.fillRect(i, y, 1, ht - y); }
    x.fillStyle = color;
    for (const q of spans()) { const a = (q.a / n) * w, b = (q.b / n) * w; x.fillRect(a, 0, Math.max(1, b - a), ht); }
    if (t !== undefined) { const y = top(lim); x.strokeStyle = '#ffd94a'; x.setLineDash([5, 4]); x.beginPath(); x.moveTo(0, y); x.lineTo(w, y); x.stroke(); x.setLineDash([]); }
    extra?.(x, w, ht, n);
  });
  cv.dataset.tip = '押すと、その場所を聞けます';
  cv.addEventListener('click', (e) => { const r = cv.getBoundingClientRect(), f = Math.round((f0?.() ?? 0) + ((e.clientX - r.left) / r.width) * lv().length); A.player.preview(f, Math.min(lengthOf(A.s), f + nearFrame(3, A.s.fps)), A.f); });
  clips?.(cv);
  return cv;
}

// ---- 無音カット ------------------------------------------------------------

async function silence(A) {
  const ts = soundTracks(A);
  if (!ts.length) { toast('音の入ったクリップがありません。'); return; }
  const { s, store } = A, fps = exact(s.fps), io = A.range(), mine = store.clips.filter((c) => c.kind === 'audio').map((c) => c.id), o = { min: 0.6, pad: 0.15, how: 'close', morph: false };
  keep('silence', o);
  let of = (ts.find((t) => t.id === s.ta && roleOf(A, t) === 'voice') || ts.find((t) => roleOf(A, t) === 'voice') || ts[0]).id, area = mine.length && mine.length < ts.flatMap((t) => t.clips).length ? 'sel' : io.set ? 'io' : 'all', thr = null, lv = [], cuts = [], f0 = 0, f1 = 0;
  const job = new Job(A, '無音の部分を自動で切る', { onclose: () => A.player.pause() });
  const chosen = () => (area === 'sel' ? ts.flatMap((t) => t.clips).filter((c) => mine.includes(c.id)) : (of === 'all' ? ts : ts.filter((t) => t.id === of)).flatMap((t) => t.clips));
  if (!(await job.run('音を調べています…', async (tick) => { await heard(A, mediasOf(A, ts.flatMap((t) => t.clips)), tick); return true; }))) return;
  const info = h('p', { class: 'au-sum' }), g = graph(A, { lv: () => lv, f0: () => f0, thr: () => thr ?? -40, spans: () => cuts });
  const join = line('絵の飛び', check({ label: '切れ目をモーフでつなぐ', text: '切れ目をモーフでつないで、目立たなくする', get: () => o.morph, set: (v) => { o.morph = v; } }));
  join.hidden = o.how !== 'close';
  const find = () => { cuts = quiet(lv, { thr, min: Math.max(1, nearFrame(o.min, s.fps)), pad: nearFrame(o.pad, s.fps), blip: nearFrame(0.08, s.fps) }); const cut = cuts.reduce((a, q) => a + q.b - q.a, 0) / fps, all = lengthOf(s) / fps; info.textContent = cuts.length ? `${cuts.length}か所・合計 ${secs(cut)}${o.how === 'close' ? `　→　仕上がり ${timecode(Math.round((all - cut) * fps), s.fps, 'sec').replace(/\.\d+$/, '')}（いまは ${timecode(lengthOf(s), s.fps, 'sec').replace(/\.\d+$/, '')}）` : ''}` : '切る所が見つかりません。「静かさの境目」を右へ動かしてみてください。'; if (job.ok) job.ok.disabled = !cuts.length; g.sync(); };
  const load = (fresh) => { const c = chosen(); [f0, f1] = area === 'io' ? [io.from, io.to] : [Math.min(...c.map((x) => x.f)), Math.max(...c.map(O.endOf))]; lv = levelsOf(A, c, f0, f1); if (fresh || thr === null) thr = guessLevel(lv); find(); job.sync(); };
  job.fill(h('p', { class: 'note' }, '話していない間を見つけて、つめます。赤い所が切る部分です。図を押すと、そこを聞けます。'),
    ts.length > 1 && area !== 'sel' ? line('調べる音', select({ label: '調べる音', items: [...ts.map((t) => [t.id, `${t.name}（${roleOf(A, t) === 'voice' ? '声' : '音楽など'}）`]), null, ['all', 'すべての音']], get: () => of, set: (v) => { of = v; load(true); } })) : null,
    (mine.length || io.set) && line('範囲', segment({ label: '範囲', items: [['all', '全体'], io.set && ['io', 'イン〜アウト'], mine.length && ['sel', '選んだクリップ']].filter(Boolean), get: () => area, set: (v) => { area = v; load(true); } })),
    g, knob('静かさの境目', { min: -66, max: -6, get: () => thr ?? -40, set: (v) => { thr = v; find(); }, text: dBs }, btn(null, '自動', () => { thr = guessLevel(lv); find(); job.sync(); }, { class: 'tiny' })),
    knob('これより長い間を切る', { min: 0.1, max: 3, step: 0.05, get: () => o.min, set: (v) => { o.min = v; find(); }, text: sec2 }), knob('前後に残す間', { min: 0, max: 0.8, step: 0.01, get: () => o.pad, set: (v) => { o.pad = v; find(); }, text: sec2 }),
    line('切ったあと', segment({ label: '切ったあと', items: [['close', 'つめる'], ['gap', 'すき間のまま'], ['cut', '切り目だけ']], get: () => o.how, set: (v) => { o.how = v; join.hidden = v !== 'close'; find(); } })), join, info,
    job.foot('切る', () => {
      if (!cuts.length) return false;
      save(A, 'silence', o);
      const ids = new Set(chosen().map((c) => c.id)), was = lengthOf(s);
      A.edit('無音の部分を切る', (q) => {
        const set = new Set(O.withLinked(q, [...ids]).map((id) => O.find(q, id).t.id));
        for (const c of [...cuts].reverse()) { const a = f0 + c.a, b = f0 + c.b; if (o.how !== 'cut') { O.cutOut(q, a, b, { ripple: o.how === 'close', tracks: set }); continue; } for (const at of [b, a]) O.razor(q, q.tracks.filter((t) => set.has(t.id)).flatMap((t) => t.clips.filter((x) => x.f < at && O.endOf(x) > at).map((x) => x.id)), at); }
        if (o.how === 'close' && o.morph) O.morphs(q, set, cuts.map((c, i) => f0 + c.a - cuts.slice(0, i).reduce((a, x) => a + x.b - x.a, 0)), nearFrame(0.4, q.fps));
      });
      store.select([]);
      A.player.seek(Math.min(A.f, lengthOf(A.s)));
      undoable(A, `${cuts.length}か所を切りました${o.how === 'close' ? `（${secs((was - lengthOf(A.s)) / fps)}短くなりました）` : ''}。`);
      return true;
    }, { icon: 'scissors' }));
  load(true);
}

// ---- 場面の変わり目 --------------------------------------------------------

const HOW = [['cut', '切る', '切る'], ['mark', 'マーカーにする', 'マーカーを打つ'], ['part', '場面ごとに素材として登録', '登録する']];
async function scenes(A) {
  const { s, store } = A, fps = exact(s.fps), pick = store.clips.filter((c) => c.kind === 'video'), l = (pick.length ? pick : (s.tracks.find((t) => t.id === s.tv)?.clips || []).filter((c) => c.kind === 'video')).filter((c) => store.medias.get(c.media) && c.speed);
  if (!l.length) { toast('場面を分けたい動画を選んでください。'); return; }
  const o = { sens: 50, min: 0.5, how: 'cut' };
  keep('scenes', o);
  const job = new Job(A, '場面の変わり目で切る'), total = l.reduce((a, c) => a + c.n, 0), view = makeCanvas(160, 90), got = [];
  const done = await job.run('絵のちがいを調べています…', async (tick) => {
    let at = 0;
    for (const c of l) {
      const m = store.medias.get(c.media), d = new Float32Array(c.n), pics = new Map();
      let df = null;
      for await (const q of looks(m, Array.from({ length: c.n }, (_, i) => srcAt(c, i / fps)), 128)) {
        df ||= new Differ(q.w, q.h);
        d[q.i] = df.push(q.data);
        if (d[q.i] > 0.05 && pics.size < 400) { const k = 54 / q.h, p = makeCanvas(Math.round(q.w * k), 54); p.getContext('2d').drawImage(q.canvas, 0, 0, p.width, 54); pics.set(q.i, p); }
        if (at % 8 === 0) { if (view.width / view.height !== q.w / q.h) view.width = Math.round((90 * q.w) / q.h); view.getContext('2d').drawImage(q.canvas, 0, 0, view.width, 90); }
        await tick(++at / total);
      }
      got.push({ c, d, pics });
    }
    return true;
  }, { view });
  if (!done) return;
  let cuts = [];
  const info = h('p', { class: 'au-sum' }), strip = h('div', { class: 'au-strip' });
  const find = () => {
    cuts = got.flatMap(({ c, d, pics }) => cutsOf(d, o.sens / 100, Math.max(2, nearFrame(o.min, s.fps))).map((i) => ({ c, f: c.f + i, pic: pics.get(i) })));
    info.textContent = cuts.length ? `${cuts.length}か所の変わり目が見つかりました（${cuts.length + l.length}場面）。` : '変わり目が見つかりません。「見つけやすさ」を右へ動かしてみてください。';
    strip.replaceChildren(...cuts.slice(0, 120).map((x) => h('button', { type: 'button', class: 'au-pic', 'aria-label': `${A.tc(x.f)} の場面`, onclick: () => A.player.seek(x.f) }, x.pic || null, h('small', null, A.tc(x.f)))));
    job.ok.disabled = !cuts.length;
  };
  job.fill(h('p', { class: 'note' }, '絵が大きく変わった所を見つけました。多すぎる・足りないときは、つまみで調整してください。'), knob('見つけやすさ', { min: 0, max: 100, get: () => o.sens, set: (v) => { o.sens = v; find(); }, text: (v) => `${v}%` }), knob('場面のいちばん短い長さ', { min: 0.1, max: 5, step: 0.1, get: () => o.min, set: (v) => { o.min = v; find(); }, text: (v) => `${v.toFixed(1)}秒` }), strip, info,
    line('見つけた所を', segment({ label: '見つけた所を', items: HOW.map(([v, n]) => [v, n]), get: () => o.how, set: (v) => { o.how = v; job.ok.lastChild.textContent = HOW.find((x) => x[0] === v)[2]; } })),
    job.foot(HOW.find((x) => x[0] === o.how)[2], () => {
      if (!cuts.length) return false;
      save(A, 'scenes', o);
      if (o.how === 'part') { // 場面ごとに、素材の一覧へ。数が多いので、フォルダーにまとめる
        const bin = uid(), list = l.flatMap((c) => { const at = [0, ...cuts.filter((x) => x.c === c).map((x) => x.f - c.f).sort((a, b) => a - b), c.n]; return at.slice(1).map((b, i) => ({ media: c.media, from: srcAt(c, at[i] / fps), to: srcAt(c, b / fps), name: `${c.name} 場面${i + 1}` })); });
        A.edit('場面ごとに素材として登録', (q, p) => { p.bins.push({ id: bin, name: `${l[0].name} の場面`, up: null, at: Date.now() }); }, { tag: 'parts' });
        A.addParts(list, { bin, quiet: true, tag: 'parts' });
        undoable(A, `${list.length}個の場面を、素材の一覧のフォルダーに登録しました。`);
        return true;
      }
      if (o.how === 'mark') A.edit('場面のマーカー', (q) => { for (const x of cuts) if (!q.marks.some((m) => m.f === x.f)) q.marks.push({ id: uid(), f: x.f, n: 0, name: '場面', note: '', color: '#3f8fd8' }); q.marks.sort((a, b) => a.f - b.f); });
      else A.edit('場面の変わり目で切る', (q) => { for (const x of [...cuts].sort((a, b) => b.f - a.f)) O.razor(q, O.withLinked(q, [x.c.id], { link: prefs.linked }), x.f); });
      undoable(A, `${cuts.length}か所${o.how === 'cut' ? 'で切りました' : 'にマーカーを打ちました'}。`);
      return true;
    }, { icon: 'scissors' }));
  find();
}

// ---- 拍 --------------------------------------------------------------------

/** 音楽らしいクリップの並び（えらんだもの、音楽のトラック、長いもの、の順） */
function songs(A) {
  const l = soundTracks(A).flatMap((t) => t.clips.map((c) => ({ c, t, name: `${t.name}：${c.name || '音'}` }))), sel = A.store.clips.find((c) => c.kind === 'audio');
  const first = sel || [...l].sort((a, b) => (roleOf(A, b.t) === 'music') - (roleOf(A, a.t) === 'music') || b.c.n - a.c.n)[0]?.c;
  return { l, first };
}
/** 音楽の長さを合わせる。前につないだ曲は、まとめて1つとして出す */
function fitSong(A) {
  const { l, first } = songs(A), seen = new Set();
  if (!first) { toast('音楽を、音声トラックに置いてください。'); return undefined; }
  if (O.find(A.s, first.id).t.lock) { toast('トラックに鍵がかかっています。'); return undefined; }
  return remix(A, l.filter(({ c, t }) => { if (t.lock || seen.has(c.id)) return false; for (const x of songOf(A.s, c)) seen.add(x.id); return true; }), first);
}

async function beats(A) {
  const { s, store } = A, fps = exact(s.fps), { l: all, first: best } = songs(A);
  if (!best) { toast('音楽を、音声トラックに置いてください。'); return; }
  const pics = [...store.clips.filter(isVisual)].sort((a, b) => a.f - b.f);
  let c = best, x = null, r = null, every = 1, phase = 0, how = pics.length > 1 ? 'fit' : 'mark', len = 2, ctx = null;
  const hush = () => { ctx?.close(); ctx = null; }, job = new Job(A, '音楽の拍を見つける', { onclose: hush }), map = new Map();
  const look = async () => {
    const hit = map.get(c.id);
    if (hit) { ({ x, r } = hit); return true; }
    return job.run('拍をさがしています…', async (tick) => { x = await mono({ p: A.p, media: A.store.media }, c, fps, (k) => tick(k * 0.7)); const o = await onsets(x, 12000, (k) => tick(0.7 + k * 0.28)); r = { ...beatsOf(o), o }; map.set(c.id, { x, r }); return true; });
  };
  const at = (t) => c.f + Math.round(t * fps), list = (n = every) => { const f = []; r.beats.forEach((t, i) => { if ((((i - r.down - phase) % n) + n) % n === 0) { const y = at(t); if (y >= c.f && y < O.endOf(c)) f.push(y); } }); return f; };
  /** 強い所の 8 秒を、拍のしるしの音を重ねて鳴らす */
  const listen = (e) => {
    const b = e.currentTarget;
    if (ctx) { hush(); b.lastChild.textContent = '聞いてみる'; return; }
    const n = Math.min(x.length, 12000 * 12), from = clamp(Math.round(x.length * 0.3), 0, x.length - n), y = x.slice(from, from + n), picked = new Set(list(how === 'fit' ? len : every).map((f) => Math.round(((f - c.f) / fps) * 12000)));
    for (const t of r.beats) { const i = Math.round(t * 12000) - from, hot = [...picked].some((p) => Math.abs(p - t * 12000) < 300); if (i < 0 || i >= n || (!hot && every === 1)) continue; for (let j = 0; j < 500 && i + j < n; j++) y[i + j] = y[i + j] * 0.5 + Math.sin((2 * Math.PI * (hot ? 1760 : 880) * j) / 12000) * Math.exp(-j / 90) * (hot ? 0.7 : 0.25); }
    ctx = new AudioContext();
    const buf = ctx.createBuffer(1, n, 12000), src = ctx.createBufferSource();
    buf.copyToChannel(y, 0); src.buffer = buf; src.connect(ctx.destination); src.onended = () => { hush(); b.lastChild.textContent = '聞いてみる'; }; src.start();
    b.lastChild.textContent = '止める';
  };
  const show = async () => {
    if (!(await look())) return;
    const info = h('p', { class: 'au-sum' }), g = board(72, (q, w, ht) => {
      const { all: o } = r.o, n = Math.min(o.length, Math.round(r.o.per * 16)), a = clamp(Math.round(o.length * 0.3), 0, o.length - n); let top = 1e-6;
      for (let i = 0; i < n; i++) top = Math.max(top, o[a + i]);
      q.clearRect(0, 0, w, ht); q.fillStyle = '#7fd0a0';
      for (let i = 0; i < w; i++) { let v = 0; for (let j = Math.floor((i * n) / w); j < Math.max(Math.floor((i * n) / w) + 1, ((i + 1) * n) / w); j++) v = Math.max(v, o[a + j] || 0); const y = (v / top) * (ht - 8); q.fillRect(i, ht - y, 1, y); }
      q.fillStyle = '#ffd94a';
      for (const f of list(how === 'fit' ? len : every)) { const i = ((((f - c.f) / fps) * r.o.per - r.o.lag - a) / n) * w; if (i >= 0 && i <= w) q.fillRect(i - 1, 0, 2, ht); }
    });
    const upd = () => { const n = list(how === 'fit' ? len : every).length; info.textContent = !r.bpm ? 'はっきりした拍が見つかりませんでした。' : how === 'mark' ? `1分間に ${r.bpm.toFixed(1)} 拍。マーカーを ${n} 個打ちます。` : `1分間に ${r.bpm.toFixed(1)} 拍。${pics.length}個のクリップを、${len}拍（${((60 / r.bpm) * len).toFixed(2)}秒）ずつにします。`; job.ok.disabled = !r.bpm; job.ok.lastChild.textContent = how === 'mark' ? 'マーカーを打つ' : '拍に合わせる'; fitRow.hidden = how !== 'fit'; markRow.hidden = how === 'fit'; g.sync(); };
    const N = [[1, '毎拍'], [2, '2拍'], [4, '4拍'], [8, '8拍'], [16, '16拍']], fitRow = line('1つのクリップの長さ', segment({ label: '1つのクリップの長さ', items: N.map(([v, n]) => [v, n === '毎拍' ? '1拍' : n]), get: () => len, set: (v) => { len = v; phase = 0; upd(); } })), markRow = line('打つ間隔', segment({ label: '打つ間隔', items: N, get: () => every, set: (v) => { every = v; phase = 0; upd(); } }));
    job.fill(all.length > 1 && line('調べる音楽', select({ label: '調べる音楽', items: all.map((y) => [y.c.id, y.name]), get: () => c.id, set: (v) => { c = all.find((y) => y.c.id === v).c; hush(); show(); } })), g,
      pics.length > 1 && line('すること', segment({ label: 'すること', items: [['fit', '選んだ写真・動画を拍で切りかえる'], ['mark', 'マーカーを打つ']], get: () => how, set: (v) => { how = v; upd(); } })), fitRow, markRow,
      line('しるしの位置', btn('prevE', '1拍前', () => { phase--; upd(); }, { class: 'tiny' }), btn('nextE', '1拍後ろ', () => { phase++; upd(); }, { class: 'tiny' }), btn('play', '聞いてみる', listen, { class: 'tiny' })), info,
      job.foot('マーカーを打つ', () => (how === 'mark' ? mark() : fit()), { icon: 'beat' }));
    upd();
  };
  const mark = () => {
    const f = list();
    if (!f.length) return false;
    A.edit('拍のマーカー', (q) => { q.marks = q.marks.filter((m) => m.name !== '拍' || m.f < c.f || m.f >= O.endOf(c)); for (const y of f) if (!q.marks.some((m) => m.f === y)) q.marks.push({ id: uid(), f: y, n: 0, name: '拍', note: '', color: '#e0a63a' }); q.marks.sort((a, b) => a.f - b.f); });
    undoable(A, `マーカーを${f.length}個打ちました。クリップの端を近づけると、ぴったり合います。`);
    return true;
  };
  const fit = () => {
    const to = list(len), one = list(1), ids = pics.map((y) => y.id), min = Math.max(2, nearFrame(0.12, s.fps));
    let n = 0, short = 0;
    A.edit('拍に合わせて切りかえる', (q) => {
      for (const id of ids) {
        const hit = O.find(q, id);
        if (!hit || hit.t.lock) continue;
        const both = O.sameEdge(q, id, 'out', prefs.linked), a = hit.c.f, max = hit.c.n + Math.min(...both.map((y) => O.room(O.find(q, y).c, q, store.env).tail));
        // 拍の途中から始まるクリップは、短すぎないよう、決めた長さにいちばん近い拍で切る
        const aim = a + (60 / r.bpm) * len * fps;
        let end = to.filter((f) => f >= a + min).reduce((z, f) => (z === undefined || Math.abs(f - aim) < Math.abs(z - aim) ? f : z), undefined);
        // 動画の残りが足りないときは、届くいちばん後ろの拍で切る
        if (end === undefined || end - a > max) { const near = one.findLast((f) => f >= a + min && f - a <= max); if (end !== undefined) short++; end = near ?? (end === undefined ? null : a + max); }
        if (end === null) continue;
        O.trim(q, store.env, both, 'out', end - O.endOf(hit.c), 'ripple'); n++;
      }
      return n > 0;
    });
    undoable(A, `${n}個のクリップを拍に合わせました${short ? `（${short}個は動画が足りず、短めになりました）` : ''}。`);
    return true;
  };
  await show();
}

// ---- 話している間だけ音楽を小さくする --------------------------------------

async function duck(A) {
  const { s } = A, fps = exact(s.fps), ts = soundTracks(A), role = new Map(ts.map((t) => [t.id, roleOf(A, t)])), o = { amt: 12, fade: 0.5, gap: 1.2 };
  if (ts.length < 2) { toast('声と音楽を、別々の音声トラックに置いてください。'); return; }
  if (![...role.values()].includes('music')) role.set([...ts].sort((a, b) => Math.max(...b.clips.map((c) => c.n)) - Math.max(...a.clips.map((c) => c.n)))[0].id, 'music');
  if (![...role.values()].includes('voice')) role.set(ts.find((t) => role.get(t.id) === 'music' && ts.some((x) => x !== t && role.get(x.id) === 'music')).id, 'voice');
  keep('duck', o);
  const job = new Job(A, '話している間だけ音楽を小さくする', { onclose: () => A.player.pause() });
  if (!(await job.run('音を調べています…', async (tick) => { await heard(A, mediasOf(A, ts.flatMap((t) => t.clips)), tick); return true; }))) return;
  const f1 = lengthOf(s), info = h('p', { class: 'au-sum' });
  let lv = [], thr = -40, talk = [];
  const F = () => Math.max(1, nearFrame(o.fade, s.fps));
  /** f コマ目で、何 dB 下げるか */
  const env = () => { const p = [], w = F(); for (const t of talk) { const last = p.at(-1); if (last && t.a - w <= last[0]) { p.pop(); if (p.at(-1)?.[1] === 0) p.pop(); p.push([t.a, 1]); } else p.push([t.a - w, 0], [t.a, 1]); p.push([t.b, 1], [t.b + w, 0]); } return p; };
  const g = graph(A, { lv: () => lv, thr: () => thr, spans: () => talk, color: 'rgba(111, 176, 255, .28)', extra: (x, w, ht, n) => { x.strokeStyle = '#ffab5c'; x.lineWidth = 2; x.beginPath(); const y = (v) => 8 + v * clamp(o.amt / 40, 0, 1) * (ht - 18); x.moveTo(0, y(0)); for (const [f, v] of env()) x.lineTo((f / n) * w, y(v)); x.lineTo(w, y(0)); x.stroke(); } });
  const find = () => { talk = spoken(lv, { thr, gap: nearFrame(o.gap, s.fps), min: Math.max(1, nearFrame(0.12, s.fps)), max: Infinity }); info.textContent = talk.length ? `話している所が ${talk.length} か所（合計 ${secs(talk.reduce((a, t) => a + t.b - t.a, 0) / fps)}）。その間、音楽を ${o.amt}dB 小さくします。` : '話している所が見つかりません。「声とみなす大きさ」を左へ動かしてみてください。'; g.sync(); };
  const load = () => { lv = levelsOf(A, ts.filter((t) => role.get(t.id) === 'voice').flatMap((t) => t.clips), 0, f1); thr = guessLevel(lv); find(); job.sync(); };
  job.fill(h('p', { class: 'note' }, '青い所が「話している」と判断した部分、オレンジの線が音楽の大きさです。図を押すと、そこを聞けます。'),
    ...ts.map((t) => line(`${t.name}（${t.clips[0].name || '音'}${t.clips.length > 1 ? ' など' : ''}）`, segment({ label: t.name, items: [['voice', '声'], ['music', '音楽'], ['none', '関係ない']], get: () => role.get(t.id), set: (v) => { role.set(t.id, v); load(); } }))), g,
    knob('小さくする量', { min: 3, max: 40, get: () => o.amt, set: (v) => { o.amt = v; find(); }, text: dBs }), knob('変わるのにかける時間', { min: 0.1, max: 2, step: 0.05, get: () => o.fade, set: (v) => { o.fade = v; find(); }, text: sec2 }), knob('声とみなす大きさ', { min: -66, max: -6, get: () => thr, set: (v) => { thr = v; find(); }, text: dBs }), knob('短い間では戻さない', { min: 0.2, max: 4, step: 0.1, get: () => o.gap, set: (v) => { o.gap = v; find(); }, text: (v) => `${v.toFixed(1)}秒まで` }), info,
    job.foot('小さくする', () => {
      const music = ts.filter((t) => role.get(t.id) === 'music').flatMap((t) => t.clips.map((c) => c.id));
      if (!music.length) { toast('音楽のトラックを選んでください。'); return false; }
      save(A, 'duck', o);
      const p = env(), val = (f) => { let a = null; for (const q of p) { if (q[0] > f) { if (!a) return 0; return a[1] + ((q[1] - a[1]) * (f - a[0])) / (q[0] - a[0] || 1); } a = q; } return a ? a[1] : 0; };
      A.edit('音楽を自動で小さく', (q) => {
        for (const id of music) {
          const { c } = O.find(q, id), now = c.k.vol?.length ? Math.max(...c.k.vol.map((k) => k.v)) : c.vol, base = c.k.vol?.length && c.duck?.includes(now) ? c.duck[0] : now, e = O.endOf(c), to = (v) => Math.max(-60, Math.round((base - v * o.amt) * 10) / 10), pts = [[c.f, val(c.f)], ...p.filter(([f]) => f > c.f && f < e - 1), [e - 1, val(e - 1)]].filter((y, i, l) => !i || y[0] > l[i - 1][0]);
          delete c.k.vol; c.vol = base; c.duck = [base, to(1)]; // もう一度かけるときは、元の大きさから計算し直す
          if (pts.some((y) => y[1] > 0)) c.k.vol = thin(pts, 1e-6).map(([f, v]) => ({ t: f - c.f + c.z, v: to(v), e: null }));
        }
      });
      undoable(A, `話している間、音楽が小さくなるようにしました。`);
      return true;
    }, { icon: 'volume' }));
  load();
}

// ---- 字幕の枠 --------------------------------------------------------------

async function caps(A) {
  const { s } = A, ts = soundTracks(A);
  if (!ts.length) { toast('音の入ったクリップがありません。'); return; }
  const o = { max: 5, gap: 0.45 }, job = new Job(A, '話している所に字幕の枠を作る', { onclose: () => A.player.pause() }), old = O.tracksOf(s, 'c').find((t) => t.clips.length && !t.lock), hear = canHear();
  keep('caps', o);
  let of = (ts.find((t) => roleOf(A, t) === 'voice') || ts[0]).id, lv = [], thr = -40, list = [], clear = false, write = false;
  if (!(await job.run('音を調べています…', async (tick) => { await heard(A, mediasOf(A, ts.flatMap((t) => t.clips)), tick); return true; }))) return;
  const info = h('p', { class: 'au-sum' }), g = graph(A, { lv: () => lv, thr: () => thr, spans: () => list.map((x) => ({ a: x.a, b: x.b - 0.35 * Math.min(2, x.b - x.a) })), color: 'rgba(255, 217, 74, .34)' });
  const find = () => { list = spoken(lv, { thr, gap: nearFrame(o.gap, s.fps), min: nearFrame(0.25, s.fps), max: nearFrame(o.max, s.fps), pad: nearFrame(0.1, s.fps) }); info.textContent = list.length ? `字幕の枠が ${list.length} 個できます。` : '話している所が見つかりません。「声とみなす大きさ」を左へ動かしてみてください。'; if (job.ok) job.ok.disabled = !list.length; g.sync(); };
  const load = () => { lv = levelsOf(A, (of === 'all' ? ts : ts.filter((t) => t.id === of)).flatMap((t) => t.clips), 0, lengthOf(s)); thr = guessLevel(lv); find(); job.sync(); };
  const put = (text) => {
    let first = null;
    A.edit(text ? '字幕の文字起こし' : '字幕の枠を作る', (q) => {
      let t = q.tracks.find((x) => x.id === old?.id) || O.tracksOf(q, 'c').find((x) => !x.lock && !x.clips.length);
      if (!t) { t = O.addTrack(q, 'c'); t.st ||= structuredClone(CAP_STYLE); }
      if (clear) t.clips = [];
      const made = list.map((x, i) => newClip('cap', { s: text?.[i] || '', f: x.a, n: x.b - x.a })).filter((c) => !t.clips.some((y) => y.f < O.endOf(c) && O.endOf(y) > c.f));
      O.place(q, made.map((c) => ({ c, t })), 'over'); first = made[0]?.id;
      return made.length > 0;
    });
    A.emit('open', 'caps');
    if (first) A.store.select([first]);
  };
  const say = h('div', null);
  job.fill(h('p', { class: 'note' }, '声のする所を見つけて、時間の合った字幕の枠を並べます。あとは文字を入れるだけです。図を押すと、そこを聞けます。'),
    ts.length > 1 && line('調べる音', select({ label: '調べる音', items: [...ts.map((t) => [t.id, `${t.name}（${roleOf(A, t) === 'voice' ? '声' : '音楽など'}）`]), null, ['all', 'すべての音']], get: () => of, set: (v) => { of = v; load(); } })), g,
    knob('声とみなす大きさ', { min: -66, max: -6, get: () => thr, set: (v) => { thr = v; find(); }, text: dBs }), knob('区切りとみなす間', { min: 0.15, max: 2, step: 0.05, get: () => o.gap, set: (v) => { o.gap = v; find(); }, text: sec2 }), knob('1つの長さは最大', { min: 1.5, max: 10, step: 0.5, get: () => o.max, set: (v) => { o.max = v; find(); }, text: (v) => `${v.toFixed(1)}秒` }),
    old && line('いまある字幕', segment({ label: 'いまある字幕', items: [[false, '残して、空いている所だけ'], [true, '消して作り直す']], get: () => clear, set: (v) => { clear = v; } })),
    hear && line('文字起こし（実験中）', check({ label: '文字起こし', text: 'ブラウザの音声認識で、文字も入れる', get: () => write, set: (v) => { write = v; say.hidden = !v; } })),
    hear && say, info,
    job.foot('枠を作る', () => {
      if (!list.length) return false;
      save(A, 'caps', o);
      if (!write) { put(null); undoable(A, '字幕の枠を作りました。1つずつ文字を入れてください。'); return true; }
      (async () => {
        const text = await transcribe(A, job, list, (of === 'all' ? ts : ts.filter((t) => t.id === of)).map((t) => t.id));
        if (!text) return;
        job.close();
        const n = text.filter(Boolean).length;
        if (!n) { toast('言葉を聞き取れませんでした。', { bad: true }); return; }
        put(text); undoable(A, `${n}個の字幕に文字を入れました。${n < text.length ? `聞き取れなかった${text.length - n}個は、空の枠にしてあります。` : '聞きまちがいがないか、確かめてください。'}`);
      })();
      return false;
    }, { icon: 'cc' }));
  if (hear) { say.hidden = true; say.append(h('p', { class: 'note' }, 'このブラウザに入っている音声認識を使います。音を実際に再生しながら聞き取るので、話している長さと同じくらいの時間がかかります。端末の中だけで聞き取れないときは、音声がブラウザの提供元（Google など）に送られます。送る前に確かめます。')); }
  load();
}

// ---- 音で位置を合わせる ----------------------------------------------------

const waveOf = (u) => { const { ch, n } = u.m.peaks, a = ch[0][0], b = ch[1][0], o = new Float32Array(Math.min(n, a.length)); for (let i = 0; i < o.length; i++) o[i] = Math.max(a[i], b[i]) / 255; return shapeOf(o); };
const SURE = 0.95; // 合ったと信じてよい確かさ（matchOf の説明を参照）
/**
 * 素材 units（[{ m }, …]）の音をくらべて、ずれを調べる。基準（base）とじかに合わないものは、合ったものを通して合わせる（途中で録り直したカメラなど）。
 * base が null なら、いちばん多くがつながる組を選ぶ。
 * Map(unit → { off: 基準の頭から何秒後に始まるか, sure: 確かさ, on: 信じてよいか }) を返す
 */
export async function alignBySound(A, units, base, tick) {
  await heard(A, units.map((u) => u.m), (k, t) => tick(k * 0.6, t));
  const waves = units.map(waveOf), most = (units.length * (units.length - 1)) / 2 || 1, known = new Map();
  const pair = async (a, b) => {
    const i = units.indexOf(a), j = units.indexOf(b), key = Math.min(i, j) * units.length + Math.max(i, j);
    if (!known.has(key)) { await tick(0.6 + (0.35 * known.size) / most); const r = matchOf(waves[Math.min(i, j)], waves[Math.max(i, j)], PEAKS); known.set(key, { off: r.lag / PEAKS, sure: r.sure }); }
    const r = known.get(key);
    return { off: i < j ? r.off : -r.off, sure: r.sure, via: a };
  };
  const grow = async (root) => {
    const got = new Map([[root, { off: 0, sure: Infinity, on: true }]]), near = new Map();
    for (let fresh = [root]; fresh.length; ) {
      for (const u of units) if (!got.has(u)) for (const a of fresh) { const r = await pair(a, u); if (!(near.get(u)?.sure >= r.sure)) near.set(u, r); }
      fresh = units.filter((u) => !got.has(u) && near.get(u).sure > SURE);
      for (const u of fresh) got.set(u, { ...near.get(u), on: true });
    }
    for (const [u, r] of near) if (!got.has(u)) got.set(u, { ...r, on: false });
    return got;
  };
  const size = (m) => [...m.values()].filter((r) => r.on).length, left = new Set(units);
  let best = base && (await grow(base));
  for (const u of base ? [] : [...units].sort((a, b) => b.m.duration - a.m.duration)) {
    if (!left.has(u) || (best && size(best) >= left.size)) continue;
    const got = await grow(u);
    for (const [x, r] of got) if (r.on) left.delete(x);
    if (!best || size(got) > size(best)) best = got;
  }
  for (const [u, r] of best) { // 近いほうから順に、細かく合わせながら、基準からのずれに直す
    if (!r.via) continue;
    await tick(0.97);
    if (r.on) r.off = await fine(A, r.via, u, r.off).catch((e) => { console.warn(e); return r.off; });
    r.off += best.get(r.via).off;
  }
  await tick(1);
  return best;
}

async function sync(A) {
  const { s, store } = A, fps = exact(s.fps), seen = new Set(), units = [];
  for (const c of store.clips) {
    if (seen.has(c.id)) continue;
    const ids = O.withLinked(s, [c.id]), cs = ids.map((id) => O.find(s, id).c);
    ids.forEach((id) => seen.add(id));
    const a = cs.find((x) => x.kind === 'audio' && x.media) || cs.find((x) => x.media && store.medias.get(x.media)?.hasAudio), m = a && store.medias.get(a.media);
    if (m?.hasAudio) units.push({ ids, cs, a, m, name: a.name || m.name, video: cs.some((x) => x.kind === 'video') });
  }
  if (units.length < 2) { toast('合わせたいクリップを2つ以上選んでください（どちらも音が入っているもの）。'); return; }
  if (units.some((u) => u.a.speed !== 1 || u.a.rev || u.a.ramp?.length)) { toast('速さを変えたクリップは、音で合わせられません。', { bad: true }); return; }
  let base = units.find((u) => u.video) || units[0], found = null, mute = units.some((u) => u.video) && units.some((u) => !u.video);
  const job = new Job(A, '音で位置を合わせる');
  const match = () => job.run('音を比べています…', (tick) => alignBySound(A, units, base, tick));
  const show = async () => {
    found = await match();
    if (!found) return;
    job.fill(h('p', { class: 'note' }, '同じ音が聞こえる所を見つけて、位置を合わせます。'), line('基準にするもの', select({ label: '基準にするもの', items: units.map((u, i) => [i, u.name]), get: () => units.indexOf(base), set: (v) => { base = units[v]; show(); } })),
      h('div', { class: 'au-list' }, units.filter((u) => u !== base).map((u) => { const r = found.get(u), now = (u.a.f - base.a.f) / fps, to = r.off + u.a.in - base.a.in, d = to - now; return h('div', { class: 'au-item' }, check({ label: `${u.name}を合わせる`, get: () => r.on, set: (v) => { r.on = v; } }), h('span', { class: 'au-name' }, u.name), h('span', null, r.sure > SURE ? (Math.abs(d) < 0.5 / fps ? 'もう合っています' : `${d > 0 ? '後ろ' : '前'}へ ${Math.abs(d).toFixed(2)}秒`) : '合う所が見つかりません'), h('em', { class: r.sure > 1.25 ? 'good' : r.sure > SURE ? '' : 'bad' }, r.sure > 1.25 ? 'たしか' : r.sure > SURE ? 'たぶん' : '自信なし')); })),
      units.some((u) => u.video) && units.some((u) => !u.video) && line('カメラの音', check({ label: 'カメラの音を消す', text: '別に録った音を使い、動画の音は消す', get: () => mute, set: (v) => { mute = v; } })),
      job.foot('合わせる', () => {
        const list = units.filter((u) => u !== base && found.get(u).on);
        if (!list.length) { toast('合わせるものにチェックを入れてください。'); return false; }
        A.edit('音で位置を合わせる', (q) => {
          // ぴったり合わせた位置（秒）。コマに収まらない端数は、素材の頭をずらして合わせる
          const plan = list.map((u) => { const d = found.get(u).off + u.a.in - base.a.in + base.a.f / fps - u.a.f / fps; return { u, d, f: Math.floor(d * fps + 1e-6) }; }), low = Math.min(0, ...plan.map(({ u, f }) => Math.min(...u.cs.map((c) => c.f)) + f));
          if (low < 0) for (const c of O.allClips(q)) c.f -= low;
          for (const { u, d, f } of plan) {
            const rest = d - f / fps, cs = u.ids.map((id) => O.find(q, id));
            for (const { t, c } of cs) t.clips.splice(t.clips.indexOf(c), 1);
            for (const { t, c } of cs) {
              c.f += f;
              // 端数の分、素材の少し手前から始める。手前がなければ1コマ後ろから
              if (c.in >= rest) c.in -= rest; else if (c.n > 1) { c.in += 1 / fps - rest; c.f += 1; c.n -= 1; c.z += 1; }
              const i = O.tracksOf(q, t.type).indexOf(t), free = !t.clips.some((x) => x.f < O.endOf(c) && O.endOf(x) > c.f);
              O.place(q, [{ c, t: free && !t.lock ? t : O.freeTrack(q, t.type, c.f, O.endOf(c), i) }], 'over');
            }
          }
          if (mute) for (const u of [base, ...list]) if (u.video) for (const id of u.ids) { const c = O.find(q, id).c; if (c.kind === 'audio') c.off = true; }
        });
        undoable(A, `${list.length}個のクリップを合わせました。`);
        return true;
      }, { icon: 'sync' }));
  };
  await show();
}
/** だいたい合わせた2つの音を、さらに細かく（1秒の数千分の1まで）合わせる */
async function fine(A, a, b, off) {
  // 両方に入っている範囲の中で、音の大きい所を6秒ぶん使う
  const from = Math.max(0, off), to = Math.min(a.m.duration, off + b.m.duration), len = Math.min(6, to - from);
  if (len < 0.5) return off;
  let best = from, top = -1;
  for (let t = from; t + len <= to + 0.01; t += Math.max(1, (to - from) / 200)) { let v = 0; for (let i = 0; i < 24; i++) v += a.m.peaks.max(0, t + (i * len) / 24, t + ((i + 1) * len) / 24) * b.m.peaks.max(0, t - off + (i * len) / 24, t - off + ((i + 1) * len) / 24); if (v > top) { top = v; best = t; } }
  const D = 4, read = async (m, t, sec) => { const snd = openSound({ media: () => m }, { media: m.id, in: Math.max(0, t), speed: 1 }, 0); try { const [l, r] = await snd.pull(Math.round(sec * RATE)), o = new Float32Array(Math.floor(l.length / D)); for (let i = 0; i < o.length; i++) { let v = 0; for (let j = 0; j < D; j++) v += l[i * D + j] + r[i * D + j]; o[i] = v; } return o; } finally { snd.close(); } };
  const room = Math.min(0.03, best, best - off), x = await read(a.m, best - room, len + room), y = await read(b.m, best - off - room, len + room), r = offsetOf(x, y, { from: Math.round(-0.02 * (RATE / D)), to: Math.round(0.02 * (RATE / D)) });
  return r.score > 4 ? off + (r.lag * D) / RATE : off;
}
