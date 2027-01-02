// 音楽の長さを、映像などに合わせて作りなおす画面。似ている拍どうしをつなぐ計算は song.js にある

import { beatsOf, onsets } from './analyze.js';
import { Mixer, mono, RATE } from './audio.js';
import { board, Job, line } from './job.js';
import { newTrack } from './model.js';
import * as O from './ops.js';
import { arrange, grid, portrait, study } from './song.js';
import { exact, nearFrame } from './time.js';
import { icon } from './icons.js';
import { btn, numField, segment, select, toast } from './ui.js';
import { clamp, h, uid } from './util.js';

const LOW = 12000, FINE = 100, MAX = 900, HUES = ['#7fd0a0', '#e8b450', '#6aaef0', '#ef8a74', '#b994ea', '#5fcfc6', '#d9d06a', '#ee8fbd'];
const plain = (c) => c.speed === 1 && !c.rev && !c.ramp?.length;
const secs = (x) => (x < 59.95 ? `${x.toFixed(1)}秒` : `${Math.floor(Math.round(x) / 60)}分${Math.round(x) % 60 ? `${Math.round(x) % 60}秒` : ''}`);

/** c をふくむ曲ぜんたい。前に長さを合わせた曲（グループになった同じ素材の並び）なら、まとめて1曲とみなす */
export function songOf(s, c) {
  if (!c.grp) return [c];
  const { t } = O.find(s, c.id), l = t.clips.filter((x) => x.grp === c.grp).sort((a, b) => a.f - b.f), all = s.tracks.reduce((a, x) => a + x.clips.filter((y) => y.grp === c.grp).length, 0);
  return all === l.length && l.every((x, i) => plain(x) && x.media === c.media && x.seq === c.seq && (!i || x.f === O.endOf(l[i - 1]))) ? l : [c];
}

/** 並べ方 r を、クリップの並びにする。goal … いちばん長くてよいコマ数 */
export function clipsOf(song, r, goal, fps) {
  const base = song[0], end = song.at(-1), all = r.sec * fps, n = Math.min(goal, Math.floor(all + 1e-3)), grp = r.parts.length > 1 ? base.grp || uid() : null, blend = Math.max(1, Math.round(0.066 * fps)), k = {};
  // 音量などの動きは、画面に出ている時刻のまま残す
  if (song.length === 1) Object.assign(k, structuredClone(base.k || {}));
  else for (const c of song) for (const [p, l] of Object.entries(c.k || {})) for (const x of l) { const at = x.t - c.z + c.f - base.f + base.z; if (x.t >= c.z && x.t <= c.z + c.n && !(k[p] ||= []).some((y) => y.t === at)) k[p].push({ ...x, t: at }); }
  for (const l of Object.values(k)) l.sort((a, b) => a.t - b.t);
  const out = [];
  let f = 0, src = base.in, t = 0;
  r.parts.forEach((p, i) => {
    t += p.b - p.a;
    const last = i === r.parts.length - 1, to = last ? n : Math.floor(t * fps), c = { ...structuredClone(base), id: i ? uid() : base.id, f: base.f + f, n: to - f, in: src, z: base.z + f, k: structuredClone(k), link: null, grp, fi: i ? 0 : base.fi || 0, fo: last ? Math.max(end.fo || 0, all > goal + 0.5 ? Math.min(Math.round(fps), to - f) : 0) : 0, to: last ? structuredClone(end.to || null) : null };
    // ぴったり重なるつなぎ目は、音量の合計が変わらない混ぜ方にする
    if (i) c.ti = { type: r.joins[i - 1].same > 0.7 ? 'gain' : 'power', n: blend, al: 0.5, p: {} };
    if (c.n > 0) out.push(c);
    if (!last) { src += (to - f) / fps + r.parts[i + 1].a - p.b; f = to; }
  });
  return out;
}

let memo = null; // 長さだけ変えてもう一度開いたとき用に、最後に調べた曲を覚えておく
/** 曲を調べる */
async function read(A, song, tick) {
  const c = song[0], fps = exact(A.s.fps), sec = Math.min(MAX, A.store.env.dur(c) - c.in), key = c.media && `${c.media} ${c.in.toFixed(4)}`;
  if (memo && memo.key === key && key) return memo;
  let x = await mono({ p: A.p, media: A.store.media }, { ...c, n: Math.floor(sec * fps) }, fps, (k) => tick(k * 0.55));
  const env = new Float32Array(Math.ceil((x.length / LOW) * FINE)), w = LOW / FINE;
  for (let i = 0; i < env.length; i++) { let v = 0; for (let j = Math.round(i * w), e = Math.min(x.length, Math.round((i + 1) * w)); j < e; j++) { const a = Math.abs(x[j]); if (a > v) v = a; } env[i] = v; }
  // 曲の終わりの無音は、ないものとして数える
  let e = env.length;
  while (e > 0 && env[e - 1] < 0.0015) e--;
  x = x.subarray(0, Math.min(x.length, Math.round((e + 10) * w)));
  const long = x.length / LOW, o = await onsets(x, LOW, (k) => tick(0.55 + k * 0.2)), r = beatsOf(o), ok = r.beats.length >= 12 && r.sure > 0.02, beats = ok ? r.beats : grid(long), fs = await portrait(x, LOW, beats, (k) => tick(0.75 + k * 0.24));
  memo = { key, env, ok, q: beats.length > 8 ? study(x, LOW, beats, fs, long) : null };
  return memo;
}

/** list … えらべる曲（{ c, name }）、first … はじめにえらんでおくクリップ */
export async function remix(A, list, first) {
  const { s, store } = A, fps = exact(s.fps), pics = Math.max(0, ...O.tracksOf(s, 'v').flatMap((t) => (t.off ? [] : t.clips.filter((c) => !c.off && c.kind !== 'adjust').map(O.endOf))));
  let song = songOf(s, first), got = null, tries = [], no = 0, how = null, own = 30, ctx = null, line0 = null, turn = 0;
  const face = (ic, text) => { hear.innerHTML = icon(ic); hear.append(h('span', null, text)); }, hush = () => { turn++; ctx?.close(); ctx = null; line0 = null; if (hear) face('play', 'つなぎ目を聞く'); }, job = new Job(A, '音楽の長さを合わせる', { onclose: () => hush() });
  const ends = () => [pics > song[0].f + fps * 3 && ['pic', '映像の終わり', pics - song[0].f], s.out !== null && s.out > song[0].f + fps * 3 && ['out', 'アウト点', s.out - song[0].f], ['own', '自分で決める', nearFrame(own, s.fps)]].filter(Boolean), goal = () => ends().find((x) => x[0] === how)[2];
  const add = () => { const r = arrange(got.q, goal() / fps, { avoid: tries.flatMap((y) => y.joins.map((j) => [j.i, j.j])) }); if (r) { r.clips = clipsOf(song, r, goal(), fps); tries.push(r); } return !!r; };
  const now = () => tries[no] || null, fresh = () => { hush(); tries = []; no = 0; add(); upd(); };
  const total = () => { const l = now().clips; return O.endOf(l.at(-1)) - l[0].f; };

  /** clips の、spans（[はじめ, 終わり] コマ）の所を続けて鳴らす。row は、位置の線を出す段 */
  const listen = async (clips, spans, row) => {
    hush();
    const me = ++turn, my = (ctx = new AudioContext()), k = RATE / fps, gap = Math.round(RATE * 0.35), parts = spans.map(([a, b]) => ({ a, b, n: Math.round((b - a) * k) })), buf = my.createBuffer(2, parts.reduce((a, p) => a + p.n + gap, 0), RATE);
    face('stop', '止める');
    let at = 0;
    for (const p of parts) {
      const mx = new Mixer({ p: A.p, media: store.media, pos: Math.round(p.a * k), s: { ...s, afx: [], vol: 0, k: null, post: null, tracks: [{ ...newTrack('a', ''), clips: clips.map((c) => ({ ...c, vol: 0, k: {}, off: false })) }] } });
      p.at = at;
      try { for (let i = 0; i < p.n;) { const n = Math.min(RATE, p.n - i), [l, r] = await mx.pull(n); if (turn !== me) return; for (const [ch, y] of [[0, l], [1, r]]) { for (let j = 0; j < n; j++) y[j] *= clamp(Math.min(i + j, p.n - 1 - i - j) / 1200, 0, 1); buf.copyToChannel(y, ch, at + i); } i += n; } } finally { mx.close(); }
      at += p.n + gap;
    }
    const src = my.createBufferSource();
    src.buffer = buf; src.connect(my.destination); src.onended = () => { if (turn === me) { hush(); g.sync(); } };
    await my.resume(); src.start();
    const t0 = my.currentTime, step = () => { if (turn !== me) return; const i = (my.currentTime - t0) * RATE, p = parts.findLast((y) => y.at <= i) || parts[0]; line0 = { row, f: p.a + Math.min(p.n, i - p.at) / k }; g.sync(); requestAnimationFrame(step); };
    step();
  };
  const joins = () => { const l = now().clips, out = []; for (const c of l.slice(1)) { const a = Math.max(l[0].f, c.f - 2.2 * fps), b = Math.min(O.endOf(l.at(-1)), c.f + 2.2 * fps); if (out.length && a < out.at(-1)[1]) out.at(-1)[1] = b; else out.push([a, b]); } return out; };
  const whole = () => ({ ...song[0], f: 0, n: Math.floor(got.q.sec * fps), ti: null, to: null, fi: 0, fo: 0 });

  const H = 46, g = board(H * 2 + 42, (x, w) => {
    x.clearRect(0, 0, w, H * 2 + 42);
    if (!got?.q) return;
    const { env, q } = got, r = now(), top = Math.max(0.05, env.reduce((a, v) => Math.max(a, v), 0)), draw = (x0, x1, from, sec, y, color) => { x.fillStyle = color; for (let i = Math.floor(x0); i < x1; i++) { const a = Math.floor((from + ((i - x0) / (x1 - x0)) * sec) * FINE), b = Math.max(a + 1, Math.floor((from + ((i + 1 - x0) / (x1 - x0)) * sec) * FINE)); let v = 0; for (let j = Math.max(0, a); j < b && j < env.length; j++) v = Math.max(v, env[j]); const z = Math.max(0.6, (v / top) * (H / 2 - 2)); x.fillRect(i, y + H / 2 - z, 1, z * 2); } };
    const y1 = 14, y2 = H + 38, X = (sec) => (sec / q.sec) * w;
    draw(0, w, 0, q.sec, y1, '#46524d');
    x.font = '10px sans-serif'; x.textBaseline = 'top';
    if (r) {
      const n = total(), Y = (f) => (f / n) * w, f0 = song[0].f;
      r.clips.forEach((c, i) => {
        const a = c.in - song[0].in, b = a + c.n / fps, col = HUES[i % HUES.length], u = Y(c.f - f0), v = Y(c.f - f0 + c.n);
        draw(X(a), X(b), a, b - a, y1, col); draw(u, v, a, b - a, y2, col);
        x.globalAlpha = 0.16; x.fillStyle = col; x.beginPath(); x.moveTo(X(a), y1 + H); x.lineTo(X(b), y1 + H); x.lineTo(v, y2); x.lineTo(u, y2); x.fill(); x.globalAlpha = 1;
        if (i) { x.fillStyle = '#fff'; x.fillRect(u - 0.75, y2 - 2, 1.5, H + 4); }
      });
    }
    x.fillStyle = '#a9b6b0'; x.fillText(`元の曲 ${secs(q.sec)}`, 5, 2); if (r) x.fillText(`できあがり ${secs(total() / fps)}`, 5, y2 - 13);
    if (line0) { x.fillStyle = '#ffd94a'; x.fillRect(line0.row ? ((line0.f - song[0].f) / total()) * w - 1 : X(line0.f / fps) - 1, line0.row ? y2 : y1, 2, H); }
  });
  g.dataset.tip = '押すと、その場所を聞けます';
  g.addEventListener('click', (e) => { if (!got?.q) return; const b = g.getBoundingClientRect(), k = (e.clientX - b.left) / b.width, low = e.clientY - b.top > H + 26; if (low && now()) { const f = song[0].f + k * total(); listen(now().clips, [[f, Math.min(song[0].f + total(), f + 4 * fps)]], 1); } else { const f = k * got.q.sec * fps; listen([whole()], [[f, Math.min(got.q.sec * fps, f + 4 * fps)]], 0); } });

  const info = h('p', { class: 'au-sum' }), back = btn('back', '前のつなぎ方', () => { hush(); no--; upd(); }, { class: 'tiny' }), more = btn('swap', '別のつなぎ方', () => { hush(); if (no === tries.length - 1 && (tries.length >= 8 || !add())) no = -1; no++; upd(); }, { class: 'tiny' }), hear = btn('play', 'つなぎ目を聞く', () => { if (ctx) { hush(); g.sync(); } else listen(now().clips, joins(), 1); }, { class: 'tiny' });
  const upd = () => {
    const r = now(), n = r?.joins.length || 0;
    back.hidden = no < 1; more.hidden = !n; hear.hidden = !n; job.ok.disabled = !r;
    if (!r) info.textContent = 'この長さでは、うまくつなげません。もう少し長くしてみてください。';
    else {
      const short = goal() - total(), cut = r.sec * fps > goal() + 0.5, feel = r.cost < 0.3 ? '（ほとんど気づかないつなぎ目）' : r.cost < 0.6 ? '（自然なつなぎ目）' : '（少し目立つかもしれません）';
      info.textContent = `${secs(got.q.sec)}の曲が、${secs(total() / fps)}になります。${n ? `つなぎ目は${n}か所${feel}。` : 'つながなくても、ちょうどよい長さです。'}${how !== 'own' && short > fps * 0.3 ? `${how === 'pic' ? '映像' : 'アウト点'}より${secs(short / fps)}早く終わります。` : cut ? '最後は、音を小さくしながら終わります。' : ''}${got.ok ? '' : 'はっきりした拍がない曲なので、つなぎ目が目立つことがあります。'}`;
    }
    g.sync(); job.sync();
  };
  const show = async () => {
    hush();
    if (!plain(song[0])) { got = null; job.fill(pick(), h('p', { class: 'note' }, '速さを変えた音や、逆再生の音には使えません。元の速さに戻してから、もう一度えらんでください。'), job.foot('長さを合わせる', () => false)); job.ok.disabled = true; return; }
    got = await job.run('曲を調べています…', (tick) => read(A, song, tick));
    if (!got) return;
    if (!got.q) { job.fill(pick(), h('p', { class: 'note' }, '曲が短すぎて、つなげる所がありません。'), job.foot('長さを合わせる', () => false)); job.ok.disabled = true; return; }
    const len = O.endOf(song.at(-1)) - song[0].f;
    own = clamp(Math.round(len / fps), 5, MAX); how = ends()[0][0];
    job.fill(h('p', { class: 'note' }, '曲の中の似ている所どうしをつないで、決めた長さに作りなおします。はじめと終わりは、元の曲のまま残ります。'), pick(),
      line('どこまで', segment({ label: 'どこまで', items: ends().map(([v, n]) => [v, n]), get: () => how, set: (v) => { how = v; fresh(); } }), h('span', { class: 'au-own' }, numField({ label: '長さ', get: () => Math.round((goal() / fps) * 10) / 10, set: (v) => { own = v; how = 'own'; fresh(); }, min: 5, max: MAX, step: 0.1, speed: 0.5, unit: '秒' }))),
      g, line('つなぎ目', hear, back, more), info,
      job.foot('長さを合わせる', () => { const r = now(); if (!r) return false; put(r); return true; }, { icon: 'music' }));
    fresh();
  };
  const pick = () => (list.length > 1 ? line('曲', select({ label: '曲', items: list.map((y) => [y.c.id, y.name]), get: () => (list.find((y) => song.some((c) => c.id === y.c.id)) || list[0]).c.id, set: (v) => { song = songOf(s, list.find((y) => y.c.id === v).c); show(); } })) : null);
  const put = (r) => {
    const ids = new Set(song.map((c) => c.id)), f0 = song[0].f, f1 = O.endOf(r.clips.at(-1)), was = O.endOf(song.at(-1)) - f0;
    let moved = false;
    A.edit('音楽の長さを合わせる', (q) => {
      const { t } = O.find(q, song[0].id);
      t.clips = t.clips.filter((c) => !ids.has(c.id));
      moved = t.clips.some((c) => c.f < f1 && O.endOf(c) > f0); // ほかの音に重なるなら、消さずに、空いている所へ置く
      O.place(q, r.clips.map((c) => ({ c, t: moved ? O.freeTrack(q, 'a', f0, f1) : t })));
    });
    store.select(r.clips.map((c) => c.id));
    toast(`音楽を${secs(was / fps)}から${secs((f1 - f0) / fps)}にしました${moved ? '（ほかの音と重なるので、別のトラックに置きました）' : ''}。`, { action: { text: '元に戻す', run: () => store.undo() } });
  };
  await show();
}
