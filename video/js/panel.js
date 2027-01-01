// 設定パネル。選んだ部品に合わせて、変えられる項目を出す。
// PCでは右側にいつも出ていて、スマホでは下のボタンを押すとせり上がってくる。

import { icon } from './icons.js';
import { ADJUST, ANIM_IN, ANIM_OUT, FILTERS, FONTS, MOVES, STAMPS, TEXT_STYLES, TRANSITIONS } from './presets.js';
import {
  createProject, entryOf, layout, lenOf, newClip, newColorClip, RATIOS, relane, SPEED_MAX, SPEED_MIN, trimEnd, withFollowers,
} from './project.js';
import { itemBox, Renderer } from './render.js';
import { loadFont, textSprite } from './text.js';
import { btn, iconBtn, Kit } from './ui.js';
import { clamp, fmtSpan, fmtTime, h, makeCanvas } from './util.js';

/** 文字を足したときに、最初に入っている見本 */
export const SAMPLE = 'テキスト';

const pct = (v) => `${Math.round(v * 100)}%`;
const sec = (v) => (v > 0.01 ? `${v.toFixed(1)}秒` : 'なし');
/** 倍率のつまみ。左右どちらにも同じ感覚で動かせるよう、対数で割りふる */
const log = (lo, hi) => ({ pos: (v) => Math.log(v / lo) / Math.log(hi / lo), val: (x) => lo * (hi / lo) ** x });

// ---- 項目 ------------------------------------------------------------------
// body(k, c) は中身の要素を返す。k は部品を作る道具、c は選んでいるものを読み書きする窓口。
// key(c) の値が変わったら、項目の並びが変わるので作り直す。

const SECTIONS = {
  // ---- 本編・音に共通 ----
  speed: {
    name: '速さ', icon: 'speed',
    body: (k, c) => [
      k.slider({
        label: '速さ', get: () => c.o.speed, set: (v) => c.time({ speed: v }), reset: 1, zero: 1, fmt: (v) => `${v}倍`,
        pos: log(SPEED_MIN, SPEED_MAX).pos,
        val: (x) => { const v = log(SPEED_MIN, SPEED_MAX).val(x); return Math.abs(v - 1) < 0.05 ? 1 : Math.round(v * 20) / 20; },
      }),
      k.chips({ label: 'すぐ選ぶ', options: [[0.5, '0.5倍'], [1, 'ふつう'], [1.5, '1.5倍'], [2, '2倍'], [4, '4倍']], get: () => c.o.speed, set: (v) => c.time({ speed: v }) }),
      c.m?.hasAudio && k.toggle({ label: '声の高さを保つ', note: '切ると、速いと高い声、遅いと低い声になります', get: () => c.o.pitch, set: (v) => c.put({ pitch: v }) }),
      k.text(() => `この部分の長さ：${fmtSpan(lenOf(c.o))}`),
    ],
  },
  sound: {
    name: '音量', icon: 'volume',
    body: (k, c) => [
      k.slider({ label: '音量', max: 2, get: () => (c.o.mute ? 0 : c.o.vol), set: (v) => c.put({ vol: v, mute: false }), reset: 1, fmt: pct }),
      k.toggle({ label: '音を消す', get: () => c.o.mute, set: (v) => c.put({ mute: v }) }),
      c.list === 'clips' && k.row(
        btn('detach', '音だけを切り離す', () => c.actions.detach()),
        btn('check', 'すべてのクリップをこの音量に', () => c.actions.spread(['vol', 'mute'], '音量'))),
    ],
  },
  fade: {
    name: 'フェード', icon: 'fade',
    body: (k, c) => {
      const most = () => Math.max(0.5, Math.min(5, Math.floor(lenOf(c.o) * 5) / 10)), audio = c.list === 'audio';
      return [
        k.slider({ label: audio ? 'だんだん大きく' : 'はじめ：だんだん現れる', max: most(), step: 0.1, get: () => c.o.fadeIn, set: (v) => c.put({ fadeIn: v }), reset: 0, fmt: sec }),
        k.slider({ label: audio ? 'だんだん小さく' : 'おわり：だんだん消える', max: most(), step: 0.1, get: () => c.o.fadeOut, set: (v) => c.put({ fadeOut: v }), reset: 0, fmt: sec }),
        !audio && c.m?.hasAudio && k.note('映像といっしょに、音もだんだん変わります。'),
      ];
    },
  },

  // ---- 見た目 ----
  filter: {
    name: 'フィルター', icon: 'filter',
    key: (c) => c.o.filter !== 'none',
    body: (k, c) => {
      const small = c.picture(132);
      return [
        k.tiles({
          options: FILTERS, get: () => c.o.filter, set: (v) => c.put({ filter: v, famt: 1 }),
          draw: (f) => {
            const pic = makeCanvas(132, 88), x = pic.getContext('2d');
            const look = c.player.renderer.look({ filter: f.id, famt: 1, adj: {} }, { img: small });
            const s = Math.max(132 / look.w, 88 / look.h);
            x.drawImage(look.canvas, look.x, look.y, look.w, look.h, 66 - (look.w * s) / 2, 44 - (look.h * s) / 2, look.w * s, look.h * s);
            return pic;
          },
        }),
        c.o.filter !== 'none' && k.slider({ label: 'かかりぐあい', get: () => c.o.famt, set: (v) => c.put({ famt: v }), reset: 1, fmt: pct }),
        c.list === 'clips' && k.row(btn('check', 'すべてのクリップに使う', () => c.actions.spread(['filter', 'famt'], 'フィルター'))),
      ];
    },
  },
  adjust: {
    name: '色の調整', icon: 'tune',
    body: (k, c) => [
      ...ADJUST.map((a) => k.slider({
        label: a.name, min: a.min ?? -1, zero: 0, get: () => c.o.adj[a.id] || 0, set: (v) => c.put({ adj: { ...c.o.adj, [a.id]: v } }), reset: 0,
        fmt: (v) => { const n = Math.round(v * 100); return n > 0 ? `+${n}` : String(n); },
      })),
      k.row(
        btn('reset', '全部もどす', () => c.edit(() => c.put({ adj: {} }))),
        c.list === 'clips' && btn('check', 'すべてのクリップに使う', () => c.actions.spread(['adj'], '色の調整'))),
    ],
  },
  place: {
    name: '位置・大きさ', icon: 'place',
    body: (k, c) => [
      k.chips({ label: '画面への合わせ方', options: [['contain', '全体を入れる'], ['cover', '画面いっぱい'], ['blur', 'まわりをぼかす']], get: () => c.o.fit, set: (v) => c.put({ fit: v, x: 0, y: 0, scale: 1 }) }),
      k.slider({ label: '大きさ', ...log(0.25, 4), get: () => c.o.scale, set: (v) => c.put({ scale: Math.abs(v - 1) < 0.03 ? 1 : v }), reset: 1, zero: 1, fmt: pct }),
      k.row(
        btn('rotate', '90°回す', () => c.edit(() => c.put({ rot: (((c.o.rot - 90) % 360) + 360) % 360 }))),
        btn('flipH', '左右反転', () => c.edit(() => c.put({ flipH: !c.o.flipH }))),
        btn('flipV', '上下反転', () => c.edit(() => c.put({ flipV: !c.o.flipV }))),
        btn('reset', '元に戻す', () => c.edit(() => c.put({ x: 0, y: 0, scale: 1, rot: 0, flipH: false, flipV: false })))),
      k.row(btn('check', '合わせ方をすべてのクリップに使う', () => c.actions.spread(['fit'], '合わせ方'))),
      k.note('映像を選んだまま、プレビューの上で動かしたり、2本指で広げたりもできます。'),
    ],
  },
  motion: {
    name: '動き', icon: 'motion',
    body: (k, c) => [
      k.chips({ label: 'カメラの動き', options: MOVES.map((m) => [m.id, m.name]), get: () => c.o.move, set: (v) => { c.put({ move: v }); c.show(v); } }),
      k.note('止まった写真も、ゆっくり動かすと見ばえがします。'),
    ],
  },
  length: {
    name: '長さ', icon: 'clock',
    body: (k, c) => [
      k.slider({ label: '長さ', ...log(0.5, 20), get: () => clamp(lenOf(c.o), 0.5, 20), set: (v) => c.time({ out: c.o.in + Math.round(v * 10) / 10 }), fmt: () => fmtSpan(lenOf(c.o)) }),
      k.chips({ label: 'すぐ選ぶ', options: [1, 2, 3, 4, 5, 10].map((n) => [n, `${n}秒`]), get: () => Math.round(lenOf(c.o) * 10) / 10, set: (v) => c.time({ out: c.o.in + v }) }),
      c.o.kind === 'image' && k.row(btn('check', 'すべての写真をこの長さに', () => c.actions.samePhotos())),
    ],
  },
  fill: { name: '色', icon: 'paint', body: (k, c) => [k.colors({ label: '画面の色', get: () => c.o.color, set: (v) => c.put({ color: v }) })] },

  // ---- 場面の切り替え ----
  trans: {
    name: '切り替え', icon: 'trans',
    key: (c) => !!c.o.trans,
    body: (k, c) => [
      k.tiles({
        options: TRANSITIONS, get: () => c.o.trans?.type || 'none', draw: transPicture(c),
        set: (id, t) => {
          c.time({ trans: id === 'none' ? null : { type: id, dur: c.o.trans?.dur || t.dur } });
          if (id !== 'none') c.showCut();
        },
      }),
      c.o.trans && k.slider({ label: '切り替わる時間', min: 0.2, max: 2, step: 0.1, get: () => c.o.trans?.dur ?? 0.5, set: (v) => c.time({ trans: { ...c.o.trans, dur: v } }), fmt: sec }),
      k.row(
        btn('check', 'すべてのつなぎ目に使う', () => c.actions.sameCuts()),
        btn('film', 'ここに動画・写真を入れる', () => c.actions.addClips(c.i + 1))),
    ],
  },

  // ---- 文字 ----
  text: {
    name: '文字', icon: 'text',
    body: (k, c) => {
      const area = h('textarea', { class: 'field', rows: 2, placeholder: 'ここに文字を入力', 'aria-label': '文字', enterkeyhint: 'enter' });
      area.addEventListener('input', () => c.edit(() => c.put({ text: area.value }), '文字'));
      area.addEventListener('change', () => c.seal());
      k.track(() => { if (area.value !== c.o.text) area.value = c.o.text; });
      return [
        area,
        k.slider({ label: '大きさ', ...log(2, 50), get: () => c.o.size, set: (v) => c.put({ size: Math.round(v * 10) / 10 }), fmt: (v) => String(Math.round(v * 10)) }),
        k.chips({ label: '行のそろえ', options: [['left', '左', 'left'], ['center', '中央', 'center'], ['right', '右', 'right']], get: () => c.o.align, set: (v) => c.put({ align: v }) }),
        k.row(btn('plus', '同じ見た目で次の文字を入れる', () => c.actions.nextText())),
      ];
    },
  },
  style: {
    name: '飾り', icon: 'style',
    body: (k, c) => [
      k.tiles({
        cols: 'big', options: TEXT_STYLES, draw: (t) => sample({ ...t.s, text: 'ワニ！' }, 132, 76),
        get: () => TEXT_STYLES.find((t) => Object.entries(t.s).every(([key, v]) => c.o[key] === v))?.id, set: (_, t) => c.put({ ...t.s }),
      }),
      k.row(btn('check', 'ほかの文字も同じ見た目にする', () => c.actions.sameTexts())),
    ],
  },
  font: {
    name: '書体', icon: 'font',
    body: (k, c) => [
      k.tiles({
        cols: 'big', options: FONTS, get: () => c.o.font, set: (v) => c.put({ font: v }),
        draw: (f) => sample({ font: f.id, text: 'あアA漢', color: '#fffdf2', line1w: 0, line2w: 0, shadow: 0, bg: '' }, 132, 64),
      }),
    ],
  },
  paint: {
    name: '色・ふち', icon: 'paint',
    key: (c) => [c.o.line1w > 0, c.o.line2w > 0, !!c.o.bg].join(),
    body: (k, c) => [
      k.colors({ label: '文字の色', get: () => c.o.color, set: (v) => c.put({ color: v }) }),
      k.slider({ label: 'ふち', max: 25, step: 1, get: () => c.o.line1w, set: (v) => c.put({ line1w: v }), fmt: (v) => (v ? String(v) : 'なし') }),
      c.o.line1w > 0 && k.colors({ label: 'ふちの色', get: () => c.o.line1, set: (v) => c.put({ line1: v }) }),
      k.slider({ label: '外側のふち', max: 25, step: 1, get: () => c.o.line2w, set: (v) => c.put({ line2w: v }), fmt: (v) => (v ? String(v) : 'なし') }),
      c.o.line2w > 0 && k.colors({ label: '外側のふちの色', get: () => c.o.line2, set: (v) => c.put({ line2: v }) }),
      k.slider({ label: '影', get: () => c.o.shadow, set: (v) => c.put({ shadow: v }), fmt: (v) => (v > 0.005 ? pct(v) : 'なし') }),
      k.colors({ label: '後ろのざぶとん', none: 'なし', get: () => c.o.bg, set: (v) => c.put({ bg: v }) }),
      c.o.bg && k.slider({ label: 'ざぶとんの濃さ', min: 0.1, get: () => c.o.bgA, set: (v) => c.put({ bgA: v }), fmt: pct }),
      c.o.bg && k.slider({ label: '角の丸み', get: () => c.o.bgR, set: (v) => c.put({ bgR: v }), fmt: pct }),
    ],
  },
  stamp: {
    name: 'スタンプ', icon: 'smile',
    body: (k, c) => [
      k.slider({ label: '大きさ', ...log(4, 80), get: () => c.o.size, set: (v) => c.put({ size: Math.round(v * 10) / 10 }), fmt: (v) => String(Math.round(v * 10)) }),
      stampGrid((s) => c.edit(() => c.put({ text: s })), () => c.o.text, k),
    ],
  },
  anim: {
    name: '動き', icon: 'motion',
    body: (k, c) => {
      const pick = (list) => list.filter((a) => !a.text || (c.o.kind === 'text' && !c.o.emoji)).map((a) => [a.id, a.name]);
      return [
        k.chips({ label: '出てくるとき', options: pick(ANIM_IN), get: () => c.o.animIn, set: (v) => { c.put({ animIn: v }); c.show(v); } }),
        k.chips({ label: '消えるとき', options: pick(ANIM_OUT), get: () => c.o.animOut, set: (v) => { c.put({ animOut: v }); c.show(v, true); } }),
      ];
    },
  },

  // ---- 重ねるもの ----
  shape: {
    name: '大きさ・形', icon: 'pip',
    key: (c) => c.o.edgeW > 0,
    body: (k, c) => [
      k.slider({ label: '大きさ', ...log(0.08, 2), get: () => c.o.scale, set: (v) => c.put({ scale: v }), fmt: pct }),
      k.chips({ label: '形', options: [['none', 'そのまま'], ['round', '角まる'], ['circle', 'まる']], get: () => c.o.shape, set: (v) => c.put({ shape: v }) }),
      k.slider({ label: 'ふち', max: 4, step: 0.1, get: () => c.o.edgeW, set: (v) => c.put({ edgeW: v }), fmt: (v) => (v ? String(Math.round(v * 10)) : 'なし') }),
      c.o.edgeW > 0 && k.colors({ label: 'ふちの色', get: () => c.o.edge, set: (v) => c.put({ edge: v }) }),
      k.toggle({ label: '左右反転', get: () => c.o.flipH, set: (v) => c.put({ flipH: v }) }),
    ],
  },
  mosaic: {
    name: '隠し方', icon: 'mosaic',
    key: (c) => c.o.style === 'fill',
    body: (k, c) => [
      k.chips({ label: '隠し方', options: [['mosaic', 'モザイク'], ['blur', 'ぼかし'], ['fill', '黒ぬり']], get: () => c.o.style, set: (v) => c.put({ style: v }) }),
      k.chips({ label: '形', options: [['rect', '四角'], ['circle', 'まる']], get: () => c.o.shape, set: (v) => c.put({ shape: v }) }),
      c.o.style !== 'fill' && k.slider({ label: '強さ', get: () => c.o.amount, set: (v) => c.put({ amount: v }), fmt: pct }),
      k.slider({ label: '横の幅', min: 0.03, get: () => Math.min(1, c.o.w), set: (v) => c.put({ w: v }), fmt: pct }),
      k.slider({ label: '縦の幅', min: 0.03, get: () => Math.min(1, c.o.h), set: (v) => c.put({ h: v }), fmt: pct }),
      k.note('隠したいものが動くときは、部分ごとに分けて、それぞれ置いてください。大事な情報は「黒ぬり」が安全です。'),
    ],
  },
  pos: {
    name: '位置・角度', icon: 'place',
    body: (k, c) => [
      h('div', { class: 'group' }, h('span', { class: 'label' }, '置く場所'), h('div', { class: 'nine' }, [0, 1, 2].flatMap((r) => [0, 1, 2].map((q) =>
        h('button', { type: 'button', 'aria-label': ['上', '真ん中', '下'][r] + 'の' + ['左', '中央', '右'][q], onclick: () => c.edit(() => c.put(c.spot(q, r))) }, h('i', null)))))),
      k.slider({ label: '角度', min: -180, max: 180, step: 1, zero: 0, get: () => c.o.rot, set: (v) => c.put({ rot: Math.abs(v) < 3 ? 0 : v }), reset: 0, fmt: (v) => `${Math.round(v)}°` }),
      k.slider({ label: '濃さ', min: 0.05, get: () => c.o.opacity, set: (v) => c.put({ opacity: v }), reset: 1, fmt: pct }),
    ],
  },
  time: {
    name: '出す時間', icon: 'clock',
    body: (k, c) => {
      const src = c.m?.duration && c.o.kind !== 'image' ? c.m.duration : Infinity;
      const length = (v) => { trimEnd(c.o, v - lenOf(c.o), src); c.settle(); };
      return [
        k.seconds({ label: 'はじまり', get: () => c.o.start, set: (v) => { c.put({ start: v }); c.settle(); }, fmt: (v) => fmtTime(v, 1) }),
        k.seconds({ label: '長さ', min: 0.1, get: () => lenOf(c.o), set: length, fmt: fmtSpan }),
        k.row(
          btn('cutL', '今の位置から', () => c.edit(() => { c.put({ start: Math.round(c.player.time * c.p.fps) / c.p.fps }); c.settle(); })),
          btn('cutR', '今の位置まで', () => c.edit(() => { if (c.player.time > c.o.start + 0.1) length(c.player.time - c.o.start); })),
          btn('forward', '動画の最後まで', () => c.edit(() => length(Math.max(0.1, c.lay.duration - c.o.start))))),
        k.toggle({ label: '本編の編集についていく', note: '本編を切ったり並べ替えたりしたとき、いっしょに動かします', get: () => c.o.follow, set: (v) => c.put({ follow: v }) }),
      ];
    },
  },

  // ---- 何も選んでいないとき ----
  project: {
    name: '画面の形', icon: 'ratio', tool: true,
    body: (k, c) => [
      k.tiles({
        label: '画面の形', cols: 'ratio', options: RATIOS.map((r) => ({ ...r, name: r.name })),
        get: () => RATIOS.find((r) => r.w === c.p.w && r.h === c.p.h)?.id, set: (_, r) => Object.assign(c.p, { w: r.w, h: r.h }),
        draw: (r) => h('span', { class: r.h > r.w * 1.5 ? 'shape slim' : 'shape', style: { aspectRatio: `${r.w}/${r.h}`, [r.w >= r.h ? 'width' : 'height']: r.w === r.h ? '40px' : '54px' } }, h('b', null, r.id)),
      }),
      c.p.clips.some((o) => o.media) && k.chips({
        label: '映像の合わせ方（全部まとめて）', options: [['contain', '全体を入れる'], ['cover', '画面いっぱい'], ['blur', 'まわりをぼかす']],
        get: () => { const all = [...new Set(c.p.clips.filter((o) => o.media).map((o) => o.fit))]; return all.length === 1 ? all[0] : null; },
        set: (v) => c.p.clips.forEach((o) => { if (o.media) o.fit = v; }),
      }),
      k.colors({ label: '余白の色', get: () => c.p.bg, set: (v) => { c.p.bg = v; } }),
      h('details', { class: 'keys' }, h('summary', null, 'キーボードの使い方'), h('dl', null, [
        ['スペース', '再生・停止'], ['S', 'いまの位置で分ける'], ['Q / W', 'いまの位置より前 / 後ろを捨てる'], ['Delete', '選んだものを消す'],
        ['← →', '1コマ動かす'], ['Shift + ← →', '1秒動かす'], ['Ctrl + Z', '元に戻す'], ['Ctrl + Y', 'やり直す'], ['Ctrl + D', '複製'], ['＋ −', 'タイムラインの拡大・縮小'], ['T', '文字を入れる'], ['F', '大きく表示'],
      ].map(([a, b]) => h('div', null, h('dt', null, a), h('dd', null, b))))),
    ],
  },
  stamps: {
    name: 'スタンプ', icon: 'smile', tool: true,
    body: (k, c) => [k.note('押すと、いまの位置に置きます。'), stampGrid((s) => c.actions.addStamp(s))],
  },
};

// ---- 見本の絵 --------------------------------------------------------------

/** 文字の見本。書体が届いたら描き直す */
function sample(o, w, tall) {
  const full = { emoji: false, size: 10, align: 'center', line1: '#000', line2: '#fff', bgA: 1, bgR: 0, ...o };
  const pic = makeCanvas(w, tall);
  const draw = () => {
    const c = pic.getContext('2d'), s = textSprite(full, 9999, 0.5);
    const k = Math.min((w * 0.9) / (s.w + s.pad), (tall * 0.84) / (s.h + s.pad * 0.6));
    c.clearRect(0, 0, w, tall);
    c.drawImage(s.canvas, w / 2 - ((s.w + s.pad * 2) * k) / 2, tall / 2 - ((s.h + s.pad * 2) * k) / 2, (s.w + s.pad * 2) * k, (s.h + s.pad * 2) * k);
  };
  draw();
  loadFont(full).then(() => draw());
  return pic;
}

function stampGrid(onpick, now, k) {
  const bs = STAMPS.map((s) => h('button', { type: 'button', 'aria-label': s, onclick: () => onpick(s) }, s));
  k?.track(() => { const v = now(); bs.forEach((b, i) => b.setAttribute('aria-pressed', String(STAMPS[i] === v))); });
  return h('div', { class: 'stamps' }, bs);
}

/** 切り替え効果の見本。実際の2つの場面を使い、マウスを乗せると動く */
function transPicture(c) {
  const mini = createProject(c.p.w >= c.p.h ? 320 : 200, c.p.w >= c.p.h ? 200 : 260), renderer = new Renderer(), pics = new Map();
  const [a, b] = [c.lay.clips[c.i], c.lay.clips[c.i + 1]].map((e, n) => {
    const { o } = e, m = c.store.mediaOf(o.media), img = m?.thumbAt(n ? o.in : o.out);
    if (!img) return newColorClip(o.color || (n ? '#5fa777' : '#2b6f4b'));
    const id = `p${n}`;
    pics.set(id, { img, w: img.width, h: img.height });
    return newClip({ id, kind: 'image' }, { fit: 'cover' });
  });
  a.out = b.out = 2;
  const one = (pic, type, k) => {
    a.trans = { type, dur: 1 };
    mini.clips = [a, b];
    const x = pic.getContext('2d', { alpha: false });
    if (type !== 'none') { renderer.draw(x, mini, layout(mini), 1 + k, (o) => pics.get(o.media)); return; }
    // 「なし」は左右に半分ずつ並べて見せる
    for (const [i, clip] of [a, b].entries()) {
      const half = { ...mini, clips: [{ ...clip, trans: null }] };
      x.save();
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.beginPath();
      x.rect(i * (pic.width / 2 + 1), 0, pic.width / 2 - 1, pic.height);
      x.clip();
      renderer.draw(x, half, layout(half), 0.5, (o) => pics.get(o.media));
      x.restore();
    }
  };
  return (t) => {
    const pic = makeCanvas(mini.w * 0.6, mini.h * 0.6);
    const rest = { wipe: 0.5, slide: 0.5, cover: 0.2, iris: 0.62, bite: 0.38, black: 0.3, white: 0.3, zoom: 0.42 }[t.id] ?? 0.5;
    one(pic, t.id, rest);
    if (t.id !== 'none' && matchMedia('(hover:hover) and (prefers-reduced-motion:no-preference)').matches) {
      let raf = 0;
      pic.addEventListener('pointerenter', () => {
        const from = performance.now();
        const step = (now) => { one(pic, t.id, clamp((((now - from) / 1000) % 1.5) / 1, 0, 0.999)); raf = pic.isConnected ? requestAnimationFrame(step) : 0; };
        raf = requestAnimationFrame(step);
      });
      pic.addEventListener('pointerleave', () => { cancelAnimationFrame(raf); one(pic, t.id, rest); });
    }
    return pic;
  };
}

// ---- どの部品に何を出すか --------------------------------------------------

function tabsOf(s, m) {
  if (!s) return [];
  if (s.cut) return ['trans'];
  const { o, list } = s, sound = m?.hasAudio && 'sound';
  if (list === 'audio') return ['sound', 'fade', 'speed', 'time'];
  if (list === 'clips') {
    if (o.kind === 'color') return ['fill', 'length', 'fade'];
    return [o.kind === 'image' ? 'length' : 'speed', sound, 'filter', 'adjust', 'place', 'motion', 'fade'].filter(Boolean);
  }
  if (o.kind === 'text') return o.emoji ? ['stamp', 'anim', 'pos', 'time'] : ['text', 'style', 'font', 'paint', 'anim', 'pos', 'time'];
  if (o.kind === 'mosaic') return ['mosaic', 'time'];
  return ['shape', sound, o.kind === 'video' && 'speed', 'filter', 'adjust', 'anim', 'pos', 'time'].filter(Boolean);
}

function actsOf(s, a) {
  if (!s || s.cut) return [];
  // dup のついたものは、PCでは再生ボタンの横にあるので、パネルには出さない
  const split = ['split', '分ける', () => a.split(), 'first dup'], copy = ['copy', '複製', () => a.duplicate()], del = ['trash', '消す', () => a.remove(), 'danger'];
  const sides = [['cutL', '前を捨てる', () => a.cutBefore(), 'dup'], ['cutR', '後ろを捨てる', () => a.cutAfter(), 'dup']];
  if (s.list === 'clips') {
    return [split, ...sides, copy, ['earlier', '前へ', () => a.shift(-1)], ['forward', '後ろへ', () => a.shift(1)], s.o.media && ['swap', '差しかえ', () => a.replace()], del].filter(Boolean);
  }
  if (s.list === 'audio') return [split, ...sides, copy, ['repeat', '最後まで繰り返す', () => a.repeat()], del];
  return [s.o.kind === 'video' && split, copy, ['layerUp', '手前へ', () => a.layer(true)], ['layerDown', '奥へ', () => a.layer(false)], del].filter(Boolean);
}

const TITLES = { video: '動画', image: '写真', color: '無地', mosaic: 'モザイク', audio: '音楽・音' };
function titleOf(s, m) {
  if (s.cut) return ['場面の切り替え', `${s.i + 1}番目と${s.i + 2}番目の間`];
  const { o, list } = s;
  if (o.kind === 'text') return o.emoji ? ['スタンプ', ''] : ['文字', ''];
  if (list === 'items' && o.media) return [`重ねた${TITLES[o.kind]}`, m?.name || ''];
  return [TITLES[o.kind], m?.name || ''];
}

export class Panel {
  #last = new Map(); // 種類 → 最後に開いていた項目
  #kit = null; #key = ''; #tool = null; #stale = false;
  tab = null;
  open = false; // スマホで、せり上がっているか

  constructor(root, store, player, actions) {
    Object.assign(this, { root, store, player, actions });
    this.title = h('h2', null);
    this.sub = h('p', null);
    this.tabs = h('div', { class: 'tabs' });
    this.acts = h('div', { class: 'acts' });
    this.sheetName = h('h3', null);
    this.sheetBody = h('div', { class: 'sheet-body' });
    this.sheet = h('div', { class: 'sheet' },
      h('div', { class: 'sheet-head' }, this.sheetName, iconBtn('check', '決定して閉じる', () => this.close(), { class: 'done' })), this.sheetBody);
    root.append(
      h('div', { class: 'panel-head' }, h('div', null, this.title, this.sub), iconBtn('close', '選択をやめる', () => { this.#tool = null; store.select(null); this.#show(); })),
      h('div', { class: 'panel-bar' }, iconBtn('back', '選択をやめる', () => store.select(null), { class: 'bar-back' }), this.tabs, this.acts),
      this.sheet);
    store.on('select', () => { if (store.sel) this.#tool = null; this.#show(); });
    store.on('change', () => this.#changed());
    store.on('load', () => { this.#tool = null; this.close(); });
    store.on('media', () => { if (this.ctx?.blank && this.#kit) this.#draw(); }); // 見本の絵が用意できたら入れ替える
  }

  /** 選んでいるものを読み書きする窓口。元に戻すとデータが入れ替わるので、毎回取り直す */
  #context() {
    const { store, player, actions } = this;
    return {
      store, player, actions,
      get p() { return store.p; },
      get lay() { return store.lay; },
      get s() { return store.picked; },
      get o() { return store.picked.o; },
      get i() { return store.picked.i; },
      get list() { return store.picked.list; },
      get m() { return store.mediaOf(store.picked?.o.media); },
      edit: (fn, tag = null) => this.#edit(fn, tag),
      seal: () => this.#seal(),
      put(patch) { Object.assign(this.o, patch); },
      /** 長さが変わる変更。重ねた文字などを元の場面についていかせる */
      time(patch) {
        if (this.list === 'clips') withFollowers(this.p, () => this.put(patch));
        else { this.put(patch); this.settle(); }
      },
      settle() { relane(this.p, this.o.id); },
      /** 動きを選んだとき、その場面を再生して見せる */
      show(v, tail = false) {
        if (v === 'none') return;
        const e = entryOf(layout(this.p), this.o.id), end = Math.min(e.end, e.cut);
        const range = this.list === 'clips' ? [e.start, Math.min(end, e.start + 3)] : tail ? [Math.max(e.start, end - 1), end] : [e.start, Math.min(end, e.start + 1.3)];
        // 動きの途中で止まると文字が消えて見えるので、出そろったところへ戻る
        const calm = this.list === 'clips' ? undefined : clamp(player.time, Math.min(e.start + 0.5, (e.start + end) / 2), Math.max(end - 0.5, (e.start + end) / 2));
        queueMicrotask(() => player.preview(...range, calm));
      },
      showCut() {
        const e = entryOf(layout(this.p), this.o.id);
        queueMicrotask(() => player.preview(Math.max(0, e.end - e.xOut - 0.5), e.end + 0.5));
      },
      /** 9か所の置き場所。端には少し余白をあける */
      spot(col, row) {
        const { p, o, m } = this, b = itemBox(p, o, m), mx = Math.min(0.5, b.w / 2 / p.w + 0.04), my = Math.min(0.5, b.h / 2 / p.h + 0.05);
        return { x: [mx, 0.5, 1 - mx][col], y: [my, 0.5, 1 - my][row] };
      },
      /** 見本に使う、いまの映像の小さな絵 */
      picture(side) {
        const src = player.imageOf(this.o);
        this.blank = !src; // まだ絵の準備ができていない
        const w = src?.w || 3, t = src?.h || 2, k = side / Math.min(w, t);
        const pic = makeCanvas(w * k, t * k), x = pic.getContext('2d');
        if (src) x.drawImage(src.img, 0, 0, pic.width, pic.height);
        else { const g = x.createLinearGradient(0, 0, pic.width, pic.height); g.addColorStop(0, '#7fb0d8'); g.addColorStop(0.5, '#d9a37c'); g.addColorStop(1, '#3f6b45'); x.fillStyle = g; x.fillRect(0, 0, pic.width, pic.height); }
        return pic;
      },
    };
  }

  #edit(fn, tag) { this.store.edit(() => { fn(); }, tag && `${this.store.sel}:${tag}`); }
  #seal() {
    this.store.seal();
    if (this.#stale) this.#draw();
  }

  /** 選んだものに合わせて、見出しとボタンを入れ替える */
  #show() {
    const { store } = this, s = store.picked, m = s && store.mediaOf(s.o.media);
    const kind = s ? (s.cut ? 'cut' : `${s.list}:${s.o.kind}:${!!s.o.emoji}`) : 'none';
    const ids = s ? tabsOf(s, m) : [];
    document.getElementById('app').classList.toggle('has-sel', !!s);
    const before = this.tab;
    if (s) this.tab = this.open && ids.includes(before) ? before : ids.includes(this.#last.get(kind)) ? this.#last.get(kind) : ids[0];
    else this.tab = this.#tool || 'project';
    if (this.open && !(s ? ids.includes(before) : this.#tool)) this.close();
    this.kind = kind;
    const [title, sub] = s ? titleOf(s, m) : this.#tool ? [SECTIONS[this.#tool].name, ''] : ['動画全体の設定', ''];
    this.title.textContent = title;
    this.sub.textContent = sub;
    this.root.classList.toggle('plain', !s && !this.#tool);
    this.tabs.replaceChildren(...ids.map((id) => {
      const b = btn(SECTIONS[id].icon, SECTIONS[id].name, () => (this.open && this.tab === id ? this.close() : this.show(id)), { class: 'tab' });
      b.dataset.tab = id;
      return b;
    }));
    this.acts.replaceChildren(...actsOf(s, this.actions).map(([ic, name, run, cls]) => btn(ic, name, run, { class: 'act ' + (cls || '') })));
    this.tabs.parentElement.scrollLeft = 0;
    this.#draw();
  }

  /** 項目を開く（スマホではせり上げる） */
  show(id) {
    this.tab = id;
    this.#last.set(this.kind, id);
    this.open = true;
    document.getElementById('app').classList.add('sheet-open');
    this.#draw();
    this.sheetBody.scrollTop = 0;
  }

  /** スタンプ選びや画面の形など、何も選んでいないときの項目を開く */
  showTool(id) {
    this.#tool = id;
    if (this.store.sel) this.store.select(null); else this.#show();
    this.show(id);
  }

  close() {
    this.open = false;
    document.getElementById('app').classList.remove('sheet-open');
    if (this.sheet.contains(document.activeElement)) document.activeElement.blur();
    if (this.#tool && !this.store.sel && !this.wide) { this.#tool = null; this.tab = 'project'; }
  }

  #draw() {
    const { store } = this, def = SECTIONS[this.tab];
    this.#stale = false;
    if (!store.p || !def || (!def.tool && !store.picked)) { this.sheetBody.replaceChildren(); this.#kit = null; return; }
    const c = this.#context(), at = this.sheetBody.scrollTop;
    const kit = new PanelKit({ edit: (fn, tag) => this.#edit(fn, tag), seal: () => this.#seal() });
    this.#kit = kit;
    this.ctx = c;
    this.#key = this.#keyNow();
    this.sheetName.textContent = def.name;
    this.sheetBody.replaceChildren(...def.body(kit, c).flat().filter(Boolean));
    this.sheetBody.scrollTop = at;
    for (const b of this.tabs.children) b.setAttribute('aria-pressed', String(b.dataset.tab === this.tab));
  }

  #keyNow() {
    const def = SECTIONS[this.tab];
    return [this.tab, this.store.sel, def?.key && this.store.picked ? def.key(this.ctx) : ''].join('|');
  }

  #changed() {
    const { store } = this;
    if (!this.#kit || !store.p || (!SECTIONS[this.tab].tool && !store.picked)) return;
    if (this.#keyNow() === this.#key) this.#kit.sync();
    // つまみを動かしている最中に作り直すと操作が切れるので、手を離してからにする
    else if (this.#kit.busy) { this.#stale = true; this.#kit.sync(); } else this.#draw();
  }

  /** 文字の入力欄に移る */
  focusText() {
    this.show('text');
    const area = this.sheetBody.querySelector('textarea');
    area.focus();
    // 最初の見本の文字はそのまま打ち替えられるように、書いたあとの文字は続きから直せるようにする
    if (area.value === SAMPLE) area.select(); else area.setSelectionRange(area.value.length, area.value.length);
  }
}

/** パネルだけで使う細かな部品を足したもの */
class PanelKit extends Kit {
  note(text) { return h('p', { class: 'note' }, text); }
  row(...kids) { return h('div', { class: 'row' }, kids); }
  /** 値に合わせて変わる説明文 */
  text(get) {
    const el = h('p', { class: 'note' });
    this.track(() => { el.textContent = get(); });
    return el;
  }
}
