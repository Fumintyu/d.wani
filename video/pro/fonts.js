// 書体。Google Fonts から、使うときに、使う文字の分だけ読みこむ。
// 自分で入れた書体ファイル（file:素材のid）と、この端末にある書体（local:書体名）も使える。

const GOTHIC = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif';
const MARU = '"Hiragino Maru Gothic ProN",' + GOTHIC, MINCHO = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif', HAND = MARU;
const f = (id, name, family, weight, cat, rest) => ({ id, name, family, weight, cat, rest });

export const FONTS = [
  f('gothic', 'ゴシック', 'Noto Sans JP', 700, 'ゴシック', GOTHIC), f('black', '極太ゴシック', 'Noto Sans JP', 900, 'ゴシック', GOTHIC), f('thin', '細ゴシック', 'Noto Sans JP', 400, 'ゴシック', GOTHIC),
  f('zenkaku', '角ゴシック', 'Zen Kaku Gothic New', 900, 'ゴシック', GOTHIC), f('biz', 'ビジネスゴシック', 'BIZ UDPGothic', 700, 'ゴシック', GOTHIC), f('murecho', 'すっきりゴシック', 'Murecho', 700, 'ゴシック', GOTHIC), f('mplus', 'エムプラス', 'M PLUS 1p', 800, 'ゴシック', GOTHIC), f('stick', 'カクカク', 'Stick', 400, 'ゴシック', GOTHIC),
  f('round', 'まるゴシック', 'M PLUS Rounded 1c', 800, 'まる文字', MARU), f('zenmaru', 'やわらかまる', 'Zen Maru Gothic', 900, 'まる文字', MARU), f('kiwi', 'キウイまる', 'Kiwi Maru', 500, 'まる文字', MARU), f('kosugi', '小杉まる', 'Kosugi Maru', 400, 'まる文字', MARU), f('tsukimi', '月見まる', 'Tsukimi Rounded', 700, 'まる文字', MARU),
  f('dela', 'どっしり', 'Dela Gothic One', 400, 'バラエティー', GOTHIC), f('pop', 'ポップ', 'Mochiy Pop One', 400, 'バラエティー', MARU), f('rock', 'ロック', 'RocknRoll One', 400, 'バラエティー', GOTHIC), f('reggae', '熱血', 'Reggae One', 400, 'バラエティー', GOTHIC), f('potta', 'ぽってり', 'Potta One', 400, 'バラエティー', MARU), f('rampart', '立体', 'Rampart One', 400, 'バラエティー', GOTHIC), f('train', '線路', 'Train One', 400, 'バラエティー', GOTHIC), f('cherry', 'さくらんぼ', 'Cherry Bomb One', 400, 'バラエティー', MARU), f('daruma', 'だるま', 'Darumadrop One', 400, 'バラエティー', MARU), f('mono', 'モノマニアック', 'Monomaniac One', 400, 'バラエティー', GOTHIC), f('dot', 'ゲーム', 'DotGothic16', 400, 'バラエティー', GOTHIC),
  f('mincho', '明朝', 'Shippori Mincho', 800, '明朝・和風', MINCHO), f('serif', '本の明朝', 'Noto Serif JP', 700, '明朝・和風', MINCHO), f('zenold', 'オールド明朝', 'Zen Old Mincho', 900, '明朝・和風', MINCHO), f('antique', 'アンチック', 'Zen Antique', 400, '明朝・和風', MINCHO), f('kaisei', '解星', 'Kaisei Decol', 700, '明朝・和風', MINCHO), f('hina', 'ひな明朝', 'Hina Mincho', 400, '明朝・和風', MINCHO), f('brush', '筆', 'Yuji Boku', 400, '明朝・和風', MINCHO), f('yuji', '書道', 'Yuji Syuku', 400, '明朝・和風', MINCHO), f('tegomin', 'てごみん', 'New Tegomin', 400, '明朝・和風', MINCHO),
  f('hand', '手書き', 'Klee One', 600, '手書き', HAND), f('marker', 'マジックペン', 'Yusei Magic', 400, '手書き', HAND), f('hachi', 'まるもじ', 'Hachi Maru Pop', 400, '手書き', HAND), f('yomogi', 'よもぎ', 'Yomogi', 400, '手書き', HAND), f('kurenaido', '紅道', 'Zen Kurenaido', 400, '手書き', HAND), f('slack', 'ゆるふで', 'Slackside One', 400, '手書き', HAND),
  f('bebas', 'Bebas Neue', 'Bebas Neue', 400, '英字', GOTHIC), f('anton', 'Anton', 'Anton', 400, '英字', GOTHIC), f('oswald', 'Oswald', 'Oswald', 700, '英字', GOTHIC), f('mont', 'Montserrat', 'Montserrat', 800, '英字', GOTHIC), f('poppins', 'Poppins', 'Poppins', 700, '英字', GOTHIC), f('playfair', 'Playfair Display', 'Playfair Display', 800, '英字', MINCHO), f('abril', 'Abril Fatface', 'Abril Fatface', 400, '英字', MINCHO), f('pacifico', 'Pacifico', 'Pacifico', 400, '英字', HAND), f('lobster', 'Lobster', 'Lobster', 400, '英字', HAND), f('permanent', 'Permanent Marker', 'Permanent Marker', 400, '英字', HAND), f('bangers', 'Bangers', 'Bangers', 400, '英字', HAND), f('orbitron', 'Orbitron', 'Orbitron', 800, '英字', GOTHIC), f('press', 'Press Start 2P', 'Press Start 2P', 400, '英字', GOTHIC),
];
const byId = new Map(FONTS.map((x) => [x.id, x]));
const own = new Map(); // 'file:…' → { id, name, family }

export function fontOf(id) {
  if (byId.has(id)) return byId.get(id);
  if (own.has(id)) return own.get(id);
  if (id?.startsWith('local:')) { const [family, weight] = id.slice(6).split('|'); return { id, name: family, family, weight: +weight || 400, cat: 'この端末の書体', rest: GOTHIC, here: true }; }
  return FONTS[0];
}
const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
export function fontCss(t, px) {
  if (t.emoji) return `${px}px ${EMOJI}`;
  const x = fontOf(t.font);
  return `${t.italic ? 'italic ' : ''}${x.weight} ${px}px "${x.family}",${x.rest}`;
}

const sheets = new Map(), ready = new Map();
let onload = () => {};
/** 書体が新しく読みこめたら呼ぶ関数を決めておく */
export const whenFontsChange = (fn) => { onload = fn; };

function sheet(family) {
  if (!sheets.has(family)) {
    const w = [...new Set(FONTS.filter((x) => x.family === family).map((x) => x.weight))].sort((a, b) => a - b);
    const q = family.replaceAll(' ', '+') + (w.length > 1 || w[0] !== 400 ? `:wght@${w.join(';')}` : '');
    sheets.set(family, new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${q}&display=swap`;
      link.onload = () => resolve(true);
      link.onerror = () => { link.remove(); sheets.delete(family); resolve(false); }; // 電波がないときは端末の書体で代用
      document.head.append(link);
    }));
  }
  return sheets.get(family);
}

/** 文字に必要な書体を読みこむ。新しく読みこめたら true */
export function loadFont(t) {
  if (t.emoji) return Promise.resolve(false);
  const x = fontOf(t.font);
  if (x.here || x.file) return Promise.resolve(false);
  const key = `${x.id}|${[...new Set(t.s)].sort().join('')}`;
  if (ready.has(key)) return ready.get(key).then(() => false);
  const job = (async () => {
    if (!(await sheet(x.family))) { ready.delete(key); return false; }
    try { if (!(await document.fonts.load(`${x.weight} 40px "${x.family}"`, t.s || 'あ')).length) return false; } catch { return false; }
    onload();
    return true;
  })();
  ready.set(key, job);
  return job;
}

/** 作品で使っている文字の書体が、全部そろうまで待つ */
export const whenFontsReady = (p) => Promise.all(p.seqs.flatMap((s) => s.tracks.flatMap((t) => (t.type === 'c' ? [loadFont({ ...t.st, s: t.clips.map((c) => c.s).join('') })] : t.clips.filter((c) => c.kind === 'text').map((c) => loadFont(c.t))))));

/** 書体ファイル（ttf・otf・woff）を使えるようにする */
export async function addFontFile(id, name, blob) {
  const key = 'file:' + id;
  if (own.has(key)) return own.get(key);
  const face = new FontFace('wf-' + id, await blob.arrayBuffer());
  await face.load();
  document.fonts.add(face);
  const x = { id: key, name: name.replace(/\.[^.]+$/, ''), family: 'wf-' + id, weight: 400, cat: '入れた書体', rest: GOTHIC, file: true };
  own.set(key, x);
  onload();
  return x;
}
export const ownFonts = () => [...own.values()];
/** この端末に入っている書体の一覧（使えるブラウザだけ。許可を求められる） */
export async function localFonts() {
  if (!window.queryLocalFonts) return null;
  const seen = new Map();
  for (const x of await window.queryLocalFonts()) { const w = /black|heavy/i.test(x.style) ? 900 : /bold/i.test(x.style) ? 700 : /italic|oblique/i.test(x.style) ? 0 : 400, k = `${x.family}|${w}`; if (w && !seen.has(k)) seen.set(k, { id: 'local:' + k, name: x.family + (w > 400 ? '（太）' : ''), family: x.family, weight: w }); }
  return [...seen.values()];
}
