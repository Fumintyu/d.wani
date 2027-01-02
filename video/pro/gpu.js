// WebGL2 の薄い土台。シェーダー・描きこみ先（テクスチャ）・素材の転送だけを受け持つ。
//
// 約束ごと
//  ・テクスチャの0行目は、いつも絵の上端。最後に画面へ出すときだけ上下を返す
//  ・色は「アルファを掛けた値」（premultiplied）で持つ
//  ・途中の計算は16ビット浮動小数で行い、重ねがけしても色が段々にならないようにする

const VERT = `#version 300 es
layout(location=0) in vec2 p;
uniform vec4 rect; uniform mat3 mat; uniform bool quad;
out vec2 uv;
void main(){
  if (quad) { uv = mix(rect.xy, rect.zw, p*.5+.5); vec3 q = mat * vec3(uv, 1.); gl_Position = vec4(q.xy, 0., q.z); }
  else { uv = p*.5+.5; gl_Position = vec4(p, 0., 1.); }
}`;

/** どのシェーダーでも使える関数 */
export const COMMON = `
#define PI 3.14159265359
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
vec4 un(vec4 c){ return c.a > .0001 ? vec4(c.rgb/c.a, c.a) : vec4(0.); }
vec4 pre(vec4 c){ return vec4(c.rgb*c.a, c.a); }
vec3 toLin(vec3 c){ c = max(c, 0.); return mix(c/12.92, pow((c+.055)/1.055, vec3(2.4)), step(.04045, c)); }
vec3 toGam(vec3 c){ c = max(c, 0.); return mix(c*12.92, 1.055*pow(c, vec3(1./2.4))-.055, step(.0031308, c)); }
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash2(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q += dot(q, q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+17.; a*=.5; } return s; }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,s,-s,c); }
vec3 rgb2hsl(vec3 c){ float a=max(c.r,max(c.g,c.b)), b=min(c.r,min(c.g,c.b)), d=a-b, l=(a+b)*.5, s=0., h=0.;
  if(d>.00001){ s = d/max(1.-abs(2.*l-1.), .00001); h = a==c.r ? mod((c.g-c.b)/d,6.) : a==c.g ? (c.b-c.r)/d+2. : (c.r-c.g)/d+4.; h/=6.; } return vec3(h,min(s,1.),l); }
vec3 hue(float h){ return clamp(abs(mod(h*6.+vec3(0,4,2),6.)-3.)-1., 0., 1.); }
vec3 hsl2rgb(vec3 c){ return c.z + c.y*(hue(c.x)-.5)*(1.-abs(2.*c.z-1.)); }
vec2 mirror(vec2 p){ return 1.-abs(mod(p,2.)-1.); }
`;
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
in vec2 uv; out vec4 o;
uniform sampler2D tex; uniform vec2 res;
${COMMON}`;

/** なめらかに、くっきり読む（拡大や半端なずれでも、ぼけにくい） */
export const SHARP = `vec4 cub(vec2 p){ vec2 s = vec2(textureSize(tex,0)), q = p*s-.5, i = floor(q), f = q-i, a = f*(-.5+f*(1.-.5*f)), b = 1.+f*f*(-2.5+1.5*f), c = f*(.5+f*(2.-1.5*f)), d = f*f*(-.5+.5*f), g = b+c, m = (i+.5+c/g)/s, l = (i-.5)/s, r = (i+2.5)/s;
  return max(vec4(0.), (texture(tex,vec2(m.x,l.y))*g.x*a.y+texture(tex,vec2(l.x,m.y))*a.x*g.y+texture(tex,m)*g.x*g.y+texture(tex,vec2(r.x,m.y))*d.x*g.y+texture(tex,vec2(m.x,r.y))*g.x*d.y)/(g.x*a.y+a.x*g.y+g.x*g.y+d.x*g.y+g.x*d.y)); }`;

export class Gpu {
  #progs = new Map();
  #pool = new Map(); // 'w×h' → 空いている描きこみ先
  #live = new Set();
  #tick = 0;
  #reads = 0; #epoch = 0;

  constructor(canvas = document.createElement('canvas'), alpha = false) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', { alpha, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' }));
    if (!gl) throw new Error('no-webgl2');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.#init(); this.onrestore?.(); });
    this.#init();
  }

  #init() {
    const { gl } = this;
    this.#progs.clear();
    this.#pool.clear();
    this.#live.clear();
    this.#reads = 0; this.#epoch++;
    this.half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    gl.getExtension('OES_texture_float_linear');
    this.max = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DITHER);
    this.none = this.#texture(1, 1, gl.RGBA8);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  get ok() { return !this.lost && !this.gl.isContextLost(); }

  // ---- シェーダー ----

  /** 名前ごとに一度だけ組み立てる。src は main を含む本体 */
  #program(name, src) {
    const hit = this.#progs.get(name);
    if (hit) return hit;
    const { gl } = this, prog = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, HEAD + src]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, text);
      gl.compileShader(sh);
      gl.attachShader(prog, sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        const log = gl.getShaderInfoLog(sh), n = +/0:(\d+)/.exec(log)?.[1] || 0;
        throw new Error(`シェーダー ${name}: ${log}\n${text.split('\n').slice(Math.max(0, n - 3), n + 2).join('\n')}`);
      }
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`シェーダー ${name}: ${gl.getProgramInfoLog(prog)}`);
    const u = new Map();
    for (let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) {
      const a = gl.getActiveUniform(prog, i);
      u.set(a.name.replace(/\[0\]$/, ''), { at: gl.getUniformLocation(prog, a.name), type: a.type, size: a.size });
    }
    const p = { prog, u };
    this.#progs.set(name, p);
    return p;
  }

  // ---- 描きこみ先 ----

  #texture(w, h, format, levels = 1) {
    const { gl } = this, tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { tex, w, h, levels };
  }

  /** 描きこみ先を借りる。使い終わったら free で返す。kind … 'half' / 'full'（32ビット） / 'byte' */
  target(w, h, kind = 'half', mips = false) {
    w = Math.max(1, Math.min(this.max, Math.round(w)));
    h = Math.max(1, Math.min(this.max, Math.round(h)));
    const { gl } = this, key = `${w}x${h}${kind}${mips}`, free = this.#pool.get(key);
    let t = free?.pop();
    if (!t) {
      const format = !this.half || kind === 'byte' ? gl.RGBA8 : kind === 'full' ? gl.RGBA32F : gl.RGBA16F;
      t = this.#texture(w, h, format, mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1);
      t.key = key;
      t.fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    }
    t.used = this.#tick;
    this.#live.add(t);
    return t;
  }
  free(...list) {
    for (const t of list) {
      if (!t || !this.#live.delete(t)) continue;
      if (!this.#pool.has(t.key)) this.#pool.set(t.key, []);
      this.#pool.get(t.key).push(t);
    }
  }
  /** 1コマ描き終わるたびに呼ぶ。しばらく使っていない描きこみ先を片づける */
  sweep(keep = 90) {
    this.#tick++;
    for (const [key, list] of this.#pool) {
      const rest = list.filter((t) => { if (this.#tick - t.used <= keep) return true; this.drop(t); return false; });
      if (rest.length) this.#pool.set(key, rest); else this.#pool.delete(key);
    }
  }
  drop(t) { if (t?.fb) this.gl.deleteFramebuffer(t.fb); if (t?.tex) this.gl.deleteTexture(t.tex); }

  clear(t, r = 0, g = 0, b = 0, a = 0) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null);
    gl.viewport(0, 0, t ? t.w : this.canvas.width, t ? t.h : this.canvas.height);
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return t;
  }
  mips(t, on = true) {
    const { gl } = this;
    if (t.levels < 2) return t;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    if (on) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, on ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return t;
  }

  // ---- 素材を送る ----

  /** 絵（canvas・ImageBitmap・VideoFrame）をテクスチャにする。大きさが同じなら使い回す */
  upload(img, old = null, mips = false) {
    const { gl } = this, w = img.displayWidth || img.width, h = img.displayHeight || img.height;
    let t = old;
    if (!t || t.w !== w || t.h !== h || (mips && t.levels < 2)) {
      if (t) this.drop(t);
      t = this.#texture(w, h, gl.RGBA8, mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (mips) this.mips(t);
    return t;
  }
  /** 数の並びを、幅 w の表としてテクスチャにする（トーンカーブなど） */
  table(data, w, h, old = null) {
    const { gl } = this, t = old && old.w === w && old.h === h ? old : (old && this.drop(old), this.#texture(w, h, gl.RGBA16F));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    return t;
  }
  /** 3次元の色の表（LUT）。data がなければ、あとから描きこむ空の表 */
  cube(n, data = null) {
    const { gl } = this, tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texStorage3D(gl.TEXTURE_3D, 1, this.half || data ? gl.RGBA16F : gl.RGBA8, n, n, n);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (data) gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, n, n, n, gl.RGBA, gl.FLOAT, data);
    return { tex, w: n, h: n, n, cube: true };
  }
  /** LUT の z 段目へ描くための描きこみ先 */
  slice(cube, z) {
    const { gl } = this, fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, cube.tex, 0, z);
    return { fb, w: cube.n, h: cube.n };
  }

  // ---- 描く ----

  /**
   * シェーダーで描く。dst が null なら画面へ。
   * blend … なし（そのまま上書き） / 'over' / 'add' / 'max'
   * mat … 四角形を置く行列（uv → 画面）。rect で uv の範囲を広げられる
   */
  draw(name, src, uniforms, dst, { blend = null, mat = null, rect = null, view = null } = {}) {
    const { gl } = this, p = this.#program(name, src);
    gl.useProgram(p.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
    const w = dst ? dst.w : this.canvas.width, h = dst ? dst.h : this.canvas.height;
    gl.viewport(...(view || [0, 0, w, h]));
    if (blend) { gl.enable(gl.BLEND); gl.blendEquation(blend === 'max' ? gl.MAX : gl.FUNC_ADD); gl.blendFunc(gl.ONE, blend === 'over' ? gl.ONE_MINUS_SRC_ALPHA : gl.ONE); } else gl.disable(gl.BLEND);
    let unit = 0;
    const set = (key, v) => {
      const at = p.u.get(key);
      if (!at || v === undefined || v === null) return;
      switch (at.type) {
        case gl.SAMPLER_2D: case gl.SAMPLER_3D: {
          const kind = at.type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D;
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(kind, v.tex);
          gl.uniform1i(at.at, unit++);
          break;
        }
        case gl.FLOAT: if (at.size > 1) gl.uniform1fv(at.at, v); else gl.uniform1f(at.at, +v); break;
        case gl.INT: case gl.BOOL: gl.uniform1i(at.at, +v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(at.at, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(at.at, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(at.at, v); break;
        case gl.FLOAT_MAT2: gl.uniformMatrix2fv(at.at, false, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(at.at, false, v); break;
      }
    };
    set('quad', !!mat);
    if (mat) { set('mat', mat); set('rect', rect || [0, 0, 1, 1]); }
    if (!uniforms.res && uniforms.tex) set('res', [uniforms.tex.w, uniforms.tex.h]);
    for (const key in uniforms) set(key, uniforms[key]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return dst;
  }

  // ---- 読み戻す ----

  /** すぐに読み戻す（8ビット。テストや静止画用） */
  read(t) {
    const { gl } = this, b = this.target(t.w, t.h, 'byte'), out = new Uint8ClampedArray(t.w * t.h * 4);
    this.draw('copy', 'void main(){ o = clamp(texture(tex, uv), 0., 1.); }', { tex: t }, b);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    this.free(b);
    return new ImageData(out, t.w, t.h);
  }

  /** 止まらずに読み戻す。数コマ遅れて done(画素, 幅, 高さ) を呼ぶ（スコープ用） */
  readLater(t, done) {
    const { gl } = this;
    if (this.#reads > 2) return false;
    const b = this.target(t.w, t.h, 'byte'), { w, h } = t, size = w * h * 4, buf = gl.createBuffer(), epoch = this.#epoch;
    this.draw('copy', 'void main(){ o = clamp(texture(tex, uv), 0., 1.); }', { tex: t }, b);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.free(b);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this.#reads++;
    const poll = () => {
      if (!this.ok || epoch !== this.#epoch) return;
      if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) { setTimeout(poll, 4); return; }
      const out = new Uint8ClampedArray(size);
      gl.deleteSync(sync);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(buf);
      this.#reads--;
      done(out, w, h);
    };
    setTimeout(poll, 4);
    return true;
  }

  close() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); this.lost = true; }
}
