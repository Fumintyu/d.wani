// 書き出しの画面（使い道をえらぶ → 進みぐあい → できあがり）と、いまの場面の画像保存

import { AUDIO_BPS, ExportCanceled, FORMATS, formatOf, outSize, QUALITIES, renderStill, SHORTS, videoBps, videoOk } from './exporter.js';
import { canShare, hold, IOS, keep, named, Pane, produce, REASONS, reason, specOf, subsOf } from './export-job.js';
import { importTo, safeName } from './files.js';
import { lengthOf } from './model.js';
import * as O from './ops.js';
import { addJob, jobsOf, openQueue } from './queue.js';
import { prefs } from './store.js';
import { exact, FPS } from './time.js';
import { ask, askText, btn, check, heading, iconBtn, numField, openDialog, segment, select, svg, toast } from './ui.js';
import { fmtBytes, fmtSpan, h } from './util.js';

const BASE = { format: 'mp4', size: 1080, fps: null, by: 'q', q: 'high', mbps: 12, mb: 25, abps: 192000, lufs: -14, range: 'all', caps: true, srt: false, alpha: false };
/** 使い道ごとのおすすめ */
const PRESETS = [
  { id: 'yt', name: 'YouTube', note: '1080p・きれい', icon: 'film', set: {} },
  { id: 'yt4k', name: 'YouTube（4K）', note: 'くっきり。時間がかかる', icon: 'film', set: { size: 2160 } },
  { id: 'short', name: 'ショート・リール・TikTok', note: '1080p', icon: 'phone', set: {} },
  { id: 'sns', name: 'X・インスタの投稿', note: '1080p・ほどほど', icon: 'share', set: { q: 'std' } },
  { id: 'send', name: 'LINE・メールで送る', note: '720p・軽い', icon: 'mail', set: { size: 720, q: 'light', abps: 128000, lufs: -16 } },
  { id: 'keep', name: '保存用', note: '元の大きさ・最高画質', icon: 'save', set: { size: 0, q: 'max', abps: 320000, lufs: null } },
  { id: 'gif', name: 'GIFアニメ', note: '短い動画向け', icon: 'image', set: { format: 'gif', size: 480, fps: 15 } },
  { id: 'sound', name: '音声だけ', note: 'ラジオ・ポッドキャスト', icon: 'volume', set: { format: 'm4a', lufs: -16 } },
];
const SIZES_GIF = [[240, '240p'], [320, '320p'], [480, '480p'], [640, '640p']];
export function openExport(A, { range = null, list = false } = {}) {
  const { store, player } = A, { s } = A, len = lengthOf(s);
  if (!len && !(list && A.p.seqs.some((x) => lengthOf(x)))) { toast('タイムラインに何もありません。'); return null; }
  const marked = A.range(), src = store.p.assets.map((a) => store.media(a.media)).filter((m) => m?.kind === 'video'), best = Math.max(0, ...src.map((m) => Math.min(m.w, m.h)));
  const o = { ...BASE, ...(prefs.exp || {}), range: range || (marked.set ? 'io' : 'all') };
  let used = prefs.expId || 'yt', running = null, url = '', video = null, ok = new Map(), name = '';
  const body = h('div', { class: 'ex' }), fill = (...kids) => body.replaceChildren(...kids.flat().filter(Boolean)), close = iconBtn('close', '閉じる', () => dialog.leave(), { class: 'dialog-x' });
  const dialog = openDialog([close, body], { title: '動画を書き出す', className: 'export', onclose: () => { running?.abort(); video?.removeAttribute('src'); if (url) URL.revokeObjectURL(url); } });

  /** いまの設定での、大きさや時間 */
  const spec = () => specOf(s, o, o.range === 'io' && marked.set ? [marked.from, marked.to] : null);

  // ---- 1. 設定 ----

  const choose = () => {
    const view = h('canvas', { class: 'ex-pic' }), info = h('dl', { class: 'ex-sum' }), hints = h('div', { class: 'ex-hints' }), more = h('div', { class: 'ex-more' }), side = h('div', { class: 'ex-pre', role: 'listbox', 'aria-label': '使い道' });
    const title = h('input', { type: 'text', class: 'field', value: name || safeName(A.p.name), 'aria-label': 'ファイルの名前', maxlength: 60, oninput: () => { name = title.value; } });
    title.addEventListener('keydown', (e) => e.stopPropagation());
    { const pic = player.snap(480, Math.round((480 * s.h) / s.w)); if (pic) { view.width = pic.width; view.height = pic.height; view.getContext('2d').drawImage(pic, 0, 0); } }
    const many = btn('list', '予約', () => queue(), { class: 'ex-many' }), count = () => { const n = jobsOf(A).length; many.hidden = !n; many.lastChild.textContent = `予約 ${n}件`; };
    const set = (patch) => { Object.assign(o, patch); used = null; draw(); };
    const row = (n, ...kids) => h('div', { class: 'fr' }, h('span', { class: 'fr-n' }, n), h('div', { class: 'fr-c' }, kids.filter(Boolean)));
    const draw = () => {
      const q = spec(), { fmt } = q, still = fmt.id === 'gif', list = [...PRESETS, ...(prefs.expOwn || [])];
      side.replaceChildren(...list.map((x) => h('button', { type: 'button', role: 'option', class: 'ex-p', 'aria-selected': String(used === x.id), onclick: () => { Object.assign(o, { ...BASE, range: o.range, caps: o.caps, srt: o.srt }, x.set); used = x.id; draw(); }, oncontextmenu: (e) => { if (!x.own) return; e.preventDefault(); store.pref('expOwn', prefs.expOwn.filter((y) => y.id !== x.id)); draw(); toast(`「${x.name}」を一覧から外しました。`); } }, svg(x.icon), h('span', null, h('b', null, x.name), h('small', null, x.note)))));
      more.replaceChildren(...[
        row('ファイルの名前', title),
        row('形式', select({ label: '形式', items: FORMATS.map((x) => [x.id, x.name + (ok.get(x.id) === false ? '（このブラウザでは使えません）' : '')]), get: () => o.format, set: (v) => { const was = formatOf(o.format), now = formatOf(v); set({ format: v, ...(now.id === 'gif' ? { size: Math.min(o.size || 480, 480), fps: 15 } : was.id === 'gif' ? { size: 1080, fps: null } : {}) }); } }), h('small', { class: 'note' }, fmt.note)),
        !fmt.only && row('大きさ', select({ label: '大きさ', items: still ? SIZES_GIF : [[0, `もとのまま（${s.w}×${s.h}）`], ...SHORTS.map((x) => { const z = outSize(s, x.id); return [x.id, `${x.name}　${z.w}×${z.h}`]; })], get: () => o.size, set: (v) => set({ size: v }) })),
        !fmt.only && row('1秒のコマ数', select({ label: '1秒のコマ数', items: still ? [[10, '10'], [12, '12'], [15, '15'], [20, '20'], [25, '25']] : [[null, `もとのまま（${s.fps}）`], ...FPS.map((x) => [x, String(x)])], get: () => o.fps, set: (v) => set({ fps: v }) })),
        fmt.video && row('画質', segment({ label: '画質の決め方', items: [['q', 'おまかせ'], ['bps', '数字で'], ['mb', 'ファイルの大きさで']], get: () => o.by, set: (v) => set(v === 'bps' ? { by: v, mbps: Math.round(q.bps / 1e5) / 10 } : { by: v }) })),
        fmt.video && row('', o.by === 'q' ? segment({ label: '画質', items: QUALITIES.map((x) => [x.id, x.name]), get: () => o.q, set: (v) => set({ q: v }) }) : o.by === 'bps' ? numField({ label: 'データ量', get: () => o.mbps, set: (v) => { o.mbps = v; used = null; sum(); }, done: draw, min: 0.2, max: 200, step: 0.1, unit: ' Mbps' }) : [numField({ label: 'ファイルの大きさ', get: () => o.mb, set: (v) => { o.mb = v; used = null; sum(); }, done: draw, min: 1, max: 20000, step: 1, unit: ' MB' }), h('small', { class: 'note' }, 'より少し小さくなるようにします')]),
        fmt.audio && q.sound && !fmt.audio.startsWith('pcm') && row('音質', select({ label: '音質', items: AUDIO_BPS.map((x) => [x, `${x / 1000} kbps`]), get: () => o.abps, set: (v) => set({ abps: v }) })),
        fmt.audio && q.sound && row('音の大きさ', select({ label: '音の大きさ', items: [[null, '編集したとおり'], [-14, '−14 LUFS にそろえる（YouTube・SNS）'], [-16, '−16 LUFS にそろえる（ポッドキャスト）'], [-24, '−24 LUFS にそろえる（テレビ）']], get: () => o.lufs, set: (v) => set({ lufs: v }) })),
        marked.set && row('範囲', segment({ label: '範囲', items: [['all', '全体'], ['io', 'インからアウトまで']], get: () => o.range, set: (v) => { o.range = v; draw(); } })),
        O.tracksOf(s, 'c').some((t) => t.clips.length) && row('字幕', !fmt.only && check({ label: '映像に入れる', text: '映像に入れる', get: () => o.caps, set: (v) => { o.caps = v; } }), check({ label: '字幕ファイル（SRT）も作る', text: 'SRTも作る', get: () => o.srt, set: (v) => { o.srt = v; } })),
        (fmt.alpha || still) && row('背景を透明にする', check({ label: '背景を透明にする', get: () => o.alpha, set: (v) => set({ alpha: v }) })),
      ].filter(Boolean));
      sum();
    };
    const sum = () => {
      const q = spec(), { fmt } = q, two = (k, v) => [h('dt', null, k), h('dd', null, v)];
      info.replaceChildren(...[!fmt.only && two('大きさ', `${q.w}×${q.h}・${q.fps}コマ`), two('長さ', A.tc(q.to - q.from)), two('ファイル', `およそ ${fmtBytes(q.bytes)}`)].filter(Boolean).flat());
      const wide = s.w > s.h, t = [
        fmt.video && best && Math.min(q.w, q.h) > best && Math.min(q.w, q.h) > 1080 && `もとの動画は ${best}p なので、それより大きくしてもきれいにはなりません。`,
        used === 'short' && wide && 'この作品はよこ長です。たて長にするには、いったん閉じて「自動 → 画面の形を変える」を使ってください。',
        fmt.video && o.by === 'mb' && q.bps < videoBps(q.w, q.h, exact(q.fps), 'light', fmt) * 0.5 && 'この長さでこの大きさにすると、画質がかなり落ちます。「大きさ」を小さくするのがおすすめです。',
        fmt.id === 'gif' && q.sec > 15 && 'GIFは15秒くらいまでがおすすめです。長いとファイルがとても大きくなります。',
        o.alpha && fmt.alpha && 'シーケンスの背景の色は書き出されず、何もない所が透明になります。',
        ok.get(fmt.id) === false && REASONS['no-encoder'],
      ].filter(Boolean);
      hints.replaceChildren(...t.map((x) => h('p', { class: 'note' }, x)));
    };
    close.hidden = false; dialog.locked = false; dialog.guard = null;
    fill(h('h2', null, '動画を書き出す'), h('div', { class: 'ex-cols' }, side, h('div', { class: 'ex-r' }, h('div', { class: 'ex-top' }, view, info), more, hints)),
      h('div', { class: 'dialog-row' }, h('button', { type: 'button', class: 'link fl', onclick: async () => { const n = await askText({ title: 'この設定を保存', value: '', placeholder: '例：ブログ用', ok: '保存', max: 24 }); if (!n) return; const { range: _, caps, srt, ...rest } = o, id = 'own' + Date.now(); store.pref('expOwn', [...(prefs.expOwn || []), { id, own: true, name: n, note: `${formatOf(o.format).name}・${o.size ? o.size + 'p' : 'もとの大きさ'}`, icon: 'starOn', set: rest }]); used = id; draw(); } }, 'この設定を一覧に保存'), h('button', { type: 'button', class: 'link fl2', onclick: () => { dialog.close(); openStill(A); } }, 'いまの場面を画像で保存'), many, btn('plus', '予約に追加', () => { addJob(A, s.id, name || safeName(A.p.name), o); count(); many.classList.remove('hey'); void many.offsetWidth; many.classList.add('hey'); }, { 'data-tip': '設定をいくつも並べて、続けて書き出せます' }), btn('share', '書き出す', () => start(spec()), { class: 'go', autofocus: true })));
    count();
    draw();
    // 使えない形式を調べておく（大きさによって変わることがある）
    Promise.all(FORMATS.filter((x) => x.video).map(async (x) => { const q = spec(), good = await videoOk(x.video, q.w, q.h, exact(q.fps), Math.max(1e6, q.bps)); if (ok.get(x.id) !== good) { ok.set(x.id, good); return true; } return false; })).then((l) => { if (l.some(Boolean) && more.isConnected && !more.contains(document.activeElement)) draw(); });
  };

  /** 予約の一覧へ。全体が空のシーケンスからでも開けるよう、設定はここで渡す */
  const queue = () => openQueue(A, { dialog, close, fill, back: () => (len ? choose() : dialog.leave()), settings: () => ({ ...o }) });

  // ---- 2. 書き出し中 ----

  const start = async (q) => {
    const { range: _, ...rest } = o;
    store.pref('exp', rest); store.pref('expId', used);
    running = new AbortController();
    const { signal } = running, pane = new Pane(s, !!q.fmt.only), t0 = performance.now(), release = hold(A);
    fill(h('h2', null, '書き出しています'), ...pane.kids, h('p', { class: 'note' }, 'この画面を開いたままにしてください。ほかのタブやアプリに切りかえると、遅くなったり止まったりすることがあります。'), h('div', { class: 'dialog-row' }, btn(null, '中止する', () => { running?.abort(); pane.rem.textContent = '中止しています…'; })));
    close.hidden = true; dialog.locked = true;
    let good = false;
    try {
      const out = await produce(A, { s: A.s, o, q }, { signal, onProgress: (k, pic, text) => pane.show(k, pic, signal.aborted ? null : text) });
      good = true;
      done(out, (performance.now() - t0) / 1000, q);
    } catch (e) {
      if (e instanceof ExportCanceled) { if (dialog.isConnected) choose(); return; }
      console.error(e);
      failed(reason(e), e);
    } finally { running = null; release(good); }
  };
  const failed = (text, e) => { close.hidden = false; dialog.locked = false; fill(h('h2', null, '書き出せませんでした'), h('p', null, text), e?.message && !REASONS[e.message] && h('p', { class: 'note' }, `（${String(e.message).slice(0, 160)}）`), h('div', { class: 'dialog-row' }, btn('back', '設定に戻る', choose, { class: 'go' }))); };

  // ---- 3. できあがり ----

  const done = (out, spent, q) => {
    const file = new File([out.blob], named(name || A.p.name, out.ext), { type: out.mime }), share = canShare(file), subs = o.srt ? subsOf(A, A.s, q) : null, kept = () => { dialog.guard = null; };
    url = URL.createObjectURL(out.blob);
    const pic = out.mime.startsWith('image/') ? h('img', { src: url, alt: 'できあがり' }) : (video = h(out.mime.startsWith('audio/') ? 'audio' : 'video', { src: url, controls: true, playsinline: true }));
    const save = btn('save', IOS && share ? '「ファイル」に保存' : 'ファイルを保存', async () => { if (await keep(out.blob, file.name)) { kept(); toast(IOS ? '「ファイル」アプリに保存します。' : `「${file.name}」を保存しました。`); if (subs) srt(); } }, { class: share && IOS ? '' : 'go' });
    const srt = () => keep(subs, file.name.replace(/\.[^.]+$/, '.srt'));
    const send = share && btn('share', IOS ? '写真に保存・送る' : 'ほかのアプリに送る', async () => { try { await navigator.share({ files: [file] }); kept(); } catch (e) { if (e.name !== 'AbortError') toast('共有できませんでした。「保存」を使ってください。', { bad: true }); } }, { class: IOS ? 'go' : '' });
    close.hidden = false; dialog.locked = false;
    // 時間をかけて書き出したものは、うっかり閉じて消えないように、聞いてから閉じる
    dialog.guard = spent > 15 ? async () => { if (await ask({ title: 'まだ保存していません', text: '閉じると、もう一度書き出すことになります。', ok: '保存せずに閉じる', cancel: 'もどる', danger: true })) { dialog.guard = null; dialog.close(); } } : null;
    fill(h('h2', null, 'できあがり！'), h('div', { class: 'ex-view' }, pic), h('p', { class: 'ex-info' }, `${q.fmt.only ? '' : `${out.w}×${out.h}・`}${fmtBytes(out.blob.size)}・${fmtSpan(spent)}で書き出しました`),
      IOS && share && h('p', { class: 'note' }, '「写真に保存・送る」を押して「ビデオを保存」を選ぶと、写真アプリに入ります。'),
      h('div', { class: 'dialog-row' }, h('button', { type: 'button', class: 'link fl', onclick: () => { URL.revokeObjectURL(url); url = ''; video = null; choose(); } }, '別の設定でも書き出す'), subs ? btn('cc', '字幕ファイルを保存', srt) : null, IOS ? [save, send] : [send, save]));
    dialog.querySelector('.btn.go')?.focus();
  };

  if (player.playing) player.pause();
  if (list || !len) queue(); else choose();
  return dialog;
}

// ---- いまの場面を画像で保存 ------------------------------------------------

export function openStill(A) {
  const { s, player, store } = A, o = { type: 'png', k: 1, clear: false, add: false, ...(prefs.stillSet || {}) }, EXT = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] };
  if (!lengthOf(s)) { toast('タイムラインに何もありません。'); return; }
  const f = player.shown, row = (n, ...kids) => h('div', { class: 'fr' }, h('span', { class: 'fr-n' }, n), h('div', { class: 'fr-c' }, kids)), pic = player.snap(480, Math.round((480 * s.h) / s.w));
  const go = btn('save', '保存', async () => {
    go.disabled = true;
    store.pref('stillSet', { ...o });
    try {
      player.sleep(true);
      const cv = await renderStill({ p: A.p, s, media: store.media, luts: store.luts, f, w: Math.round((s.w * o.k) / 2) * 2, h: Math.round((s.h * o.k) / 2) * 2, clear: o.clear && o.type !== 'jpeg' }), [mime, ext] = EXT[o.type], blob = await new Promise((r) => cv.toBlob(r, mime, 0.95)), name = named(A.p.name, ext, `_${A.tc(f).replace(/[:;.]/g, '-')}`);
      if (o.add) await importTo(A, [new File([blob], name, { type: mime })]);
      if (await keep(blob, name)) { toast(o.add ? '画像を保存して、素材にも加えました。' : '画像を保存しました。'); d.close(); }
    } catch (e) { console.error(e); toast('画像を作れませんでした。', { bad: true }); } finally { player.sleep(false); go.disabled = false; }
  }, { class: 'go', autofocus: true });
  const d = openDialog([heading('いまの場面を画像で保存', () => d), pic && h('div', { class: 'ex-view small' }, pic),
    row('形式', segment({ label: '形式', items: [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']], get: () => o.type, set: (v) => { o.type = v; } })),
    row('大きさ', select({ label: '大きさ', items: [0.5, 1, 2].map((k) => [k, `${Math.round(s.w * k)}×${Math.round(s.h * k)}`]), get: () => o.k, set: (v) => { o.k = v; } })),
    row('背景を透明にする', check({ label: '背景を透明にする', get: () => o.clear, set: (v) => { o.clear = v; } })),
    row('素材にも加える', check({ label: '素材にも加える', get: () => o.add, set: (v) => { o.add = v; } })),
    h('div', { class: 'dialog-row' }, btn(null, 'やめる', () => d.close()), go)], { title: 'いまの場面を画像で保存', className: 'small' });
}
