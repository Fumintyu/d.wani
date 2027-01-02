// 続けて書き出す。設定をいくつも並べておき、上から順に書き出す。
// フォルダーを選んでおけば、できたものから入っていく（選べないブラウザでは、最後にまとめて保存）

import { ExportCanceled } from './exporter.js';
import { canShare, hold, IOS, keep, named, Pane, produce, reason, specOf, subsOf } from './export-job.js';
import { lengthOf } from './model.js';
import { ask, askText, btn, iconBtn, openMenu, svg, toast } from './ui.js';
import { clamp, fmtBytes, fmtSpan, h, uid } from './util.js';

/** いま開いている作品の予約。作品が変わったら空にする */
export const jobsOf = (A) => { if (A.jobs?.pid !== A.p.id) A.jobs = { pid: A.p.id, list: [] }; return A.jobs.list; };
const dirs = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

/** 予約を足す。o … 書き出しの設定。range が 'io' なら、いまのインからアウトまで */
export function addJob(A, seq, name, o) {
  const list = jobsOf(A), s = A.p.seqs.find((x) => x.id === seq), part = o.range === 'io' && (s.in !== null || s.out !== null) ? [s.in ?? 0, s.out ?? lengthOf(s)] : null, used = new Set(list.map((j) => j.name));
  // 同じ名前があれば、大きさや番号をつけて見分けられるようにする
  const q = specOf(s, o, part), base = (name || s.name).slice(0, 40), tail = [q.fmt.only ? `_${q.fmt.ext}` : `_${Math.min(q.w, q.h)}p`, `_${q.fmt.ext}`];
  let n = base;
  for (const t of tail) if (used.has(n)) n = base + t;
  for (let i = 2; used.has(n); i++) n = `${base}_${i}`;
  const job = { id: uid(), seq, name: n, o: { ...o }, part };
  list.push(job);
  return job;
}
/** 予約の中身を、いまの作品で調べる。シーケンスがなくなっていたら null */
function look(A, job) {
  const s = A.p.seqs.find((x) => x.id === job.seq), len = s ? lengthOf(s) : 0;
  if (!len) return null;
  const part = job.part ? [clamp(job.part[0], 0, len - 1), clamp(job.part[1], 1, len)] : null;
  return { s, q: specOf(s, job.o, part && part[1] > part[0] ? part : null) };
}
const words = (x) => (x ? `${x.s.name}・${x.q.fmt.name}${x.q.fmt.only ? '' : `・${x.q.w}×${x.q.h}`}・${fmtSpan(x.q.sec)}・およそ ${fmtBytes(x.q.bytes)}` : 'シーケンスがなくなったか、空になっています。');
/** フォルダーへ書く。同じ名前のファイルがあれば、番号をつけて別の名前にする */
async function putIn(dir, name, blob) {
  const at = name.lastIndexOf('.');
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${name.slice(0, at)}_${i}${name.slice(at)}`;
    try { await dir.getFileHandle(n); continue; } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    const f = await (await dir.getFileHandle(n, { create: true })).createWritable();
    await f.write(blob); await f.close();
    return n;
  }
}

/** 予約の一覧。ctx … { dialog, close, fill, back, settings } は書き出しの小窓から借りる */
export function openQueue(A, ctx) {
  const { dialog, close, fill } = ctx, list = jobsOf(A);
  let dir = A.outDir || null;
  for (const t of document.querySelectorAll('.toast:not(.bad)')) t.remove(); // 「予約に足しました」のお知らせを片づける
  const free = () => { close.hidden = false; dialog.locked = false; dialog.guard = null; };

  // ---- 一覧 ----

  const row = (job, i) => {
    const x = look(A, job);
    return h('div', { class: 'exq-r', role: 'listitem' }, h('span', { class: 'exq-i' }, String(i + 1)), h('span', { class: 'exq-t' }, h('b', null, job.name), h('small', null, words(x)), job.err && h('small', { class: 'exq-e' }, job.err)),
      iconBtn('edit', '名前を変える', async () => { const n = await askText({ title: 'ファイルの名前', value: job.name, max: 60 }); if (n) { job.name = n; show(); } }), iconBtn('trash', '予約から外す', () => { list.splice(list.indexOf(job), 1); show(); }));
  };
  const add = (e) => {
    const all = A.p.seqs.filter((s) => lengthOf(s)), put = (...l) => { const o = ctx.settings(); for (const s of l) addJob(A, s.id, s.name, o); show(); };
    openMenu([{ head: 'いまの設定で、予約に足すシーケンス' }, ...all.map((s) => ({ text: s.name, icon: 'nest', key: `${s.w}×${s.h}`, run: () => put(s) })), all.length > 1 && null, all.length > 1 && { text: `全部（${all.length}つ）`, icon: 'plus', run: () => put(...all) }], e.currentTarget, { title: 'シーケンスを足す' });
  };
  function show() {
    free();
    const good = list.filter((j) => look(A, j)), pick = dirs && !window.wanicutHost;
    fill(h('h2', null, '続けて書き出す'), h('p', { class: 'note' }, list.length ? '上から順に、1本ずつ書き出します。書き出すときの作品の内容が使われます。' : 'まだ予約がありません。設定の画面で「予約に追加」を押すか、下の「シーケンスを足す」で並べてください。'),
      h('div', { class: 'exq', role: 'list' }, list.map(row)),
      pick && list.length > 0 && h('div', { class: 'exq-d' }, svg('folder'), h('span', null, dir ? `「${dir.name}」に、できたものから保存します。` : 'フォルダーを選ぶと、できたものから保存します。選ばなければ、最後にまとめて保存できます。'), btn(null, dir ? '変える' : '選ぶ', async () => { try { dir = A.outDir = await showDirectoryPicker({ id: 'wanicut', mode: 'readwrite' }); show(); } catch (e) { if (e.name !== 'AbortError') toast('フォルダーを開けませんでした。', { bad: true }); } }, { class: 'tiny' })),
      h('div', { class: 'dialog-row' }, btn('back', '設定に戻る', ctx.back, { class: 'fl' }), btn('plus', 'シーケンスを足す', add), btn('share', good.length ? `${good.length}件を書き出す` : '書き出す', () => run(good), { class: 'go', disabled: !good.length, autofocus: true })));
  }

  // ---- 書き出し中 ----

  async function run(work) {
    const plan = work.map((job) => { const x = look(A, job); return { job, ...x, cost: x.q.fmt.only ? x.q.sec * 2e6 : x.q.sec * x.q.fps * x.q.w * x.q.h } }), total = plan.reduce((a, x) => a + x.cost, 0), made = [], release = hold(A), t0 = performance.now();
    let stop = false, ctl = null, past = 0;
    const cells = plan.map((x, i) => h('div', { class: 'exq-r slim', role: 'listitem' }, h('span', { class: 'exq-i' }, String(i + 1)), h('span', { class: 'exq-t' }, h('b', null, x.job.name)), h('span', { class: 'exq-p' }, '待っています')));
    const say = (i, text, kind) => { cells[i].className = `exq-r slim ${kind}`; cells[i].lastChild.textContent = text; };
    close.hidden = true; dialog.locked = true; dialog.guard = null;
    for (const [i, x] of plan.entries()) {
      if (stop) break;
      const { job, s, q } = x, pane = new Pane(s, !!q.fmt.only), head = `${i + 1}/${plan.length}　`;
      ctl = new AbortController();
      const { signal } = ctl;
      fill(h('h2', null, `書き出しています（${i + 1} / ${plan.length}）`), ...pane.kids, h('div', { class: 'exq', role: 'list' }, cells), h('p', { class: 'note' }, 'この画面を開いたままにしてください。ほかのタブやアプリに切りかえると、遅くなったり止まったりすることがあります。'),
        h('div', { class: 'dialog-row' }, plan.length > 1 && i < plan.length - 1 && btn('next', 'これを飛ばす', () => { ctl.abort(); pane.rem.textContent = '飛ばしています…'; }), btn(null, '全部中止する', () => { stop = true; ctl.abort(); pane.rem.textContent = '中止しています…'; })));
      say(i, '0%', 'now'); cells[i].scrollIntoView({ block: 'nearest' });
      job.err = '';
      const t1 = performance.now();
      try {
        const out = await produce(A, { s, o: job.o, q }, { signal, onProgress: (k, pic, text) => {
          const all = clamp((past + k * x.cost) / total, 0, 1), spent = (performance.now() - t0) / 1000, left = (spent / Math.max(all, 1e-3)) * (1 - all);
          pane.show(k, pic, signal.aborted ? null : text || (spent > 1.5 && all > 0.01 ? `全部で あと およそ${fmtSpan(Math.max(1, left)).replace('.0', '')}` : ''), head); say(i, `${Math.floor(k * 100)}%`, 'now');
        } });
        const name = named(job.name, out.ext), sub = job.o.srt ? subsOf(A, s, q) : null, file = { name, blob: out.blob, mime: out.mime, note: `${q.fmt.only ? '' : `${out.w}×${out.h}・`}${fmtBytes(out.blob.size)}・${fmtSpan((performance.now() - t1) / 1000)}で書き出しました`, saved: false, srt: sub && { name: name.replace(/\.[^.]+$/, '.srt'), blob: sub } };
        if (dir) { try { file.name = await putIn(dir, name, out.blob); if (sub) await putIn(dir, file.name.replace(/\.[^.]+$/, '.srt'), sub); file.saved = true; } catch (e) { console.error(e); file.warn = 'フォルダーに入れられませんでした。下のボタンで保存してください。'; } }
        made.push(file); say(i, 'できました', 'ok');
        list.splice(list.indexOf(job), 1);
      } catch (e) {
        if (e instanceof ExportCanceled) { if (!stop) { job.err = '飛ばしました。'; say(i, '飛ばしました', 'no'); } } else { console.error(e); job.err = reason(e); say(i, 'できませんでした', 'no'); }
      }
      past += x.cost;
    }
    release(made.length > 0);
    if (!dialog.isConnected) return;
    if (made.length) results(made, plan.length); else show();
  }

  // ---- できあがり ----

  function results(made, n) {
    const files = made.map((m) => new File([m.blob], m.name, { type: m.mime })), share = canShare(...files), left = list.filter((j) => j.err);
    let url = '', at = -1;
    const stage = h('div', { class: 'ex-view' }), rows = h('div', { class: 'exq', role: 'list' });
    const drop = () => { if (url) URL.revokeObjectURL(url); url = ''; };
    const see = (i) => { drop(); at = i; const m = made[i]; url = URL.createObjectURL(m.blob); stage.replaceChildren(m.mime.startsWith('image/') ? h('img', { src: url, alt: m.name }) : h(m.mime.startsWith('audio/') ? 'audio' : 'video', { src: url, controls: true, playsinline: true, 'aria-label': m.name })); draw(); };
    const save = async (m) => { if (!(await keep(m.blob, m.name))) return false; if (m.srt) await keep(m.srt.blob, m.srt.name); m.saved = true; draw(); return true; };
    const draw = () => {
      rows.replaceChildren(...made.map((m, i) => h('div', { class: 'exq-r', role: 'listitem', 'aria-current': String(i === at) }, iconBtn('play', 'ここで見る', () => see(i)), h('span', { class: 'exq-t' }, h('b', null, m.name), h('small', null, m.note), m.warn && !m.saved && h('small', { class: 'exq-e' }, m.warn)), m.saved ? h('span', { class: 'exq-p ok' }, svg('check'), '保存ずみ') : btn('save', '保存', () => save(m), { class: 'tiny' }))),
        ...left.map((j) => h('div', { class: 'exq-r', role: 'listitem' }, h('span', { class: 'exq-i' }, '×'), h('span', { class: 'exq-t' }, h('b', null, j.name), h('small', { class: 'exq-e' }, j.err)))));
      dialog.guard = made.some((m) => !m.saved) ? async () => { if (await ask({ title: 'まだ保存していないものがあります', text: '閉じると、もう一度書き出すことになります。', ok: '保存せずに閉じる', cancel: 'もどる', danger: true })) { drop(); dialog.guard = null; dialog.close(); } } : null;
    };
    free();
    const some = () => made.filter((m) => !m.saved), all = async () => { for (const m of some().length ? some() : made) { if (!(await save(m))) return; if (made.length > 1) await new Promise((r) => setTimeout(r, 350)); } toast(`${made.length}件を保存しました。`); };
    const send = async () => { try { await navigator.share({ files }); for (const m of made) m.saved = true; draw(); } catch (e) { if (e.name !== 'AbortError') toast('共有できませんでした。「保存」を使ってください。', { bad: true }); } };
    const done = dir && !some().length;
    fill(h('h2', null, made.length === n ? `できあがり！（${n}件）` : `${n}件のうち、${made.length}件ができました`), stage, rows, IOS && share && h('p', { class: 'note' }, '「写真に保存・送る」を押して「ビデオを保存」を選ぶと、写真アプリに入ります。'),
      h('div', { class: 'dialog-row' }, btn('back', left.length ? '残りの予約を見る' : '設定に戻る', async () => { if (dialog.guard && !(await ask({ title: 'まだ保存していないものがあります', text: '戻ると、もう一度書き出すことになります。', ok: '保存せずに戻る', cancel: 'やめる', danger: true }))) return; drop(); if (left.length) show(); else { free(); ctx.back(); } }, { class: 'fl' }),
        share && btn('share', IOS ? '写真に保存・送る' : 'ほかのアプリに送る', send, { class: IOS ? 'go' : '' }), done ? btn('check', '閉じる', () => dialog.close(), { class: 'go' }) : btn('save', made.length > 1 ? '全部保存' : 'ファイルを保存', all, { class: IOS && share ? '' : 'go' })));
    dialog.addEventListener('close', drop, { once: true });
    see(0);
  }

  show();
}
