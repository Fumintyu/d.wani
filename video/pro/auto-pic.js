// 自動処理のうち、絵を調べるもの。動くものの追跡・手ぶれ補正・画面の形の作りかえ。

import { chase, cutsOf, Differ, gray, Interest, Motion, smooth, thin, Tracker, window1 } from './analyze.js';
import { evaluate } from './anim.js';
import { fxDefaults } from './fx.js';
import { Job, knob, line, looks } from './job.js';
import { createSeq, isVisual, newClip, srcAt, TEXT } from './model.js';
import * as O from './ops.js';
import { apply, fitted, matrixOf, stateAt } from './scene.js';
import { packPath, stabAt, stabPoint } from './stab.js';
import { prefs } from './store.js';
import { exact, nearFrame } from './time.js';
import { segment, select, toast } from './ui.js';
import { clamp, h, makeCanvas, uid } from './util.js';

const keep = (k, o) => prefs.autoSet?.[k] && Object.assign(o, prefs.autoSet[k]), save = (A, k, o) => A.store.pref('autoSet', { ...(prefs.autoSet || {}), [k]: o });
const undoable = (A, text, more) => toast(text, { action: { text: '元に戻す', run: () => A.store.undo() }, ...more });

/** 手ぶれ補正で、f コマ目の絵がどう動いているか。before を渡すと、そのエフェクトより前にかかるものだけを見る */
function shiftOf(A, c, m, before = null) {
  const fps = exact(A.s.fps), i = before ? c.fx.findIndex((e) => e.id === before) : c.fx.length, e = c.fx.slice(0, i < 0 ? c.fx.length : i).find((x) => x.type === 'stab' && x.on !== false && x.d);
  if (!e) return () => null;
  const a = srcAt(c, 0), b = srcAt(c, c.n / fps), ratio = m.h / m.w;
  return (f) => stabAt(e.d, { ...fxDefaults('stab'), ...evaluate(c, f - c.f + c.z).fx.find((x) => x.id === e.id)?.p }, { src: srcAt(c, (f - c.f) / fps), from: Math.min(a, b), to: Math.max(a, b), ratio });
}

/** 絵の上で四角を決める。box は { x, y（中心）, w, h }（0〜1） */
function boxPicker(canvas, box, { round = false } = {}) {
  const el = h('div', { class: 'au-box' + (round ? ' round' : '') }, ...['tl', 'tr', 'bl', 'br'].map((c) => h('i', { class: 'c-' + c, 'data-c': c }))), wrap = h('div', { class: 'au-frame' }, canvas, el), draw = () => { Object.assign(el.style, { left: (box.x - box.w / 2) * 100 + '%', top: (box.y - box.h / 2) * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%' }); };
  wrap.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault(); wrap.setPointerCapture(e.pointerId);
    const r = canvas.getBoundingClientRect(), at = (v) => [clamp((v.clientX - r.left) / r.width, 0, 1), clamp((v.clientY - r.top) / r.height, 0, 1)], [x0, y0] = at(e), was = { ...box }, c = e.target.dataset?.c, inside = Math.abs(x0 - box.x) < box.w / 2 && Math.abs(y0 - box.y) < box.h / 2;
    const from = c ? [c[1] === 'l' ? was.x + was.w / 2 : was.x - was.w / 2, c[0] === 't' ? was.y + was.h / 2 : was.y - was.h / 2] : [x0, y0];
    const go = (v) => {
      const [x, y] = at(v);
      if (!c && inside) { box.x = clamp(was.x + x - x0, was.w / 2, 1 - was.w / 2); box.y = clamp(was.y + y - y0, was.h / 2, 1 - was.h / 2); } else if (c || Math.hypot((x - x0) * r.width, (y - y0) * r.height) > 6) { const w = Math.max(0.015, Math.abs(x - from[0])), q = Math.max(0.015, Math.abs(y - from[1])); box.w = w; box.h = q; box.x = from[0] + (x < from[0] ? -w : w) / 2; box.y = from[1] + (y < from[1] ? -q : q) / 2; }
      draw();
    };
    const end = () => { wrap.removeEventListener('pointermove', go); };
    wrap.addEventListener('pointermove', go); wrap.addEventListener('pointerup', end, { once: true }); wrap.addEventListener('pointercancel', end, { once: true });
  });
  wrap.redraw = draw; draw();
  return wrap;
}

// ---- 動くものを追いかける --------------------------------------------------

/** クリップ c の f0 コマ目の box（元の絵での 0〜1）を、dir の向きに追いかける。[{ f, x, y, w, h }…] を返す */
async function follow(A, c, m, box, f0, f1, tick, view, onLost) {
  const fps = exact(A.s.fps), dir = f1 < f0 ? -1 : 1, n = Math.abs(f1 - f0), sub = clamp(Math.ceil((Math.abs(c.speed) * (m.fps || 30)) / fps / 1.6), 1, 8), times = [srcAt(c, (f0 - c.f) / fps)];
  for (let i = 1; i <= n * sub; i++) times.push(srcAt(c, (f0 - c.f + (dir * i) / sub) / fps));
  const out = [], side = clamp(Math.ceil(54 / Math.max(0.02, Math.min(box.w, (box.h * m.h) / m.w))), 384, 960); // 小さいものほど、細かい絵で見る
  let tr = null, lost = 0;
  for await (const q of looks(m, times, side)) {
    if (!tr) { tr = new Tracker(q.w, q.h, q.data, { x: box.x * q.w, y: box.y * q.h, w: box.w * q.w, h: box.h * q.h }); out.push({ f: f0, ...box, k: 1 }); } else {
      const r = tr.push(q.data);
      lost = r.lost;
      if (q.i % sub === 0) out.push({ f: f0 + (dir * q.i) / sub, x: r.x / q.w, y: r.y / q.h, w: r.w / q.w, h: r.h / q.h, k: r.k, lost: !!r.lost });
      if (lost > (fps * sub) / 2 || r.x < 0 || r.y < 0 || r.x > q.w || r.y > q.h) { onLost(out.at(-1).f); break; }
    }
    if (q.i % sub === 0) { if (view.width !== q.w) { view.width = q.w; view.height = q.h; } const x = view.getContext('2d'), b = tr.box; x.drawImage(q.canvas, 0, 0); x.strokeStyle = lost ? '#ff6a5c' : '#ffd94a'; x.lineWidth = Math.max(2, q.w / 240); x.strokeRect(b.x - b.w / 2, b.y - b.h / 2, b.w, b.h); }
    if (await tick(q.i / times.length)) break;
  }
  while (out.length > 1 && out.at(-1).lost) out.pop(); // 見失ってからの分は使わない
  return out;
}
/** ふるえを少しならして、キーフレームの数を減らす。keys は [[f, 値…]…] */
function tidy(list, pick, tol) {
  const cols = pick(list[0]).map((_, j) => smooth(list.map((q) => pick(q)[j]), 0.8));
  return thin(list.map((q, i) => [q.f, ...cols.map((l) => l[i])]), tol);
}
/** c の path に、f0〜f1 の間のキーフレームを入れ直す（その外側にあったものは残す） */
function lay(c, path, pts, f0, f1) {
  const t = (f) => f - c.f + c.z, old = (c.k[path] || []).filter((k) => k.t < t(f0) || k.t > t(f1));
  c.k[path] = [...old, ...pts.map(([f, v]) => ({ t: t(f), v, e: null }))].sort((a, b) => a.t - b.t);
}

export async function track(A, { mask = null, fx = null } = {}) {
  const { store } = A, sel = store.main, { s } = A, fps = exact(s.fps);
  if (!sel || !isVisual(sel) || sel.kind === 'adjust') { toast('追いかけたい動画か、くっつけたい文字・画像を選んでください。'); return; }
  // 文字や画像を選んでいるときは、その下に映っている動画の中のものを追いかける
  const over = sel.kind !== 'video', f = clamp(A.f, sel.f, O.endOf(sel) - 1), vs = O.tracksOf(s, 'v'), c = over ? vs.slice(0, vs.indexOf(O.find(s, sel.id).t)).reverse().filter((t) => !t.off).map((t) => O.clipAt(t, f)).find((x) => x?.kind === 'video' && !x.off) : sel, m = c && store.medias.get(c.media);
  if (!m) { toast(over ? 'この文字・画像の下に、動画がありません。動画に重なる位置へ再生ヘッドを動かしてください。' : '動画のファイルが見つかりません。', { bad: true }); return; }
  if (!c.speed) { toast('止めた絵は追いかけられません。'); return; }
  const o = { to: 'both', size: true, use: 'mosaic', put: 'keep' };
  keep('track', o);
  const job = new Job(A, over ? '動くものにくっつける' : '動くものを追いかける', { className: 'auto wide' }), at = shiftOf(A, c, m, fx), r = m.h / m.w, lo = over ? Math.max(c.f, sel.f) : c.f, hi = (over ? Math.min(O.endOf(c), O.endOf(sel)) : O.endOf(c)) - 1;
  let box = { x: 0.5, y: 0.5, w: Math.min(0.24, 0.24 * r * 1.0), h: Math.min(0.24, 0.24 / r) }, round = false, shape = null;
  if (mask) {
    const st = stateAt(c, f);
    shape = (fx ? st.fx.find((e) => e.id === fx)?.mask : st.masks)?.find((x) => x.id === mask);
    if (!shape) { job.close(); return; }
    let b = { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
    if (shape.shape === 'path') { const xs = shape.pts.map((p) => p.x), ys = shape.pts.map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); b = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }; }
    const [x, y] = stabPoint(at(f), [b.x, b.y], r, true);
    box = { x: clamp(x, 0.01, 0.99), y: clamp(y, 0.01, 0.99), w: clamp(b.w, 0.02, 1), h: clamp(b.h, 0.02, 1) }; round = shape.shape === 'ellipse';
  }
  const still = await job.run('絵を読んでいます…', async () => { for await (const q of looks(m, [srcAt(c, (f - c.f) / fps)], 1100)) { const v = makeCanvas(q.w, q.h); v.getContext('2d').drawImage(q.canvas, 0, 0); return v; } return null; });
  if (!still) return;
  const settings = () => {
    job.fill(h('p', { class: 'note' }, mask ? 'この枠の中のものを追いかけます。ずれているときは、枠を動かして合わせてください。' : over ? '文字や画像をくっつけたいものを、四角で囲んでください。' : '追いかけたいもの（顔・ナンバー・商品など）を、四角で囲んでください。'), boxPicker(still, box, { round }),
      !mask && !over && line('すること', select({ label: 'すること', items: [['mosaic', 'モザイクをかける'], ['blur', 'ぼかす'], ['around', 'まわりをぼかす'], ['spot', 'まわりを暗くする'], ['cut', 'そこだけ切り抜く'], ['text', '文字をくっつける']], get: () => o.use, set: (v) => { o.use = v; settings(); } })),
      (over || (!mask && o.use === 'text')) && line('置き方', select({ label: '置き方', items: [over && ['keep', 'いまの位置関係のまま'], ['top', 'すぐ上に置く'], ['on', '真ん中に重ねる']].filter(Boolean), get: () => (!over && o.put === 'keep' ? 'top' : o.put), set: (v) => { o.put = v; } })),
      line('追いかける向き', segment({ label: '追いかける向き', items: [['fwd', 'ここから先'], ['back', 'ここより前'], ['both', '前も後ろも']], get: () => o.to, set: (v) => { o.to = v; } })),
      line('大きさ', segment({ label: '大きさ', items: [[true, '近づいたら大きく'], [false, '変えない']], get: () => o.size, set: (v) => { o.size = v; } })),
      job.foot('追いかける', () => { go(); return false; }, { icon: 'track' }));
  };
  const go = async () => {
    save(A, 'track', o);
    const view = makeCanvas(16, 9), lost = [], list = await job.run('追いかけています…', async (tick) => {
      const a = o.to !== 'back' && f < hi, b = o.to !== 'fwd' && f > lo, all = (a ? hi - f : 0) + (b ? f - lo : 0) || 1;
      const ahead = a ? await follow(A, c, m, box, f, hi, (k) => tick((k * (hi - f)) / all), view, (x) => lost.push(x)) : [{ f, ...box, k: 1 }];
      const behind = b ? await follow(A, c, m, box, f, lo, (k) => tick(((a ? hi - f : 0) + k * (f - lo)) / all), view, (x) => lost.push(x)) : [];
      return [...behind.slice(1).reverse(), ...ahead];
    }, { view, stop: 'ここまでを使う', keep: true });
    if (!list) return;
    job.close();
    if (list.length < 2) { toast('追いかけられませんでした。もようのはっきりした所を、少し大きめに囲んでみてください。', { bad: true }); return; }
    // 手ぶれ補正で動いた分も足して、画面に出ている絵の中の位置にする
    const pts = list.map((q) => { const z = at(q.f), [x, y] = stabPoint(z, [q.x, q.y], r), k = o.size ? q.k : 1; return { ...q, x, y, k, w: box.w * k, h: box.h * k }; }), f0 = pts[0].f, f1 = pts.at(-1).f;
    if (over) attach(pts, sel.id); else if (!mask && o.use === 'text') { const [id] = A.over([newClip('text', { t: { ...TEXT, sh: 55, size: 6, s: 'ここに文字' }, n: f1 - f0 + 1, name: 'ここに文字' })], { label: '追いかける文字', f: f0 }); attach(pts, id); A.emit('typing', id); } else {
      let made = mask, holder = fx;
      A.edit('動くものを追いかける', (q) => {
        const d = O.find(q, c.id).c;
        if (!made) {
          const pad = { mosaic: 1.25, blur: 1.25, around: 1.3, spot: 1.3, cut: 1.1 }[o.use], mk = { id: uid(), on: true, shape: 'ellipse', mode: 'add', x: 0.5, y: 0.5, w: box.w * pad, h: box.h * pad, rot: 0, r: 0, f: o.use === 'mosaic' ? 6 : 24, ex: 0, op: 100, inv: o.use === 'around' || o.use === 'spot' };
          made = mk.id;
          if (o.use === 'cut') d.masks.push(mk); else { const type = o.use === 'mosaic' ? 'mosaic' : o.use === 'spot' ? 'hsl' : 'blur', e = { id: uid(), type, on: true, p: { ...fxDefaults(type), ...(o.use === 'mosaic' ? { size: Math.max(14, Math.round((Math.min(box.w * m.w, box.h * m.h) / Math.min(m.w, m.h)) * 1080 / 7)) } : o.use === 'spot' ? { s: -25, l: -55 } : { r: 42 }) }, mask: [mk] }; d.fx.push(e); holder = e.id; }
          for (const p of pts) { p.w *= pad; p.h *= pad; }
        }
        const path = `${holder ? `fx.${holder}.mask` : 'masks'}.${made}`;
        if (shape?.shape === 'path') {
          const keys = tidy(pts, (p) => [p.x, p.y, p.k], 0.0012), [bx, by] = stabPoint(at(f), [box.x, box.y], r);
          lay(d, path + '.pts', keys.map(([t, x, y, k]) => [t, shape.pts.map((p) => ({ ...p, x: x + (p.x - bx) * k, y: y + (p.y - by) * k, ...Object.fromEntries(['ix', 'iy', 'ox', 'oy'].filter((i) => p[i] !== undefined).map((i) => [i, p[i] * k])) }))]), f0, f1);
          return;
        }
        // 枠の中心と、追いかけた四角の中心のずれ（枠を動かして合わせたとき）は、そのまま保つ
        const pos = tidy(pts, (p) => [p.x, p.y], 0.0009);
        lay(d, path + '.x', pos.map(([t, x]) => [t, x]), f0, f1); lay(d, path + '.y', pos.map(([t, , y]) => [t, y]), f0, f1);
        if (o.size) { const z = tidy(pts, (p) => [p.w, p.h], 0.002); lay(d, path + '.w', z.map(([t, w]) => [t, w]), f0, f1); lay(d, path + '.h', z.map(([t, , q2]) => [t, q2]), f0, f1); }
      });
      store.select([c.id]);
      if (holder) A.emit('added', { id: holder, kind: 'fx' });
    }
    const end = lost.length ? `${lost.map((x) => A.tc(x)).join(' と ')} で見失ったので、そこで止めました。続きは、見失った所で枠を直してもう一度追いかけてください。` : '';
    undoable(A, `${((f1 - f0 + 1) / fps).toFixed(1)}秒分を追いかけました。${end}`, end ? { ms: 11000 } : {});
  };
  /** 文字や画像 id を、追いかけた点に合わせて動かす */
  const attach = (pts, id) => {
    const size = { w: m.w, h: m.h }, spot = (p) => { const st = stateAt(c, p.f), b = fitted(s, st, size), mt = matrixOf(s, st, b), [x, y] = apply(mt, (p.x - 0.5) * b.w, (p.y - 0.5) * b.h), top = apply(mt, (p.x - 0.5) * b.w, (p.y - p.h / 2 - 0.5) * b.h); return { f: p.f, x: x / s.w, y: y / s.h, top: top[1] / s.h, k: p.k }; }, l = pts.map(spot), me = l.find((p) => p.f === f) || l[0];
    A.edit('動くものにくっつける', (q) => {
      const d = O.find(q, id).c, st = stateAt(d, f), how = !over && o.put === 'keep' ? 'top' : o.put, hgt = (fitted(q, st, d.media ? store.medias.get(d.media) : null).h * Math.abs(st.uni ? st.sx : st.sy)) / 100 / q.h, base = how === 'on' ? [0, 0] : how === 'top' ? [0, me.top - me.y - hgt / 2 - 0.01] : [st.x + 0.5 - me.x, st.y + 0.5 - me.y], k0 = st.sx, k1 = st.sy, f0 = l[0].f, f1 = l.at(-1).f;
      const pos = tidy(l, (p) => [p.x - 0.5 + base[0] * (how === 'keep' ? 1 : p.k), p.y - 0.5 + base[1] * (o.size ? p.k : 1)], 0.0009);
      lay(d, 'x', pos.map(([t, x]) => [t, x]), f0, f1); lay(d, 'y', pos.map(([t, , y]) => [t, y]), f0, f1);
      if (o.size) { const z = tidy(l, (p) => [p.k], 0.004); lay(d, 'sx', z.map(([t, k]) => [t, Math.round(k0 * k * 10) / 10]), f0, f1); if (!st.uni) lay(d, 'sy', z.map(([t, k]) => [t, Math.round(k1 * k * 10) / 10]), f0, f1); }
    });
    store.select([id]);
  };
  settings();
}

// ---- 手ぶれ補正 ------------------------------------------------------------

/** 素材の a〜b 秒の画面の動きを調べる */
async function shake(m, a, b, tick, view) {
  const src = m.proxy || m, side = 480, k = Math.min(1, side / Math.max(m.w, m.h)), w = Math.round(m.w * k), h2 = Math.round(m.h * k), cv = makeCanvas(w, h2), x = cv.getContext('2d', { willReadFrequently: true }), mo = new Motion(w, h2), out = [];
  x.imageSmoothingQuality = 'medium';
  let last = -Infinity, wait = [], i = 0;
  for await (const q of src.frames(Math.max(w, h2), 2).canvases(Math.max(src.first, src.base + a), src.base + b)) {
    const t = q.timestamp - src.base;
    // 1秒に60コマなどの動画は、間のコマを飛ばして調べ、動きを半分ずつに分ける
    if (t - last < 1 / 33) { wait.push(t); continue; }
    last = t;
    x.drawImage(q.canvas, 0, 0, w, h2);
    const r = mo.push(gray(x.getImageData(0, 0, w, h2).data, new Uint8Array(w * h2))), n = wait.length + 1, each = { x: r.x / w / n, y: r.y / w / n, a: r.a / n, s: r.s / n };
    for (const u of wait) out.push({ t: u, ...each });
    wait = [];
    out.push({ t, ...each });
    if (r.fix) { const z = out.slice(-r.fix.n * n), q2 = z.length || 1; for (const u of z) { u.x += r.fix.x / w / q2; u.y += r.fix.y / w / q2; u.a += r.fix.a / q2; u.s += r.fix.s / q2; } }
    if (i++ % 4 === 0) { if (view.width !== w) { view.width = w; view.height = h2; } view.getContext('2d').drawImage(cv, 0, 0); }
    await tick(clamp((t - a) / (b - a || 1), 0, 1));
  }
  for (const u of wait) out.push({ t: u, x: 0, y: 0, a: 0, s: 0 });
  return out;
}

export async function stabilize(A, { ids = null } = {}) {
  const { store, s } = A, fps = exact(s.fps), l = (ids ? ids.map((id) => O.find(s, id)?.c).filter(Boolean) : store.clips).filter((c) => c.kind === 'video' && store.medias.get(c.media) && c.speed);
  if (!l.length) { toast('手ぶれをおさえたい動画を選んでください。'); return; }
  const o = { mode: 0, sm: 45, edge: 0 }, job = new Job(A, '手ぶれをおさえる');
  keep('stab', o);
  { const e = l[0].fx.find((x) => x.type === 'stab'); if (e) for (const k of ['mode', 'sm', 'edge']) o[k] = e.p[k] ?? o[k]; }
  const set = (k) => (v) => { o[k] = v; }, sec = l.reduce((a, c) => a + Math.abs(srcAt(c, c.n / fps) - srcAt(c, 0)), 0);
  const go = async () => {
    save(A, 'stab', o);
    const view = makeCanvas(16, 9), got = await job.run('カメラの動きを調べています…', async (tick) => {
      const out = new Map(), part = new Map();
      // 同じ素材を使っているクリップは、まとめて1回だけ調べる
      for (const c of l) { const m = store.medias.get(c.media), u = srcAt(c, 0), v = srcAt(c, c.n / fps), a = Math.max(0, Math.min(u, v) - 1), b = Math.min(m.duration, Math.max(u, v) + 1), q = part.get(m.id) || part.set(m.id, []).get(m.id), hit = q.find((x) => a <= x.b + 2 && b >= x.a - 2); if (hit) { hit.a = Math.min(hit.a, a); hit.b = Math.max(hit.b, b); hit.cs.push(c.id); } else q.push({ m, a, b, cs: [c.id] }); }
      const all = [...part.values()].flat(), total = all.reduce((a, x) => a + x.b - x.a, 0);
      let at = 0;
      for (const x of all) { const p = await shake(x.m, x.a, x.b, (k) => tick((at + k * (x.b - x.a)) / total), view); at += x.b - x.a; if (p.length > 1) { const d = packPath(p); for (const id of x.cs) out.set(id, d); } }
      return out;
    }, { view });
    if (!got) return;
    job.close();
    if (!got.size) { toast('動画が短すぎて、調べられませんでした。', { bad: true }); return; }
    let id = null;
    A.edit('手ぶれをおさえる', (q) => { for (const [cid, d] of got) { const c = O.find(q, cid)?.c; if (!c) continue; let e = c.fx.find((x) => x.type === 'stab'); if (!e) { e = { id: uid(), type: 'stab', on: true, p: fxDefaults('stab') }; c.fx.unshift(e); } Object.assign(e.p, o); e.d = d; id = e.id; } });
    A.emit('added', { id, kind: 'fx' });
    undoable(A, '手ぶれをおさえました。強さは「設定」のエフェクトで、いつでも変えられます。');
  };
  job.fill(h('p', { class: 'note' }, `カメラのゆれを調べて、絵をなめらかに動かします。${l.length > 1 ? `${l.length}個のクリップ・` : ''}合計${sec.toFixed(1)}秒分を調べます。`),
    line('動き', segment({ label: '動き', items: [[0, 'なめらかにする'], [1, 'その場に固定']], get: () => o.mode, set: set('mode') })), knob('なめらかさ', { min: 0, max: 100, get: () => o.sm, set: set('sm'), text: (v) => `${v}%` }),
    line('ふち', segment({ label: 'ふち', items: [[0, '拡大して隠す'], [2, '鏡のように埋める'], [1, '透明のまま']], get: () => o.edge, set: set('edge') })), job.foot('調べて、おさえる', () => { go(); return false; }, { icon: 'stab' }));
}

// ---- 画面の形を作りかえる --------------------------------------------------

const SHAPES = [['9:16', 'たて（9:16）', 1080, 1920], ['1:1', '正方形（1:1）', 1080, 1080], ['4:5', 'たて長（4:5）', 1080, 1350], ['16:9', '横（16:9）', 1920, 1080]];

export async function reframe(A) {
  const { store, s } = A, fps = exact(s.fps), now = s.w / s.h, items = SHAPES.filter((x) => Math.abs(x[2] / x[3] - now) > 0.02), o = { to: items[0][0], how: 'follow', sp: 1 };
  keep('reframe', o);
  if (!items.some((x) => x[0] === o.to)) o.to = items[0][0];
  if (!O.tracksOf(s, 'v').some((t) => t.clips.length)) { toast('映像のクリップがありません。'); return; }
  const job = new Job(A, 'たて動画・正方形に作りかえる'), sizeOf = (c) => (c.seq ? A.p.seqs.find((q) => q.id === c.seq) : store.medias.get(c.media));
  const go = async () => {
    save(A, 'reframe', o);
    const [, name, w, h2] = SHAPES.find((x) => x[0] === o.to), { id: _i, name: _n, ...rest } = structuredClone(s), q = { ...createSeq(), ...rest, id: uid(), name: `${s.name}（${name.replace(/（.*/, '')}）`, w, h: h2, fixed: true }, jobs = [];
    // クリップどうしの組などの印は、写した先で新しくする
    const fresh = new Map(), re = (k) => (k ? fresh.get(k) || fresh.set(k, uid()).get(k) : k);
    for (const t of q.tracks) { const id = uid(); if (q.tv === t.id) q.tv = id; if (q.ta === t.id) q.ta = id; t.id = id; for (const c of t.clips) { c.id = uid(); c.link = re(c.link); c.grp = re(c.grp); } }
    for (const t of q.tracks) for (const c of t.clips) {
      if (!['video', 'image', 'seq'].includes(c.kind)) continue;
      const size = sizeOf(c), st = evaluate(c, c.z + (c.n >> 1));
      if (!size) continue;
      const b = fitted(s, st, size), sx = st.sx / 100, sy = (st.uni ? st.sx : st.sy) / 100, full = Math.max((b.w * sx) / s.w, (b.h * sy) / s.h) > 0.9 && Math.abs(st.x) < 0.06 && Math.abs(st.y) < 0.06 && Math.abs(st.rot % 180) < 3;
      if (!full) continue; // 小さく重ねたもの（ワイプなど）は、位置の割合をそのまま使う
      if (o.how === 'blur') { c.fit = 'contain'; c.back = 'blur'; continue; }
      c.fit = 'cover'; c.back = '';
      if (o.how === 'follow' && !c.k.x && !c.k.y) { const B = fitted(q, { ...st, fit: 'cover' }, size), ox = (B.w * sx) / w, oy = (B.h * sy) / h2; if (ox > 1.03 || oy > 1.03) jobs.push({ c, size, ox, oy }); }
    }
    if (jobs.length) {
      const view = makeCanvas(16, 9), total = jobs.reduce((a, j) => a + j.c.n, 0), done = await job.run('写っているものを調べています…', async (tick) => {
        let at = 0;
        for (const { c, ox, oy } of jobs) {
          const m = store.medias.get(c.media), step = Math.max(1, Math.round(fps / 6)), horiz = ox - 1 >= oy - 1, over = horiz ? ox : oy, fs = []; for (let i = 0; i < c.n; i += step) fs.push(i);
          const pos = [], diff = [];
          let it = null, df = null;
          const see = (d, W, H, cv) => { it ||= new Interest(W, H); df ||= new Differ(W, H); const r = it.push(d), p = clamp(window1(horiz ? r.col : r.row, 1 / over), 0.5 / over, 1 - 0.5 / over); pos.push(p); diff.push(df.push(d)); if (view.width !== W) { view.width = W; view.height = H; } const x = view.getContext('2d'); x.drawImage(cv, 0, 0); x.fillStyle = 'rgba(0,0,0,.55)'; const a = p - 0.5 / over, b = p + 0.5 / over; if (horiz) { x.fillRect(0, 0, a * W, H); x.fillRect(b * W, 0, W, H); } else { x.fillRect(0, 0, W, a * H); x.fillRect(0, b * H, W, H); } };
          if (c.kind === 'video' && m && c.speed) { for await (const g of looks(m, fs.map((i) => srcAt(c, i / fps)), 192)) { see(g.data, g.w, g.h, g.canvas); await tick((at + (g.i * step)) / total); } } else if (c.kind === 'image' && m) { const pic = await m.photo(192), cv = makeCanvas(pic.width, pic.height), x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(pic, 0, 0); see(x.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, cv); } else { at += c.n; continue; }
          at += c.n;
          await tick(at / total);
          // 場面が変わる所で区切って、区切りごとになめらかにする
          const marks = [0, ...cutsOf(diff, 0.55, 2), pos.length], keys = [], val = (p) => clamp(-(p - 0.5) * over, -(over - 1) / 2, (over - 1) / 2);
          for (let i = 0; i + 1 < marks.length; i++) {
            const a = marks[i], b = marks[i + 1], part = pos.slice(a, b), sorted = [...part].sort((x, y) => x - y), lo = sorted[Math.floor((sorted.length - 1) * 0.1)], hi = sorted[Math.ceil((sorted.length - 1) * 0.9)];
            // あまり動かない場面では、カメラを止めておくほうが見やすい
            if (hi - lo < 0.1 || b - a < 4) { keys.push({ t: fs[a] + c.z, v: val(sorted[sorted.length >> 1]), e: 'hold' }); continue; }
            const med = part.map((_, j) => { const near = part.slice(Math.max(0, j - 2), j + 3).sort((x, y) => x - y); return near[near.length >> 1]; }), tau = ([0.9, 0.45, 0.2][o.sp] * fps) / step, sm = smooth(chase(med, 0.14 / over, tau), tau * 0.6), line2 = thin([...sm].map((p, j) => [fs[a + j] + c.z, val(p)]), 0.006);
            line2.forEach(([t, v], j) => keys.push({ t, v, e: j === line2.length - 1 ? 'hold' : null }));
          }
          const path = horiz ? 'x' : 'y';
          if (keys.every((k) => Math.abs(k.v - keys[0].v) < 1e-4)) c[path] = keys[0]?.v || 0; else c.k[path] = keys;
        }
        return true;
      }, { view });
      if (!done) return;
    }
    job.close();
    A.edit('画面の形を作りかえる', (_, p) => { p.seqs.push(q); });
    store.enter(q.id);
    toast(`「${q.name}」を作りました。元のシーケンスは、そのまま残っています。`, { action: { text: '元に戻る', run: () => store.enter(s.id) } });
  };
  const show = () => job.fill(h('p', { class: 'note' }, 'いまのシーケンスを写して、画面の形をかえたものを作ります。元のシーケンスは変わりません。'), line('画面の形', segment({ label: '画面の形', items: items.map((x) => [x[0], x[1]]), get: () => o.to, set: (v) => { o.to = v; } })),
    line('切り取り方', select({ label: '切り取り方', items: [['follow', '写っているものを追いかける'], ['center', 'まん中を切り取る'], ['blur', '全体を見せる（まわりはぼかし）']], get: () => o.how, set: (v) => { o.how = v; show(); } })),
    o.how === 'follow' && line('カメラの動き', segment({ label: 'カメラの動き', items: [[0, 'ゆっくり'], [1, 'ふつう'], [2, 'すばやく']], get: () => o.sp, set: (v) => { o.sp = v; } })), o.how === 'follow' && h('p', { class: 'note' }, '動き・輪郭・肌の色から、目立つものの位置を推測します。ちがう所が写ったときは、あとから「位置」のキーフレームで直せます。'),
    job.foot('作りかえる', () => { go(); return false; }, { icon: 'ratio' }));
  show();
}
