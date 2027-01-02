// ファイルを選ぶ・読み込む・保存する、に関わる小さな道具

import { btn, openDialog, toast } from './ui.js';
import { $, h } from './util.js';

export const MEDIA = 'video/*,image/*,audio/*,.mkv,.mts,.m2ts,.ts,.mov,.webm,.mp3,.m4a,.wav,.aac,.ogg,.opus,.flac,.cube,.ttf,.otf,.woff,.woff2';
/** ファイルを選ぶ画面を出す。やめたら空の配列 */
export function pickFiles(accept = MEDIA, multiple = true) {
  return new Promise((resolve) => {
    const input = $('#picker');
    input.value = '';
    // スマホでは、細かい拡張子を並べると写真の一覧が開かなくなるので、大まかな種類だけにする
    input.accept = accept === MEDIA && !matchMedia('(hover:hover)').matches ? 'video/*,image/*,audio/*' : accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

let waiting = 0;
/** 待ち時間の表示。返り値を呼ぶと消える。.text(文) で中身を変えられる。onstop を渡すと、少したってから「やめる」を出す */
export function loading(text, onstop = null) {
  const el = $('#loading'), p = el.querySelector('p');
  waiting++;
  p.textContent = text;
  const b = onstop && btn(null, 'やめる', () => { b.disabled = true; p.textContent = 'やめています…'; onstop(); });
  const id = setTimeout(() => { el.hidden = false; }, 180), id2 = b && setTimeout(() => el.append(b), 1500);
  const stop = () => { if (stop.done) return; stop.done = true; clearTimeout(id); clearTimeout(id2); b?.remove(); if (--waiting <= 0) { waiting = 0; el.hidden = true; } };
  stop.text = (t) => { if (!b?.disabled) p.textContent = t; };
  return stop;
}

/** ファイルを素材として読み込む。読めなかったものは理由をまとめて知らせる */
export async function importTo(A, files, { bin = null } = {}) {
  if (!files.length) return [];
  const quit = new AbortController(), stop = loading('読み込んでいます…', files.length > 1 ? () => quit.abort() : null), { ok, bad } = await A.store.importFiles(files, { bin, signal: quit.signal, onprogress: (i, n) => stop.text(n > 1 ? `読み込んでいます… ${Math.min(i + 1, n)}/${n}` : '読み込んでいます…') });
  stop();
  if (quit.signal.aborted) toast(ok.length ? `途中でやめました。先に読み込めた${ok.length}個は、素材に入っています。` : '読み込みをやめました。');
  for (const m of ok) if (m.note) toast(`「${m.name}」${m.note}`, { bad: true });
  if (bad.length === 1) toast(`「${bad[0].name}」${bad[0].text}`, { bad: true });
  if (bad.length > 1) { const d = openDialog([h('h2', null, `${bad.length}個のファイルを読み込めませんでした`), h('ul', { class: 'bad-list' }, bad.map((x) => h('li', null, h('b', null, x.name), x.text))), h('div', { class: 'dialog-row' }, btn(null, 'わかりました', () => d.close(), { class: 'go' }))], { title: '読み込めなかったファイル', className: 'small' }); }
  return ok;
}

/** 落とされたものからファイルを集める。フォルダーなら中まで見る */
export async function filesFrom(dt) {
  const roots = [...dt.items].map((x) => x.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.some((x) => x.isDirectory)) return [...dt.files];
  const out = [], walk = async (e) => {
    if (e.isFile) { const f = await new Promise((r) => e.file(r, () => r(null))); if (f && !f.name.startsWith('.')) out.push(f); return; }
    const rd = e.createReader();
    for (;;) { const l = await new Promise((r) => rd.readEntries(r, () => r([]))); if (!l.length) break; for (const x of l) await walk(x); }
  };
  for (const e of roots) await walk(e);
  return out;
}

/** ファイルとして保存する。お試しページでは、ページ側の保存のしくみを使う */
export async function saveFile(blob, name) {
  if (window.wanicutHost?.save) return window.wanicutHost.save(blob, name);
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
  return true;
}
/** ファイル名に使えない文字を置きかえる */
export const safeName = (s) => (s || '').replace(/[\\/:*?"<>|\n\r\t]/g, '_').trim().slice(0, 80) || 'ワニカット';
