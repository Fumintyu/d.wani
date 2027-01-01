// 編集中の状態をひとつにまとめて持ち、変わったら知らせる。元に戻す・やり直すもここ。

import { entryOf, find, layout } from './project.js';
import { Emitter } from './util.js';

const UNDO_MAX = 200;

/**
 * 知らせる合図
 *  change … 動画の内容が変わった
 *  select … 選んでいる部品が変わった（「元に戻す」で入れ替わったときは { swapped: true } がつく）
 *  media  … 素材の準備が進んだ（小さな絵や波形ができた）
 *  load   … 別のプロジェクトを開いた
 */
export class Store extends Emitter {
  p = null; // プロジェクト
  lay = null; // 並びの計算結果
  media = new Map(); // id → Media
  sel = null; // 選んでいる部品のid。切り替え効果は 'cut:' + 前のクリップのid
  #undo = [];
  #redo = [];
  #tag = null;

  mediaOf = (id) => this.media.get(id) || null;

  load(p) {
    this.p = p;
    this.lay = layout(p);
    this.sel = null;
    this.#undo = [];
    this.#redo = [];
    this.#tag = null;
    this.emit('load');
    this.emit('select');
    this.emit('change');
  }

  /**
   * 内容を書き換える。書き換える前の状態を「元に戻す」用に残す。
   * 同じ tag が続くあいだ（つまみを動かしている間など）は、1回分の操作としてまとめる。
   */
  edit(fn, tag = null) {
    const before = JSON.stringify(this.p);
    const result = fn(this.p);
    const after = JSON.stringify(this.p);
    if (before === after) return result;
    if (!tag || tag !== this.#tag) {
      this.#undo.push({ data: before, sel: this.sel });
      if (this.#undo.length > UNDO_MAX) this.#undo.shift();
    }
    this.#redo = [];
    this.#tag = tag;
    this.#changed();
    return result;
  }

  /** つまみから手を離したときなど、ここまでを1回分として区切る */
  seal() {
    // 動かしたあと元の値に戻しただけなら、記録に残さない
    if (this.#tag && this.#undo.length) {
      const plain = (data) => JSON.stringify({ ...JSON.parse(data), updatedAt: 0 });
      if (plain(this.#undo.at(-1).data) === plain(JSON.stringify(this.p))) { this.#undo.pop(); this.emit('change'); }
    }
    this.#tag = null;
  }

  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }
  undo() { this.#swap(this.#undo, this.#redo); }
  redo() { this.#swap(this.#redo, this.#undo); }

  #swap(from, to) {
    const s = from.pop();
    if (!s) return;
    to.push({ data: JSON.stringify(this.p), sel: this.sel });
    const { name } = this.p; // 名前の変更は巻き戻さない
    this.p = { ...JSON.parse(s.data), name };
    this.#tag = null;
    if (s.sel && this.has(s.sel)) this.sel = s.sel;
    this.#changed(true);
  }

  /** swapped … 「元に戻す」「やり直す」で、内容が丸ごと入れ替わったとき */
  #changed(swapped = false) {
    this.p.updatedAt = Date.now();
    this.lay = layout(this.p);
    const lost = !!this.sel && !this.has(this.sel);
    if (lost) this.sel = null;
    // 選んでいるものを先に知らせる。設定の画面が、前の部品のつもりで新しい内容を読んでしまわないように
    if (lost || swapped) this.emit('select', { swapped });
    this.emit('change');
  }

  // ---- 選択 ----

  has(sel) {
    const cut = sel.startsWith('cut:');
    const hit = find(this.p, cut ? sel.slice(4) : sel);
    return !!hit && (!cut || (hit.list === 'clips' && hit.i < this.p.clips.length - 1));
  }

  select(id) {
    if (id === this.sel) return;
    this.sel = id;
    this.#tag = null;
    this.emit('select');
  }

  /** 選んでいる部品 { list, i, o, entry, cut } 。何も選んでいなければ null */
  get picked() {
    if (!this.sel) return null;
    const cut = this.sel.startsWith('cut:');
    const id = cut ? this.sel.slice(4) : this.sel;
    const hit = find(this.p, id);
    return hit && { ...hit, entry: entryOf(this.lay, id), cut };
  }
}
