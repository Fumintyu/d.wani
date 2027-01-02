// 始まりの所。最初の画面と編集画面を切りかえ、画面の大きさに合わせてPC用かスマホ用の画面を組み立てる。

import { catchFiles, packDialog, wire } from './actions.js';
import { App } from './app.js';
import { makeCmds } from './cmds.js';
import { Desk } from './desk.js';
import { filesFrom, importTo, loading } from './files.js';
import { Home } from './home.js';
import { Keys } from './keys.js';
import { Mobile } from './mobile.js';
import * as O from './ops.js';
import { EXT, unpackProject } from './pack.js';
import { keepForever } from './storage.js';
import { prefs } from './store.js';
import { ask, toast } from './ui.js';
import { $, h } from './util.js';

const root = $('#app'), homeEl = $('#home'), framed = !!window.wanicutHost || window !== window.top;
const A = new App(h('canvas', { class: 'stage-pic' })), { store, player } = A;
A.cmds = makeCmds(A);
A.keys = new Keys(A.cmds, { run: (id) => A.run(id), busy: (e) => root.hidden || !!document.querySelector('dialog[open]') || A.bin.owns(e) });
wire(A);

// 広い画面ではPC用、せまい画面ではスマホ用の並べ方にする。作品もできることも同じ
const start = new URLSearchParams(location.search), kind = start.get('ui') || prefs.ui || 'auto';
const shell = (kind === 'auto' ? innerWidth >= 900 && innerHeight >= 500 : kind === 'desk') ? new Desk(A) : new Mobile(A);
root.append(shell.el);
catchFiles(A, root);
let started = false;

// ---- 最初の画面との行き来 --------------------------------------------------

const isPack = (f) => f.name.toLowerCase().endsWith(EXT) || f.name === 'project.json' || /\.zip$/i.test(f.name);
const home = new Home(homeEl, {
  filesFrom,
  async pick(files) {
    if (!files.length) return;
    if (files.some(isPack)) { this.load(files); return; }
    await Promise.all([home.bite(), enter(() => store.create({}))]);
    const ok = await importTo(A, files);
    if (!ok.length) return;
    // 動画と写真は順番に、音だけの素材は頭から、タイムラインに並べる
    const pics = ok.filter((m) => m.kind !== 'audio'), sounds = ok.filter((m) => m.kind === 'audio'), a2 = pics.length ? O.tracksOf(A.s, 'a')[1]?.id : undefined;
    if (pics.length) A.put(pics.map((m) => ({ media: m.id })), { f: 0 });
    for (const m of sounds) A.put([{ media: m.id }], { f: 0, ta: a2, avoid: true });
    store.select([]); player.seek(0);
  },
  blank: (size) => enter(() => store.create({ w: size?.w, h: size?.h })).then(() => { if (size) A.s.fixed = size.id !== '16:9'; }),
  open: (id) => enter(() => store.open(id), id),
  async load(files) {
    const quit = new AbortController(), stop = loading('作品を読みこんでいます…', () => quit.abort()), pack = files.find((f) => f.name !== 'project.json' && isPack(f));
    try { const r = await unpackProject(pack || files, { signal: quit.signal, onprogress: (k) => stop.text(`作品を読みこんでいます… ${Math.round(k * 100)}%`) }); stop(); await this.open(r.id); if (r.lost) toast('素材の入っていない作品ファイルです。赤い素材を押して、元のファイルを選び直してください。', { ms: 9000 }); } catch (e) { stop(); if (e.name === 'AbortError') return; console.warn(e); toast(e.name === 'QuotaExceededError' ? '端末の空き容量が足りません。' : 'ワニカットの作品ファイルとして開けませんでした。', { bad: true }); }
  },
  pack: (p, info) => packDialog(A, p, info),
  pref: (k, v) => store.pref(k, v),
});

/** 同じ作品を2つのタブで開いていないか確かめる */
let unlock = null;
const lock = (id) => new Promise((resolve) => { if (!navigator.locks) { resolve(true); return; } navigator.locks.request('wanicut:' + id, { ifAvailable: true }, (l) => { if (!l) { resolve(false); return undefined; } resolve(true); return new Promise((free) => { unlock = free; }); }).catch(() => resolve(true)); });

/** 作品を用意して、編集画面に切りかえる */
async function enter(make, id = null) {
  if (id && !(await lock(id)) && !(await ask({ title: '別のタブで開いています', text: 'この作品は、ほかのタブやウィンドウで開いています。両方で編集すると、あとから保存したほうだけが残ります。', ok: 'それでも開く' }))) return;
  const stop = loading('準備しています…');
  const show = new Promise((resolve) => { const off = store.on('load', () => { off(); resolve(true); }); }), job = Promise.resolve().then(make);
  const ok = await Promise.race([show, job.catch((e) => { console.error(e); return false; })]);
  stop();
  if (ok === false) { toast('この作品を開けませんでした。', { bad: true }); home.refresh(); return; }
  homeEl.hidden = true; root.hidden = false;
  if (!started) { started = true; shell.start(); }
  shell.opened?.();
  if (!id) lock(store.p.id);
  if (history.state?.edit !== store.p.id) history[framed ? 'replaceState' : 'pushState']({ edit: store.p.id }, '', `#${store.p.id}`);
  player.seek(0);
  await job.catch(() => {});
}
async function leave() {
  if (root.hidden) return;
  player.pause();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  root.hidden = true; homeEl.hidden = false; document.title = 'ワニカット｜ブラウザで動画編集';
  await store.close();
  player.forget();
  unlock?.(); unlock = null;
  await home.refresh();
}
A.on('home', () => { if (framed || history.state?.edit !== store.p?.id) { history.replaceState(null, '', location.pathname + location.search); leave(); } else history.back(); });
addEventListener('popstate', () => { const id = history.state?.edit; if (!id) leave(); else if (store.p?.id !== id) leave().then(() => home.go.open(id)); });

// ---- 消えないようにする ----------------------------------------------------

store.on('trouble', (e) => {
  console.warn(e);
  if (store.told) return;
  store.told = true;
  toast(e?.name === 'QuotaExceededError' ? '端末の空き容量が足りないため、自動保存できません。このページを閉じると編集が消えるので、先に書き出してください。' : 'このブラウザでは自動保存が使えません。このページを閉じると編集が消えるので、先に書き出してください。', { bad: true, ms: 15000 });
});
document.addEventListener('visibilitychange', () => { if (document.hidden && store.p) store.save(); });
addEventListener('beforeunload', (e) => { if (A.busy || (store.p && (store.failed || !store.saved || [...store.medias.values()].some((m) => !m.saved && !m.unsaved)))) e.preventDefault(); });
store.on('saved', () => { if (store.saved && !store.kept) { store.kept = true; keepForever(); } });
if (!framed && !document.documentElement.dataset.dev) navigator.serviceWorker?.register('sw.js').catch(() => {});

window.__app = A;
const at = location.hash.slice(1);
if (start.has('new')) await home.go.blank();
else {
  homeEl.hidden = false;
  await home.refresh();
  // 編集中にページが新しくなったときは、同じ作品を開き直す
  const id = at || (await window.wanicutHost?.last);
  if (at) history.replaceState(null, '', location.pathname + location.search);
  if (id && root.hidden) await home.go.open(id);
}
export { A, prefs };
