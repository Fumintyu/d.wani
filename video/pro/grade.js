// カラー調整（明るさ・色・カーブ・カラーホイール・特定の色だけの補正）。
//
// 1つのシェーダーの中で、次の順に計算する。
//   ホワイトバランス → 露光量 → コントラスト → 明暗 → ルック（LUT） → 彩度 → 色あせ・色かぶり
//   → カーブ → カラーホイール → 特定の色だけの補正 → 周辺光量 → 粒子
// 使っていない部分は組み立てるときに外すので、軽い補正は軽いまま。

import { clamp } from './util.js';

const num = (k, name, min, max, def = 0, unit = '', step = 1) => ({ k, name, type: 'num', min, max, def, unit, step });
const LINE = [[0, 0], [1, 1]];

/** 設定できる項目。g は画面での区分け */
export const GRADE = [
  { g: 'basic', ...num('temp', '色温度', -100, 100) }, { g: 'basic', ...num('tint', '色かぶり補正', -100, 100) }, { g: 'basic', ...num('sat', '彩度', 0, 200, 100) }, { g: 'basic', ...num('vib', '自然な彩度', -100, 100) },
  { g: 'light', ...num('exp', '露光量', -5, 5, 0, '', 0.05) }, { g: 'light', ...num('con', 'コントラスト', -100, 100) }, { g: 'light', ...num('hi', 'ハイライト', -100, 100) }, { g: 'light', ...num('sh', 'シャドウ', -100, 100) }, { g: 'light', ...num('wh', '白レベル', -100, 100) }, { g: 'light', ...num('bl', '黒レベル', -100, 100) },
  { g: 'look', k: 'look', name: 'ルック', type: 'look', def: '' }, { g: 'look', ...num('lookA', 'ルックの強さ', 0, 150, 100, '%') }, { g: 'look', ...num('faded', '色あせたフィルム', 0, 100) }, { g: 'look', ...num('sharp', 'シャープ', -100, 100) },
  { g: 'look', k: 'ts', name: 'シャドウの色かぶり', type: 'wheel2', def: [0, 0] }, { g: 'look', k: 'th', name: 'ハイライトの色かぶり', type: 'wheel2', def: [0, 0] }, { g: 'look', ...num('tb', '色かぶりのバランス', -100, 100) },
  { g: 'curve', k: 'cm', name: 'RGBカーブ', type: 'curve', def: LINE }, { g: 'curve', k: 'cr', name: '赤カーブ', type: 'curve', def: LINE }, { g: 'curve', k: 'cg', name: '緑カーブ', type: 'curve', def: LINE }, { g: 'curve', k: 'cb', name: '青カーブ', type: 'curve', def: LINE },
  { g: 'curve', k: 'hs', name: '色相 vs 彩度', type: 'hue', def: [] }, { g: 'curve', k: 'hh', name: '色相 vs 色相', type: 'hue', def: [] }, { g: 'curve', k: 'hl', name: '色相 vs 明るさ', type: 'hue', def: [] }, { g: 'curve', k: 'ls', name: '明るさ vs 彩度', type: 'span', def: [] }, { g: 'curve', k: 'ss', name: '彩度 vs 彩度', type: 'span', def: [] },
  { g: 'wheel', k: 'ws', name: 'シャドウ', type: 'wheel', def: [0, 0, 0] }, { g: 'wheel', k: 'wm', name: 'ミッドトーン', type: 'wheel', def: [0, 0, 0] }, { g: 'wheel', k: 'wt', name: 'ハイライト', type: 'wheel', def: [0, 0, 0] },
  { g: 'sec', k: 'so', name: '特定の色だけ補正する', type: 'bool', def: false }, { g: 'sec', k: 'sk', name: '対象の色', type: 'key', def: [0.33, 0.08, 0.05, 0.15, 1, 0.08, 0.05, 1, 0.08] }, { g: 'sec', k: 'sinv', name: '対象を反転', type: 'bool', def: false }, { g: 'sec', k: 'sview', name: '対象の範囲を表示', type: 'bool', def: false },
  { g: 'sec', ...num('sexp', '明るさ', -3, 3, 0, '', 0.05) }, { g: 'sec', ...num('stemp', '色温度', -100, 100) }, { g: 'sec', ...num('stint', '色かぶり補正', -100, 100) }, { g: 'sec', ...num('scon', 'コントラスト', -100, 100) }, { g: 'sec', ...num('ssat', '彩度', 0, 200, 100) }, { g: 'sec', ...num('shue', '色相', -180, 180, 0, '°') },
  { g: 'vig', ...num('va', '周辺光量', -100, 100) }, { g: 'vig', ...num('vm', '中心の広さ', 0, 100, 50) }, { g: 'vig', ...num('vr', '丸さ', -100, 100) }, { g: 'vig', ...num('vf', 'ぼかし', 0, 100, 50) }, { g: 'vig', ...num('gr', '粒子', 0, 100) },
];
export const gradeDefaults = () => structuredClone(Object.fromEntries(GRADE.map((x) => [x.k, x.def])));
const DEF = gradeDefaults();
const same = (a, b) => a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
/** 何か変えてあるか */
export const isGraded = (p) => GRADE.some((x) => p[x.k] !== undefined && !same(p[x.k], x.def));

// ---- ルック（えらぶだけの色味） ----------------------------------------------

/** ホイール上の位置。h は色相（度）、m は強さ */
const at = (h, m) => [Math.cos((h * Math.PI) / 180) * m, Math.sin((h * Math.PI) / 180) * m];
const split = (m) => ({ ts: at(205, 0.34 * m), th: at(32, 0.36 * m) });
export const LOOKS = [
  { id: 'vivid', cat: '基本', name: 'あざやか', p: { con: 16, sat: 128, vib: 20, exp: 0.05 } },
  { id: 'clean', cat: '基本', name: '透明感', p: { exp: 0.22, temp: -8, sh: 24, con: -4, sat: 96, vib: 18, faded: 6 } },
  { id: 'food', cat: '基本', name: 'おいしそう', p: { temp: 22, sat: 122, exp: 0.18, con: 8, vib: 12 } },
  { id: 'warm', cat: '基本', name: 'あたたか', p: { temp: 40, sat: 106, exp: 0.06 } },
  { id: 'cool', cat: '基本', name: 'すずしげ', p: { temp: -40, con: 6, exp: 0.04 } },
  { id: 'soft', cat: '基本', name: 'ふんわり', p: { exp: 0.24, con: -16, sat: 92, faded: 35, temp: 8 } },
  { id: 'pastel', cat: '基本', name: 'パステル', p: { exp: 0.32, con: -26, sat: 84, sh: 36, faded: 30, th: at(330, 0.12) } },
  { id: 'crisp', cat: '基本', name: 'くっきり', p: { con: 30, sh: 16, hi: -18, vib: 24 } },
  { id: 'hdr', cat: '基本', name: 'ドラマチック', p: { sh: 62, hi: -62, con: 30, vib: 36 } },
  { id: 'film', cat: 'フィルム', name: 'フィルム', p: { con: 12, sat: 88, faded: 40, temp: 16 }, extra: { va: -30, gr: 35 } },
  { id: 'nega', cat: 'フィルム', name: 'ネガフィルム', p: { cm: [[0, 0.05], [0.25, 0.23], [0.7, 0.76], [1, 0.96]], sat: 92, temp: 10, ts: at(150, 0.14), th: at(40, 0.18) }, extra: { gr: 18 } },
  { id: 'posi', cat: 'フィルム', name: 'ポジフィルム', p: { cm: [[0, 0], [0.22, 0.14], [0.75, 0.84], [1, 1]], sat: 126, vib: 18, ts: at(230, 0.1) } },
  { id: 'retro', cat: 'フィルム', name: 'なつかし', p: { faded: 60, temp: 30, sat: 72 }, extra: { va: -22 } },
  { id: 'y70', cat: 'フィルム', name: '70年代', p: { faded: 46, temp: 34, tint: 8, sat: 82, con: 10, ts: at(20, 0.2), th: at(50, 0.3) }, extra: { va: -26, gr: 24 } },
  { id: 'y80', cat: 'フィルム', name: '80年代', p: { faded: 24, con: 14, sat: 118, ts: at(285, 0.3), th: at(190, 0.16) }, extra: { gr: 16 } },
  { id: 'instant', cat: 'フィルム', name: 'インスタント写真', p: { cr: [[0, 0.03], [0.5, 0.56], [1, 0.98]], cb: [[0, 0.16], [0.5, 0.5], [1, 0.84]], con: 8, sat: 90 }, extra: { va: -24 } },
  { id: 'matte', cat: 'フィルム', name: 'マット', p: { cm: [[0, 0.11], [0.25, 0.25], [0.75, 0.77], [1, 0.93]], sat: 86 } },
  { id: 'cinema', cat: '映画', name: 'シネマ', p: { con: 20, sat: 95, ...split(0.7) }, extra: { va: -30 } },
  { id: 'teal', cat: '映画', name: 'ティール＆オレンジ', p: { con: 22, sat: 104, vib: 10, ...split(1.35) } },
  { id: 'bleach', cat: '映画', name: 'ブリーチバイパス', p: { con: 48, sat: 46, hi: -10, sh: 8 } },
  { id: 'hard', cat: '映画', name: 'ハードボイルド', p: { con: 36, sat: 58, temp: -12, ts: at(210, 0.22), exp: -0.15 }, extra: { va: -34 } },
  { id: 'golden', cat: '映画', name: 'ゴールデンアワー', p: { temp: 44, tint: 6, con: 10, sat: 112, hi: -14, sh: 14, th: at(38, 0.34) } },
  { id: 'nordic', cat: '映画', name: '北欧', p: { temp: -18, sat: 74, con: 8, sh: 18, ts: at(200, 0.16), faded: 12 } },
  { id: 'matrix', cat: '映画', name: 'サイバー（緑）', p: { con: 26, sat: 70, ts: at(140, 0.44), th: at(110, 0.2), exp: -0.1 } },
  { id: 'neon', cat: '映画', name: 'ネオン', p: { con: 26, sat: 130, ts: at(262, 0.55), th: at(325, 0.26) } },
  { id: 'night', cat: '映画', name: '夜', p: { exp: -1.2, temp: -55, sat: 72, con: 14, ts: at(226, 0.42), th: at(214, 0.2) }, extra: { va: -40 } },
  { id: 'moon', cat: '映画', name: '月あかり', p: { exp: -0.8, temp: -34, sat: 30, con: 22, ts: at(228, 0.55), th: at(208, 0.24) }, extra: { va: -30 } },
  { id: 'horror', cat: '映画', name: 'こわい話', p: { exp: -0.35, con: 34, sat: 48, ts: at(165, 0.36), th: at(95, 0.12) }, extra: { va: -52, gr: 22 } },
  { id: 'sakura', cat: '季節', name: 'さくら', p: { exp: 0.2, con: -10, tint: 14, sat: 96, sh: 20, th: at(340, 0.22) } },
  { id: 'summer', cat: '季節', name: '夏', p: { exp: 0.1, con: 18, sat: 118, vib: 22, temp: -6, hs: [[0.55, 0.68]] } },
  { id: 'autumn', cat: '季節', name: '秋', p: { temp: 26, tint: 10, sat: 104, con: 10, hh: [[0.25, 0.28]], th: at(30, 0.2) } },
  { id: 'winter', cat: '季節', name: '冬', p: { temp: -26, exp: 0.14, sat: 78, con: 6, hi: 12 } },
  { id: 'mono', cat: '白黒', name: 'モノクロ', p: { sat: 0, con: 14 } },
  { id: 'noir', cat: '白黒', name: 'ノワール', p: { sat: 0, con: 52, exp: -0.15 }, extra: { va: -55 } },
  { id: 'silver', cat: '白黒', name: '銀塩', p: { sat: 0, cm: [[0, 0.06], [0.3, 0.27], [0.75, 0.82], [1, 0.97]] }, extra: { gr: 34, va: -20 } },
  { id: 'sepia', cat: '白黒', name: 'セピア', p: { sat: 0, faded: 15, ts: at(30, 0.72), th: at(40, 0.85) }, extra: { va: -28 } },
  { id: 'cyan', cat: '白黒', name: '青写真', p: { sat: 0, con: 10, ts: at(218, 0.8), th: at(200, 0.3) } },
  { id: 'cross', cat: 'とくしゅ', name: 'クロスプロセス', p: { cr: [[0, 0], [0.3, 0.2], [0.7, 0.84], [1, 1]], cg: [[0, 0], [0.3, 0.26], [0.7, 0.8], [1, 1]], cb: [[0, 0.18], [1, 0.82]], sat: 112 } },
  { id: 'infra', cat: 'とくしゅ', name: '赤外線', p: { hh: [[0.14, 0.3], [0.2, 0.16], [0.3, 0.08], [0.42, 0.2], [0.58, 0.5]], sat: 92, con: 12, hl: [[0.2, 0.7], [0.32, 0.8]] } },
  { id: 'dream', cat: 'とくしゅ', name: '夢の中', p: { exp: 0.28, con: -20, faded: 22, ts: at(280, 0.3), th: at(320, 0.16), sat: 106 } },
];
export const lookOf = (id) => LOOKS.find((x) => x.id === id) || null;

// ---- カーブ ----------------------------------------------------------------

/** 点を通る、行きすぎのないなめらかな曲線。x → y の関数を返す */
export function curveOf(points) {
  const p = [...points].sort((a, b) => a[0] - b[0]), n = p.length;
  if (!n) return () => 0.5;
  if (n === 1) return () => p[0][1];
  const d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
/** 色相のカーブ。端と端がつながっている。点から離れたところは動かさない */
export function hueCurve(points) {
  if (!points.length) return () => 0.5;
  const p = [...points].sort((a, b) => a[0] - b[0]), all = [];
  const far = 0.11;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length], gap = p.length === 1 ? 1 : (b[0] - a[0] + 1) % 1 || 1;
    all.push(a);
    if (gap > far * 2.2) all.push([a[0] + far, 0.5], [a[0] + gap - far, 0.5]);
  });
  const wrap = [...all.map(([x, y]) => [x - 1, y]), ...all, ...all.map(([x, y]) => [x + 1, y])].sort((a, b) => a[0] - b[0]);
  return curveOf(wrap.filter((a, i) => !i || a[0] - wrap[i - 1][0] > 1e-4));
}
/** 明るさ・彩度のカーブ。0.5 が「変えない」 */
export const spanCurve = (points) => (points.length ? curveOf([...(points[0][0] > 0.02 && !points.some((a) => a[0] < 0.02) ? [[0, 0.5]] : []), ...points, ...(points.some((a) => a[0] > 0.98) ? [] : [[1, 0.5]])]) : () => 0.5);

const N = 256;
function tableOf(p) {
  const out = new Float32Array(N * 3 * 4), c = ['cm', 'cr', 'cg', 'cb'].map((k) => curveOf(p[k]?.length ? p[k] : LINE)), h = ['hh', 'hs', 'hl'].map((k) => hueCurve(p[k] || [])), s = ['ls', 'ss'].map((k) => spanCurve(p[k] || []));
  for (let i = 0; i < N; i++) {
    const x = i / (N - 1), m = clamp(c[0](x), 0, 1);
    out.set([c[1](m), c[2](m), c[3](m), 1], i * 4);
    out.set([h[0](x), h[1](x), h[2](x), 1], (N + i) * 4);
    out.set([s[0](x), s[1](x), 0, 1], (N * 2 + i) * 4);
  }
  return out;
}

// ---- シェーダー ------------------------------------------------------------

const BODY = `
vec3 wb(vec3 c, float t, float g){ vec3 k = vec3(exp(t*.45+g*.14), exp(-g*.32), exp(-t*.6+g*.14)); return c*k/luma(k); }
vec3 contrast(vec3 x, float k){ if (k < 0.) return .5+(x-.5)*(1.+k*.62); float a = k*6.5; if (a < .01) return x; float lo = 1./(1.+exp(a*.5)), hi = 1.-lo; vec3 y = (1./(1.+exp(-a*(clamp(x,0.,1.)-.5)))-lo)/(hi-lo); return y+max(x-1.,0.); }
vec3 wheel(vec2 w){ float m = length(w); if (m < .0005) return vec3(0.); vec3 h = hue(fract(atan(w.y,w.x)/(2.*PI))); return (h-luma(h))*m; }
float band(float x, float c, float w, float s){ return 1.-smoothstep(w, w+s+.0005, abs(x-c)); }
vec3 grade(vec3 c){
#ifdef BASIC
  c = toGam(wb(toLin(c), temp, tint)*exp2(ev)); c = contrast(c, con);
  { float l = max(luma(c), 0.), q = min(l, 1.), n = l+sh*1.68*q*pow(1.-q,3.)+hi*1.68*(1.-q)*q*q*q; c *= n/max(l,.0008); c += bl*.16*pow(1.-clamp(c,0.,1.),vec3(6.)); c += wh*.28*pow(clamp(c,0.,1.),vec3(5.)); c = max(c, 0.); }
#endif
#ifdef LOOK
  { vec3 q = clamp(c,0.,1.); c += (texture(cube, (q*(cn-1.)+.5)/cn).rgb-q)*lookA; }
#endif
#ifdef BASIC
  { float l = luma(c); c = l+(c-l)*sat; float a = max(c.r,max(c.g,c.b)), b = min(c.r,min(c.g,c.b)), s = clamp((a-b)/max(a,.05),0.,1.); l = luma(c); c = l+(c-l)*(1.+vib*(vib > 0. ? (1.-s)*(1.-s*.5)*1.1 : .8*(1.-s*.3))); }
#endif
#ifdef TINT
  c = c*(1.-faded*.24)+faded*.13; { float l = clamp(luma(c)+tb*.35,0.,1.); c += wheel(ts)*.34*(1.-smoothstep(.0,.75,l))+wheel(th)*.34*smoothstep(.25,1.,l); }
#endif
#ifdef CURVES
  { vec3 q = clamp(c,0.,1.)*(255./256.)+.5/256.; c = vec3(texture(curves,vec2(q.r,.5/3.)).r, texture(curves,vec2(q.g,.5/3.)).g, texture(curves,vec2(q.b,.5/3.)).b); }
#endif
#ifdef HUES
  { vec3 h = rgb2hsl(clamp(c,0.,1.)), v = texture(curves, vec2(h.x*(255./256.)+.5/256., .5)).rgb; float l = luma(c), w = smoothstep(.02,.14,h.y*(1.-abs(2.*h.z-1.))); vec2 z = vec2(texture(curves, vec2(l*(255./256.)+.5/256., 2.5/3.)).r, texture(curves, vec2(h.y*(255./256.)+.5/256., 2.5/3.)).g);
    h.x = fract(h.x+(v.x-.5)*w); c = hsl2rgb(h); float m = luma(c); c += l-m; c = l+(c-l)*mix(1., v.y*2., w)*z.x*2.*z.y*2.; c *= 1.+(v.z-.5)*1.6*w*min(1.,h.y*1.5); }
#endif
#ifdef WHEELS
  { float l = clamp(luma(c),0.,1.), s = (1.-l)*(1.-l); c += (wheel(ws.xy)*.42+ws.z*.28)*s; c = pow(max(c,0.), exp2(-(wheel(wm.xy)*1.15+wm.z*.95))); c *= 1.+(wheel(wt.xy)*.75+wt.z*.55)*smoothstep(0.,1.,l); }
#endif
  return c;
}
`;
const DECL = `uniform sampler2D curves; uniform sampler3D cube; uniform float cn, lookA, temp, tint, ev, con, hi, sh, wh, bl, sat, vib, faded, sharp, tb, va, vm, vr, vf, gr, frame, U; uniform vec2 ts, th; uniform vec3 ws, wm, wt; uniform vec4 box;
uniform float sk[9]; uniform float sinv, sview, sexp, stemp, stint, scon, ssat, shue, slice;`;
const MAIN = `void main(){ vec4 s = un(texture(tex,uv)); vec3 c = s.rgb;
#ifdef SHARP
  { vec2 d = 1.2*U/res; vec3 b = (un(texture(tex,uv+vec2(d.x,0.))).rgb+un(texture(tex,uv-vec2(d.x,0.))).rgb+un(texture(tex,uv+vec2(0.,d.y))).rgb+un(texture(tex,uv-vec2(0.,d.y))).rgb)*.25; c += (c-b)*sharp*(sharp > 0. ? 1.9 : 1.); c = max(c,0.); }
#endif
  c = grade(c);
#ifdef SECOND
  { vec3 h = rgb2hsl(clamp(c,0.,1.)); float e = abs(fract(h.x-sk[0]+.5)-.5), k = (1.-smoothstep(sk[1], sk[1]+sk[2]+.0005, e))*smoothstep(sk[3]-sk[5]-.0005, sk[3], h.y)*(1.-smoothstep(sk[4], sk[4]+sk[5]+.0005, h.y))*smoothstep(sk[6]-sk[8]-.0005, sk[6], h.z)*(1.-smoothstep(sk[7], sk[7]+sk[8]+.0005, h.z)); if (sinv > .5) k = 1.-k;
    vec3 q = toGam(wb(toLin(c), stemp, stint)*exp2(sexp)); q = contrast(q, scon); vec3 g = rgb2hsl(clamp(q,0.,1.)); g.x = fract(g.x+shue); if (shue != 0.) q = hsl2rgb(g); float l = luma(q); q = l+(q-l)*ssat; c = mix(c, q, k); if (sview > .5) c = mix(vec3(.5), c, k); }
#endif
#ifdef VIG
  { vec2 as = res*box.zw, q = abs((uv-box.xy)/box.zw-.5)*2.; q *= mix(vec2(1.), as/max(as.x,as.y)*1.3, max(vr,0.)); float e = vr < 0. ? mix(2., 8., -vr) : 2., r = pow(pow(q.x+1e-5,e)+pow(q.y+1e-5,e), 1./e), R = vm*1.95, W = vf*.95+.003, k = smoothstep(R-W, R+W, r); c = va > 0. ? mix(c, vec3(1.), k*va) : c*(1.+va*.95*k); }
  if (gr > 0.) { vec2 i = floor(uv*res/max(1.,U*1.5)); float n = hash(i+mod(frame,997.)*17.3)+hash(i*1.37+mod(frame,997.)*31.7)-1.; c += n*gr*.16; }
#endif
  o = pre(vec4(clamp(c,0.,1.), s.a)); }`;
const LATTICE = 'void main(){ vec3 c = vec3((gl_FragCoord.xy-.5)/32., slice); o = vec4(clamp(grade(c),0.,1.), 1.); }';

const any = (p, keys) => keys.some((k) => !same(p[k], DEF[k]));
const USES = {
  BASIC: (p) => any(p, ['temp', 'tint', 'exp', 'con', 'hi', 'sh', 'wh', 'bl', 'sat', 'vib']), LOOK: (p) => !!p.look && p.lookA > 0, TINT: (p) => any(p, ['faded', 'ts', 'th']), CURVES: (p) => any(p, ['cm', 'cr', 'cg', 'cb']), HUES: (p) => any(p, ['hh', 'hs', 'hl', 'ls', 'ss']),
  WHEELS: (p) => any(p, ['ws', 'wm', 'wt']), SHARP: (p) => p.sharp !== 0, SECOND: (p) => p.so, VIG: (p) => p.va !== 0 || p.gr !== 0,
};

export class Grader {
  #g; #cubes = new Map(); #tables = new Map(); #flat = null;
  files = new Map(); // 読み込んだ .cube { n, data }

  constructor(g) { this.#g = g; }
  reset() { this.#cubes.clear(); this.#tables.clear(); this.#flat = null; }

  /** 何もしない LUT（ファイルが見つからないとき用） */
  get none() { return (this.#flat ||= Object.assign(this.#g.cube(2, new Float32Array([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1, (i >> 1) & 1, i >> 2, 1]))), { none: true })); }

  /** ルックの id から、3次元の色の表を用意する */
  cube(id) {
    const hit = this.#cubes.get(id);
    if (hit) return hit;
    const file = this.files.get(id), look = lookOf(id);
    if (!file && !look) return this.none;
    const t = file ? this.#g.cube(file.n, file.data) : this.#g.cube(33);
    if (look) {
      const p = { ...DEF, ...look.p };
      for (let z = 0; z < 33; z++) { const d = this.#g.slice(t, z); this.#run(p, null, d, { slice: z / 32 }, true); this.#g.gl.deleteFramebuffer(d.fb); }
    }
    this.#cubes.set(id, t);
    return t;
  }
  forget(id) { this.#cubes.delete(id); }

  #table(p) {
    const key = JSON.stringify(['cm', 'cr', 'cg', 'cb', 'hh', 'hs', 'hl', 'ls', 'ss'].map((k) => p[k]));
    let t = this.#tables.get(key);
    if (!t) {
      if (this.#tables.size > 24) { const [k, old] = this.#tables.entries().next().value; this.#g.drop(old); this.#tables.delete(k); }
      this.#tables.set(key, (t = this.#g.table(tableOf(p), N, 3)));
    }
    return t;
  }

  #run(p, l, dst, extra, lattice) {
    const on = Object.keys(USES).filter((k) => USES[k](p) && (!lattice || !['LOOK', 'SHARP', 'SECOND', 'VIG'].includes(k)));
    const cube = on.includes('LOOK') ? this.cube(p.look) : null, y = (k) => p[k] / 100;
    return this.#g.draw(`grade${lattice ? '-lattice' : ''}-${on.join('')}`, `${on.map((k) => `#define ${k}\n`).join('')}${DECL}${BODY}${lattice ? LATTICE : MAIN}`, {
      tex: l?.t, curves: on.includes('CURVES') || on.includes('HUES') ? this.#table(p) : null, cube, cn: cube?.n, lookA: cube?.none ? 0 : y('lookA'), temp: y('temp'), tint: y('tint'), ev: p.exp, con: y('con'), hi: y('hi'), sh: y('sh'), wh: y('wh'), bl: y('bl'), sat: y('sat'), vib: y('vib'), faded: y('faded'), sharp: y('sharp'), tb: y('tb'), ts: p.ts, th: p.th, ws: p.ws, wm: p.wm, wt: p.wt,
      va: y('va'), vm: y('vm'), vr: y('vr'), vf: y('vf'), gr: y('gr'), frame: l?.frame, U: l?.U, box: l?.box, sk: p.sk, sinv: p.sinv, sview: p.sview, sexp: p.sexp, stemp: y('stemp'), stint: y('stint'), scon: y('scon'), ssat: y('ssat'), shue: p.shue / 360, ...extra,
    }, dst);
  }

  /** 絵にカラー調整をかける。何も変えていなければ null */
  apply(l, params) {
    const p = { ...DEF, ...params };
    if (!Object.values(USES).some((f) => f(p))) return null;
    return this.#run(p, l, this.#g.target(l.w, l.h), {}, false);
  }
}

// ---- .cube ファイル --------------------------------------------------------

/** .cube（1次元・3次元）を読む */
export function parseCube(text) {
  let n1 = 0, n3 = 0, lo = [0, 0, 0], hi = [1, 1, 1];
  const v = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const w = line.split(/\s+/);
    if (w[0] === 'LUT_1D_SIZE') n1 = +w[1]; else if (w[0] === 'LUT_3D_SIZE') n3 = +w[1]; else if (w[0] === 'DOMAIN_MIN') lo = w.slice(1, 4).map(Number); else if (w[0] === 'DOMAIN_MAX') hi = w.slice(1, 4).map(Number);
    else if (/^[-+.\d]/.test(w[0]) && w.length >= 3) v.push([+w[0], +w[1], +w[2]]);
  }
  if (n3 >= 2 && n3 <= 129 && v.length >= n3 ** 3) {
    const data = new Float32Array(n3 ** 3 * 4);
    for (let i = 0; i < n3 ** 3; i++) { data.set(v[i], i * 4); data[i * 4 + 3] = 1; }
    if (lo.every((x) => x === 0) && hi.every((x) => x === 1)) return { n: n3, data };
    // 範囲が 0〜1 でない表は、0〜1 に合わせて取り直す
    const out = new Float32Array(data.length), at3 = (r, g, b, k) => data[(r + g * n3 + b * n3 * n3) * 4 + k];
    for (let b = 0, i = 0; b < n3; b++) for (let g = 0; g < n3; g++) for (let r = 0; r < n3; r++, i += 4) {
      const q = [r, g, b].map((x, j) => clamp(((x / (n3 - 1) - lo[j]) / (hi[j] - lo[j])) * (n3 - 1), 0, n3 - 1)), f = q.map(Math.floor), t = q.map((x, j) => x - f[j]), c = f.map((x) => Math.min(n3 - 1, x + 1));
      for (let k = 0; k < 3; k++) { let s = 0; for (let m = 0; m < 8; m++) s += at3(m & 1 ? c[0] : f[0], m & 2 ? c[1] : f[1], m & 4 ? c[2] : f[2], k) * (m & 1 ? t[0] : 1 - t[0]) * (m & 2 ? t[1] : 1 - t[1]) * (m & 4 ? t[2] : 1 - t[2]); out[i + k] = s; }
      out[i + 3] = 1;
    }
    return { n: n3, data: out };
  }
  if (n1 >= 2 && v.length >= n1) {
    const n = 33, data = new Float32Array(n ** 3 * 4), pick = (x, k) => { const q = clamp((x - lo[k]) / (hi[k] - lo[k]), 0, 1) * (n1 - 1), i = Math.min(n1 - 2, Math.floor(q)); return v[i][k] + (v[i + 1][k] - v[i][k]) * (q - i); };
    for (let b = 0, i = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, i += 4) data.set([pick(r / 32, 0), pick(g / 32, 1), pick(b / 32, 2), 1], i);
    return { n, data };
  }
  return null;
}
