// カメラの切りかえ（マルチカメラ）。全部のカメラを並べて見ながら選ぶパネルと、カメラの束を作る小窓。

import { alignBySound } from './auto.js';
import { Job, line } from './job.js';
import { camOf, clipsFrom, lengthOf, seqOf, settingsFrom } from './model.js';
import { bundle, camClips, camsOf, setSound, soundNow } from './multi.js';
import * as O from './ops.js';
import { quickPic } from './quick.js';
import { innerFrame, innerPath } from './scene.js';
import { prefs } from './store.js';
import { exact, nearestFps } from './time.js';
import { btn, check, iconBtn, segment, select, toast } from './ui.js';
import { fmtTime, h, rafOnce } from './util.js';

/** 束の音の選び方。[[値, 名前], …] */
export function soundItems(q) {
  const cams = camsOf(q), own = new Set(cams.map((x) => x.a?.id).filter(Boolean));
  return [['follow', '映像と一緒に切りかえる'], ...cams.filter((x) => x.a).map((x) => [x.a.id, `${x.no}．${x.name}の音`]), ...O.tracksOf(q, 'a').filter((t) => t.clips.length && !own.has(t.id)).map((t) => [t.id, `${t.name}（別に録った音）`]), ['all', '全部まぜる']];
}

/** カメラの一覧。押すと、そのカメラに切りかわる */
export class CamPanel {
  #tiles = []; #key = ''; #live = false;
  constructor(A) {
    this.A = A;
    this.grid = h('div', { class: 'cams', role: 'group', 'aria-label': 'カメラ' });
    this.text = h('p', { class: 'note' });
    this.make = btn('cams', 'カメラの束を作る…', () => A.run('multicam'), { class: 'go' });
    this.none = h('div', { class: 'cam-none' }, this.text, this.make);
    this.box = h('div', { class: 'cam-box' }, this.grid, this.none);
    this.sound = select({ label: '使う音', items: () => { const q = this.hit?.q; return q ? soundItems(q) : []; }, get: () => (this.hit ? soundNow(this.hit.q) : null), set: (v) => { const { id } = this.hit.q; A.edit('使う音', (s, p) => setSound(p, seqOf(p, id), v)); } });
    this.cut = check({ label: '切ってから替える', text: '切って替える', get: () => !!prefs.camCut, set: (v) => A.store.pref('camCut', v) });
    this.cut.dataset.tip = '止めているときに選ぶと、再生位置で切って、そこから後ろだけを替えます。切っておくと、いまのクリップ全体のカメラが替わります。再生中は、いつも切って替えます。';
    this.bar = h('div', { class: 'cam-bar' }, h('span', { class: 'note' }, '音'), this.sound, this.cut, iconBtn('nest', '束の中をひらく（位置合わせや色の調整）', () => this.hit && A.store.enter(this.hit.q.id), { class: 'box end' }), iconBtn('flat', 'カメラの束をばらす', () => A.run('flatcam'), { class: 'box' }));
    this.el = h('div', { class: 'pane cam-pane' }, this.box, this.bar);
    this.sync = rafOnce(() => this.#sync());
    for (const e of ['change', 'load', 'seq', 'prefs', 'media']) A.store.on(e, this.sync);
    A.player.on('time', () => { if (this.#live && !A.player.playing) this.sync(); });
    A.player.on('state', this.sync);
    A.player.on('paint', () => { if (this.#live) this.#paint(); });
    new ResizeObserver(() => { this.#fit(); this.#paint(); }).observe(this.box);
  }
  get hit() { return this.A.cam; }
  show() { this.#live = true; this.A.player.watchCams(true); this.sync(); }
  hide() { this.#live = false; this.A.player.watchCams(false); }

  #sync() {
    if (!this.#live || !this.A.s) return;
    const { A, hit } = this, q = hit?.q, cams = camsOf(q), key = q ? JSON.stringify([q.id, cams.map((x) => [x.id, x.name, x.a?.id])]) : '';
    if (key !== this.#key) {
      this.#key = key;
      this.#tiles = cams.map((x, i) => {
        const cv = h('canvas', null), go = (e) => A.camTo(i, { cut: A.player.playing || !!prefs.camCut || e.altKey || e.ctrlKey || e.metaKey });
        // 再生しながら選ぶので、指を離すのを待たずに、押した瞬間に切りかえる
        return { ...x, cv, el: h('button', { type: 'button', class: 'cam', 'aria-label': `カメラ${x.no}　${x.name}`, onpointerdown: (e) => { if (!e.button) go(e); }, onclick: (e) => { if (!e.detail) go(e); } }, cv, h('b', null, x.no), h('span', null, x.name)) };
      });
      this.grid.replaceChildren(...this.#tiles.map((x) => x.el));
      this.#fit();
      if (q) this.sound.reload();
    }
    this.grid.hidden = !q; this.none.hidden = !!q; this.bar.hidden = !q;
    if (!q) { const inside = A.s.multi; this.make.hidden = inside; this.text.textContent = inside ? 'いまは、カメラの束の中をひらいています。映像トラック1本が、カメラ1台です。位置がずれていたら、クリップを左右に動かして合わせられます。' : '同じ場面を何台かのカメラで撮った映像を、並べて見ながら切りかえられます。束を作ってタイムラインに置くと、ここに全部のカメラが出ます。'; }
    this.sound.sync(); this.cut.sync();
    this.#paint();
  }
  /** できるだけ大きく見える並べ方にする */
  #fit() {
    const n = this.#tiles.length, q = this.hit?.q, W = this.box.clientWidth - 12, H = this.box.clientHeight - 12, G = 6;
    if (!n || !q || W < 20 || H < 20) return;
    let best = { w: 0, c: 1 };
    for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c), w = Math.min((W - G * (c - 1)) / c, (((H - G * (r - 1)) / r) * q.w) / q.h); if (w > best.w) best = { w, c }; }
    const w = Math.floor(best.w), ht = Math.floor((w * q.h) / q.w);
    this.grid.style.gridTemplateColumns = `repeat(${best.c}, ${w}px)`; this.grid.style.gridAutoRows = `${ht}px`;
    for (const x of this.#tiles) { x.w = w; x.h = ht; }
  }
  #paint() {
    const { A, hit } = this;
    if (!this.#live || !hit || !this.#tiles[0]?.w || !this.el.isConnected) return;
    const { c, q } = hit, { s, player } = A, f = innerFrame(c, s, player.shown, q), path = innerPath(s, c, ''), now = camOf(q, c), d = Math.min(2, devicePixelRatio || 1);
    this.el.classList.toggle('live', player.playing);
    for (const x of this.#tiles) {
      const W = Math.round(x.w * d), H = Math.round(x.h * d), on = String(x.id === now);
      if (x.el.getAttribute('aria-pressed') !== on) x.el.setAttribute('aria-pressed', on);
      if (x.cv.width !== W || x.cv.height !== H) { x.cv.width = W; x.cv.height = H; }
      quickPic(A, x.cv.getContext('2d'), q, f, 0, 0, W, H, { only: x.id, image: (o) => player.image(o), path });
    }
  }
}

// ---- 束を作る --------------------------------------------------------------

/** 使う映像と合わせ方を選んで、カメラの束を作る。タイムラインで重ねたクリップを選んでいれば、その並びのまま束にする */
export function makeCams(A) {
  if (A.toCams()) { toast('選んだクリップを、いまの並びのままカメラの束にしました。', { action: { text: '元に戻す', run: () => A.store.undo() } }); return; }
  const { store } = A, all = A.p.assets.map((a) => ({ a, m: store.medias.get(a.media) })).filter((x) => x.m && store.assetOf(x.a.media) === x.a && (x.m.kind === 'video' || x.m.kind === 'audio'));
  if (all.filter((x) => x.m.kind === 'video').length < 2) { toast('同じ場面を撮った動画を、2つ以上読みこんでから使ってください。', { bad: true }); return; }
  const sel = (A.bin?.picked || []).map((x) => x.a?.id).filter(Boolean), use = all.filter((x) => sel.includes(x.a.id));
  let how = null, sound = null, put = true;
  const name = h('input', { type: 'text', class: 'field', value: `カメラの束 ${A.p.seqs.filter((x) => x.multi).length + 1}`, 'aria-label': '名前' }), title = (x) => x.a.name.replace(/\.[^.]+$/, '');
  const hears = () => use.filter((x) => x.m.hasAudio), method = () => how || (use.length > 1 && hears().length === use.length ? 'sound' : 'head'), heard = () => { const l = hears(), id = sound || (l.find((x) => x.m.kind === 'audio') || l[0])?.a.id; return id === 'follow' || id === 'all' || l.some((x) => x.a.id === id) ? id : l[0]?.a.id || 'all'; };
  let quiet = null;
  const job = new Job(A, 'カメラの束を作る', { onclose: () => quiet?.() });
  const rows = all.map((x) => {
    const cv = h('canvas', { width: 144, height: 80 }), no = h('b', null), b = h('button', { type: 'button', class: 'cam-row', role: 'checkbox', onclick: () => { const i = use.indexOf(x); if (i < 0) use.push(x); else use.splice(i, 1); job.sync(); } }, no, cv, h('span', { class: 'au-name' }, x.a.name), h('small', null, `${x.m.kind === 'audio' ? '音だけ・' : ''}${fmtTime(x.m.duration)}`));
    x.draw = () => { const g = cv.getContext('2d'), t = x.m.thumbs?.[0]?.canvas, { peaks } = x.m; g.clearRect(0, 0, 144, 80); if (t) { const k = Math.min(144 / t.width, 80 / t.height); g.drawImage(t, (144 - t.width * k) / 2, (80 - t.height * k) / 2, t.width * k, t.height * k); } else if (peaks) { g.fillStyle = '#3d8f65'; for (let i = 0; i < 144; i += 3) { const v = Math.max(0.02, peaks.max(0, (i / 144) * x.m.duration, ((i + 3) / 144) * x.m.duration)); g.fillRect(i, 40 - v * 36, 2, v * 72); } } };
    x.draw();
    b.sync = () => { const i = use.indexOf(x); b.setAttribute('aria-checked', String(i >= 0)); no.textContent = i < 0 ? '' : i + 1; };
    return b;
  });
  const seg = segment({ label: '合わせ方', items: [['sound', '音で合わせる', null, '同じ音が聞こえる所を見つけて、自動でそろえます'], ['head', '頭をそろえる', null, '同時に録り始めたとき用'], ['in', 'インをそろえる', null, '素材ビューアーで、手をたたいた所などにイン点を打っておきます']], get: method, set: (v) => { how = v; job.sync(); } });
  const snd = select({ label: '使う音', items: () => [['follow', '映像と一緒に切りかえる'], ...hears().map((x) => [x.a.id, `${title(x)}の音`]), ['all', '全部まぜる']], get: heard, set: (v) => { sound = v; } }), plain = snd.sync;
  let was = ''; snd.sync = () => { const k = hears().map((x) => x.a.id).join(); if (k !== was) { was = k; snd.reload(); } else plain(); };
  const note = h('p', { class: 'note' });
  note.sync = () => { const v = use.filter((x) => x.m.kind === 'video').length, ok = v > 1 && (method() !== 'sound' || hears().length === use.length); note.textContent = v < 2 ? '動画を2つ以上選んでください。選んだ順に、カメラ1、カメラ2…になります。' : ok ? '' : '音の入っていないものがあるので、音では合わせられません。'; note.hidden = !note.textContent; job.ok.disabled = !ok; };
  quiet = store.on('media', () => { for (const x of all) x.draw(); });
  const foot = job.foot('作る', () => { go(); return false; }, { icon: 'cams' });
  job.fill(h('p', { class: 'note' }, 'カメラにする動画を、順に押して選びます。別に録った音（音だけの素材）も一緒に選べます。'), h('div', { class: 'au-list cam-list' }, rows), line('合わせ方', seg), line('使う音', snd), line('名前', name), line('置く場所', check({ label: 'タイムラインに置く', text: '作ったら、タイムラインの最後に置く', get: () => put, set: (v) => { put = v; } })), note, foot);

  const go = async () => {
    const way = method(), list = [...use], voice = heard(), label = name.value.trim() || 'カメラの束', off = new Map(list.map((x) => [x, 0])), lost = [];
    if (way === 'in') for (const x of list) off.set(x, -(x.a.in ?? 0) / (x.m.kind === 'video' ? exact(nearestFps(x.m.fps) || 30) : 30));
    if (way === 'sound') {
      const units = list.map((x) => ({ x, m: x.m })), got = await job.run('音を比べています…', (tick) => alignBySound(A, units, null, tick));
      if (!got) return;
      for (const [u, r] of got) if (r.on) off.set(u.x, r.off); else lost.push(u.x);
      for (const x of lost) off.set(x, Math.min(...[...got.values()].filter((r) => r.on).map((r) => r.off)));
    }
    job.close();
    make({ list, off, voice, label, lost });
  };
  const make = ({ list, off, voice, label, lost }) => {
    const low = Math.min(...list.map((x) => off.get(x)));
    let q, at = 0;
    const ok = A.edit('カメラの束を作る', (s, p) => {
      const first = list.find((x) => x.m.kind === 'video').m, set = settingsFrom(first);
      if (put && !lengthOf(s) && !s.fixed) Object.assign(s, set);
      const fps = put ? s.fps : set.fps, k = exact(fps), cams = list.map((x) => {
        // 置けるのはコマの上だけなので、端数の分は素材の頭を少しずらして合わせる
        const t = off.get(x) - low, f = Math.ceil(t * k - 1e-6), from = Math.max(0, f / k - t);
        return { name: title(x), clips: clipsFrom(x.m, fps, { from, to: x.m.duration }).map((c) => ({ ...c, f, name: title(x), label: x.a.label || '' })) };
      }), i = list.findIndex((x) => x.a.id === voice);
      q = bundle(p, { name: label, w: set.w, h: set.h, fps, list: cams, sound: i >= 0 ? i : voice, bin: list[0].a.bin || null });
      if (put) { at = lengthOf(s); const t = O.tracksOf(s, 'v').find((x) => !x.lock) || O.addTrack(s, 'v'), ta = O.tracksOf(s, 'a').find((x) => !x.lock) || O.addTrack(s, 'a'); O.insertClips(s, camClips(p, q, { n: lengthOf(q) }), at, { mode: 'over', tv: t.id, ta: ta.id }); }
      return true;
    });
    if (!ok) return;
    if (put) { A.store.select([]); A.player.seek(at); A.emit('open', 'cams'); }
    if (lost.length) toast(`${lost.map(title).join('・')}は、音では合わせられなかったので、頭をそろえました。束の中をひらくと、動かして合わせられます。`, { bad: true, ms: 9000 });
    else toast(put ? '再生しながらカメラを押すと、そこで切りかわります。' : `「${label}」を素材に入れました。`, { ms: 5000 });
  };
}
