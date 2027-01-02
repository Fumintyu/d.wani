// ほかの作品のシーケンスや素材を、いまの作品に写して使う。

import { icon } from './icons.js';
import { lengthOf } from './model.js';
import { listProjects } from './storage.js';
import { exact } from './time.js';
import { btn, check, heading, matches, openDialog, search, toast } from './ui.js';
import { fmtTime, h } from './util.js';

const nameOf = (p) => p.name || '名前のない作品';

export async function adoptDialog(A) {
  const all = (await listProjects().catch(() => [])).filter((r) => r.p.id !== A.p.id);
  if (!all.length) { toast('ほかの作品がまだありません。別のパソコンの作品は、最初の画面で「ファイル」から開いておくと、ここに出ます。'); return; }
  const box = h('div', { class: 'dialog-b' }), d = openDialog([heading('ほかの作品から取り込む', () => d), box], { title: 'ほかの作品から取り込む' });

  // 1. 作品を選ぶ
  const list = (q = '') => {
    const cards = h('div', { class: 'vers' }), show = () => { const l = all.filter((r) => matches(q, nameOf(r.p))); cards.replaceChildren(...l.map((r) => h('button', { type: 'button', class: 'ver', onclick: () => look(r) }, h('span', { class: 'ver-p' }, r.thumb ? h('img', { src: r.thumb, alt: '' }) : h('span', { html: icon('film') })), h('b', null, nameOf(r.p)), h('small', null, fmtTime(r.duration || 0, 0))))); if (!l.length) cards.append(h('p', { class: 'note' }, '見つかりませんでした。')); };
    show();
    box.replaceChildren(h('p', { class: 'note' }, 'どの作品から取り込みますか？　元の作品は変わりません。'), ...(all.length > 6 ? [search('作品をさがす', (v) => { q = v; show(); })] : []), cards);
  };

  // 2. 取り込むものを選ぶ
  const look = async (r) => {
    box.replaceChildren(h('p', { class: 'note' }, '作品を調べています…'));
    const from = await A.store.peek(r.p.id).catch((e) => { console.warn(e); return null; });
    if (!d.open) return;
    if (!from) { toast('この作品を開けませんでした。', { bad: true }); list(); return; }
    const seqs = from.seqs.filter((s) => lengthOf(s)), on = new Set(seqs.map((s) => s.id));
    let media = true, busy = false;
    const go = btn('plus', '取り込む', async () => {
      if (busy) return;
      busy = true; go.disabled = true;
      const made = await A.store.adopt(from, { ids: [...on], all: media });
      d.close();
      if (!made) return;
      const some = [made.seqs.length && `シーケンス${made.seqs.length}個`, made.assets && `素材${made.assets}個`].filter(Boolean);
      toast(some.length ? `「${nameOf(from)}」から、${some.join('と')}を取り込みました。` : '新しく増えるものはありませんでした。', { action: { text: '見る', run: () => { A.emit('open', 'bin'); A.bin?.go(made.bin); } } });
    }, { class: 'go' }), sync = () => { go.disabled = busy || (!on.size && !(media && from.assets.length)); };
    box.replaceChildren(h('p', { class: 'note' }, `「${nameOf(from)}」から取り込むものを選びます。同じ名前のフォルダーを作って、その中に入れます。`),
      h('div', { class: 'au-list' }, seqs.map((s) => h('div', { class: 'au-item' }, check({ label: s.name, text: s.name, get: () => on.has(s.id), set: (v) => { if (v) on.add(s.id); else on.delete(s.id); sync(); } }), h('small', null, `${s.w}×${s.h}・${fmtTime(lengthOf(s) / exact(s.fps), 0)}`))),
        from.assets.length > 0 && h('div', { class: 'au-item' }, check({ label: '素材の一覧も全部', text: '素材の一覧も全部', get: () => media, set: (v) => { media = v; sync(); } }), h('small', null, `${from.assets.length}個`))),
      h('p', { class: 'note' }, '外しても、選んだシーケンスで使っている素材は一緒に入ります。もう入っている素材は増えません。'),
      h('div', { class: 'dialog-row' }, btn('back', 'ほかの作品を選ぶ', () => list()), go));
    sync();
  };
  list();
}
