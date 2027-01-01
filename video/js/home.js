// 最初の画面。動画を選んで始めるか、前の続きを開く。

import { icon, LOGO } from './icons.js';
import { getProject, listProjects, mediaIds, putProject, removeProject, sweep } from './storage.js';
import { ask, askText, btn, iconBtn, popMenu, toast } from './ui.js';
import { fmtTime, h, uid } from './util.js';

const DAY = 86400000;
function when(ms, now = Date.now()) {
  const d = new Date(ms), at = (x) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((at(now) - at(ms)) / DAY), time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days === 0) return `今日 ${time}`;
  if (days === 1) return `きのう ${time}`;
  return (d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}年`) + `${d.getMonth() + 1}月${d.getDate()}日`;
}
export const nameOf = (p) => p.name || '名前のない動画';

/** ワニの口の歯。上あごと下あごの両方に使う */
const teeth = () => {
  const n = 15, w = 100 / n;
  const path = Array.from({ length: n }, (_, i) => `M${i * w} 0L${(i + 0.5) * w} ${i % 3 === 1 ? 10 : 8}L${(i + 1) * w} 0Z`).join('');
  return `<svg class="teeth" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg>`;
};

const lic = (name, text) => h('a', { href: `vendor/LICENSE.${name}.txt`, class: 'link' }, text);

export class Home {
  /** go … { pick(files?), blank(), open(id) } */
  constructor(root, go) {
    Object.assign(this, { root, go });
    this.list = h('div', { class: 'cards' });
    this.past = h('section', { class: 'past', hidden: true, 'aria-label': '編集の続き' }, h('h2', null, '続きから編集'), this.list,
      h('p', { class: 'keep' }, '編集の続きは、このブラウザの中だけに残ります。ブラウザのデータを消したり、長いあいだ開かなかったりすると消えることがあるので、できあがったら書き出しておきましょう。'));
    this.start = btn('film', '動画・写真をえらぶ', () => go.pick(), { class: 'go big' });
    this.mouth = h('div', { class: 'mouth' },
      h('div', { class: 'jaw up', html: `<span class="nose"></span><span class="nose"></span><span class="eye"><i></i></span><span class="eye"><i></i></span>${teeth()}` }),
      h('div', { class: 'tongue' }, this.start, h('p', { class: 'drop-hint' }, 'ここに放りこんでもOK')),
      h('div', { class: 'jaw low', html: teeth() }));
    root.append(h('main', null,
      h('header', { class: 'home-head' },
        h('h1', { html: LOGO + '<span>ワニカット</span>' }),
        h('a', { href: window.wanicutHost?.site || '../', class: 'link' }, 'ワニ博士同好会')),
      h('p', { class: 'lead' }, '動画を切って、つないで、', h('wbr'), '文字と音楽をのせる。', h('br'), 'アプリを入れなくても、', h('wbr'), 'このページだけで作れます。'),
      this.mouth,
      h('p', { class: 'safe' }, h('span', { html: icon('lock') }), '動画はこの端末の中だけで編集します。どこにも送られません。'),
      h('p', { class: 'other' }, h('button', { type: 'button', class: 'link', onclick: () => go.blank() }, '動画なしで、文字や色だけの画面から始める')),
      this.past,
      h('footer', { class: 'foot' }, '動画の読み書きに ', lic('mediabunny', 'Mediabunny（MPL-2.0）'), ' と ', lic('ffmpeg-LGPLv2.1', 'FFmpegのAACエンコーダー（LGPL-2.1）'), ' を使っています。')));
    this.#drop();
    this.#eyes();
  }

  /** 放りこまれたら、口を閉じて飲みこむ */
  #drop() {
    const { mouth } = this, files = (e) => e.dataTransfer?.types?.includes('Files');
    let depth = 0;
    this.root.addEventListener('dragenter', (e) => { if (files(e)) { depth++; mouth.classList.add('open'); } });
    this.root.addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) { depth = 0; mouth.classList.remove('open'); } });
    this.root.addEventListener('dragover', (e) => { if (files(e)) e.preventDefault(); });
    this.root.addEventListener('drop', (e) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      mouth.classList.remove('open');
      this.go.pick([...e.dataTransfer.files]);
    });
  }

  /** 口を閉じる動き。終わるまで待てる */
  async bite() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.mouth.classList.add('bite');
    await new Promise((r) => setTimeout(r, 420));
    this.mouth.classList.remove('bite');
  }

  /** 目がマウスを追いかける */
  #eyes() {
    if (!matchMedia('(hover:hover) and (prefers-reduced-motion:no-preference)').matches) return;
    const eyes = [...this.mouth.querySelectorAll('.eye')];
    this.root.addEventListener('pointermove', (e) => {
      for (const eye of eyes) {
        const r = eye.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2, d = Math.hypot(x, y) || 1, k = Math.min(1, d / 120);
        eye.firstChild.style.transform = `translate(${(x / d) * k * 22}%, ${(y / d) * k * 12}%)`;
      }
    }, { passive: true });
  }

  async refresh() {
    let all = [];
    try { await sweep(); all = await listProjects(); } catch { /* 保存できないブラウザ */ }
    this.past.hidden = !all.length;
    this.root.classList.toggle('has-past', !!all.length);
    this.list.replaceChildren(...all.map((r) => this.#card(r)));
  }

  #card({ id, p, thumb, duration }) {
    const name = nameOf(p);
    return h('article', { class: 'card' },
      h('button', { type: 'button', class: 'card-open', onclick: () => this.go.open(id), 'aria-label': `「${name}」の続きを編集` },
        h('span', { class: 'card-pic' }, thumb ? h('img', { src: thumb, alt: '' }) : h('span', { html: icon('film') }), h('em', null, fmtTime(duration || 0, 0))),
        h('b', null, name), h('small', null, when(p.updatedAt))),
      iconBtn('more', `「${name}」のメニュー`, (e) => popMenu(e.currentTarget, [
        { icon: 'edit', text: '名前を変える', run: () => this.#rename(id, p.name) },
        { icon: 'copy', text: '複製する', run: () => this.#copy(id) },
        { icon: 'trash', text: '消す', danger: true, run: () => this.#remove(id, name) },
      ]), { class: 'card-more' }));
  }

  async #rename(id, old) {
    const name = await askText({ title: '動画の名前', value: old, placeholder: '例：夏休みのまとめ', ok: '変える' });
    if (name === null) return;
    const r = await getProject(id);
    await putProject({ ...r.p, name }, { thumb: r.thumb, duration: r.duration });
    this.refresh();
  }

  async #copy(id) {
    const r = await getProject(id), now = Date.now();
    await putProject({ ...r.p, id: uid(), name: `${nameOf(r.p)} のコピー`, createdAt: now, updatedAt: now }, { thumb: r.thumb, duration: r.duration });
    this.refresh();
  }

  async #remove(id, name) {
    if (!(await ask({ title: `「${name}」を消しますか？`, text: '編集の内容が消え、元に戻せません。スマホやPCにある元の動画や、書き出した動画は消えません。', ok: '消す', danger: true }))) return;
    const ids = mediaIds((await getProject(id)).p);
    await removeProject(id);
    await sweep(ids);
    await this.refresh();
    toast(`「${name}」を消しました。`);
  }
}
