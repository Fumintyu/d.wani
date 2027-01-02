// トラックや全体の音量・左右を、時間といっしょに変える。
//
// トラック（全体のときはシーケンス）の k に、クリップと同じ形のキーフレームを持つ。t は、シーケンスの頭からのコマ数。
// 再生しながらつまみを動かすと、その動きがそのまま書きこまれる。タイムラインには、トラックの端から端までの線で見せる。

import { delKey, isAnimated, keyAt, sample, setKey, toggleAnim, valueAt } from './anim.js';
import { exact } from './time.js';
import { ask, openMenu } from './ui.js';
import { clamp } from './util.js';

export const MASTER = 'master';
/** 設定の持ち主。id はトラックの id か、全体を表す MASTER */
export const holder = (s, id) => (id === MASTER ? s : s?.tracks.find((t) => t.id === id)) || null;
/** 音量の線やつまみの高さ（0〜1）。0dB が 2/3 くらいの高さになる */
export const volY = (v) => clamp((v + 60) / 72, 0, 1) ** 2.2, volOf = (k) => clamp(k, 0, 1) ** (1 / 2.2) * 72 - 60;

const INFO = {
  vol: { name: '音量', y: volY, of: volOf, near: 0.8, tol: 0.015, fix: (v) => clamp(Math.round(v * 10) / 10, -60, 12), text: (v) => (v <= -60 ? '無音' : `${v > 0 ? '+' : ''}${v.toFixed(1)}dB`) },
  pan: { name: '左右', y: (v) => (100 - v) / 200, of: (k) => 100 - clamp(k, 0, 1) * 200, near: 5, tol: 0.01, fix: (v) => clamp(Math.round(v), -100, 100), text: (v) => (Math.round(v) ? `${v < 0 ? '左' : '右'}${Math.abs(Math.round(v))}` : '中央') },
};
const tidy = (x) => { if (x.k && !Object.keys(x.k).length) delete x.k; };

// ---- 動きを書きこむ --------------------------------------------------------

/** 動かした跡（[コマ, 値] の並び）を、聞いても分からないくらいの差でまびいて、キーフレームにする */
export function thin(pts, path) {
  const { y, tol } = INFO[path], keep = new Set([0, pts.length - 1]), todo = [[0, pts.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(), [ta, va] = pts[a], [tb, vb] = pts[b];
    let far = tol, at = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(y(va + ((vb - va) * (pts[i][0] - ta)) / (tb - ta)) - y(pts[i][1])); if (d > far) { far = d; at = i; } }
    if (at > 0) { keep.add(at); todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep.has(i)).map(([t, v]) => ({ t, v, e: null }));
}

/** 手の細かいふるえや、段になった所をならす。はじめと終わりの値は変えない */
const smooth = (pts) => pts.map(([t, v], i) => { const k = Math.min(2, i, pts.length - 1 - i); if (!k) return [t, v]; let a = 0; for (let j = i - k; j <= i + k; j++) a += pts[j][1]; return [t, a / (k * 2 + 1)]; });

/** 前からの動き old の上に、動かした跡を書きこむ。hold コマは最後の値のまま保ち、その先に前からの動きがあれば、back コマかけて戻る */
export function written(old, pts, path, hold, back) {
  const [last, v] = pts.at(-1), end = last + hold, to = end + back, out = [...old.filter((k) => k.t < pts[0][0]), ...thin(smooth(pts), path)];
  if (old.at(-1).t > end) {
    if (hold) out.push({ t: end, v, e: null });
    out.push({ t: to, v: sample(old, to), e: old.findLast((k) => k.t <= to)?.e === 'hold' ? 'hold' : null }, ...old.filter((k) => k.t > to));
  }
  return out;
}

/** つまみの値の読み書き。アニメーションにしてあれば、止まっているときはその位置に、再生中は動かした跡どおりに書きこむ */
export class Rides {
  #now = new Map(); #n = 0;
  constructor(A) {
    this.A = A;
    A.player.on('time', () => { for (const r of [...this.#now.values()]) this.#go(r); });
    A.player.on('state', () => { if (!A.player.playing) this.stop(); });
    A.store.on('change', (e) => { if (e?.jump) this.#now.clear(); });
    for (const e of ['load', 'seq']) A.store.on(e, () => this.#now.clear());
  }
  get busy() { return this.#now.size > 0; }
  /** 時間といっしょに変わるか */
  on(id, path) { const x = holder(this.A.s, id); return !!x && isAnimated(x, path); }
  value(id, path) { const r = this.#now.get(id + path), x = holder(this.A.s, id); return r ? r.v : x ? valueAt(x, path, this.A.f) : 0; }

  set(id, path, v) {
    const { A } = this, r = this.#now.get(id + path), name = `${id === MASTER ? '全体' : 'トラック'}の${INFO[path].name}`;
    if (r) { r.v = v; this.#go(r); return; }
    if (this.on(id, path) && A.player.playing && A.player.rate > 0) { this.#start(id, path, v, name); return; }
    A.edit(name, (q) => { const x = holder(q, id); if (isAnimated(x, path)) setKey(x, path, A.f, v); else x[path] = v; }, { tag: `mx:${id}${path}` });
  }
  done(id, path) { const r = this.#now.get(id + path); if (r) this.#end(r); this.A.store.seal(); }

  #start(id, path, v, name) {
    const { A } = this, t = A.f, old = structuredClone(holder(A.s, id).k[path]);
    const r = { id, path, name, v, old, pts: t > 0 ? [[t - 1, sample(old, t - 1)]] : [], tag: `ride${++this.#n}`, wrote: 0 };
    this.#now.set(id + path, r);
    this.#go(r);
  }
  #go(r) {
    const t = this.A.f, last = r.pts.at(-1), now = performance.now();
    if (last && t < last[0]) { this.#end(r); this.#start(r.id, r.path, r.v, r.name); return; } // くり返し再生で頭へ戻った
    if (last?.[0] === t) last[1] = r.v; else r.pts.push([t, r.v]);
    if (now - r.wrote > 90) { r.wrote = now; this.#write(r, true); }
  }
  #write(r, live) {
    const { A } = this, F = exact(A.s.fps), keys = written(r.old, r.pts, r.path, live ? Math.round(F * 1.2 * Math.max(1, A.player.rate)) : 0, Math.max(1, Math.round(F * 0.3)));
    A.edit(`${r.name}の動きを記録`, (q) => { const x = holder(q, r.id); if (!x) return false; x.k = { ...x.k, [r.path]: keys }; }, { tag: r.tag });
  }
  #end(r) { this.#now.delete(r.id + r.path); this.#write(r, false); this.A.store.seal(); }
  stop() { for (const r of [...this.#now.values()]) this.#end(r); }

  /** 時間といっしょに変えるのを、始める・やめる */
  toggle(id, path) {
    const { A } = this, on = this.on(id, path), { name } = INFO[path];
    const go = () => A.edit(on ? `${name}の動きをやめる` : `${name}を時間で変える`, (q) => { const x = holder(q, id); x.k ||= {}; toggleAnim(x, path, A.f); tidy(x); if (id !== MASTER) { if (!on) x.line = path; else if (x.line === path) x.line = ''; } });
    if (on && holder(A.s, id).k[path].length > 1) ask({ title: '音の動きを全部消しますか？', text: `「${name}」の動きがなくなり、いまの値で止まります。`, ok: '消す', danger: true }).then((y) => y && go()); else go();
  }
  /** いまの位置に点があるか */
  at(id) { const x = holder(this.A.s, id); return Object.keys(x?.k || {}).some((path) => keyAt(x, path, this.A.f)); }
  /** いまの位置に、動かしている項目の点を打つ・消す */
  key(id) {
    const { A } = this, at = this.at(id);
    A.edit(at ? 'キーフレームを消す' : 'キーフレームを打つ', (q) => { const x = holder(q, id); for (const path of Object.keys(x.k || {})) if (at) delKey(x, path, A.f); else setKey(x, path, A.f, valueAt(x, path, A.f)); tidy(x); });
  }
  /** 前や次の点へ移る */
  hop(id, d) { const { A } = this, ts = Object.values(holder(A.s, id)?.k || {}).flatMap((l) => l.map((k) => k.t)).sort((a, b) => a - b), to = d > 0 ? ts.find((t) => t > A.f) : ts.findLast((t) => t < A.f); if (to !== undefined) A.player.seek(to); }
}

// ---- タイムラインの線 ------------------------------------------------------

const GOLD = '#ffb454';
const box = (T, r) => { const bar = !T.slim && r.h - 3 >= 34 ? 16 : 0; return { top: r.y + 4 + bar, H: r.h - 9 - bar }; };

/** トラック r の端から端まで、音量（左右）の線を描く */
export function drawRide(T, c, r, W, path = r.t.line) {
  const { t } = r, I = INFO[path], { top, H } = box(T, r), Y = (v) => top + H * (1 - I.y(v)), keys = t.k?.[path] || [], { pick } = T.A.store, f0 = T.F(0), f1 = T.F(W);
  const line = () => {
    c.beginPath();
    if (!keys.length) { c.moveTo(0, Y(t[path])); c.lineTo(W, Y(t[path])); return; }
    c.moveTo(0, Y(sample(keys, f0)));
    keys.forEach((a, i) => {
      const b = keys[i + 1], x = T.X(a.t), e = b ? T.X(b.t) : 0;
      if (x >= 0 && x <= W) c.lineTo(x, Y(a.v));
      if (!b || e < 0 || x > W || a.v === b.v) return;
      if (a.e === 'hold') { if (e <= W) c.lineTo(e, Y(a.v)); } else for (let p = Math.max(0, x) + 3; p < Math.min(W, e); p += 3) c.lineTo(p, Y(sample(keys, T.F(p))));
    });
    c.lineTo(W, Y(sample(keys, f1)));
  };
  c.save();
  c.globalAlpha = t.off ? 0.5 : 1;
  c.beginPath(); c.rect(0, r.y, W, r.h - 1); c.clip();
  if (!T.slim) { c.strokeStyle = 'rgba(255,180,84,.3)'; c.lineWidth = 1; c.setLineDash([3, 4]); c.beginPath(); c.moveTo(0, Math.round(Y(0)) + 0.5); c.lineTo(W, Math.round(Y(0)) + 0.5); c.stroke(); c.setLineDash([]); }
  c.lineJoin = 'round';
  line(); c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = T.slim ? 3 : 4; c.stroke();
  line(); c.strokeStyle = GOLD; c.lineWidth = T.slim ? 1.3 : 1.8; c.stroke();
  if (!T.slim) {
    for (const k of keys) {
      const x = T.X(k.t), y = Y(k.v), on = pick?.kind === 'tkey' && pick.id === t.id && pick.path === path && pick.ts.includes(k.t);
      if (x < -6 || x > W + 6) continue;
      c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y); c.closePath();
      c.fillStyle = on ? '#fff' : GOLD; c.strokeStyle = '#111'; c.lineWidth = 1; c.fill(); c.stroke();
    }
    if (r.h >= 44) { c.font = '9.5px system-ui, sans-serif'; const text = `トラックの${I.name}`, w = c.measureText(text).width + 8, y = r.y + r.h - 16; c.fillStyle = 'rgba(0,0,0,.62)'; c.beginPath(); c.roundRect(4, y, w, 13, 3); c.fill(); c.fillStyle = GOLD; c.fillText(text, 8, y + 7); }
  }
  c.restore();
}

/** (px, y) が線や点の上なら、それを返す。{ id, path, H, v, key? } */
export function rideAt(T, r, px, y) {
  const { t } = r, path = t.line, I = INFO[path], { top, H } = box(T, r), Y = (v) => top + H * (1 - I.y(v)), keys = t.k?.[path] || [];
  const key = keys.find((k) => Math.hypot(px - T.X(k.t), y - Y(k.v)) < 7), v = key ? key.v : keys.length ? sample(keys, Math.max(0, T.F(px))) : t[path];
  return key || Math.abs(y - Y(v)) < 5 ? { id: t.id, path, H, v, key } : null;
}

const addKey = (A, { id, path }, t) => A.edit('キーフレームを打つ', (q) => { const x = holder(q, id); x.k ||= {}; setKey(x, path, t, valueAt(x, path, t)); });

/** 線や点を押したとき。ペンか Ctrl なら、そこに点を足してつかむ */
export function rideDown(T, d, g, mods) {
  const { A } = T, { pick } = A.store;
  if (!g.key && A.tool !== 'p' && !mods.ctrl) { d.mode = 'tline'; return; }
  const t = g.key ? g.key.t : Math.max(0, Math.round(d.q.f)), same = pick?.kind === 'tkey' && pick.id === g.id && pick.path === g.path;
  if (!g.key) addKey(A, g, t);
  A.store.choose({ kind: 'tkey', id: g.id, path: g.path, ts: same && (mods.shift || pick.ts.includes(t)) ? [...new Set([...pick.ts, t])] : [t] });
  d.q.ride = { ...g, key: { t } };
  d.mode = 'tkey';
}

/** 線や点のドラッグ。live に、動かすたびの処理を渡す */
export function rideDrag(T, d, live) {
  const { A } = T, { store } = A, { id, path, H, v: v0, key } = d.q.ride, I = INFO[path], f0 = T.F(d.px), y0 = T.pos(d.e0)[1], g = (d.g = store.begin(key ? 'キーフレームを動かす' : `トラックの${I.name}`));
  const diff = (e) => { const v = I.of(I.y(v0) - ((T.pos(e)[1] - y0) * (d.mods.shift && !key ? 0.2 : 1)) / H); return Math.abs(v) < I.near && !d.mods.shift ? -v0 : v - v0; };
  if (!key) {
    live((e) => {
      const dv = diff(e);
      // 点があるときは、つかんだ区間の両端を一緒に動かす
      g.apply((z) => { const x = holder(z, id), keys = x.k?.[path]; if (!keys?.length) { x[path] = I.fix(x[path] + dv); return; } const i = keys.findLastIndex((k) => k.t <= f0); for (const k of [keys[i], keys[i + 1]]) if (k) k.v = I.fix(k.v + dv); });
      return I.text(I.fix(v0 + dv));
    });
    d.end = () => g.commit();
    return;
  }
  const { ts } = store.pick, list = T._snaps(), least = Math.min(...ts);
  live((e) => {
    const raw = Math.round(T.F(T.pos(e)[0]) - f0), dt = d.mods.shift ? 0 : Math.max(-least, raw + T._snap([key.t + raw], list)), dv = d.mods.ctrl ? 0 : diff(e);
    g.apply((z) => { const x = holder(z, id), keys = x.k[path], now = keys.filter((k) => ts.includes(k.t)).map((k) => ({ ...k, t: k.t + dt, v: I.fix(k.v + dv) })); x.k[path] = [...keys.filter((k) => !ts.includes(k.t) && !now.some((n) => n.t === k.t)), ...now].sort((a, b) => a.t - b.t); });
    store.pick = { kind: 'tkey', id, path, ts: ts.map((t) => t + dt) };
    return `${A.tc(key.t + dt)}　${I.text(I.fix(v0 + dv))}`;
  });
  d.end = () => { const p = store.pick; g.commit(); store.pick = p; store.emit('select'); };
}

/** 線の上で2回押したとき。点がなければ足し、あれば消す */
export function rideDouble(T, q) {
  const { A } = T, g = q.ride;
  if (g.key) { A.edit('キーフレームを消す', (z) => { const x = holder(z, g.id); delKey(x, g.path, g.key.t); tidy(x); }); A.store.choose(null); return; }
  const t = Math.max(0, Math.round(q.f));
  addKey(A, g, t);
  A.store.choose({ kind: 'tkey', id: g.id, path: g.path, ts: [t] });
}

/** トラックの線の出し方を選ぶ項目 */
export function lineItems(A, id) {
  const t = holder(A.s, id), put = (line) => A.edit('線の表示', (q) => { holder(q, id).line = line; }, { settle: false });
  return [{ text: 'クリップごとの音量', check: !t.line, run: () => put('') }, ...Object.entries(INFO).map(([path, { name }]) => ({ text: `トラック全体の${name}`, check: t.line === path, run: () => put(path) })), ...(t.k?.[t.line] ? [null, { text: `${INFO[t.line].name}の動きを消す`, icon: 'trash', danger: true, run: () => A.rides.toggle(id, t.line) }] : [])];
}

/** 線や点を右クリックしたとき */
export function rideMenu(T, e, q) {
  const { A } = T, g = q.ride, at = { x: e.clientX, y: e.clientY };
  if (g.key) { if (!(A.store.pick?.kind === 'tkey' && A.store.pick.id === g.id && A.store.pick.ts.includes(g.key.t))) A.store.choose({ kind: 'tkey', id: g.id, path: g.path, ts: [g.key.t] }); A.menu('key', e); return; }
  openMenu([{ text: 'ここに点を追加', icon: 'key', run: () => rideDouble(T, q) }, null, ...lineItems(A, g.id)], at);
}
