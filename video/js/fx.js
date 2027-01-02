// 映像エフェクトの一覧。1つのエフェクトは、設定できる項目（p）と、GPUでの計算（glsl か run）でできている。
//
//  長さの単位は「短い辺を1080としたときの画素」。U を掛けると、いま描いている絵の画素数になる
//  after … ふちどりや影のように、マスクや切り抜きの後にかけるもの
//  pad   … 絵の外側へはみ出す幅。その分だけ余白を足してから計算する
//  anim  … 何も動かさなくても時間で変わるもの

import { SHARP } from './gpu.js';
import { GRADE } from './grade.js';

const num = (k, name, min, max, def, unit = '', step = 1) => ({ k, name, type: 'num', min, max, def, unit, step });
const ang = (k, name, def = 0, min = -360, max = 360) => ({ k, name, type: 'num', min, max, def, unit: '°', step: 1 });
const on = (k, name, def = false) => ({ k, name, type: 'bool', def });
const col = (k, name, def) => ({ k, name, type: 'color', def });
const pick = (k, name, items, def = 0) => ({ k, name, type: 'choice', items, def });
const pt = (k, name, def = [50, 50]) => ({ k, name, type: 'pt', def });

// ---- 何度も使う計算 --------------------------------------------------------

const DOWN = 'void main(){ vec2 h = .25/vec2(textureSize(tex,0))*sc; o = (texture(tex,uv+h)+texture(tex,uv-h)+texture(tex,uv+vec2(h.x,-h.y))+texture(tex,uv+vec2(-h.x,h.y)))*.25; }';
const GAUSS = `uniform vec2 dir; uniform float sigma;
void main(){ float s2 = 2.*sigma*sigma, w = 1.; vec4 c = texture(tex, uv); int n = int(ceil(sigma*1.35));
  for (int i=0;i<16;i++) { if (i>=n) break; float a = float(i)*2.+1., b = a+1., wa = exp(-a*a/s2), wb = exp(-b*b/s2), ws = wa+wb, f = (a*wa+b*wb)/ws;
    c += (texture(tex,uv+dir*f)+texture(tex,uv-dir*f))*ws; w += 2.*ws; }
  o = c/w; }`;
const CUBIC = `void main(){ vec2 s = vec2(textureSize(tex,0)), p = uv*s-.5, i = floor(p), f = p-i, f2 = f*f, f3 = f2*f;
  vec2 w0 = (1.-3.*f+3.*f2-f3)/6., w1 = (4.-6.*f2+3.*f3)/6., w2 = (1.+3.*f+3.*f2-3.*f3)/6., w3 = f3/6., g0 = w0+w1, g1 = w2+w3, h0 = (i-.5+w1/g0)/s, h1 = (i+1.5+w3/g1)/s;
  o = (texture(tex,h0)*g0.x+texture(tex,vec2(h1.x,h0.y))*g1.x)*g0.y+(texture(tex,vec2(h0.x,h1.y))*g0.x+texture(tex,h1)*g1.x)*g1.y; }`;

/** ぼかす。sx・sy は標準偏差（画素）。大きくぼかすときは、縮めてからぼかして戻す */
export function blur(g, src, sx, sy = sx) {
  let t = src, x = sx, y = sy;
  const own = [], next = (w, h) => { const d = g.target(w, h); own.push(d); return d; };
  while (Math.max(x, y) > 9) {
    const kx = x > 4.5 ? 2 : 1, ky = y > 4.5 ? 2 : 1;
    t = g.draw('down', `uniform vec2 sc;${DOWN}`, { tex: t, sc: [kx, ky] }, next(Math.ceil(t.w / kx), Math.ceil(t.h / ky)));
    x /= kx; y /= ky;
  }
  if (x > 0.2) t = g.draw('gauss', GAUSS, { tex: t, dir: [1 / t.w, 0], sigma: x }, next(t.w, t.h));
  if (y > 0.2) t = g.draw('gauss', GAUSS, { tex: t, dir: [0, 1 / t.h], sigma: y }, next(t.w, t.h));
  if (t.w !== src.w || t.h !== src.h) t = g.draw('cubic', CUBIC, { tex: t }, next(src.w, src.h));
  if (t === src) t = g.draw('copy1', 'void main(){ o = texture(tex,uv); }', { tex: src }, next(src.w, src.h));
  g.free(...own.filter((d) => d !== t));
  return t;
}

/** ふちまでの距離を求める（どんな太さのふちどりも、角までなめらかになる）。返り値の r・g がいちばん近い不透明な点 */
function nearest(g, src, reach) {
  const mk = () => g.target(src.w, src.h, 'full');
  let a = g.draw('jfa0', 'void main(){ vec2 d = 1./res; float k = texture(tex,uv).a; vec2 g = vec2(texture(tex,uv+vec2(d.x,0.)).a-texture(tex,uv-vec2(d.x,0.)).a, texture(tex,uv+vec2(0.,d.y)).a-texture(tex,uv-vec2(0.,d.y)).a); vec2 n = length(g) > .02 ? -normalize(g)*(k-.5) : vec2(0.); o = k > .15 ? vec4(uv*res+n, k, 1.) : vec4(-9999.,-9999.,k,1.); }', { tex: src }, mk()), b = mk();
  for (let s = 2 ** Math.ceil(Math.log2(Math.max(2, reach))); s >= 1; s /= 2) {
    g.draw('jfa', `uniform float s; void main(){ vec2 at = uv*res; vec4 m = texture(tex,uv); float d = distance(m.xy, at);
      for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) { vec2 q = texture(tex, uv+vec2(x,y)*s/res).xy; float e = distance(q, at); if (e < d) { d = e; m.xy = q; } } o = m; }`, { tex: a, s }, b);
    [a, b] = [b, a];
  }
  g.free(b);
  return a;
}

/** 複数回に分けて、なめらかに引きのばす（方向・ズーム・回転のぼかし用） */
function smear(g, src, name, body, uniforms, passes = 2) {
  let t = src;
  for (let i = 0; i < passes; i++) {
    const d = g.target(src.w, src.h);
    g.draw(name, `uniform float step_; uniform vec4 box; ${body} void main(){ vec4 c = vec4(0.); for (int i=0;i<16;i++) c += texture(tex, go(uv, ((float(i)+.5)/16.-.5)*step_)); o = c/16.; }`, { ...uniforms, tex: t, step_: 1 / 16 ** i }, d);
    if (t !== src) g.free(t);
    t = d;
  }
  return t;
}

// ---- エフェクト ------------------------------------------------------------

export const FX = [
  // ぼかし・シャープ
  { id: 'blur', cat: 'ぼかし・シャープ', name: 'ブラー（ガウス）', en: 'gaussian blur ぼかし', p: [num('r', 'ブラー', 0, 400, 20), pick('dir', '方向', ['水平と垂直', '水平', '垂直']), on('edge', 'エッジピクセルを繰り返す', true)],
    pad: (p, x) => (x.solid && p.edge ? 0 : p.r * 1.4), run: (g, l, p) => { const s = p.r * l.U * 0.5; return blur(g, l.t, p.dir === 2 ? 0 : s, p.dir === 1 ? 0 : s); } },
  { id: 'dirblur', cat: 'ぼかし・シャープ', name: 'ブラー（方向）', en: 'directional motion blur モーション', p: [ang('a', '方向'), num('len', 'ブラーの長さ', 0, 500, 40)], pad: (p, x) => (x.solid ? 0 : p.len / 2),
    run: (g, l, p) => smear(g, l.t, 'dirblur', 'uniform vec2 d; vec2 go(vec2 u, float k){ return u+d*k; }', { d: [(Math.cos(p.a * Math.PI / 180) * p.len * l.U) / l.w, (Math.sin(p.a * Math.PI / 180) * p.len * l.U) / l.h] }) },
  { id: 'zoomblur', cat: 'ぼかし・シャープ', name: 'ブラー（ズーム）', en: 'radial zoom blur 集中', p: [num('amt', '量', 0, 100, 20, '%'), pt('c', '中心')],
    run: (g, l, p) => smear(g, l.t, 'zoomblur', 'uniform vec2 c; uniform float amt; vec2 go(vec2 u, float k){ vec2 m = c*box.zw+box.xy; return m+(u-m)*(1.+(k-.5)*amt); }', { c: p.c.map((v) => v / 100), amt: p.amt / 100, box: l.box }) },
  { id: 'spin', cat: 'ぼかし・シャープ', name: 'ブラー（回転）', en: 'radial spin blur', p: [num('ang', '角度', 0, 180, 12, '°'), pt('c', '中心')],
    run: (g, l, p) => smear(g, l.t, 'spin', 'uniform vec2 c, size; uniform float ang; vec2 go(vec2 u, float k){ vec2 m = c*box.zw+box.xy; return m+rot(ang*k)*((u-m)*size)/size; }', { c: p.c.map((v) => v / 100), ang: (p.ang * Math.PI) / 180, size: [l.w, l.h], box: l.box }) },
  { id: 'sharpen', cat: 'ぼかし・シャープ', name: 'シャープ', en: 'sharpen unsharp mask アンシャープ くっきり', p: [num('amt', '量', 0, 400, 80, '%'), num('r', '半径', 0.3, 20, 1.5, '', 0.1)],
    run: (g, l, p) => { const b = blur(g, l.t, Math.max(0.3, p.r * l.U)), d = g.target(l.w, l.h); g.draw('unsharp', 'uniform sampler2D b; uniform float amt; void main(){ vec4 c = texture(tex,uv); vec3 s = c.rgb+(c.rgb-texture(b,uv).rgb)*amt; o = vec4(clamp(s, 0., max(c.a, 1e-4)), c.a); }', { tex: l.t, b, amt: p.amt / 100 }, d); g.free(b); return d; } },
  { id: 'tilt', cat: 'ぼかし・シャープ', name: 'ミニチュア（チルトシフト）', en: 'tilt shift', p: [num('pos', '位置', 0, 100, 50, '%'), num('w', 'くっきりの幅', 0, 100, 20, '%'), num('soft', 'なめらかさ', 1, 100, 30, '%'), ang('a', '傾き'), num('r', 'ブラー', 0, 100, 18), num('sat', '鮮やかさ', 0, 100, 25)],
    run: (g, l, p) => { const a = blur(g, l.t, p.r * l.U * 0.18), b = blur(g, l.t, p.r * l.U * 0.5), d = g.target(l.w, l.h);
      g.draw('tilt', `uniform sampler2D a, b; uniform vec4 box; uniform float pos, w, soft, ang, sat, asp; void main(){ vec2 q = (uv-box.xy)/box.zw-vec2(.5,pos); q.x *= asp; float y = abs((rot(-ang)*q).y), k = smoothstep(w*.5, w*.5+soft, y);
        vec4 c = mix(mix(texture(tex,uv), texture(a,uv), min(1.,k*3.)), texture(b,uv), smoothstep(.25,1.,k)); o = vec4(mix(vec3(luma(c.rgb)), c.rgb, 1.+sat), c.a); }`, { tex: l.t, a, b, box: l.box, pos: p.pos / 100, w: p.w / 100, soft: p.soft / 100, ang: (p.a * Math.PI) / 180, sat: p.sat / 100, asp: l.bw / l.bh }, d); g.free(a, b); return d; } },
  { id: 'mosaic', cat: 'ぼかし・シャープ', name: 'モザイク', en: 'mosaic pixelate ピクセル', p: [num('size', 'マスの大きさ', 2, 400, 40), pick('shape', '形', ['四角', '丸', '六角形'])],
    run: (g, l, p) => { const m = g.target(l.w, l.h, 'half', true), d = g.target(l.w, l.h); g.draw('copy1', 'void main(){ o = texture(tex,uv); }', { tex: l.t }, m); g.mips(m);
      g.draw('mosaic', `uniform float s; uniform int shape; uniform vec4 box; void main(){ vec2 m = (box.xy+box.zw*.5)*res, q = uv*res-m, c; float k = 1.;
        if (shape == 2) { vec2 r = vec2(1.,1.7320508)*s, h = r*.5, a = mod(q,r)-h, b = mod(q-h,r)-h; c = q-(dot(a,a)<dot(b,b)?a:b); } else c = (floor(q/s)+.5)*s;
        vec2 e = clamp((c+m)/res, box.xy+.5/res, box.xy+box.zw-.5/res); o = textureLod(tex, e, max(0., log2(s)-.5)); if (shape == 1) o *= clamp(s*.5-length(q-c)+.5, 0., 1.); }`, { tex: m, s: Math.max(1, p.size * l.U), shape: p.shape, box: l.box }, d); g.mips(m, false); g.free(m); return d; } },
  { id: 'smooth', cat: 'ぼかし・シャープ', name: 'なめらか肌・ノイズ軽減', en: 'bilateral denoise skin smoothing 美肌', p: [num('amt', '量', 0, 100, 50, '%'), num('r', '半径', 1, 30, 8)],
    glsl: `vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 s = c.rgb; float w = 1., sg = .02+p_amt*.0016; vec2 d = p_r*U/res/3.;
      for (int y=-3;y<=3;y++) for (int x=-3;x<=3;x++) { if (x==0 && y==0) continue; vec4 q = un(texture(tex, uv+vec2(x,y)*d)); vec3 e = q.rgb-c.rgb; float k = exp(-dot(e,e)/(2.*sg*sg))*exp(-float(x*x+y*y)/9.)*q.a; s += q.rgb*k; w += k; }
      return pre(vec4(mix(c.rgb, s/w, min(1.,p_amt*.02)), c.a)); }` },

  // カラー
  { id: 'color', cat: 'カラー', name: 'カラー（明るさ・色・カーブ）', en: 'lumetri color カラー補正', panel: 'color', p: GRADE, run: (g, l, p, x) => x.grade(l, p) },
  { id: 'lut', cat: 'カラー', name: 'LUT（.cubeファイル）', en: 'lut cube ルック', p: [{ k: 'id', name: 'LUT', type: 'lut', def: '' }, num('amt', '強さ', 0, 100, 100, '%')],
    run: (g, l, p, x) => { const c = x.lut(p.id), d = g.target(l.w, l.h); g.draw('lutfx', 'uniform sampler3D cube; uniform float n, amt; void main(){ vec4 c = un(texture(tex,uv)); vec3 q = texture(cube, (clamp(c.rgb,0.,1.)*(n-1.)+.5)/n).rgb; o = pre(vec4(mix(c.rgb, q, amt), c.a)); }', { tex: l.t, cube: c, n: c.n, amt: c.none ? 0 : p.amt / 100 }, d); return d; } },
  { id: 'hsl', cat: 'カラー', name: '色相・彩度・明度', en: 'hue saturation lightness カラーバランス HLS', p: [ang('h', '色相', 0, -180, 180), num('s', '彩度', -100, 100, 0), num('l', '明度', -100, 100, 0)],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 h = rgb2hsl(clamp(c.rgb,0.,1.)); h.x = fract(h.x+p_h/360.); vec3 r = hsl2rgb(h); r = mix(vec3(luma(r)), r, 1.+p_s*.01); r = p_l > 0. ? mix(r, vec3(1.), p_l*.01) : r*(1.+p_l*.01); return pre(vec4(clamp(r,0.,1.), c.a)); }' },
  { id: 'bw', cat: 'カラー', name: 'モノクロ', en: 'black and white 白黒', p: [num('amt', '強さ', 0, 100, 100, '%'), num('r', '赤の明るさ', -100, 100, 0), num('g', '緑の明るさ', -100, 100, 0), num('b', '青の明るさ', -100, 100, 0)],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 w = vec3(.2126,.7152,.0722)+vec3(p_r,p_g,p_b)*.006; float l = dot(c.rgb,w)/max(.2,w.r+w.g+w.b); return pre(vec4(mix(c.rgb, vec3(l), p_amt*.01), c.a)); }' },
  { id: 'tint', cat: 'カラー', name: '色かぶり（2色）', en: 'tint duotone デュオトーン', p: [col('c1', '黒をこの色に', '#14233f'), col('c2', '白をこの色に', '#ffe7c4'), num('amt', '強さ', 0, 100, 100, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); return pre(vec4(mix(c.rgb, mix(p_c1,p_c2,clamp(luma(c.rgb),0.,1.)), p_amt*.01), c.a)); }' },
  { id: 'gradmap', cat: 'カラー', name: 'グラデーションマップ（3色）', en: 'gradient map tritone', p: [col('c1', '暗い部分', '#1b0b3b'), col('c2', '中間', '#e0457b'), col('c3', '明るい部分', '#ffe66d'), num('amt', '強さ', 0, 100, 100, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); float l = clamp(luma(c.rgb),0.,1.); return pre(vec4(mix(c.rgb, l<.5 ? mix(p_c1,p_c2,l*2.) : mix(p_c2,p_c3,l*2.-1.), p_amt*.01), c.a)); }' },
  { id: 'invert', cat: 'カラー', name: '反転', en: 'invert ネガ', p: [pick('ch', 'チャンネル', ['RGB', '赤', '緑', '青', '明るさだけ']), num('amt', '強さ', 0, 100, 100, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 q = clamp(c.rgb,0.,1.), v = 1.-q; if (p_ch==1) v = vec3(v.r,q.gb); if (p_ch==2) v = vec3(q.r,v.g,q.b); if (p_ch==3) v = vec3(q.rg,v.b); if (p_ch==4) { vec3 h = rgb2hsl(q); h.z = 1.-h.z; v = hsl2rgb(h); } return pre(vec4(mix(c.rgb,v,p_amt*.01), c.a)); }' },
  { id: 'posterize', cat: 'カラー', name: 'ポスタリゼーション', en: 'posterize 階調', p: [num('n', '階調', 2, 32, 5)], glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); return pre(vec4(floor(clamp(c.rgb,0.,1.)*(p_n-.001)+.0)/(p_n-1.), c.a)); }' },
  { id: 'threshold', cat: 'カラー', name: 'しきい値（2階調）', en: 'threshold 二値化', p: [num('v', 'しきい値', 0, 100, 50, '%'), num('soft', 'なめらかさ', 0, 50, 1, '%'), col('c1', '暗い側', '#000000'), col('c2', '明るい側', '#ffffff')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); float s = p_soft*.01+.002, l = smoothstep(p_v*.01-s, p_v*.01+s, luma(c.rgb)); return pre(vec4(mix(p_c1,p_c2,l), c.a)); }' },
  { id: 'replace', cat: 'カラー', name: '色の置きかえ', en: 'change color replace', p: [col('from', '元の色', '#e03030'), col('to', '新しい色', '#3060e0'), num('tol', '範囲', 0, 100, 35, '%'), num('soft', 'なめらかさ', 0, 100, 30, '%')],
    glsl: `vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 h = rgb2hsl(clamp(c.rgb,0.,1.)), a = rgb2hsl(p_from), b = rgb2hsl(p_to); float d = abs(fract(h.x-a.x+.5)-.5)*2.*smoothstep(.02,.2,a.y)+abs(h.y-a.y)*.25+abs(h.z-a.z)*.18+(1.-smoothstep(.04,.18,h.y))*step(.15,a.y);
      float k = 1.-smoothstep(p_tol*.01, p_tol*.01+p_soft*.01+.01, d*1.6); vec3 r = vec3(fract(h.x+b.x-a.x), clamp(h.y*(b.y+.05)/(a.y+.05),0.,1.), clamp(h.z+(b.z-a.z)*.8,0.,1.)); return pre(vec4(mix(c.rgb, hsl2rgb(r), k), c.a)); }` },
  { id: 'leave', cat: 'カラー', name: '1色だけ残す', en: 'leave color 色抜き', p: [col('c', '残す色', '#e03030'), num('tol', '範囲', 0, 100, 25, '%'), num('soft', 'なめらかさ', 0, 100, 20, '%'), num('amt', 'ほかの色を抜く量', 0, 100, 100, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 h = rgb2hsl(clamp(c.rgb,0.,1.)), a = rgb2hsl(p_c); float d = abs(fract(h.x-a.x+.5)-.5)*2.+(1.-smoothstep(.05,.25,h.y)); float k = smoothstep(p_tol*.005, p_tol*.005+p_soft*.005+.01, d); return pre(vec4(mix(c.rgb, vec3(luma(c.rgb)), k*p_amt*.01), c.a)); }' },

  // キー合成
  { id: 'chroma', cat: 'キー合成', name: 'クロマキー（グリーンバック）', en: 'ultra key chroma key 透過 グリーンバック ブルーバック', p: [col('key', '消す色', '#00b140'), num('tol', '範囲', 0, 100, 40, '%'), num('soft', 'なめらかさ', 0, 100, 30, '%'), num('shrink', 'ふちを縮める', -10, 10, 0, '', 0.1), num('feather', 'ふちをぼかす', 0, 20, 0.6, '', 0.1), num('spill', '色かぶりを取る', 0, 100, 80, '%'), pick('view', '表示', ['合成', 'マット（白黒）'])],
    run: (g, l, p) => { const d = g.target(l.w, l.h); let m = g.target(l.w, l.h);
      g.draw('ck1', `uniform vec3 key; uniform float tol, soft; vec2 cc(vec3 c){ return vec2(dot(c,vec3(-.1146,-.3854,.5)), dot(c,vec3(.5,-.4542,-.0458))); }
        void main(){ vec4 c = un(texture(tex,uv)); vec2 k = cc(key), q = cc(c.rgb); float n = max(length(k),.02); vec2 a = k/n; float d = (dot(q,a)-abs(dot(q,vec2(-a.y,a.x)))*.9)/n, hi = mix(1.05,.06,tol), lo = hi-mix(.02,.55,soft)*hi; o = vec4(vec3(0.), c.a*(1.-smoothstep(max(lo,.01),hi,d))); }`, { tex: l.t, key: p.key, tol: p.tol / 100, soft: p.soft / 100 }, m);
      const f = Math.max(Math.abs(p.shrink), p.feather) * l.U; if (f > 0.15) { const b = blur(g, m, f * 0.8); g.free(m); m = b; }
      g.draw('ck2', `uniform sampler2D m; uniform vec3 key; uniform float sh, spill; uniform int view; void main(){ vec4 c = un(texture(tex,uv)); float a = texture(m,uv).a; if (sh > 0.) a = clamp((a-sh)/(1.-sh),0.,1.); if (sh < 0.) a = clamp(a/(1.+sh),0.,1.); a = min(a, c.a);
        vec3 r = c.rgb; int i = key.g >= key.r && key.g >= key.b ? 1 : key.b >= key.r ? 2 : 0; float top = i==1 ? max(r.r,r.b) : i==2 ? max(r.r,r.g) : max(r.g,r.b), ex = max(0., r[i]-top)*spill; r[i] -= ex; r += ex*.28; o = view==1 ? vec4(vec3(a),1.) : pre(vec4(r,a)); }`, { tex: l.t, m, key: p.key, sh: Math.max(-0.95, Math.min(0.95, p.shrink / (Math.abs(p.shrink) + 1.5))), spill: p.spill / 100, view: p.view }, d); g.free(m); return d; } },
  { id: 'lumakey', cat: 'キー合成', name: 'ルミナンスキー（明るさで消す）', en: 'luma key 輝度', p: [pick('mode', '消す部分', ['暗い部分', '明るい部分']), num('v', 'しきい値', 0, 100, 20, '%'), num('soft', 'なめらかさ', 0, 100, 15, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); float l = luma(un(c).rgb), k = smoothstep(p_v*.01-p_soft*.005, p_v*.01+p_soft*.005+.001, l); return c*(p_mode==0 ? k : 1.-k); }' },
  // 画面の座標で切り抜くので、描くのは render.js（apart … 1枚の絵にかける計算ではないもの）
  { id: 'matte', cat: 'キー合成', name: '別のトラックの形で切り抜く', en: 'track matte key トラックマットキー 文字の中に映像 型抜き クリッピングマスク', apart: true, p: [{ k: 'track', name: '形に使うトラック', type: 'track', def: '' }, pick('by', '見せる所', ['形のある所', '明るい所（白ほど見える）']), on('inv', '形をくり抜く（反対）')] },

  // 変形・ゆがみ
  { id: 'shake', cat: '変形・ゆがみ', name: '画面ゆれ', en: 'camera shake wiggle 手ぶれ 地震', anim: true, p: [num('amt', '強さ', 0, 200, 25), num('sp', '速さ', 0.5, 30, 8, '', 0.5), num('rot', '回転', 0, 20, 1.2, '°', 0.1), on('zoom', 'ふちが見えないように拡大', true)], pad: (p, x) => (x.solid ? 0 : p.amt),
    glsl: 'float sm(float t, float s){ return noise(vec2(t,s))*2.-1.; } vec4 fx(vec2 uv){ float t = time*p_sp; vec2 m = box.xy+box.zw*.5, d = vec2(sm(t,3.7)+sm(t*2.1,9.1)*.5, sm(t,21.3)+sm(t*2.1,33.)*.5)*p_amt*U*.66; float a = sm(t*.8,55.)*p_rot*PI/180., z = p_zoom > .5 ? 1.+p_amt*U*2./min(res.x*box.z,res.y*box.w)+abs(p_rot)*.03 : 1.; vec2 q = (rot(a)*((uv-m)*res)/z+d/z)/res+m; return p_zoom > .5 ? texture(tex,q) : at(q); }' },
  { id: 'stab', cat: '変形・ゆがみ', name: '手ぶれ補正', en: 'stabilizer warp 手振れ', made: 'stab', p: [pick('mode', '動き', ['なめらかにする', 'その場に固定（三脚のように）']), { ...num('sm', 'なめらかさ', 0, 100, 45, '%'), fixed: true }, pick('edge', 'ふち', ['拡大して隠す', '透明のまま', '鏡のように埋める']), { ...num('cap', '拡大の上限', 100, 200, 130, '%'), fixed: true }],
    run: (g, l, p, x) => { const c = x.stab?.(); if (!c) return null; const s = Math.sin(c.a), n = Math.cos(c.a);
      return g.draw('stab', `uniform vec4 box; uniform vec2 c; uniform mat2 m; uniform float z, k; uniform int edge; ${SHARP} void main(){ vec2 s = res*box.zw, q = m*(((uv-box.xy)/box.zw-.5)*s/z-c*s.x)/k, p = q/s+.5, d = min(p,1.-p)*s+.5; if (edge == 2) p = 1.-abs(1.-mod(p,2.)); o = cub(p*box.zw+box.xy); if (edge == 1) o *= clamp(min(d.x,d.y),0.,1.); }`, { tex: l.t, box: l.box, c: [c.x, c.y], m: [n, -s, s, n], z: c.zoom, k: c.k, edge: p.edge }, g.target(l.w, l.h)); } },
  { id: 'xf', cat: '変形・ゆがみ', name: 'トランスフォーム（ブレつき）', en: 'transform motion blur モーションブラー', p: [num('x', '位置 X', -200, 200, 0, '%', 0.1), num('y', '位置 Y', -200, 200, 0, '%', 0.1), num('sc', 'スケール', 0, 1000, 100, '%'), ang('rot', '回転', 0, -3600, 3600), num('skew', '歪曲', -80, 80, 0, '°'), num('op', '不透明度', 0, 100, 100, '%'), num('sh', 'シャッター角度（ブレ）', 0, 720, 180, '°')],
    run: (g, l, p, x) => { const d = g.clear(g.target(l.w, l.h)), n = p.sh > 0 && x.moving ? 16 : 1;
      for (let i = 0; i < n; i++) { const q = n > 1 ? x.at(((i + 0.5) / n - 0.5) * (p.sh / 360)) : p, s = Math.max(1e-4, q.sc / 100), a = (q.rot * Math.PI) / 180;
        g.draw('xf', `uniform vec2 d; uniform float s, a, sk, k; ${AT} void main(){ vec2 m = box.xy+box.zw*.5, q = rot(-a)*((uv-m)*res-d)/s; q.x += q.y*sk; o = at(q/res+m)*k; }`, { tex: l.t, box: l.box, d: [(q.x / 100) * l.w * l.box[2], (q.y / 100) * l.h * l.box[3]], s, a, sk: Math.tan((q.skew * Math.PI) / 180), k: q.op / 100 / n }, d, { blend: 'add' }); } return d; } },
  { id: 'tilt3d', cat: '変形・ゆがみ', name: '3D回転', en: 'basic 3d スウィベル チルト パース', p: [ang('ry', 'スウィベル（左右）', 25), ang('rx', 'チルト（上下）'), ang('rz', '回転'), num('dist', '遠近の強さ', 0, 100, 40, '%'), num('z', '拡大', 10, 300, 100, '%')], pad: (p, x) => 0.2 * Math.max(x.bw, x.bh),
    run: (g, l, p) => { const r = Math.PI / 180, [cx, sx, cy, sy, cz, sz] = [Math.cos(p.rx * r), Math.sin(p.rx * r), Math.cos(p.ry * r), Math.sin(p.ry * r), Math.cos(p.rz * r), Math.sin(p.rz * r)], k = (p.dist / 100) * 0.9, z = p.z / 100;
      const pts = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => { let x = a * l.bw, y = b * l.bh; [x, y] = [x * cz - y * sz, x * sz + y * cz]; let w = -x * sy; x *= cy; [y, w] = [y * cx - w * sx, y * sx + w * cx]; const q = z / (1 + (w / Math.max(l.bw, l.bh)) * k); return [(x * q) / l.bw / 2 + 0.5, (y * q) / l.bh / 2 + 0.5]; });
      return warp(g, l, pts); } },
  { id: 'corner', cat: '変形・ゆがみ', name: 'コーナーピン（4隅を動かす）', en: 'corner pin', p: [pt('tl', '左上', [0, 0]), pt('tr', '右上', [100, 0]), pt('bl', '左下', [0, 100]), pt('br', '右下', [100, 100])],
    pad: (p, x) => Math.max(0, ...['tl', 'tr', 'bl', 'br'].flatMap((k) => [(-p[k][0] / 100) * x.bw, (p[k][0] / 100 - 1) * x.bw, (-p[k][1] / 100) * x.bh, (p[k][1] / 100 - 1) * x.bh])),
    run: (g, l, p) => warp(g, l, ['tl', 'tr', 'bl', 'br'].map((k) => p[k].map((v) => v / 100))) },
  { id: 'mirror', cat: '変形・ゆがみ', name: 'ミラー', en: 'mirror 鏡 反射', p: [pt('c', '反射の中心'), ang('a', '反射角度')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw, q = (inb(uv)-p_c*.01)*s, n = rot(p_a*PI/180.)*vec2(1.,0.); float d = dot(q,n); if (d > 0.) q -= 2.*d*n; return texture(tex, outb(mirror(q/s+p_c*.01))); }' },
  { id: 'kaleido', cat: '変形・ゆがみ', name: '万華鏡', en: 'kaleidoscope', p: [num('n', '枚数', 2, 24, 6), ang('a', '回転'), num('z', '拡大', 20, 400, 100, '%'), pt('c', '中心')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw, q = (inb(uv)-.5)*s; float r = length(q)/(p_z*.01), a = atan(q.y,q.x)-p_a*PI/180., w = PI/p_n; a = abs(mod(a,2.*w)-w); return texture(tex, outb(mirror(vec2(cos(a),sin(a))*r/s+p_c*.01)))*step(0., r); }' },
  { id: 'lens', cat: '変形・ゆがみ', name: 'レンズ補正・魚眼', en: 'lens distortion fisheye 歪み', p: [num('amt', '曲がり', -100, 100, 40), num('z', '拡大', 20, 300, 100, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw, q = (inb(uv)-.5)*s/length(s)*2./(p_z*.01); float r = length(q), k = p_amt*.01; float j = pow(max(k,0.),.6)*1.28, f = k > 0. ? (r > .0001 ? tan(min(r*j,1.5))/(r*tan(j)) : j/tan(j)) : 1.-k*.55*(r*r-1.)*-1.; return at(outb(q*f*length(s)*.5/s+.5)); }' },
  { id: 'bulge', cat: '変形・ゆがみ', name: 'ふくらみ・つまみ', en: 'bulge pinch spherize 球面', p: [num('amt', '量', -100, 100, 50), num('r', '半径', 1, 150, 45, '%'), pt('c', '中心')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw; vec2 q = (inb(uv)-p_c*.01)*s; float R = p_r*.01*min(s.x,s.y), d = length(q)/R; if (d < 1.) q *= pow(max(d,.001), p_amt*.01*(1.-d)*1.2); return at(outb(q/s+p_c*.01)); }' },
  { id: 'twirl', cat: '変形・ゆがみ', name: 'うずまき', en: 'twirl', p: [ang('a', '角度', 120, -1440, 1440), num('r', '半径', 1, 200, 60, '%'), pt('c', '中心')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw, q = (inb(uv)-p_c*.01)*s; float R = p_r*.01*min(s.x,s.y), k = max(0., 1.-length(q)/R); return at(outb(rot(p_a*PI/180.*k*k)*q/s+p_c*.01)); }' },
  { id: 'wave', cat: '変形・ゆがみ', name: '波形ワープ', en: 'wave warp なみ', anim: true, p: [num('amp', '高さ', 0, 300, 16), num('len', '幅', 10, 2000, 260), ang('a', '方向', 90), num('sp', '速さ', -10, 10, 0.6, '', 0.1)], pad: (p, x) => (x.solid ? 0 : p.amp),
    glsl: 'vec4 fx(vec2 uv){ vec2 d = rot(p_a*PI/180.)*vec2(1.,0.), q = inb(uv)*res*box.zw; float w = sin((dot(q,d)/(p_len*U)-time*p_sp)*2.*PI)*p_amp*U; return soft(uv+vec2(-d.y,d.x)*w/res); }' },
  { id: 'ripple', cat: '変形・ゆがみ', name: '波紋', en: 'ripple 水面', anim: true, p: [num('amp', '高さ', 0, 200, 14), num('len', '幅', 10, 1000, 120), num('sp', '速さ', -10, 10, 1, '', 0.1), num('r', '広がり', 1, 200, 80, '%'), pt('c', '中心')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw, q = (inb(uv)-p_c*.01)*s; float r = length(q), k = smoothstep(1.,.2, r/(p_r*.01*length(s)*.5)); return soft(uv+normalize(q+.0001)*sin((r/(p_len*U)-time*p_sp)*2.*PI)*p_amp*U*k/res); }' },
  { id: 'turb', cat: '変形・ゆがみ', name: 'ゆらぎ（タービュレント）', en: 'turbulent displace 陽炎 水中', anim: true, p: [num('amt', '量', 0, 300, 30), num('size', '大きさ', 5, 1000, 180), num('sp', '速さ', 0, 10, 0.6, '', 0.1)], pad: (p, x) => (x.solid ? 0 : p.amt),
    glsl: 'vec4 fx(vec2 uv){ vec2 q = uv*res/(p_size*U); float t = time*p_sp; vec2 d = vec2(fbm(q+vec2(t,t*.7)), fbm(q+vec2(41.3-t*.6,t+17.)))*2.-.95; return soft(uv+d*p_amt*U/res); }' },
  { id: 'tile', cat: '変形・ゆがみ', name: '並べる（タイル）', en: 'replicate offset motion tile 複製', p: [num('nx', '横の数', 1, 12, 2), num('ny', '縦の数', 1, 12, 2), on('m', '1つおきに反転', false), num('ox', '横へずらす', -500, 500, 0, '%'), num('oy', '縦へずらす', -500, 500, 0, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec2 q = inb(uv)*vec2(p_nx,p_ny)+vec2(p_ox,p_oy)*.01, i = floor(q); q = p_m > .5 ? mirror(q) : fract(q); vec2 k = step(0.,inb(uv))*step(inb(uv),vec2(1.)); return textureGrad(tex, outb(clamp(q,.5/(res*box.zw),1.-.5/(res*box.zw))), dFdx(uv)*p_nx, dFdy(uv)*p_ny)*k.x*k.y; }' },
  { id: 'round', cat: '変形・ゆがみ', name: '角を丸くする', en: 'round corners 角丸', stage: 'mask', p: [num('r', '丸さ', 0, 100, 20, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec2 s = res*box.zw*.5, q = abs((inb(uv)-.5)*s*2.); float r = p_r*.01*min(s.x,s.y); vec2 d = q-s+r; float e = length(max(d,0.))+min(max(d.x,d.y),0.)-r; return texture(tex,uv)*clamp(.5-e,0.,1.); }' },

  // スタイライズ
  { id: 'shadow', cat: 'スタイライズ', name: 'ドロップシャドウ', en: 'drop shadow 影', after: true, p: [col('c', '色', '#000000'), num('op', '不透明度', 0, 100, 60, '%'), ang('a', '方向', 90), num('d', '距離', 0, 500, 14), num('soft', 'やわらかさ', 0, 300, 24), on('only', '影だけ表示')], pad: (p) => p.d + p.soft * 1.4,
    run: (g, l, p) => { const b = blur(g, l.t, p.soft * l.U * 0.5), d = g.target(l.w, l.h), a = (p.a * Math.PI) / 180; g.draw('shadow', 'uniform sampler2D b; uniform vec2 d; uniform vec3 c; uniform float op, only; void main(){ vec4 s = texture(tex,uv)*(1.-only); float a = texture(b,uv-d).a*op; o = s+vec4(c,1.)*a*(1.-s.a); }', { tex: l.t, b, d: [(Math.cos(a) * p.d * l.U) / l.w, (Math.sin(a) * p.d * l.U) / l.h], c: p.c, op: p.op / 100, only: p.only }, d); g.free(b); return d; } },
  { id: 'outline', cat: 'スタイライズ', name: 'ふちどり（境界線）', en: 'stroke outline border 輪郭線', after: true, p: [col('c', '色', '#ffffff'), num('w', '太さ', 0, 200, 10, '', 0.5), num('soft', 'やわらかさ', 0, 100, 0), num('op', '不透明度', 0, 100, 100, '%')], pad: (p) => p.w + p.soft + 2,
    run: (g, l, p) => { const n = nearest(g, l.t, (p.w + p.soft) * l.U + 2), d = g.target(l.w, l.h); g.draw('outline', 'uniform sampler2D n; uniform vec3 c; uniform float w, soft, op; void main(){ vec4 s = texture(tex,uv); float e = distance(texture(n,uv).xy, uv*res), k = soft > .5 ? 1.-smoothstep(w, w+soft, e) : clamp(w-e+.5,0.,1.); o = s+vec4(c,1.)*k*op*(1.-s.a); }', { tex: l.t, n, c: p.c, w: p.w * l.U, soft: p.soft * l.U, op: p.op / 100 }, d); g.free(n); return d; } },
  { id: 'glow', cat: 'スタイライズ', name: 'グロー（光らせる）', en: 'glow bloom ネオン ブルーム', after: true, p: [num('th', 'しきい値', 0, 100, 55, '%'), num('r', '広がり', 1, 400, 60), num('amt', '強さ', 0, 400, 70, '%'), on('tint', '色をつける'), col('c', '光の色', '#7df9ff')], pad: (p, x) => (x.solid ? 0 : p.r * 1.3),
    run: (g, l, p) => { const a = g.target(l.w, l.h), d = g.target(l.w, l.h); g.draw('glow1', 'uniform float th, tint; uniform vec3 c; void main(){ vec4 s = texture(tex,uv); vec3 q = un(s).rgb; float m = max(q.r,max(q.g,q.b)), k = smoothstep(th, min(1.,th+.25)+.001, m+.0001)*s.a; o = vec4(mix(q, c*max(m,.35), tint)*k, k); }', { tex: l.t, th: p.th / 100, tint: p.tint, c: p.c }, a);
      const b = [0.12, 0.3, 0.62].map((k) => blur(g, a, Math.max(0.5, p.r * l.U * k))); g.draw('glow2', 'uniform sampler2D a, b, c; uniform float amt; void main(){ vec4 s = texture(tex,uv); vec3 q = (texture(a,uv).rgb*.45+texture(b,uv).rgb*.6+texture(c,uv).rgb*.75)*amt; float e = clamp(max(q.r,max(q.g,q.b)),0.,1.); vec3 r = s.rgb+q*(1.-clamp(s.rgb,0.,1.)*.65); o = vec4(r, s.a+(1.-s.a)*e); }', { tex: l.t, a: b[0], b: b[1], c: b[2], amt: p.amt / 100 }, d); g.free(a, ...b); return d; } },
  { id: 'edge', cat: 'スタイライズ', name: '輪郭検出・えんぴつ画', en: 'find edges sketch 線画', p: [pick('mode', '見え方', ['えんぴつ', '黒地に白', 'ネオン', '元の絵に重ねる']), num('amt', '強さ', 0, 400, 130, '%'), num('w', '線の太さ', 0.5, 6, 1.4, '', 0.1)],
    glsl: `float L(vec2 q){ return luma(un(texture(tex,q)).rgb); } vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec2 d = p_w*U/res; float a=L(uv-d),b=L(uv+vec2(0,-d.y)),e=L(uv+vec2(d.x,-d.y)),f=L(uv+vec2(-d.x,0)),g=L(uv+vec2(d.x,0)),h=L(uv+vec2(-d.x,d.y)),i=L(uv+vec2(0,d.y)),j=L(uv+d);
      float m = length(vec2((e+2.*g+j)-(a+2.*f+h), (h+2.*i+j)-(a+2.*b+e)))*p_amt*.01, k = clamp(m,0.,1.); vec3 r; if (p_mode==0) { float n = hash(floor(uv*res/max(1.,U*1.5)))*.10; r = vec3(1.-k)*(.93+.07*luma(c.rgb))-n*k+.02; } else if (p_mode==1) r = vec3(k); else if (p_mode==2) r = normalize(c.rgb+.02)*k*1.6; else r = c.rgb*(1.-k); return pre(vec4(clamp(r,0.,1.), c.a)); }` },
  { id: 'comic', cat: 'スタイライズ', name: 'まんが風', en: 'cartoon comic アニメ調', p: [num('n', '色の段数', 2, 12, 5), num('line', '線の濃さ', 0, 300, 120, '%'), num('w', '線の太さ', 0.5, 6, 1.8, '', 0.1), num('sat', '鮮やかさ', 0, 200, 130, '%')],
    glsl: `float L(vec2 q){ return luma(un(texture(tex,q)).rgb); } vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec3 s = vec3(0.); float w = 0.; for (int y=-2;y<=2;y++) for (int x=-2;x<=2;x++) { vec3 q = un(texture(tex,uv+vec2(x,y)*2.2*U/res)).rgb; float k = exp(-dot(q-c.rgb,q-c.rgb)*40.); s += q*k; w += k; } s /= w;
      float l = luma(s), t = (floor(l*p_n)+smoothstep(.25,.75,fract(l*p_n)))/p_n; s *= (t+.04)/(l+.04); s = mix(vec3(luma(s)), s, p_sat*.01); vec2 d = p_w*U/res; float gx = L(uv+vec2(d.x,0))-L(uv-vec2(d.x,0)), gy = L(uv+vec2(0,d.y))-L(uv-vec2(0,d.y)); float e = smoothstep(.08,.3,length(vec2(gx,gy))*p_line*.013); return pre(vec4(clamp(s*(1.-e),0.,1.), c.a)); }` },
  { id: 'paint', cat: 'スタイライズ', name: '油絵', en: 'oil paint kuwahara 絵画', p: [num('r', '筆の大きさ', 1, 20, 6)],
    glsl: `vec4 fx(vec2 uv){ vec4 src = texture(tex,uv); vec2 d = p_r*U/5./res; vec3 best = vec3(0.); float low = 1e9; for (int k=0;k<4;k++) { vec2 s = vec2(k==0||k==2 ? -1. : 1., k<2 ? -1. : 1.); vec3 m = vec3(0.), v = vec3(0.); for (int y=0;y<=5;y++) for (int x=0;x<=5;x++) { vec3 c = un(texture(tex,uv+vec2(x,y)*s*d)).rgb; m += c; v += c*c; } m /= 36.; v = abs(v/36.-m*m); float e = v.r+v.g+v.b; if (e < low) { low = e; best = m; } } return vec4(best*src.a, src.a); }` },
  { id: 'halftone', cat: 'スタイライズ', name: 'ハーフトーン（印刷の点々）', en: 'halftone ドット 網点', p: [num('size', '点の大きさ', 3, 80, 12), ang('a', '角度', 30), pick('mode', '色', ['白黒', 'カラー', '4色印刷'])],
    glsl: `float dotk(vec2 q, float a, float v){ q = rot(a)*q; vec2 c = (floor(q)+.5); float r = sqrt(clamp(v,0.,1.))*.72; return 1.-smoothstep(r-.08, r+.08, length(q-c)); } vec2 cell(vec2 q, float a){ return rot(-a)*(floor(rot(a)*q)+.5); }
      vec4 fx(vec2 uv){ float s = p_size*U, a = p_a*PI/180.; vec2 q = uv*res/s; vec4 c = un(texture(tex, cell(q,a)*s/res)); float al = texture(tex,uv).a; vec3 r;
      if (p_mode==0) r = vec3(1.-dotk(q,a,1.-luma(c.rgb))); else if (p_mode==1) { float m = max(c.r,max(c.g,c.b)); r = mix(vec3(1.), c.rgb/max(m,.01)*min(1.,m+.25), dotk(q,a,1.-luma(c.rgb)*.75)); }
      else { vec3 k = vec3(1.); for (int i=0;i<3;i++) { float b = a+float(i)*.52; vec3 v = un(texture(tex, cell(q,b)*s/res)).rgb; k[i] -= dotk(q,b,1.-v[i]); } r = k; } return vec4(r*al, al); }` },
  { id: 'emboss', cat: 'スタイライズ', name: 'エンボス（浮き彫り）', en: 'emboss', p: [num('amt', '強さ', 0, 400, 150, '%'), ang('a', '光の方向', 45), on('color', '元の色を残す')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec2 d = rot(p_a*PI/180.)*vec2(1.,0.)*1.5*U/res; float e = (luma(un(texture(tex,uv-d)).rgb)-luma(un(texture(tex,uv+d)).rgb))*p_amt*.02; return pre(vec4(clamp(mix(vec3(.5),c.rgb,p_color)+e,0.,1.), c.a)); }' },
  { id: 'rgb', cat: 'スタイライズ', name: '色ずれ（RGBスプリット）', en: 'rgb split chromatic aberration 色収差', p: [num('amt', 'ずれ', 0, 200, 10, '', 0.5), ang('a', '方向'), on('rad', '中心から放射状に')], pad: (p, x) => (x.solid ? 0 : p.amt),
    glsl: 'vec4 fx(vec2 uv){ vec2 q = inb(uv)-.5, d = p_rad > .5 ? q*2.*p_amt*U/res : rot(p_a*PI/180.)*vec2(1.,0.)*p_amt*U/res; vec4 r = soft(uv-d), g = texture(tex,uv), b = soft(uv+d); return vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a))); }' },
  { id: 'glitch', cat: 'スタイライズ', name: 'グリッチ', en: 'glitch digital バグ 故障', anim: true, p: [num('amt', '強さ', 0, 100, 45, '%'), num('sp', '速さ', 1, 30, 9), num('size', '帯の太さ', 4, 300, 60), num('often', '頻度', 0, 100, 60, '%')],
    glsl: `vec4 fx(vec2 uv){ float t = floor(time*p_sp), y = uv.y*res.y/U, k = step(hash(vec2(t,7.)), p_often*.01), a = p_amt*.01*k; float b = floor(y/(p_size*(.4+hash(vec2(t,2.))))), r = hash(vec2(b,t)), sh = (r > .62 ? (hash(vec2(b*3.,t+5.))-.5)*a*.35 : 0.)+(hash(vec2(floor(y/2.),t))-.5)*a*.008;
      vec2 q = vec2(uv.x+sh, uv.y); float s = a*(.004+.02*hash(vec2(t,9.))); vec4 c = soft(q); vec3 v = vec3(soft(q+vec2(s,0)).r, c.g, soft(q-vec2(s,0)).b); float bl = step(.965, hash(vec2(floor(uv.x*res.x/U/90.)+t*3., b+t)))*a; v = mix(v, v.brg*1.3, bl); v += (hash(vec2(floor(uv.x*res.x/U/3.), b+t*11.))-.5)*step(.93,r)*a*.7; return vec4(clamp(v,0.,1.)*max(c.a,.0), c.a); }` },
  { id: 'vhs', cat: 'スタイライズ', name: 'ビデオテープ（VHS）', en: 'vhs レトロ ビデオ', anim: true, p: [num('amt', '強さ', 0, 100, 60, '%'), num('noise', 'ノイズ', 0, 100, 40, '%'), num('bleed', '色のにじみ', 0, 100, 60, '%')],
    glsl: `vec4 fx(vec2 uv){ float a = p_amt*.01, y = uv.y*540., t = floor(time*24.); vec2 q = uv; q.x += (noise(vec2(y*.18, time*9.))-.5)*.006*a+sin(uv.y*9.+time*2.)*.0008*a; float band = smoothstep(.06,0.,abs(fract(uv.y*.9+time*.13)-.5)); q.x += band*(hash(vec2(floor(y),t))-.5)*.05*a; float foot = smoothstep(.965,1.,uv.y); q.x += foot*(hash(vec2(floor(y),t+3.))-.3)*.12*a;
      vec4 c = soft(q); float l = luma(c.rgb); vec3 ch = vec3(0.); for (int i=0;i<8;i++) { vec3 v = soft(q-vec2(float(i)*.0022*p_bleed*.01*a+.001*a,0.)).rgb; ch += v-luma(v); } ch /= 8.; vec3 r = l+ch*(1.+.25*a); float n = hash(vec2(floor(uv.x*720.)+t*13., floor(y)+t*7.))-.5; r += n*p_noise*.0028*(1.+band*2.+foot*3.); r *= 1.-.10*a*step(.5,fract(y*.5)); r = mix(r, r*vec3(1.03,.98,1.05)+vec3(.02,.01,.035), a); r = mix(vec3(luma(r)), r, 1.+.12*a); return vec4(clamp(r,0.,1.)*c.a, c.a); }` },
  { id: 'scan', cat: 'スタイライズ', name: '走査線・液晶', en: 'scanlines crt ブラウン管', p: [num('size', '線の間隔', 2, 40, 6), num('amt', '濃さ', 0, 100, 45, '%'), on('rgb', '赤緑青の点', false), num('curve', '画面の丸み', 0, 100, 0, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec2 q = inb(uv)*2.-1.; q *= 1.+p_curve*.0018*q.yx*q.yx; vec4 c = at(outb(q*.5+.5)); float s = p_size*U, k = .5+.5*cos(uv.y*res.y/s*2.*PI); vec3 r = c.rgb*(1.-p_amt*.01*k); if (p_rgb > .5) { float x = mod(floor(uv.x*res.x/max(1.,s/3.)),3.); r *= mix(vec3(1.), vec3(x==0.?1.5:.6, x==1.?1.5:.6, x==2.?1.5:.6), p_amt*.01); } return vec4(r, c.a); }' },

  // 光
  { id: 'leak', cat: '光', name: '光もれ（ライトリーク）', en: 'light leak', anim: true, p: [num('amt', '強さ', 0, 200, 80, '%'), col('c1', '色1', '#ff7a2f'), col('c2', '色2', '#ff2f6a'), num('sp', '速さ', 0, 5, 0.5, '', 0.1)],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); vec2 q = inb(uv); float t = time*p_sp; float a = pow(fbm(vec2(q.x*1.3-t*.35, q.y*.7+t*.2)),2.2)*1.9*smoothstep(.95,.1,q.x+sin(t*.9)*.35), b = pow(fbm(vec2(q.x*1.1+t*.3+9., q.y*.9-t*.15)),2.4)*2.1*smoothstep(.15,1.,q.x+cos(t*.7)*.3); vec3 l = (p_c1*a+p_c2*b)*p_amt*.01; return vec4(c.rgb+l*c.a*(1.-c.rgb*.6), c.a); }' },
  { id: 'flare', cat: '光', name: 'レンズフレア', en: 'lens flare 太陽', p: [pt('c', '光の位置', [25, 20]), num('amt', '明るさ', 0, 300, 100, '%'), num('size', '大きさ', 10, 300, 100, '%'), col('col', '色', '#ffe2b0')],
    glsl: `float ring(vec2 q, float r, float w){ return smoothstep(w,0.,abs(length(q)-r)); } float disc(vec2 q, float r){ return smoothstep(r,r*.75,length(q)); } vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); vec2 as = vec2(res.x*box.z/(res.y*box.w),1.), q = (inb(uv)-.5)*as, s = (p_c*.01-.5)*as; float z = p_size*.01; vec2 d = (q-s)/z; float r = length(d), a = atan(d.y,d.x);
      vec3 l = p_col*(.018/(r*r+.012)+.07/(r+.06)*(.75+.25*sin(a*8.+1.)*sin(a*5.))); l += p_col*exp(-abs(d.y)*55.)*exp(-abs(d.x)*2.6)*.45; l += vec3(1.,.55,.3)*ring(d,.34,.03)*.10; vec2 v = -s; l += vec3(.4,.9,.6)*disc(q-v*.45,.05*z)*.16+vec3(.5,.6,1.)*disc(q-v*.8,.10*z)*.10+vec3(1.,.6,.4)*disc(q-v*1.25,.07*z)*.12+vec3(.6,.8,1.)*ring(q-v*1.6,.16*z,.02)*.10; l *= p_amt*.01; return vec4(c.rgb+l*c.a*(1.-clamp(c.rgb,0.,1.)*.5), c.a); }` },
  { id: 'rays', cat: '光', name: '光の筋', en: 'god rays shine 後光', p: [pt('c', '光の位置', [50, 20]), num('th', 'しきい値', 0, 100, 65, '%'), num('len', '長さ', 0, 100, 60, '%'), num('amt', '強さ', 0, 400, 120, '%'), col('col', '色', '#fff3d6')],
    run: (g, l, p) => { const a = g.target(Math.ceil(l.w / 2), Math.ceil(l.h / 2)), d = g.target(l.w, l.h); g.draw('rays1', 'uniform float th; void main(){ vec3 q = texture(tex,uv).rgb; o = vec4(q*smoothstep(th,min(1.,th+.2)+.001,luma(q)),1.); }', { tex: l.t, th: p.th / 100 }, a);
      const b = smear(g, a, 'rays', 'uniform vec2 c; uniform float amt; vec2 go(vec2 u, float k){ vec2 m = c*box.zw+box.xy; return m+(u-m)*(1.-(k+.5)*amt); }', { c: p.c.map((v) => v / 100), amt: (p.len / 100) * 0.95, box: l.box }); g.draw('rays2', 'uniform sampler2D b; uniform vec3 c; uniform float amt; void main(){ vec4 s = texture(tex,uv); o = vec4(s.rgb+texture(b,uv).rgb*c*amt*s.a*(1.-clamp(s.rgb,0.,1.)*.4), s.a); }', { tex: l.t, b, c: p.col, amt: p.amt / 100 }, d); g.free(a, b); return d; } },
  { id: 'spot', cat: '光', name: 'スポットライト', en: 'spotlight lighting 照明', p: [pt('c', '中心'), num('r', '半径', 1, 200, 45, '%'), num('soft', 'ぼかし', 1, 100, 50, '%'), num('dark', 'まわりの暗さ', 0, 100, 75, '%'), num('lit', '中の明るさ', -100, 200, 20, '%'), col('col', '光の色', '#fff6e0')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); vec2 s = res*box.zw, q = (inb(uv)-p_c*.01)*s/min(s.x,s.y); float k = 1.-smoothstep(p_r*.01*(1.-p_soft*.01), p_r*.01*(1.+p_soft*.006)+.002, length(q)); return vec4(c.rgb*mix(vec3(1.-p_dark*.01), p_col*(1.+p_lit*.01), k), c.a); }' },
  { id: 'vig', cat: '光', name: '周辺光量（四隅を暗く）', en: 'vignette ビネット', p: [num('amt', '量', -100, 100, 45, '%'), num('mid', '中心の広さ', 0, 100, 45, '%'), num('soft', 'ぼかし', 1, 100, 60, '%'), num('rnd', '丸さ', 0, 100, 40, '%'), col('c', '色', '#000000')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); vec2 s = res*box.zw, q = abs(inb(uv)-.5)*2.; q *= mix(vec2(1.), s/max(s.x,s.y)*1.25, p_rnd*.01); float r = length(q), k = smoothstep(p_mid*.014*(1.-p_soft*.006), p_mid*.014+p_soft*.012, r)*abs(p_amt)*.01; return vec4(mix(c.rgb, (p_amt > 0. ? p_c : vec3(1.))*c.a, k), c.a); }' },

  // ノイズ・質感
  { id: 'grain', cat: 'ノイズ・質感', name: 'フィルムの粒子', en: 'grain noise ノイズ', anim: true, p: [num('amt', '量', 0, 200, 30, '%'), num('size', '粒の大きさ', 1, 12, 1.6, '', 0.1), on('color', '色つき')],
    glsl: 'float gr(vec2 p, float s){ return hash(p+s)+hash(p*1.37+s*2.1)-1.; } vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec2 q = uv*res/max(1.,p_size*U), i = floor(q); float s = mod(frame,997.)*17.3; vec3 n = p_color > .5 ? vec3(gr(i,s),gr(i,s+71.),gr(i,s+153.)) : vec3(gr(i,s)); float l = luma(c.rgb); return pre(vec4(clamp(c.rgb+n*p_amt*.0016*(.35+1.3*sqrt(clamp(l,0.,1.))*(1.-l*.6)),0.,1.), c.a)); }' },
  { id: 'oldfilm', cat: 'ノイズ・質感', name: '古い映画', en: 'old film dust scratches 昭和 レトロ', anim: true, p: [num('amt', '傷とほこり', 0, 100, 60, '%'), num('fl', 'ちらつき', 0, 100, 40, '%'), num('sepia', 'セピア', 0, 100, 60, '%'), num('jit', 'ガタつき', 0, 50, 5, '', 0.5)],
    glsl: `vec4 fx(vec2 uv){ float t = floor(time*16.); vec2 j = (hash2(vec2(t,3.))-.5)*p_jit*U/res*vec2(.6,1.6); vec4 c = un(soft(uv+j)); vec3 r = c.rgb; float l = luma(r); r = mix(r, vec3(dot(r,vec3(.393,.769,.189)),dot(r,vec3(.349,.686,.168)),dot(r,vec3(.272,.534,.131)))*.95, p_sepia*.01); r *= 1.+(hash(vec2(t,1.))-.5)*p_fl*.006; vec2 q = inb(uv); float a = p_amt*.01;
      for (int i=0;i<4;i++) { float h = hash(vec2(float(i)*7.,floor(time*3.+float(i)*.37))), x = hash(vec2(float(i),floor(time*2.+float(i))))+ (noise(vec2(q.y*3.,t))-.5)*.004; r += step(1.-a*.6,h)*smoothstep(1.6*U/res.x,0.,abs(q.x-x))*(hash(vec2(h,t))-.35)*.7*(.4+.6*noise(vec2(q.y*20.,t))); }
      vec2 g = uv*res/(U*90.), gi = floor(g); vec2 o2 = hash2(gi+t*13.); float d = length((g-gi-o2)*vec2(1.,.6+hash(gi+t))), z = hash(gi*1.7+t*5.); r = mix(r, vec3(step(.5,hash(gi+t*3.))*.9), step(1.-a*.10,z)*smoothstep(.03+.05*hash(gi+t),.01,d)*.85); r += (hash(floor(uv*res/max(1.,U*1.4))+t*9.)-.5)*.10*a; vec2 e = (q-.5)*2.; r *= 1.-.35*smoothstep(.6,1.5,length(e)); return pre(vec4(clamp(r,0.,1.), c.a)); }` },

  // その他
  { id: 'strobe', cat: 'その他', name: 'ストロボ（点滅）', en: 'strobe flash フラッシュ', anim: true, p: [num('per', '間隔', 0.05, 5, 0.25, '秒', 0.05), num('duty', '光る割合', 5, 95, 35, '%'), pick('mode', '見え方', ['白く', '黒く', '透明に', '反転']), num('amt', '強さ', 0, 100, 80, '%')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); float k = step(fract(time/p_per+.0001), p_duty*.01)*p_amt*.01; if (p_mode==0) return vec4(mix(c.rgb,vec3(c.a),k),c.a); if (p_mode==1) return vec4(c.rgb*(1.-k),c.a); if (p_mode==2) return c*(1.-k); return vec4(mix(c.rgb, c.a-c.rgb, k), c.a); }' },
  { id: 'bars', cat: 'その他', name: '映画の黒帯', en: 'letterbox シネスコ', p: [num('ratio', '横の比率', 1, 4, 2.39, '', 0.01), col('c', '色', '#000000')],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = texture(tex,uv); vec2 s = res*box.zw, q = abs(inb(uv)-.5)*s; float a = s.x/s.y; float e = a < p_ratio ? q.y-s.x/p_ratio*.5 : q.x-s.y*p_ratio*.5; return mix(c, vec4(p_c,1.), clamp(e+.5,0.,1.)); }' },
  { id: 'grad', cat: 'その他', name: 'グラデーション重ね', en: 'ramp 4 color gradient', p: [col('c1', '色1', '#ff5f6d'), col('c2', '色2', '#2f6bff'), ang('a', '角度', 90), num('amt', '強さ', 0, 100, 60, '%'), pick('mode', '重ね方', ['通常', 'スクリーン', '乗算', 'オーバーレイ'])],
    glsl: 'vec4 fx(vec2 uv){ vec4 c = un(texture(tex,uv)); vec2 d = rot(p_a*PI/180.)*vec2(1.,0.), q = inb(uv)-.5; float k = clamp(dot(q,d)/(abs(d.x)+abs(d.y))+.5,0.,1.); vec3 g = mix(p_c1,p_c2,k), b = c.rgb, r = p_mode==0 ? g : p_mode==1 ? 1.-(1.-b)*(1.-g) : p_mode==2 ? b*g : mix(2.*b*g, 1.-2.*(1.-b)*(1.-g), step(.5,b)); return pre(vec4(mix(b,r,p_amt*.01),c.a)); }' },
  { id: 'ptime', cat: 'その他', name: 'コマ落とし', en: 'posterize time ストップモーション', apart: true, p: [num('fps', 'フレームレート', 1, 30, 8)] },
];

/** 絵の範囲の外を透明にして読む */
const AT = 'uniform vec4 box; vec4 at(vec2 p){ vec2 d = min(p, 1.-p)*res+.5; return texture(tex,p)*clamp(min(d.x,d.y),0.,1.); }';
const FXHEAD = `uniform float U, time, frame, solid; ${AT}
vec2 inb(vec2 p){ return (p-box.xy)/box.zw; } vec2 outb(vec2 p){ return p*box.zw+box.xy; }
vec4 soft(vec2 p){ return solid > .5 ? texture(tex, outb(mirror(inb(p)))) : at(p); }
`;

/** 4隅を好きな場所へ動かす。pts は左上・右上・左下・右下（枠に対する割合） */
function warp(g, l, pts) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = pts, dx1 = x1 - x3, dx2 = x2 - x3, dy1 = y1 - y3, dy2 = y2 - y3, sx = x0 - x1 + x3 - x2, sy = y0 - y1 + y3 - y2;
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9, gx = (sx * dy2 - dx2 * sy) / det, hx = (dx1 * sy - sx * dy1) / det;
  const m = [x1 - x0 + gx * x1, x2 - x0 + hx * x2, x0, y1 - y0 + gx * y1, y2 - y0 + hx * y2, y0, gx, hx, 1], [a, b, c, d, e, f, gg, h, i] = m;
  const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e, D = f * gg - d * i, E = a * i - c * gg, F = c * d - a * f, G = d * h - e * gg, H = b * gg - a * h, I = a * e - b * d;
  const out = g.clear(g.target(l.w, l.h));
  return g.draw('warp', `uniform mat3 inv; uniform vec4 box; void main(){ vec3 q = inv*vec3((uv-box.xy)/box.zw,1.); vec2 p = q.xy/q.z, w = fwidth(p)+1e-6, e = clamp(min(p,1.-p)/w+.5,0.,1.); vec2 d = p*box.zw+box.xy; o = q.z > 0. ? texture(tex,d)*(${'box.x > 0.001 ? 1. : '}e.x*e.y) : vec4(0.); }`, { tex: l.t, inv: [A, D, G, B, E, H, C, F, I], box: l.box }, out);
}

export const fxOf = (id) => FX.find((x) => x.id === id) || null;
export const FX_CATS = [...new Set(FX.map((x) => x.cat))];
const defaults = new Map();
/** そのエフェクトの初期設定 */
export function fxDefaults(id) {
  if (!defaults.has(id)) defaults.set(id, Object.fromEntries((fxOf(id)?.p || []).map((x) => [x.k, x.def])));
  return structuredClone(defaults.get(id));
}

const TYPES = { num: 'float', bool: 'float', color: 'vec3', choice: 'int', pt: 'vec2' };
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
/** 設定を、計算に渡せる形にする（色は 0〜1 の3つの数に） */
export function prep(def, p) {
  const out = {};
  for (const x of def.p) { const v = p[x.k] ?? x.def; out[x.k] = x.type === 'color' ? rgb(v) : x.type === 'bool' ? !!v : x.type === 'num' || x.type === 'choice' ? +v : v; }
  return out;
}

/** 1つのエフェクトをかけた新しい絵を返す。l は { t, w, h, box, U, bw, bh, time, frame, solid } */
export function applyFx(g, l, def, p, x = {}) {
  const q = prep(def, p);
  if (def.run) return def.run(g, l, q, { ...x, at: x.at && ((d) => prep(def, x.at(d))) });
  const names = def.p.map((y) => `uniform ${TYPES[y.type]} p_${y.k};`).join(' '), d = g.target(l.w, l.h);
  const u = { tex: l.t, U: l.U, time: l.time, frame: l.frame, box: l.box, solid: l.solid };
  for (const y of def.p) u['p_' + y.k] = q[y.k];
  return g.draw('fx-' + def.id, `${FXHEAD}${names}\n${def.glsl}\nvoid main(){ o = fx(uv); }`, u, d);
}
