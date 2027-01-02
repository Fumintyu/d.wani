// 編集用の軽いコピー（プロキシ）。大きな動画を小さくしたものを作っておき、編集中だけ使う。書き出しでは元のファイルを使う。
// 裏で1つずつ作るので、作っている間も編集を続けられる。

import * as MB from '../vendor/mediabunny.min.mjs';
import { blobTarget } from './exporter.js';
import { Job } from './job.js';
import { openMedia } from './media.js';
import { putMedia, removeMedia } from './storage.js';
import { ask, btn, check, iconBtn, toast } from './ui.js';
import { fmtBytes, h, makeCanvas, sleep, yieldToUI } from './util.js';

const SIDE = 960;
/** 重そうな動画か（大きい・コマ数が多い・H.265 など） */
export const heavy = (m) => m.kind === 'video' && !m.proxy && (Math.max(m.w, m.h) > 1300 || m.fps > 40 || /hevc|av1|prores/i.test(m.video?.codec || ''));

/** 軽いコピーを1つ作る。時刻は元の動画とそろえる */
async function shrink(m, tick) {
  const k = Math.min(1, SIDE / Math.max(m.w, m.h)), w = Math.max(2, Math.round((m.w * k) / 2) * 2), h2 = Math.max(2, Math.round((m.h * k) / 2) * 2), fps = Math.min(60, m.fps || 30), bitrate = Math.round(w * h2 * fps * 0.13), box = blobTarget();
  const codec = await MB.getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8', 'av1'], { width: w, height: h2, bitrate });
  if (!codec) throw new Error('このブラウザでは、軽いコピーを作れません。');
  const webm = codec !== 'avc' && codec !== 'av1', out = new MB.Output({ format: webm ? new MB.WebMOutputFormat() : new MB.Mp4OutputFormat({ fastStart: false }), target: box.target }), src = new MB.VideoSampleSource({ codec, bitrate, keyFrameInterval: 0.5, latencyMode: 'quality' }), cv = makeCanvas(w, h2), x = cv.getContext('2d', { alpha: false });
  out.addVideoTrack(src);
  await out.start();
  try {
    for await (const f of m.frames(Math.max(w, h2), 2).canvases()) {
      const t = f.timestamp - m.base;
      if (t < 0) continue;
      x.drawImage(f.canvas, 0, 0, w, h2);
      const s = new MB.VideoSample(cv, { timestamp: t, duration: f.duration || 1 / fps });
      await src.add(s); s.close();
      if (!(await tick(Math.min(1, t / (m.duration || 1))))) { await out.cancel(); return null; }
    }
    await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; }
  return box.finish(webm ? 'video/webm' : 'video/mp4');
}

const queue = [];
let running = null, chip = null;
/** 画面のすみに、進みぐあいを出す */
function show(text, k) {
  if (!chip) { chip = h('div', { class: 'chip-job', role: 'status' }, h('span', null), h('i', null, h('b', null)), iconBtn('close', '軽いコピーを作るのをやめる', () => { queue.length = 0; if (running) running.stop = true; }, { class: 'mini' })); document.body.append(chip); }
  chip.firstChild.textContent = text; chip.querySelector('b').style.width = k * 100 + '%';
}
async function work(A) {
  if (running) return;
  let done = 0, last = 0;
  while (queue.length) {
    const m = queue.shift(), job = (running = { m, stop: false }), all = () => done + queue.length + 1;
    if (m.gone || m.proxy) { continue; }
    try {
      const blob = await shrink(m, async (k) => {
        const now = performance.now();
        if (now - last > 200) { last = now; show(`軽いコピーを作っています（${done + 1}/${all()}）「${m.name}」`, k); await yieldToUI(); }
        while ((A.player.playing || A.busy) && !job.stop && !m.gone) await sleep(200); // 再生中は、じゃまをしない
        return !job.stop && !m.gone;
      });
      if (blob) { const r = { id: 'proxy:' + m.id, name: m.name, blob }; await putMedia(r).catch(() => toast('端末の空きが足りないので、軽いコピーはこの画面を閉じるまでだけ使います。', { bad: true })); const p = await openMedia(r); if (m.gone) p.dispose(); else { m.proxy = p; A.store.emit('media', m); done++; } }
    } catch (e) { console.warn('軽いコピーを作れませんでした', m.name, e); toast(`「${m.name}」の軽いコピーを作れませんでした。${e?.message || ''}`, { bad: true }); }
  }
  running = null; chip?.remove(); chip = null;
  if (done) toast(`軽いコピーが${done}個できました。編集中は、こちらを使って軽く動きます。`);
}
/** 作る順番に並べる */
export function makeProxies(A, list) { const add = list.filter((m) => m.kind === 'video' && !m.proxy && !queue.includes(m) && running?.m !== m); queue.push(...add); work(A); return add.length; }

export async function dropProxy(A, list) {
  for (const m of list) { const p = m.proxy; if (!p) continue; m.proxy = null; A.store.emit('media', m); await removeMedia('proxy:' + m.id).catch(() => {}); p.dispose(); }
}

/** 「自動」メニュー・素材のメニューから。全部にあるときは、消すかどうかを聞く */
export async function proxies(A, { ids = null } = {}) {
  const all = [...A.store.medias.values()].filter((m) => m.kind === 'video' && (!ids || ids.includes(m.id))), none = all.filter((m) => !m.proxy);
  if (!all.length) { toast('動画の素材がありません。'); return; }
  if (!none.length) { if (await ask({ title: '軽いコピーを消しますか？', text: `${all.length}個の動画の軽いコピーを消して、端末の空きを増やします（${fmtBytes(all.reduce((a, m) => a + m.proxy.blob.size, 0))}）。元の動画は消えません。`, ok: '消す' })) { await dropProxy(A, all); toast('軽いコピーを消しました。'); } return; }
  if (ids) { if (makeProxies(A, none)) toast('軽いコピーを作り始めました。編集は、そのまま続けられます。'); return; }
  const on = new Set(none.filter(heavy)), job = new Job(A, '軽いコピーを作る');
  job.fill(h('p', { class: 'note' }, '大きな動画を小さくした「軽いコピー」を作ると、編集中の動きがなめらかになります。書き出すときは元の動画を使うので、画質は落ちません。'),
    h('div', { class: 'au-list' }, none.map((m) => h('div', { class: 'au-item' }, check({ label: `${m.name}の軽いコピーを作る`, get: () => on.has(m), set: (v) => { if (v) on.add(m); else on.delete(m); } }), h('span', { class: 'au-name' }, m.name), h('span', null, `${m.w}×${m.h}・${Math.round(m.fps)}コマ`), h('em', { class: heavy(m) ? '' : 'good' }, heavy(m) ? '重め' : '軽い')))),
    all.some((m) => m.proxy) && h('p', { class: 'note' }, `${all.filter((m) => m.proxy).length}個は、もう作ってあります。`, btn('trash', '消す', async () => { job.close(); await dropProxy(A, all); toast('軽いコピーを消しました。'); }, { class: 'tiny' })),
    job.foot('作る', () => { if (!on.size) { toast('作るものにチェックを入れてください。'); return false; } makeProxies(A, [...on]); return true; }, { icon: 'speed' }));
}
