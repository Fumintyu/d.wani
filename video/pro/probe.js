// 画面に出ている絵の色を読み取って、見たい部品に配る係（スコープやカーブの後ろのヒストグラム用）。

const W = 256, H = 144;

export class Probe {
  #want = new Set(); #last = 0; #wait = 0;
  constructor(A) {
    this.A = A;
    A.player.tap = (flat) => this.#tap(flat);
  }
  /** fn({ data, w, h }) を、絵が変わるたびに呼ぶ。返り値を呼ぶとやめる */
  watch(fn) { this.#want.add(fn); if (this.got) fn(this.got); else this.A.player.redraw(); return () => this.#want.delete(fn); }
  #tap(flat) {
    if (!this.#want.size) { this.got = null; return; }
    const now = performance.now();
    clearTimeout(this.#wait);
    if (now - this.#last < (this.A.player.playing ? 66 : 20)) { if (!this.A.player.playing) this.#wait = setTimeout(() => this.A.player.redraw(), 60); return; }
    this.#last = now;
    const g = this.A.player.renderer.gpu, k = Math.min(1, W / flat.w, H / flat.h), t = g.target(Math.max(2, Math.round(flat.w * k)), Math.max(2, Math.round(flat.h * k)));
    // 縮めるときに細かい所を飛ばさないよう、4か所の平均をとる
    g.draw('probe', 'uniform vec2 st; void main(){ o = (texture(tex,uv+st*vec2(.25,.25))+texture(tex,uv+st*vec2(-.25,.25))+texture(tex,uv+st*vec2(.25,-.25))+texture(tex,uv+st*vec2(-.25,-.25)))*.25; }', { tex: flat, st: [1 / t.w, 1 / t.h] }, t);
    g.readLater(t, (data, w, h) => { this.got = { data, w, h }; this.#hist = null; for (const fn of [...this.#want]) fn(this.got); });
    g.free(t);
  }
  #hist = null;
  /** 明るさ・赤・緑・青の、ならした分布（0〜1 の64段） */
  hist(ch = 'y') {
    if (!this.got) return null;
    if (!this.#hist) { const { data: d } = this.got, b = { y: new Float32Array(64), r: new Float32Array(64), g: new Float32Array(64), b: new Float32Array(64) }; for (let i = 0; i < d.length; i += 4) { b.r[d[i] >> 2]++; b.g[d[i + 1] >> 2]++; b.b[d[i + 2] >> 2]++; b.y[(d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722) >> 2]++; } const top = [...b.y].sort((p, q) => q - p)[2] || 1; for (const k in b) for (let i = 0; i < 64; i++) b[k][i] = Math.min(1, (b[k][i] / top) ** 0.7); this.#hist = b; }
    return this.#hist[ch];
  }
}
