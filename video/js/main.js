// 全体のまとめ役。画面の部品をつなぎ、ボタンやキーボードの操作を編集の命令に変える。

import { openExport } from './export-ui.js';
import { Home, nameOf } from './home.js';
import { icon } from './icons.js';
import { Background, MediaError, openMedia } from './media.js';
import { Panel, SAMPLE } from './panel.js';
import { Player } from './player.js';
import { TEXT_STYLES } from './presets.js';
import {
  addItem, createProject, duplicate, entryOf, find, layout, lenOf, moveClip, nearestGap, nearestRatio, newAudio, newClip, newColorClip,
  newMosaic, newPip, newText, removeById, repeatAudio, splitAt, toBack, toFront, trimEnd, trimStart, visibleAt, withDefaults, withFollowers,
} from './project.js';
import { Stage } from './stage.js';
import { getMedia, getProject, keepForever, mediaIds, putMedia, putProject } from './storage.js';
import { Store } from './store.js';
import { loadFont } from './text.js';
import { Timeline } from './timeline.js';
import { btn, iconBtn, openDialog, popMenu, toast } from './ui.js';
import { $, clamp, debounce, fmtTime, h, makeCanvas, uid } from './util.js';

const app = $('#app'), homeEl = $('#home');
const VISUAL = 'video/*,image/*', VISUAL_MORE = ',.mkv,.mts,.m2ts,.ts,.mov';
const SOUND = 'audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac';

const store = new Store();
const canvas = h('canvas', { class: 'view' });
const player = new Player(canvas, store);
let exporting = false;
const background = new Background(() => player.playing || exporting, (m) => { m.rev = (m.rev || 0) + 1; store.emit('media', m); });

// ---- ファイルを読み込む ----------------------------------------------------

/** ファイルを選ぶ画面を出す。やめたら空の配列 */
function pickFiles(accept, multiple = true) {
  return new Promise((resolve) => {
    const input = $('#picker');
    input.value = '';
    input.accept = accept + (accept === VISUAL && matchMedia('(hover:hover)').matches ? VISUAL_MORE : '');
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

let waiting = 0;
function loading(text) {
  const el = $('#loading');
  waiting++;
  el.lastElementChild.textContent = text;
  const id = setTimeout(() => { el.hidden = false; }, 150);
  return () => { clearTimeout(id); if (--waiting <= 0) { waiting = 0; el.hidden = true; } };
}

/** 選んだファイルを素材として読み込む。読めなかったものは理由をまとめて知らせる */
async function importFiles(files) {
  const got = [], bad = [];
  for (const [i, f] of files.entries()) {
    const stop = loading(files.length > 1 ? `読み込んでいます… ${i + 1}/${files.length}` : '読み込んでいます…');
    try {
      const m = await openMedia({ name: f.name, blob: f });
      store.media.set(m.id, m);
      background.add(m);
      saver.media(m);
      got.push(m);
      if (m.note) toast(`「${f.name}」${m.note}`, { bad: true });
    } catch (e) {
      if (!(e instanceof MediaError)) console.error(e);
      bad.push([f.name, e instanceof MediaError ? e.message : '読み込めませんでした。']);
    }
    stop();
  }
  if (bad.length === 1) toast(`「${bad[0][0]}」${bad[0][1]}`, { bad: true });
  if (bad.length > 1) {
    const d = openDialog([h('h2', null, `${bad.length}個のファイルを読み込めませんでした`),
      h('ul', { class: 'bad-list' }, bad.map(([name, why]) => h('li', null, h('b', null, name), why))),
      h('div', { class: 'dialog-row' }, h('button', { type: 'button', class: 'btn go', onclick: () => d.close() }, 'わかりました'))], { title: '読み込めなかったファイル', className: 'small' });
  }
  return got;
}

// ---- 自動保存 --------------------------------------------------------------

const saver = {
  copying: 0, warned: false,
  known: null, // 保存したことのあるプロジェクトのid。まだ何も入れていない新しいものは保存しない
  async media(m) {
    this.copying++;
    this.show('保存中…');
    try { await putMedia(m); m.saved = true; } catch (e) { console.warn('素材を保存できませんでした', e); this.fail(e); }
    this.copying--;
    this.later();
  },
  later: debounce(() => saver.save(), 700),
  async save() {
    const { p, lay } = store;
    if (!p || (this.known !== p.id && !(p.clips.length || p.items.length || p.audio.length))) return;
    try {
      await putProject(p, { thumb: cover(), duration: lay.duration });
      this.known = p.id;
      if (!this.copying && store.p === p) this.show(this.warned ? '' : '保存ずみ');
    } catch (e) { console.warn('保存できませんでした', e); this.fail(e); }
  },
  show(text) { $('#saved').textContent = text; },
  fail(e) {
    this.show('保存できません');
    if (this.warned) return;
    this.warned = true;
    toast(e?.name === 'QuotaExceededError'
      ? '端末の空き容量が足りないため、自動保存できません。このページを閉じると編集が消えるので、先に書き出してください。'
      : 'このブラウザでは自動保存が使えません。このページを閉じると編集が消えるので、先に書き出してください。', { bad: true, ms: 15000 });
  },
};

/** 一覧に出す小さな絵 */
function cover() {
  const w = 320, c = makeCanvas(w, 180), x = c.getContext('2d'), k = Math.min(w / canvas.width, 180 / canvas.height);
  x.fillStyle = '#0a110d';
  x.fillRect(0, 0, w, 180);
  x.drawImage(canvas, (w - canvas.width * k) / 2, (180 - canvas.height * k) / 2, canvas.width * k, canvas.height * k);
  return c.toDataURL('image/jpeg', 0.72);
}

// ---- 編集の命令 ------------------------------------------------------------

const frame = (t) => Math.round(t * store.p.fps) / store.p.fps;
const D = () => store.lay.duration;

/** 新しく重ねるものを置く時刻。終わりぎわでは、ちゃんと見えるように少し手前にする */
function startFor(len) {
  const d = D();
  return frame(d && player.time > d - 0.5 ? Math.max(0, d - len) : player.time);
}
/** 動画の終わりからはみ出さない長さ */
const fitLen = (start, len) => (D() ? clamp(D() - start, 0.5, len) : len);

/** いま線の下にある本編のクリップ */
const clipNow = () => visibleAt(store.lay, Math.min(player.time, D() - 0.5 / store.lay.fps)).clips.at(-1) || null;
/** 分けたり切ったりする相手。選んだものが線の下になければ、本編 */
function target() {
  const s = store.picked, t = player.time;
  if (s && !s.cut && s.entry && t > s.entry.start + 1e-6 && t < s.entry.end - 1e-6) return s.entry;
  return s && !s.cut && s.list !== 'clips' ? null : clipNow();
}
/** 本編の長さや並びを変える。いっしょに消えた文字があれば知らせる */
function editMain(fn, same) {
  const gone = store.edit((p) => withFollowers(p, () => fn(p), same));
  if (gone) toast(`その場面に重ねていた${gone}個もいっしょに消えました。`, { action: { text: '元に戻す', run: () => undo() } });
}
const undo = () => { if (store.canUndo) store.undo(); };
const redo = () => { if (store.canRedo) store.redo(); };

const actions = {
  /** 動画・写真を本編に加える。at は何番目に入れるか（省略時は最後） */
  async addClips(at = null, files = null) {
    files ??= await pickFiles(VISUAL);
    if (!files.length || !store.p) return;
    const all = await importFiles(files), shown = all.filter((m) => m.kind !== 'audio');
    if (!all.length || !store.p) return;
    const first = !store.p.clips.length;
    editMain((p) => {
      if (first && shown.length) { const r = nearestRatio(shown[0].w, shown[0].h); p.w = r.w; p.h = r.h; }
      p.clips.splice(at ?? p.clips.length, 0, ...shown.map((m) => newClip(m)));
      placeSounds(p, all.filter((m) => m.kind === 'audio'));
    });
    if (!shown.length) return;
    const e = store.lay.clips.find((c) => c.o.media === shown[0].id);
    if (first) { player.seek(0); timeline.fit(); } else { player.seek(e.start + e.xIn); store.select(e.o.id); }
  },

  addText() {
    const start = startFor(3), o = newText({ text: SAMPLE, ...TEXT_STYLES[0].s, start, out: fitLen(start, 3), y: 0.82 });
    store.edit((p) => addItem(p, o));
    store.select(o.id);
    panel.focusText();
  },

  /** いまの文字のすぐあとに、同じ見た目の文字を続ける */
  nextText() {
    const { o, entry } = store.picked, start = frame(D() ? Math.min(entry.end, Math.max(0, D() - 0.5)) : entry.end);
    const next = { ...structuredClone(o), id: uid(), text: '', start, in: 0, out: fitLen(start, lenOf(o)) };
    store.edit((p) => { addItem(p, next); });
    store.select(next.id);
    player.seek(start);
    panel.focusText();
  },

  addStamp(s) {
    const start = startFor(3), o = newText({ text: s, emoji: true, size: 24, line1w: 0, start, out: fitLen(start, 3) });
    store.edit((p) => addItem(p, o));
    panel.close();
    store.select(o.id);
  },

  async addPip(files = null) {
    files ??= await pickFiles(VISUAL);
    if (!files.length || !store.p) return;
    const ms = (await importFiles(files)).filter((m) => m.kind !== 'audio');
    if (!ms.length || !store.p) return;
    const start = startFor(4), tall = store.p.h > store.p.w;
    const list = ms.map((m, i) => newPip(m, { start, out: fitLen(start, m.kind === 'image' ? 4 : m.duration), x: (tall ? 0.68 : 0.76) - i * 0.04, y: (tall ? 0.24 : 0.28) + i * 0.04 }));
    store.edit((p) => { for (const o of list) addItem(p, o); });
    store.select(list.at(-1).id);
  },

  addMosaic() {
    const start = startFor(5), { w, h: t } = store.p, o = newMosaic({ start, out: fitLen(start, 5), w: w > t ? 0.18 : 0.34, h: w > t ? 0.32 : 0.19 });
    store.edit((p) => addItem(p, o));
    store.select(o.id);
  },

  async addAudio(files = null) {
    files ??= await pickFiles(SOUND);
    if (!files.length || !store.p) return;
    const ms = (await importFiles(files)).filter((m) => m.hasAudio || m.kind === 'audio');
    if (!ms.length || !store.p) return;
    let id;
    store.edit((p) => { id = placeSounds(p, ms); });
    store.select(id);
  },

  addColor() {
    const at = nearestGap(store.lay, player.time), o = newColorClip('#3f9a63');
    editMain((p) => p.clips.splice(at, 0, o));
    player.seek(entryOf(store.lay, o.id).start);
    store.select(o.id);
  },

  /** 何を重ねるか、小さな一覧から選ぶ */
  addOverlay() {
    popMenu(timeline.hintItem.firstChild, [
      { icon: 'text', text: '文字', run: () => this.addText() },
      { icon: 'smile', text: 'スタンプ', run: () => panel.showTool('stamps') },
      { icon: 'pip', text: '写真・動画', run: () => this.addPip() },
      { icon: 'mosaic', text: 'モザイク', run: () => this.addMosaic() },
    ]);
  },

  split() {
    const e = target(), t = player.time;
    let back = null;
    if (e) store.edit((p) => { back = splitAt(p, e.o.id, t); });
    if (!back) { toast(e ? 'クリップの端なので、ここでは分けられません。' : '分けたいところに、縦の線を合わせてください。'); return; }
    store.select(back);
    if (e.main) timeline.bite(t);
  },

  /** 線の位置より前を捨てる */
  cutBefore() {
    const e = target(), t = player.time;
    if (!e || t - e.start < 1 / store.p.fps - 1e-6) { toast('残したい場面の頭に、縦の線を合わせてください。'); return; }
    const cut = (p) => { const { o } = find(p, e.o.id), d = trimStart(o, t - e.start); if (!e.main) o.start = frame(o.start + d); };
    if (e.main) { editMain(cut); player.seek(entryOf(store.lay, e.o.id).start); } else store.edit(cut);
  },
  /** 線の位置より後ろを捨てる */
  cutAfter() {
    const e = target(), t = player.time;
    if (!e || e.end - t < 1 / store.p.fps - 1e-6 || t - e.start < 0.1) { toast('残したい場面の終わりに、縦の線を合わせてください。'); return; }
    const cut = (p) => trimEnd(find(p, e.o.id).o, t - e.end, Infinity);
    if (e.main) editMain(cut); else store.edit(cut);
  },

  remove(id = store.picked?.o.id) {
    const s = store.picked;
    if (!id) { toast('消したいものを、先に選んでください。'); return; }
    if (s?.cut && s.o.id === id) { editMain((p) => { find(p, id).o.trans = null; }); store.select(null); return; }
    const hit = find(store.p, id), at = entryOf(store.lay, id).start;
    if (hit.list === 'clips') { editMain((p) => removeById(p, id)); player.seek(Math.min(at, D())); } else store.edit((p) => removeById(p, id));
  },

  duplicate() {
    const s = store.picked;
    if (!s || s.cut) return;
    let id;
    const run = (p) => { id = duplicate(p, s.o.id); };
    if (s.list === 'clips') editMain(run); else store.edit(run);
    const e = entryOf(store.lay, id);
    if (s.list === 'clips') player.seek(e.start + e.xIn);
    store.select(id);
  },

  /** 本編の順番を1つ前・後ろへ */
  shift(d) {
    const s = store.picked, to = s.i + d;
    if (to < 0 || to >= store.p.clips.length) { toast(d < 0 ? 'いちばん前です。' : 'いちばん後ろです。'); return; }
    editMain((p) => moveClip(p, s.i, to));
    const e = entryOf(store.lay, s.o.id);
    player.seek(e.start + e.xIn);
  },

  /** 長さや飾りはそのままで、素材だけを入れかえる */
  async replace() {
    const { id } = store.picked.o, files = await pickFiles(VISUAL, false);
    if (!files.length || !store.p) return;
    const [m] = (await importFiles(files)).filter((x) => x.kind !== 'audio');
    if (!m || !find(store.p, id)) return;
    editMain((p) => {
      const { o } = find(p, id), len = lenOf(o);
      Object.assign(o, { media: m.id, kind: m.kind, in: 0, speed: m.kind === 'image' ? 1 : o.speed });
      o.out = m.kind === 'image' ? len : Math.min(m.duration, len * o.speed);
    }, id);
    store.emit('select');
  },

  /** 映像から音だけを切り離して、音の段に移す */
  detach() {
    const { o, entry } = store.picked, m = store.mediaOf(o.media);
    const snd = newAudio(m, { start: entry.start, in: o.in, out: o.out, speed: o.speed, pitch: o.pitch, vol: o.vol || 1, fadeIn: o.fadeIn, fadeOut: o.fadeOut, follow: true });
    store.edit((p) => { find(p, o.id).o.mute = true; addItem(p, snd, 'audio'); });
    store.select(snd.id);
    toast('音を切り離しました。元の映像の音は消してあります。');
  },

  repeat() {
    const { o, entry } = store.picked;
    if (entry.end >= D() - 0.05) { toast('もう動画の最後まで届いています。'); return; }
    store.edit((p) => repeatAudio(p, o.id));
  },

  layer(front) { const { id } = store.picked.o; store.edit((p) => (front ? toFront : toBack)(p, id)); },

  /** いまのクリップの設定を、ほかのクリップにも使う */
  spread(keys, name) {
    const { o } = store.picked, sound = keys.includes('vol');
    store.edit((p) => {
      for (const c of p.clips) if (c.media && (!sound || store.mediaOf(c.media)?.hasAudio)) for (const k of keys) c[k] = structuredClone(o[k]);
    });
    toast(`${name}を、すべてのクリップに使いました。`);
  },
  samePhotos() {
    const len = lenOf(store.picked.o);
    editMain((p) => { for (const o of p.clips) if (o.kind === 'image') o.out = o.in + len; });
    toast('すべての写真を、同じ長さにしました。');
  },
  sameCuts() {
    const { trans } = store.picked.o;
    editMain((p) => { for (const o of p.clips.slice(0, -1)) o.trans = structuredClone(trans); });
    toast(trans ? 'すべてのつなぎ目に使いました。' : 'すべてのつなぎ目の切り替えをなくしました。');
  },
  sameTexts() {
    const { o } = store.picked, keys = [...Object.keys(TEXT_STYLES[0].s), 'size', 'align'];
    store.edit((p) => { for (const t of p.items) if (t.kind === 'text' && !t.emoji) for (const k of keys) t[k] = o[k]; });
    toast('ほかの文字も同じ見た目にしました。');
  },

  /** つなぎ目を押したとき。スマホでは、そのまま選ぶ画面を出す */
  editCut() { if (!panel.wide) panel.show('trans'); },
  editText(id) { player.pause(); store.select(id); panel.focusText(); },

  menu(anchor) {
    const s = store.picked;
    popMenu(anchor, [
      s.o.kind !== 'text' && s.o.kind !== 'mosaic' && { icon: 'split', text: 'いまの位置で分ける', run: () => this.split() },
      { icon: 'copy', text: '複製', run: () => this.duplicate() },
      { icon: 'trash', text: '消す', danger: true, run: () => this.remove() },
    ].filter(Boolean));
  },

  export() {
    if (!D()) { toast('先に、動画や写真を追加してください。'); return; }
    openExport({ store, player, onBusy: (on) => { exporting = on; } });
  },
};

/** 音声を、いまの位置から順につなげて置く。最初に置いたもののidを返す */
function placeSounds(p, ms) {
  let at = D() && player.time > D() - 0.5 ? 0 : frame(player.time), id = null;
  const voices = p.clips.some((o) => !o.mute && store.mediaOf(o.media)?.hasAudio);
  for (const m of ms) {
    const music = m.duration > 20; // 長いものは音楽とみなし、声のじゃまをしない大きさにする
    const o = newAudio(m, { start: at, vol: music && voices ? 0.4 : 1, fadeOut: music ? 1.5 : 0 });
    addItem(p, o, 'audio');
    id ??= o.id;
    at = frame(at + m.duration);
  }
  return id;
}

// ---- 画面の部品 ------------------------------------------------------------

const stage = new Stage($('#stage'), canvas, store, player, actions);
const panel = new Panel($('#panel'), store, player, actions);
const timeline = new Timeline($('#timeline'), store, player, actions);

$('#rail').append(...[
  ['film', '動画・写真', () => actions.addClips()],
  ['text', '文字', () => actions.addText()],
  ['smile', 'スタンプ', () => panel.showTool('stamps')],
  ['music', '音楽', () => actions.addAudio()],
  ['pip', '重ねる', () => actions.addPip()],
  ['mosaic', 'モザイク', () => actions.addMosaic()],
  ['card', '無地', () => actions.addColor()],
  ['ratio', '画面の形', () => panel.showTool('project')],
].map(([ic, name, run]) => btn(ic, name, run, { class: 'tab' })));

const ui = {
  undo: iconBtn('undo', '元に戻す（Ctrl+Z）', undo),
  redo: iconBtn('redo', 'やり直す（Ctrl+Y）', redo),
  play: iconBtn('play', '再生（スペース）', () => player.toggle(), { class: 'play' }),
  time: h('p', { class: 'time' }, h('b', null), h('span', null)),
  full: iconBtn('full', '大きく表示', () => showFull(!app.classList.contains('full'))),
};
$('#head').append(
  iconBtn('back', '一覧に戻る', () => leave()),
  h('div', { class: 'title' },
    h('input', { id: 'name', class: 'name', type: 'text', maxlength: 60, placeholder: '名前のない動画', 'aria-label': '動画の名前', autocomplete: 'off' }),
    h('span', { id: 'saved', class: 'saved', role: 'status' })),
  ui.undo, ui.redo,
  btn('save', '書き出す', () => actions.export(), { class: 'go' }));
$('#transport').append(
  h('div', { class: 'edit' },
    btn('split', '分ける', () => actions.split(), { class: 'quiet', title: 'いまの位置で分ける（S）' }),
    btn('cutL', '前を捨てる', () => actions.cutBefore(), { class: 'quiet wide-only', title: 'いまの位置より前を捨てる（Q）' }),
    btn('cutR', '後ろを捨てる', () => actions.cutAfter(), { class: 'quiet wide-only', title: 'いまの位置より後ろを捨てる（W）' }),
    btn('trash', '消す', () => actions.remove(), { class: 'quiet wide-only', title: '選んだものを消す（Delete）' })),
  ui.time,
  h('div', { class: 'plays' }, iconBtn('home', '最初に戻る', () => player.seek(0), { class: 'wide-only' }), ui.play),
  h('div', { class: 'zooms' },
    iconBtn('minus', 'タイムラインを縮める', () => timeline.zoom(1 / 1.5), { class: 'wide-only' }),
    btn(null, '全体', () => timeline.fit(480), { class: 'quiet wide-only', title: '全体を表示' }),
    iconBtn('plus', 'タイムラインを広げる', () => timeline.zoom(1.5), { class: 'wide-only' }), ui.full));

const nameBox = $('#name');
nameBox.addEventListener('input', () => { store.p.name = nameBox.value.trim(); document.title = titleOf(store.p); saver.later(); });
nameBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameBox.blur(); });

function showTime() {
  ui.time.firstChild.textContent = fmtTime(Math.min(player.time, D()), 1);
  ui.time.lastChild.textContent = ` / ${fmtTime(D(), 1)}`;
}
player.on('time', showTime);
player.on('state', () => {
  ui.play.innerHTML = icon(player.playing ? 'pause' : 'play');
  ui.play.setAttribute('aria-label', player.playing ? '一時停止（スペース）' : '再生（スペース）');
  app.classList.toggle('playing', player.playing);
});

const needFonts = debounce(() => {
  for (const o of store.p?.items || []) if (o.kind === 'text') loadFont(o).then((fresh) => { if (fresh) { player.redraw(); stage.refresh(); } });
}, 150);
store.on('change', () => {
  ui.undo.disabled = !store.canUndo;
  ui.redo.disabled = !store.canRedo;
  showTime();
  needFonts();
  saver.later();
});

// 選択をやめたとき、文字が空のままなら消す
let chosen = null;
store.on('select', ({ swapped } = {}) => {
  const id = chosen;
  chosen = store.sel;
  const o = !swapped && id && id !== chosen && store.p && find(store.p, id)?.o;
  if (o?.kind === 'text' && !o.text.trim()) store.edit((p) => removeById(p, id));
});

// ---- 大きく表示 ----

function showFull(on) {
  app.classList.toggle('full', on);
  ui.full.setAttribute('aria-label', on ? '編集に戻る' : '大きく表示');
  ui.full.innerHTML = icon(on ? 'close' : 'full');
  if (on) store.select(null);
}

// ---- 画面の広さに合わせる ----

const roomy = matchMedia('(min-width: 900px) and (min-height: 520px)');
const typingNow = () => !!document.activeElement?.matches('textarea, input[type=text]');
function arrange() {
  // タブレットでキーボードが出て画面が低くなっても、入力中は並びを変えない
  if (typingNow() && app.classList.contains('wide')) { document.activeElement.addEventListener('blur', () => setTimeout(arrange, 300), { once: true }); return; }
  app.classList.toggle('wide', roomy.matches);
  panel.wide = roomy.matches;
  timeline.setCenter(!roomy.matches);
  stage.fit(true);
}
roomy.addEventListener('change', arrange);
arrange();

// スマホのキーボードが出ている間は、残った高さにおさめる
const vv = window.visualViewport;
if (vv) {
  let tallest = vv.height;
  const fit = () => {
    if (Math.abs(vv.scale - 1) > 0.02) return;
    const typing = typingNow() && !!document.activeElement.closest('.sheet');
    if (!typing) tallest = Math.max(vv.height, window.innerHeight);
    document.documentElement.style.setProperty('--vh', vv.height + 'px');
    document.documentElement.style.setProperty('--vt', vv.offsetTop + 'px');
    app.classList.toggle('typing', typing && vv.height < tallest - 120);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  document.addEventListener('focusout', () => setTimeout(fit, 60));
  fit();
}

// ---- キーボード ----

// スペースキーは基本「再生・停止」。Tabキーでボタンを選びながら操作している人だけ、ボタンを押す役目にする
let tabbing = false;
addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbing = true; }, true);
addEventListener('pointerdown', () => { tabbing = false; }, true);

addEventListener('keydown', (e) => {
  if (app.hidden || $('dialog[open]') || e.isComposing) return;
  const el = e.target, typing = el.matches?.('textarea, input:not([type=range]):not([type=checkbox]):not([type=color]), select');
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), step = 1 / store.p.fps;
  if (typing) { if (k === 'escape') el.blur(); return; }
  const run = (fn) => { e.preventDefault(); fn(); };
  if (mod) {
    if (k === 'z') run(e.shiftKey ? redo : undo);
    else if (k === 'y') run(redo);
    else if (k === 'd') run(() => actions.duplicate());
    else if (k === 'b') run(() => actions.split());
    else if (k === 's') run(() => saver.save());
    return;
  }
  if (e.altKey) return;
  if (k === ' ') {
    if (tabbing && el.matches?.('button, a, summary, [role=button]')) return;
    run(() => { document.activeElement?.blur(); if (!e.repeat) player.toggle(); });
    return;
  }
  const slide = el.matches?.('input[type=range]');
  if (k === 'arrowleft' || k === 'arrowright') {
    if (slide) return;
    const d = (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : step);
    run(() => player.seek(frame(player.time + d)));
  } else if (k === 'home') run(() => player.seek(0));
  else if (k === 'end') run(() => player.seek(D()));
  else if (k === 's') run(() => actions.split());
  else if (k === 'q') run(() => actions.cutBefore());
  else if (k === 'w') run(() => actions.cutAfter());
  else if (k === 't') run(() => actions.addText());
  else if (k === 'delete' || k === 'backspace') run(() => actions.remove());
  else if (k === '+' || k === ';' || k === '=') run(() => timeline.zoom(1.5));
  else if (k === '-') run(() => timeline.zoom(1 / 1.5));
  else if (k === 'f') run(() => showFull(!app.classList.contains('full')));
  else if (k === 'escape') run(() => { if (app.classList.contains('full')) showFull(false); else if (panel.open && !panel.wide) panel.close(); else store.select(null); });
});

// ---- ファイルを放りこむ ----

let depth = 0;
const hasFiles = (e) => e.dataTransfer?.types?.includes('Files');
app.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; app.classList.add('dropping'); } });
app.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; app.classList.remove('dropping'); } });
app.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
app.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  app.classList.remove('dropping');
  const files = [...e.dataTransfer.files], sound = files.every((f) => f.type.startsWith('audio/'));
  if (sound) actions.addAudio(files); else actions.addClips(null, files);
});

// ---- ホームと編集画面の行き来 ----------------------------------------------

const titleOf = (p) => `${nameOf(p)}｜ワニカット`;

function showEditor() {
  homeEl.hidden = true;
  app.hidden = false;
  nameBox.value = store.p.name;
  document.title = titleOf(store.p);
  arrange();
  requestAnimationFrame(() => { timeline.measure(true); timeline.fit(); });
  hintOnce();
}

/** 初めて編集画面を開いたときだけ、気づきにくい操作を教える */
function hintOnce() {
  try {
    if (localStorage.getItem('wanicut-hint')) return;
    localStorage.setItem('wanicut-hint', '1');
  } catch { return; }
  toast(roomy.matches ? 'クリップの端をつまむと長さ、真ん中をつかむと順番を変えられます。' : '下の帯は、2本指で広げられます。長押しすると、順番を入れ替えられます。', { ms: 9000 });
}

// ほかのページの中に埋めこまれているとき。外側の「戻る」とまざらないよう、履歴を増やさない
const framed = window.self !== window.top;

function begin(p) {
  saver.warned = false;
  saver.show('');
  store.load(p);
  showEditor();
  if (history.state?.edit !== p.id) history[framed ? 'replaceState' : 'pushState']({ edit: p.id }, '', `#${p.id}`);
}

const home = new Home(homeEl, {
  async pick(files = null) {
    files ??= await pickFiles(VISUAL);
    if (!files.length) return;
    keepForever();
    const all = await importFiles(files);
    if (!all.length) return;
    await home.bite();
    const shown = all.filter((m) => m.kind !== 'audio'), r = shown.length ? nearestRatio(shown[0].w, shown[0].h) : { w: 1920, h: 1080 };
    const p = createProject(r.w, r.h);
    p.clips.push(...shown.map((m) => newClip(m)));
    store.p = p;
    store.lay = layout(p);
    placeSounds(p, all.filter((m) => m.kind === 'audio'));
    begin(p);
  },
  blank() {
    const p = createProject(), o = newColorClip('#3f9a63');
    p.clips.push(o);
    begin(p);
    store.select(o.id);
  },
  open,
});

let opening = 0; // 開いている途中で「戻る」を押されたら、取りやめる
async function open(id) {
  const turn = ++opening;
  await closeEditor();
  let rec = null;
  try { rec = await getProject(id); } catch (e) { console.warn(e); }
  if (!rec) { history.replaceState(null, '', location.pathname + location.search); await showHome(); toast('保存された動画が見つかりませんでした。', { bad: true }); return; }
  const stop = loading('開いています…'), p = withDefaults(rec.p), got = [], lost = [];
  for (const mid of mediaIds(p)) {
    if (turn !== opening) break;
    try {
      const f = await getMedia(mid);
      if (!f) throw new Error('見つかりません');
      const m = await openMedia({ id: mid, name: f.name, blob: f.blob });
      m.saved = true;
      got.push(m);
    } catch (e) { console.warn('素材を開けませんでした', mid, e); lost.push(mid); }
  }
  stop();
  if (turn !== opening) { for (const m of got) m.dispose(); return; }
  for (const m of got) { store.media.set(m.id, m); background.add(m); }
  saver.known = id;
  begin(p);
  if (lost.length) toast(`素材が${lost.length}個見つかりませんでした。その部分は「差しかえ」で入れ直せます。`, { bad: true });
}

/** 編集中のものを保存して、片づける */
async function closeEditor() {
  if (!store.p) return;
  player.pause();
  saver.later.cancel();
  if (!app.hidden) await saver.save();
  panel.close();
  store.select(null);
  store.p = store.lay = null;
  player.reset();
  for (const m of store.media.values()) if (m.saved || saver.warned) m.dispose();
  store.media.clear();
}

async function showHome() {
  opening++;
  await closeEditor();
  showFull(false);
  app.hidden = true;
  homeEl.hidden = false;
  document.title = 'ワニカット｜ブラウザで動画編集';
  await home.refresh();
}

function leave() {
  if (saver.copying) { toast('素材を保存しています。終わるまで、少しだけ待ってください。'); return; }
  if (history.state?.edit && !framed) history.back(); else { history.replaceState(null, '', location.pathname + location.search); showHome(); }
}

addEventListener('popstate', () => {
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  const id = location.hash.slice(1);
  if (!id) showHome(); else if (store.p?.id !== id) open(id);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !store.p) return;
  player.pause();
  saver.later.cancel();
  saver.save();
});
addEventListener('beforeunload', (e) => { if (exporting || saver.copying || (store.p && saver.warned)) e.preventDefault(); });

const at = location.hash.slice(1);
if (at) { history.replaceState({ edit: at }, '', location.href); open(at); } else showHome();

// 一度開けば、電波がなくても使えるようにする
if (!framed) navigator.serviceWorker?.register('sw.js').catch(() => {});

// 動作確認のときに、画面の外から中身をのぞけるようにしておく
window.wanicut = { store, player, timeline, panel, stage, actions, saver };
