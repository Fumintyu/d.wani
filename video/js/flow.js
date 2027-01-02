// スローにしたときなどに、前のコマと次のコマの間の絵を作る。
//
//  mix  … 前後のコマを、ちょうどよい割合で重ねる（軽い。動きの速い所は二重に見える）
//  flow … 前後のコマで、どこがどれだけ動いたか（オプティカルフロー）を調べ、途中の位置まで動かした絵を作る
//  join … 切れ目の前と後ろの絵を、同じ調べ方で近づけながらとけこませる（トランジションの「モーフ」）
//
// 動きは、作りたい絵の各点から「前のコマのどこ」「次のコマのどこ」を見ればよいかの形で求める。
// こうすると、できた絵に穴があかない。小さく縮めた絵で大まかに求めてから、だんだん細かくしていく。

const PAIR = 'uniform sampler2D b; void main(){ o = vec4(luma(texture(tex,uv).rgb), luma(texture(b,uv).rgb), 0., 1.); }';
const HALF = 'void main(){ vec2 h = .5/vec2(textureSize(tex,0)); o = (texture(tex,uv+h)+texture(tex,uv-h)+texture(tex,uv+vec2(h.x,-h.y))+texture(tex,uv+vec2(-h.x,h.y)))*.25; }';
const SOFT = 'void main(){ vec2 h = 1.1/vec2(textureSize(tex,0)); o = texture(tex,uv)*.25+(texture(tex,uv+vec2(h.x,0.))+texture(tex,uv-vec2(h.x,0.))+texture(tex,uv+vec2(0.,h.y))+texture(tex,uv-vec2(0.,h.y)))*.125+(texture(tex,uv+h)+texture(tex,uv-h)+texture(tex,uv+vec2(h.x,-h.y))+texture(tex,uv+vec2(-h.x,h.y)))*.0625; }';
// いまの見つもりで動かしたときの、明るさの傾き（横・縦）と、残っているちがい
const DIFF = `uniform sampler2D fl; uniform float k;
void main(){ vec2 f = texture(fl,uv).xy, a = uv-k*f, b = uv+(1.-k)*f, h = 1./vec2(textureSize(tex,0)), x = vec2(h.x,0.), y = vec2(0.,h.y);
  vec2 ga = vec2(texture(tex,a+x).r-texture(tex,a-x).r, texture(tex,a+y).r-texture(tex,a-y).r)*.5, gb = vec2(texture(tex,b+x).g-texture(tex,b-x).g, texture(tex,b+y).g-texture(tex,b-y).g)*.5;
  float d = texture(tex,b).g-texture(tex,a).r, in_ = step(0.,min(min(a.x,a.y),min(b.x,b.y)))*step(max(max(a.x,a.y),max(b.x,b.y)),1.);
  o = vec4(ga*k+gb*(1.-k), d, (in_*.98+.02)/(1.+d*d*40.)); }`;
// まわりの点も合わせて、ちがいがいちばん小さくなる動きへ直す。手がかりのない平らな所は、まわりの動きに合わせる
const SOLVE = `uniform sampler2D fl; uniform float keep;
void main(){ vec2 s = vec2(textureSize(tex,0)), h = 1./s, f = texture(fl,uv).xy, t = vec2(0.), m = vec2(0.); vec3 g = vec3(0.); float n = 0.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { vec2 q = vec2(float(i),float(j)); vec4 d = texture(tex, uv+q*h); float w = exp(-dot(q,q)*.22)*d.w; g += w*vec3(d.x*d.x, d.x*d.y, d.y*d.y); t += w*d.xy*d.z; n += w; }
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) m += texture(fl, uv+vec2(float(i),float(j))*h*2.).xy;
  g /= max(n,.01); t /= max(n,.01); m = (m/9.-f)*s; float a = g.x+keep, c = g.z+keep, e = a*c-g.y*g.y; vec2 r = keep*m-t, v = vec2(c*r.x-g.y*r.y, a*r.y-g.y*r.x)/max(e,1e-9); float l = length(v);
  o = vec4(f+v*min(1., 1.6/max(l,1e-6))/s, 0., 1.); }`;
// 小さな物が速く動くと、少しずつ直す方法ではたどり着けない。粗い絵のうちに、近くを全部くらべて見つけておく
const SEEK = (n) => `uniform sampler2D fl; uniform float k;
void main(){ vec2 h = 1./vec2(textureSize(tex,0)), f = texture(fl,uv).xy, best = f; float low = 1e9;
  for (int v = -4; v <= 4; v++) for (int u = -4; u <= 4; u++) { vec2 m = vec2(float(u),float(v)), g = f+m*h, a = uv-k*g, b = uv+(1.-k)*g; float c = 0.;
    for (int j = -${n}; j <= ${n}; j++) for (int i = -${n}; i <= ${n}; i++) { vec2 q = vec2(float(i),float(j))*${n > 1 ? '1.' : '1.4'}*h; c += ${n > 1 ? '.4' : '1.'}*abs(texture(tex,a+q).r-texture(tex,b+q).g); }
    c += length(m)*.02+(min(min(a.x,a.y),min(b.x,b.y)) < 0. || max(max(a.x,a.y),max(b.x,b.y)) > 1. ? .3 : 0.); if (c < low) { low = c; best = g; } }
  o = vec4(best, 0., 1.); }`;
// 動かしたあとに残ったちがい、動かさなかったときのちがい、合わなかった所の割合
const LEFT = 'uniform sampler2D fl; uniform float k; void main(){ vec2 f = texture(fl,uv).xy, h = texture(tex,uv).rg; float d = abs(texture(tex,uv-k*f).r-texture(tex,uv+(1.-k)*f).g); o = vec4(d, abs(h.r-h.g), smoothstep(.05,.11,d), 1.); }';
// 合わなかった所の割合を、絵の全体でならす（縮めた絵のいちばん小さい段は、端が落ちて正しい平均にならない）
const ALL = 'void main(){ float s = 0.; for (int j = 0; j < 14; j++) for (int i = 0; i < 24; i++) s += textureLod(tex, (vec2(float(i),float(j))+.5)/vec2(24.,14.), 3.5).b; o = vec4(s/336.); }';
const MAKE = `uniform sampler2D b, fl, er, mean; uniform float k;
void main(){ vec2 f = texture(fl,uv).xy, p = uv-k*f, q = uv+(1.-k)*f; vec4 x = texture(tex,p), y = texture(b,q); vec2 e = textureLod(er,uv,1.5).rg; float all = texture(mean,vec2(.5)).r;
  float w = k, ia = step(0.,min(p.x,p.y))*step(max(p.x,p.y),1.), ib = step(0.,min(q.x,q.y))*step(max(q.x,q.y),1.), near = smoothstep(.35,.65,k);
  w = mix(w, near, smoothstep(.04,.16,e.r)); w = ia < .5 ? 1. : ib < .5 ? 0. : w; vec4 c = mix(x,y,w);
  float bad = max(smoothstep(.0,.05,e.r-e.g), smoothstep(.05,.08,all)); o = mix(c, k < .5 ? texture(tex,uv) : texture(b,uv), bad); }`;
// 前の絵は後ろの絵の形へ、後ろの絵は前の絵の形から動かして重ねる。動かしても合わない所と、全体が合わないとき（ちがう場面）は、その場でとけこませる
const JOIN = `uniform sampler2D b, fl, er, mean; uniform float k;
void main(){ vec2 f = texture(fl,uv).xy, p = uv-k*f, q = uv+(1.-k)*f, e = textureLod(er,uv,1.5).rg; float w = smoothstep(.1,.9,k), ia = step(0.,min(p.x,p.y))*step(max(p.x,p.y),1.), ib = step(0.,min(q.x,q.y))*step(max(q.x,q.y),1.);
  o = mix(mix(texture(tex,p), texture(b,q), ia < .5 ? 1. : ib < .5 ? 0. : w), mix(texture(tex,uv), texture(b,uv), w), max(smoothstep(0.,.06,e.r-e.g), smoothstep(.03,.09,texture(mean,vec2(.5)).r))); }`;
const MIX = 'uniform sampler2D b; uniform float k; void main(){ o = mix(texture(tex,uv), texture(b,uv), k); }';

/** a と b の間の、k（0〜1）の所の絵。返した描きこみ先は、使い終わったら free する。fine … ていねいに調べる（書き出し用） */
export function between(g, how, a, b, k, fine = true) {
  const out = g.target(a.w, a.h);
  if (how === 'mix' || !g.half) return g.draw('tw-mix', MIX, { tex: a, b, k }, out);
  // 明るさだけの小さな絵を、半分ずつ縮めながら作る。赤に前のコマ、緑に次のコマを入れる
  const side = fine ? 420 : 220, z = Math.min(1, side / Math.max(a.w, a.h)), W = Math.max(8, Math.round(a.w * z)), H = Math.max(8, Math.round(a.h * z));
  let t = g.draw('tw-pair', PAIR, { tex: a, b }, g.target(Math.max(W, a.w / 2), Math.max(H, a.h / 2)));
  const next = (w, h, soft) => { const d = g.draw(soft ? 'tw-soft' : 'tw-half', soft ? SOFT : HALF, { tex: t }, g.target(w, h)); return d; };
  while (t.w > W) { const d = next(Math.max(W, t.w / 2), Math.max(H, t.h / 2)); g.free(t); t = d; }
  const levels = [t];
  while (Math.min(t.w, t.h) > 14 && levels.length < 7) { t = next(Math.max(4, t.w / 2), Math.max(4, t.h / 2), true); levels.push(t); }
  let f = g.clear(g.target(t.w, t.h));
  const seek = how === 'join' ? [25, 50] : [50]; // 近くを全部くらべる、絵の細かさ。切れ目の前後では大きく動いていることがあるので、もっと粗い絵でも探す
  for (let i = levels.length - 1; i >= 0; i--) {
    const l = levels[i], times = i > 2 ? 5 : fine ? 4 : i ? 3 : 2;
    if (Math.min(l.w, l.h) >= seek[0]) { seek.shift(); const d = g.draw(fine ? 'tw-seek2' : 'tw-seek1', SEEK(fine ? 2 : 1), { tex: l, fl: f, k }, g.target(l.w, l.h)); g.free(f); f = d; }
    for (let n = 0; n < times; n++) {
      const d = g.draw('tw-diff', DIFF, { tex: l, fl: f, k }, g.target(l.w, l.h)), s = g.draw('tw-solve', SOLVE, { tex: d, fl: f, keep: 0.0004 }, g.target(l.w, l.h));
      g.free(d, f);
      f = s;
    }
  }
  const er = g.target(levels[0].w, levels[0].h, 'half', true);
  g.draw('tw-left', LEFT, { tex: levels[0], fl: f, k }, er);
  g.mips(er);
  const mean = g.draw('tw-all', ALL, { tex: er }, g.target(1, 1));
  g.draw(how === 'join' ? 'tw-join' : 'tw-make', how === 'join' ? JOIN : MAKE, { tex: a, b, fl: f, er, mean, k }, out);
  g.mips(er, false);
  g.free(er, mean, f, ...levels);
  return out;
}
