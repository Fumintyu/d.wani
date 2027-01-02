// えらぶだけで使える見た目の一覧（文字の飾り・テロップのひな形・スタンプ・色）

import { CAP_STYLE, newClip, TEXT } from './model.js';
import { baseOf } from './scene.js';
import { nearFrame } from './time.js';
import { uid } from './util.js';

// ---- 文字の飾り ------------------------------------------------------------

/** 飾りとして入れ替える項目（文章や大きさは変えない） */
export const STYLE_KEYS = ['font', 'italic', 'under', 'color', 'color2', 'ga', 'l1', 'l1w', 'l2', 'l2w', 'sh', 'shc', 'sha', 'shd', 'shb', 'bg', 'bgo', 'bgr', 'bgx', 'bgy', 'bgl', 'ls'];
const PLAIN = Object.fromEntries(STYLE_KEYS.map((k) => [k, TEXT[k]]));
const st = (id, cat, name, t) => ({ id, cat, name, t: { ...PLAIN, ...t } });
export const TEXT_STYLES = [
  st('plain', '基本', 'シンプル', { sh: 55 }),
  st('edge', '基本', '白に黒ふち', { l1w: 11 }),
  st('edgeb', '基本', '黒に白ふち', { color: '#1b1b1b', l1: '#ffffff', l1w: 11 }),
  st('softshadow', '基本', 'やわらかい影', { sh: 90, shd: 0, shb: 30 }),
  st('sheet', '基本', '黒ざぶとん', { bg: '#111111', bgo: 78, bgr: 18 }),
  st('paper', '基本', '白ざぶとん', { color: '#1b1b1b', bg: '#ffffff', bgo: 94, bgr: 40 }),
  st('line', '基本', '行ごとの帯', { bg: '#111111', bgo: 88, bgr: 0, bgx: 24, bgy: 10, bgl: true }),
  st('linew', '基本', '行ごとの白帯', { color: '#1b1b1b', bg: '#ffffff', bgo: 96, bgr: 6, bgx: 24, bgy: 10, bgl: true }),
  st('yellow', 'バラエティー', 'ツッコミ', { font: 'dela', color: '#ffe53b', l1: '#111111', l1w: 10 }),
  st('red', 'バラエティー', 'ドーン', { font: 'dela', l1: '#e0201b', l1w: 9, l2: '#ffffff', l2w: 6 }),
  st('blue', 'バラエティー', 'さわやか', { font: 'round', l1: '#1670d4', l1w: 9, l2: '#ffffff', l2w: 6 }),
  st('pink', 'バラエティー', 'かわいい', { font: 'pop', color: '#ff5f9e', l1: '#ffffff', l1w: 9, l2: '#ff9cc4', l2w: 5 }),
  st('wani', 'バラエティー', 'ワニ', { font: 'pop', color: '#3f9a63', l1: '#fffdf2', l1w: 9, l2: '#20402e', l2w: 5 }),
  st('fire', 'バラエティー', '炎', { font: 'reggae', color: '#fff27a', color2: '#ff3b1f', l1: '#5a0a00', l1w: 8, l2: '#ffb347', l2w: 4 }),
  st('gold', 'バラエティー', '金', { font: 'black', color: '#fff6c8', color2: '#c98a16', l1: '#4a2c00', l1w: 7, l2: '#ffe9a8', l2w: 3, sh: 60 }),
  st('silver', 'バラエティー', '銀', { font: 'black', color: '#ffffff', color2: '#8e9aa6', l1: '#26303a', l1w: 7, l2: '#e8eef4', l2w: 3, sh: 60 }),
  st('rainbow', 'バラエティー', 'グラデ', { font: 'dela', color: '#ff5fa2', color2: '#4fb4ff', ga: 0, l1: '#ffffff', l1w: 9, l2: '#4b3b8f', l2w: 5 }),
  st('solid', 'バラエティー', '立体', { font: 'dela', color: '#ffe53b', l1: '#1b1b1b', l1w: 7, sh: 100, shc: '#e0201b', sha: 45, shd: 14, shb: 0 }),
  st('sad', 'バラエティー', 'しょんぼり', { font: 'hand', color: '#dfe9ff', l1: '#3b4a73', l1w: 9 }),
  st('shout', 'バラエティー', 'さけび', { font: 'rock', italic: true, color: '#ffffff', color2: '#ffe53b', l1: '#111111', l1w: 11, l2: '#e0201b', l2w: 5 }),
  st('tape', 'おしゃれ', 'マーカー', { font: 'marker', color: '#1b1b1b', bg: '#ffe53b', bgo: 100, bgr: 0, bgy: 6, bgl: true }),
  st('thin', 'おしゃれ', '細く広く', { font: 'thin', ls: 180, sh: 40 }),
  st('vlog', 'おしゃれ', 'Vlog', { font: 'hand', color: '#fffdf2', sh: 70, shd: 2, shb: 14 }),
  st('cafe', 'おしゃれ', 'カフェ', { font: 'kiwi', color: '#5b3a24', bg: '#fbf3e4', bgo: 95, bgr: 60, bgx: 50 }),
  st('mag', 'おしゃれ', '雑誌', { font: 'playfair', color: '#ffffff', ls: 20, sh: 45 }),
  st('mint', 'おしゃれ', 'ミント', { font: 'zenmaru', color: '#ffffff', l1: '#39b9a5', l1w: 10 }),
  st('sunset', 'おしゃれ', '夕やけ', { font: 'mont', color: '#ffd36e', color2: '#ff5f7a', sh: 50 }),
  st('outline', 'おしゃれ', '線だけ', { font: 'black', color: '#1b1b1b', l1: '#ffffff', l1w: 4 }),
  st('movie', '映画・和風', '映画の字幕', { font: 'mincho', sh: 85 }),
  st('title', '映画・和風', '映画の題名', { font: 'serif', ls: 260, sh: 60, shb: 30, shd: 0 }),
  st('wafu', '映画・和風', '和風', { font: 'brush', color: '#1b1b1b', l1: '#fffdf2', l1w: 10 }),
  st('seal', '映画・和風', '朱印', { font: 'yuji', color: '#ffffff', bg: '#b3261e', bgo: 100, bgr: 8 }),
  st('horror', '映画・和風', 'こわい話', { font: 'reggae', color: '#c81414', l1: '#0c0000', l1w: 7, sh: 90, shc: '#ff0000', shb: 30, shd: 0 }),
  st('old', '映画・和風', '昭和', { font: 'zenold', color: '#fff3cf', l1: '#8f1d14', l1w: 9 }),
  st('neon', 'デジタル', 'ネオン青', { font: 'mont', color: '#eaffff', l1: '#38e8ff', l1w: 2, sh: 100, shc: '#18c8ff', shd: 0, shb: 44 }),
  st('neonp', 'デジタル', 'ネオン桃', { font: 'mont', color: '#fff0fb', l1: '#ff5fd2', l1w: 2, sh: 100, shc: '#ff2fb0', shd: 0, shb: 44 }),
  st('game', 'デジタル', 'RPG', { font: 'dot', bg: '#0a1a5c', bgo: 95, bgr: 8 }),
  st('pixel', 'デジタル', 'ゲーム', { font: 'press', color: '#ffe53b', sh: 100, shc: '#e0201b', sha: 45, shd: 10, shb: 0 }),
  st('cyber', 'デジタル', 'サイバー', { font: 'orbitron', color: '#00ffd0', color2: '#0098ff', ls: 60, sh: 90, shc: '#00b4ff', shd: 0, shb: 26 }),
  st('term', 'デジタル', '端末', { font: 'dot', color: '#58ff7a', bg: '#06110a', bgo: 92, bgr: 4 }),
  st('sport', 'ニュース・スポーツ', 'スポーツ', { font: 'anton', italic: true, color: '#ffffff', l1: '#d3121a', l1w: 8 }),
  st('news', 'ニュース・スポーツ', 'ニュース', { font: 'gothic', bg: '#0b2f6b', bgo: 96, bgr: 0 }),
  st('alert', 'ニュース・スポーツ', '速報', { font: 'black', bg: '#c4161c', bgo: 100, bgr: 0 }),
  st('score', 'ニュース・スポーツ', '得点', { font: 'bebas', color: '#111111', bg: '#ffd23e', bgo: 100, bgr: 10 }),
];
/** 文字の飾りだけを取り出す・当てはめる */
export const styleOf = (t) => Object.fromEntries(STYLE_KEYS.map((k) => [k, t[k]]));

// ---- 色 --------------------------------------------------------------------

export const COLORS = [
  '#ffffff', '#d9dcda', '#9aa39c', '#5c635e', '#1b1b1b', '#000000', '#e0201b', '#ff7a2f', '#ffb52e', '#ffe53b', '#9bd13c', '#3f9a63',
  '#19b5a5', '#35c6f0', '#1670d4', '#2b3f8c', '#6a4ce8', '#b04ae0', '#ff5f9e', '#ffb3cf', '#8a5a3b', '#d8b48c', '#f4e6cf', '#20402e',
];
/** クリップにつける目印の色 */
export const LABELS = [
  ['', 'なし'], ['#5b8def', '青'], ['#7c6cf0', 'すみれ'], ['#c061d8', 'むらさき'], ['#e0609a', '桃'], ['#e0584f', '赤'], ['#e08a3c', 'だいだい'], ['#d9b53a', '黄'], ['#84b84c', '若草'], ['#46a86e', '緑'], ['#3fa9a5', '青緑'], ['#8a938d', '灰'],
];

// ---- スタンプ --------------------------------------------------------------

export const STAMPS = [
  ...'🐊🐢🐸🐶🐱🐰🐻🐼🐤🦖🦁🐷🐵🐙🦀🐟',
  ...'😂🤣😊😍🥺😭😱😡🤔😴🥳😎🤯🙄😇👻😋🤩🤢🥶',
  ...'👍👎👏🙏💪👉👈👆👇✌👀💦💤💢💥💯🙌🤝🫶',
  ...'❤💔✨⭐🌟🔥🎉🎊🎁🎂🎵🎬📸🏆👑💡💎🎯🎮🎤',
  ...'🍜🍣🍙🍕🍰🍺☕🍎🌸🌻🍁⛄🌈☀☔⚡🌙🌍🌊⛰',
  ...'⭕❌❗❓⚠🆕🆗🔰💰🚗✈🏠🎓📚💻📣📍⏰✅➡',
].map((c) => (c.length === 1 || '❤✌'.includes(c) ? c + '\uFE0F' : c));

// ---- テロップのひな形 --------------------------------------------------------
// 文字と図形を組み合わせたもの。置いたあとは、ふつうのクリップとして1つずつ直せる。
//
// make(k) の k … W・H（画面の大きさ。短い辺が100）、text・shape（部品を作る）、n（秒 → コマ数）
// 位置 x・y は画面の中央からの距離（短い辺を100とした値）

const styled = (id) => TEXT_STYLES.find((x) => x.id === id).t;
export const TEMPLATES = [
  { id: 'lower1', cat: '名前・場所', name: '名前（しま）', sec: 4, make: (k) => { const x = -k.W / 2 + 7, y = k.H / 2 - 20; return [k.shape('rect', { w: 1, h: 13, fill: '#ff6a5c' }, { x, y, ai: k.in('fade', 0.3) }), k.text('山田 わに子', { ...styled('plain'), size: 7, align: 'left' }, { x: x + 2.4, y: y - 2.6, ax: -0.5, ai: k.in('left', 0.5), ao: k.in('fade', 0.3) }), k.text('ワニ博士', { ...styled('plain'), font: 'thin', size: 3.6, align: 'left', ls: 60 }, { x: x + 2.6, y: y + 4.6, ax: -0.5, ai: k.in('left', 0.8), ao: k.in('fade', 0.3) })]; } },
  { id: 'lower2', cat: '名前・場所', name: '名前（帯）', sec: 4, make: (k) => { const x = -k.W / 2 + 6, y = k.H / 2 - 20; return [k.text('ワニ博士', { ...styled('linew'), font: 'gothic', size: 3.4, align: 'left', color: '#ffffff', bg: '#3f9a63', bgo: 100, bgr: 0 }, { x, y: y - 7.3, ax: -0.5, ai: k.in('wipe', 0.4), ao: k.in('wipe', 0.3) }), k.text('山田 わに子', { ...styled('linew'), font: 'black', size: 7, align: 'left', bgr: 0, bgx: 30, bgy: 14 }, { x, y, ax: -0.5, ai: k.in('wipe', 0.6), ao: k.in('wipe', 0.3) })]; } },
  { id: 'place', cat: '名前・場所', name: '場所', sec: 4, make: (k) => [k.text('📍', { emoji: true, size: 6 }, { x: -k.W / 2 + 9, y: -k.H / 2 + 11, ai: k.in('drop', 0.7), ao: k.in('fade', 0.3) }), k.text('大阪府 豊中市', { ...styled('plain'), font: 'mincho', size: 5.4, ls: 80, align: 'left' }, { x: -k.W / 2 + 14, y: -k.H / 2 + 11, ax: -0.5, ai: { ...k.in('fade', 0.9), by: 'char' }, ao: k.in('fade', 0.3) })] },
  { id: 'corner', cat: '名前・場所', name: '右上のコーナー名', sec: 8, make: (k) => [k.text('今日のワニ', { ...styled('linew'), font: 'round', color: '#ffffff', size: 4.2, bg: '#e0201b', bgo: 100, bgr: 60, bgx: 50, bgy: 24, align: 'right' }, { x: k.W / 2 - 5, y: -k.H / 2 + 8, ax: 0.5, ai: k.in('right', 0.5), ao: k.in('right', 0.4) })] },
  { id: 'title1', cat: 'タイトル', name: 'センター', sec: 5, make: (k) => [k.shape('rect', { w: 60, h: 0.5, fill: '#ffffff' }, { y: -11, ai: k.in('flip', 0.8), ao: k.in('fade', 0.4) }), k.text('タイトル', { ...styled('plain'), font: 'black', size: 13 }, { ai: k.in('rise', 0.7), ao: k.in('fade', 0.4) }), k.text('SUBTITLE', { ...styled('plain'), font: 'mont', size: 3.6, ls: 400 }, { y: 11, ai: k.in('fade', 1.2), ao: k.in('fade', 0.4) })] },
  { id: 'title2', cat: 'タイトル', name: '映画ふう', sec: 6, make: (k) => [k.text('遠い日の記憶', { ...styled('title'), size: 9 }, { ai: { ...k.in('blur', 1.8), by: 'char' }, ao: k.in('blur', 1), key: { sx: [[0, 100], [6, 108]] } })] },
  { id: 'title3', cat: 'タイトル', name: 'バラエティー', sec: 4, make: (k) => [k.shape('burst', { w: 110, h: 46, pts: 22, inner: 82, fill: '#ffe53b', line: '#1b1b1b', lw: 0.8 }, { ai: k.in('bounce', 0.6), ao: k.in('pop', 0.3) }), k.text('大発表！', { ...styled('red'), size: 17 }, { rot: -4, ai: { ...k.in('bounce', 0.9), by: 'char' }, ao: k.in('pop', 0.3), al: { type: 'pulse', sp: 1 } })] },
  { id: 'chapter', cat: 'タイトル', name: '章のはじまり', sec: 4, make: (k) => [k.text('01', { ...styled('outline'), font: 'mont', size: 30, color: '#3f9a63', l1w: 0 }, { x: -k.W * 0.26, ai: k.in('fade', 0.6), ao: k.in('fade', 0.4), op: 85 }), k.text('はじめに', { ...styled('plain'), font: 'black', size: 11, align: 'left' }, { x: -k.W * 0.26 + 14, y: 2, ax: -0.5, ai: k.in('right', 0.6), ao: k.in('fade', 0.4) })] },
  { id: 'vertical', cat: 'タイトル', name: 'たて書き', sec: 5, make: (k) => [k.text('春のおとずれ', { ...styled('movie'), font: 'zenold', size: 9, vert: true, ls: 160, wrap: 80 }, { x: k.W * 0.3, ai: { ...k.in('fade', 2), by: 'char' }, ao: k.in('fade', 0.8) })] },
  { id: 'glitch', cat: 'タイトル', name: 'グリッチ', sec: 3, make: (k) => [k.text('GAME START', { ...styled('cyber'), size: 12 }, { fx: [{ id: uid(), type: 'glitch', on: true, p: { amt: 60, sp: 12, often: 75 } }], ai: k.in('zoom', 0.3), ao: k.in('flip', 0.2) })] },
  { id: 'news', cat: 'テレビふう', name: 'ニュース速報', sec: 6, make: (k) => { const y = k.H / 2 - 11; return [k.shape('rect', { w: k.W, h: 13, fill: '#0b2f6b' }, { y, op: 94, ai: k.in('rise', 0.4) }), k.text('速報', { ...styled('alert'), size: 5.4, bgx: 50, bgy: 40 }, { x: -k.W / 2 + 12, y, ai: k.in('fade', 0.5), al: null }), k.text('ワニ、ついに空を飛ぶ', { ...styled('plain'), sh: 0, size: 5.4, align: 'left' }, { x: -k.W / 2 + 24, y, ax: -0.5, ai: { ...k.in('type', 1.2) } })]; } },
  { id: 'quiz', cat: 'テレビふう', name: 'クイズ', sec: 6, make: (k) => { const wide = k.W > 130, x = wide ? -k.W / 2 + 22 : 0, y = wide ? -6 : -26; return [k.shape('ellipse', { w: 26, h: 26, fill: '#1670d4', line: '#ffffff', lw: 1.4 }, { x, y, ai: k.in('bounce', 0.7) }), k.text('Q', { ...styled('plain'), font: 'mont', size: 18, sh: 0 }, { x, y, ai: k.in('bounce', 0.7) }), k.text('ワニの歯は\n何本あるでしょう？', { ...styled('blue'), size: 8.5, align: wide ? 'left' : 'center' }, { x: wide ? x + 18 : 0, y: wide ? y : 4, ax: wide ? -0.5 : 0, ai: { ...k.in('pop', 1), by: 'char' } })]; } },
  { id: 'count', cat: 'テレビふう', name: 'カウントダウン', sec: 5, make: (k) => [5, 4, 3, 2, 1].map((v, i) => k.text(String(v), { ...styled('yellow'), font: 'mont', size: 40 }, { f: k.n(i), n: k.n(1), ai: k.in('zoom', 0.25), ao: k.in('fade', 0.25), same: true })) },
  { id: 'credits', cat: 'テレビふう', name: 'エンドロール', sec: 12, make: (k) => [k.text('監督\n山田 わに子\n\n撮影\n佐藤 わに太\n\n音楽\n鈴木 がぶり\n\n出演\nワニ博士\n\n\nおしまい', { ...styled('plain'), font: 'serif', size: 5, lh: 170 }, { key: { y: [[0, 1.1], [12, -1.1]] } })] },
  { id: 'rec', cat: 'テレビふう', name: '録画中（REC）', sec: 8, make: (k) => { const w = k.W - 12, h = k.H - 12, q = (sx, sy) => k.shape('path', { w: 9, h: 9, fo: 0, lw: 0.5, open: true, path: [{ x: sx ? 1 : 0, y: sy ? 0 : 1 }, { x: sx ? 1 : 0, y: sy ? 1 : 0 }, { x: sx ? 0 : 1, y: sy ? 1 : 0 }] }, { x: (sx ? 1 : -1) * (w / 2 - 4.5), y: (sy ? 1 : -1) * (h / 2 - 4.5) }); return [q(0, 0), q(1, 0), q(0, 1), q(1, 1), k.shape('ellipse', { w: 3, h: 3, fill: '#ff2a2a' }, { x: -k.W / 2 + 13, y: -k.H / 2 + 13, al: { type: 'blink', sp: 1 } }), k.text('REC', { ...styled('plain'), font: 'oswald', size: 4.4, sh: 0, align: 'left' }, { x: -k.W / 2 + 16, y: -k.H / 2 + 13, ax: -0.5 })]; } },
  { id: 'sub', cat: '配信・SNS', name: 'チャンネル登録', sec: 4, make: (k) => { const y = k.H / 2 - 16; return [k.shape('rect', { w: 46, h: 12, r: 100, fill: '#e0201b', sh: 50 }, { y, ai: k.in('bounce', 0.7), ao: k.in('pop', 0.3), al: { type: 'pulse', sp: 0.7 } }), k.text('🔔 チャンネル登録', { ...styled('plain'), font: 'gothic', sh: 0, size: 4.8 }, { y, ai: k.in('bounce', 0.7), ao: k.in('pop', 0.3), al: { type: 'pulse', sp: 0.7 } })]; } },
  { id: 'good', cat: '配信・SNS', name: '高評価', sec: 3, make: (k) => [k.text('👍', { emoji: true, size: 20 }, { x: -k.W / 2 + 20, y: k.H / 2 - 22, ai: k.in('bounce', 0.7), ao: k.in('pop', 0.3), al: { type: 'swing', sp: 1.4 } }), k.text('高評価おねがいします', { ...styled('wani'), size: 6.4, align: 'left' }, { x: -k.W / 2 + 33, y: k.H / 2 - 20, ax: -0.5, ai: k.in('left', 0.5), ao: k.in('fade', 0.3) })] },
  { id: 'point', cat: '配信・SNS', name: 'ここがポイント', sec: 4, make: (k) => [k.shape('bubble', { w: 62, h: 24, r: 60, fill: '#ffffff', line: '#3f9a63', lw: 1 }, { y: -k.H * 0.24, ai: k.in('pop', 0.4), ao: k.in('pop', 0.3) }), k.text('ここがポイント！', { font: 'pop', size: 6, color: '#20402e' }, { y: -k.H * 0.24 - 2, ai: k.in('pop', 0.5), ao: k.in('pop', 0.3) })] },
  { id: 'don', cat: '配信・SNS', name: 'ドーン（集中線）', sec: 2, make: (k) => [k.shape('focus', { w: k.W, h: k.H, pts: 9, inner: 62, fill: '#111111' }, { al: { type: 'shake', sp: 1 }, sx: 106 }), k.text('ドーン！', { ...styled('shout'), size: 24 }, { rot: -6, ai: k.in('zoom', 0.25), al: { type: 'shake', sp: 1 } })] },
  { id: 'versus', cat: '配信・SNS', name: '対決（VS）', sec: 4, make: (k) => { const wide = k.W > 130, x = wide ? k.W * 0.27 : 12, y = wide ? 0 : 27; return [k.text('ワニ', { ...styled('red'), size: 17 }, { x: -x, y: -y, ai: k.in('left', 0.4) }), k.text('カメ', { ...styled('blue'), font: 'dela', size: 17 }, { x, y, ai: k.in('right', 0.4) }), k.text('VS', { ...styled('gold'), font: 'mont', size: 20 }, { ai: k.in('zoom', 0.5), rot: -6 })]; } },
  { id: 'end', cat: '配信・SNS', name: '終わりの画面', sec: 10, make: (k) => [k.text('ご視聴ありがとうございました', { ...styled('plain'), font: 'round', size: 6.4, sh: 0 }, { y: -k.H * 0.36, ai: k.in('fade', 0.6) }), ...[-1, 1].map((d) => k.shape('rect', { w: 58, h: 32.6, r: 8, fo: 18, fill: '#ffffff', line: '#ffffff', lw: 0.5, dash: true }, { x: k.W > 130 ? d * 34 : 0, y: k.W > 130 ? 4 : d * 20 + 6, ai: k.in('pop', 0.5) }))] },
];
/** ひな形からクリップを作る。同じ組（grp）になる */
export function fromTemplate(id, s, at = 0) {
  const d = TEMPLATES.find((x) => x.id === id), b = baseOf(s) * 10.8, W = s.w / b, H = s.h / b, n = (sec) => Math.max(1, nearFrame(sec, s.fps)), all = n(d.sec), grp = uid();
  const put = (kind, name, body, { x = 0, y = 0, key = {}, same, ...o }) => {
    const c = newClip(kind, { f: 0, n: all, name, grp, ...body, x: x / W, y: y / H, ...o });
    for (const q in key) c.k[q] = key[q].map(([t, v]) => ({ t: n(t) * (t ? 1 : 0), v, e: null }));
    c.f += at;
    return c;
  };
  return d.make({ W, H, n: (sec) => nearFrame(sec, s.fps), in: (type, sec) => ({ type, n: n(sec) }), text: (str, t, o = {}) => put('text', str.split('\n')[0], { t: { ...TEXT, ...t, s: str } }, o), shape: (type, q, o = {}) => put('shape', '図形', { s: { type, ...q } }, o) });
}

/** 字幕の見た目の見本 */
export const CAP_STYLES = [
  ['基本', {}], ['黒い帯', { l1w: 0, bg: '#000000', bgo: 72, bgr: 6, bgx: 30, bgy: 12, bgl: true }], ['黄色', { color: '#ffe53b' }], ['映画', { font: 'mincho', l1w: 0, sh: 90 }], ['まる文字', { font: 'round', l1: '#1670d4', l1w: 12 }], ['白い帯', { color: '#1b1b1b', l1w: 0, bg: '#ffffff', bgo: 92, bgr: 10, bgx: 30, bgy: 12, bgl: true }], ['大きく', { font: 'dela', size: 8, l1w: 12 }], ['たて長動画むけ', { font: 'black', size: 7.5, l1w: 13, pos: 74 }],
].map(([name, p]) => ({ name, st: { ...CAP_STYLE, ...p } }));
