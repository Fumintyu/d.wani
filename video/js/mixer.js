// 音のミキサー。トラックごとの音量・左右・音声エフェクトと、全体の音量・大きさ（ラウドネス）をまとめて見る。

import { measure, measureClip } from './audio.js';
import { AFX, AFX_CATS, AFX_PRESETS, afxDefaults, afxOf } from './dsp.js';
import { levelY, Meter } from './meters.js';
import { lengthOf } from './model.js';
import * as O from './ops.js';
import { effects, HolderRows } from './props.js';
import { holder, MASTER, volOf as fd, volY as fy } from './ride.js';
import { askText, btn, iconBtn, numField, openMenu, popover, show, slider, toast } from './ui.js';
import { loading } from './files.js';
import { icon } from './icons.js';
import { clamp, h, rafOnce, uid } from './util.js';

export const dbText = (v) => (v <= -60 ? '無音' : `${v > 0 ? '+' : ''}${show(v, 0.1)}`);

/** トラックや全体の音の設定を、クリップと同じ部品で並べる */
const soundRows = (A, id) => new HolderRows(A, id, (s) => holder(s, id));

/** 縦のつまみ */
function fader({ label, get, set, done }) {
  const knob = h('b', null), el = h('div', { class: 'fader', tabindex: 0, role: 'slider', 'aria-label': label, 'aria-orientation': 'vertical', 'aria-valuemin': -60, 'aria-valuemax': 12, 'data-tip': 'ドラッグで音量。Shiftで少しずつ、ダブルクリックで0dB' }, h('i', null), ...[12, 6, 0, -6, -12, -24, -36].map((d) => h('small', { style: { bottom: `${fy(d) * 100}%` } }, d > 0 ? '+' + d : d)), knob);
  el.sync = () => { const v = get(); knob.style.bottom = `${fy(v) * 100}%`; el.setAttribute('aria-valuenow', show(v, 0.1)); el.setAttribute('aria-valuetext', dbText(v) + 'dB'); };
  const put = (v) => { set(clamp(Math.abs(v) < 0.25 ? 0 : Math.round(v * 10) / 10, -60, 12)); el.sync(); };
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect(), k0 = e.target === knob ? fy(get()) : clamp((r.bottom - e.clientY) / r.height, 0, 1), y0 = e.clientY;
    if (e.target !== knob) put(fd(k0));
    const go = (ev) => put(fd(clamp(k0 + ((y0 - ev.clientY) / r.height) * (ev.shiftKey ? 0.2 : 1), 0, 1)));
    el.addEventListener('pointermove', go);
    el.addEventListener('pointerup', () => { el.removeEventListener('pointermove', go); done(); }, { once: true });
  });
  el.addEventListener('dblclick', () => { put(0); done(); });
  el.addEventListener('keydown', (e) => { const d = { ArrowUp: 0.5, ArrowDown: -0.5, PageUp: 3, PageDown: -3 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); put(get() + d); done(); });
  el.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.altKey) return; e.preventDefault(); put(get() - Math.sign(e.deltaY) * 0.5); done(); }, { passive: false });
  return el;
}

/** スマホ用の、横に伸びる細いメーター */
class Bar {
  #now = [0, 0];
  constructor() { this.el = h('div', { class: 'mxr-m', 'aria-hidden': 'true' }, h('b', null), h('b', null)); }
  draw(v) { [0, 1].forEach((i) => { const q = (this.#now[i] = Math.max(v ? v[i] : 0, this.#now[i] * 0.86)); this.el.children[i].style.setProperty('--v', `${Math.round(levelY(20 * Math.log10(Math.max(1e-5, q))) * 1000) / 10}%`); }); }
}

export class MixerPanel {
  #sig = ''; #strips = new Map(); #lufs = null;
  constructor(A) {
    this.A = A;
    this.strips = h('div', { class: 'strips' });
    this.master = h('div', { class: 'strips-m' });
    this.sum = h('div', { class: 'loud' });
    this.el = h('div', { class: 'pane mixer' }, h('div', { class: 'mix-m' }, this.strips, this.master), this.sum);
    const go = rafOnce(() => this.update());
    for (const e of ['change', 'prefs', 'load']) A.store.on(e, go);
    A.on('meter', (m) => this.#meter(m));
    A.player.on('time', rafOnce(() => { if (this.shown && A.s) for (const x of this.#strips.values()) x.follow(); }));
    this.#loud();
  }
  show() { this.shown = true; this.update(); }
  hide() { this.shown = false; }

  update() {
    const { A } = this, { s } = A;
    if (!this.shown || !s) return;
    const every = O.tracksOf(s, 'a'), used = every.filter((t) => t.clips.length), list = A.phone && used.length ? used : every, sig = s.id + list.map((t) => t.id).join();
    if (sig !== this.#sig) {
      this.#sig = sig; this.#strips.clear();
      this.strips.replaceChildren(...list.map((t) => this.#strip(t.id)));
      this.master.replaceChildren(this.#strip(MASTER));
    }
    for (const x of this.#strips.values()) x.sync();
  }

  #strip(id) {
    const { A } = this, all = id === MASTER, get = () => holder(A.s, id);
    const edit = (label, fn) => A.edit(label, (q) => fn(holder(q, id))), { rides } = A, at = (path) => ({ get: () => rides.value(id, path), set: (v) => rides.set(id, path, v), done: () => rides.done(id, path) });
    const { phone } = A, fx = phone ? btn('eq', 'エフェクト', (e) => this.#add(id, e.currentTarget), { class: 'tiny' }) : h('div', { class: 'slots' }), meter = phone ? new Bar() : new Meter({ scale: false }), vol = numField({ label: '音量', ...at('vol'), min: -60, max: 12, step: 0.1, unit: 'dB', fmt: dbText });
    const fade = phone ? slider({ label: '音量', min: -60, max: 12, step: 0.1, pos: fy, val: fd, zero: -60, reset: 0, ...at('vol'), set: (v) => rides.set(id, 'vol', Math.abs(v) < 0.8 ? 0 : v) }) : fader({ label: '音量', ...at('vol') });
    const pan = all ? null : slider({ label: '左右', min: -100, max: 100, step: 1, zero: 0, reset: 0, ...at('pan') }), panN = all ? null : numField({ label: '左右', ...at('pan'), min: -100, max: 100, step: 1, fmt: (v) => (Math.round(v) ? `${v < 0 ? '左' : '右'}${Math.abs(Math.round(v))}` : '中央') });
    // 時間といっしょに変えるための、時計の印と点のボタン
    const say = (b, text, on) => { b.setAttribute('aria-label', text); b.dataset.tip = text; b.setAttribute('aria-pressed', String(on)); };
    const watch = (path) => iconBtn('watch', '時間で変える', () => { const on = rides.on(id, path); rides.toggle(id, path); if (!on) toast('再生しながらつまみを動かすと、その動きが記録されます。'); }, { class: 'mini watch' }), wv = watch('vol'), wp = all ? null : watch('pan');
    const dia = h('button', { type: 'button', class: 'ib mini dia', onclick: () => rides.key(id) }), prev = iconBtn('prevF', '前の点へ', () => rides.hop(id, -1), { class: 'mini' }), next = iconBtn('nextF', '次の点へ', () => rides.hop(id, 1), { class: 'mini' }), word = phone ? h('button', { type: 'button', class: 'mx-w', onclick: () => wv.click() }, '音量を時間で変える') : null, keys = h('div', { class: 'mx-k kf' }, wv, word, prev, dia, next);
    const follow = (force = false) => {
      const on = rides.on(id, 'vol'), onP = !all && rides.on(id, 'pan');
      if (!on && !onP && !force) return;
      fade.sync(); vol.sync(); pan?.sync(); panN?.sync();
      if (!on && !onP) return;
      const at = String(rides.at(id));
      if (dia.dataset.at !== at) { dia.dataset.at = at; dia.innerHTML = icon(at === 'true' ? 'key' : 'keyO'); say(dia, at === 'true' ? 'この点を消す' : 'ここに点を打つ', at === 'true'); }
    };
    const flag = (k, text, tip) => h('button', { type: 'button', class: 'tb ms', 'data-b': k === 'off' ? 'mute' : 'solo', 'data-tip': tip, 'aria-label': tip, onclick: () => edit(tip, (x) => { x[k] = !x[k]; }) }, text);
    const name = h('button', { type: 'button', class: 'mx-name', 'data-tip': all ? null : 'ダブルクリックで名前を変える', [phone ? 'onclick' : 'ondblclick']: () => !all && askText({ title: 'トラックの名前', value: get().name }).then((v) => v && edit('トラックの名前', (x) => { x.name = v; })) }, ''), ms = all ? null : h('div', { class: 'mx-ms' }, flag('off', 'M', 'ミュート'), flag('solo', 'S', 'ソロ（これだけ聞く）'));
    const el = phone ? h('section', { class: 'mxr' + (all ? ' all' : ''), 'aria-label': all ? '全体' : 'トラック' }, h('div', { class: 'mxr-h' }, name, ms, fx, vol), h('div', { class: 'mxr-f' }, fade, meter.el), h('div', { class: 'mxr-k' }, keys, pan && h('div', { class: 'mxr-p' }, h('small', null, '左右'), pan, panN, h('div', { class: 'kf' }, wp)))) : h('section', { class: 'mxs' + (all ? ' all' : ''), 'aria-label': all ? '全体' : 'トラック' }, name, fx, pan ? h('div', { class: 'mx-pan' }, pan, h('div', { class: 'kf' }, wp, panN)) : h('div', { class: 'mx-pan' }, h('small', null, '仕上がりの音')), ms, h('div', { class: 'mx-f' }, fade, meter.el), vol, keys);
    let was = null;
    const sync = () => {
      const t = get();
      if (!t) return;
      name.textContent = all ? '全体' : t.name;
      const on = rides.on(id, 'vol'), onP = !all && rides.on(id, 'pan');
      say(wv, on ? '音量の動きをやめる' : '音量を時間で変える', on);
      if (wp) say(wp, onP ? '左右の動きをやめる' : '左右を時間で変える', onP);
      for (const b of [prev, dia, next]) b.hidden = !on && !onP;
      if (word) word.hidden = on || onP;
      el.classList.toggle('keyed', on || onP);
      follow(true);
      if (ms) { ms.children[0].setAttribute('aria-pressed', String(!!t.off)); ms.children[1].setAttribute('aria-pressed', String(!!t.solo)); }
      const sig = JSON.stringify(t.afx.map((e) => [e.id, e.type, e.on]));
      if (phone) { const n = t.afx.filter((e) => e.on !== false).length; fx.lastChild.textContent = n ? `エフェクト ${n}` : 'エフェクト'; fx.setAttribute('aria-pressed', String(!!n)); } else if (sig !== was) { was = sig; fx.replaceChildren(...t.afx.map((e) => h('button', { type: 'button', class: 'slot' + (e.on === false ? ' off' : ''), 'data-tip': `${afxOf(e.type)?.name}（押すと設定）`, onclick: (ev) => this.#settings(id, ev.currentTarget) }, afxOf(e.type)?.name.replace(/（.*/, '') || '？')), h('button', { type: 'button', class: 'slot add', onclick: (ev) => this.#add(id, ev.currentTarget) }, t.afx.length ? '＋' : '＋ 追加')); }
    };
    this.#strips.set(id, { el, sync, meter, follow });
    return el;
  }
  #add(id, at) {
    const put = (list, label) => this.A.edit(label, (q) => { holder(q, id).afx.push(...list.map(([type, p]) => ({ id: uid(), type, on: true, p: { ...afxDefaults(type), ...structuredClone(p) } }))); }), has = (holder(this.A.s, id).afx || []).length;
    openMenu([has && { text: 'エフェクトの設定をひらく', icon: 'tune', run: () => this.#settings(id, at) }, { text: 'おすすめの組み合わせ', sub: AFX_PRESETS.map((x) => ({ text: x.name, run: () => put(x.fx, `${x.name}を追加`) })) }, null, ...AFX_CATS.map((cat) => ({ text: cat, sub: AFX.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => put([[x.id, {}]], `${x.name}を追加`) })) }))].filter((x) => x !== 0 && x !== false), at);
  }
  /** エフェクトの細かい設定を、そばに浮かべて出す */
  #settings(id, at) {
    const { A } = this, box = h('div', { class: 'props pop-fx scroll' }), key = () => JSON.stringify((holder(A.s, id)?.afx || []).map((e) => [e.id, e.type]));
    let sig = null, R = null;
    const sync = () => { const k = key(); if (k !== sig) { sig = k; R = soundRows(A, id); box.replaceChildren(R.el); effects(R, 'afx', holder(A.s, id)?.afx || [], { title: id === MASTER ? '全体の音声エフェクト' : `${holder(A.s, id)?.name}の音声エフェクト`, of: afxOf, add: (b) => this.#add(id, b) }); } R.sync(); };
    sync();
    const off = A.store.on('change', rafOnce(sync));
    popover(at, box, { onclose: off });
  }

  #meter(m) {
    if (!this.shown) return;
    for (const [id, x] of this.#strips) x.meter.draw(m ? (id === MASTER ? m.master : m.tracks?.[id] || null) : null);
    if (m?.lufs) { this.#lufs = m.lufs; this.#nums(); }
  }
  #loud() {
    const cell = (k, label, tip) => h('div', { 'data-tip': tip }, h('small', null, label), h('b', { 'data-k': k }, '—'));
    this.sum.replaceChildren(cell('m', '瞬間', '0.4秒の大きさ'), cell('s', '短い間', '3秒の大きさ'), cell('i', '再生してから', '再生を始めてからの平均の大きさ'), cell('all', '全体', '「測る」を押すと、最初から最後までを調べます'), cell('peak', 'いちばん大きい所', '−1dB以下にしておくと音が割れません'), h('div', { class: 'loud-b' }, btn('eq', '測る', () => this.measure(), { class: 'tiny' }), btn('sparkle', 'そろえる', (e) => openMenu([{ head: '全体の大きさ（LUFS）' }, ...[[-14, 'YouTube・音楽配信'], [-16, 'ポッドキャスト'], [-24, 'テレビ']].map(([v, n]) => ({ text: `${n}（${v}）`, run: () => this.fit(v) }))], e.currentTarget), { class: 'tiny', 'data-tip': '全体の音量を変えて、めざす大きさに合わせます' })));
  }
  #nums() { const [m, s, i] = this.#lufs, put = (k, v) => { this.sum.querySelector(`[data-k=${k}]`).textContent = Number.isFinite(v) && v > -70 ? v.toFixed(1) : '—'; }; put('m', m); put('s', s); put('i', i); }
  async measure() {
    const { A } = this, stop = loading('音の大きさを測っています…');
    try {
      const r = await measure({ p: A.p, s: A.s, media: A.store.media, from: 0, to: lengthOf(A.s), onProgress: (k) => stop.text(`音の大きさを測っています… ${Math.round(k * 100)}%`) });
      for (const [k, v] of [['all', r.lufs], ['peak', r.peak]]) this.sum.querySelector(`[data-k=${k}]`).textContent = Number.isFinite(v) && v > -70 ? v.toFixed(1) + (k === 'peak' ? 'dB' : '') : '無音';
      return r;
    } catch (e) { console.warn(e); toast('音の大きさを測れませんでした。', { bad: true }); return null; } finally { stop(); }
  }
  /** 全体の音量を変えて、めざす大きさに。音が割れそうなら、リミッターで頭をおさえながら上げる */
  async fit(goal) {
    const { A } = this, first = await this.measure();
    if (!first) return;
    if (!(first.lufs > -70)) { toast('音が入っていません。'); return; }
    let r = first, used = false;
    for (let i = 0; i < 3 && Math.abs(goal - r.lufs) > 0.3; i++) {
      const up = goal - r.lufs, soft = used || r.peak + up > -1;
      A.edit('全体の音量をそろえる', (q) => {
        const turn = (v) => Math.round(clamp(v + up, -60, 12) * 10) / 10;
        if (!soft) { q.vol = turn(q.vol); for (const k of q.k?.vol || []) k.v = turn(k.v); return; }
        let e = q.afx.findLast((x) => x.type === 'limit' && x.on !== false);
        if (!e || q.afx.at(-1) !== e) { e = { id: uid(), type: 'limit', on: true, p: { ...afxDefaults('limit'), gain: 0 } }; q.afx.push(e); }
        e.p.top = clamp(Math.round((-1 - (q.k?.vol ? Math.max(...q.k.vol.map((k) => k.v)) : q.vol)) * 10) / 10, -24, 0); e.p.gain = Math.round(clamp(e.p.gain + up, 0, 24) * 10) / 10;
      }, { tag: 'fitall' });
      used ||= soft;
      const next = await this.measure();
      if (!next) break;
      r = next;
    }
    A.store.seal();
    toast(Math.abs(goal - r.lufs) < 1 ? `全体を ${goal} LUFS に合わせました${used ? '（音割れを防ぐリミッターつき）' : ''}。` : `${r.lufs.toFixed(1)} LUFS まで近づけました。これ以上は音がつぶれてしまいます。`);
  }
}

/** 選んでいる音声の大きさを、聞こえ方（goal LUFS）でそろえる。goal が null なら、いちばん大きい所を peak dB に合わせる */
export async function normalize(A, { goal = -16, ids = null, peak = -1 } = {}) {
  const list = (ids ? ids.map((id) => O.find(A.s, id)?.c) : A.store.clips.flatMap((c) => (c.kind === 'audio' ? [c] : O.withLinked(A.s, [c.id]).map((id) => O.find(A.s, id).c)))).filter((c, i, l) => c?.kind === 'audio' && l.indexOf(c) === i);
  if (!list.length) { toast('大きさをそろえたい音声を選んでください。'); return; }
  const stop = loading('音の大きさを測っています…'), got = [];
  try {
    for (const [i, c] of list.entries()) { stop.text(`音の大きさを測っています… ${i + 1}/${list.length}`); const r = await measureClip({ p: A.p, s: A.s, media: A.store.media, c }); if (r.lufs > -70) got.push([c.id, goal === null ? peak - r.peak : Math.min(goal - r.lufs, peak - r.peak)]); }
  } catch (e) { console.warn(e); toast('音の大きさを測れませんでした。', { bad: true }); return; } finally { stop(); }
  if (!got.length) { toast('音が入っていません。'); return; }
  A.edit('音の大きさをそろえる', (q) => { for (const [id, up] of got) { const c = O.find(q, id)?.c; if (!c) continue; const was = c.vol, v = Math.round(clamp(up, -60, 12) * 10) / 10; c.vol = v; if (c.k.vol) for (const k of c.k.vol) k.v = clamp(k.v + v - was, -60, 12); } });
  toast(got.length === 1 ? `音量を ${dbText(A.s.tracks.flatMap((t) => t.clips).find((c) => c.id === got[0][0]).vol)}dB にしました。` : `${got.length}個の音声の大きさをそろえました。`);
}
