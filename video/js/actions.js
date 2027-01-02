// メニューやボタンの合図を、小窓や処理につなぐ。PC用とスマホ用の画面で同じものを使う。

import { adoptDialog } from './adopt.js';
import { attrsDialog, gainDialog, helpDialog, keepDialog, keysDialog, markDialog, newSeqDialog, palette, prefsDialog, renameProject, showText, speedDialog, versionsDialog } from './dialogs.js';
import { openExport, openStill } from './export-ui.js';
import { filesFrom, importTo, loading, pickFiles, safeName, saveFile } from './files.js';
import { copyChapters } from './lists.js';
import { normalize } from './mixer.js';
import * as O from './ops.js';
import { EXT, packProject } from './pack.js';
import { recordScreen, recordVoice } from './rec.js';
import { getMedia, mediaIds } from './storage.js';
import { exact } from './time.js';
import { btn, heading, openDialog, toast } from './ui.js';
import { clamp, fmtBytes, h } from './util.js';
import { toXml } from './xml.js';
import { runAuto } from './auto.js';
import { makeCams } from './cams.js';

const FONT = '.ttf,.otf,.woff,.woff2', SUBS = /\.(srt|vtt|sbv|ass|ssa)$/i;
/** 失敗したら、わけを短く知らせる */
const tell = (text) => (e) => { console.warn(e); toast(e?.name === 'MediaError' || e?.constructor?.name === 'MediaError' ? e.message : text, { bad: true }); };

export function wire(A) {
  const { store } = A, on = (k, fn) => A.on(k, fn);
  on('import', (o) => pickFiles().then((f) => addFiles(A, f, o || {})).then((l) => l && A.emit('imported', l)));
  on('export', (o) => openExport(A, o)); on('still', () => openStill(A));
  on('versions', () => versionsDialog(A)); on('pack', () => packDialog(A)); on('adopt', () => adoptDialog(A)); on('xml', () => xmlDialog(A));
  on('capsin', () => A.caps?.load()); on('capsout', () => { A.emit('open', 'caps'); A.caps?.save('srt'); });
  on('rename', () => renameProject(A)); on('attrs', () => attrsDialog(A)); on('palette', () => palette(A)); on('keys', () => keysDialog(A));
  on('speed', () => speedDialog(A)); on('gain', () => gainDialog(A)); on('normalize', (o) => normalize(A, o));
  on('replace', () => replaceMedia(A)); on('relink', (id) => relink(A, id)); on('reveal', (id) => A.bin?.reveal(id));
  on('newseq', () => newSeqDialog(A)); on('seqset', () => { store.select([]); A.emit('open', 'props'); });
  on('mark', (id) => markDialog(A, id)); on('chapters', () => copyChapters(A)); on('showtext', showText);
  on('rec', () => { A.player.pause(); recordVoice(A); }); on('cam', () => { A.player.pause(); recordScreen(A); });
  on('auto', (kind, o) => runAuto(A, kind, o)); on('full', () => A.pm?.full()); on('prefs', (page) => prefsDialog(A, page)); on('help', (page) => helpDialog(A, page));
  on('multicam', () => makeCams(A));
  on('keepfx', (o) => keepDialog(A, o));
  on('lutfile', (cb) => pickFiles('.cube', false).then(([f]) => f && store.addLut(f).then((id) => { toast(`「${f.name}」を読み込みました。`); cb?.(id); })).catch(tell('LUTファイルを読み込めませんでした。')));
  on('fontfile', (cb) => pickFiles(FONT, false).then(([f]) => f && store.addFont(f).then((id) => { toast(`書体「${f.name}」を読み込みました。`); cb?.(id); })).catch(tell('書体ファイルを読み込めませんでした。')));
}

/** ファイルを素材に加える。字幕ファイルは字幕として読み込む */
export async function addFiles(A, files, o = {}) {
  const subs = files.filter((f) => SUBS.test(f.name)), rest = files.filter((f) => !SUBS.test(f.name));
  for (const f of subs) await A.caps?.load(f);
  return rest.length ? importTo(A, rest, o) : [];
}

// ---- 素材の入れかえ・選び直し ----------------------------------------------

/** 選んでいるクリップの素材を、別のファイルに入れかえる。位置・大きさ・エフェクトはそのまま */
export async function replaceMedia(A, media = null) {
  const c0 = A.store.main;
  if (!c0?.media) { toast('入れかえたい動画か写真を選んでください。'); return; }
  let m = media && A.store.media(media);
  if (!m) { const [f] = await pickFiles(c0.kind === 'audio' ? 'audio/*,video/*' : 'video/*,image/*', false); if (!f) return; [m] = await importTo(A, [f]); if (!m) return; }
  const ids = A.store.clips.filter((c) => c.media === c0.media).map((c) => c.id), sound = c0.kind === 'audio';
  if (sound ? !m.hasAudio : m.kind === 'audio') { toast(sound ? 'この素材には音が入っていません。' : '音だけの素材とは入れかえられません。', { bad: true }); return; }
  A.edit('素材の入れかえ', (q) => {
    const fps = exact(q.fps);
    for (const id of new Set(ids.flatMap((x) => O.withLinked(q, [x])))) {
      const hit = O.find(q, id);
      if (!hit || hit.c.media !== c0.media) continue;
      const { c, t } = hit;
      if (c.kind === 'audio' && !m.hasAudio) { if (!sound) t.clips.splice(t.clips.indexOf(c), 1); continue; }
      const old = A.store.media(c0.media)?.name?.replace(/\.[^.]+$/, '');
      if (!c.name || c.name === old || c.name === A.store.media(c0.media)?.name) c.name = m.name.replace(/\.[^.]+$/, '');
      c.media = m.id; for (const e of c.fx || []) delete e.d; // 手ぶれの調べは、この動画には合わない
      if (c.kind !== 'audio') {
        if (m.kind === 'image' && c.kind === 'video') { c.kind = 'image'; for (const k of ['in', 'speed', 'rev', 'ramp']) delete c[k]; } else if (m.kind === 'video' && c.kind === 'image') Object.assign(c, { kind: 'video', in: 0, speed: 1, rev: false, ramp: null });
      }
      if (c.kind === 'image') continue;
      // 新しい素材のほうが短ければ、使う場所を前にずらし、それでも足りなければ短くする
      const need = (c.n / fps) * c.speed;
      if (need > m.duration) c.n = Math.max(1, Math.floor((m.duration / c.speed) * fps));
      const span = (c.n / fps) * c.speed;
      c.in = c.rev ? clamp(c.in, span, m.duration) : clamp(c.in, 0, Math.max(0, m.duration - span));
      if (c.ramp) c.ramp = null;
    }
  });
  toast(`「${m.name}」に入れかえました。`);
}

/** 見つからない素材を選び直す。まとめて選べば、名前の合うものをつなぐ */
export async function relink(A, id) {
  const { store } = A, a = store.assetOf(id), files = await pickFiles(undefined, true);
  if (!files.length) return;
  const stop = loading('つないでいます…'), same = (n) => files.find((f) => f.name.toLowerCase() === n?.toLowerCase());
  let n = 0;
  try {
    const first = same(a?.file) || same(a?.name) || (files.length === 1 ? files[0] : null);
    if (first) { await store.relink(id, first); n++; } else toast(`「${a?.file || a?.name}」と同じ名前のファイルがありませんでした。`, { bad: true });
    for (const x of store.p.assets) if (x.media !== id && store.missing.has(x.media)) { const f = same(x.file) || same(x.name); if (f) { await store.relink(x.media, f).then(() => n++, () => {}); } }
  } catch (e) { tell('このファイルは開けませんでした。')(e); } finally { stop(); }
  if (n) { A.player.redraw(); toast(n > 1 ? `${n}個の素材をつなぎ直しました。` : '素材をつなぎ直しました。'); }
}

// ---- 作品をファイルに ------------------------------------------------------

export async function packDialog(A, p = null, info = null) {
  await A.store.save?.();
  p ||= A.p; info ||= { thumb: (await A.store.thumb?.()) || null, duration: 0 };
  const ids = mediaIds(p), sizes = await Promise.all(ids.map((id) => getMedia(id).then((r) => r?.blob.size || 0, () => 0))), all = sizes.reduce((a, b) => a + b, 0), lost = sizes.filter((x) => !x).length, stopper = new AbortController();
  const body = h('div', { class: 'dialog-b' }), d = openDialog([heading('作品をファイルに書き出す', () => d), body], { title: '作品をファイルに書き出す', className: 'small', onclose: () => stopper.abort() });
  const go = async (withMedia) => {
    const bar = h('i', null), num = h('b', null, '0%');
    body.replaceChildren(h('p', { class: 'note' }, 'まとめています…'), h('div', { class: 'ex-bar' }, bar), h('p', { class: 'ex-num' }, num), h('div', { class: 'dialog-row' }, btn(null, '中止する', () => d.close())));
    try {
      const blob = await packProject(p, { ...info, withMedia, signal: stopper.signal, onprogress: (k) => { bar.style.width = k * 100 + '%'; num.textContent = Math.floor(k * 100) + '%'; } });
      const save = async () => { if ((await saveFile(blob, `${safeName(p.name || '名前のない作品')}${EXT}`)) !== false) toast('作品をファイルに書き出しました。'); };
      body.replaceChildren(h('p', null, `できました（${fmtBytes(blob.size)}）。最初の画面の「ファイル」から開くと、別のパソコンでも続きを編集できます。`), h('div', { class: 'dialog-row' }, btn('save', 'ファイルを保存', save, { class: 'go' })));
      if (!window.wanicutHost) save();
    } catch (e) { if (e.name === 'AbortError') return; console.warn(e); body.replaceChildren(h('p', null, 'まとめている途中で問題が起きました。空き容量を確かめて、もう一度試してください。')); }
  };
  body.replaceChildren(h('p', null, '編集の内容を、1つのファイルにまとめます。控えとして残したり、ほかのパソコンで続きを編集したりできます。'), lost ? h('p', { class: 'note bad' }, `見つからない素材が${lost}個あります。それは入りません。`) : '',
    h('div', { class: 'picks' }, h('button', { type: 'button', class: 'pickb', onclick: () => go(true) }, h('b', null, '素材も入れる（おすすめ）'), h('small', null, `およそ ${fmtBytes(all + 50000)}`)), h('button', { type: 'button', class: 'pickb', onclick: () => go(false) }, h('b', null, '編集の内容だけ'), h('small', null, '小さいファイル。開いた先で、同じ素材を選び直す必要があります'))));
}

function xmlDialog(A) {
  const r = toXml(A), go = async () => { if ((await saveFile(new Blob([r.text], { type: 'application/xml' }), `${safeName(A.p.name)}.xml`)) !== false) { d.close(); toast('XMLを書き出しました。'); } };
  const d = openDialog([heading('ほかの編集ソフト用のXML', () => d), h('p', null, 'Premiere Pro や DaVinci Resolve の「読み込み」で開けるファイルを作ります。クリップの並び・長さ・速さ・音量・大きさ・位置・クロスディゾルブ・マーカーが引きつがれます。'),
    h('p', { class: 'note' }, `開くと素材の場所を聞かれます。このアプリに読み込んだのと同じファイル（${r.files.length}個）を選んでください。`), r.skipped.length > 0 && h('div', { class: 'warn' }, h('p', null, '引きつげないもの：'), h('ul', null, r.skipped.map((x) => h('li', null, x)))),
    h('div', { class: 'dialog-row' }, btn(null, 'やめる', () => d.close()), btn('save', 'XMLを保存', go, { class: 'go', autofocus: true }))], { title: 'ほかの編集ソフト用のXML', className: 'small' });
}

// ---- パソコンからのファイルの放りこみ --------------------------------------

/** 画面のどこに落としたかで、素材に入れるだけか、タイムラインに置くかを決める */
export function catchFiles(A, root) {
  const hint = h('div', { class: 'dropper', hidden: true }, h('p', null, 'ここに放りこむ')), has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  root.append(hint);
  let depth = 0;
  const zone = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); for (const [id, x, text] of [['tl', A.tl?.el, 'ここに置く'], ['pm', A.pm?.view, '再生位置に重ねる'], ['bin', A.bin?.el, 'このフォルダーに入れる']]) if (x?.contains(el)) return { id, x, text }; return { id: 'bin', x: root, text: '素材に入れる' }; };
  const show = (e) => { const z = zone(e), r = z.x.getBoundingClientRect(), q = root.getBoundingClientRect(); hint.hidden = false; hint.firstChild.textContent = z.text; Object.assign(hint.style, { left: r.left - q.left + 'px', top: r.top - q.top + 'px', width: r.width + 'px', height: r.height + 'px' }); };
  const off = () => { depth = 0; hint.hidden = true; };
  root.addEventListener('dragenter', (e) => { if (has(e)) { depth++; e.preventDefault(); } });
  root.addEventListener('dragleave', (e) => { if (has(e) && --depth <= 0) off(); });
  root.addEventListener('dragover', (e) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; hint.hidden = true; show(e); });
  root.addEventListener('drop', async (e) => {
    if (!has(e)) return;
    e.preventDefault();
    hint.hidden = true;
    const z = zone(e), at = { clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey };
    off();
    const ok = await addFiles(A, await filesFrom(e.dataTransfer), { bin: z.id === 'bin' ? A.bin?.folder ?? null : null });
    if (!ok?.length || z.id === 'bin') return;
    const item = { kind: 'media', items: ok.map((m) => ({ media: m.id })), name: ok[0].name }, t = A.targets.find((q) => q.el === (z.id === 'tl' ? A.tl.body : A.pm.view));
    if (z.id === 'tl' && t && A.tl.body.contains(document.elementFromPoint(at.clientX, at.clientY))) { t.over(at, item); t.leave?.(); t.drop(at, item); } else if (z.id === 'pm') A.put(item.items, { avoid: true, seek: false }); else A.put(item.items, { mode: 'end' });
  });
}
