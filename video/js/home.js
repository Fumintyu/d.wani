// 最初の画面。素材を選んで始めるか、前の続きを開く。

import { pickFiles } from './files.js';
import { icon, LOGO } from './icons.js';
import { SIZES } from './model.js';
import { EXT } from './pack.js';
import { canStore, getProject, listProjects, mediaIds, putProject, removeProject, sweep, usage } from './storage.js';
import { prefs } from './store.js';
import { ask, askText, btn, iconBtn, matches, openMenu, search, svg, toast } from './ui.js';
import { fmtBytes, fmtTime, h, uid } from './util.js';

const DAY = 864e5;
function when(ms, now = Date.now()) {
  const d = new Date(ms), at = (x) => new Date(x).setHours(0, 0, 0, 0), days = Math.round((at(now) - at(ms)) / DAY), time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return days === 0 ? `今日 ${time}` : days === 1 ? `きのう ${time}` : (d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}年`) + `${d.getMonth() + 1}月${d.getDate()}日`;
}
export const nameOf = (p) => p.name || '名前のない作品';
/** ワニの口の歯。上あごと下あごの両方に使う */
const teeth = () => { const n = 15, w = 100 / n; return `<svg class="teeth" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path d="${Array.from({ length: n }, (_, i) => `M${i * w} 0L${(i + 0.5) * w} ${i % 3 === 1 ? 10 : 8}L${(i + 1) * w} 0Z`).join('')}"/></svg>`; };
const lic = (name, text) => h('a', { href: `vendor/LICENSE.${name}.txt`, class: 'link' }, text);
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Home {
  #all = []; #q = '';
  /** go … { pick(files), blank(大きさ), open(id), load(ファイル), pack(作品, 情報) } */
  constructor(root, go) {
    Object.assign(this, { root, go });
    this.list = h('div', { class: 'cards' });
    this.find = search('作品をさがす', (v) => { this.#q = v; this.#draw(); });
    this.order = h('button', { type: 'button', class: 'link', onclick: (e) => openMenu([['new', '新しい順'], ['name', '名前の順'], ['long', '長い順']].map(([v, n]) => ({ text: n, check: this.#sort() === v, run: () => { prefs.homeSort = v; go.pref('homeSort', v); this.#draw(); } })), e.currentTarget) });
    this.space = h('p', { class: 'keep' });
    this.past = h('section', { class: 'past', hidden: true, 'aria-label': '編集の続き' }, h('header', { class: 'past-h' }, h('h2', null, '続きから編集'), this.find, this.order), this.list, this.space);
    this.start = btn('film', '動画・写真をえらぶ', () => pickFiles().then((f) => f.length && go.pick(f)), { class: 'go big' });
    this.mouth = h('div', { class: 'mouth' }, h('div', { class: 'jaw up', html: `<span class="nose"></span><span class="nose"></span><span class="eye"><i></i></span><span class="eye"><i></i></span>${teeth()}` }),
      h('div', { class: 'tongue' }, this.start, h('p', { class: 'drop-hint' }, 'ここに放りこんでもOK')), h('div', { class: 'jaw low', html: teeth() }));
    root.append(h('main', null,
      h('header', { class: 'home-head' }, h('h1', { html: LOGO + '<span>ワニカット</span>' }), h('a', { href: window.wanicutHost?.site || '../', class: 'link' }, 'ワニ博士同好会')),
      h('div', { class: 'home-b' },
        h('div', { class: 'hero' }, this.mouth,
          h('div', { class: 'blank' }, h('small', null, '何もない画面から'), SIZES.slice(0, 3).map((x) => h('button', { type: 'button', class: 'size', 'data-tip': x.note, onclick: () => go.blank(x) }, h('i', { style: { width: (26 * x.w) / Math.max(x.w, x.h) + 'px', height: (26 * x.h) / Math.max(x.w, x.h) + 'px' } }), h('b', null, x.name), h('small', null, x.id))),
            h('button', { type: 'button', class: 'size', 'data-tip': `「作品をファイルに書き出す」で作ったファイル（${EXT}）`, onclick: () => pickFiles('', false).then(([f]) => f && go.load([f])) }, svg('folder'), h('b', null, 'ファイル'), h('small', null, '作品を開く'))),
          h('p', { class: 'safe' }, svg('lock'), '動画はこの端末の中だけで編集します。どこにも送られません。')),
        this.past),
      h('footer', { class: 'foot' }, '動画の読み書きに ', lic('mediabunny', 'Mediabunny（MPL-2.0）'), ' と ', lic('ffmpeg-LGPLv2.1', 'FFmpegのAACエンコーダー（LGPL-2.1）'), ' を使っています。')));
    this.#drop();
    this.#eyes();
    canStore().then((ok) => { if (!ok) this.mouth.after(h('p', { class: 'note bad' }, 'このブラウザでは、編集の続きを残せません（プライベートモードなど）。編集したら、その場で書き出してください。')); });
  }
  #sort() { return prefs.homeSort || 'new'; }

  /** 放りこまれたら、口を閉じて飲みこむ */
  #drop() {
    const { mouth, root } = this, files = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    let depth = 0;
    root.addEventListener('dragenter', (e) => { if (files(e)) { depth++; mouth.classList.add('open'); } });
    root.addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) { depth = 0; mouth.classList.remove('open'); } });
    root.addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
    root.addEventListener('drop', async (e) => { if (!files(e)) return; e.preventDefault(); depth = 0; mouth.classList.remove('open'); this.go.pick(await this.go.filesFrom(e.dataTransfer)); });
  }
  /** 口を閉じる動き。終わるまで待てる */
  async bite() { if (calm()) return; this.mouth.classList.add('bite'); await new Promise((r) => setTimeout(r, 420)); this.mouth.classList.remove('bite'); }
  /** 目がマウスを追いかける */
  #eyes() {
    if (!matchMedia('(hover:hover)').matches || calm()) return;
    const eyes = [...this.mouth.querySelectorAll('.eye')];
    this.root.addEventListener('pointermove', (e) => { for (const eye of eyes) { const r = eye.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2, d = Math.hypot(x, y) || 1, k = Math.min(1, d / 120); eye.firstChild.style.transform = `translate(${(x / d) * k * 22}%, ${(y / d) * k * 12}%)`; } }, { passive: true });
  }

  async refresh() {
    try { await sweep(); this.#all = await listProjects(); } catch { this.#all = []; }
    const on = this.#all.length > 0;
    this.past.hidden = !on;
    this.root.classList.toggle('has-past', on);
    this.find.hidden = this.#all.length < 7; this.order.hidden = this.#all.length < 3;
    this.#draw();
    const u = await usage();
    this.space.textContent = `編集の続きは、このブラウザの中だけに残ります。ブラウザのデータを消すと消えるので、大事な作品は「ファイルに書き出す」で控えを残しておきましょう。${u ? `（使っている量：${fmtBytes(u.used)}）` : ''}`;
  }
  #draw() {
    const s = this.#sort(), l = this.#all.filter((r) => matches(this.#q, nameOf(r.p))).sort((a, b) => (s === 'name' ? nameOf(a.p).localeCompare(nameOf(b.p), 'ja') : s === 'long' ? (b.duration || 0) - (a.duration || 0) : b.p.updatedAt - a.p.updatedAt));
    this.order.textContent = { new: '新しい順', name: '名前の順', long: '長い順' }[s];
    this.list.replaceChildren(...l.map((r) => this.#card(r)));
    if (!l.length && this.#q) this.list.append(h('p', { class: 'note' }, '見つかりませんでした。'));
  }
  #card({ id, p, thumb, duration }) {
    const name = nameOf(p), menu = (at) => openMenu([
      { text: 'ひらく', icon: 'film', run: () => this.go.open(id) }, null,
      { text: '名前を変える…', icon: 'edit', run: () => this.#rename(id, p.name) }, { text: '複製する', icon: 'copy', run: () => this.#copy(id) }, { text: 'ファイルに書き出す…', icon: 'folder', run: () => this.go.pack(p, { thumb, duration }) }, null,
      { text: '消す…', icon: 'trash', danger: true, run: () => this.#remove(id, name) }], at);
    return h('article', { class: 'card', oncontextmenu: (e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }); } },
      h('button', { type: 'button', class: 'card-open', onclick: () => this.go.open(id), 'aria-label': `「${name}」の続きを編集` }, h('span', { class: 'card-pic' }, thumb ? h('img', { src: thumb, alt: '' }) : h('span', { html: icon('film') }), h('em', null, fmtTime(duration || 0, 0))), h('b', null, name), h('small', null, when(p.updatedAt))),
      iconBtn('more', `「${name}」のメニュー`, (e) => menu(e.currentTarget), { class: 'card-more' }));
  }
  async #rename(id, old) { const name = await askText({ title: '作品の名前', value: old, placeholder: '例：夏休みのまとめ', ok: '変える' }); if (name === null) return; const r = await getProject(id); await putProject({ ...r.p, name }, { thumb: r.thumb, duration: r.duration }); this.refresh(); }
  async #copy(id) { const r = await getProject(id), now = Date.now(); await putProject({ ...r.p, id: uid(), name: `${nameOf(r.p)} のコピー`, createdAt: now, updatedAt: now }, { thumb: r.thumb, duration: r.duration }); this.refresh(); }
  async #remove(id, name) {
    if (!(await ask({ title: `「${name}」を消しますか？`, text: '編集の内容が消え、元に戻せません。端末にある元の動画や、書き出した動画は消えません。', ok: '消す', danger: true }))) return;
    const ids = mediaIds((await getProject(id)).p);
    await removeProject(id); await sweep(ids); await this.refresh();
    toast(`「${name}」を消しました。`);
  }
}
