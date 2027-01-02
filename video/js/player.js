// プレビュー。止まっているときは必要なコマだけを、再生中は少し先まで読みながら描く。
// 再生の時計には音の時計を使い、映像を音に合わせる。

import { Mixer, RATE } from './audio.js';
import { NUDGE, Shelf, supply } from './media.js';
import { lengthOf } from './model.js';
import { gatherCams } from './multi.js';
import { Renderer } from './render.js';
import { gather, needed, sourceTime, stampOf } from './scene.js';
import { exact } from './time.js';
import { clamp, Emitter, makeCanvas, rafOnce, sleep } from './util.js';

const BLOCK = 2400; // 音は0.05秒ずつ作る
const LEAD = 0.42; // 何秒先の音まで作っておくか。短いほど、再生中の調整がすぐ聞こえる
const AHEAD = 1; // 次のクリップは1秒前から読み始める

/** これから映すコマの計画。i 番目に映るのは何コマ目で、どの素材が要るか */
class Plan {
  #maps = new Map();
  /** at(i) は i 番目に映すコマ。範囲の外なら null。くり返し再生では lap（何周目か）も返す。cams() が真なら、切りかえ用の全部のカメラも読む */
  constructor(src, at, cams, scene) { this.src = src; this.at = at; this.cams = cams; this.scene = scene; }
  need(i) {
    let m = this.#maps.get(i);
    if (m) return m;
    m = new Map();
    const x = this.at(i);
    if (x) { const add = (e) => m.set(`${e.key}#${x.lap}`, e); gather(this.src.p, this.scene(x.f), x.f, add); if (this.cams?.()) gatherCams(this.src.p, this.src.s, x.f, add); }
    this.#maps.set(i, m);
    return m;
  }
  trim(i) { for (const k of this.#maps.keys()) if (k < i - 2) this.#maps.delete(k); else break; }
  reset() { this.#maps.clear(); }
}

/** 再生中の素材1つ分のコマを、先読みしながら順に渡す */
class Stream {
  #q = []; #idx = []; #busy = false; #ready; now = 0; cur = null;
  constructor(m, side, plan, key, i) {
    Object.assign(this, { m, side, plan, key, now: i });
    this.primed = new Promise((r) => { this.#ready = r; });
    this.it = supply(m, side, this.#stamps(i), { pool: 7, hold: 14e6 });
    this.#pump();
  }
  stampAt(i) { const e = this.plan.need(i).get(this.key); return e ? stampOf(e, this.m) : null; }
  *#stamps(i) {
    for (; ; i++) {
      if (this.now > i + 12) i = this.now + 3; // 読み込みが追いつかないときは、途中を飛ばす
      const t = this.stampAt(i);
      if (t === null) return;
      this.#idx.push({ i, t });
      yield t;
    }
  }
  async #pump() {
    if (this.#busy || this.over) return;
    this.#busy = true;
    try {
      while (!this.over && this.#q.length < 4) {
        const got = await this.it.next();
        if (got.done) { this.over = true; break; }
        const at = this.#idx.shift();
        if (got.value && at) this.#q.push({ ...at, canvas: got.value.canvas, ts: got.value.timestamp });
        this.#ready();
      }
    } catch (e) {
      this.over = true;
      if (!this.m.gone && !this.closed) console.warn('コマを読み込めませんでした', this.m.name, e);
    } finally { this.#busy = false; if (this.over) this.#ready(); }
  }
  /** i 番目に出すべきコマ */
  at(i) {
    this.now = i;
    while (this.#q.length && this.#q[0].i <= i) this.cur = this.#q.shift();
    this.#pump();
    return this.cur || this.#q[0] || null;
  }
  /** 編集されたあとも、読んである分がそのまま使えるか */
  fits() { return [...this.#q, ...this.#idx].every((x) => { const t = this.stampAt(x.i); return t !== null && Math.abs(t - x.t) < 1e-4; }); }
  close() { this.over = this.closed = true; this.it.return(); return this.cur; }
}

/** 合図：time … 位置が動いた、state … 再生・停止が切り替わった、paint … 描いた */
export class Player extends Emitter {
  frame = 0; playing = false; rate = 1; loop = false; scrubSound = true; useProxy = true; volume = 1; cams = false;
  #peek = null; two = null; twoTo = null; #run = 0; #stills = new Map(); #streams = new Map(); #photos; #ac = null; #out = null; #nodes = new Set(); #mixers = []; #asleep = false; #plan = null; #range = null; #back = null; #i = 0; #meters = []; #scrub = null; #tick = 0;

  /** src … { p: プロジェクト, s: 表示中のシーケンス, media(id) } をいつでも返せるもの */
  constructor(canvas, src) {
    super();
    this.canvas = canvas;
    this.src = src;
    this.renderer = new Renderer(canvas);
    this.renderer.onrestore = () => this.redraw();
    this.redraw = rafOnce(() => { if (!this.playing) this.#paint(this.shown); });
    this.#photos = new Shelf(this.redraw);
  }

  get length() { return this.src.s ? lengthOf(this.src.s) : 0; }
  /** 再生位置を動かせるいちばん後ろ。beyond なら、終わりより後ろの空いた所にも置ける */
  get last() { return this.beyond && this.length ? Math.round(this.fps * 86400) : Math.max(0, this.length); }
  get shown() { return this.#peek ?? this.frame; }
  get fps() { return exact(this.src.s?.fps || 30); }

  /** 別の作品・別のシーケンスに切り替えたとき */
  reset(frame = 0) {
    this.pause();
    this.#clearStills();
    this.#look(null);
    this.frame = clamp(frame, 0, this.last);
    this.emit('time');
    this.redraw();
  }
  forget() { this.pause(); this.#clearStills(); this.#photos.clear(); }

  resize(w, h) {
    w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w; this.canvas.height = h;
    this.#paint(this.playing ? this.frame : this.shown); // 大きさを変えると消えるので、すぐ描き直す
  }

  seek(f) {
    if (this.playing) this.pause();
    f = clamp(Math.round(f), 0, this.last);
    if (f === this.frame && this.#peek === null) return;
    this.frame = f;
    this.#look(null);
    this.emit('time');
    this.redraw();
  }
  /** 再生位置は動かさずに、別の時刻の絵を見せる（端を調整している間など）。g と2枚の名前も渡すと、並べて見せる。null で戻す */
  peek(f, g = null, names = []) { if (this.playing && f !== null) this.pause(); this.#look(f, g, names); this.redraw(); }
  #look(f, g = null, names = []) {
    const to = (x) => Math.max(0, Math.round(x)), was = this.two;
    this.#peek = f === null ? null : to(f);
    this.two = f === null || g === null ? null : { f: [to(f), to(g)], names };
    if (was || this.two) this.emit('two', this.two);
  }

  toggle() { return this.playing ? this.pause() : this.play(); }
  /** J・L キー：押すたびに速くなる */
  shuttle(dir) {
    const now = this.playing ? this.rate : 0, next = Math.sign(now) === dir ? dir * Math.min(8, Math.abs(now) * 2) : now ? (Math.abs(now) > 1 ? now / 2 : dir) : dir;
    this.play({ rate: next });
  }
  /** from〜to だけを試しに再生し、終わったら元の位置に戻る */
  preview(from, to, back = this.#back ?? this.frame) { this.play({ from, to, back }); }

  async play({ rate = 1, from = null, to = null, back = null, loop = this.loop } = {}) {
    if (this.#asleep || !this.length) return;
    if (this.playing) this.#stop();
    const { s } = this.src, lo = loop ? s.in ?? 0 : 0, hi = loop && s.out !== null ? Math.min(s.out, this.length) : this.length, dir = Math.sign(rate) || 1;
    let start = clamp(from ?? this.frame, 0, this.length);
    if (to === null) { if (dir > 0 && start >= hi - (loop ? 0 : 1)) start = lo; else if (dir < 0 && start <= lo) start = hi - 1; if (loop && start < lo) start = lo; }
    this.#range = { start, lo, hi: to ?? hi, dir, loop: loop && to === null && hi - lo > 2 };
    this.#back = back;
    this.playing = true;
    this.rate = rate;
    this.#look(null);
    this.frame = start;
    const run = ++this.#run;
    this.emit('state');
    this.emit('time');
    const ac = this.#audio(), step = (this.step = Math.max(1, Math.ceil((Math.abs(rate) * this.fps) / 61)));
    this.#plan = new Plan(this.src, (i) => this.#frameAt(i), () => this.cams, (f) => this.#scene(f));
    this.#i = 0;
    this.#openStreams(0);
    const sound = this.#sound(start), first = sound.next();
    // 最初の音とコマがそろうまで少し待つ（待ちすぎない）
    await Promise.race([Promise.all([ac.state === 'running' || Promise.race([ac.resume(), sleep(500)]), first, this.#photos.idle, ...[...this.#streams.values()].map((x) => x.primed)]), sleep(1500)]);
    if (run !== this.#run) return;
    const real = ac.state === 'running', clock = real ? () => ac.currentTime : () => performance.now() / 1000, c0 = Math.ceil((clock() + 0.06) * RATE) / RATE;
    if (real) this.#feed(run, sound, first, c0);
    // イヤホンなどで音が遅れて聞こえる分、映像も遅らせる
    const lag = clamp(ac.outputLatency || ac.baseLatency || 0, 0, 0.3), per = (Math.abs(rate) * this.fps) / step;
    let last = -1, now = -1, moved = performance.now(), late = 0;
    this.renderer.lite = false;
    const tick = () => {
      if (run !== this.#run) return;
      const was = now;
      now = clock();
      if (now !== was) moved = performance.now(); else if (performance.now() - moved > 1200) { this.#resetAudio(); return; }
      const i = Math.max(0, Math.floor((now - c0 - lag) * per + 1e-6)), x = this.#frameAt(i);
      if (!x) { this.#finish(); return; }
      requestAnimationFrame(tick);
      this.heard = now - lag;
      if (i === last) return;
      // 描くのが追いつかない機械では、コマの間の絵を軽い作り方にする（書き出しは変わらない）
      late += ((i - last) * step > 2.5 && last >= 0 ? 0.1 : 0) - late * 0.1;
      if (rate === 1 && i > 5 && i - last < this.fps) this.pace?.(x.f, i - last - 1);
      if (late > 0.6) this.renderer.lite = true;
      last = i;
      this.#i = i;
      this.frame = x.f;
      this.#openStreams(i);
      this.#paint(x.f);
      this.emit('time');
    };
    tick();
  }

  /** 再生中に f コマ目で映すシーケンス。先に描いておいた所（bake.js）なら、その動画を1本だけ置いたものになる */
  #scene(f) { return (this.playing && !this.cams && !this.showAlpha && !this.renderer.plain && this.swap?.(f)) || this.src.s; }

  /** i 番目に映すコマ */
  #frameAt(i) {
    const { start, lo, hi, dir, loop } = this.#range, d = i * this.step;
    if (!loop) { const f = start + dir * d; return f < 0 || f >= hi ? null : { f, lap: 0 }; }
    const n = hi - lo, k = dir > 0 ? start - lo + d : hi - 1 - start + d, lap = Math.floor(k / n), f = k - lap * n;
    return { f: dir > 0 ? lo + f : hi - 1 - f, lap };
  }

  #finish() {
    const { hi, dir, lo } = this.#range, back = this.#back;
    this.frame = clamp(back ?? (dir > 0 ? hi : lo), 0, this.length);
    this.pause();
  }
  pause() {
    if (!this.playing) return;
    this.#stop();
    this.rate = 1;
    this.#back = null;
    this.emit('state');
    this.emit('time');
    this.redraw();
  }
  #stop() {
    this.playing = false;
    this.#run++;
    for (const n of this.#nodes) { n.onended = null; try { n.stop(); } catch { /* まだ鳴り始めていない */ } n.disconnect(); }
    this.#nodes.clear();
    for (const m of this.#mixers) m.close();
    this.#mixers = [];
    this.#meters = [];
    for (const [key, x] of this.#streams) {
      // 最後のコマを残しておき、止めた瞬間にちらつかないようにする
      const cur = x.close(), st = this.#stillOf(key.replace(/#\d+$/, ''), x.m);
      if (cur) Object.assign(st, { canvas: cur.canvas, ts: cur.ts, have: null, want: null, near: Infinity, n: st.n + 1 });
    }
    this.#streams.clear();
  }

  /** 書き出し中はプレビューを休ませて、力を書き出しに回す */
  sleep(on) {
    if (on) this.forget();
    this.#asleep = on;
    if (!on) this.redraw();
  }

  /** 編集されたとき。再生中なら、止めずに続きへ反映する */
  changed() {
    if (!this.src.s) return;
    const len = this.length;
    if (!this.playing) { if (this.frame > this.last) { this.frame = this.last; this.emit('time'); } this.redraw(); return; }
    if (!len) { this.pause(); return; }
    if (this.#back === null) this.#range.hi = this.#range.loop && this.src.s.out !== null ? Math.min(this.src.s.out, len) : len;
    this.#plan.reset();
    for (const m of this.#mixers) m.update(this.src.p, this.src.s);
    for (const [key, x] of this.#streams) if (!x.fits()) { x.close(); this.#streams.delete(key); }
    this.#openStreams(this.#i);
    if (performance.now() - this.#tick > 200) this.#paint(this.frame);
  }

  // ---- 音 ----

  #audio() {
    if (!this.#ac) {
      // iPhoneの消音スイッチが入っていても音が出るようにする
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      this.#ac = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      this.#out = this.#ac.createGain();
      this.#out.gain.value = this.volume;
      this.#out.connect(this.#ac.destination);
      // 電話がかかってきたときなど、音が止められたら再生も止める
      this.#ac.onstatechange = (e) => { if (this.playing && e.target.state !== 'running') this.pause(); };
    }
    return this.#ac;
  }
  /** 聞く音量だけを変える（できあがりの音量には影響しない） */
  setVolume(v) { this.volume = v; if (this.#out) this.#out.gain.value = v; }

  /** 音の時計が動かなくなったとき（iPhoneで裏に回したあとなど）は、次の再生で作り直す */
  #resetAudio() {
    this.#ac.onstatechange = null;
    this.#ac.close().catch(() => {});
    this.#ac = null;
    this.pause();
  }

  /** start コマ目からの音を、BLOCK ずつ続けて渡す。速さ・逆向き・くり返しもここで吸収する */
  async *#sound(start) {
    const k = RATE / this.fps, { lo, dir, loop } = this.#range, rate = Math.abs(this.rate), src = this.src, run = this.#run;
    const open = (f) => { const m = new Mixer({ p: src.p, s: src.s, media: src.media, pos: Math.round(f * k), meters: true }); this.#mixers.push(m); return m; }, close = (m) => { m.close(); this.#mixers = this.#mixers.filter((x) => x !== m); };
    const need = Math.round(BLOCK * rate), end = () => Math.round(this.#range.hi * k);
    if (dir < 0) { // 逆向き：少し先（手前）の音をまとめて作り、裏返して使う
      const big = Math.max(need, 12000);
      let at = Math.round((start + 1) * k), L = [], R = [];
      for (;;) {
        while (L.length < need) {
          if (run !== this.#run) return;
          if (loop && at <= lo * k) at = end();
          const a = Math.max(loop ? Math.round(lo * k) : at - big, at - big), m = open(a / k), [l, r] = a < 0 && at <= 0 ? [new Float32Array(big), new Float32Array(big)] : await m.pull(at - a);
          close(m);
          L = Float32Array.from([...L, ...l.reverse()]); R = Float32Array.from([...R, ...r.reverse()]);
          at = a;
        }
        yield { l: L.slice(0, need), r: R.slice(0, need), level: null };
        L = L.slice(need); R = R.slice(need);
      }
    }
    let m = open(start), next = null;
    for (;;) {
      const left = end() - m.pos, n = loop ? Math.min(need, left) : need;
      m.prefetch(1.5 * Math.max(1, rate));
      let [l, r] = await m.pull(Math.max(1, n)), level = m.levels.at(-1);
      if (loop && left < RATE * 2 * rate) { next ||= open(lo); next.prefetch(1); }
      if (loop && left <= need) { // 最後まで来たら、切れ目なく最初へ
        close(m);
        m = next || open(lo);
        next = null;
        if (need > n) { const [a, b] = await m.pull(need - n), x = new Float32Array(need), y = new Float32Array(need); x.set(l); y.set(r); x.set(a, n); y.set(b, n); l = x; r = y; }
      }
      yield { l, r, level, loud: m.loud, gr: m.levels.at(-1)?.gr };
    }
  }

  async #feed(run, sound, first, c0) {
    const ac = this.#ac, len = BLOCK / RATE;
    for (let at = 0, next = first; run === this.#run; at += len) {
      let got;
      try { got = await next; } catch (e) { console.warn('音を作れませんでした', e); return; }
      if (run !== this.#run) { sound.return(); return; }
      if (got.done) return;
      const { l, r, level, loud } = got.value, late = ac.currentTime - (c0 + at);
      if (late < len) {
        const buf = ac.createBuffer(2, l.length, RATE), node = ac.createBufferSource();
        buf.copyToChannel(l, 0);
        buf.copyToChannel(r, 1);
        node.buffer = buf;
        node.playbackRate.value = l.length / BLOCK;
        node.connect(this.#out);
        node.onended = () => this.#nodes.delete(node);
        this.#nodes.add(node);
        if (late > 0) node.start(0, late * (l.length / BLOCK)); else node.start(c0 + at);
      }
      if (level) { this.#meters.push({ t: c0 + at, ...level, lufs: [loud.momentary, loud.short, loud.integrated] }); if (this.#meters.length > 60) this.#meters.splice(0, 30); }
      while (run === this.#run && c0 + at - ac.currentTime > LEAD) await sleep(20);
      if (run === this.#run) next = sound.next();
    }
    sound.return();
  }
  /** いま聞こえている音の大きさ。{ master: [左, 右], tracks: { id: [左, 右] }, gr, lufs } */
  get meter() { if (!this.playing) return null; const t = this.heard ?? 0; let hit = null; for (const m of this.#meters) { if (m.t > t) break; hit = m; } return hit; }

  /** 再生位置をドラッグしている間、その場所の音を少しだけ鳴らす */
  async scrub(f) {
    if (!this.scrubSound || this.playing || this.#asleep) return;
    this.#scrub = { f, next: true };
    if (this.scrubbing) return;
    this.scrubbing = true;
    try {
      const ac = this.#audio();
      if (ac.state !== 'running') await Promise.race([ac.resume(), sleep(200)]);
      while (this.#scrub?.next && !this.playing && ac.state === 'running') {
        this.#scrub.next = false;
        const n = 3360, m = new Mixer({ p: this.src.p, s: this.src.s, media: this.src.media, pos: Math.round((this.#scrub.f * RATE) / this.fps) });
        if (!m.empty) {
          const [l, r] = await m.pull(n), buf = ac.createBuffer(2, n, RATE), node = ac.createBufferSource();
          for (let i = 0; i < 480; i++) { const g = i / 480; l[i] *= g; r[i] *= g; l[n - 1 - i] *= g; r[n - 1 - i] *= g; }
          buf.copyToChannel(l, 0); buf.copyToChannel(r, 1);
          node.buffer = buf; node.connect(this.#out); node.start();
          await sleep(56);
        }
        m.close();
      }
    } catch (e) { console.warn('音を鳴らせませんでした', e); } finally { this.scrubbing = false; }
  }

  // ---- 絵 ----

  #view(m) { return this.useProxy && m.proxy ? m.proxy : m; }

  #openStreams(i) {
    const want = new Map(), ahead = Math.ceil((AHEAD * this.fps * Math.abs(this.rate)) / this.step);
    this.#plan.trim(i);
    for (const d of [0, 2, 5, 9, 14, 20, 27, 36, 48, 62]) if (d <= ahead) for (const [key, e] of this.#plan.need(i + d)) if (!want.has(key)) want.set(key, [e, i + d]);
    for (const [key, [e, at]] of want) {
      const m = this.src.media(e.c.media);
      if (!m) continue;
      if (m.kind === 'image') { this.#photo(m, this.#side(e, m)); continue; }
      if (m.kind !== 'video' || this.#streams.has(key)) continue;
      let k = at;
      while (k > i && this.#plan.need(k - 1).has(key)) k--;
      const v = this.#view(m);
      this.#streams.set(key, new Stream(v, this.#side(e, v), this.#plan, key, k));
    }
    for (const [key, x] of this.#streams) if (!want.has(key)) { x.close(); this.#streams.delete(key); }
  }
  /** 映すのに必要な細かさ */
  #side(e, m) { return clamp(needed(e.seq, e.c, m, Math.max(this.canvas.width / this.src.s.w, 0.05) * (e.seq === this.src.s ? 1 : this.src.s.w / e.seq.w)), 160, 2560); }

  #paint(f) {
    const { p, s } = this.src;
    if (!s || this.#asleep) return;
    this.#tick = performance.now();
    this.#photos.turn();
    // いちばん後ろでは何も映らないので、最後のコマを見せる
    const end = Math.max(0, this.length - 1), at = clamp(f, 0, end), lap = this.playing ? this.#frameAt(this.#i)?.lap ?? 0 : 0;
    this.renderer.rest = this.playing ? null : this.rest;
    if (this.two && this.twoTo && !this.playing) { // 切れ目の前と後ろ。同じクリップの別のコマでも取りちがえないよう、2枚目は別の名前で読む
      this.two.f.forEach((g, i) => { const cv = this.twoTo[i]; this.renderer.draw(p, s, clamp(g, 0, end), (q) => this.#image(i ? { ...q, key: q.key + '^' } : q, lap), { high: true, tap: i ? null : this.tap }); cv.getContext('2d').drawImage(this.canvas, 0, 0, cv.width, cv.height); });
      this.emit('paint');
      return;
    }
    this.renderer.draw(p, this.#scene(at), at, (q) => this.#image(q, lap), { high: !this.playing, alpha: this.showAlpha, tap: this.tap });
    this.emit('paint');
  }

  /** いま見えている絵を写しとる。plain を true にすると、カラー調整をかける前の絵 */
  snap(w, h, plain = false) {
    if (this.#asleep || !this.src.s) return null;
    const c = makeCanvas(w, h), r = this.renderer, was = r.plain, tap = this.tap;
    this.tap = null; r.plain = was || plain;
    this.#paint(this.shown);
    c.getContext('2d', { willReadFrequently: true }).drawImage(this.canvas, 0, 0, w, h);
    r.plain = was; this.tap = tap;
    if (plain && !was) this.#paint(this.shown);
    return c;
  }

  /** 素材の、いまのコマ。カメラの一覧など、画面の外でも同じ絵を使うとき用。{ c, key, seq, f } を渡す */
  image(q) { return this.#asleep ? null : this.#image(q, this.playing ? this.#frameAt(this.#i)?.lap ?? 0 : 0); }
  /** 切りかえ用の全部のカメラを、再生しながら読むかどうか */
  watchCams(on) { if (this.cams === on) return; this.cams = on; if (this.playing) this.changed(); else this.redraw(); }

  #image(q, lap) {
    const { c, key, seq, f } = q, m = this.src.media(c.media);
    if (!m) return null;
    if (m.kind === 'image') { const img = this.#photo(m, this.#side(q, m)); return img && { img, key: `${m.id}:${img.width}`, w: m.w, h: m.h, alpha: true, still: true }; }
    const v = this.#view(m), t = sourceTime(c, seq, f, m.duration), want = stampOf(q, v), out = (img, id, at, w = want) => img && { img, key: id, w: m.w, h: m.h, alpha: m.alpha, ...(at !== undefined && { at, want: w - NUDGE }) };
    if (this.playing) {
      const got = this.#streams.get(`${key}#${lap}`)?.at(this.#i);
      if (got) return out(got.canvas, `s${this.#run}:${got.i}:${got.t}`, got.ts, got.t);
      const st = this.#stills.get(key);
      if (st?.canvas) return out(st.canvas, `p${st.n}`);
    } else {
      const st = this.#still(key, v, want, this.#side(q, v)), far = st.near !== Infinity && Math.abs((st.have?.stamp ?? -Infinity) - want) > 0.8;
      // 大きく飛んだ直後は、ぼやけていても近い場面の小さな絵を先に見せる
      if (st.canvas && !(far && m.thumbs.length)) return out(st.canvas, `p${st.n}`, st.have?.stamp === want ? st.ts : undefined);
    }
    const th = m.thumbAt(t);
    return out(th, `t${m.thumbs.findIndex((x) => x.canvas === th)}`);
  }
  #photo(m, side) { return this.#photos.get(m, side); }

  // 止まっているときのコマ。要求が立て続けに来たら、途中は飛ばして最後のものだけ読む

  #stillOf(key, m) {
    let x = this.#stills.get(key);
    if (!x || x.m !== m) { if (x) x.dead = true; x = { m, canvas: null, have: null, want: null, busy: false, near: 0, n: (x?.n || 0) + 1 }; this.#stills.set(key, x); }
    x.used = performance.now();
    if (this.#stills.size > 16) { const [old] = [...this.#stills].sort((a, b) => a[1].used - b[1].used)[0]; this.#stills.get(old).dead = true; this.#stills.delete(old); }
    return x;
  }
  #still(key, m, stamp, side) {
    const x = this.#stillOf(key, m);
    if (!x.want || x.want.stamp !== stamp || side > x.want.side * 1.15) { x.want = { stamp, side }; this.#fetch(x); }
    return x;
  }
  async #fetch(x) {
    if (x.busy) return;
    x.busy = true;
    while (!x.dead && x.have !== x.want) {
      const { want } = x;
      if (!x.sink || x.side !== want.side) { x.side = want.side; x.sink = x.m.frames(want.side, 2); }
      try { const got = await x.sink.getCanvas(want.stamp); if (got) { x.canvas = got.canvas; x.ts = got.timestamp; x.n++; } } catch (e) { if (!x.m.gone) console.warn('コマを読み込めませんでした', x.m.name, e); }
      x.have = want;
      x.near = 0;
      this.redraw();
    }
    x.busy = false;
  }
  /** いまの場面の素材が全部そろうまで待つ */
  async settled(ms = 3000) { const t0 = performance.now(); while (performance.now() - t0 < ms) { await sleep(20); if (![...this.#stills.values()].some((x) => x.busy) && !this.#photos.idle) { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); if (![...this.#stills.values()].some((x) => x.busy)) return true; } } return false; }
  #clearStills() { for (const x of this.#stills.values()) x.dead = true; this.#stills.clear(); }
}
