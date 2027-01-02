// 小窓。機能の検索・ショートカット・速さ・音量・シーケンス・環境設定・使い方など。

import { AFX, AFX_PRESETS } from './dsp.js';
import { FX } from './fx.js';
import { LOOKS } from './grade.js';
import { showKey, combos } from './keys.js';
import { isVisual, SIZES, TWEENS } from './model.js';
import { timeField } from './monitor.js';
import * as O from './ops.js';
import { normalize } from './mixer.js';
import { LABELS } from './presets.js';
import { prefs } from './store.js';
import { listVersions, putVersion, usage } from './storage.js';
import { FPS, timecode } from './time.js';
import { TRANS } from './trans.js';
import { ask, askText, btn, check, heading, iconBtn, matches, numField, openDialog, select, segment, slider, svg, toast } from './ui.js';
import { clamp, fmtBytes, h, uid } from './util.js';
import { measureClip } from './audio.js';

/** 小窓の中の1行 */
const row = (name, ...kids) => h('div', { class: 'fr' }, h('span', { class: 'fr-n' }, name), h('div', { class: 'fr-c' }, kids.filter(Boolean)));
/** 中にある部品を、まとめて表示し直す */
const syncAll = (box) => { for (const el of box.querySelectorAll('*')) el.sync?.(); };
const foot = (d, ok, run, { cancel = 'やめる', left = null, icon = null } = {}) => h('div', { class: 'dialog-row' }, left && h('span', { class: 'fl' }, left), cancel && btn(null, cancel, () => d().close()), btn(icon, ok, run, { class: 'go' }));
/** Enter で決定できる小窓 */
function sheet(title, body, ok, run, o = {}) {
  let d = null;
  const go = () => { if (run() !== false) d.close(); };
  d = openDialog([heading(title, () => d), h('div', { class: 'dialog-b' }, body), foot(() => d, ok, go, o)], { title, className: o.className || 'small', onclose: o.onclose });
  syncAll(d);
  d.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !e.target.closest('input[type=text],textarea,button,select,.num')) { e.preventDefault(); go(); } });
  return d;
}

// ---- 機能をさがす ----------------------------------------------------------

/** 名前の一部を打つだけで、どの機能もすぐ使える */
export function palette(A) {
  const { store } = A, vis = store.clips.some(isVisual), snd = store.clips.some((c) => c.kind === 'audio'), all = [];
  for (const c of A.cmds) if (c.id !== 'find') all.push({ id: 'c:' + c.id, name: c.name.replace(/…$/, ''), cat: c.g, icon: c.icon, key: showKey(A.keys.keysOf(c.id)[0]), on: !c.on || !!c.on(), run: () => A.run(c.id) });
  for (const x of FX) all.push({ id: 'f:' + x.id, name: x.name, cat: 'エフェクト', icon: 'fx', on: vis, need: 'クリップを選ぶと使えます', run: () => A.addFx(x.id) });
  for (const x of TRANS) all.push({ id: 't:' + x.id, name: x.name, cat: 'トランジション', icon: 'trans', on: true, run: () => A.addTrans(x.id) });
  for (const x of LOOKS) all.push({ id: 'l:' + x.id, name: x.name, cat: '色の雰囲気', icon: 'palette', on: vis, need: 'クリップを選ぶと使えます', run: () => A.setLook(x.id) });
  for (const x of AFX) all.push({ id: 'a:' + x.id, name: x.name, cat: '音声エフェクト', icon: 'volume', on: snd, need: '音声を選ぶと使えます', run: () => A.addAfx([[x.id, {}]], undefined, x.name) });
  AFX_PRESETS.forEach((x, i) => all.push({ id: 'p:' + x.name, name: x.name, cat: '音の加工', icon: 'volume', on: snd, need: '音声を選ぶと使えます', run: () => A.addAfxPreset(i) }));
  const input = h('input', { type: 'text', class: 'pal-in', placeholder: '機能の名前を打ってください（例：切る、明るさ、ぼかし）', 'aria-label': '機能をさがす' }), list = h('div', { class: 'pal-list', role: 'listbox' });
  let shown = [], at = 0;
  const go = (x) => { if (!x) return; if (!x.on) { toast(x.need || 'いまは使えません。'); return; } store.pref('recentCmds', [x.id, ...(prefs.recentCmds || []).filter((y) => y !== x.id)].slice(0, 8)); d.close(); x.run(); };
  const mark = (i, show = true) => { at = clamp(i, 0, shown.length - 1); [...list.children].forEach((el, j) => el.setAttribute('aria-selected', String(j === at))); if (show) list.children[at]?.scrollIntoView({ block: 'nearest' }); };
  const draw = () => {
    const q = input.value.trim(), head = q.toLowerCase();
    shown = q ? all.filter((x) => matches(q, x.name, x.cat, x.key)).sort((a, b) => b.on - a.on || b.name.toLowerCase().startsWith(head) - a.name.toLowerCase().startsWith(head) || b.name.includes(q) - a.name.includes(q) || a.name.length - b.name.length).slice(0, 60)
      : [...(prefs.recentCmds || []).map((id) => all.find((x) => x.id === id)).filter(Boolean), ...all.filter((x) => x.id.startsWith('c:') && !(prefs.recentCmds || []).includes(x.id))];
    list.replaceChildren(...shown.map((x, i) => h('button', { type: 'button', role: 'option', class: 'pal' + (x.on ? '' : ' off'), tabindex: -1, onclick: () => go(x), onpointermove: () => { if (at !== i) mark(i, false); } }, h('span', { class: 'pal-i' }, x.icon && svg(x.icon)), h('b', null, x.name), h('small', null, x.cat), x.key && h('kbd', null, x.key))));
    if (!shown.length) list.append(h('p', { class: 'note' }, '見つかりませんでした。'));
    mark(0);
  };
  input.addEventListener('input', draw);
  const d = openDialog([h('div', { class: 'pal-h' }, svg('search'), input), list], { title: '機能をさがす', className: 'palette' });
  d.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1); } else if (e.key === 'Enter') { e.preventDefault(); go(shown[at]); } });
  draw(); input.focus();
}

// ---- 属性を貼りつけ --------------------------------------------------------

export function attrsDialog(A) {
  const src = A.store.attrs, to = A.store.clips;
  if (!src) { toast('先に、もとにするクリップをコピーしてください。'); return; }
  const list = Object.entries(O.ATTRS).filter(([, x]) => x.keys.some((k) => k in src && to.some((c) => k in c))), last = prefs.attrs || ['motion', 'opacity', 'fx', 'sound', 'afx'], on = new Set(list.map(([k]) => k).filter((k) => last.includes(k)));
  if (!list.length) { toast('このクリップには貼りつけられる設定がありません。'); return; }
  if (!on.size) for (const [k] of list) on.add(k);
  sheet('属性を貼りつけ', [h('p', { class: 'note' }, `「${src.name || 'クリップ'}」の設定を、選んでいる${to.length}個のクリップに写します。キーフレームも一緒に写ります。`),
    h('div', { class: 'ticks' }, list.map(([k, x]) => h('label', { class: 'line' }, h('input', { type: 'checkbox', checked: on.has(k), onchange: (e) => { if (e.target.checked) on.add(k); else on.delete(k); } }), x.name)))], '貼りつける', () => { if (!on.size) return false; A.store.pref('attrs', [...on]); A.pasteAttrs([...on]); return true; });
}

// ---- キーボードショートカット ----------------------------------------------

export function keysDialog(A) {
  const { store, keys } = A;
  let q = '', catching = null;
  const list = h('div', { class: 'keys' }), input = h('input', { type: 'search', class: 'field', placeholder: '機能の名前か、キーでさがす', 'aria-label': 'さがす' });
  const put = (id, l) => { const c = A.cmds.find((x) => x.id === id), k = { ...prefs.keys }; if (JSON.stringify(l) === JSON.stringify(c.keys)) delete k[id]; else k[id] = l; store.pref('keys', k); keys.build(); draw(); };
  const stop = () => { catching?.el.classList.remove('wait'); if (catching) catching.el.textContent = catching.text; catching = null; keys.capture = null; };
  const wait = (c, i, el) => {
    stop();
    catching = { el, text: el.textContent }; el.classList.add('wait'); el.textContent = 'キーを押す…';
    keys.capture = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'Tab'].includes(e.key)) return;
      if (e.key === 'Escape') { stop(); return; }
      const k = combos(e)[0], was = keys.ownerOf(k), l = [...keys.keysOf(c.id)];
      stop();
      if (was && was.id !== c.id) { const rest = { ...prefs.keys, [was.id]: keys.keysOf(was.id).filter((x) => x !== k) }; store.pref('keys', rest); toast(`「${showKey(k)}」は「${was.name.replace(/…$/, '')}」で使われていたので、そちらから外しました。`, { action: { text: '元に戻す', run: () => { const r = { ...prefs.keys }; delete r[was.id]; delete r[c.id]; store.pref('keys', r); keys.build(); draw(); } } }); }
      if (i < l.length) l[i] = k; else l.push(k);
      put(c.id, [...new Set(l)]);
    };
  };
  const draw = () => {
    const y = list.scrollTop, out = [];
    let g = null;
    for (const c of A.cmds) {
      const l = keys.keysOf(c.id);
      if (q && !matches(q, c.name, c.g, ...l, ...l.map(showKey))) continue;
      if (c.g !== g) { g = c.g; out.push(h('h3', null, g)); }
      out.push(h('div', { class: 'key' + (prefs.keys[c.id] ? ' mine' : '') }, h('span', { class: 'key-n' }, c.name.replace(/…$/, '')), h('span', { class: 'key-k' }, l.map((k, i) => h('button', { type: 'button', class: 'kb', 'data-tip': '押して変える・右クリックで外す', onclick: (e) => wait(c, i, e.currentTarget), oncontextmenu: (e) => { e.preventDefault(); put(c.id, l.filter((x) => x !== k)); } }, showKey(k))), h('button', { type: 'button', class: 'kb add', 'aria-label': `${c.name}にキーを足す`, 'data-tip': 'キーを足す', onclick: (e) => wait(c, l.length, e.currentTarget) }, '＋')), prefs.keys[c.id] ? iconBtn('reset', 'はじめの設定に戻す', () => put(c.id, c.keys), { class: 'mini' }) : h('span', null)));
    }
    list.replaceChildren(...out); list.scrollTop = y;
  };
  input.addEventListener('input', () => { q = input.value.trim(); draw(); list.scrollTop = 0; });
  input.addEventListener('keydown', (e) => e.stopPropagation());
  const d = openDialog([heading('キーボードショートカット', () => d), h('div', { class: 'keys-h' }, input, check({ label: '1文字だけのキーも使う', text: '1文字だけのキーも使う', get: () => prefs.keysOn, set: (v) => store.pref('keysOn', v) })), list, h('div', { class: 'dialog-row' }, h('span', { class: 'fl note' }, 'Premiere Pro とほぼ同じ並びにしてあります。'), btn('reset', '全部はじめの設定に戻す', async () => { if (await ask({ title: '全部はじめの設定に戻しますか？', text: '自分で変えたキーが、すべて元に戻ります。', ok: '戻す' })) { store.pref('keys', {}); keys.build(); draw(); } }))], { title: 'キーボードショートカット', className: 'wide tall', onclose: stop });
  draw(); input.focus();
}

// ---- 速さ ------------------------------------------------------------------

export function speedDialog(A) {
  const list = A.store.clips.filter((c) => ['video', 'audio', 'seq'].includes(c.kind)), c = list.find((x) => x.kind !== 'audio') || list[0];
  if (!c) { toast('速さを変えたい動画か音声を選んでください。'); return; }
  const all = O.withLinked(A.s, list.map((x) => x.id)), snd = all.map((id) => O.find(A.s, id).c).filter((x) => x.kind === 'audio'), one = new Set(list.map((x) => x.link || x.id)).size === 1, span = c.n * c.speed;
  let v = c.speed, rev = c.rev, rip = prefs.speedRip ?? true, pitch = snd[0]?.pitch ?? true, tw = c.tw || '';
  const body = h('div', null,
    row('速さ', slider({ label: '速さ', min: 0.1, max: 10, step: 0.01, log: true, zero: 1, reset: 1, get: () => v, set: (x) => { v = Math.abs(x - 1) < 0.03 ? 1 : x; sync(); } }), numField({ label: '速さ', get: () => v * 100, set: (x) => { v = x / 100; sync(); }, min: O.MIN_SPEED * 100, max: O.MAX_SPEED * 100, step: 0.1, unit: '%' })),
    h('div', { class: 'chips' }, [0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8].map((x) => btn(null, `${x}倍`, () => { v = x; sync(); }, { class: 'tiny' }))),
    one && row('長さ', timeField({ label: '長さ', cls: 'box', fps: () => A.s.fps, get: () => Math.max(1, Math.round(span / v)), set: (f) => { v = clamp(span / Math.max(1, f), O.MIN_SPEED, O.MAX_SPEED); sync(); } })),
    row('逆再生', check({ label: '逆再生', get: () => rev, set: (x) => { rev = x; } })),
    snd.length > 0 && row('声の高さを保つ', check({ label: '声の高さを保つ', get: () => pitch, set: (x) => { pitch = x; } })),
    list.some((x) => x.kind === 'video') && row('コマのつなぎ方', select({ label: 'コマのつなぎ方', items: TWEENS, get: () => tw, set: (x) => { tw = x; } })),
    row('後ろのクリップも動かす', check({ label: '後ろのクリップも動かす', get: () => rip, set: (x) => { rip = x; } })),
    c.ramp && h('p', { class: 'note' }, '速度カーブがついています。ここで変えると、カーブの形を保ったまま全体の速さが変わります。'));
  const sync = () => syncAll(body);
  sheet('速さと向き', body, '決定', () => { A.store.pref('speedRip', rip); A.edit('速さ', (q) => { O.setSpeed(q, A.store.env, list.map((x) => x.id), { speed: v, rev, ripple: rip }); for (const x of snd) { const y = O.find(q, x.id)?.c; if (y) y.pitch = pitch; } for (const x of list) { const y = O.find(q, x.id)?.c; if (y?.kind === 'video') y.tw = tw; } }); });
}

// ---- 音の大きさ ------------------------------------------------------------

export function gainDialog(A) {
  const list = A.store.clips.flatMap((c) => (c.kind === 'audio' ? [c] : O.withLinked(A.s, [c.id]).map((id) => O.find(A.s, id).c))).filter((c, i, l) => c.kind === 'audio' && l.findIndex((x) => x.id === c.id) === i);
  if (!list.length) { toast('音声の入ったクリップを選んでください。'); return; }
  let how = 'set', to = list[0].vol, by = 0, peak = -1, goal = -16;
  const ids = list.map((c) => c.id), stopper = new AbortController(), info = h('p', { class: 'note' }, '測っています…'), dB = (x) => (x > 0 ? '+' : '') + x.toFixed(1);
  const opt = (id, text, field) => h('div', { class: 'line gain' }, h('label', { class: 'line' }, h('input', { type: 'radio', name: 'gain', checked: how === id, onchange: () => { how = id; } }), text), field);
  const num = (label, get, set, min, max, unit) => numField({ label, get, set: (x) => { set(x); }, min, max, step: 0.1, unit, speed: 0.2 });
  measureClip({ p: A.p, s: A.s, media: A.store.media, c: list[0], signal: stopper.signal }).then((r) => { if (!r || stopper.signal.aborted) return; info.textContent = Number.isFinite(r.lufs) ? `もとの音：いちばん大きい所 ${dB(r.peak)}dB・聞こえる大きさ ${r.lufs.toFixed(1)} LUFS${list.length > 1 ? '（1つ目のクリップ）' : ''}` : '音が入っていません。'; }, () => { info.textContent = ''; });
  const d = sheet('音の大きさ', [opt('set', '音量をこの値にする', num('音量', () => to, (x) => { to = x; pick('set'); }, -60, 12, 'dB')), opt('by', 'いまの音量から変える', num('変える量', () => by, (x) => { by = x; pick('by'); }, -72, 72, 'dB')), opt('peak', 'いちばん大きい所を、この値に合わせる', num('いちばん大きい所', () => peak, (x) => { peak = x; pick('peak'); }, -60, 0, 'dB')), opt('lufs', '聞こえる大きさを、この値にそろえる', num('聞こえる大きさ', () => goal, (x) => { goal = x; pick('lufs'); }, -40, -6, ' LUFS')), info], '決定', () => {
    if (how === 'set' || how === 'by') A.edit('音の大きさ', (q) => { for (const id of ids) { const c = O.find(q, id).c, v = clamp(how === 'set' ? to : c.vol + by, -60, 12), e = v - c.vol; c.vol = v; for (const k of c.k.vol || []) k.v = clamp(k.v + e, -60, 12); } });
    else normalize(A, how === 'peak' ? { goal: null, peak, ids } : { goal, ids });
  }, { onclose: () => stopper.abort() });
  const pick = (id) => { how = id; const r = d.querySelectorAll('input[type=radio]'); ['set', 'by', 'peak', 'lufs'].forEach((x, i) => { r[i].checked = x === id; }); };
}

// ---- シーケンス ------------------------------------------------------------

export function newSeqDialog(A) {
  const o = { name: `シーケンス ${A.p.seqs.length + 1}`, w: A.s?.w || 1920, h: A.s?.h || 1080, fps: A.s?.fps || 30, v: 3, a: 3 };
  const name = h('input', { type: 'text', class: 'field', value: o.name, 'aria-label': '名前', maxlength: 60 });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  const box = h('div', null, row('名前', name),
    h('div', { class: 'sizes' }, SIZES.map((x) => { const k = Math.min(34 / x.w, 34 / x.h), b = h('button', { type: 'button', class: 'size', 'data-tip': x.note, onclick: () => { o.w = x.w; o.h = x.h; sync(); } }, h('i', { style: { width: x.w * k + 'px', height: x.h * k + 'px' } }), h('b', null, x.id), h('small', null, x.name)); b.sync = () => b.setAttribute('aria-pressed', String(Math.abs(o.w / o.h - x.w / x.h) < 0.004)); b.sync(); return b; })),
    row('大きさ', numField({ label: '幅', get: () => o.w, set: (v) => { o.w = v; sync(); }, min: 16, max: 7680, step: 2 }), h('small', { class: 'ax' }, '×'), numField({ label: '高さ', get: () => o.h, set: (v) => { o.h = v; sync(); }, min: 16, max: 7680, step: 2 })),
    row('1秒のコマ数', select({ label: '1秒のコマ数', items: FPS.map((x) => [x, String(x)]), get: () => o.fps, set: (v) => { o.fps = v; } })),
    row('トラックの数', h('small', { class: 'ax' }, '映像'), numField({ label: '映像トラック', get: () => o.v, set: (v) => { o.v = v; }, min: 1, max: 20 }), h('small', { class: 'ax' }, '音声'), numField({ label: '音声トラック', get: () => o.a, set: (v) => { o.a = v; }, min: 0, max: 20 })));
  const sync = () => syncAll(box);
  sheet('新しいシーケンス', box, '作る', () => { A.newSeq({ ...o, name: name.value.trim() || o.name }); }, { icon: 'plus' });
  name.select();
}

// ---- マーカー --------------------------------------------------------------

export function markDialog(A, id) {
  const m = A.s.marks.find((x) => x.id === id);
  if (!m) return;
  const o = { ...m }, name = h('input', { type: 'text', class: 'field', value: m.name, placeholder: '例：オープニング', 'aria-label': '名前', maxlength: 100 }), note = h('textarea', { class: 'field', rows: 3, 'aria-label': 'メモ' });
  note.value = m.note || '';
  for (const x of [name, note]) x.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing && (x === name || e.ctrlKey || e.metaKey)) { e.preventDefault(); d.querySelector('.btn.go').click(); } });
  const d = sheet('マーカー', h('div', null, row('名前', name), row('メモ', note), row('位置', timeField({ label: '位置', cls: 'box', fps: () => A.s.fps, get: () => o.f, set: (f) => { o.f = Math.max(0, f); } }), h('small', { class: 'ax' }, '長さ'), timeField({ label: '長さ', cls: 'box', fps: () => A.s.fps, get: () => o.n, set: (f) => { o.n = Math.max(0, f); } })),
    row('色', h('div', { class: 'dots' }, LABELS.slice(1).map(([v, n]) => { const b = h('button', { type: 'button', class: 'dot', style: { background: v }, 'aria-label': n, 'data-tip': n, onclick: () => { o.color = v; syncAll(d); } }); b.sync = () => b.setAttribute('aria-pressed', String(o.color === v)); b.sync(); return b; })))), '決定', () => { A.edit('マーカーを編集', (q) => { const x = q.marks.find((y) => y.id === id); if (x) Object.assign(x, { name: name.value.trim(), note: note.value.trim(), f: o.f, n: o.n, color: o.color }); q.marks.sort((a, b) => a.f - b.f); }); },
  { left: btn('trash', '消す', () => { d.close(); A.edit('マーカーを消す', (q) => { q.marks = q.marks.filter((x) => x.id !== id); }); }, { class: 'danger' }) });
  name.select();
}

// ---- 環境設定 --------------------------------------------------------------

export function prefsDialog(A, page = 'edit') {
  const { store, player } = A, set = (k) => (v) => store.pref(k, v), sw = (k, text, tip, after) => row(text, check({ label: text, get: () => prefs[k], set: (v) => { store.pref(k, v); after?.(v); } }), tip && h('small', { class: 'note' }, tip));
  const pages = {
    edit: ['編集', () => [
      row('写真や文字の長さ', numField({ label: '写真や文字の長さ', get: () => prefs.still, set: set('still'), min: 0.5, max: 60, step: 0.5, unit: '秒' })),
      row('トランジションの長さ', numField({ label: 'トランジションの長さ', get: () => prefs.transN, set: set('transN'), min: 0.1, max: 10, step: 0.1, unit: '秒' })),
      row('いつもの映像トランジション', select({ label: 'いつもの映像トランジション', items: TRANS.map((x) => [x.id, x.name]), get: () => prefs.transV, set: set('transV') })),
      row('いつもの音のトランジション', select({ label: 'いつもの音のトランジション', items: [['power', 'なめらか（コンスタントパワー）'], ['gain', '一定の変化'], ['exp', '急な変化']], get: () => prefs.transA, set: set('transA') })),
      sw('snap', 'スナップ', '切れ目や再生位置に、ぴたっと吸いつく'), sw('linked', '映像と音声を一緒に選ぶ'), sw('magnet', 'いつもすき間を詰めておく', '消したり縮めたりすると、後ろが自動で前に詰まる'),
    ]],
    play: ['再生', () => [
      row('プレビューの画質', segment({ label: 'プレビューの画質', items: [[1, 'フル'], [0.5, '1/2'], [0.25, '1/4']], get: () => prefs.quality, set: (v) => { store.pref('quality', v); } })),
      sw('proxy', '軽いコピー（プロキシ）を使う', '作ってある素材だけ。書き出しでは元のファイルを使います', (v) => { player.useProxy = v; player.redraw(); }),
      sw('bake', '先に描いておいた分を使う', '目盛りに緑の線が出ている所。止まっているときと書き出しでは、いつも本物を描きます'),
      sw('scrub', '動かしながら音を聞く', null, (v) => { player.scrubSound = v; }), sw('loop', 'くり返し再生', null, (v) => { player.loop = v; }),
      row('再生中のスクロール', select({ label: '再生中のスクロール', items: [['page', 'ページごとに'], ['smooth', 'なめらかに'], ['none', '動かさない']], get: () => prefs.follow, set: set('follow') })),
    ]],
    view: ['表示', () => [
      row('時間の表し方', segment({ label: '時間の表し方', items: [['tc', '時:分:秒:コマ'], ['sec', '分:秒.小数'], ['frame', 'コマ数']], get: () => prefs.tc, set: set('tc') })),
      row('クリップの絵', segment({ label: 'クリップの絵', items: [['all', '並べる'], ['head', '両端だけ'], ['none', 'なし']], get: () => prefs.thumbs, set: set('thumbs') })),
      row('画面の種類', segment({ label: '画面の種類', items: [['auto', '自動'], ['desk', 'パソコン用'], ['phone', 'スマホ用']], get: () => prefs.ui || 'auto', set: (v) => { if (v === (prefs.ui || 'auto')) return; store.pref('ui', v); toast('ページを開き直すと、画面が変わります。', { action: { text: '開き直す', run: async () => { await store.save().catch(() => {}); location.reload(); } }, ms: 9000 }); } })),
      sw('waves', '音の波形を出す'), sw('names', 'クリップの名前を出す'), sw('fxBadge', 'エフェクトの印を出す'), sw('safe', 'セーフマージンを出す'), sw('guides', '3分割の線を出す'),
      !A.phone && h('div', { class: 'btns' }, btn('reset', '画面の並びを元に戻す', () => { A.emit('resetws'); toast('画面の並びを元に戻しました。'); }, { class: 'tiny' }), btn('keys', 'キーボードショートカット…', () => { d.close(); keysDialog(A); }, { class: 'tiny' })),
    ]],
    save: ['保存', () => {
      const info = h('p', { class: 'note' }, '調べています…');
      usage().then((u) => { info.textContent = u ? `このブラウザの中に ${fmtBytes(u.used)} 使っています（使える量は、あと約 ${fmtBytes(Math.max(0, u.max - u.used))}）。` : 'このブラウザでは、使っている量を調べられません。'; });
      return [h('p', { class: 'note' }, '編集の内容は、変えるたびに自動でこのブラウザの中に保存されます。動画や写真が外に送られることはありません。'), info,
        h('p', { class: 'note' }, 'ブラウザのデータを消すと、作品も消えます。大事な作品は「ファイル → 作品をファイルに書き出す」で、素材ごと1つのファイルに残せます。'),
        h('div', { class: 'btns' }, btn('history', '前の状態に戻す…', () => { d.close(); versionsDialog(A); }, { class: 'tiny' }), btn('folder', '作品をファイルに書き出す…', () => { d.close(); A.emit('pack'); }, { class: 'tiny' }))];
    }],
  };
  const body = h('div', { class: 'pf-b' }), tabs = h('div', { class: 'pf-t', role: 'tablist' }, Object.entries(pages).map(([id, [n]]) => h('button', { type: 'button', role: 'tab', 'data-id': id, onclick: () => show(id) }, n)));
  const show = (id) => { for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.id === id)); body.replaceChildren(...pages[id][1]().filter(Boolean)); };
  const d = openDialog([heading('環境設定', () => d), h('div', { class: 'pf' }, tabs, body)], { title: '環境設定', className: 'wide' });
  show(page);
}

// ---- 自動バックアップ ------------------------------------------------------

const clock = (ms) => { const d = new Date(ms), two = (n) => String(n).padStart(2, '0'), day = (x) => new Date(x).setHours(0, 0, 0, 0), n = Math.round((day(Date.now()) - day(ms)) / 864e5); return `${n === 0 ? '今日' : n === 1 ? 'きのう' : `${d.getMonth() + 1}月${d.getDate()}日`} ${d.getHours()}:${two(d.getMinutes())}`; };
export async function versionsDialog(A) {
  const { store } = A;
  await store.save().catch(() => false);
  const l = await listVersions(A.p.id).catch(() => []);
  if (!l.length) { toast('まだ自動バックアップはありません。編集しているあいだ、数分おきに残ります。'); return; }
  const back = async (v) => {
    const now = structuredClone(store.p), p = JSON.parse(v.json);
    await putVersion(now, { thumb: v.thumb, duration: v.duration, note: '戻す前' }).catch(() => {});
    d.close();
    await store.load({ p: { ...p, updatedAt: Date.now() } });
    store.save(true);
    toast(`${clock(v.at)} の状態に戻しました。`, { action: { text: 'やっぱりやめる', run: () => { store.load({ p: now }).then(() => store.save(true)); } }, ms: 12000 });
  };
  const d = openDialog([heading('前の状態に戻す', () => d), h('p', { class: 'note' }, '編集しているあいだ、自動で残しておいたものです。戻しても、いまの状態はここに残ります。'), h('div', { class: 'vers' }, l.map((v) => h('button', { type: 'button', class: 'ver', onclick: () => back(v) }, h('span', { class: 'ver-p' }, v.thumb ? h('img', { src: v.thumb, alt: '' }) : svg('film')), h('b', null, clock(v.at)), h('small', null, `${timecode(Math.round((v.duration || 0) * 30), 30, 'sec')}${v.note ? `・${v.note}` : ''}`))))], { title: '前の状態に戻す', className: 'wide' });
}

// ---- そのほか --------------------------------------------------------------

export async function renameProject(A) { const v = await askText({ title: '作品の名前', value: A.p.name, placeholder: '例：夏休みのまとめ', ok: '変える' }); if (v !== null) A.edit('作品の名前', (s, p) => { p.name = v; }); }

/** 自分の一覧に残す */
export async function keepDialog(A, o) {
  const name = await askText({ title: '自分の一覧に保存', value: o.name || '', ok: '保存', note: '「エフェクト」や「文字・図形」のパネルの「マイ」から、いつでも使えます。', max: 40 });
  if (!name) return;
  const own = { id: uid(), name, ...(o.kind === 't' ? { t: structuredClone(o.t) } : { fx: structuredClone(o.list).map(({ id, ...x }) => x), sound: o.kind === 'afx' }) };
  A.store.pref('own', [...(prefs.own || []), own]);
  A.emit('kept');
  toast(`「${name}」を保存しました。`);
}

/** 長い文章を見せて、写せるようにする */
export function showText({ title, text, note = '' }) {
  const area = h('textarea', { class: 'field mono', rows: 12, readonly: true, 'aria-label': title });
  area.value = text;
  const d = openDialog([heading(title, () => d), note && h('p', { class: 'note' }, note), area, h('div', { class: 'dialog-row' }, btn('copy', 'コピー', async () => { area.select(); try { await navigator.clipboard.writeText(text); } catch { document.execCommand('copy'); } toast('コピーしました。'); }, { class: 'go' }))], { title });
}

// ---- 使い方 ----------------------------------------------------------------

export function helpDialog(A, page = 'start') {
  const key = (id) => h('kbd', { class: 'kb' }, showKey(A.keys.keysOf(id)[0]) || '―'), step = (n, t, ...s) => h('li', null, h('b', null, t), h('p', null, s)), go = (text, id) => h('button', { type: 'button', class: 'link', onclick: () => { d.close(); A.run(id); } }, text);
  const pages = {
    start: ['はじめに', () => [h('ol', { class: 'steps' },
      step(1, '素材を入れる', '動画・写真・音楽を、左上の「素材」に放りこみます。何個でもまとめて入れられます。'),
      step(2, 'タイムラインに置く', '素材を下のタイムラインへ引っぱります。上のトラックほど手前に見えます。映像は V、音は A、字幕は C のトラックです。'),
      step(3, '切る・縮める', '再生位置を合わせて ', key('split'), ' で切ります。クリップの端を引っぱっても縮められます。', key('trimIn'), ' と ', key('trimOut'), ' を使うと、再生位置の前や後ろをまとめて削れます。'),
      step(4, '見た目を整える', 'クリップを選ぶと、右の「設定」に位置・大きさ・動きなどが出ます。時計の印を押すと、時間といっしょに値が変わるアニメーションになります。'),
      step(5, '文字・字幕・エフェクト', '左上の「文字・図形」「字幕」「エフェクト」のタブから、タイムラインのクリップへ引っぱります。'),
      step(6, '書き出す', '右上の「書き出し」で、動画ファイルになります。')), h('p', { class: 'note' }, '困ったら ', go('機能をさがす', 'find'), '（', key('find'), '）で、やりたいことの名前を打ってみてください。')]],
    keys: ['よく使うキー', () => { const set = [['再生', ['play', 'jkl-j', 'jkl-k', 'jkl-l', 'prev', 'next', 'prevE', 'nextE', 'top', 'end']], ['切る・つなぐ', ['split', 'splitAll', 'trimIn', 'trimOut', 'extend', 'rdel', 'trans', 'snap', 'lift', 'extract']], ['範囲と目印', ['in', 'out', 'markClip', 'clearIO', 'marker', 'nextM']], ['そのほか', ['undo', 'redo', 'copy', 'paste', 'pasteAttr', 'text', 'speed', 'gain', 'export', 'fit', 'max']]]; return [h('div', { class: 'kcols' }, set.map(([t, ids]) => h('section', null, h('h3', null, t), ids.map((id) => A.cmds.find((c) => c.id === id)).filter(Boolean).map((c) => h('p', null, h('span', null, c.name.replace(/…$/, '').replace(/（.*）$/, '')), key(c.id)))))), h('div', { class: 'btns' }, btn('keys', '全部見る・変える', () => { d.close(); keysDialog(A); }, { class: 'tiny' }))]; }],
    tips: ['こつ', () => [h('dl', { class: 'qa' }, [
      ['長い動画がカクカクする', 'プレビュー右下の画質を「1/2」や「1/4」にするか、素材を右クリックして「軽いコピーを作る」を選びます。書き出しは、いつも元の画質です。'],
      ['エフェクトを重ねた所だけカクカクする', '「自動 → 重い所を先に描いておく」（Enter）を使うと、その所を先に動画にしておき、なめらかに再生します。追いつかなかった所は、目盛りに赤い線で出ます。描いた所は緑の線です。直した所は、自動で本物の表示に戻ります。'],
      ['映像と音を別々に動かしたい', `${A.keys.keysOf('link')[0] ? showKey(A.keys.keysOf('link')[0]) : 'リンク'} でリンクを外します。Alt キーを押しながらクリックすると、片方だけ選べます。`],
      ['まとめて同じ設定にしたい', 'もとのクリップをコピーしてから、ほかのクリップを選んで「属性を貼りつけ」を使います。全体に色をかけたいときは「調整レイヤー」が便利です。'],
      ['顔や名前を隠したい', '「エフェクト」から「モザイク」をかけ、設定でマスクを足して「動きを追いかける」を押します。'],
      ['話していない部分を消したい', '「自動 → 無音の部分を自動で切る」を使います。'],
      ['切った所で、絵がピョンと飛ぶのを目立たなくしたい', '切れ目に、トランジションの「モーフ（切れ目かくし）」をつけます。同じ人が話している場面の途中を切ったときに、前と後ろの形を近づけながらつなぎます。無音の部分を切るときに、まとめてつけることもできます。'],
      ['BGM を動画の長さに合わせたい', '「自動 → 音楽の長さを合わせる」を使います。曲の中の似ている所どうしをつないで、短くも長くもできます。はじめと終わりは元の曲のままなので、途中で急に切れた感じになりません。'],
      ['音楽の大きさを、場面に合わせて変えたい', '「ミキサー」で、音楽のトラックの時計の印を押します。再生しながらつまみを動かすと、その動きが記録されます。タイムラインに出る線を引っぱっても直せます。'],
      ['いらない話を、文章で見ながら切りたい', '話した言葉を「字幕」に入れてから、字幕のパネルのはさみの印を押します。いらない文を選ぶと、その部分を映像と音ごと切って詰めます。「えー」「あのー」だけの所もまとめて選べます。'],
      ['切れ目をぴったり合わせたい', `クリップの端を引っぱると、切れ目の前と後ろの絵が並んで出ます。${showKey(A.keys.keysOf('trimMode')[0]) || '「シーケンス → 切れ目を2画面で見ながら直す」'} を押すと、並べて見ながら1コマずつ動かせます。`],
      ['間違えて切った所を戻したい', `切れ目の近くに再生位置を合わせて ${showKey(A.keys.keysOf('join')[0]) || '「シーケンス → 切れ目をつなぎ直す」'} を押します。中身が続いている所には、小さな三角の印が出ています。`],
      ['何台かのカメラで撮った映像を切りかえたい', '「シーケンス → カメラの束を作る」で、使う映像を選びます。時間のずれは音を手がかりに自動で合います。できた束を再生しながら、数字の 1〜9 のキーか「カメラ」パネルの絵を押すと、そこで切りかわります。'],
      ['大きさや形を変えて、何本も書き出したい', '「書き出し」の画面で設定を選ぶたびに「予約に追加」を押します。「予約」を開くと、ほかのシーケンスも足せて、上から順に続けて書き出せます。フォルダーを選んでおくと、できたものから保存されます。'],
      ['長い動画のいい所だけを、短いたて動画にしたい', `使いたい範囲を、イン（${showKey(A.keys.keysOf('in')[0]) || 'I'}）とアウト（${showKey(A.keys.keysOf('out')[0]) || 'O'}）で決めて、「自動 → たて動画・正方形に作りかえる」を使います。その範囲だけの、たて長のシーケンスができます。形を変えずに切り出すだけなら「シーケンス → 範囲を新しいシーケンスにする」です。`],
      ['前に作った作品の一部を使いたい', '「ファイル → ほかの作品から取り込む」で、シーケンスや素材を選んで入れられます。同じものを少し変えて試したいときは、素材の一覧でシーケンスを右クリックして「シーケンスを複製」を選びます。'],
      ['ほかのパソコンで続けたい', '「ファイル → 作品をファイルに書き出す」で、素材ごと1つのファイルになります。最初の画面から開けます。'],
      ['Premiere Pro や DaVinci Resolve で続けたい', '「ファイル → Premiere・DaVinci 用の XML を書き出す」を使います。'],
    ].map(([q, a]) => [h('dt', null, q), h('dd', null, a)]))]],
    about: ['このアプリ', () => [h('p', null, 'ワニカットは、ワニ博士同好会の動画編集アプリです。動画や写真は、この端末の中だけで扱います。どこにも送りません。'), h('p', { class: 'note' }, '動画の読み書きに Mediabunny（MPL-2.0）と FFmpeg の AAC エンコーダー（LGPL-2.1）を使っています。'),
      h('p', { class: 'note' }, `このブラウザ：動画の読み書き ${window.VideoEncoder ? '○' : '×'}・映像の処理（WebGL2）${A.player.renderer?.ok === false ? '×' : '○'}・${navigator.hardwareConcurrency || '?'}コア`)]],
  };
  if (A.phone) {
    const list = (l) => h('dl', { class: 'qa' }, l.map(([q, a]) => [h('dt', null, q), h('dd', null, a)]));
    pages.start = ['はじめに', () => [h('ol', { class: 'steps' },
      step(1, '素材を入れる', '「＋」を押して、動画や写真を選びます。何個でもまとめて選べて、選んだ順につながります。'),
      step(2, '切る・縮める', 'クリップを押すと、両端につまみが出ます。引っぱると縮みます。赤い線の所で2つに分けるときは「分割」を押します。'),
      step(3, '並べかえる・重ねる', 'クリップを長押しして、左右へ動かします。上へ持っていくと、映像の上に重なります。'),
      step(4, '見た目を整える', 'クリップを選んでいる間は、下の道具が「速さ」「色」「エフェクト」などに変わります。道具は左右に動かすと、続きが出ます。'),
      step(5, '文字・字幕・音楽を足す', '何も選んでいないときの、下の道具から選びます。'),
      step(6, '書き出す', '右上の「書き出し」で、動画ファイルになります。')), h('p', { class: 'note' }, '困ったら ', go('機能をさがす', 'find'), ' で、やりたいことの名前を打ってみてください。')]];
    pages.keys = ['指の動かし方', () => [list([
      ['タイムラインを左右に動かす', '時間を送ります。設定を開いている間や、大きく見ている間は、プレビューの下の細い棒でも送れます。'],
      ['2本の指で広げる・縮める', 'タイムラインでは目盛りが、プレビューでは選んでいる映像や文字の大きさが変わります。プレビューでは、指をひねると向きも変わります。'],
      ['クリップを長押し', '離すとメニューが出ます。離さずに動かすと、並べかえや重ねる操作になります。'],
      ['切れ目の四角い印を押す', '場面の切りかわり方（トランジション）を選べます。'],
      ['文字を2回押す', '打ち直せます。'],
      ['ひし形のボタンを押す', 'いまの位置や大きさを覚えます（キーフレーム）。時間を進めてから動かすと、その間が動きになります。'],
      ['青い数字を押す', '数字を打てます。左右になぞると、少しずつ変わります。'],
      ['設定の見出しを上下に動かす', '高さが変わります。下へはらうと閉じます。'],
    ])]];
    pages.tips = ['こつ', () => [list([
      ['長い動画がカクカクする', '「環境設定 → 再生」で画質を「1/2」や「1/4」にするか、素材を長押しして「軽いコピーを作る」を選びます。書き出しは、いつも元の画質です。'],
      ['エフェクトを重ねた所だけカクカクする', '右上のメニューの「自動 → 重い所を先に描いておく」で、その所を先に動画にしておくと、なめらかに再生します。追いつかなかった所は目盛りに赤い線、描いた所は緑の線が出ます。'],
      ['映像と音を別々に動かしたい', 'クリップを選んで「音を分ける」を押します。'],
      ['まとめて同じ設定にしたい', '「いくつも選ぶ」で、直したいクリップを順に押して選びます。全体に色をかけたいときは「調整レイヤー」が便利です。'],
      ['顔や名前を隠したい', 'クリップを選んで「追いかける」を押し、隠したい所を四角で囲みます。'],
      ['話していない部分を消したい', '「自動 → 無音の部分を自動で切る」を使います。'],
      ['切った所で、絵がピョンと飛ぶのを目立たなくしたい', '切れ目の四角い印を押して、種類の「モーフ（切れ目かくし）」を選びます。無音の部分を切るときに、まとめてつけることもできます。'],
      ['BGM を動画の長さに合わせたい', '音のクリップを選んで「長さを合わせる」を押します。曲の中の似ている所どうしをつないで、短くも長くもできます。はじめと終わりは、元の曲のまま残ります。'],
      ['音楽の大きさを、場面に合わせて変えたい', '「ミキサー」で、音楽のトラックの時計の印を押します。再生しながらつまみを動かすと、その動きが記録されます。'],
      ['いらない話を、文章で見ながら切りたい', '話した言葉を「字幕」に入れてから、字幕の画面のはさみの印を押します。いらない文を選ぶと、その部分を映像と音ごと切って詰めます。'],
      ['切れ目をぴったり合わせたい', '切れ目の四角い印を押して「2画面で直す」を選ぶと、前と後ろの絵を並べて見ながら1コマずつ動かせます。'],
      ['間違えて切った所を戻したい', '切れ目の四角い印を押して「つなぎ直す」を選びます。'],
      ['何台かのスマホやカメラで撮った映像を切りかえたい', '「自動 → カメラの束を作る」で、使う映像を選びます。時間のずれは音を手がかりに自動で合います。「カメラ」を開いて再生し、見せたい絵を押すと、そこで切りかわります。'],
      ['大きさや形を変えて、何本も書き出したい', '「書き出し」の画面で設定を選ぶたびに「予約に追加」を押します。「予約」を開くと、上から順に続けて書き出せます。'],
      ['前に作った作品の一部を使いたい', '右上のメニューの「ファイル → ほかの作品から取り込む」で、シーケンスや素材を選んで入れられます。'],
      ['パソコンで続けたい', '右上のメニューの「ファイル → 作品をファイルに書き出す」で、素材ごと1つのファイルになります。パソコンの最初の画面から開けます。'],
    ])]];
  }
  const body = h('div', { class: 'pf-b help' }), tabs = h('div', { class: 'pf-t', role: 'tablist' }, Object.entries(pages).map(([id, [n]]) => h('button', { type: 'button', role: 'tab', 'data-id': id, onclick: () => show(id) }, n)));
  const show = (id) => { for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.id === id)); body.replaceChildren(...pages[id][1]().flat()); body.scrollTop = 0; };
  const d = openDialog([heading('使い方', () => d), h('div', { class: 'pf' }, tabs, body)], { title: '使い方', className: 'wide tall' });
  show(page);
}
