// GIFアニメを作る。色は1コマごとに256色まで選び、点を散らして色の段差をなめらかに見せる。

/** 似た色をまとめて、よく使う色を max 個まで選ぶ（中央値分割） */
function palette(px, max) {
  const hist = new Uint32Array(32768), sum = new Float64Array(32768 * 3);
  let clear = false;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) { clear = true; continue; }
    const k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
    hist[k]++; sum[k * 3] += px[i]; sum[k * 3 + 1] += px[i + 1]; sum[k * 3 + 2] += px[i + 2];
  }
  const cells = [];
  for (let k = 0; k < 32768; k++) if (hist[k]) cells.push({ n: hist[k], c: [sum[k * 3] / hist[k], sum[k * 3 + 1] / hist[k], sum[k * 3 + 2] / hist[k]] });
  const box = (list) => {
    const lo = [255, 255, 255], hi = [0, 0, 0]; let n = 0;
    for (const { c, n: m } of list) { n += m; for (let i = 0; i < 3; i++) { if (c[i] < lo[i]) lo[i] = c[i]; if (c[i] > hi[i]) hi[i] = c[i]; } }
    const d = hi.map((v, i) => (v - lo[i]) * [1, 1.3, 0.8][i]), axis = d.indexOf(Math.max(...d));
    return { list, n, axis, w: d[axis] * Math.sqrt(n) };
  };
  const boxes = cells.length ? [box(cells)] : [], room = max - (clear ? 1 : 0);
  while (boxes.length < room) {
    let b = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].w > boxes[b].w) b = i;
    const { list, n, axis, w } = boxes[b] || { w: 0 };
    if (!w || list.length < 2) break;
    list.sort((x, y) => x.c[axis] - y.c[axis]);
    let half = 0, at = 0;
    while (at < list.length - 1 && half + list[at].n <= n / 2) half += list[at++].n;
    at = Math.max(1, at);
    boxes.splice(b, 1, box(list.slice(0, at)), box(list.slice(at)));
  }
  const colors = boxes.map(({ list, n }) => [0, 1, 2].map((i) => list.reduce((a, x) => a + x.c[i] * x.n, 0) / n));
  if (!colors.length) colors.push([0, 0, 0]);
  return { colors, clear: clear ? colors.length : -1 };
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** 絵の色を、選んだ色の番号に置きかえる */
function index(px, w, colors, clear) {
  const out = new Uint8Array(px.length / 4), near = new Int16Array(32768).fill(-1), spread = Math.min(28, 400 / Math.sqrt(colors.length * 2));
  for (let i = 0, k = 0; k < out.length; i += 4, k++) {
    if (px[i + 3] < 128) { out[k] = clear; continue; }
    const d = (BAYER[((k % w) & 3) | ((((k / w) | 0) & 3) << 2)] / 16 - 0.47) * spread, r = Math.max(0, Math.min(255, px[i] + d)), g = Math.max(0, Math.min(255, px[i + 1] + d)), b = Math.max(0, Math.min(255, px[i + 2] + d)), key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let j = near[key];
    if (j < 0) { let best = Infinity; for (let q = 0; q < colors.length; q++) { const c = colors[q], e = (c[0] - r) ** 2 + (c[1] - g) ** 2 * 1.6 + (c[2] - b) ** 2 * 0.7; if (e < best) { best = e; j = q; } } near[key] = j; }
    out[k] = j;
  }
  return out;
}

/** GIFの圧縮（LZW） */
function lzw(pix, bits) {
  const out = [], clear = 1 << bits, end = clear + 1;
  let buf = 0, n = 0, size = bits + 1, next = end + 1, map = new Map(), block = [];
  const byte = (v) => { block.push(v); if (block.length === 255) { out.push(255, ...block); block = []; } };
  const put = (code) => { buf |= code << n; n += size; while (n >= 8) { byte(buf & 255); buf >>= 8; n -= 8; } };
  put(clear);
  let cur = pix[0];
  for (let i = 1; i < pix.length; i++) {
    const k = pix[i], key = cur * 256 + k, hit = map.get(key);
    if (hit !== undefined) { cur = hit; continue; }
    put(cur);
    if (next < 4096) { if (next === 1 << size && size < 12) size++; map.set(key, next++); } else { put(clear); map = new Map(); size = bits + 1; next = end + 1; }
    cur = k;
  }
  put(cur);
  put(end);
  if (n > 0) byte(buf & 255);
  if (block.length) out.push(block.length, ...block);
  out.push(0);
  return new Uint8Array(out);
}

/** frame(i) は i 番目のコマの画素（RGBA）を返す関数 */
export async function encodeGif({ w, h, n, fps, frame }) {
  const parts = [], two = (v) => [v & 255, v >> 8];
  parts.push(new Uint8Array([...new TextEncoder().encode('GIF89a'), ...two(w), ...two(h), 0x70, 0, 0, 0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0]));
  let time = 0, last = null;
  for (let i = 0; i < n; i++) {
    const px = await frame(i), { colors, clear } = palette(px, 256), total = colors.length + (clear >= 0 ? 1 : 0), bits = Math.max(2, Math.ceil(Math.log2(total))), pix = index(px, w, colors, clear);
    const until = Math.round(((i + 1) * 100) / fps), wait = Math.max(2, until - time), same = last && last.length === px.length && last.every((v, j) => v === px[j]);
    time += wait;
    if (same) { const head = parts[parts.length - 3], d = head[4] + head[5] * 256 + wait; head[4] = d & 255; head[5] = d >> 8; continue; } // 同じ絵が続くときは、表示時間をのばすだけ
    last = Uint8ClampedArray.from(px);
    const table = new Uint8Array(3 << bits);
    colors.forEach((c, j) => table.set(c.map(Math.round), j * 3));
    parts.push(new Uint8Array([0x21, 0xf9, 4, clear >= 0 ? 9 : 4, ...two(wait), Math.max(0, clear), 0, 0x2c, 0, 0, 0, 0, ...two(w), ...two(h), 0x80 | (bits - 1)]), table, new Uint8Array([bits, ...lzw(pix, bits)]));
  }
  parts.push(new Uint8Array([0x3b]));
  return new Blob(parts, { type: 'image/gif' });
}
