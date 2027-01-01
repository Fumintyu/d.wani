// えらぶだけで使える見た目の一覧（書体・文字の飾り・フィルター・切り替え効果など）

// ---- 書体 ------------------------------------------------------------------
// Google Fonts から、使うときに、使う文字の分だけ読み込む

const GOTHIC = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif';
const MARU = '"Hiragino Maru Gothic ProN",' + GOTHIC;
const MINCHO = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif';

export const FONTS = [
  { id: 'gothic', name: 'ゴシック', family: 'Noto Sans JP', weight: 700, rest: GOTHIC },
  { id: 'black', name: '極太ゴシック', family: 'Noto Sans JP', weight: 900, rest: GOTHIC },
  { id: 'round', name: 'まるゴシック', family: 'M PLUS Rounded 1c', weight: 800, rest: MARU },
  { id: 'dela', name: 'どっしり', family: 'Dela Gothic One', weight: 400, rest: GOTHIC },
  { id: 'pop', name: 'ポップ', family: 'Mochiy Pop One', weight: 400, rest: MARU },
  { id: 'rock', name: 'ロック', family: 'RocknRoll One', weight: 400, rest: GOTHIC },
  { id: 'reggae', name: '熱血', family: 'Reggae One', weight: 400, rest: GOTHIC },
  { id: 'mincho', name: '明朝', family: 'Shippori Mincho', weight: 800, rest: MINCHO },
  { id: 'brush', name: '筆', family: 'Yuji Boku', weight: 400, rest: MINCHO },
  { id: 'hand', name: '手書き', family: 'Klee One', weight: 600, rest: MARU },
  { id: 'marker', name: 'マジックペン', family: 'Yusei Magic', weight: 400, rest: MARU },
  { id: 'hachi', name: 'まるもじ', family: 'Hachi Maru Pop', weight: 400, rest: MARU },
  { id: 'dot', name: 'ゲーム', family: 'DotGothic16', weight: 400, rest: GOTHIC },
];
export const fontOf = (id) => FONTS.find((f) => f.id === id) || FONTS[0];
const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
export const fontCss = (o, px) => {
  if (o.emoji) return `${px}px ${EMOJI}`;
  const f = fontOf(o.font);
  return `${f.weight} ${px}px "${f.family}",${f.rest}`;
};

// ---- 文字の飾り ------------------------------------------------------------

const plain = { line1: '#000000', line1w: 0, line2: '#ffffff', line2w: 0, shadow: 0, bg: '', bgA: 0.85, bgR: 0.2 };
export const TEXT_STYLES = [
  { id: 'edge', name: '黒ふち', s: { ...plain, font: 'black', color: '#ffffff', line1: '#111111', line1w: 9 } },
  { id: 'soft', name: 'シンプル', s: { ...plain, font: 'gothic', color: '#ffffff', shadow: 0.6 } },
  { id: 'white', name: '白ふち', s: { ...plain, font: 'black', color: '#1b1b1b', line1: '#ffffff', line1w: 9 } },
  { id: 'yellow', name: 'ツッコミ', s: { ...plain, font: 'dela', color: '#ffe53b', line1: '#111111', line1w: 9 } },
  { id: 'red', name: 'ドーン', s: { ...plain, font: 'dela', color: '#ffffff', line1: '#e0201b', line1w: 9, line2: '#ffffff', line2w: 6 } },
  { id: 'blue', name: 'さわやか', s: { ...plain, font: 'round', color: '#ffffff', line1: '#1670d4', line1w: 9, line2: '#ffffff', line2w: 6 } },
  { id: 'pink', name: 'かわいい', s: { ...plain, font: 'pop', color: '#ff5f9e', line1: '#ffffff', line1w: 9, line2: '#ff9cc4', line2w: 5 } },
  { id: 'wani', name: 'ワニ', s: { ...plain, font: 'pop', color: '#3f9a63', line1: '#fffdf2', line1w: 9, line2: '#20402e', line2w: 5 } },
  { id: 'sheet', name: '黒ざぶとん', s: { ...plain, font: 'gothic', color: '#ffffff', bg: '#111111', bgA: 0.78, bgR: 0.12 } },
  { id: 'paper', name: '白ざぶとん', s: { ...plain, font: 'gothic', color: '#1b1b1b', bg: '#ffffff', bgA: 0.94, bgR: 0.3 } },
  { id: 'tape', name: 'マーカー', s: { ...plain, font: 'marker', color: '#1b1b1b', bg: '#ffe53b', bgA: 1, bgR: 0 } },
  { id: 'movie', name: '映画の字幕', s: { ...plain, font: 'mincho', color: '#ffffff', shadow: 0.85 } },
  { id: 'horror', name: 'こわい話', s: { ...plain, font: 'reggae', color: '#c81414', line1: '#0c0000', line1w: 7, shadow: 0.9 } },
  { id: 'game', name: 'RPG', s: { ...plain, font: 'dot', color: '#ffffff', line1: '#ffffff', bg: '#0a1a5c', bgA: 0.95, bgR: 0.08 } },
];

// ---- 色 --------------------------------------------------------------------

export const COLORS = [
  '#ffffff', '#1b1b1b', '#e0201b', '#ff7a2f', '#ffe53b', '#3f9a63',
  '#19b5a5', '#1670d4', '#6a4ce8', '#ff5f9e', '#8a5a3b', '#9aa39c',
];

// ---- フィルターと色の調整 --------------------------------------------------
// 数値の意味は gl.js のシェーダーと対応している

export const FILTERS = [
  { id: 'none', name: 'なし', p: {} },
  { id: 'vivid', name: 'あざやか', p: { con: 0.14, sat: 0.4, bri: 0.02 } },
  { id: 'food', name: 'おいしそう', p: { temp: 0.22, sat: 0.3, bri: 0.08, con: 0.06 } },
  { id: 'warm', name: 'あたたか', p: { temp: 0.4, sat: 0.08, bri: 0.03 } },
  { id: 'cool', name: 'すずしげ', p: { temp: -0.4, con: 0.05, bri: 0.02 } },
  { id: 'soft', name: 'ふんわり', p: { bri: 0.1, con: -0.14, sat: -0.08, fade: 0.35, temp: 0.08 } },
  { id: 'film', name: 'フィルム', p: { con: 0.1, sat: -0.12, fade: 0.4, temp: 0.16, vig: 0.3, grain: 0.35 } },
  { id: 'cinema', name: 'シネマ', p: { con: 0.18, sat: -0.05, split: 0.7, vig: 0.3 } },
  { id: 'retro', name: 'なつかし', p: { fade: 0.6, temp: 0.3, sat: -0.28, vig: 0.22 } },
  { id: 'sepia', name: 'セピア', p: { sepia: 0.9, fade: 0.15, vig: 0.28 } },
  { id: 'mono', name: 'モノクロ', p: { sat: -1, con: 0.12 } },
  { id: 'noir', name: 'ノワール', p: { sat: -1, con: 0.42, vig: 0.55, bri: -0.04 } },
  { id: 'night', name: '夜', p: { bri: -0.24, temp: -0.5, sat: -0.22, con: 0.1, vig: 0.4 } },
];
export const ADJUST = [
  { id: 'bri', name: '明るさ' },
  { id: 'con', name: 'コントラスト' },
  { id: 'sat', name: '鮮やかさ' },
  { id: 'temp', name: '色の温度' },
  { id: 'shad', name: '影の明るさ' },
  { id: 'sharp', name: 'くっきり', min: 0 },
  { id: 'vig', name: '四隅を暗く', min: 0 },
];

/** フィルターと手動の調整を足し合わせる。何もしなくてよければ null */
export function colorParams(o) {
  const out = {};
  const f = FILTERS.find((x) => x.id === o.filter);
  for (const [k, v] of Object.entries(f?.p || {})) out[k] = v * (o.famt ?? 1);
  for (const [k, v] of Object.entries(o.adj || {})) out[k] = (out[k] || 0) + v;
  return Object.values(out).some((v) => Math.abs(v) > 0.002) ? out : null;
}

// ---- 場面の切り替え --------------------------------------------------------

export const TRANSITIONS = [
  { id: 'none', name: 'なし' },
  { id: 'dissolve', name: 'とけこむ', dur: 0.7 },
  { id: 'black', name: '暗くなる', dur: 1 },
  { id: 'white', name: '白くなる', dur: 0.8 },
  { id: 'slide', name: 'スライド', dur: 0.5 },
  { id: 'cover', name: 'かぶさる', dur: 0.5 },
  { id: 'wipe', name: 'ワイプ', dur: 0.6 },
  { id: 'iris', name: 'まる', dur: 0.8 },
  { id: 'zoom', name: 'ズーム', dur: 0.5 },
  { id: 'bite', name: 'ガブッ', dur: 0.9 },
];

// ---- 動き ------------------------------------------------------------------

export const MOVES = [
  { id: 'none', name: 'なし' },
  { id: 'in', name: 'ゆっくり寄る' },
  { id: 'out', name: 'ゆっくり引く' },
  { id: 'left', name: '左へ流れる' },
  { id: 'right', name: '右へ流れる' },
];
export const ANIM_IN = [
  { id: 'none', name: 'なし' },
  { id: 'fade', name: 'ふわっと' },
  { id: 'pop', name: 'ポンッ' },
  { id: 'rise', name: '下から' },
  { id: 'slide', name: '横から' },
  { id: 'type', name: '1文字ずつ', text: true },
];
export const ANIM_OUT = [
  { id: 'none', name: 'なし' },
  { id: 'fade', name: 'ふわっと' },
  { id: 'pop', name: 'しぼむ' },
  { id: 'rise', name: '下へ' },
  { id: 'slide', name: '横へ' },
];

// ---- スタンプ --------------------------------------------------------------

export const STAMPS = [
  ...'🐊🐢🐸🐶🐱🐰🐻🐼🐤🦖',
  ...'😂🤣😊😍🥺😭😱😡🤔😴🥳😎🤯🙄😇👻',
  ...'👍👎👏🙏💪👉👈👆👇✌👀💦💤💢💥💯',
  ...'❤💔✨⭐🌟🔥🎉🎊🎁🎂🎵🎬📸🏆👑💡',
  ...'🍜🍣🍙🍕🍰🍺☕🍎🌸🌻🍁⛄🌈☀☔⚡',
  ...'⭕❌❗❓⚠🆕🆗🔰💰🚗✈🏠🎓📚💻📣',
].map((c) => (c.length === 1 || '❤✌'.includes(c) ? c + '\uFE0F' : c));
