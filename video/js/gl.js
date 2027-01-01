// 色の補正（フィルター・明るさなど）をGPUで行う。
// Canvas の ctx.filter は Safari で使えないため、WebGL で自前で計算する。

const VERT = `
attribute vec2 p; varying vec2 uv;
void main(){ uv = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }`;

const FRAG = `
precision highp float;
varying vec2 uv;
uniform sampler2D tex; uniform vec2 px; uniform float aspect, seed;
uniform float bri, con, sat, temp, shad, fade, vig, sepia, split, grain, sharp;
vec3 pick(vec2 at){ vec4 c = texture2D(tex, at); return c.a > 0. ? c.rgb / c.a : vec3(0.); }
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
float rand(vec2 v){ return fract(sin(dot(v, vec2(12.9898,78.233))) * 43758.5453); }
void main(){
  float a = texture2D(tex, uv).a;
  vec3 c = pick(uv);
  if (sharp > 0.) {
    vec3 around = pick(uv+vec2(px.x,0.)) + pick(uv-vec2(px.x,0.)) + pick(uv+vec2(0.,px.y)) + pick(uv-vec2(0.,px.y));
    c += (c - around*.25) * sharp * 1.8;
  }
  c *= pow(2., bri*1.3);
  c = (c-.5) * (1. + con*(con > 0. ? 1.1 : .75)) + .5;
  float l = luma(clamp(c,0.,1.));
  c *= max(0., 1. + shad*1.5*pow(1.-l, 3.));
  c = mix(vec3(luma(c)), c, max(0., 1.+sat));
  c *= vec3(1.+temp*.22, 1.+temp*.03, 1.-temp*.24);
  c += split * mix(vec3(-.055,.015,.065), vec3(.075,.02,-.06), smoothstep(.15,.85,l));
  c = mix(c, vec3(dot(c,vec3(.393,.769,.189)), dot(c,vec3(.349,.686,.168)), dot(c,vec3(.272,.534,.131)))*.93, sepia);
  c = c*(1.-fade*.24) + fade*.13;
  c *= 1. - clamp(vig,0.,1.2) * .8 * smoothstep(.5, 1.45, length((uv-.5)*2.));
  if (grain > 0.) c += (rand(floor(uv/px) + seed) - .5) * grain * .16;
  c = clamp(c, 0., 1.);
  gl_FragColor = vec4(c*a, a);
}`;

const KEYS = ['bri', 'con', 'sat', 'temp', 'shad', 'fade', 'vig', 'sepia', 'split', 'grain', 'sharp'];

export class ColorLab {
  #gl = null; #loc = {}; #canvas = null; #retryAt = 0;

  #init() {
    if (this.#gl && !this.#gl.isContextLost()) return true;
    if (performance.now() < this.#retryAt) return false;
    this.#retryAt = performance.now() + 2000;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const gl = canvas.getContext('webgl', { antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) return false;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('色補正を初期化できませんでした', gl.getProgramInfoLog(prog));
      return false;
    }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.#loc = Object.fromEntries([...KEYS, 'px', 'aspect', 'seed'].map((k) => [k, gl.getUniformLocation(prog, k)]));
    this.#gl = gl;
    this.#canvas = canvas;
    return true;
  }

  /**
   * src（canvas）に色補正をかける。返り値の canvas の (x, y) から w×h を切り出して使う。
   * 次に apply を呼ぶと中身は上書きされるので、すぐに描くこと。使えない環境では null。
   */
  apply(src, w, h, params, seed = 0) {
    if (!this.#init()) return null;
    const gl = this.#gl, canvas = this.#canvas;
    if (canvas.width < w || canvas.height < h) {
      canvas.width = Math.max(canvas.width, w);
      canvas.height = Math.max(canvas.height, h);
    }
    gl.viewport(0, canvas.height - h, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    for (const k of KEYS) gl.uniform1f(this.#loc[k], params[k] || 0);
    gl.uniform2f(this.#loc.px, 1 / w, 1 / h);
    gl.uniform1f(this.#loc.aspect, w / h);
    gl.uniform1f(this.#loc.seed, (seed % 97) * 1.37);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { canvas, x: 0, y: 0, w, h };
  }
}
