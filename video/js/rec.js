// 録音（ナレーション）と、画面・カメラの録画。とったものは素材になり、タイムラインに置かれる。

import { importTo } from './files.js';
import * as O from './ops.js';
import { prefs } from './store.js';
import { btn, check, heading, openDialog, select, segment, toast } from './ui.js';
import { clamp, fmtTime, h, sleep } from './util.js';

const SOUND = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'], VIDEO = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4', 'video/webm'];
const best = (l) => l.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
const WHY = { NotAllowedError: 'マイクやカメラの使用が許可されませんでした。アドレス欄の左の印から、このページの許可を変えられます。', NotFoundError: 'マイクやカメラが見つかりませんでした。つないであるか確かめてください。', NotReadableError: 'ほかのアプリがマイクやカメラを使っているようです。', SecurityError: 'この場所では、マイクやカメラを使えません。' };
const why = (e) => WHY[e?.name] || '録音・録画を始められませんでした。';
const two = (n) => String(n).padStart(2, '0'), stamp = () => { const d = new Date(); return `${d.getMonth() + 1}-${d.getDate()}_${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`; };
const ext = (type) => (type.includes('mp4') ? (type.startsWith('audio') ? 'm4a' : 'mp4') : type.includes('ogg') ? 'ogg' : 'webm');

/** 1本の流れを録る。stop() で、できあがったファイルを受け取る */
function recorder(stream, { video = false, name, bps = 10e6 }) {
  const mimeType = best(video ? VIDEO : SOUND), r = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), ...(video ? { videoBitsPerSecond: bps } : {}), audioBitsPerSecond: 192000 }), parts = [];
  r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  return {
    start: () => new Promise((resolve, reject) => { r.onstart = () => resolve(performance.now()); r.onerror = (e) => reject(e.error); r.start(1000); }),
    stop: () => new Promise((resolve) => { const end = () => { const type = (r.mimeType || mimeType || (video ? 'video/webm' : 'audio/webm')).split(';')[0]; resolve(parts.length ? new File(parts, `${name}_${stamp()}.${ext(type)}`, { type }) : null); }; if (r.state === 'inactive') { end(); return; } r.onstop = end; r.stop(); }),
  };
}
/** 入ってくる音の大きさを見る */
function level(stream, draw) {
  const Ctx = window.AudioContext, ctx = new Ctx(), an = ctx.createAnalyser(), buf = new Float32Array(2048);
  an.fftSize = 2048; ctx.createMediaStreamSource(stream).connect(an); ctx.resume?.();
  let on = true;
  const tick = () => { if (!on) return; an.getFloatTimeDomainData(buf); let top = 0; for (const v of buf) top = Math.max(top, Math.abs(v)); draw(clamp(1 + Math.log10(Math.max(1e-4, top)) / 2.5, 0, 1), top); requestAnimationFrame(tick); };
  tick();
  return () => { on = false; ctx.close(); };
}
const devices = async (kind) => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind).map((d, i) => [d.deviceId, d.label || `${kind === 'audioinput' ? 'マイク' : 'カメラ'}${i + 1}`]);
const micOf = (o) => ({ ...(o.mic ? { deviceId: { ideal: o.mic } } : {}), echoCancellation: !!o.clean, noiseSuppression: !!o.clean, autoGainControl: !!o.clean, channelCount: { ideal: 1 } });
const halt = (s) => s?.getTracks().forEach((t) => t.stop());
const row = (n, ...kids) => h('div', { class: 'fr' }, h('span', { class: 'fr-n' }, n), h('div', { class: 'fr-c' }, kids.filter(Boolean)));
/** ほかのページに埋めこまれていると、マイクやカメラは止められていることが多い */
const barred = () => !!window.wanicutHost || (window !== window.top && document.featurePolicy?.allowsFeature?.('microphone') === false);
const usable = () => { if (barred()) { toast('この画面では、マイクやカメラを使えません。録音・録画は、公開しているページをブラウザで直接開いたときに使えます。', { bad: true }); return false; } if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder) return true; toast('このブラウザ（または、この場所）では録音・録画ができません。', { bad: true }); return false; };
async function countdown(el, on) { if (!on) return true; for (const n of [3, 2, 1]) { el.textContent = n; el.classList.remove('count'); void el.offsetWidth; el.classList.add('count'); await sleep(900); if (!el.isConnected) return false; } el.textContent = ''; el.classList.remove('count'); return true; }

// ---- 声の録音 --------------------------------------------------------------

/** 動画を見ながら声を録り、再生位置に置く */
export async function recordVoice(A) {
  if (!usable()) return;
  const { player, store } = A, o = { mic: '', clean: true, quiet: true, count: true, ...(prefs.rec || {}) };
  let stream, meterOff, take = null, f0 = A.f, timer = 0, url = '';
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: micOf(o) }); } catch (e) { toast(why(e), { bad: true }); return; }
  const mics = await devices('audioinput'), bar = h('i', null), big = h('div', { class: 'rec-big' }), time = h('b', { class: 'rec-t' }, fmtTime(0)), body = h('div', null), foot = h('div', { class: 'dialog-row' }), hot = h('p', { class: 'note bad', hidden: true }, '音が大きすぎます。マイクから少し離れてください。');
  const save = () => store.pref('rec', { ...o });
  const listen = () => { meterOff?.(); let n = 0; meterOff = level(stream, (k, top) => { bar.style.width = k * 100 + '%'; bar.classList.toggle('hot', top > 0.9); n = top > 0.97 ? 40 : n - 1; hot.hidden = n <= 0 || !!url; }); };
  const reopen = async () => { halt(stream); try { stream = await navigator.mediaDevices.getUserMedia({ audio: micOf(o) }); listen(); } catch (e) { toast(why(e), { bad: true }); } save(); };
  const d = openDialog([heading('声を録音する', () => d), h('div', { class: 'rec-v' }, big, time, h('div', { class: 'rec-m' }, bar), hot), body, foot], { title: '声を録音する', className: 'small rec', onclose: () => { clearInterval(timer); meterOff?.(); take?.r.stop(); take = null; halt(stream); player.pause(); player.setVolume(prefs.volume); if (url) URL.revokeObjectURL(url); } });
  const ready = () => {
    f0 = A.f; time.textContent = fmtTime(0);
    body.replaceChildren(mics.length > 1 && row('マイク', select({ label: 'マイク', items: mics, get: () => stream.getAudioTracks()[0]?.getSettings().deviceId || o.mic, set: (v) => { o.mic = v; reopen(); } })) || '',
      row('雑音をおさえる', check({ label: '雑音をおさえる', get: () => o.clean, set: (v) => { o.clean = v; reopen(); } })),
      row('録音中は動画の音を消す', check({ label: '録音中は動画の音を消す', get: () => o.quiet, set: (v) => { o.quiet = v; save(); } }), h('small', { class: 'note' }, 'イヤホンなら、消さなくても大丈夫')),
      row('3つ数えてから始める', check({ label: '3つ数えてから始める', get: () => o.count, set: (v) => { o.count = v; save(); } })),
      h('p', { class: 'note' }, `${A.tc(f0)} から、動画を再生しながら録音します。`));
    foot.replaceChildren(btn(null, 'やめる', () => d.close()), btn('rec', '録音する', begin, { class: 'go' }));
  };
  const begin = async () => {
    foot.replaceChildren(h('span', { class: 'note' }, '準備しています…'));
    if (!(await countdown(big, o.count)) || !d.isConnected) return;
    if (o.quiet) player.setVolume(0);
    const r = recorder(stream, { name: '録音' });
    let t0;
    try { t0 = await r.start(); } catch (e) { toast(why(e), { bad: true }); ready(); return; }
    take = { r, t0, lead: 0 };
    player.seek(f0);
    Promise.resolve(player.play({ loop: false })).then(() => { if (take) take.lead = Math.max(0, (performance.now() - t0) / 1000); });
    timer = setInterval(() => { time.textContent = fmtTime((performance.now() - t0) / 1000); }, 100);
    d.classList.add('on'); d.locked = true;
    body.replaceChildren(h('p', { class: 'note' }, '録音中です。話し終わったら「止める」を押してください。'));
    foot.replaceChildren(btn('stop', '止める', end, { class: 'go' }));
    foot.querySelector('.btn').focus();
  };
  const end = async () => {
    clearInterval(timer);
    const { r, lead } = take, file = await r.stop();
    take = null;
    d.classList.remove('on'); d.locked = false;
    player.pause(); player.setVolume(prefs.volume); player.seek(f0);
    if (!file) { toast('音を録れませんでした。', { bad: true }); ready(); return; }
    url = URL.createObjectURL(file);
    body.replaceChildren(h('audio', { src: url, controls: true }));
    foot.replaceChildren(btn('reset', '録り直す', () => { URL.revokeObjectURL(url); url = ''; ready(); }), btn('plus', 'タイムラインに置く', async () => { d.close(); const [m] = await importTo(A, [file]); if (m) { A.put([{ media: m.id, from: Math.min(lead, m.duration / 2), to: m.duration }], { f: f0, avoid: true, seek: false, label: '録音を置く' }); toast('録音をタイムラインに置きました。'); } }, { class: 'go' }));
  };
  listen(); ready();
}

// ---- 画面・カメラの録画 ----------------------------------------------------

/** 画面とカメラを別々の素材として録り、重ねて置く */
export async function recordScreen(A) {
  if (!usable()) return;
  const { store } = A, canScreen = !!navigator.mediaDevices.getDisplayMedia, o = { what: canScreen ? 'screen' : 'cam', mic: '', cam: '', voice: true, clean: true, count: true, ...(prefs.recv || {}) };
  if (!canScreen) o.what = 'cam';
  let live = { screen: null, cam: null, mic: null }, takes = [], timer = 0, t0 = 0;
  const view = h('video', { muted: true, playsinline: true, autoplay: true }), small = h('video', { muted: true, playsinline: true, autoplay: true, class: 'rec-cam', hidden: true }), big = h('div', { class: 'rec-big' }), time = h('b', { class: 'rec-t' }, fmtTime(0)), body = h('div', null), foot = h('div', { class: 'dialog-row' });
  const off = () => { for (const k of Object.keys(live)) { halt(live[k]); live[k] = null; } }, save = () => store.pref('recv', { ...o });
  const d = openDialog([heading('画面やカメラを録画する', () => d), h('div', { class: 'rec-p' }, view, small, big, time), body, foot], { title: '画面やカメラを録画する', className: 'rec', onclose: () => { clearInterval(timer); for (const t of takes) t.stop(); takes = []; off(); } });
  const camera = async () => { halt(live.cam); live.cam = null; if (o.what === 'screen') { view.srcObject = live.screen; small.hidden = true; return; } live.cam = await navigator.mediaDevices.getUserMedia({ video: { ...(o.cam ? { deviceId: { ideal: o.cam } } : { facingMode: 'user' }), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } }); const el = o.what === 'cam' ? view : small; el.srcObject = live.cam; small.hidden = o.what !== 'both'; if (o.what === 'cam') small.srcObject = null; };
  const ready = async () => {
    time.textContent = fmtTime(0);
    if (o.what !== 'screen' && !live.cam) await camera().catch((e) => toast(why(e), { bad: true }));
    const mics = await devices('audioinput').catch(() => []), cams = await devices('videoinput').catch(() => []), again = () => { save(); camera().catch((e) => toast(why(e), { bad: true })).then(ready); };
    if (!d.isConnected) return;
    body.replaceChildren(...[row('録るもの', segment({ label: '録るもの', items: [canScreen && ['screen', '画面'], ['cam', 'カメラ'], canScreen && ['both', '画面とカメラ']].filter(Boolean), get: () => o.what, set: (v) => { o.what = v; again(); } })),
      o.what !== 'screen' && cams.length > 1 && row('カメラ', select({ label: 'カメラ', items: cams, get: () => live.cam?.getVideoTracks()[0]?.getSettings().deviceId || o.cam, set: (v) => { o.cam = v; again(); } })),
      row('声も録る', check({ label: '声も録る', get: () => o.voice, set: (v) => { o.voice = v; save(); ready(); } }), o.voice && mics.length > 1 && select({ label: 'マイク', items: mics, get: () => o.mic || mics[0]?.[0], set: (v) => { o.mic = v; save(); } })),
      o.voice && row('雑音をおさえる', check({ label: '雑音をおさえる', get: () => o.clean, set: (v) => { o.clean = v; save(); } })),
      o.what !== 'screen' && h('p', { class: 'note' }, '画面とカメラは別々の素材になるので、あとから大きさや場所を変えられます。')].filter(Boolean));
    foot.replaceChildren(btn(null, 'やめる', () => d.close()), btn('rec', o.what === 'cam' ? '録画する' : '画面をえらんで録画する', begin, { class: 'go' }));
  };
  const begin = async () => {
    try {
      if (o.what !== 'cam') { live.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 } }, audio: true, systemAudio: 'include' }); view.srcObject = live.screen; live.screen.getVideoTracks()[0].addEventListener('ended', () => { if (takes.length) end(); }); }
      if (o.voice) live.mic = await navigator.mediaDevices.getUserMedia({ audio: micOf(o) });
    } catch (e) { halt(live.screen); live.screen = null; if (e.name !== 'NotAllowedError' || o.what === 'cam') toast(why(e), { bad: true }); ready(); return; }
    foot.replaceChildren(h('span', { class: 'note' }, 'まもなく始まります…'));
    if (!(await countdown(big, o.count)) || !d.isConnected) return;
    const list = [];
    if (live.screen) list.push(['screen', recorder(live.screen, { video: true, name: '画面', bps: 12e6 })]);
    if (live.cam) list.push(['cam', recorder(new MediaStream([...live.cam.getVideoTracks(), ...(live.mic?.getAudioTracks() || [])]), { video: true, name: 'カメラ', bps: 8e6 })]);
    else if (live.mic) list.push(['mic', recorder(live.mic, { name: '声' })]);
    takes = list.map((x) => x[1]); takes.kinds = list.map((x) => x[0]);
    try { const at = await Promise.all(takes.map((t) => t.start())); t0 = Math.max(...at); takes.late = at.map((x) => (t0 - x) / 1000); } catch (e) { toast(why(e), { bad: true }); takes = []; off(); ready(); return; }
    timer = setInterval(() => { time.textContent = fmtTime((performance.now() - t0) / 1000); }, 200);
    d.classList.add('on'); d.locked = true;
    body.replaceChildren(h('p', { class: 'note' }, o.what === 'cam' ? '録画中です。' : '録画中です。録りたい画面に移って大丈夫です。終わったらここに戻って「止める」を押すか、共有をやめてください。'));
    foot.replaceChildren(btn('stop', '止める', end, { class: 'go' }));
  };
  const end = async () => {
    clearInterval(timer);
    const list = takes, { kinds, late } = takes;
    takes = [];
    const files = await Promise.all(list.map((t) => t.stop()));
    off(); d.locked = false; d.close();
    const got = await importTo(A, files.filter(Boolean));
    if (!got.length) return;
    // 同じ瞬間から始まるように、先に録り始めた分だけ頭を削って重ねる
    const at = A.f, item = (kind) => { const i = kinds.indexOf(kind), m = got.find((x) => files[i] && x.name === files[i].name); return m && { m, media: m.id, from: Math.min(late[i], m.duration / 2), to: m.duration }; }, main = item('screen') || item('cam'), cam = item('screen') && item('cam'), voice = item('mic');
    if (main) A.put([main], { f: at, avoid: true, seek: false, label: '録画を置く' });
    if (cam) { const ids = A.put([cam], { f: at, avoid: true, seek: false, label: 'カメラを重ねる' }), c = ids.map((id) => O.find(A.s, id)?.c).find((x) => x?.kind === 'video'); if (c) A.edit('カメラを重ねる', (q) => { const x = O.find(q, c.id).c, k = 26, box = Math.min(q.w / cam.m.w, q.h / cam.m.h) * (k / 100); Object.assign(x, { sx: k, sy: k, x: 0.5 - (cam.m.w * box) / q.w / 2 - 0.02, y: 0.5 - (cam.m.h * box) / q.h / 2 - 0.035 }); }); }
    if (voice) A.put([voice], { f: at, avoid: true, seek: false, label: '声を置く' });
    A.player.seek(at);
    toast('録画をタイムラインに置きました。');
  };
  ready();
}
