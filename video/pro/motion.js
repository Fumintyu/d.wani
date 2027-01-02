// 出てくるとき・消えるとき・出ている間の、えらぶだけの動き。
//
// 動きは { a 濃さ, s 大きさ, sx 横だけの大きさ, dx・dy ずれ, r 回転（度）, b ぼかし, wipe 見えている割合, hue 色 } で表す。
// dx・dy は、全体を動かすときは画面に対する量、1文字ずつのときは文字の大きさに対する量として使う。

import { exact } from './time.js';
import { clamp } from './util.js';

const out = (k) => 1 - (1 - k) ** 3, back = (k) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2;
const bounce = (k) => { const n = 7.5625, d = 2.75; if (k < 1 / d) return n * k * k; if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75; if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375; return n * (k -= 2.625 / d) * k + 0.984375; };
const elastic = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : 2 ** (-10 * k) * Math.sin(((k * 10 - 0.75) * 2 * Math.PI) / 3) + 1);
const rnd = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };

/** k が 0（隠れている）→ 1（いつもの姿） */
export const ENTER = [
  { id: 'fade', name: 'ふわっと', out: 'ふわっと', f: (k) => ({ a: k }) },
  { id: 'pop', name: 'ポンッ', out: 'しぼむ', f: (k, i, leave) => ({ a: Math.min(1, k * 3), s: leave ? k : back(k) }) },
  { id: 'rise', name: '下から', out: '下へ', f: (k) => ({ a: k, dy: 1 - out(k) }) },
  { id: 'sink', name: '上から', out: '上へ', f: (k) => ({ a: k, dy: out(k) - 1 }) },
  { id: 'left', name: '左から', out: '左へ', f: (k) => ({ a: k, dx: out(k) - 1 }) },
  { id: 'right', name: '右から', out: '右へ', f: (k) => ({ a: k, dx: 1 - out(k) }) },
  { id: 'drop', name: '落ちてくる', out: '落ちていく', f: (k, i, leave) => (leave ? { a: Math.min(1, k * 2), dy: (1 - k) ** 2 * 5 } : { a: Math.min(1, k * 4), dy: (bounce(k) - 1) * 5 }) },
  { id: 'zoom', name: 'ドーン', out: '大きくなって消える', f: (k) => ({ a: Math.min(1, k * 1.5), s: 1 + (1 - out(k)) * 1.6 }) },
  { id: 'bounce', name: 'ぼよん', out: 'ちぢむ', f: (k, i, leave) => ({ a: Math.min(1, k * 4), s: leave ? k * k : elastic(k) }) },
  { id: 'spin', name: 'まわって', out: 'まわって消える', f: (k) => ({ a: Math.min(1, k * 2), s: out(k), r: (out(k) - 1) * 270 }) },
  { id: 'flip', name: 'くるっと', out: 'くるっと消える', f: (k) => ({ a: Math.min(1, k * 4), sx: Math.max(0.001, out(k)) }) },
  { id: 'blur', name: 'ぼやけて', out: 'ぼやけて消える', f: (k) => ({ a: k, b: (1 - k) * 0.5 }) },
  { id: 'wipe', name: 'なぞるように', out: '消しゴムのように', whole: true, f: (k) => ({ wipe: k }) },
  { id: 'type', name: '1文字ずつ', out: '1文字ずつ消える', text: true, f: (k) => ({ a: k > 0 ? 1 : 0 }) },
  { id: 'scatter', name: 'ばらばらから', out: 'ちらばる', text: true, f: (k, i) => ({ a: Math.min(1, k * 2), dx: rnd(i, 1) * 3 * (1 - out(k)), dy: rnd(i, 2) * 3 * (1 - out(k)), r: rnd(i, 3) * 200 * (1 - out(k)) }) },
];
/** t は秒、i は文字の番号 */
export const LOOPS = [
  { id: 'float', name: 'ふわふわ', f: (t, i) => ({ dy: Math.sin(t * 2.4 + i * 0.6) * 0.14 }) },
  { id: 'wave', name: '波うつ', text: true, f: (t, i) => ({ dy: Math.sin(t * 6 - i * 0.7) * 0.16 }) },
  { id: 'jump', name: 'ぴょんぴょん', f: (t, i) => { const k = (((t * 1.6 - i * 0.12) % 1) + 1) % 1; return { dy: k < 0.5 ? -Math.sin(k * 2 * Math.PI) * 0.35 : 0 }; } },
  { id: 'pulse', name: 'ドクドク', f: (t, i) => ({ s: 1 + Math.max(0, Math.sin(t * 7.5 - i * 0.4)) ** 3 * 0.14 }) },
  { id: 'shake', name: 'ぶるぶる', f: (t, i) => { const n = Math.floor(t * 24); return { dx: rnd(n, i) * 0.05, dy: rnd(n, i + 9) * 0.05, r: rnd(n, i + 5) * 2.5 }; } },
  { id: 'swing', name: 'ゆらゆら', f: (t, i) => ({ r: Math.sin(t * 2.6 + i * 0.5) * 7 }) },
  { id: 'spin', name: 'くるくる', f: (t) => ({ r: (t * 120) % 360 }) },
  { id: 'blink', name: '点滅', f: (t) => ({ a: t % 0.9 < 0.55 ? 1 : 0.12 }) },
  { id: 'glow', name: 'ふわっと明滅', f: (t, i) => ({ a: 0.68 + 0.32 * Math.sin(t * 3.4 - i * 0.35) }) },
  { id: 'rainbow', name: 'にじ色', text: true, f: (t, i) => ({ hue: ((t * 90 + i * 24) % 360 + 360) % 360 }) },
];
const of = (list, id) => list.find((x) => x.id === id);

const add = (m, x) => {
  if (!x) return m;
  for (const k of ['a', 's', 'sx']) if (x[k] !== undefined) m[k] = (m[k] ?? 1) * x[k];
  for (const k of ['dx', 'dy', 'r', 'b']) if (x[k]) m[k] = (m[k] || 0) + x[k];
  if (x.wipe !== undefined) { m.wipe = Math.min(m.wipe ?? 1, x.wipe); m.back = x.back; }
  if (x.hue !== undefined) m.hue = x.hue;
  return m;
};

/** i 番目の文字が、いま何割まで来ているか。全体で n コマかけて、順番に始まる */
function step(u, n, i, count) {
  if (count <= 1) return clamp(u / n, 0, 1);
  const each = Math.min(n, Math.max(n * 0.45, 4)), from = ((n - each) * i) / (count - 1);
  return clamp((u - from) / each, 0, 1);
}

/** クリップ全体の動き。なければ null。u は先頭からのコマ数、n は長さ */
export function wholeMotion(c, u, n, fps, rest = false) {
  let m = null;
  const on = (x) => x && x.type && x.by !== 'char' && !of(x === c.al ? LOOPS : ENTER, x.type)?.text;
  if (!rest && on(c.ai) && u < c.ai.n) m = add(m || {}, of(ENTER, c.ai.type)?.f(clamp((u + 0.5) / Math.min(c.ai.n, n), 0, 1), 0, false));
  if (!rest && on(c.ao) && n - u <= c.ao.n) { const x = of(ENTER, c.ao.type)?.f(clamp((n - u - 0.5) / Math.min(c.ao.n, n), 0, 1), 0, true); m = add(m || {}, x && { ...x, back: true }); }
  if (!rest && on(c.al)) m = add(m || {}, of(LOOPS, c.al.type)?.f((u / exact(fps)) * (c.al.sp || 1), 0));
  return m;
}
/** 1文字ずつの動き。なければ null。textSprite の motion に渡せる関数を返す */
export function charMotion(c, u, n, fps, rest = false) {
  if (rest) return null;
  const on = (x, list) => x && x.type && (x.by === 'char' || of(list, x.type)?.text) && of(list, x.type);
  const a = on(c.ai, ENTER), b = on(c.ao, ENTER), l = on(c.al, LOOPS), go = a && u < c.ai.n, leave = b && n - u <= c.ao.n;
  if (!go && !leave && !l) return null;
  return (i, line, count) => {
    const m = { a: 1, s: 1 };
    if (go) { const len = Math.min(c.ai.n, n); add(m, a.f(a.id === 'type' ? (u >= (len * i) / Math.max(1, count) ? 1 : 0) : step(u + 0.5, len, i, count), i, false)); }
    if (leave) { const len = Math.min(c.ao.n, n); add(m, b.f(b.id === 'type' ? (n - u > (len * i) / Math.max(1, count) ? 1 : 0) : step(n - u - 0.5, len, count - 1 - i, count), i, true)); }
    if (l) add(m, l.f((u / exact(fps)) * (c.al.sp || 1), i));
    return m;
  };
}
