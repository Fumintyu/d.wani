// トランジション（場面の切り替え）の一覧。前の絵 a と次の絵 b を、進み具合 k（0→1）で混ぜる。
//
//  mid … まん中で前後が入れ替わるもの。片側だけにつけたときは、半分だけを使う
//  dur … おすすめの長さ（秒）
//  join … 動きを調べて、前後の絵を近づけながらつなぐ（flow.js）

import { between } from './flow.js';

const num = (k, name, min, max, def, unit = '', step = 1) => ({ k, name, type: 'num', min, max, def, unit, step });
const ang = (k, name, def = 0) => ({ k, name, type: 'num', min: -360, max: 360, def, unit: '°', step: 1 });
const on = (k, name, def = false) => ({ k, name, type: 'bool', def });
const col = (k, name, def) => ({ k, name, type: 'color', def });
const pick = (k, name, items, def = 0) => ({ k, name, type: 'choice', items, def });
const pt = (k, name, def = [50, 50]) => ({ k, name, type: 'pt', def });
const DIR = ['左へ', '右へ', '上へ', '下へ'];
const soft = num('f', '境目のぼかし', 0, 100, 0, '%'), edge = num('w', '境界線の太さ', 0, 100, 0), ink = col('c', '境界線の色', '#ffffff');

export const TRANS = [
  { id: 'dissolve', cat: 'ディゾルブ', name: 'クロスディゾルブ', en: 'cross dissolve とけこむ', dur: 1, p: [], glsl: 'vec4 tr(vec2 uv){ return mix(A(uv), B(uv), k); }' },
  { id: 'morph', cat: 'ディゾルブ', name: 'モーフ（切れ目かくし）', en: 'morph cut モーフカット ジャンプカット なめらか つなぐ', dur: 0.5, join: true, p: [], note: '同じ場面の途中を切った所（話の間をつめた所など）の、絵の飛びを目立たなくします。ちがう場面どうしでは、とけこむように切りかわります。', glsl: 'vec4 tr(vec2 uv){ return mix(A(uv), B(uv), k); }' },
  { id: 'film', cat: 'ディゾルブ', name: 'フィルムディゾルブ', en: 'film dissolve', dur: 1, p: [], glsl: 'vec4 tr(vec2 uv){ vec4 x = A(uv), y = B(uv); vec4 m = mix(vec4(toLin(un(x).rgb)*x.a,x.a), vec4(toLin(un(y).rgb)*y.a,y.a), k); return vec4(toGam(un(m).rgb)*m.a, m.a); }' },
  { id: 'add', cat: 'ディゾルブ', name: '加算ディゾルブ', en: 'additive dissolve', dur: 1, p: [], glsl: 'vec4 tr(vec2 uv){ return min(A(uv)*min(1.,2.-2.*k)+B(uv)*min(1.,2.*k), 1.); }' },
  { id: 'black', cat: 'ディゾルブ', name: '暗転', en: 'dip to black 黒', dur: 1, mid: true, p: [col('c', '色', '#000000')], glsl: 'vec4 tr(vec2 uv){ vec4 c = vec4(p_c,1.); return k < .5 ? mix(A(uv),c,k*2.) : mix(c,B(uv),k*2.-1.); }' },
  { id: 'white', cat: 'ディゾルブ', name: 'ホワイトアウト', en: 'dip to white 白転', dur: 0.8, mid: true, p: [col('c', '色', '#ffffff')], glsl: 'vec4 tr(vec2 uv){ vec4 c = vec4(p_c,1.); return k < .5 ? mix(A(uv),c,k*2.) : mix(c,B(uv),k*2.-1.); }' },
  { id: 'flash', cat: 'ディゾルブ', name: 'フラッシュ', en: 'flash 閃光', dur: 0.4, mid: true, p: [num('amt', '明るさ', 0, 300, 140, '%')], glsl: 'vec4 tr(vec2 uv){ vec4 c = k < .5 ? A(uv) : B(uv); float f = pow(1.-abs(k*2.-1.), 2.)*p_amt*.01; return vec4(min(c.rgb*(1.+f*2.)+f*.9*c.a, c.a), c.a); }' },
  { id: 'luma', cat: 'ディゾルブ', name: '明るさで溶ける', en: 'luma fade', dur: 1, p: [pick('m', '先に変わる部分', ['明るい部分', '暗い部分'])], glsl: 'vec4 tr(vec2 uv){ vec4 x = A(uv), y = B(uv); float l = luma(un(x.a > .01 ? x : y).rgb); if (p_m==0) l = 1.-l; float t = k*1.3-.15; return mix(x, y, smoothstep(l-.15, l+.15, t)); }' },
  { id: 'noise', cat: 'ディゾルブ', name: 'もやで溶ける', en: 'noise cloud ink dissolve インク', dur: 1, p: [num('size', 'もやの大きさ', 5, 300, 60, '%'), num('f', 'なめらかさ', 1, 100, 25, '%')], glsl: 'vec4 tr(vec2 uv){ float n = clamp((fbm(uv*vec2(asp,1.)*300./p_size+3.)-.2)/.56,0.,1.), s = p_f*.008+.004, t = mix(-s, 1.+s, k); return mix(A(uv), B(uv), smoothstep(n-s, n+s, t)); }' },

  { id: 'wipe', cat: 'ワイプ', name: 'ワイプ', en: 'linear wipe', dur: 0.8, p: [ang('a', '角度'), soft, edge, ink], glsl: 'vec4 tr(vec2 uv){ vec2 n = rot(p_a*PI/180.)*vec2(1.,0.), s = vec2(asp,1.); float d = dot((uv-.5)*s,n)/(abs(n.x)*asp+abs(n.y))+.5; return cut(uv, d); }' },
  { id: 'barn', cat: 'ワイプ', name: '観音開き', en: 'barn doors', dur: 0.8, p: [pick('m', '向き', ['左右に開く', '上下に開く', '左右から閉じる', '上下から閉じる']), soft, edge, ink], glsl: 'vec4 tr(vec2 uv){ float d = abs((p_m%2==0 ? uv.x : uv.y)-.5)*2.; return cut(uv, p_m < 2 ? d : 1.-d); }' },
  { id: 'clock', cat: 'ワイプ', name: '時計', en: 'clock wipe', dur: 1, p: [soft, edge, ink], glsl: 'vec4 tr(vec2 uv){ vec2 q = (uv-.5)*vec2(asp,1.); return cut(uv, fract(atan(q.x,-q.y)/(2.*PI))); }' },
  { id: 'iris', cat: 'ワイプ', name: 'アイリス', en: 'iris round heart star 円 ハート 星', dur: 0.9, p: [pick('m', '形', ['円', '四角', 'ひし形', '星', 'ハート']), pt('at', '中心'), soft, edge, ink, on('rev', '外から閉じる')],
    glsl: `vec4 tr(vec2 uv){ vec2 s = vec2(asp,1.), q = (uv-p_at*.01)*s, m = max(p_at*.01, 1.-p_at*.01)*s; float d, L = length(m); if (p_m==0) d = length(q)/L; else if (p_m==1) d = max(abs(q.x)/m.x, abs(q.y)/m.y); else if (p_m==2) d = (abs(q.x)+abs(q.y))/(m.x+m.y);
      else if (p_m==3) { float a = atan(q.x,-q.y), w = 2.*PI/5.; a = abs(mod(a+w*.5,w)-w*.5); d = length(q)*(cos(a)+sin(a)*1.3)/L*.75; } else { vec2 h = vec2(abs(q.x), -q.y)/L; float lo = 0., hi = 4.; for (int i=0;i<14;i++) { float R = (lo+hi)*.5, x = h.x/R, y = 1.2*h.y/R-.72*sqrt(x)+.16; if (x*x+y*y < 1.) hi = R; else lo = R; } d = hi/1.85; }
      return cut(uv, p_rev > .5 ? 1.-min(d,1.) : d); }` },
  { id: 'blinds', cat: 'ワイプ', name: 'ブラインド', en: 'venetian blinds', dur: 0.8, p: [num('n', '枚数', 2, 40, 10), ang('a', '角度', 90), soft], glsl: 'vec4 tr(vec2 uv){ vec2 n = rot(p_a*PI/180.)*vec2(1.,0.); float d = (dot((uv-.5)*vec2(asp,1.),n)/(abs(n.x)*asp+abs(n.y))+.5)*p_n; return cut(uv, fract(d)); }' },
  { id: 'checker', cat: 'ワイプ', name: 'チェッカー', en: 'checkerboard 市松', dur: 0.9, p: [num('n', '横の数', 2, 30, 10)], glsl: 'vec4 tr(vec2 uv){ vec2 g = vec2(p_n, max(1.,floor(p_n/asp+.5))), q = uv*g, i = floor(q); float odd = mod(i.x+i.y,2.), t = clamp(k*2.-odd,0.,1.); return fract(q.x) < t ? B(uv) : A(uv); }' },
  { id: 'blocks', cat: 'ワイプ', name: 'ランダムブロック', en: 'random blocks', dur: 0.8, p: [num('n', '横の数', 2, 60, 16)], glsl: 'vec4 tr(vec2 uv){ vec2 g = vec2(p_n, max(1.,floor(p_n/asp+.5))); return hash(floor(uv*g)+5.) < k*1.001 ? B(uv) : A(uv); }' },
  { id: 'burn', cat: 'ワイプ', name: '燃える', en: 'burn 炎', dur: 1.4, p: [num('size', '模様の大きさ', 10, 300, 90, '%'), col('c', '炎の色', '#ff7a1a')], glsl: 'vec4 tr(vec2 uv){ float n = clamp((fbm(uv*vec2(asp,1.)*420./p_size+9.)-.2)/.56,0.,1.)*.86+.07, t = k*1.1-.02, d = n-t; vec4 x = A(uv), y = B(uv); if (d < 0.) { float e = smoothstep(-.035,0.,d); return vec4(y.rgb*(1.-e*.5)+p_c*e*.9, max(y.a,e)); } float h = smoothstep(.11,0.,d)*step(.001,k); vec3 r = x.rgb*(1.-smoothstep(.16,.03,d)*step(.001,k)); r += (p_c*1.3+vec3(.5,.35,.1)*smoothstep(.03,0.,d))*h*h; return vec4(min(r,1.), max(x.a,h*h)); }' },

  { id: 'push', cat: 'スライド', name: '押し出し', en: 'push slide スライド', dur: 0.6, p: [pick('d', '向き', DIR)], glsl: 'vec4 tr(vec2 uv){ vec2 d = dir(p_d); float e = eio(k); vec2 q = uv-d*e; return q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1. ? A(q) : B(uv+d*(1.-e)); }' },
  { id: 'cover', cat: 'スライド', name: 'かぶさる', en: 'cover', dur: 0.6, p: [pick('d', '向き', DIR)], glsl: 'vec4 tr(vec2 uv){ vec2 d = dir(p_d); float e = 1.-pow(1.-k,3.); vec2 q = uv+d*(1.-e); if (q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1.) return B(q); vec4 x = A(uv-d*e*.25); return vec4(x.rgb*(1.-.45*e), x.a); }' },
  { id: 'uncover', cat: 'スライド', name: 'はがれて現れる', en: 'uncover reveal', dur: 0.6, p: [pick('d', '向き', DIR)], glsl: 'vec4 tr(vec2 uv){ vec2 d = dir(p_d); float e = k*k*k; vec2 q = uv-d*e; if (q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1.) return A(q); vec4 x = B(uv+d*(1.-e)*.25); return vec4(x.rgb*(1.-.45*(1.-e)), x.a); }' },
  { id: 'split', cat: 'スライド', name: 'まん中から割れる', en: 'split', dur: 0.7, p: [pick('m', '向き', ['左右', '上下'])], glsl: 'vec4 tr(vec2 uv){ float e = eio(k)*.5; vec2 q = uv; float x = p_m==0 ? uv.x : uv.y, s = x < .5 ? e : -e; float y = x+s; bool in_ = x < .5 ? y < .5 : y > .5; if (p_m==0) q.x = y; else q.y = y; if (in_) return A(q); float z = 1.-.12*(1.-k); return B((uv-.5)*z+.5); }' },
  { id: 'stripes', cat: 'スライド', name: 'しましま', en: 'band slide stripes', dur: 0.7, p: [num('n', '本数', 2, 24, 7), pick('m', '向き', ['横', '縦'])], glsl: 'vec4 tr(vec2 uv){ float i = floor((p_m==0 ? uv.y : uv.x)*p_n), s = mod(i,2.) < .5 ? 1. : -1., e = eio(clamp(k*1.35-.35*i/p_n,0.,1.)); vec2 d = p_m==0 ? vec2(s,0.) : vec2(0.,s), q = uv-d*e; return q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1. ? A(q) : B(uv+d*(1.-e)); }' },
  { id: 'whip', cat: 'スライド', name: 'ホイップパン', en: 'whip pan 高速パン', dur: 0.5, p: [pick('d', '向き', DIR), num('blur', 'ブレ', 0, 200, 100, '%')], glsl: 'vec4 tr(vec2 uv){ vec2 d = dir(p_d); vec4 c = vec4(0.); float j = hash(uv*res)-.5; for (int i=0;i<24;i++) { float t = clamp(k+((float(i)+.5+j)/24.-.5)*.16*p_blur*.01,0.,1.), e = t < .5 ? 16.*t*t*t*t*t : 1.-pow(2.-2.*t,5.)*.5; vec2 q = uv-d*e; c += q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1. ? A(q) : B(uv+d*(1.-e)); } return c/24.; }' },

  { id: 'zoom', cat: 'ズーム・回転', name: 'ズーム', en: 'zoom', dur: 0.6, p: [pt('at', '中心')], glsl: 'vec4 tr(vec2 uv){ vec2 m = p_at*.01; vec4 x = A((uv-m)/(1.+k*k*k*1.4)+m), y = B((uv-m)/mix(1.5,1.,1.-pow(1.-k,3.))+m); return mix(x, y, clamp((k-.25)*2.2,0.,1.)); }' },
  { id: 'zoomblur', cat: 'ズーム・回転', name: 'クロスズーム', en: 'cross zoom blur', dur: 0.6, p: [pt('at', '中心'), num('blur', 'ブレ', 0, 200, 100, '%')], glsl: 'vec4 tr(vec2 uv){ vec2 m = p_at*.01; float s = sin(k*PI), z = k < .5 ? 1.+k*k*5. : 1./(1.+(1.-k)*(1.-k)*3.), j = hash(uv*res); vec4 x = vec4(0.), y = x; for (int i=0;i<20;i++) { float t = 1.-(float(i)+j)/20.*.30*s*p_blur*.01; vec2 q = (uv-m)*t/z; x += A(mirror(q+m)); y += B(mirror(q+m)); } return mix(x, y, smoothstep(.38,.62,k))/20.; }' },
  { id: 'spin', cat: 'ズーム・回転', name: 'スピン', en: 'spin rotate 回転', dur: 0.6, p: [pick('d', '向き', ['右まわり', '左まわり']), num('blur', 'ブレ', 0, 200, 100, '%')], glsl: 'vec4 tr(vec2 uv){ vec2 s = vec2(asp,1.), q = (uv-.5)*s; vec4 c = vec4(0.); float j = hash(uv*res)-.5, g = p_d==0 ? -1. : 1.; for (int i=0;i<20;i++) { float t = clamp(k+((float(i)+.5+j)/20.-.5)*.16*p_blur*.01,0.,1.), e = eio(t); bool f = t < .5; float a = g*(f ? e : e-1.)*PI, z = 1.+.45*sin(t*PI); vec2 p = rot(a)*q/z/s+.5; c += f ? A(mirror(p)) : B(mirror(p)); } return c/20.; }' },
  { id: 'flip', cat: 'ズーム・回転', name: '3Dフリップ', en: 'flip over 裏返す', dur: 0.8, mid: true, p: [pick('m', '向き', ['左右', '上下'])], glsl: 'vec4 tr(vec2 uv){ vec2 q = uv*2.-1.; if (p_m==1) q = q.yx; float e = eio(k), a = e*PI, D = 3.; bool f = e < .5; if (!f) a -= PI; float ca = cos(a), sa = sin(a), X = q.x*D/(D*ca+q.x*sa), w = 1.-X*sa/D; vec2 p = vec2(X, q.y*w); if (abs(p.x) > 1. || abs(p.y) > 1. || ca < .001) return vec4(0.,0.,0.,1.); if (p_m==1) p = p.yx; p = p*.5+.5; vec4 c = f ? A(p) : B(p); return vec4(c.rgb*(.45+.55*ca), 1.); }' },
  { id: 'cube', cat: 'ズーム・回転', name: 'キューブ', en: 'cube spin 立方体', dur: 0.8, p: [pick('d', '向き', ['左へ', '右へ'])], glsl: 'vec4 tr(vec2 uv){ float e = eio(k), g = p_d==0 ? 1. : -1., D = 2.1; vec3 ro = vec3(0.,0.,-D), rd = vec3(uv.x-.5, uv.y-.5, D-.5); vec4 best = vec4(0.,0.,0.,1.); float near = 1e9; for (int i=0;i<2;i++) { float a = g*(float(i)*PI*.5-e*PI*.5); vec3 n = vec3(sin(a),0.,-cos(a)); float dn = dot(rd,n); if (dn > -.0001) continue; float t = (.5-dot(ro,n))/dn; vec3 p = ro+rd*t; vec2 q = vec2(dot(p,vec3(cos(a),0.,sin(a))), p.y)+.5; if (t > 0. && t < near && q.x >= 0. && q.x <= 1. && q.y >= 0. && q.y <= 1.) { near = t; vec4 c = i==0 ? A(q) : B(q); best = vec4(c.rgb*(.4+.6*cos(a)), 1.); } } return best; }' },
  { id: 'page', cat: 'ズーム・回転', name: 'ページめくり', en: 'page peel turn', dur: 1, p: [ang('a', '角度', 20)], glsl: `vec4 tr(vec2 uv){ vec2 s = vec2(asp,1.), q = uv*s, n = rot(-p_a*PI/180.)*vec2(1.,0.); float R = .13, mx = max(0.,n.x)*s.x+max(0.,n.y), mn = min(0.,n.x)*s.x+min(0.,n.y), L = mix(mx, mn-PI*R, eio(k)*1.), d = dot(q,n)-L; vec2 f; vec4 b = B(uv);
      #define IN(p) (p.x >= 0. && p.y >= 0. && p.x <= s.x && p.y <= s.y)
      if (d > R) { b.rgb *= 1.-.35*smoothstep(R*2.6, R, d)*step(.001,k)*(1.-k); return b; }
      if (d > 0.) { float t = asin(d/R); f = q+n*(R*(PI-t)-d); if (IN(f)) { vec4 c = A(f/s); return vec4(mix(c.rgb, vec3(.93), .72)*(.62+.38*cos(t*.9)), 1.); } f = q+n*(R*t-d); if (IN(f)) { vec4 c = A(f/s); return vec4(c.rgb*(1.-.35*sin(t)), c.a); } b.rgb *= .72; return b; }
      f = q+n*(PI*R-2.*d); if (IN(f)) { vec4 c = A(f/s); return vec4(mix(c.rgb, vec3(.93), .72)*.98, 1.); } vec4 a = A(uv); a.rgb *= 1.-.3*smoothstep(-.10,0.,d-(0.))*step(.001,k); return a; }` },

  { id: 'blur', cat: 'とくしゅ', name: 'ぼかし', en: 'blur dissolve', dur: 0.8, p: [num('r', 'ぼかしの量', 1, 300, 60)], glsl: 'vec4 tr(vec2 uv){ float r = sin(k*PI)*p_r*U, j = hash(uv*res)*6.283; vec4 x = vec4(0.), y = x; for (int i=0;i<36;i++) { float t = (float(i)+.5)/36.; vec2 d = vec2(cos(float(i)*2.39996+j), sin(float(i)*2.39996+j))*sqrt(t)*r/res; x += A(clamp(uv+d,0.,1.)); y += B(clamp(uv+d,0.,1.)); } return mix(x, y, smoothstep(.3,.7,k))/36.; }' },
  { id: 'mosaic', cat: 'とくしゅ', name: 'モザイク', en: 'pixelate', dur: 0.8, p: [num('size', 'マスの大きさ', 4, 300, 90)], glsl: 'vec4 tr(vec2 uv){ float s = max(1., pow(1.-abs(k*2.-1.),1.5)*p_size*U); vec2 q = s > 1.5 ? (floor((uv-.5)*res/s)+.5)*s/res+.5 : uv; vec4 x = vec4(0.), y = x; for (int i=0;i<9;i++) { vec2 d = vec2(i%3-1,i/3-1)*.3*(s-1.)/res; x += A(clamp(q+d,0.,1.)); y += B(clamp(q+d,0.,1.)); } return mix(x, y, smoothstep(.42,.58,k))/9.; }' },
  { id: 'glitch', cat: 'とくしゅ', name: 'グリッチ', en: 'glitch', dur: 0.5, p: [num('amt', '強さ', 0, 200, 100, '%')], glsl: 'vec4 tr(vec2 uv){ float s = pow(sin(k*PI),.7)*p_amt*.01, t = floor(k*14.), y = floor(uv.y*(9.+hash(vec2(t,2.))*26.)), r = hash(vec2(y,t)); vec2 q = vec2(mirror(vec2(uv.x+(r > .45 ? (hash(vec2(y*3.,t+5.))-.5)*.42*s : 0.),.5)).x, uv.y); float e = .018*s, m = k+(hash(vec2(y,t+8.))-.5)*.7*s; vec4 c; for (int i=0;i<3;i++) { vec2 p = clamp(q+vec2(float(i-1)*e,0.),0.,1.); vec4 v = m > .5 ? B(p) : A(p); c[i] = v[i]; c.a = max(c.a, v.a); } c.rgb += (hash(vec2(floor(uv.x*90.),y+t*7.))-.5)*step(.86,r)*s*.9; return vec4(clamp(c.rgb,0.,1.)*step(.001,c.a), c.a); }' },
  { id: 'ripple', cat: 'とくしゅ', name: '波紋', en: 'ripple water 水', dur: 1, p: [num('amp', '波の高さ', 0, 200, 50), num('n', '波の数', 1, 40, 12)], glsl: 'vec4 tr(vec2 uv){ vec2 q = (uv-.5)*vec2(asp,1.); float r = length(q), w = sin(r*p_n*6.283-k*22.)*sin(k*PI)*p_amp*U; vec2 d = normalize(q+.0001)*w/res; return mix(A(clamp(uv+d,0.,1.)), B(clamp(uv+d,0.,1.)), smoothstep(.25,.75,k)); }' },
  { id: 'leak', cat: 'とくしゅ', name: '光もれ', en: 'light leak', dur: 1, p: [col('c', '色', '#ff8a3c'), num('amt', '強さ', 0, 300, 120, '%')], glsl: 'vec4 tr(vec2 uv){ vec4 c = mix(A(uv),B(uv),smoothstep(.35,.65,k)); float s = sin(k*PI), x = uv.x+.35*sin(uv.y*3.+1.), g = pow(fbm(vec2(uv.x*1.6-k*2.4, uv.y*1.1+2.)),1.4)*smoothstep(.75,.0,abs(x-k*1.9+.45)); vec3 l = (p_c*g*2.4+vec3(1.,.85,.6)*pow(g,2.)*2.2)*s*p_amt*.01; return vec4(min(c.rgb+l, 1.), max(c.a, min(1.,g*s))); }' },
  { id: 'bite', cat: 'とくしゅ', name: 'ガブッ', en: 'bite ワニ 口', dur: 0.9, mid: true, p: [], glsl: `vec4 jaw(vec2 q, float off, float reach, float tw, float th){ float x = q.x/tw-off, gum = reach-th, tip = gum+th*(1.-abs(2.*fract(x)-1.)), band = gum-th*.3, a = clamp(tip-q.y+.5,0.,1.); vec3 c = vec3(1.,.992,.949); c = mix(c, vec3(1.,.416,.361), clamp(gum-q.y+.5,0.,1.)); vec3 skin = vec3(.247,.561,.384);
      float i = floor(q.x/tw*2.), cy = gum-th*(mod(i,2.) > .5 ? .95 : 1.35); skin = mix(skin, vec3(.204,.478,.325), clamp(tw*.1-length(vec2(q.x-(i+.5)*tw*.5, q.y-cy))+.5,0.,1.)); c = mix(c, skin, clamp(band-q.y+.5,0.,1.)); return vec4(c*a, a); }
      vec4 tr(vec2 uv){ bool f = k < .5; vec4 s = f ? A(uv) : B(uv); float n = max(4., floor(res.x/min(res.x,res.y)*5.+.5)), tw = res.x/n, th = tw*.8, e, t; if (f) { t = min(1.,k*2.25); e = t*t*t; } else { t = max(0.,(k-.56)/.44); e = 1.-eio(t); } float reach = e*(res.y*.5+th*.5); vec2 q = uv*res; vec4 j = jaw(q,0.,reach,tw,th); s = j+s*(1.-j.a); j = jaw(vec2(q.x,res.y-q.y),-.5,reach,tw,th); return j+s*(1.-j.a); }` },
];

const HEAD = `uniform sampler2D a, b; uniform float k, U, asp;
vec4 A(vec2 p){ return texture(a,p); } vec4 B(vec2 p){ return texture(b,p); }
float eio(float x){ return x < .5 ? 4.*x*x*x : 1.-pow(2.-2.*x,3.)*.5; }
vec2 dir(int d){ return d==0 ? vec2(-1.,0.) : d==1 ? vec2(1.,0.) : d==2 ? vec2(0.,-1.) : vec2(0.,1.); }
`;
const CUT = `vec4 cut(vec2 uv, float d){ float s = p_f*.005, px = fwidth(d); if (px > .2) px = .002; s = max(s, px*.75); float w = W*U/res.y, t = mix(-s-w, 1.+s+w, k), m = smoothstep(t+s, t-s, d); vec4 c = mix(A(uv), B(uv), m); if (w > 0.) c = mix(c, vec4(IC,1.), smoothstep(w+px, w, abs(d-t))); return c; }`;
const TYPES = { num: 'float', bool: 'float', color: 'vec3', choice: 'int', pt: 'vec2' };
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);

export const transOf = (id) => TRANS.find((x) => x.id === id) || TRANS[0];
export const TRANS_CATS = [...new Set(TRANS.map((x) => x.cat))];
export const transDefaults = (id) => structuredClone(Object.fromEntries(transOf(id).p.map((x) => [x.k, x.def])));

/** a から b へ、進み具合 k の絵を dst に描く。a か b がないときは透明として扱う */
export function applyTrans(g, type, params, a, b, k, U, dst, { high = false, lite = false } = {}) {
  const def = transOf(type);
  if (def.join && a && b && !lite) { const t = between(g, 'join', a, b, k, high); g.draw('tr-copy', 'void main(){ o = texture(tex,uv); }', { tex: t }, dst); g.free(t); return dst; }
  const u = { a: a || g.none, b: b || g.none, U, asp: dst.w / dst.h, res: [dst.w, dst.h] };
  u.k = !def.mid || (a && b) ? k : a ? k / 2 : 0.5 + k / 2;
  for (const x of def.p) { const v = params?.[x.k] ?? x.def; u['p_' + x.k] = x.type === 'color' ? rgb(v) : x.type === 'bool' ? +!!v : v; }
  const has = (k) => def.p.some((x) => x.k === k), cut = def.glsl.includes('cut(') ? CUT.replace('W*U', has('w') ? 'p_w*U' : '0.').replace('IC', has('w') ? 'p_c' : 'vec3(0.)') : '';
  return g.draw('tr-' + def.id, `${HEAD}${def.p.map((x) => `uniform ${TYPES[x.type]} p_${x.k};`).join(' ')}\n${cut}\n${def.glsl}\nvoid main(){ o = tr(uv); }`, u, dst);
}
