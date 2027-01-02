// 重い所を、先に動画にして描いておく。再生しているときだけ、本物の代わりにそれを流す。
// 止まっているときと書き出しでは、いつも本物を描く。中身を直すと、直した所だけが自動で本物に戻る

import { hold } from './export-job.js';
import { prerender } from './exporter.js';
import { Job, line } from './job.js';
import { newClip, seqOf } from './model.js';
import { openMedia } from './media.js';
import * as O from './ops.js';
import { prefs } from './store.js';
import { listMedia, putMedia, removeMedia } from './storage.js';
import { exact } from './time.js';
import { btn, segment, toast } from './ui.js';
import { fmtBytes, fmtSpan, h, uid } from './util.js';

const MARK = 1; // 描き方を変えたら増やす。前に描いた分は使われなくなる
const SHORT = 1.5, LONG = 10; // 1つの動画の長さ（秒）。短く分けておくと、直したときに描き直す所が少なくてすむ
const SOUND = new Set(['vol', 'pan', 'pitch', 'ch', 'fi', 'fo', 'afx']), NAMES = new Set(['id', 'name', 'label', 'link', 'grp']);

/** 文字を短い目印にする */
function hash(t) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** 項目の並び順や、空の項目のあるなしに左右されない書き出し方（保存して読み直すと、並び順が変わるため） */
const flat = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== null && x[k] !== '').map((k) => [k, x[k]])) : x));
const span = (t) => Math.max(0, ...t.clips.map((c) => Math.max(c.ti?.n || 0, c.to?.n || 0)));
/** a〜b コマ目の絵を決めているもの全部。時刻は a からの差で表すので、まとめて前後に動かしても同じになる */
function look(A, s, a, b, memo) {
  const clip = (c) => {
    const o = {};
    for (const [k, v] of Object.entries(c)) { if (SOUND.has(k) || NAMES.has(k)) continue; o[k] = k === 'f' ? v - a : k === 'k' ? Object.fromEntries(Object.entries(v || {}).filter(([x]) => !SOUND.has(x))) : v; }
    if (c.kind === 'seq') { const q = seqOf(A.p, c.seq); if (q) { if (!memo.has(q.id)) { memo.set(q.id, ''); memo.set(q.id, hash(look(A, q, 0, Infinity, memo))); } o.in2 = memo.get(q.id); } }
    if (c.media) { const m = A.store.media(c.media); o.file = m ? `${m.blob?.size}:${m.w}x${m.h}` : ''; }
    return o;
  };
  return flat([MARK, s.w, s.h, s.fps, s.bg, s.tracks.filter((t) => t.type === 'v' && !t.off).map((t) => { const pad = span(t); return [t.id, t.clips.filter((c) => c.f < b + pad && c.f + c.n > a - pad).map(clip)]; })]);
}
const shown = (s) => s.tracks.filter((t) => t.type === 'v' && !t.off).flatMap((t) => t.clips.filter((c) => !c.off));
/** 範囲から、もう使える分を引いて、切れ目の所で短く分ける */
export function cutUp(s, ranges, ready = []) {
  const F = exact(s.fps), lo = Math.round(SHORT * F), hi = Math.round(LONG * F), clips = shown(s), edges = [...new Set(clips.flatMap((c) => [c.f, O.endOf(c)]))].sort((x, y) => x - y), out = [];
  for (const [from, to] of ranges) {
    let parts = [[from, to]];
    for (const g of ready) parts = parts.flatMap(([a, b]) => (g.b <= a || g.a >= b ? [[a, b]] : [[a, g.a], [g.b, b]].filter(([x, y]) => y > x)));
    for (let [a, b] of parts) while (a < b) {
      let e = edges.find((x) => x >= a + lo && x < b) ?? b;
      if (e - a > hi) e = a + hi;
      if (b - e < lo / 2) e = b; // 短い切れはしを残さない
      if (clips.some((c) => c.f < e && O.endOf(c) > a)) out.push([a, e]);
      a = e;
    }
  }
  return out;
}

export class Bakes {
  list = []; #heat = new Map(); #fresh = false; #now = new Map(); #seq = null; #told = false;
  constructor(A) {
    this.A = A;
    const { store, player } = A, old = () => { this.#fresh = false; };
    player.swap = (f) => this.at(f);
    player.pace = (f, lost) => this.#pace(f, lost);
    player.on('state', () => { if (!player.playing && this.#now.size) this.#close(Infinity); this.#now.clear(); if (!player.playing) this.#tell(); });
    store.on('load', () => { for (const g of this.list) g.media.dispose(); this.list = []; this.#heat.clear(); old(); });
    store.on('ready', () => this.#open());
    for (const e of ['change', 'media', 'seq']) store.on(e, old);
  }
  media(id) { return this.list.find((g) => g.id === id)?.media || null; }

  /** 描いた分が、いまの中身と合っているかを調べ直す。クリップごと動いていたら、そこへ移す */
  #check() {
    if (this.#fresh) return;
    this.#fresh = true;
    const memo = new Map();
    for (const g of this.list) {
      const s = seqOf(this.A.p, g.seq), c = s && O.find(s, g.by)?.c;
      g.ok = false; g.seen = null;
      if (!c) continue;
      const a = c.f - g.rel;
      if (a < 0 || hash(look(this.A, s, a, a + g.n, memo)) !== g.sig) continue;
      g.ok = true; g.a = a; g.b = a + g.n;
    }
  }
  /** シーケンスの、使える分。前から順 */
  ready(s) { this.#check(); return this.list.filter((g) => g.ok && g.seq === s?.id).sort((x, y) => x.a - y.a); }
  /** f コマ目の代わりに映すシーケンス。なければ null */
  at(f) {
    const { s } = this.A;
    if (!s || !this.list.length || !prefs.bake) return null;
    this.#check();
    const g = this.list.find((x) => x.ok && x.seq === s.id && f >= x.a && f < x.b);
    // 字幕は上から描く。あとで字幕だけを直しても、描き直さなくてすむ
    return g ? (g.seen ||= { ...s, tracks: [{ id: 'bake', type: 'v', name: '', off: false, clips: [newClip('video', { id: `bake-${g.id}`, media: g.id, f: g.a, n: g.n, in: 0, fit: 'stretch' })] }, ...s.tracks.filter((t) => t.type === 'c')] }) : null;
  }

  // ---- 追いつかなかった所 ----

  /** 再生しながら、飛ばしたコマを数える。0.5秒ごとに、4分の1より多く飛ばした所を「重い所」とする。lost … f の手前で飛ばした数 */
  #pace(f, lost) {
    const { s } = this.A, B = Math.max(1, Math.round(exact(s.fps) / 2)), cell = (i) => { let x = this.#now.get(i); if (!x) this.#now.set(i, (x = { lost: 0, n: 0 })); return x; };
    if (this.#seq !== s.id) { this.#now.clear(); this.#seq = s.id; }
    for (let g = Math.max(0, f - lost); g < f; g++) cell(Math.floor(g / B)).lost++;
    cell(Math.floor(f / B)).n++;
    this.#close(Math.floor(f / B));
  }
  /** 通りすぎた区切り（i より前）の答えを出す */
  #close(i) {
    const was = this.#heat.get(this.#seq) || new Set();
    for (const [k, { lost, n }] of this.#now) if (k < i) { if (lost >= 4 && lost / (lost + n) > 0.25) was.add(k); else if (n > 4) was.delete(k); this.#now.delete(k); }
    this.#heat.set(this.#seq, was);
  }
  /** 重い所の並び [[はじめ, 終わり], …] */
  hot(s) {
    const B = Math.max(1, Math.round(exact(s.fps) / 2)), out = [], len = Math.max(0, ...s.tracks.flatMap((t) => t.clips.map(O.endOf))), ok = this.ready(s);
    for (const i of [...(this.#heat.get(s.id) || [])].sort((a, b) => a - b)) { const a = i * B, b = Math.min(len, a + B), last = out.at(-1); if (b <= a || ok.some((g) => g.a <= a && g.b >= b)) continue; if (last && last[1] >= a) last[1] = b; else out.push([a, b]); }
    return out;
  }
  #tell() {
    const { A } = this, sec = A.s ? this.hot(A.s).reduce((a, [x, y]) => a + y - x, 0) / exact(A.s.fps) : 0;
    if (sec < 2 || this.#told || prefs.hotSeen >= 2 || A.busy) return;
    this.#told = true; A.store.pref('hotSeen', prefs.hotSeen + 1);
    toast('再生が追いつかない所がありました（目盛りの赤い線）。', { ms: 9000, action: { text: '先に描いておく', run: () => bakeDialog(A) } });
  }

  // ---- 作る・読む・消す ----

  async #open() {
    const { A } = this, pid = A.p.id;
    let all = [];
    try { all = await listMedia(`bake:${pid}:`); } catch { return; }
    for (const r of all) {
      if (this.list.some((g) => g.id === r.id)) continue;
      try { const m = await openMedia(r); if (A.p.id !== pid) { m.dispose(); return; } this.list.push({ ...r.info, id: r.id, media: m, size: r.blob.size }); } catch (e) { console.warn('描いておいた分を読めませんでした', e); removeMedia(r.id).catch(() => {}); }
    }
    this.#fresh = false; this.#check();
    // 前に開いたときの中身と変わっている分は、もう使われないので片づける
    if (!A.store.missing.size) for (const g of this.list.filter((x) => !x.ok)) this.drop(g);
    A.tl?.draw();
  }
  async add(s, [a, b], blob) {
    const { A } = this, c = shown(s).filter((x) => x.f < b && O.endOf(x) > a)[0], id = `bake:${A.p.id}:${uid()}`, info = { seq: s.id, n: b - a, by: c.id, rel: c.f - a, sig: hash(look(A, s, a, b, new Map())) };
    const media = await openMedia({ id, name: '', blob });
    for (const g of this.list.filter((x) => x.seq === s.id && !x.ok && x.a < b && x.b > a)) this.drop(g); // 同じ所の、前に描いた分
    this.list.push({ ...info, id, media, size: blob.size, a, b });
    this.#fresh = false;
    await putMedia({ id, name: '', blob, info }).catch(() => { this.full = true; });
  }
  drop(g) { this.list = this.list.filter((x) => x !== g); g.media.dispose(); removeMedia(g.id).catch(() => {}); }
  clear() { for (const g of [...this.list]) this.drop(g); this.#fresh = false; this.A.tl?.draw(); }
  get size() { return this.list.reduce((a, g) => a + g.size, 0); }
}

/** どこを描いておくかを選ぶ小窓 */
export function bakeDialog(A) {
  const { s, bakes } = A, F = exact(s.fps), r = A.range(), hot = bakes.hot(s), len = Math.max(0, ...shown(s).map(O.endOf)), picked = A.store.clips.filter((c) => shown(s).includes(c)), sum = (l) => l.reduce((a, [x, y]) => a + y - x, 0) / F;
  if (!len) { toast('タイムラインに、映るものがありません。'); return null; }
  const join = (l) => l.sort((x, y) => x[0] - y[0]).reduce((o, [a, b]) => { const z = o.at(-1); if (z && z[1] >= a) z[1] = Math.max(z[1], b); else o.push([a, b]); return o; }, []);
  const where = { hot: hot.length && hot.map((x) => [...x]), io: r.set && [[r.from, Math.min(r.to, len)]], sel: picked.length && join(picked.map((c) => [c.f, O.endOf(c)])), all: [[0, len]] }, names = { hot: '赤い線の所', io: 'インからアウト', sel: '選んだクリップ', all: '全体' }, ids = Object.keys(where).filter((k) => where[k] && sum(where[k]) > 0);
  const k = Math.min(1, 1920 / Math.max(s.w, s.h)), w = Math.round((s.w * k) / 2) * 2, t = Math.round((s.h * k) / 2) * 2, bps = Math.round(w * t * F * 0.17), o = { at: ids[0] }, job = new Job(A, '先に描いておく'), info = h('p', { class: 'note' });
  const plan = () => cutUp(s, where[o.at], bakes.ready(s));
  info.sync = () => { const l = plan(), sec = sum(l); info.textContent = l.length ? `${fmtSpan(sec)}を描きます。およそ ${fmtBytes((sec * bps) / 8)} を使います。` : 'ここは、もう全部描いてあります。'; if (job.ok) job.ok.disabled = !l.length; };
  job.fill(h('p', { class: 'note' }, 'エフェクトや重なりが多くて再生がカクつく所を、先に動画にしておきます。描いた所は目盛りに緑の線が出て、なめらかに再生されます。書き出しには元の素材を使うので、画質は変わりません。'),
    line('場所', ids.length < 2 ? h('span', null, 'タイムライン全体') : segment({ label: '場所', items: ids.map((x) => [x, names[x]]), get: () => o.at, set: (v) => { o.at = v; info.sync(); } })), info,
    bakes.list.length > 0 && h('p', { class: 'note' }, `描いてある分：${bakes.list.length}個（${fmtBytes(bakes.size)}）`, btn('trash', '全部消す', () => { bakes.clear(); job.close(); toast('描いておいた分を消しました。'); }, { class: 'tiny' })),
    job.foot('描く', () => { go(); return false; }, { icon: 'speed' }));
  const go = async () => {
    const parts = plan(), all = Math.round(sum(parts) * F), free = hold(A), view = h('canvas', { width: Math.round((w * 270) / t), height: 270 }), pen = view.getContext('2d');
    let n = 0, drew = 0;
    bakes.full = false;
    const done = await job.run('描いています', async (tick) => {
      await prerender({ p: A.p, s, media: A.store.media, luts: A.store.luts, w, h: t, bps, parts, onpart: async (i, blob) => { await bakes.add(s, parts[i], blob); n++; }, tick: (i, pic) => { const now = performance.now(); if (now - drew > 120) { drew = now; pen.drawImage(pic, 0, 0, view.width, view.height); } return tick(i / all); } });
      return true;
    }, { view });
    free(!!done);
    A.tl?.draw();
    if (done) job.close();
    if (n) toast(bakes.full ? '端末の空きが足りないので、描いた分はこの画面を閉じるまでだけ使います。' : done ? '描いておきました（緑の線の所）。再生がなめらかになります。' : `やめる前にできた${n}個は、そのまま使います。`, { bad: bakes.full });
  };
  return job;
}
