// 1コマ分の絵を組み立てる。プレビューも書き出しもこの同じ関数で描くので、見たままの動画になる。
//
// 流れ … 素材をテクスチャにする → 中にかけるエフェクト → 切り抜き・マスク → 外にかけるエフェクト（影など）
//        → 置き場所に合わせて変形 → 下の絵に重ねる

import { Gpu, SHARP } from './gpu.js';
import { between } from './flow.js';
import { applyFx, blur, fxDefaults, fxOf } from './fx.js';
import { Grader } from './grade.js';
import { camOf, seqOf, srcAt } from './model.js';
import { charMotion, wholeMotion } from './motion.js';
import { baseOf, captionsAt, fitted, frameOf, innerFrame, innerPath, matrixOf, mattesOf, sceneAt, stateAt, tweened } from './scene.js';
import { pathInto, shapeSprite } from './shape.js';
import { stabAt } from './stab.js';
import { gradient, textSprite } from './text.js';
import { exact } from './time.js';
import { applyTrans } from './trans.js';
import { clamp, makeCanvas } from './util.js';

const COPY = 'void main(){ o = texture(tex, uv); }';
const PAD = 'uniform vec4 r; void main(){ vec2 q = (uv-r.xy)/r.zw, e = step(0., q)*step(q, vec2(1.)); o = texture(tex, q)*e.x*e.y; }';
// 置き場所に合わせて変形する。ふちのギザギザを消し、切り抜きもここで行う
const PLACE = `uniform vec4 crop, box; uniform float op, cf, cubic; uniform bool edge, cut;
${SHARP}
void main(){ vec4 c = cubic > .5 ? cub(uv) : texture(tex,uv); vec2 w = max(fwidth(uv), 1e-7);
  if (edge) { vec2 e = clamp(min(uv,1.-uv)/w+.5, 0., 1.); c *= e.x*e.y; }
  if (cut) { vec2 q = (uv-box.xy)/box.zw; vec4 d = vec4(q-crop.xy, crop.zw-q)/(w/box.zw).xyxy+.5; if (cf > 0.) d = vec4(q-crop.xy, crop.zw-q)/vec2(cf, cf*res.x*box.z/(res.y*box.w)).xyxy; vec4 e = clamp(d, 0., 1.); if (crop.x <= 0.) e.x = 1.; if (crop.y <= 0.) e.y = 1.; if (crop.z >= 1.) e.z = 1.; if (crop.w >= 1.) e.w = 1.; if (cf > 0.) e = e*e*(3.-2.*e); c *= e.x*e.y*e.z*e.w; }
  o = c*op; }`;

/** 描画モード（Premiere と同じ並び） */
export const BLENDS = [
  ['normal', '通常'], ['dither', 'ディザ合成'], null, ['darken', '比較（暗）'], ['multiply', '乗算'], ['cburn', '焼き込みカラー'], ['lburn', '焼き込み（リニア）'], ['darker', 'カラー比較（暗）'], null, ['lighten', '比較（明）'], ['screen', 'スクリーン'], ['cdodge', '覆い焼きカラー'], ['add', '覆い焼き（リニア）加算'], ['lighter', 'カラー比較（明）'], null,
  ['overlay', 'オーバーレイ'], ['soft', 'ソフトライト'], ['hard', 'ハードライト'], ['vivid', 'ビビッドライト'], ['linear', 'リニアライト'], ['pin', 'ピンライト'], ['hmix', 'ハードミックス'], null, ['diff', '差の絶対値'], ['excl', '除外'], ['sub', '減算'], ['div', '除算'], null, ['hue', '色相'], ['sat', '彩度'], ['color', 'カラー'], ['lum', '輝度'],
];
const MODES = BLENDS.filter(Boolean).map((x) => x[0]);
const BLEND = `uniform sampler2D top; uniform int mode; uniform float seed;
float lum(vec3 c){ return dot(c, vec3(.3,.59,.11)); } float sat(vec3 c){ return max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)); }
vec3 clipc(vec3 c){ float l = lum(c), n = min(c.r,min(c.g,c.b)), x = max(c.r,max(c.g,c.b)); if (n < 0.) c = l+(c-l)*l/max(l-n,1e-5); if (x > 1.) c = l+(c-l)*(1.-l)/max(x-l,1e-5); return c; }
vec3 setl(vec3 c, float l){ return clipc(c+l-lum(c)); } vec3 sets(vec3 c, float s){ float n = min(c.r,min(c.g,c.b)), x = max(c.r,max(c.g,c.b)); return x > n ? (c-n)*s/(x-n) : vec3(0.); }
vec3 burn(vec3 b, vec3 s){ return 1.-min(vec3(1.),(1.-b)/max(s,1e-4)); } vec3 dodge(vec3 b, vec3 s){ return min(vec3(1.), b/max(1.-s,1e-4)); }
vec3 mixed(vec3 b, vec3 s){
  if (mode==2) return min(b,s); if (mode==3) return b*s; if (mode==4) return burn(b,s); if (mode==5) return max(b+s-1.,0.); if (mode==6) return lum(b) < lum(s) ? b : s;
  if (mode==7) return max(b,s); if (mode==8) return b+s-b*s; if (mode==9) return dodge(b,s); if (mode==10) return min(b+s,1.); if (mode==11) return lum(b) > lum(s) ? b : s;
  if (mode==12) return mix(2.*b*s, 1.-2.*(1.-b)*(1.-s), step(.5,b)); if (mode==13) { vec3 d = mix(((16.*b-12.)*b+4.)*b, sqrt(b), step(.25,b)); return mix(b-(1.-2.*s)*b*(1.-b), b+(2.*s-1.)*(d-b), step(.5,s)); } if (mode==14) return mix(2.*b*s, 1.-2.*(1.-b)*(1.-s), step(.5,s));
  if (mode==15) return mix(burn(b,2.*s), dodge(b,2.*s-1.), step(.5,s)); if (mode==16) return clamp(b+2.*s-1.,0.,1.); if (mode==17) return mix(min(b,2.*s), max(b,2.*s-1.), step(.5,s)); if (mode==18) return step(1.,b+s);
  if (mode==19) return abs(b-s); if (mode==20) return b+s-2.*b*s; if (mode==21) return max(b-s,0.); if (mode==22) return min(b/max(s,1e-4),1.);
  if (mode==23) return setl(sets(s,sat(b)),lum(b)); if (mode==24) return setl(sets(b,sat(s)),lum(b)); if (mode==25) return setl(s,lum(b)); if (mode==26) return setl(b,lum(s)); return s; }
void main(){ vec4 b = texture(tex,uv), s = texture(top,uv); if (mode==1) { o = hash(gl_FragCoord.xy+seed*7.) < s.a ? vec4(s.rgb/max(s.a,1e-4),1.) : b; return; }
  vec3 cb = clamp(un(b).rgb,0.,1.), cs = clamp(un(s).rgb,0.,1.); o = vec4(s.rgb*(1.-b.a)+b.rgb*(1.-s.a)+s.a*b.a*mixed(cb,cs), s.a+b.a*(1.-s.a)); }`;
const MASK = `uniform vec4 box; uniform vec2 c, half_; uniform float ang, r, f, ex, op; uniform int shape, mode; uniform bool inv, first;
void main(){ vec2 s = res*box.zw, q = rot(-ang)*(((uv-box.xy)/box.zw-c)*s), h = max(half_*s+ex, .5); float d;
  if (shape == 0) { vec2 n = q/h; float k = length(n), g = length(q/(h*h)); d = g > 1e-7 ? k*(k-1.)/g : -min(h.x,h.y); } else { float m = r*min(h.x,h.y); vec2 e = abs(q)-h+m; d = length(max(e,0.))+min(max(e.x,e.y),0.)-m; }
  float v = f > .5 ? 1.-smoothstep(-f, f, d) : clamp(.5-d,0.,1.); if (inv) v = 1.-v; v *= op; float p = texture(tex,uv).a; if (first) p = mode == 0 ? 0. : 1.; o = vec4(mode == 0 ? p+v-p*v : mode == 1 ? p*(1.-v) : p*v); }`;
const PATH = 'uniform sampler2D m; uniform int mode; uniform float op; uniform bool inv, first; void main(){ float v = texture(m,uv).a; if (inv) v = 1.-v; v *= op; float p = texture(tex,uv).a; if (first) p = mode == 0 ? 0. : 1.; o = vec4(mode == 0 ? p+v-p*v : mode == 1 ? p*(1.-v) : p*v); }';
/** 別のトラックの絵の、形か明るさで切り抜く */
const MATTE = 'uniform sampler2D m; uniform int by; uniform bool inv; void main(){ vec4 q = texture(m,uv); float k = clamp(by == 1 ? luma(q.rgb) : q.a, 0., 1.); o = texture(tex,uv)*(inv ? 1.-k : k); }';
const M_MODES = { add: 0, sub: 1, int: 2 };

export class Renderer {
  #g; #grade; #tex = new Map(); #paths = new Map(); #canvases = new Map(); #tick = 0;
  rest = null; // この id の部品は、出てくる動きの途中でも完成した形で描く（止めて調整しているとき用）
  stale = false; // まだ用意できていない素材があった
  plain = false; // カラー調整をかけずに描く（前と後を見比べるとき用）

  /** clear を true にすると、透明なところを透明なまま書き出せる */
  constructor(canvas, { clear = false } = {}) {
    this.#g = new Gpu(canvas, clear);
    this.clear = clear;
    this.#grade = new Grader(this.#g);
    this.#g.onrestore = () => { this.#tex.clear(); this.#paths.clear(); this.#grade.reset(); this.onrestore?.(); };
  }
  get canvas() { return this.#g.canvas; }
  get gpu() { return this.#g; }
  get luts() { return this.#grade.files; }
  get ok() { return this.#g.ok; }
  forgetLut(id) { this.#grade.forget(id); }
  close() { this.#g.close(); this.#tex.clear(); }

  /**
   * シーケンス s の f コマ目を canvas いっぱいに描く。
   * image({ c, key, seq, f, next }) は、その素材の絵 { img, key, w, h, alpha } を返す関数（まだなければ null）。
   * 動画なら at（そのコマの時刻）と want（ほしかった時刻）も返すと、コマとコマの間の絵を作れる
   * opt … { high: 拡大をなめらかに, alpha: 透明なところを市松模様に, tap(描きこみ先): 途中の絵を受け取る }
   */
  draw(p, s, f, image, { high = true, alpha = false, tap = null, only = null } = {}) {
    const g = this.#g;
    if (!g.ok) return false;
    const { width: W, height: H } = this.canvas;
    this.#tick++;
    this.stale = false;
    const x = { p, image, high, top: s, only }, t = this.#frame(x, s, f, W, H, '');
    this.#captions(x, s, f, t);
    if (this.clear) { g.draw('flip', 'void main(){ o = texture(tex, vec2(uv.x, 1.-uv.y)); }', { tex: t }, null); g.free(t); this.#sweep(); return true; }
    const b = [1, 3, 5].map((i) => parseInt((s.bg || '#000000').slice(i, i + 2), 16) / 255), flat = g.target(W, H);
    g.draw('flat', 'uniform vec3 bg; uniform bool show; void main(){ vec4 c = texture(tex,uv); vec2 q = floor(gl_FragCoord.xy/12.); vec3 b = show ? vec3(mod(q.x+q.y,2.) < .5 ? .36 : .26) : bg; o = vec4(c.rgb+b*(1.-c.a), 1.); }', { tex: t, bg: b, show: alpha }, flat);
    g.free(t);
    tap?.(flat);
    // 上下を返して画面へ。うすい色の段差が見えないよう、ごくわずかなざらつきを混ぜる
    g.draw('show', 'void main(){ vec3 c = texture(tex, vec2(uv.x, 1.-uv.y)).rgb; float n = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))-.5; o = vec4(c+n/255.*.9, 1.); }', { tex: flat }, null);
    g.free(flat);
    this.#sweep();
    return true;
  }

  /** シーケンスを、後ろが透明なままの描きこみ先に描く（縮小して見せる用など） */
  frame(p, s, f, image, W, H, opt = {}) { const x = { p, image, high: false, top: s, ...opt }, t = this.#frame(x, s, f, W, H, ''); this.#captions(x, s, f, t); return t; }

  #sweep() {
    this.#g.sweep();
    if (this.#tick % 30) return;
    for (const [k, v] of this.#tex) if (this.#tick - v.used > 90) { this.#g.drop(v.t); this.#tex.delete(k); this.#canvases.delete(k); }
    for (const [k, v] of this.#paths) if (this.#tick - v.used > 90) { this.#g.drop(v.t); this.#paths.delete(k); }
  }

  #frame(x, s, f, W, H, path, only = null) {
    const g = this.#g, list = sceneAt(s, f, only), was = x.at;
    x.at = { list, mattes: new Map(), busy: new Set() };
    let acc = g.clear(g.target(W, H));
    for (const e of list) if (!e.matte && (!x.only || x.only(e, path))) acc = this.#entry(x, s, e, f, acc, path);
    g.free(...x.at.mattes.values());
    x.at = was;
    return acc;
  }
  /** トラック1本分の絵を、acc に重ねる */
  #entry(x, s, e, f, acc, path) {
    const g = this.#g, { w: W, h: H } = acc, { a, b } = e;
    if (e.c) return this.#clip(x, s, e.c, f, acc, path, 1);
    if ((a && a.kind === 'adjust') || (b && b.kind === 'adjust')) { if (a) acc = this.#clip(x, s, a, f, acc, path, 1 - e.k); if (b) acc = this.#clip(x, s, b, f, acc, path, e.k); return acc; }
    const one = (c) => (c ? this.#clip(x, s, c, f, g.clear(g.target(W, H)), path, 1, true) : null), ta = one(a), tb = one(b), d = g.target(W, H);
    applyTrans(g, e.x.type, e.x.p, ta, tb, e.k, Math.min(W, H) / 1080, d, { high: x.high, lite: this.lite && !x.high });
    g.draw('copy', COPY, { tex: d }, acc, { blend: 'over' });
    g.free(ta, tb, d);
    return acc;
  }
  /** 切り抜く形にするトラックの絵。同じ形を何度使っても、描くのは1回だけ */
  #mattes(x, s, raw, f, path, W, H) {
    const g = this.#g, { list, mattes, busy } = x.at, out = [];
    for (const m of mattesOf(s, raw)) {
      if (busy.has(m.id)) continue; // 互いに切り抜き合っているとき
      if (!mattes.has(m.id)) { const e = list.find((q) => q.t.id === m.id); let t = g.clear(g.target(W, H)); busy.add(m.id); if (e) t = this.#entry(x, s, e, f, t, path); busy.delete(m.id); mattes.set(m.id, t); }
      out.push({ ...m, t: mattes.get(m.id) });
    }
    return out;
  }
  #cut(t, cuts) { const g = this.#g; for (const m of cuts) { const d = g.target(t.w, t.h); g.draw('matte', MATTE, { tex: t, m: m.t, by: m.by, inv: m.inv }, d); g.free(t); t = d; } return t; }

  /** クリップを1つ、acc に重ねる。新しい描きこみ先を返すことがある */
  #clip(x, s, raw, f, acc, path, fade, alone = false) {
    const g = this.#g, c = stateAt(raw, f), u = f - raw.f, rest = this.rest === raw.id;
    if (raw.kind === 'adjust') return this.#adjust(x, s, raw, c, f, acc, fade, path);
    const op = (clamp(c.op, 0, 100) / 100) * fade, m = wholeMotion(c, u, raw.n, s.fps, rest);
    if (op * (m?.a ?? 1) <= 0.0005) return acc;
    const k = acc.w / s.w, l = this.#layer(x, s, raw, c, f, k, path);
    if (!l) return acc;
    const done = this.#effects(x, s, raw, c, f, l, m);
    const box = { w: done.bw, h: done.bh }, cuts = this.#mattes(x, s, raw, f, path, acc.w, acc.h);
    const blend = alone ? 'normal' : c.blend || 'normal', mode = MODES.indexOf(blend);
    const plain = mode <= 0 && !cuts.length && !(c.mb > 0 && this.#moves(raw, f));
    let dst = plain ? acc : g.clear(g.target(acc.w, acc.h));
    if (c.back === 'blur' && ['video', 'image', 'seq'].includes(raw.kind)) this.#backdrop(x, s, done, box, c.rot, op, cuts.length ? dst : acc);
    const put = (cc, mm, alpha, how) => this.#place(x, s, done, matrixOf(s, cc, box, mm), cc, mm, alpha, dst, how, k);
    if (c.mb > 0 && this.#moves(raw, f)) { const n = 16; for (let i = 0; i < n; i++) { const t = f + ((i + 0.5) / n - 0.5) * (c.mb / 360); put(stateAt(raw, t), wholeMotion(c, t - raw.f, raw.n, s.fps, rest), (op * (m?.a ?? 1)) / n, 'add'); } } else put(c, m, op * (m?.a ?? 1), plain ? 'over' : null);
    this.#drop(done);
    if (plain) return acc;
    dst = this.#cut(dst, cuts);
    if (mode <= 0) { g.draw('copy', COPY, { tex: dst }, acc, { blend: 'over' }); g.free(dst); return acc; }
    const out = g.target(acc.w, acc.h);
    g.draw('blend', BLEND, { tex: acc, top: dst, mode, seed: f }, out);
    g.free(acc, dst);
    return out;
  }
  /** 画面のあいたところを、同じ絵をぼかしたものでうめる */
  #backdrop(x, s, l, box, rot, op, acc) {
    const g = this.#g, z = Math.min(1, 220 / Math.max(acc.w, acc.h)), d = g.clear(g.target(Math.max(2, Math.round(acc.w * z)), Math.max(2, Math.round(acc.h * z)))), turn = Math.round(rot / 90) * 90, [w, h] = turn % 180 ? [box.h, box.w] : [box.w, box.h], k = Math.max(s.w / w, s.h / h) * 104;
    this.#place(x, s, l, matrixOf(s, { x: 0, y: 0, ax: 0, ay: 0, rot: turn, sx: k, sy: k, uni: true }, box), {}, null, 1, d, 'over', d.w / s.w);
    const b = blur(g, d, Math.min(d.w, d.h) * 0.055);
    g.draw('backdrop', 'uniform float op; void main(){ vec4 c = texture(tex,uv); o = vec4(c.rgb*.66, c.a)*op; }', { tex: b, op }, acc, { blend: 'over' });
    g.free(d, b);
  }
  #moves(c, f) { return ['x', 'y', 'sx', 'sy', 'rot'].some((p) => c.k[p]?.length > 1) || (c.ai && f - c.f < c.ai.n) || (c.ao && c.f + c.n - f <= c.ao.n) || !!c.al; }

  #place(x, s, l, [a, b, c, d, e, f], cc, m, op, dst, blend, k) {
    const g = this.#g, [bx, by, bw, bh] = l.box, sx = 2 / s.w, sy = 2 / s.h;
    // uv → 部品の座標 → 画面の座標 → GPUの座標
    const ux = l.bw / bw, uy = l.bh / bh, ox = -l.bw * (bx / bw + 0.5), oy = -l.bh * (by / bh + 0.5);
    const mat = [a * ux * sx, b * ux * sy, 0, c * uy * sx, d * uy * sy, 0, (a * ox + c * oy + e) * sx - 1, (b * ox + d * oy + f) * sy - 1, 1];
    const zx = Math.hypot(a, b) * ux * k, zy = Math.hypot(c, d) * uy * k; // 画面上での大きさ（画素）
    if (zx < 0.02 || zy < 0.02) return;
    const shrink = Math.min(zx / l.w, zy / l.h), grow = Math.max(zx / l.w, zy / l.h), ex = Math.min(0.5, 1.5 / zx), ey = Math.min(0.5, 1.5 / zy), edge = bx <= 0 && by <= 0;
    let t = l.t, own = null;
    if (shrink < 0.55) { if (t.levels > 1) g.mips(t); else { own = g.target(l.w, l.h, 'half', true); g.draw('copy', COPY, { tex: t }, own); t = g.mips(own); } }
    const w = m?.wipe, r = w === undefined ? null : m.back ? [1 - w, 0, 1, 1] : [0, 0, w, 1], z = r || (l.cropped ? null : this.#cropOf(cc));
    g.draw('place', PLACE, { tex: t, op, edge, cubic: x.high && grow > 1.02, cut: !!z, crop: z || [0, 0, 1, 1], cf: r ? 0 : (cc.crop?.f || 0) / 100, box: l.box }, dst, { mat, rect: edge ? [-ex, -ey, 1 + ex, 1 + ey] : null, blend });
    if (own) { g.mips(own, false); g.free(own); }
  }
  #cropOf(c) { const q = c.crop; return q && (q.l || q.t || q.r || q.b) ? [q.l / 100, q.t / 100, 1 - q.r / 100, 1 - q.b / 100] : null; }

  #drop(l) { if (l.own) this.#g.free(l.t); }

  // ---- 素材 → 絵 ----

  #upload(key, src, mips = false) {
    let e = this.#tex.get(key);
    if (!e || e.stamp !== src.key) { const t = this.#g.upload(src.img, e?.t, mips); e = { t, stamp: src.key }; this.#tex.set(key, e); }
    e.used = this.#tick;
    return e.t;
  }

  /** クリップの元の絵。{ t, w, h, box（余白を除いた範囲）, U（1単位の画素数）, bw・bh（画面での大きさ） } */
  #layer(x, s, raw, c, f, k, path) {
    const g = this.#g, base = baseOf(s), full = { box: [0, 0, 1, 1], solid: true, own: false, cropped: false };
    const big = Math.max(0.02, Math.max(Math.abs(c.sx), Math.abs(c.uni ? c.sx : c.sy)) / 100);
    switch (raw.kind) {
      case 'video': case 'image': {
        const src = x.image({ c: raw, key: path + raw.id, seq: s, f, k });
        if (!src) { this.stale = true; return null; }
        let t = this.#upload(src.still ? 'still:' + src.key : path + raw.id, src, !!src.still), own = false;
        const b = fitted(s, c, src), nx = src.at !== undefined && tweened(raw) ? x.image({ c: raw, key: `${path}${raw.id}+`, seq: s, f, k, next: true }) : null;
        if (nx?.at > src.at + 1e-6) { // 前のコマ（src）と次のコマ（nx）の間の、ちょうどその時刻の絵を作る
          const q = (src.want - src.at) / (nx.at - src.at), t2 = q > 0.02 && this.#upload(`${path}${raw.id}+`, nx);
          if (q >= 0.98) t = t2; else if (q > 0.02) { t = between(g, this.lite && !x.high ? 'mix' : raw.tw, t, t2, q, x.high); own = true; }
        }
        return { ...full, t, own, w: t.w, h: t.h, bw: b.w, bh: b.h, U: (t.w / b.w) * base, solid: !src.alpha };
      }
      case 'seq': {
        const q = seqOf(x.p, raw.seq);
        if (!q || path.length > 200) return null;
        const b = fitted(s, c, q), z = clamp((b.w / q.w) * k * big, 0.05, 2), W = clamp(Math.round(q.w * z), 16, 4096), H = Math.max(1, Math.round((W * q.h) / q.w));
        const cam = camOf(q, raw), t = this.#frame(x, q, innerFrame(raw, s, f, q), W, H, innerPath(s, raw, path), cam);
        if (!cam) this.#captions(x, q, innerFrame(raw, s, f, q), t);
        return { ...full, t, own: true, w: t.w, h: t.h, bw: b.w, bh: b.h, U: (t.w / b.w) * base, solid: false };
      }
      case 'color': {
        const key = `color:${c.color}${c.color2}${c.ga}`, one = !c.color2, W = one && !c.fx.length && !c.masks.length ? 4 : Math.round(s.w * k), H = W === 4 ? 4 : Math.round(s.h * k);
        const e = this.#tex.get(`${key}:${W}`) || {};
        if (!e.t) { const q = makeCanvas(W, H), y = q.getContext('2d'); y.fillStyle = one ? c.color : gradient(y, 0, 0, W, H, c.ga, c.color, c.color2); y.fillRect(0, 0, W, H); e.t = g.upload(q); this.#tex.set(`${key}:${W}`, e); }
        e.used = this.#tick;
        return { ...full, t: e.t, w: W, h: H, bw: s.w, bh: s.h, U: (W / s.w) * base };
      }
      case 'text': case 'shape': {
        // 動きの途中で描き直さなくて済むよう、いちばん大きくなるときの細かさで作る
        const most = Math.max(big, ...['sx', 'sy'].flatMap((q) => (raw.k[q] || []).map((z) => Math.abs(z.v) / 100))), scale = Math.min(base * k * most, 6);
        const own = path + raw.id, move = raw.kind === 'text' ? charMotion(c, f - raw.f, raw.n, s.fps, this.rest === raw.id) : null;
        let q;
        if (raw.kind === 'shape') q = shapeSprite(c.s, Math.min(scale, 4000 / Math.max(c.s.w * 10.8, c.s.h * 10.8, 1))); else { let cv = null; if (move) { cv = this.#canvases.get(own) || makeCanvas(1, 1); this.#canvases.set(own, cv); } q = textSprite(c.t, frameOf(s), scale, { motion: move, canvas: cv }); }
        const t = this.#upload(own, { img: q.canvas, key: move ? `m${f}:${this.#tick}` : q }), W = q.w + q.pad * 2, H = q.h + q.pad * 2;
        return { t, own: false, w: t.w, h: t.h, box: [q.pad / W, q.pad / H, q.w / W, q.h / H], bw: q.w * base, bh: q.h * base, U: t.w / W, solid: false, cropped: false };
      }
      default: return null;
    }
  }

  // ---- エフェクト・マスク ----

  #effects(x, s, raw, c, f, l, m) {
    const fx = (c.fx || []).filter((e) => e.on !== false && !(this.plain && e.type === 'color') && fxOf(e.type) && !fxOf(e.type).apart), inside = fx.filter((e) => !fxOf(e.type).after && fxOf(e.type).stage !== 'mask'), outside = fx.filter((e) => fxOf(e.type).after), shape = fx.filter((e) => fxOf(e.type).stage === 'mask');
    for (const e of inside) l = this.#fx(x, s, raw, c, f, l, e);
    if (m?.b > 0.004) { const r = m.b * 90 * l.U; l = this.#pad(l, l.solid ? 0 : m.b * 130); const t = blur(this.#g, l.t, r); this.#drop(l); l = { ...l, t, own: true }; }
    for (const e of shape) l = this.#fx(x, s, raw, c, f, l, e);
    if (c.masks?.length) { const k = this.#mask(c.masks, l), d = this.#g.target(l.w, l.h); this.#g.draw('cutout', 'uniform sampler2D m; void main(){ o = texture(tex,uv)*texture(m,uv).a; }', { tex: l.t, m: k }, d); this.#g.free(k); this.#drop(l); l = { ...l, t: d, own: true, solid: false }; }
    const z = outside.length ? this.#cropOf(c) : null;
    if (z) { const d = this.#g.target(l.w, l.h); this.#g.draw('place', PLACE, { tex: l.t, op: 1, edge: false, cubic: false, cut: true, crop: z, cf: (c.crop.f || 0) / 100, box: l.box }, d); this.#drop(l); l = { ...l, t: d, own: true, solid: false, cropped: true }; }
    for (const e of outside) l = this.#fx(x, s, raw, c, f, l, e);
    return l;
  }

  /** まわりに余白を足す（px は単位） */
  #pad(l, px) {
    const g = this.#g, want = Math.ceil((px * l.U) / 16) * 16, a = Math.round(l.box[0] * l.w), b = Math.round(l.box[1] * l.h), free = Math.min(a, b), n = Math.min(want - free, Math.floor((g.max - Math.max(l.w, l.h)) / 2));
    if (n <= 0) return l;
    const W = l.w + n * 2, H = l.h + n * 2, t = g.draw('pad', PAD, { tex: l.t, r: [n / W, n / H, l.w / W, l.h / H] }, g.target(W, H));
    this.#drop(l);
    return { ...l, t, own: true, w: W, h: H, box: [(a + n) / W, (b + n) / H, (l.box[2] * l.w) / W, (l.box[3] * l.h) / H] };
  }

  #fx(x, s, raw, c, f, l, e) {
    const g = this.#g, def = fxOf(e.type), p = { ...fxDefaults(e.type), ...e.p }, base = baseOf(s), need = def.pad?.(p, { solid: l.solid, bw: l.bw / base, bh: l.bh / base }) || 0;
    if (need > 0) l = this.#pad(l, need);
    const sec = Math.max(0, (f - raw.f) / exact(s.fps));
    const at = (d) => { const q = stateAt(raw, f + d).fx?.find((y) => y.id === e.id); return { ...p, ...q?.p }; };
    const stab = e.d && (() => { const fps = exact(s.fps), u = srcAt(raw, 0), v = srcAt(raw, raw.n / fps); return stabAt(e.d, p, { src: srcAt(raw, sec), from: Math.min(u, v), to: Math.max(u, v), ratio: l.bh / l.bw }); });
    const t = applyFx(g, { ...l, time: sec, frame: f }, def, p, { stab, lut: (id) => this.#grade.cube(id), grade: (a, b) => this.#grade.apply(a, b), at, moving: Object.keys(raw.k).some((k) => k.startsWith(`fx.${e.id}.`)) });
    if (!t) return l;
    if (e.mask?.length) {
      const k = this.#mask(e.mask, l), d = g.target(l.w, l.h);
      g.draw('part', 'uniform sampler2D b, m; void main(){ o = mix(texture(tex,uv), texture(b,uv), texture(m,uv).a); }', { tex: l.t, b: t, m: k }, d);
      g.free(k, t);
      this.#drop(l);
      return { ...l, t: d, own: true, solid: l.solid };
    }
    this.#drop(l);
    const opaque = l.solid && !['chroma', 'lumakey', 'round', 'xf', 'tilt3d', 'corner', 'lens', 'bulge', 'twirl', 'tile'].includes(e.type);
    return { ...l, t, own: true, solid: opaque && l.box[0] <= 0 };
  }

  /** マスクを1枚の絵（アルファだけ）にする */
  #mask(list, l) {
    const g = this.#g, on = list.filter((q) => q.on !== false);
    let m = g.clear(g.target(l.w, l.h), 1, 1, 1, 1);
    on.forEach((q, i) => {
      const d = g.target(l.w, l.h), u = { tex: m, op: (q.op ?? 100) / 100, inv: !!q.inv, first: i === 0, mode: M_MODES[q.mode] || 0, box: l.box };
      if (q.shape === 'path') {
        const key = JSON.stringify([q.pts, l.w, l.h, l.box, q.f, q.ex]);
        let e = this.#paths.get(key);
        if (!e) {
          const z = Math.min(1, 1600 / Math.max(l.w, l.h)), cv = makeCanvas(l.w * z, l.h * z), y = cv.getContext('2d'), path = new Path2D(), ex = (q.ex || 0) * l.U;
          pathInto(path, q.pts || [], l.box[2] * l.w, l.box[3] * l.h);
          y.setTransform(z, 0, 0, z, l.box[0] * l.w * z, l.box[1] * l.h * z);
          y.fillStyle = y.strokeStyle = '#fff';
          y.lineJoin = 'round';
          y.fill(path);
          if (ex) { y.lineWidth = Math.abs(ex) * 2; if (ex < 0) y.globalCompositeOperation = 'destination-out'; y.stroke(path); }
          let t = g.upload(cv);
          if (q.f > 0) { const b = blur(g, t, q.f * l.U * 0.5 * z), keep = g.upload(cv); g.drop(t); t = keep; const fb = g.gl.createFramebuffer(); g.gl.bindFramebuffer(g.gl.FRAMEBUFFER, fb); g.gl.framebufferTexture2D(g.gl.FRAMEBUFFER, g.gl.COLOR_ATTACHMENT0, g.gl.TEXTURE_2D, t.tex, 0); g.draw('copy', COPY, { tex: b }, { fb, w: t.w, h: t.h }); g.gl.deleteFramebuffer(fb); g.free(b); }
          this.#paths.set(key, (e = { t }));
        }
        e.used = this.#tick;
        g.draw('maskpath', PATH, { ...u, m: e.t }, d);
      } else g.draw('mask', MASK, { ...u, c: [q.x, q.y], half_: [q.w / 2, q.h / 2], ang: ((q.rot || 0) * Math.PI) / 180, r: (q.r || 0) / 100, f: (q.f || 0) * l.U, ex: (q.ex || 0) * l.U, shape: q.shape === 'rect' ? 1 : 0 }, d);
      g.free(m);
      m = d;
    });
    return m;
  }

  /** 調整レイヤー。下に見えている絵全体に、エフェクトをかける */
  #adjust(x, s, raw, c, f, acc, fade, path) {
    const op = (clamp(c.op, 0, 100) / 100) * fade * (wholeMotion(c, f - raw.f, raw.n, s.fps, this.rest === raw.id)?.a ?? 1), on = (c.fx || []).some((e) => e.on !== false);
    if (!on || op <= 0) return acc;
    const g = this.#g, base = { t: acc, own: false, w: acc.w, h: acc.h, box: [0, 0, 1, 1], bw: s.w, bh: s.h, U: (acc.w / s.w) * baseOf(s), solid: true, cropped: true };
    let l = base;
    for (const e of c.fx) if (e.on !== false && !(this.plain && e.type === 'color') && fxOf(e.type) && !fxOf(e.type).apart) l = this.#fx(x, s, raw, c, f, l, e);
    if (l === base) return acc;
    const blend = MODES.indexOf(c.blend || 'normal');
    let top = l.t, out;
    if (blend > 0) { const d = g.target(acc.w, acc.h); g.draw('blend', BLEND, { tex: acc, top: l.t, mode: blend, seed: f }, d); this.#drop(l); l = { ...l, t: d, own: true }; top = d; }
    const z = this.#cropOf(c), masks = c.masks?.length ? [...c.masks] : [];
    const m = this.#cut(masks.length ? this.#mask(masks, base) : g.clear(g.target(acc.w, acc.h), 1, 1, 1, 1), this.#mattes(x, s, raw, f, path, acc.w, acc.h));
    out = g.target(acc.w, acc.h);
    g.draw('adjust', 'uniform sampler2D top, m; uniform float op; uniform vec4 crop; void main(){ vec2 e = step(crop.xy,uv)*step(uv,crop.zw); vec4 a = texture(tex,uv), b = texture(top,uv); o = mix(a, b, texture(m,uv).a*op*e.x*e.y); }', { tex: acc, top, m, op, crop: z || [0, 0, 1, 1] }, out);
    this.#drop(l);
    g.free(acc, m);
    return out;
  }

  // ---- 字幕 ----

  #captions(x, s, f, acc) {
    const base = baseOf(s), k = acc.w / s.w;
    for (const { t, c } of captionsAt(s, f)) {
      if (!c.s.trim()) continue;
      const q = textSprite({ ...t.st, s: c.s, ...c.st }, frameOf(s), base * k), tex = this.#upload('cap:' + c.id, { img: q.canvas, key: q }), W = q.w + q.pad * 2, H = q.h + q.pad * 2;
      const pos = (c.st?.pos ?? t.st.pos) / 100, h = q.h * base, y = clamp(s.h * pos - h, 0, s.h - h) + h / 2, al = t.st.align, half = (q.w * base) / 2, room = (s.w * (1 - t.st.wrap / 100)) / 2, cx = t.st.vert ? s.w - room - half : al === 'left' ? room + half : al === 'right' ? s.w - room - half : s.w / 2;
      this.#place(x, s, { t: tex, w: tex.w, h: tex.h, box: [q.pad / W, q.pad / H, q.w / W, q.h / H], bw: q.w * base, bh: h, cropped: true }, [1, 0, 0, 1, cx, t.st.vert ? s.h / 2 : y], { crop: null }, null, 1, acc, 'over', k);
    }
  }
}
