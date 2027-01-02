// コマ数・秒・タイムコードの変換。編集データの時間は、すべてシーケンスのコマ数（整数）で持つ。

export const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

/** 29.97 などの表示名を、正しい値（30000/1001）に直す */
export const exact = (fps) => (Number.isInteger(fps) ? fps : (Math.round(fps) * 1000) / 1001);
export const toSec = (f, fps) => f / exact(fps);
/** その時刻に映っているコマ */
export const toFrame = (sec, fps) => Math.floor(sec * exact(fps) + 1e-4);
/** その時刻にいちばん近いコマの境目 */
export const nearFrame = (sec, fps) => Math.round(sec * exact(fps));

/** 素材の実際のコマ数に近い、選べる値を返す */
export const nearestFps = (v) => FPS.reduce((a, b) => (Math.abs(exact(b) - v) < Math.abs(exact(a) - v) - 1e-3 ? b : a));

const two = (n) => String(n).padStart(2, '0');
const DROP = { 29.97: 2, 59.94: 4 }; // 1分ごとに飛ばす番号の数（ドロップフレーム）

/** コマ数 → 文字。style は 'tc'（時:分:秒:コマ）、'sec'（分:秒.小数）、'frame'（コマ数） */
export function timecode(f, fps, style = 'tc') {
  const sign = f < 0 ? '-' : '';
  let n = Math.abs(Math.round(f));
  if (style === 'frame') return sign + n;
  if (style === 'sec') {
    const c = Math.round((n / exact(fps)) * 100), s = Math.floor(c / 100), hh = Math.floor(s / 3600);
    return `${sign}${hh ? hh + ':' + two(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${two(s % 60)}.${two(c % 100)}`;
  }
  const base = Math.round(fps), d = DROP[fps];
  if (d) {
    const ten = base * 600 - d * 9, one = base * 60 - d, k = Math.floor(n / ten), m = n % ten;
    n += d * 9 * k + (m >= d ? d * Math.floor((m - d) / one) : 0);
  }
  const s = Math.floor(n / base);
  return `${sign}${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${d ? ';' : ':'}${two(n % base)}`;
}

/** 入力された文字 → コマ数。「+10」「-1:00」は今の位置からの差。読めないときは null */
export function parseTime(text, fps, now = 0, style = 'tc') {
  let s = text.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[：；;]/g, ':').replace(/[＋]/g, '+').replace(/[－−ー]/g, '-').replace(/．/g, '.');
  const rel = /^[+-]/.test(s), sign = s[0] === '-' ? -1 : 1;
  s = s.replace(/^[+-]/, '');
  let f;
  const sec = s.match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)$/);
  if (sec) f = nearFrame(+sec[1], fps);
  else if (style === 'sec' && /^[\d:.]+$/.test(s)) f = nearFrame(s.split(':').reduce((a, x) => a * 60 + (+x || 0), 0), fps);
  else if (/^\d+$/.test(s) && (style === 'frame' || rel)) f = +s;
  else if (/^[\d:.]+$/.test(s)) {
    let parts = s.split(/[:.]/).map((x) => +x || 0);
    if (parts.length === 1) { const d = s.padStart(8, '0').slice(-8); parts = [0, 2, 4, 6].map((i) => +d.slice(i, i + 2)); } // 「1210」→ 12秒10コマ
    while (parts.length < 4) parts.unshift(0);
    const base = Math.round(fps), [hh, mm, ss, ff] = parts.slice(-4), min = hh * 60 + mm;
    f = (min * 60 + ss) * base + ff - (DROP[fps] ? DROP[fps] * (min - Math.floor(min / 10)) : 0);
  } else return null;
  return Math.max(0, rel ? now + sign * f : f);
}
