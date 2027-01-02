// マーカーから、YouTube の目次（チャプター）の文章を作る。

import { lengthOf } from './model.js';
import { exact } from './time.js';

/** 0:00 から始まる「時間 名前」の並び。名前のついたマーカーがなければ空 */
export function chapterText(s) {
  const fps = exact(s.fps), long = lengthOf(s) / fps >= 3600, tc = (f) => { const t = Math.floor(f / fps + 1e-6), p = (n) => String(n).padStart(2, '0'), H = Math.floor(t / 3600), M = Math.floor(t / 60) % 60; return long ? `${H}:${p(M)}:${p(t % 60)}` : `${M}:${p(t % 60)}`; };
  const l = s.marks.filter((m) => m.name.trim()).sort((a, b) => a.f - b.f).map((m) => ({ f: m.f, name: m.name.trim() }));
  if (!l.length) return '';
  if (l[0].f / fps >= 1) l.unshift({ f: 0, name: 'オープニング' });
  return l.map((m) => `${tc(m.f)} ${m.name}`).join('\n');
}
