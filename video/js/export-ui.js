// 書き出しの画面（大きさを選ぶ → 進みぐあい → できあがり）

import { ExportCanceled, exportVideo, AUDIO_BPS, outSize, QUALITIES, renderStill, SIZES, videoBps } from './exporter.js';
import { btn, iconBtn, Kit, openDialog, toast } from './ui.js';
import { fmtBytes, fmtSpan, fmtTime, h } from './util.js';

const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** ファイル名に使えない文字を取り除き、日時をつける */
function fileName(p, ext, now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}_${two(now.getHours())}${two(now.getMinutes())}`;
  return `${(p.name || 'ワニカット').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}_${stamp}.${ext}`;
}

/** 端末に保存する。やめたときや、できなかったときは false。置き場所に合わせた保存の方法（index.html の wanicutHost）があれば、それを使う */
async function saveFile(blob, name) {
  if (window.wanicutHost?.save) {
    try { return await window.wanicutHost.save(blob, name); } catch (e) { toast(e.message, { bad: true, ms: 12000 }); return false; }
  }
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
const canShare = (file) => !window.wanicutHost && !!navigator.canShare?.({ files: [file] });

const REASONS = {
  'no-encoder': 'このブラウザには、この大きさの動画を書き出す機能がありません。小さいサイズにするか、最新のChrome・Edge・Safariで試してください。',
  'no-audio-encoder': '音声の変換機能を読み込めませんでした。電波のよいところでもう一度試してください。',
};

// 前に選んだ設定を覚えておく
let last = null;

export function openExport({ store, player, onBusy }) {
  const { p, lay, mediaOf } = store;
  const sources = [...p.clips, ...p.items].map((o) => mediaOf(o.media)).filter((m) => m?.kind === 'video');
  const best = Math.max(0, ...sources.map((m) => Math.min(m.w, m.h)));
  const set = last || { size: best && best <= 720 ? 720 : 1080, fps: 30, q: 'std' };
  const fast = sources.some((m) => m.fps > 45);
  let running = null;

  const body = h('div', { class: 'ex' }), fill = (...kids) => body.replaceChildren(...kids.filter(Boolean));
  const close = iconBtn('close', '閉じる', () => dialog.close(), { class: 'dialog-x' });
  const dialog = openDialog([close, body], {
    title: '書き出し', className: 'export',
    onclose: () => { running?.abort(); player.sleep(false); onBusy(false); video?.removeAttribute('src'); if (url) URL.revokeObjectURL(url); },
  });
  let url = '', video = null;

  // ---- 1. 設定 ----
  const choose = () => {
    const kit = new Kit({ edit: (fn) => { fn(); kit.sync(); }, seal: () => {} });
    const spec = () => { const { w, h: t } = outSize(p, set.size); return { w, h: t, fps: set.fps, bps: videoBps(w, t, set.fps, set.q) }; };
    const info = h('p', { class: 'ex-info' });
    const rows = [
      kit.chips({ label: '大きさ', wide: true, options: SIZES.map((s) => [s.id, s.name, null, s.note]), get: () => set.size, set: (v) => { set.size = v; } }),
      kit.chips({ label: 'なめらかさ', wide: true, options: [[24, '24コマ', null, '映画風'], [30, '30コマ', null, 'ふつう'], [60, '60コマ', null, 'なめらか']], get: () => set.fps, set: (v) => { set.fps = v; } }),
      kit.chips({ label: '画質', wide: true, options: QUALITIES.map((q) => [q.id, q.name]), get: () => set.q, set: (v) => { set.q = v; } }),
    ];
    kit.track(() => {
      const s = spec(), bytes = ((s.bps + AUDIO_BPS) * lay.duration) / 8;
      info.textContent = `${s.w}×${s.h}・${fmtTime(lay.duration, 0)}・およそ${fmtBytes(bytes)}以内`;
    });
    const hints = [
      best && set.size > best && best < 1080 && `もとの動画は${best}pなので、それより大きくしてもきれいにはなりません。`,
      fast && 'もとの動画に60コマのものがあります。動きの速い動画なら「60コマ」がおすすめです。',
    ].filter(Boolean);
    fill(
      h('h2', null, '動画を書き出す'), ...rows, info, ...hints.map((t) => h('p', { class: 'note' }, t)),
      h('div', { class: 'dialog-row' },
        btn('image', 'いまの場面を画像で保存', still),
        btn('save', '書き出しをはじめる', () => start(spec()), { class: 'go', autofocus: true })));
    close.hidden = false;
    dialog.locked = false;
  };

  const still = async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const canvas = await renderStill({ p, lay, mediaOf, t: player.time, w: p.w, h: p.h });
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (await saveFile(blob, fileName(p, 'png'))) toast('いまの場面を画像で保存しました。');
    } catch (err) {
      console.error(err);
      toast('画像を作れませんでした。', { bad: true });
    }
    b.disabled = false;
  };

  // ---- 2. 書き出し中 ----
  const start = async (spec) => {
    last = { ...set };
    running = new AbortController();
    const { signal } = running;
    const view = h('canvas', { width: Math.round(Math.min(480, (270 * p.w) / p.h)), height: Math.round(Math.min(480, (270 * p.w) / p.h) * (p.h / p.w)) });
    const num = h('b', null, '0%'), rest = h('span', null, '準備しています…'), bar = h('i', null);
    fill(
      h('h2', null, '書き出しています'), h('div', { class: 'ex-view' }, view),
      h('div', { class: 'ex-bar', role: 'progressbar', 'aria-label': '進みぐあい', 'aria-valuemin': 0, 'aria-valuemax': 100 }, bar),
      h('p', { class: 'ex-num' }, num, rest),
      h('p', { class: 'note' }, 'この画面を開いたままにしてください。スマホでは、ほかのアプリに切り替えると止まることがあります。'),
      h('div', { class: 'dialog-row' }, btn(null, '中止する', () => { running.abort(); rest.textContent = '中止しています…'; })));
    close.hidden = true;
    dialog.locked = true;
    onBusy(true);
    player.sleep(true);
    let lock = null;
    const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 対応していない端末 */ } };
    const again = () => { if (!document.hidden && running) awake(); };
    awake();
    document.addEventListener('visibilitychange', again);
    const t0 = performance.now(), pen = view.getContext('2d');
    try {
      const out = await exportVideo({
        p, lay, mediaOf, ...spec, signal,
        onProgress: (k, pic) => {
          const spent = (performance.now() - t0) / 1000, left = (spent / k) * (1 - k);
          num.textContent = `${Math.floor(k * 100)}%`;
          bar.style.width = k * 100 + '%';
          bar.parentElement.setAttribute('aria-valuenow', Math.floor(k * 100));
          if (!signal.aborted) rest.textContent = k >= 1 ? '仕上げています…' : spent > 1.5 ? `あと およそ${fmtSpan(Math.max(1, left)).replace('.0', '')}` : '';
          pen.drawImage(pic, 0, 0, view.width, view.height);
        },
      });
      done(out, (performance.now() - t0) / 1000);
    } catch (e) {
      if (e instanceof ExportCanceled) { choose(); return; }
      console.error(e);
      failed(REASONS[e.message] || '書き出しの途中で問題が起きました。小さいサイズにするか、ほかのアプリを閉じてから、もう一度試してください。');
    } finally {
      document.removeEventListener('visibilitychange', again);
      lock?.release().catch(() => {});
      running = null;
      player.sleep(false);
      onBusy(false);
    }
  };

  const failed = (text) => {
    close.hidden = false;
    dialog.locked = false;
    fill(h('h2', null, '書き出せませんでした'), h('p', null, text), h('div', { class: 'dialog-row' }, btn('back', '設定に戻る', choose, { class: 'go' })));
  };

  // ---- 3. できあがり ----
  const done = (out, spent) => {
    const name = fileName(p, out.ext), file = new File([out.blob], name, { type: out.mime }), share = canShare(file);
    url = URL.createObjectURL(out.blob);
    video = h('video', { src: url, controls: true, playsinline: true });
    const save = btn('save', IOS && share ? '「ファイル」に保存' : '動画を保存', async () => {
      if (await saveFile(out.blob, name)) toast(IOS ? '「ファイル」アプリに保存します。' : `「${name}」を保存しました。`);
    }, { class: share && IOS ? '' : 'go' });
    const send = share && btn('share', IOS ? '写真に保存・送る' : 'ほかのアプリに送る', async () => {
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('共有できませんでした。「保存」を使ってください。', { bad: true }); }
    }, { class: IOS ? 'go' : '' });
    close.hidden = false;
    dialog.locked = false;
    fill(
      h('h2', null, 'できあがり！'), h('div', { class: 'ex-view' }, video),
      h('p', { class: 'ex-info' }, `${out.w}×${out.h}・${fmtBytes(out.blob.size)}・${fmtSpan(spent)}で書き出しました`),
      out.ext === 'webm' && h('p', { class: 'note' }, 'このブラウザではMP4を作れないため、WebM形式で書き出しました。iPhoneの写真アプリなどでは開けないことがあります。'),
      IOS && share && h('p', { class: 'note' }, '「写真に保存・送る」を押して「ビデオを保存」を選ぶと、写真アプリに入ります。'),
      h('div', { class: 'dialog-row' }, IOS ? [save, send] : [send, save]));
    dialog.querySelector('.go')?.focus();
  };

  if (player.playing) player.pause();
  choose();
  return dialog;
}
