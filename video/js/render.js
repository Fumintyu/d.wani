// 1コマ分の絵を組み立てる。プレビューも書き出しもこの同じ関数で描くので、見たままの動画になる。

import { ColorLab } from './gl.js';
import { colorParams } from './presets.js';
import { visibleAt } from './project.js';
import { textSprite } from './text.js';
import { clamp, lerp, makeCanvas } from './util.js';

/** 文字を折り返す幅（画面の横幅に対する割合） */
const TEXT_MAX = 0.9;

const easeOut = (k) => 1 - (1 - k) ** 3;
const easeIn = (k) => k ** 3;
const easeInOut = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
const easeBack = (k) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2;
const rad = (deg) => (deg * Math.PI) / 180;

/** フェードイン・フェードアウトの濃さ（0〜1） */
export function fadeGain(o, u, dur) {
  let g = 1;
  if (o.fadeIn > 0) g = Math.min(g, u / Math.min(o.fadeIn, dur));
  if (o.fadeOut > 0) g = Math.min(g, (dur - u) / Math.min(o.fadeOut, dur));
  return clamp(g, 0, 1);
}

/** 本編クリップを画面のどこにどの大きさで置くか */
export function clipBox(p, o, w, h) {
  const turned = Math.round(o.rot / 90) % 2 !== 0;
  const sw = turned ? h : w, sh = turned ? w : h;
  const base = o.fit === 'cover' ? Math.max(p.w / sw, p.h / sh) : Math.min(p.w / sw, p.h / sh);
  return { x: p.w * (0.5 + o.x), y: p.h * (0.5 + o.y), k: base * o.scale, w: w * base * o.scale, h: h * base * o.scale, rot: o.rot };
}

/** 重ねる部品の中心・大きさ（プロジェクト単位）。プレビュー上のつまみの位置にも使う */
export function itemBox(p, o, size) {
  const at = { x: p.w * o.x, y: p.h * o.y, rot: o.rot || 0 };
  if (o.kind === 'text') {
    const s = textSprite(o, p.w * TEXT_MAX, 0.5);
    return { ...at, w: s.w, h: s.h };
  }
  if (o.kind === 'mosaic') return { ...at, rot: 0, w: p.w * o.w, h: p.h * o.h };
  const k = Math.min(p.w / size.w, p.h / size.h) * o.scale;
  let w = size.w * k, h = size.h * k;
  if (o.shape === 'circle') w = h = Math.min(w, h);
  return { ...at, w, h, k };
}

/** 仕上がりに必要な細かさ（長い辺の画素数）。大きすぎる素材を、そのままの大きさで扱わないために使う */
export function neededSide(p, o, m, s) {
  const box = o.fit ? clipBox(p, { ...o, scale: 1 }, m.w, m.h) : itemBox(p, { ...o, scale: 1, shape: 'none' }, m);
  const zoom = o.scale * (o.fit ? 1.18 : 1); // 1.18 … 「動き」で寄るときの分
  return clamp(Math.ceil(Math.max(box.w, box.h) * zoom * s), 64, Math.max(m.w, m.h));
}

/** 文字やスタンプが出てくるとき・消えるときの動き */
function animate(o, u, dur, count) {
  const a = { alpha: 1, scale: 1, dx: 0, dy: 0, shown: Infinity };
  const span = Math.min(0.45, dur / 2);
  const apply = (type, k, dir) => {
    if (k >= 1 || type === 'none') return;
    if (type === 'fade') a.alpha *= k;
    if (type === 'pop') { a.scale *= Math.max(0.01, dir > 0 ? easeBack(k) : k); a.alpha *= Math.min(1, k * 3); }
    if (type === 'rise') { a.dy += (1 - easeOut(k)) * 0.07; a.alpha *= k; }
    if (type === 'slide') { a.dx -= dir * (1 - easeOut(k)) * 0.3; a.alpha *= k; }
  };
  if (o.animIn === 'type') {
    const per = Math.min(0.09, (dur * 0.6) / Math.max(1, count));
    const n = Math.floor(u / per + 1e-6) + 1;
    if (n < count) a.shown = n;
  } else apply(o.animIn, clamp(u / span, 0, 1), 1);
  apply(o.animOut, clamp((dur - u) / span, 0, 1), -1);
  return a;
}

export class Renderer {
  rest = null; // このidの部品は、出てくる動きの途中でも完成した形で描く（止めて調整しているとき用）
  #lab = new ColorLab();
  #layers = {};
  #small = [];
  #tile = makeCanvas(1, 1);

  #layer(name, w, h) {
    const c = (this.#layers[name] ||= makeCanvas(w, h));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return c.getContext('2d');
  }

  /** フィルターと色の調整をかけた絵を返す */
  look(o, src, seed = 0) {
    const { img } = src;
    const params = colorParams(o);
    return (params && this.#lab.apply(img, img.width, img.height, params, seed))
      || { canvas: img, x: 0, y: 0, w: img.width, h: img.height };
  }

  /**
   * ctx いっぱいに時刻 t の絵を描く。
   * image(o, u) は「部品 o の、先頭から u 秒の絵」を { img, w, h } で返す関数（まだ無ければ null）
   */
  draw(ctx, p, lay, t, image) {
    const s = ctx.canvas.width / p.w;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, p.w, p.h);
    const now = visibleAt(lay, t);
    if (now.clips.length > 1) this.#change(ctx, p, now.clips[0], now.clips[1], t, image);
    else if (now.clips.length) this.#clip(ctx, p, now.clips[0], t, image);
    for (const e of now.items) this.#item(ctx, p, e, t, image, s);
  }

  // ---- 本編 ----

  #clip(ctx, p, e, t, image) {
    const { o } = e, u = t - e.start, k = clamp(u / e.dur, 0, 1);
    ctx.fillStyle = o.kind === 'color' ? o.color : p.bg;
    ctx.fillRect(0, 0, p.w, p.h);
    const src = o.kind === 'color' ? null : image(o, u);
    if (src) {
      const look = this.look(o, src, Math.round(t * 24));
      if (o.fit === 'blur') this.#backdrop(ctx, p, look, src);
      const box = clipBox(p, o, src.w, src.h);
      let zoom = 1, shift = 0;
      if (o.move === 'in') zoom = 1 + 0.18 * k;
      if (o.move === 'out') zoom = 1.18 - 0.18 * k;
      if (o.move === 'left' || o.move === 'right') { zoom = 1.16; shift = (k - 0.5) * 0.15 * box.w * (o.move === 'left' ? -1 : 1); }
      ctx.save();
      ctx.translate(box.x + shift, box.y);
      ctx.rotate(rad(o.rot));
      ctx.scale(box.k * zoom * (o.flipH ? -1 : 1), box.k * zoom * (o.flipV ? -1 : 1));
      ctx.drawImage(look.canvas, look.x, look.y, look.w, look.h, -src.w / 2, -src.h / 2, src.w, src.h);
      ctx.restore();
    }
    const g = fadeGain(o, u, e.dur);
    if (g < 1) {
      ctx.fillStyle = `rgba(0,0,0,${1 - g})`;
      ctx.fillRect(0, 0, p.w, p.h);
    }
  }

  /** 余白を、同じ映像をぼかしたもので埋める。小さく縮めてから段階的に広げてぼかす */
  #backdrop(ctx, p, look, src) {
    const long = 128, sizes = [];
    for (let k = 1; long * k > 7; k /= 2) {
      sizes.push([Math.max(2, Math.round((long * k * p.w) / Math.max(p.w, p.h))), Math.max(2, Math.round((long * k * p.h) / Math.max(p.w, p.h)))]);
    }
    const level = sizes.map(([w, h], i) => {
      const c = (this.#small[i] ||= makeCanvas(w, h));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const x = c.getContext('2d');
      x.globalCompositeOperation = 'copy';
      x.imageSmoothingQuality = 'high';
      return x;
    });
    const [w0, h0] = sizes[0], cover = Math.max(w0 / src.w, h0 / src.h);
    level[0].drawImage(look.canvas, look.x, look.y, look.w, look.h,
      (w0 - src.w * cover) / 2, (h0 - src.h * cover) / 2, src.w * cover, src.h * cover);
    const copy = (from, to) => level[to].drawImage(level[from].canvas, 0, 0, sizes[to][0], sizes[to][1]);
    for (let i = 1; i < sizes.length; i++) copy(i - 1, i);
    for (let i = sizes.length - 1; i > 0; i--) copy(i, i - 1);
    ctx.drawImage(level[0].canvas, -p.w * 0.03, -p.h * 0.03, p.w * 1.06, p.h * 1.06);
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    ctx.fillRect(0, 0, p.w, p.h);
  }

  /** 場面の切り替え。a が前、b が次のクリップ */
  #change(ctx, p, a, b, t, image) {
    const w = ctx.canvas.width, h = ctx.canvas.height, s = w / p.w;
    const k = clamp((t - b.start) / (a.end - b.start), 0, 1);
    const paint = (name, e) => {
      const c = this.#layer(name, w, h);
      c.imageSmoothingQuality = 'high';
      c.setTransform(s, 0, 0, s, 0, 0);
      this.#clip(c, p, e, t, image);
      return c.canvas;
    };
    const type = a.o.trans?.type || 'dissolve';
    const first = k < 0.5;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const show = (c, x = 0) => ctx.drawImage(c, x, 0);

    if (type === 'black' || type === 'white') {
      show(first ? paint('a', a) : paint('b', b));
      const d = first ? k * 2 : (1 - k) * 2;
      ctx.fillStyle = type === 'black' ? `rgba(0,0,0,${d})` : `rgba(255,255,255,${d})`;
      ctx.fillRect(0, 0, w, h);
    } else if (type === 'slide') {
      const x = Math.round(easeInOut(k) * w);
      show(paint('a', a), -x);
      show(paint('b', b), w - x);
    } else if (type === 'cover') {
      const x = Math.round((1 - easeOut(k)) * w);
      show(paint('a', a), -Math.round((w - x) * 0.25));
      ctx.fillStyle = `rgba(0,0,0,${0.45 * easeOut(k)})`;
      ctx.fillRect(0, 0, w, h);
      show(paint('b', b), x);
    } else if (type === 'wipe' || type === 'iris') {
      show(paint('a', a));
      ctx.beginPath();
      if (type === 'wipe') ctx.rect(0, 0, w * easeInOut(k), h);
      else ctx.arc(w / 2, h / 2, easeIn(k) * 0.35 * Math.hypot(w, h) + k * 0.16 * Math.hypot(w, h), 0, Math.PI * 2);
      ctx.clip();
      show(paint('b', b));
    } else if (type === 'zoom') {
      const grow = (c, z, alpha) => {
        ctx.globalAlpha = alpha;
        ctx.setTransform(z, 0, 0, z, (w * (1 - z)) / 2, (h * (1 - z)) / 2);
        ctx.drawImage(c, 0, 0);
      };
      grow(paint('a', a), 1 + easeIn(k) * 1.4, 1);
      grow(paint('b', b), lerp(1.5, 1, easeOut(k)), clamp((k - 0.25) * 2.2, 0, 1));
    } else if (type === 'bite') {
      show(first ? paint('a', a) : paint('b', b));
      this.#jaws(ctx, w, h, first ? easeIn(Math.min(1, k * 2.25)) : 1 - easeInOut(Math.max(0, (k - 0.56) / 0.44)));
    } else {
      show(paint('a', a));
      ctx.globalAlpha = k;
      show(paint('b', b));
    }
    ctx.restore();
  }

  /** ワニの口が上下から閉じる。c が 1 で完全に閉じる */
  #jaws(ctx, w, h, c) {
    const n = Math.max(4, Math.round((w / Math.min(w, h)) * 5)), tw = w / n, th = tw * 0.8;
    const reach = c * (h / 2 + th / 2);
    for (const dir of [1, -1]) {
      ctx.save();
      if (dir < 0) { ctx.translate(0, h); ctx.scale(1, -1); }
      const gum = reach - th;
      ctx.fillStyle = '#fffdf2';
      ctx.beginPath();
      const from = dir > 0 ? 0 : -0.5;
      for (let i = from; i < n + 1; i++) {
        ctx.moveTo(i * tw - 1, gum - 1);
        ctx.lineTo((i + 0.5) * tw, reach);
        ctx.lineTo((i + 1) * tw + 1, gum - 1);
      }
      ctx.fill();
      ctx.fillStyle = '#ff6a5c';
      ctx.fillRect(0, gum - th * 0.3, w, th * 0.3);
      ctx.fillStyle = '#3f8f62';
      ctx.fillRect(0, gum - th * 0.3 - h, w, h + 1);
      ctx.fillStyle = '#347a53';
      for (let i = 0; i < n * 2; i++) {
        ctx.beginPath();
        ctx.arc((i + 0.5) * (tw / 2), gum - th * (i % 2 ? 0.95 : 1.35), tw * 0.1, 0, 7);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // ---- 本編に重ねるもの ----

  #item(ctx, p, e, t, image, s) {
    const { o } = e, u = t - e.start;
    if (o.kind === 'mosaic') return this.#mosaic(ctx, p, o, s);
    const maxW = p.w * TEXT_MAX;
    let src = null, sprite = null;
    if (o.kind === 'text') sprite = textSprite(o, maxW, s);
    else if (!(src = image(o, u))) return undefined;

    const still = o.id === this.rest;
    const a = animate(still ? { animIn: 'none', animOut: 'none' } : o, u, e.dur, sprite?.count);
    if (sprite && a.shown !== Infinity) sprite = textSprite(o, maxW, s, a.shown);
    const box = itemBox(p, o, src);
    ctx.save();
    ctx.globalAlpha = clamp(o.opacity * a.alpha * (still ? 1 : fadeGain(o, u, e.dur)), 0, 1);
    ctx.translate(box.x + a.dx * p.w, box.y + a.dy * p.h);
    ctx.rotate(rad(box.rot));
    ctx.scale(a.scale, a.scale);
    if (sprite) {
      const { w, h, pad } = sprite;
      ctx.drawImage(sprite.canvas, -w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad * 2);
    } else {
      const look = this.look(o, src, Math.round(t * 24));
      const shape = () => {
        ctx.beginPath();
        if (o.shape === 'circle') ctx.ellipse(0, 0, box.w / 2, box.h / 2, 0, 0, Math.PI * 2);
        else ctx.roundRect(-box.w / 2, -box.h / 2, box.w, box.h, o.shape === 'round' ? Math.min(box.w, box.h) * 0.12 : 0);
      };
      ctx.save();
      if (o.shape !== 'none') { shape(); ctx.clip(); }
      if (o.flipH) ctx.scale(-1, 1);
      const w = src.w * box.k, h = src.h * box.k;
      ctx.drawImage(look.canvas, look.x, look.y, look.w, look.h, -w / 2, -h / 2, w, h);
      ctx.restore();
      if (o.edgeW > 0) {
        shape();
        ctx.strokeStyle = o.edge;
        ctx.lineWidth = o.edgeW * 10.8;
        ctx.stroke();
      }
    }
    ctx.restore();
    return undefined;
  }

  /** 下にあるものを隠す（モザイク・ぼかし・黒塗り） */
  #mosaic(ctx, p, o, s) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const x0 = clamp(Math.round((o.x - o.w / 2) * W), 0, W), x1 = clamp(Math.round((o.x + o.w / 2) * W), 0, W);
    const y0 = clamp(Math.round((o.y - o.h / 2) * H), 0, H), y1 = clamp(Math.round((o.y + o.h / 2) * H), 0, H);
    const w = x1 - x0, h = y1 - y0;
    if (w < 1 || h < 1) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    if (o.shape === 'circle') ctx.ellipse(o.x * W, o.y * H, (o.w * W) / 2, (o.h * H) / 2, 0, 0, Math.PI * 2);
    else ctx.rect(x0, y0, w, h);
    ctx.clip();
    if (o.style === 'fill') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x0, y0, w, h);
    } else {
      const cell = lerp(14, 92, o.amount) * s * (Math.min(p.w, p.h) / 1080);
      const nx = Math.max(1, Math.round(w / cell)), ny = Math.max(1, Math.round(h / cell));
      const c = this.#tile;
      c.width = nx; c.height = ny; // 大きさを入れ直すと中身も消える
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(ctx.canvas, x0, y0, w, h, 0, 0, nx, ny);
      ctx.imageSmoothingEnabled = o.style === 'blur';
      ctx.drawImage(c, 0, 0, nx, ny, x0, y0, w, h);
    }
    ctx.restore();
  }
}
