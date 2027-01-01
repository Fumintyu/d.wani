// プレビュー。止まっているときは必要なコマだけを、再生中は少し先まで読みながら描く。
// 再生の時計には音の時計を使い、映像を音に合わせる。

import { Mixer, RATE } from './audio.js';
import { Shelf } from './media.js';
import { pictureKey, soundKey, srcTime } from './project.js';
import { neededSide, Renderer } from './render.js';
import { clamp, Emitter, rafOnce, sleep } from './util.js';

const BLOCK = 9600; // 音は0.2秒ずつ作る
const AHEAD = 1; // 次のクリップは1秒前から読み始める

/** 再生中のクリップ1つ分のコマを、先読みしながら順に渡す */
class FrameStream {
  #q = []; #cur = null; #it = null; #over = false; #busy = null; #opened = 0; #ready;
  constructor(m, from, to, maxSide) {
    Object.assign(this, { m, to, maxSide });
    this.primed = new Promise((r) => { this.#ready = r; });
    this.#open(m.stamp(from));
  }

  #open(stamp) {
    this.#it?.return();
    this.#q = [];
    this.#over = false;
    this.#opened = performance.now();
    this.#it = this.m.frames(this.maxSide, 7).canvases(stamp, this.m.base + this.to + 0.05);
    this.#pump();
  }

  async #pump() {
    const it = this.#it;
    if (!it || this.#busy === it || this.#over) return;
    this.#busy = it;
    try {
      while (this.#it === it && this.#q.length < 3) {
        const got = await it.next();
        if (this.#it !== it) return;
        if (got.done) { this.#over = true; break; }
        this.#q.push(got.value);
        this.#ready();
      }
    } catch (e) {
      if (this.#it === it && !this.m.gone) { this.#over = true; console.warn('コマを読み込めませんでした', this.m.name, e); }
    } finally {
      if (this.#busy === it) this.#busy = null;
      if (this.#over) this.#ready();
    }
  }

  /** ファイル内の時刻 stamp に出ているべきコマ */
  at(stamp) {
    while (this.#q.length && this.#q[0].timestamp <= stamp) this.#cur = this.#q.shift();
    const late = this.#cur ? stamp - this.#cur.timestamp : 0;
    // 読み込みが追いつかないときは、いまの位置から読み直す
    if (late > 1.2 && !this.#q.length && !this.#over && performance.now() - this.#opened > 2000) this.#open(stamp);
    else this.#pump();
    return (this.#cur || this.#q[0])?.canvas || null;
  }

  close() {
    this.#it?.return();
    this.#it = null;
    return this.#cur?.canvas || null;
  }
}

/**
 * 合図：time … 再生位置が動いた、state … 再生・停止が切り替わった
 */
export class Player extends Emitter {
  time = 0;
  playing = false;
  renderer = new Renderer();
  maxSide = 1280;
  #peek = null; #run = 0; #trial = null; #stills = new Map(); #streams = new Map();
  #photos; #ac = null; #out = null; #nodes = new Set(); #mixer = null; #asleep = false;
  #keys = ['', ''];

  constructor(canvas, store) {
    super();
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.store = store;
    this.redraw = rafOnce(() => { if (!this.playing) this.#paint(this.#peek ?? this.time); });
    this.#photos = new Shelf(this.redraw);
    store.on('change', () => this.#changed());
    for (const t of ['media', 'select']) store.on(t, () => this.redraw());
    store.on('load', () => { this.reset(); this.emit('time'); });
  }

  /** 再生をやめて最初に戻し、開いていた素材を手放す */
  reset() {
    this.pause();
    this.#clearStills();
    this.#photos.clear();
    this.time = 0;
    this.#peek = null;
  }

  get duration() { return this.store.lay?.duration || 0; }
  /** いま画面に出ている時刻（peek 中はその時刻） */
  get shown() { return this.#peek ?? this.time; }

  /** プレビューの大きさ（画素数）を合わせる */
  resize(w, h) {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.maxSide = clamp(Math.max(w, h), 480, 1920);
    this.#clearStills();
    if (this.playing) this.#paint(this.time); else this.redraw();
  }

  seek(t) {
    t = clamp(t, 0, this.duration);
    if (this.playing) this.pause();
    if (t === this.time && this.#peek === null) return;
    this.time = t;
    this.#peek = null;
    this.emit('time');
    this.redraw();
  }

  /** 再生位置は動かさずに、別の時刻の絵を見せる（端を調整している間など）。null で戻す */
  peek(t) { this.#peek = t; this.redraw(); }

  toggle() { return this.playing ? this.pause() : this.play(); }

  /** from〜to 秒だけを試しに再生し、終わったら back（省略時は元の位置）に戻る */
  preview(from, to, back = this.#trial?.back ?? this.time) {
    this.pause();
    this.time = clamp(from, 0, this.duration);
    this.#trial = { back, to };
    this.play();
  }

  async play() {
    if (this.playing || !this.duration || this.#asleep) return;
    const trial = this.#trial;
    if (this.time >= this.duration - 0.05) this.time = 0;
    this.playing = true;
    this.#peek = null;
    const run = ++this.#run;
    this.emit('state');
    this.emit('time');
    const ac = this.#audio();
    const { lay, mediaOf, p } = this.store;
    this.#keys = [soundKey(p), pictureKey(p)];
    const mixer = (this.#mixer = new Mixer(lay, mediaOf, this.time));
    this.#openStreams(this.time);
    const first = mixer.pull(BLOCK);
    // 最初の音とコマがそろうまで少し待つ（待ちすぎない）
    await Promise.race([
      Promise.all([ac.state === 'running' || Promise.race([ac.resume(), sleep(500)]), first, this.#photos.idle, ...[...this.#streams.values()].map((s) => s.primed)]),
      sleep(1500),
    ]);
    if (run !== this.#run) return;
    const clock = ac.state === 'running' ? () => ac.currentTime : () => performance.now() / 1000;
    const t0 = this.time, c0 = clock() + 0.06;
    if (ac.state === 'running') this.#feed(run, mixer, first, t0, c0);
    // イヤホンなどで音が遅れて聞こえる分、映像も遅らせる
    const lag = clamp(ac.outputLatency || ac.baseLatency || 0, 0, 0.3);
    let last = -1, now = -1, moved = performance.now();
    const tick = () => {
      if (run !== this.#run) return;
      const was = now;
      now = clock();
      if (now !== was) moved = performance.now();
      else if (performance.now() - moved > 1200) { this.#resetAudio(); return; }
      const t = Math.max(t0, t0 + now - c0 - lag);
      if (t >= Math.min(this.duration, trial?.to ?? Infinity)) {
        this.time = trial ? Math.min(trial.back, this.duration) : this.duration;
        this.pause();
        return;
      }
      requestAnimationFrame(tick);
      const n = Math.floor(t * 60);
      if (n === last) return;
      last = n;
      this.time = t;
      this.#openStreams(t);
      this.#paint(t);
      this.emit('time');
    };
    tick();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.#trial = null;
    this.#run++;
    for (const n of this.#nodes) { n.onended = null; try { n.stop(); } catch { /* まだ鳴り始めていない */ } n.disconnect(); }
    this.#nodes.clear();
    this.#mixer?.close();
    this.#mixer = null;
    for (const [id, s] of this.#streams) {
      // 最後のコマを残しておき、止めた瞬間にちらつかないようにする
      const canvas = s.close();
      const still = this.#stillOf(id, s.m);
      if (canvas) { still.canvas = canvas; still.have = still.want = null; still.near = Infinity; }
    }
    this.#streams.clear();
    this.emit('state');
    this.emit('time');
    this.redraw();
  }

  /** 書き出し中はプレビューを休ませて、力を書き出しに回す */
  sleep(on) {
    if (on) { this.pause(); this.#clearStills(); this.#photos.clear(); }
    this.#asleep = on;
    if (!on) this.redraw();
  }

  /** いま表示している部品の絵（フィルターの見本を作るときなどに使う） */
  imageOf(o) {
    const e = [...this.store.lay.clips, ...this.store.lay.items].find((x) => x.o.id === o.id);
    return e ? this.#image(o, clamp(this.time - e.start, 0, e.dur - 0.02)) : null;
  }

  // ---- 内部 ----

  #changed() {
    if (!this.store.p) return;
    if (this.time > this.duration) { this.time = this.duration; this.emit('time'); }
    if (this.playing) {
      const { p } = this.store, keys = [soundKey(p), pictureKey(p)];
      if (keys[0] !== this.#keys[0] || keys[1] !== this.#keys[1]) { this.pause(); this.play(); }
      return;
    }
    this.redraw();
  }

  #audio() {
    if (!this.#ac) {
      // iPhoneの消音スイッチが入っていても音が出るようにする
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      this.#ac = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      this.#out = this.#ac.createGain();
      this.#out.connect(this.#ac.destination);
      // 電話がかかってきたときなど、音が止められたら再生も止める
      this.#ac.onstatechange = (e) => { if (this.playing && e.target.state !== 'running') this.pause(); };
    }
    return this.#ac;
  }

  /** 音の時計が動かなくなったとき（iPhoneで裏に回したあとなど）は、次の再生で作り直す */
  #resetAudio() {
    this.#ac.onstatechange = null;
    this.#ac.close().catch(() => {});
    this.#ac = null;
    this.pause();
  }

  async #feed(run, mixer, first, t0, c0) {
    const ac = this.#ac, { duration } = this;
    let at = 0, next = first;
    while (run === this.#run) {
      const [l, r] = await next;
      if (run !== this.#run) return;
      const late = ac.currentTime - (c0 + at);
      if (late < BLOCK / RATE) {
        const buf = ac.createBuffer(2, BLOCK, RATE);
        buf.copyToChannel(l, 0);
        buf.copyToChannel(r, 1);
        const node = ac.createBufferSource();
        node.buffer = buf;
        node.connect(this.#out);
        node.onended = () => this.#nodes.delete(node);
        this.#nodes.add(node);
        if (late > 0) node.start(0, late); else node.start(c0 + at);
      }
      at += BLOCK / RATE;
      if (t0 + at > duration + 0.1) return;
      while (run === this.#run && c0 + at - ac.currentTime > 1.2) await sleep(60);
      if (run === this.#run) next = mixer.pull(BLOCK);
    }
  }

  #openStreams(t) {
    const { lay, mediaOf } = this.store;
    const keep = new Set();
    for (const e of [...lay.clips, ...lay.items]) {
      if (!['video', 'image'].includes(e.o.kind) || e.cut <= t || e.start > t + AHEAD) continue;
      const m = mediaOf(e.o.media);
      if (!m) continue;
      if (m.kind === 'image') { this.#photo(e.o, m); continue; }
      keep.add(e.o.id);
      if (!this.#streams.has(e.o.id)) {
        this.#streams.set(e.o.id, new FrameStream(m, srcTime(e.o, Math.max(0, t - e.start)), e.o.out, this.maxSide));
      }
    }
    for (const [id, s] of this.#streams) if (!keep.has(id)) { s.close(); this.#streams.delete(id); }
  }

  #paint(t) {
    const { p, lay } = this.store;
    if (!p || this.#asleep) return;
    this.#photos.turn();
    // 最後のちょうど終わりの時刻には何も映らないので、最後のコマを見せる
    const at = clamp(t, 0, Math.max(0, lay.duration - 0.5 / lay.fps));
    this.renderer.rest = this.playing ? null : this.store.sel;
    this.renderer.draw(this.ctx, p, lay, at, (o, u) => this.#image(o, u));
    this.emit('paint');
  }

  #image(o, u) {
    const m = this.store.mediaOf(o.media);
    if (!m) return null;
    if (m.kind === 'image') return { img: this.#photo(o, m), w: m.w, h: m.h };
    const t = srcTime(o, u);
    let img;
    if (this.playing) img = this.#streams.get(o.id)?.at(m.stamp(t)) || this.#stills.get(o.id)?.canvas || m.thumbAt(t);
    else img = this.#still(o.id, m, t);
    return img && { img, w: m.w, h: m.h };
  }

  #photo(o, m) { return this.#photos.get(m, neededSide(this.store.p, o, m, this.canvas.width / this.store.p.w)); }

  // 止まっているときのコマ。要求が立て続けに来たら、途中は飛ばして最後のものだけ読む

  #stillOf(id, m) {
    let s = this.#stills.get(id);
    if (!s || s.m !== m) {
      s = { m, sink: m.frames(this.maxSide, 2), canvas: null, have: null, want: null, busy: false, near: 0, used: 0 };
      this.#stills.set(id, s);
    }
    s.used = performance.now();
    if (this.#stills.size > 8) {
      const [old] = [...this.#stills].sort((a, b) => a[1].used - b[1].used)[0];
      this.#stills.get(old).dead = true;
      this.#stills.delete(old);
    }
    return s;
  }

  #still(id, m, t) {
    const s = this.#stillOf(id, m), stamp = m.stamp(t);
    if (s.want !== stamp) { s.want = stamp; this.#fetch(s); }
    // 大きく飛んだ直後は、ぼやけていても近い場面の小さな絵を先に見せる
    const far = s.near !== Infinity && Math.abs((s.have ?? -Infinity) - stamp) > 0.8;
    return (far && m.thumbAt(t)) || s.canvas || m.thumbAt(t);
  }

  async #fetch(s) {
    if (s.busy) return;
    s.busy = true;
    while (!s.dead && s.have !== s.want) {
      const want = s.want;
      try {
        const got = await s.sink.getCanvas(want);
        if (got) s.canvas = got.canvas;
      } catch (e) {
        if (!s.m.gone) console.warn('コマを読み込めませんでした', s.m.name, e);
      }
      s.have = want;
      s.near = 0;
      this.redraw();
    }
    s.busy = false;
  }

  #clearStills() {
    for (const s of this.#stills.values()) s.dead = true;
    this.#stills.clear();
  }
}
