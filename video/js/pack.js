// 作品を、素材ごと1つのファイル（.wanicut）にまとめる・開く。中身は圧縮なしのZIP。

import { getMedia, getProject, mediaIds, putMedia, putProject } from './storage.js';
import { uid } from './util.js';

// ---- ZIP の読み書き --------------------------------------------------------

const TABLES = (() => { const t = Array.from({ length: 8 }, () => new Uint32Array(256)); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[0][n] = c >>> 0; } for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) t[k][n] = (t[0][t[k - 1][n] & 255] ^ (t[k - 1][n] >>> 8)) >>> 0; return t; })();
/** 続きから計算できる CRC-32（8バイトずつまとめて速く） */
export function crc(data, c = 0) {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = TABLES, v = new DataView(data.buffer, data.byteOffset, data.byteLength), n = data.length & ~7;
  let i = 0;
  c = ~c;
  for (; i < n; i += 8) { const a = v.getUint32(i, true) ^ c, b = v.getUint32(i + 4, true); c = t7[a & 255] ^ t6[(a >>> 8) & 255] ^ t5[(a >>> 16) & 255] ^ t4[a >>> 24] ^ t3[b & 255] ^ t2[(b >>> 8) & 255] ^ t1[(b >>> 16) & 255] ^ t0[b >>> 24]; }
  for (; i < data.length; i++) c = t0[(c ^ data[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
const STEP = 8 * 2 ** 20, BIG = 0xffffffff;
async function crcOf(blob, tell, signal) {
  let c = 0;
  for (let at = 0; at < blob.size; at += STEP) { if (signal?.aborted) throw new DOMException('やめました', 'AbortError'); const part = blob.slice(at, at + STEP); c = crc(new Uint8Array(await part.arrayBuffer()), c); tell(part.size); }
  return c;
}

/** files … [{ name, blob }] */
export async function zip(files, { onprogress, signal, type = 'application/zip' } = {}) {
  const enc = new TextEncoder(), parts = [], dir = [], all = files.reduce((a, f) => a + f.blob.size, 0) || 1, now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let at = 0, done = 0;
  for (const { name, blob } of files) {
    const n = enc.encode(name), c = await crcOf(blob, (x) => { done += x; onprogress?.(done / all); }, signal), { size } = blob, big = size >= BIG, far = at >= BIG;
    const head = new Uint8Array(30 + n.length + (big ? 20 : 0)), v = new DataView(head.buffer), z = big ? BIG : size;
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, big ? 45 : 20, true); v.setUint16(6, 0x800, true); v.setUint16(10, time, true); v.setUint16(12, date, true); v.setUint32(14, c, true); v.setUint32(18, z, true); v.setUint32(22, z, true); v.setUint16(26, n.length, true); v.setUint16(28, big ? 20 : 0, true);
    head.set(n, 30);
    if (big) { const e = 30 + n.length; v.setUint16(e, 1, true); v.setUint16(e + 2, 16, true); v.setBigUint64(e + 4, BigInt(size), true); v.setBigUint64(e + 12, BigInt(size), true); }
    const ext = (big ? 16 : 0) + (far ? 8 : 0), d = new Uint8Array(46 + n.length + (ext ? 4 + ext : 0)), w = new DataView(d.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 45, true); w.setUint16(6, big || far ? 45 : 20, true); w.setUint16(8, 0x800, true); w.setUint16(12, time, true); w.setUint16(14, date, true); w.setUint32(16, c, true); w.setUint32(20, z, true); w.setUint32(24, z, true); w.setUint16(28, n.length, true); w.setUint16(30, ext ? 4 + ext : 0, true); w.setUint32(42, far ? BIG : at, true);
    d.set(n, 46);
    if (ext) { let e = 46 + n.length; w.setUint16(e, 1, true); w.setUint16(e + 2, ext, true); e += 4; if (big) { w.setBigUint64(e, BigInt(size), true); w.setBigUint64(e + 8, BigInt(size), true); e += 16; } if (far) w.setBigUint64(e, BigInt(at), true); }
    parts.push(head, blob); dir.push(d); at += head.length + size;
  }
  const len = dir.reduce((a, d) => a + d.length, 0), n = files.length, wide = at >= BIG || len >= BIG || n >= 0xffff;
  parts.push(...dir);
  if (wide) {
    const e = new Uint8Array(76), v = new DataView(e.buffer);
    v.setUint32(0, 0x06064b50, true); v.setBigUint64(4, 44n, true); v.setUint16(12, 45, true); v.setUint16(14, 45, true); v.setBigUint64(24, BigInt(n), true); v.setBigUint64(32, BigInt(n), true); v.setBigUint64(40, BigInt(len), true); v.setBigUint64(48, BigInt(at), true);
    v.setUint32(56, 0x07064b50, true); v.setBigUint64(64, BigInt(at + len), true); v.setUint32(72, 1, true);
    parts.push(e);
  }
  const e = new Uint8Array(22), v = new DataView(e.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, Math.min(n, 0xffff), true); v.setUint16(10, Math.min(n, 0xffff), true); v.setUint32(12, Math.min(len, BIG), true); v.setUint32(16, Math.min(at, BIG), true);
  parts.push(e);
  return new Blob(parts, { type });
}

/** ZIP の中身を { 名前: Blob } にする。コピーせず、元のファイルの一部を指すだけ */
export async function unzip(blob) {
  const tail = Math.min(blob.size, 65557), buf = new DataView(await blob.slice(blob.size - tail).arrayBuffer()), dec = new TextDecoder(), out = new Map();
  let i = tail - 22;
  while (i >= 0 && buf.getUint32(i, true) !== 0x06054b50) i--;
  if (i < 0) throw new Error('ZIPではありません');
  let n = buf.getUint16(i + 10, true), len = buf.getUint32(i + 12, true), at = buf.getUint32(i + 16, true);
  if ((n === 0xffff || len === BIG || at === BIG) && i >= 20 && buf.getUint32(i - 20, true) === 0x07064b50) { const o = Number(buf.getBigUint64(i - 12, true)), e = new DataView(await blob.slice(o, o + 56).arrayBuffer()); n = Number(e.getBigUint64(32, true)); len = Number(e.getBigUint64(40, true)); at = Number(e.getBigUint64(48, true)); }
  const d = new DataView(await blob.slice(at, at + len).arrayBuffer());
  for (let p = 0, k = 0; k < n && p + 46 <= d.byteLength && d.getUint32(p, true) === 0x02014b50; k++) {
    const how = d.getUint16(p + 10, true), nl = d.getUint16(p + 28, true), xl = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true), name = dec.decode(new Uint8Array(d.buffer, p + 46, nl));
    let size = d.getUint32(p + 20, true), full = d.getUint32(p + 24, true), pos = d.getUint32(p + 42, true);
    for (let x = p + 46 + nl; x + 4 <= p + 46 + nl + xl;) { const id = d.getUint16(x, true), l = d.getUint16(x + 2, true); if (id === 1) { let y = x + 4; if (full === BIG) { full = Number(d.getBigUint64(y, true)); y += 8; } if (size === BIG) { size = Number(d.getBigUint64(y, true)); y += 8; } if (pos === BIG) pos = Number(d.getBigUint64(y, true)); } x += 4 + l; }
    p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    const head = new DataView(await blob.slice(pos, pos + 30).arrayBuffer()), from = pos + 30 + head.getUint16(26, true) + head.getUint16(28, true), body = blob.slice(from, from + size);
    if (how === 0) out.set(name, body); else if (how === 8) out.set(name, await new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()); // ほかのソフトで固め直したもの
  }
  return out;
}

// ---- 作品のまとめ ----------------------------------------------------------

export const EXT = '.wanicut';
/** 作品をまとめる。withMedia が false なら、編集の内容だけ（素材は開いた先で選び直す） */
export async function packProject(p, { thumb = null, duration = 0, withMedia = true, onprogress, signal } = {}) {
  const files = [], media = [];
  let i = 0;
  for (const id of mediaIds(p)) {
    const r = await getMedia(id).catch(() => null), name = r?.name || p.assets?.find((a) => a.media === id)?.name || id, file = `media/${String(++i).padStart(3, '0')}_${name.replace(/[\\/:*?"<>|]/g, '_')}`;
    media.push({ id, name, type: r?.blob.type || '', file: withMedia && r ? file : null, size: r?.blob.size || 0 });
    if (withMedia && r) files.push({ name: file, blob: r.blob });
  }
  files.unshift({ name: 'project.json', blob: new Blob([JSON.stringify({ app: 'wanicut', v: 1, project: p, media, thumb, duration })], { type: 'application/json' }) });
  return zip(files, { onprogress, signal, type: 'application/octet-stream' });
}

/** まとめたファイルか、ZIPを広げたフォルダーから、作品を保存場所に戻す。作品の id を返す */
export async function unpackProject(input, { onprogress, signal = null } = {}) {
  const box = Array.isArray(input) ? new Map(input.map((f) => [f.name, f])) : await unzip(input), json = [...box].find(([n]) => /(^|\/)project\.json$/.test(n));
  if (!json) throw new Error('作品のファイルではありません');
  const q = JSON.parse(await json[1].text()), root = json[0].replace(/project\.json$/, '');
  if (q.app !== 'wanicut' || !q.project) throw new Error('作品のファイルではありません');
  const list = q.media || [], { project: p } = q;
  let n = 0;
  for (const m of list) {
    signal?.throwIfAborted();
    const b = m.file && (box.get(root + m.file) || box.get(m.file) || box.get(m.file.split('/').pop())), was = b && (await getMedia(m.id).catch(() => null));
    if (b && !was) await putMedia({ id: m.id, name: m.name, blob: new File([b], m.name, { type: m.type }) });
    onprogress?.(++n / list.length);
  }
  if (await getProject(p.id).catch(() => null)) { p.id = uid(); p.name = `${p.name || '名前のない作品'}（開いたもの）`; }
  p.updatedAt = Date.now();
  await putProject(p, { thumb: q.thumb || null, duration: q.duration || 0 });
  return { id: p.id, lost: list.filter((m) => !m.file).length };
}
