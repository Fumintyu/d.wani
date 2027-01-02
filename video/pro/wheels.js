// 色を調整するための、目で見て動かす部品（カラーホイール・カーブ・範囲）。

import { curveOf, hueCurve, spanCurve } from './grade.js';
import { clamp, h, rafOnce } from './util.js';

const hsl = (x, s = 1, l = 0.5) => `hsl(${x * 360} ${s * 100}% ${l * 100}%)`;
function canvasBox(cls, draw) {
  const cv = h('canvas', null), el = h('div', { class: cls }, cv), go = rafOnce(() => { const W = el.clientWidth, H = el.clientHeight, d = devicePixelRatio || 1; if (!W || !H) return; if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); } const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H); draw(g, W, H); });
  new ResizeObserver(go).observe(el);
  el.sync = go;
  return el;
}
/** 押している間の動きを受け取る */
function dragger(el, start) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const r = el.getBoundingClientRect(), at = (ev) => [ev.clientX - r.left, ev.clientY - r.top, ev], go = start(...at(e));
    if (!go) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    const move = (ev) => go.move?.(...at(ev)), up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); go.up?.(); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
}

/** カラーホイール。o … { label, get → [x, y] か [x, y, 明るさ], set, done }。lum を true にすると、明るさのつまみもつく */
export function wheel({ label, get, set, done, lum = true }) {
  const R = (W, H) => Math.min(W, H) / 2 - 9;
  const disk = canvasBox('wheel', (g, W, H) => {
    const r = R(W, H), x = W / 2, y = H / 2, ring = g.createConicGradient(0, x, y);
    for (let i = 0; i <= 12; i++) ring.addColorStop(i / 12, hsl((1 - i / 12) % 1, 0.72, 0.52));
    g.lineWidth = 6; g.strokeStyle = ring; g.beginPath(); g.arc(x, y, r + 3, 0, 7); g.stroke();
    g.save(); g.beginPath(); g.arc(x, y, r, 0, 7); g.clip();
    g.globalAlpha = 0.5; g.fillStyle = ring; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    const mid = g.createRadialGradient(x, y, 0, x, y, r); mid.addColorStop(0, '#2c302e'); mid.addColorStop(1, 'rgba(44,48,46,.25)'); g.fillStyle = mid; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,.14)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke(); g.restore();
    const [a, b] = get(), px = x + a * r, py = y - b * r;
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(px, py); g.stroke();
    g.beginPath(); g.arc(px, py, 5.5, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#111'; g.lineWidth = 1.5; g.stroke();
  });
  Object.assign(disk, { tabIndex: 0 }); disk.setAttribute('role', 'slider'); disk.setAttribute('aria-label', label); disk.dataset.tip = `${label}：ドラッグで色を足す。Shiftで少しずつ、ダブルクリックで戻す`;
  const put = (a, b) => { const v = [...get()], m = Math.hypot(a, b), k = m > 1 ? 1 / m : 1; v[0] = Math.round(a * k * 1000) / 1000; v[1] = Math.round(b * k * 1000) / 1000; set(v); disk.sync(); };
  dragger(disk, (x0, y0) => { const [a, b] = get(), r = R(disk.clientWidth, disk.clientHeight); return { move: (x, y, e) => { const k = (e.shiftKey ? 0.2 : 0.55) / r; put(a + (x - x0) * k, b - (y - y0) * k); }, up: done }; });
  disk.addEventListener('dblclick', () => { const v = [...get()]; v[0] = v[1] = 0; set(v); done?.(); disk.sync(); });
  disk.addEventListener('keydown', (e) => { const d = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const [a, b] = get(); put(a + d[0] * 0.02, b + d[1] * 0.02); done?.(); });
  if (!lum) return disk;
  const bar = canvasBox('wheel-l', (g, W, H) => { const v = get()[2] || 0, c = g.createLinearGradient(0, H, 0, 0); c.addColorStop(0, '#000'); c.addColorStop(1, '#eee'); g.fillStyle = c; g.beginPath(); g.roundRect(W / 2 - 3, 6, 6, H - 12, 3); g.fill(); const y = 6 + (1 - (v + 1) / 2) * (H - 12); g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.beginPath(); g.roundRect(1, y - 4, W - 2, 8, 3); g.fill(); g.stroke(); });
  bar.dataset.tip = `${label}の明るさ（ダブルクリックで戻す）`; bar.setAttribute('aria-label', `${label}の明るさ`);
  const lumTo = (v) => { const q = [...get()]; q[2] = Math.abs(v) < 0.02 ? 0 : Math.round(clamp(v, -1, 1) * 1000) / 1000; set(q); bar.sync(); };
  dragger(bar, (x0, y0) => { const v = get()[2] || 0; return { move: (x, y, e) => lumTo(v - ((y - y0) / (bar.clientHeight - 12)) * (e.shiftKey ? 0.6 : 2)), up: done }; });
  bar.addEventListener('dblclick', () => { lumTo(0); done?.(); });
  const box = h('div', { class: 'wheelbox' }, h('div', null, disk, bar), h('span', null, label));
  box.sync = () => { disk.sync(); bar.sync(); };
  return box;
}

/** 点を足し引きできるカーブ。kind … 'rgb'（斜めの線）・'hue'（色相が横軸。端がつながる）・'span'（横軸が明るさや彩度） */
export function curveEd({ label, kind, get, set, done, color = () => '#fff', back = null, hist = null, under = null }) {
  const P = 7, wrap = kind === 'hue', rgb = kind === 'rgb';
  let hot = -1;
  const X = (x, W) => P + x * (W - P * 2), Y = (y, H) => H - P - y * (H - P * 2);
  const el = canvasBox('curve ' + kind, (g, W, H) => {
    back?.(g, W, H, P);
    const bins = hist?.();
    if (bins) { g.fillStyle = 'rgba(255,255,255,.13)'; g.beginPath(); g.moveTo(X(0, W), Y(0, H)); bins.forEach((v, i) => g.lineTo(X(i / (bins.length - 1), W), Y(v, H))); g.lineTo(X(1, W), Y(0, H)); g.fill(); }
    g.strokeStyle = 'rgba(255,255,255,.1)'; g.lineWidth = 1; g.beginPath(); for (const k of [0, 0.25, 0.5, 0.75, 1]) { g.moveTo(X(k, W), P); g.lineTo(X(k, W), H - P); g.moveTo(P, Y(k, H)); g.lineTo(W - P, Y(k, H)); } g.stroke();
    for (const [pts, c] of under?.() || []) line(g, W, H, pts, c, 1);
    const pts = get();
    line(g, W, H, pts, color(), 2);
    pts.forEach(([x, y], i) => { g.beginPath(); g.arc(X(x, W), Y(y, H), i === hot ? 6 : 4.5, 0, 7); g.fillStyle = i === hot ? '#ffd94a' : '#fff'; g.fill(); g.strokeStyle = '#111'; g.lineWidth = 1; g.stroke(); });
  });
  function line(g, W, H, pts, c, w) { const f = rgb ? curveOf(pts) : wrap ? hueCurve(pts) : spanCurve(pts); g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (let i = 0; i <= 120; i++) { const y = Y(clamp(f(i / 120), 0, 1), H); i ? g.lineTo(X(i / 120, W), y) : g.moveTo(X(0, W), y); } g.stroke(); }
  el.setAttribute('role', 'group'); el.setAttribute('aria-label', label);
  const near = (x, y) => { const W = el.clientWidth, H = el.clientHeight; let best = -1, d0 = 12; get().forEach((q, i) => { const d = Math.hypot(X(q[0], W) - x, Y(q[1], H) - y); if (d < d0) { d0 = d; best = i; } }); return best; };
  const at = (x, y) => [clamp((x - P) / (el.clientWidth - P * 2), 0, 1), clamp((el.clientHeight - P - y) / (el.clientHeight - P * 2), 0, 1)];
  const R3 = (v) => Math.round(v * 1000) / 1000;
  dragger(el, (x, y) => {
    let i = near(x, y), pts = get().map((q) => [...q]);
    if (i < 0) { const [u, v] = at(x, y), p = [R3(u), R3(rgb ? (Math.abs(Y(curveOf(pts)(u), el.clientHeight) - y) < 14 ? curveOf(pts)(u) : v) : v)]; pts.push(p); pts.sort((a, b) => a[0] - b[0]); i = pts.indexOf(p); set(pts); }
    hot = i; el.sync();
    const base = pts, [x0, y0] = base[i], fix = rgb && (i === 0 || i === base.length - 1), [sx, sy] = at(x, y);

    return {
      move: (mx, my, ev) => {
        const [u, v] = at(mx, my), out = !fix && (my < -24 || my > el.clientHeight + 24), k = ev.shiftKey ? 0.25 : 1;
        if (out) { set(base.filter((_, j) => j !== i)); hot = -1; el.sync(); return; }
        const lo = i ? base[i - 1][0] + 0.01 : 0, hi = i < base.length - 1 ? base[i + 1][0] - 0.01 : 1, q = base.map((z) => [...z]);
        let ny = y0 + (v - sy) * k; if (!rgb && Math.abs(ny - 0.5) < 0.02) ny = 0.5;
        q[i] = [R3(clamp(x0 + (u - sx) * k, lo, hi)), R3(clamp(ny, 0, 1))];
        hot = i; set(q); el.sync();
      },
      up: () => { done?.(); el.sync(); },
    };
  });
  el.addEventListener('dblclick', (e) => { const r = el.getBoundingClientRect(), i = near(e.clientX - r.left, e.clientY - r.top), pts = get(); if (i < 0) return; if (rgb && (i === 0 || i === pts.length - 1)) return; set(pts.filter((_, j) => j !== i)); done?.(); hot = -1; el.sync(); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  return el;
}
/** 色相の帯（カーブの後ろに敷く）。mode … 'sat' 上ほどあざやか・'hue' 上下で色が変わる・'lum' 上ほど明るい */
export const hueBack = (mode) => (g, W, H, P) => { for (let x = P; x < W - P; x += 2) { const u = (x - P) / (W - P * 2), c = g.createLinearGradient(0, P, 0, H - P); for (const k of [0, 0.5, 1]) c.addColorStop(k, mode === 'hue' ? hsl((u + (0.5 - k) * 1 + 1) % 1, 0.55, 0.42) : mode === 'sat' ? hsl(u, (1 - k) * 0.85, 0.42) : hsl(u, 0.55, 0.16 + (1 - k) * 0.56)); g.fillStyle = c; g.globalAlpha = 0.62; g.fillRect(x, P, 2, H - P * 2); } g.globalAlpha = 1; };
export const grayBack = (sat) => (g, W, H, P) => { const c = g.createLinearGradient(P, 0, W - P, 0); if (sat) { c.addColorStop(0, '#5a5a5a'); c.addColorStop(1, '#a8413a'); } else { c.addColorStop(0, '#161616'); c.addColorStop(1, '#9a9a9a'); } g.globalAlpha = 0.5; g.fillStyle = c; g.fillRect(P, P, W - P * 2, H - P * 2); g.globalAlpha = 1; };

/** 範囲（とぼかし）を決める帯。get → { a, b, s }。wrap を true にすると、両端がつながる（色相） */
export function rangeEd({ label, get, set, done, paint, wrap = false }) {
  const P = 8;
  const el = canvasBox('range', (g, W, H) => {
    const { a, b, s } = get(), X = (v) => P + v * (W - P * 2);
    paint(g, P, 4, W - P * 2, H - 15);
    const draw = (o) => { g.fillStyle = 'rgba(255,255,255,.16)'; g.strokeStyle = '#fff'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(X(a - s + o), H - 11); g.lineTo(X(a + o), 4); g.lineTo(X(b + o), 4); g.lineTo(X(b + s + o), H - 11); g.fill(); g.stroke(); };
    g.save(); g.beginPath(); g.rect(P, 0, W - P * 2, H); g.clip(); draw(0); if (wrap) { draw(1); draw(-1); } g.restore();
    const m = (v, big) => { let u = wrap ? ((v % 1) + 1) % 1 : clamp(v, 0, 1); u = X(u); g.beginPath(); if (big) { g.moveTo(u, H - 10); g.lineTo(u - 5, H - 1); g.lineTo(u + 5, H - 1); } else g.arc(u, H - 5, 3, 0, 7); g.closePath(); g.fillStyle = big ? '#fff' : '#9aa39e'; g.fill(); };
    m(a, 1); m(b, 1); m(a - s); m(b + s);
  });
  el.setAttribute('aria-label', label); el.dataset.tip = `${label}：三角で範囲、丸でぼかし、中をドラッグで全体を動かす`;
  dragger(el, (x) => {
    const v0 = get(), { a, b, s } = v0, W = el.clientWidth - P * 2, U = (q) => (q - P) / W, u0 = U(x), near = (v) => { const d = Math.abs(v - u0); return wrap ? Math.min(d % 1, 1 - (d % 1)) : d; }, l = [['a', near(a)], ['b', near(b)], ['sa', near(a - s) + 0.004], ['sb', near(b + s) + 0.004]].sort((p, q) => p[1] - q[1])[0], what = l[1] * W < 9 ? l[0] : 'all', R3 = (v) => Math.round(v * 1000) / 1000;
    return { move: (mx) => { const d = U(mx) - u0; let n = { a, b, s }; if (what === 'a') n.a = Math.min(a + d, b - 0.005); else if (what === 'b') n.b = Math.max(b + d, a + 0.005); else if (what === 'sa') n.s = Math.max(0, s - d); else if (what === 'sb') n.s = Math.max(0, s + d); else { const w = b - a; n.a = wrap ? a + d : clamp(a + d, 0, 1 - w); n.b = n.a + w; } if (!wrap) { n.a = clamp(n.a, 0, 1); n.b = clamp(n.b, 0, 1); } else if (n.b - n.a > 1) return; n = { a: R3(n.a), b: R3(n.b), s: R3(clamp(n.s, 0, 0.5)) }; set(n); el.sync(); }, up: done };
  });
  return el;
}
export { hsl };
