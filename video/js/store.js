// 編集中の作品と、選んでいるもの、履歴。画面の各部品は、ここの合図を受けて表示を更新する。

import { clearText } from './text.js';
import { parseCube } from './grade.js';
import { addFontFile, whenFontsChange } from './fonts.js';
import { isLegacy, upgrade } from './legacy.js';
import { Background, MediaError, openMedia } from './media.js';
import { contains, createProject, freshName, lengthOf, mediaIn, seqOf, withDefaults } from './model.js';
import * as O from './ops.js';
import { getMedia, getProject, mediaIds, putMedia, putProject, putVersion } from './storage.js';
import { exact } from './time.js';
import { debounce, Emitter, uid } from './util.js';

const STEPS = 300; // 履歴に残す数
const BACKUP = 4 * 60e3; // 自動バックアップの間隔

/** 作品を文字にして控える。前の控えと同じクリップは使い回して、メモリを節約する */
function freeze(p, old) {
  const clips = new Map();
  const head = JSON.stringify(p, (key, v) => {
    if (key !== 'clips' || !Array.isArray(v)) return v;
    return v.map((c) => { const j = JSON.stringify(c), was = old?.clips.get(c.id); clips.set(c.id, was === j ? was : j); return c.id; });
  });
  return { head, clips };
}
const thaw = ({ head, clips }) => JSON.parse(head, (key, v) => (key === 'clips' && Array.isArray(v) ? v.map((id) => JSON.parse(clips.get(id))) : v));
function equal(a, b) { if (a.head !== b.head || a.clips.size !== b.clips.size) return false; for (const [id, j] of a.clips) if (b.clips.get(id) !== j) return false; return true; }

/** 画面の好み。この端末に覚えておく */
const PREFS = { snap: true, linked: true, magnet: false, scrub: true, tc: 'tc', quality: 1, auto: true, safe: false, guides: false, rulers: false, transparent: false, thumbs: 'all', waves: true, keysOn: true, names: true, fxBadge: true, proxy: true, keys: {}, work: 'edit', docks: {}, loop: false, follow: 'page', transV: 'dissolve', transA: 'power', transN: 1, still: 5, recentFx: [], favFx: [], volume: 1, ease: 'io', big: false, camCut: false, bake: true, hotSeen: 0 };
export const prefs = { ...PREFS };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('wanicut-pro') || '{}')); } catch { /* 使えないブラウザでは、毎回はじめの設定 */ }
const keepPrefs = debounce(() => { try { localStorage.setItem('wanicut-pro', JSON.stringify(prefs)); } catch { /* 覚えられなくても困らない */ } }, 300);

/** 前の版の作品を直すときに使う、素材の大きさなど */
const factsOf = (m) => (m ? { name: m.name, w: m.w, h: m.h, duration: m.duration, hasAudio: m.hasAudio, kind: m.kind } : null);

/**
 * 合図：change … 内容が変わった、select … 選択が変わった、media … 素材の準備が進んだ、load … 別の作品になった、
 *       seq … 別のシーケンスに移った、saved … 保存の状態、prefs … 好みが変わった
 */
export class Store extends Emitter {
  p = null; sel = new Set(); pick = null; clip = null; attrs = null; medias = new Map(); missing = new Set(); luts = new Map(); hist = []; at = -1; saved = true; views = {};
  #hold = null; #save; #backup = 0; #gesture = null;

  constructor() {
    super();
    this.bg = new Background(() => !!this.busy?.(), (m) => this.emit('media', m));
    this.#save = debounce(() => this.save(), 900);
    whenFontsChange(() => { clearText(); this.emit('media', null); });
    this.on('select', () => { const x = this.hist[this.at]; if (x && !this.#gesture) x.sel = [...this.sel]; });
  }
  get s() { return this.p ? seqOf(this.p) : null; }
  media = (id) => this.medias.get(id);
  /** 素材の長さ（秒）。文字や写真のように限りがなければ Infinity */
  env = { dur: (c) => { if (c.seq) { const q = seqOf(this.p, c.seq); return q ? lengthOf(q) / exact(q.fps) : Infinity; } return c.media ? this.medias.get(c.media)?.duration || Infinity : Infinity; } };

  // ---- 作品の出し入れ ----

  /** 新しい作品を始める */
  create(props) { return this.load({ p: createProject(props) }); }
  async open(id) { const r = await getProject(id); if (!r) return false; await this.load(r); return true; }

  async load({ p }) {
    for (const m of this.medias.values()) m.dispose();
    this.medias.clear(); this.missing.clear(); this.luts.clear();
    this.sel.clear(); this.pick = null; this.views = {};
    const old = isLegacy(p), ids = old ? mediaIds(p) : mediaIn(p), token = (this.token = {});
    if (old) { // 前の版の作品は、素材の大きさがわからないと直せない
      await Promise.all(ids.map((mid) => this.#openStored(mid, token)));
      p = upgrade(p, (mid) => factsOf(this.medias.get(mid)));
    }
    this.p = withDefaults(p);
    this.hist = [{ label: old ? '新しい形に変換' : '開いたとき', snap: freeze(this.p), sel: [] }];
    this.at = 0;
    this.saved = !old;
    this.#backup = Date.now();
    this.emit('load');
    this.emit('change', { load: true });
    await Promise.all([...(old ? [] : ids.map((mid) => this.#openStored(mid, token))), ...this.p.luts.map((x) => this.#openLut(x)), ...this.p.fonts.map((x) => this.#openFont(x))]);
    if (token === this.token) { this.emit('media', null); this.emit('ready'); if (old) this.#save(); }
  }
  async #openStored(id, token) {
    try {
      const r = await getMedia(id), m = r && (await openMedia(r));
      if (token !== this.token) { m?.dispose(); return; }
      if (!m) { this.missing.add(id); return; }
      m.saved = true;
      this.medias.set(id, m);
      this.bg.add(m);
      this.emit('media', m);
      this.#openProxy(m);
    } catch (e) { if (token === this.token) this.missing.add(id); console.warn('素材を開けませんでした', id, e); }
  }
  async #openProxy(m) {
    try { const r = await getMedia('proxy:' + m.id); if (r) { const x = await openMedia(r); if (m.gone) x.dispose(); else { m.proxy = x; this.emit('media', m); } } } catch (e) { console.warn('軽いコピーを開けませんでした', e); }
  }
  async #openLut({ id }) { const r = await getMedia(id).catch(() => null), q = r && parseCube(await r.blob.text()); if (q) { this.luts.set(id, q); this.emit('lut', id); } }
  async #openFont({ id, name }) { const r = await getMedia(id).catch(() => null); if (r) await addFontFile(id, name, r.blob).catch((e) => console.warn('書体を開けませんでした', name, e)); }

  // ---- ほかの作品から写す ----

  /** ほかの作品の中身を見る（前の版の作品は、いまの形に直して返す） */
  async peek(pid) {
    const r = await getProject(pid);
    if (!r) return null;
    if (!isLegacy(r.p)) return withDefaults(r.p);
    const got = new Map();
    for (const id of mediaIds(r.p)) try { const m = this.medias.get(id) || (await openMedia(await getMedia(id))); got.set(id, factsOf(m)); if (!this.medias.has(id)) m.dispose(); } catch { /* 開けない素材は、大きさがわからないまま直す */ }
    return withDefaults(upgrade(r.p, (id) => got.get(id) || null));
  }
  /**
   * ほかの作品 from のシーケンス（ids）と素材を、いまの作品に写す。名前のフォルダーを1つ作って、その中に元の並びで入れる。
   * all が false なら、写すシーケンスで使っている素材だけ。{ bin, seqs: [写したシーケンスのid], assets: 増えた素材の数 }
   */
  async adopt(from, { ids = from.seqs.map((s) => s.id), all = true, name = from.name || '名前のない作品' } = {}) {
    const { token } = this, want = new Set(), dig = (id) => { const s = seqOf(from, id); if (!s || want.has(id)) return; want.add(id); for (const c of O.allClips(s)) if (c.seq) dig(c.seq); };
    ids.forEach(dig);
    const seqs = from.seqs.filter((s) => want.has(s.id)), text = JSON.stringify(seqs), used = new Set(seqs.flatMap((s) => O.allClips(s).map((c) => c.media)).filter(Boolean)), assets = from.assets.filter((a) => all || used.has(a.media)), pick = (l) => l.filter((x) => all || text.includes(x.id)), luts = pick(from.luts), fonts = pick(from.fonts);
    await Promise.all([...new Set([...used, ...assets.map((a) => a.media)])].filter((id) => !this.medias.has(id) && !this.missing.has(id)).map((id) => this.#openStored(id, token)));
    if (token !== this.token) return null;
    const made = { bin: uid(), seqs: [], assets: 0 }, tag = (a) => `${a.media}${a.sub ? `/${a.in}-${a.out}` : ''}`;
    this.edit('ほかの作品から取り込む', (s, p) => {
      const have = new Set(p.assets.map(tag)), fresh = assets.filter((a) => !have.has(tag(a))), bins = new Map(), twin = new Map(), tracks = new Map();
      for (const o of [...fresh, ...seqs]) for (let b = from.bins.find((x) => x.id === o.bin); b && !bins.has(b.id); b = from.bins.find((x) => x.id === b.up)) bins.set(b.id, uid());
      const home = (id) => bins.get(id) || made.bin;
      p.bins.push({ id: made.bin, name, up: null, at: Date.now() }, ...from.bins.filter((b) => bins.has(b.id)).map((b) => ({ ...structuredClone(b), id: bins.get(b.id), up: home(b.up) })));
      for (const a of fresh) p.assets.push({ ...structuredClone(a), id: uid(), bin: home(a.bin) });
      for (const q of seqs) { const r = O.copySeq(q, { bin: home(q.bin), name: p.seqs.some((x) => x.name === q.name) ? freshName(p.seqs, `${q.name}（${name}）`) : q.name }); twin.set(q.id, r.seq.id); for (const [a, b] of r.tracks) tracks.set(a, b); p.seqs.push(r.seq); made.seqs.push(r.seq.id); }
      for (const id of made.seqs) for (const c of O.allClips(seqOf(p, id))) { if (c.seq) c.seq = twin.get(c.seq) || c.seq; if (c.cam) c.cam = tracks.get(c.cam) || c.cam; }
      for (const [to, l] of [[p.luts, luts], [p.fonts, fonts]]) for (const x of l) if (!to.some((y) => y.id === x.id)) to.push(structuredClone(x));
      made.assets = fresh.length;
    });
    await Promise.all([...luts.filter((x) => !this.luts.has(x.id)).map((x) => this.#openLut(x)), ...fonts.map((x) => this.#openFont(x))]);
    this.emit('media', null);
    return made;
  }

  // ---- 素材を加える ----

  /** ファイルを読み込んで素材にする。{ ok: [素材], bad: [{ name, text }] } を返す */
  async importFiles(files, { bin = null, onprogress, quiet = false, signal = null } = {}) {
    const ok = [], bad = [], list = [...files], token = this.token;
    for (const [i, file] of list.entries()) {
      if (signal?.aborted) break;
      onprogress?.(i, list.length, file.name);
      const name = file.name || '名前のない素材';
      try {
        if (/\.cube$/i.test(name)) { await this.addLut(file); continue; }
        if (/\.(ttf|otf|woff2?)$/i.test(name)) { await this.addFont(file); continue; }
        const m = await openMedia({ id: uid(), name, blob: file });
        if (token !== this.token) { m.dispose(); return { ok: [], bad }; }
        this.medias.set(m.id, m);
        ok.push(m);
        this.bg.add(m);
        putMedia(m).then(() => { m.saved = true; }, (e) => { m.unsaved = true; this.emit('trouble', e); });
      } catch (e) { if (!(e instanceof MediaError)) console.error(e); bad.push({ name, text: e instanceof MediaError ? e.message : 'ファイルを読み込めませんでした。' }); }
    }
    onprogress?.(list.length, list.length, '');
    if (ok.length && !quiet) this.edit('素材の読み込み', (s, p) => { for (const m of ok) p.assets.push({ id: uid(), media: m.id, name: m.name, file: m.name, bin, label: '', note: '', at: Date.now() }); });
    this.emit('media', null);
    return { ok, bad };
  }
  /** 素材のもとの1件（一部を登録したものより、全体のほうを先に） */
  assetOf(mediaId) { const l = this.p.assets; return l.find((a) => a.media === mediaId && !a.sub) || l.find((a) => a.media === mediaId); }

  async addLut(file) {
    const q = parseCube(await file.text());
    if (!q) throw new MediaError('LUTファイル（.cube）として読み取れませんでした。');
    const id = uid(), name = file.name.replace(/\.cube$/i, '');
    await putMedia({ id, name, blob: file }).catch((e) => this.emit('trouble', e));
    this.luts.set(id, q);
    this.edit('LUTの読み込み', (s, p) => { p.luts.push({ id, name }); });
    this.emit('lut', id);
    return id;
  }
  async addFont(file) {
    const id = uid();
    let x;
    try { x = await addFontFile(id, file.name, file); } catch { throw new MediaError('書体ファイルとして読み取れませんでした。'); }
    await putMedia({ id, name: file.name, blob: file }).catch((e) => this.emit('trouble', e));
    this.edit('書体の読み込み', (s, p) => { p.fonts.push({ id, name: file.name }); });
    return x.id;
  }
  /** 見つからない素材に、同じファイルを選び直してもらう */
  async relink(id, file) {
    const m = await openMedia({ id, name: file.name, blob: file });
    this.medias.get(id)?.dispose();
    this.medias.set(id, m);
    this.missing.delete(id);
    await putMedia(m).catch((e) => this.emit('trouble', e));
    this.bg.add(m);
    this.emit('media', m);
    this.emit('change', {});
  }

  // ---- 編集 ----

  /**
   * 内容を書きかえて履歴に残す。fn(シーケンス, 作品) が false を返したら、何もしなかったことにする。
   * tag を渡すと、つまみを動かし続けている間のように、同じ tag の編集を1つの履歴にまとめる（seal で区切る）
   */
  edit(label, fn, { tag = null, settle = true } = {}) {
    if (!this.p) return false;
    const r = fn(this.s, this.p);
    if (r === false) return false;
    this.#commit(label, { tag, settle });
    return r ?? true;
  }
  seal() { this.#hold = null; }

  #commit(label, { tag = null, settle = true } = {}) {
    if (settle && prefs.magnet && this.s) O.settle(this.s);
    const now = this.hist[this.at], was = now.sel;
    this.#prune();
    now.sel = was; // 元に戻したとき、変える前に選んでいたものを選び直すため
    const snap = freeze(this.p, now.snap);
    if (equal(snap, now.snap)) { this.emit('change', {}); return; }
    const sel = [...this.sel];
    if (tag && this.#hold === tag && now.tag === tag) Object.assign(now, { snap, sel, label });
    else {
      this.hist.length = this.at + 1;
      this.hist.push({ label, snap, sel, tag });
      if (this.hist.length > STEPS) this.hist.splice(1, this.hist.length - STEPS);
      this.at = this.hist.length - 1;
    }
    this.#hold = tag;
    this.p.updatedAt = Date.now();
    this.saved = false;
    this.emit('change', { label });
    this.emit('saved');
    this.#save();
  }

  /**
   * ドラッグなど、離すまで結果が決まらない編集。apply(fn) のたびに、始める前の状態に戻してから fn をかけ直す。
   * commit() で決定、cancel() で取り消し
   */
  begin(label) {
    this.#gesture?.cancel();
    const base = JSON.stringify(this.s), sel0 = [...this.sel], put = () => { const q = JSON.parse(base); this.p.seqs[this.p.seqs.findIndex((x) => x.id === q.id)] = q; return q; };
    let open = true, last;
    const g = {
      label,
      apply: (fn) => { if (!open) return last; const s = put(); last = fn(s, this.p); this.#prune(); this.emit('change', { live: true }); return last; },
      commit: (name) => { if (!open) return; open = false; this.#gesture = null; this.#hold = null; this.#commit(name || g.label); },
      cancel: () => { if (!open) return; open = false; this.#gesture = null; put(); this.sel = new Set(sel0); this.emit('change', {}); this.emit('select'); },
    };
    this.#gesture = g;
    return g;
  }
  get dragging() { return !!this.#gesture; }

  #prune() {
    if (!this.s) return;
    const ids = new Set(O.allClips(this.s).map((c) => c.id)), n = this.sel.size;
    for (const id of this.sel) if (!ids.has(id)) this.sel.delete(id);
    if (this.pick?.id && this.pick.kind === 'trans' && !ids.has(this.pick.id)) this.pick = null;
    if (n !== this.sel.size) this.emit('select');
  }

  // ---- 履歴 ----

  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.hist.length - 1; }
  undo() { if (this.#gesture) { this.#gesture.cancel(); return; } if (this.canUndo) this.jump(this.at - 1); }
  redo() { if (this.canRedo) this.jump(this.at + 1); }
  jump(i) {
    this.#gesture?.cancel();
    if (i < 0 || i >= this.hist.length || i === this.at) return;
    const back = i < this.at, label = back ? this.hist[i + 1].label : this.hist[i].label, was = this.p.cur;
    this.at = i;
    this.p = { ...thaw(this.hist[i].snap), updatedAt: Date.now() };
    if (seqOf(this.p, was)) this.p.cur = was;
    this.sel = new Set(this.hist[i].sel);
    this.pick = null;
    this.#hold = null;
    this.saved = false;
    this.#prune();
    this.emit('change', { jump: true, label, back });
    this.emit('select');
    this.emit('saved');
    this.#save();
  }

  // ---- 選ぶ ----

  select(ids, { add = false, toggle = false, link = prefs.linked } = {}) {
    let list = [ids].flat().filter(Boolean);
    if (list.length && this.s) list = O.withLinked(this.s, list, { link });
    if (toggle) { const on = list.every((id) => this.sel.has(id)); for (const id of list) if (on) this.sel.delete(id); else this.sel.add(id); } else if (add) for (const id of list) this.sel.add(id); else this.sel = new Set(list);
    this.pick = null;
    this.emit('select');
  }
  /** クリップ以外（切り替え効果・すき間・マーカー）を選ぶ */
  choose(pick) { this.sel.clear(); this.pick = pick; this.emit('select'); }
  /** 選んでいるクリップ（タイムラインの順） */
  get clips() { return this.s ? O.allClips(this.s).filter((c) => this.sel.has(c.id)) : []; }
  /** 設定パネルに出すクリップ。映像があれば映像を優先する */
  get main() { const l = this.clips; return l.find((c) => c.kind !== 'audio') || l[0] || null; }

  /** 別のシーケンスに移る */
  enter(id) {
    if (!seqOf(this.p, id) || this.p.cur === id) return;
    this.#gesture?.cancel();
    this.emit('leave');
    this.p.cur = id;
    this.sel.clear();
    this.pick = null;
    this.hist[this.at].snap = freeze(this.p, this.hist[this.at].snap); // 移動は履歴に数えない
    this.emit('seq');
    this.emit('change', { seq: true });
    this.emit('select');
    this.#save();
  }
  canNest(inner) { return !contains(this.p, inner, this.p.cur); }

  // ---- 保存 ----

  async save(force = false) {
    this.#save.cancel();
    if (!this.p || (this.saved && !force)) return true;
    const { p } = this, info = { thumb: (await this.thumb?.()) || null, duration: this.s ? lengthOf(this.s) / exact(this.s.fps) : 0 };
    try {
      await putProject(structuredClone(p), info);
      if (p === this.p) { this.saved = true; this.failed = false; }
      if (Date.now() - this.#backup > BACKUP || force) { this.#backup = Date.now(); await putVersion(p, info); }
      this.emit('saved');
      return true;
    } catch (e) { console.warn('保存できませんでした', e); this.failed = true; this.emit('saved'); this.emit('trouble', e); return false; }
  }
  async close() { await this.save(); for (const m of this.medias.values()) m.dispose(); this.medias.clear(); this.p = null; this.token = null; this.sel.clear(); }

  // ---- 好み ----

  pref(key, v) { prefs[key] = v; keepPrefs(); this.emit('prefs', key); }
}
