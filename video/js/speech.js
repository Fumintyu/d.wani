// ブラウザの音声認識で文字起こしをする。音を直接わたせる、新しい Chrome だけで使える。

import { Mixer } from './audio.js';
import { exact } from './time.js';
import { ask, toast } from './ui.js';
import { h, sleep } from './util.js';

const RATE = 48000, SR = () => globalThis.SpeechRecognition;
/** 音を直接わたして聞き取らせることができるブラウザか（マイクからしか聞けないものは使わない） */
export const canHear = () => typeof SR() === 'function' && typeof SR().available === 'function';

const WHY = { 'not-allowed': '音声認識が許可されていません。', 'service-not-allowed': '音声認識が許可されていません。', network: '音声認識のサーバーにつながりませんでした。', 'language-not-supported': 'この言葉の聞き取りには対応していません。' };

/** 1か所を聞き取る */
function listen(ctx, buf, { lang, local }) {
  return new Promise((done, fail) => {
    const r = new (SR())(), src = ctx.createBufferSource(), to = ctx.createMediaStreamDestination(), text = [];
    let timer = 0, over = false;
    const end = (fn, v) => { if (over) return; over = true; clearTimeout(timer); try { src.stop(); } catch { /* もう止まっている */ } fn(v); };
    r.lang = lang; r.continuous = true; r.interimResults = false; r.maxAlternatives = 1;
    if (local && 'processLocally' in r) r.processLocally = true;
    r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text[i] = e.results[i][0].transcript.trim(); };
    r.onerror = (e) => { if (e.error === 'no-speech' || e.error === 'aborted') end(done, text.join('')); else end(fail, new Error(WHY[e.error] || '聞き取りに失敗しました。')); };
    r.onend = () => end(done, text.filter(Boolean).join(/^(ja|zh)/.test(lang) ? '' : ' '));
    src.buffer = buf; src.connect(to);
    src.onended = () => { try { r.stop(); } catch { /* もう止まっている */ } };
    timer = setTimeout(() => { try { r.abort(); } catch { /* 無視してよい */ } end(done, text.filter(Boolean).join('')); }, (buf.duration + 8) * 1000);
    r.start(to.stream.getAudioTracks()[0]);
    src.start();
  });
}

/** list（[{ a, b }]）の時間に話している言葉を、順に聞き取る。文字の並びを返す（やめたら null） */
export async function transcribe(A, job, list, tracks, lang = 'ja-JP') {
  const S = SR(), { s } = A, fps = exact(s.fps);
  let local = false;
  try {
    const can = await S.available({ langs: [lang], processLocally: true });
    local = can === 'available';
    if (!local && /download/.test(can) && S.install && (await ask({ title: '聞き取り用のデータを入れますか？', text: 'ブラウザに日本語のデータを入れると、音声を外へ送らずに、この端末の中だけで聞き取れます。はじめの1回だけ、ダウンロードに時間がかかります。', ok: '入れる', cancel: '入れない' }))) local = !!(await job.run('聞き取り用のデータを入れています…', async (tick) => { const p = S.install({ langs: [lang] }); let on = true; p.finally(() => { on = false; }); while (on) { await tick(0.5); await sleep(200); } return p; }));
  } catch { /* 端末の中での聞き取りには対応していない */ }
  if (job.gone) return null;
  if (!local && !(await ask({ title: '音声を、ブラウザの提供元に送りますか？', text: 'この端末の中だけでは聞き取れないので、話している部分の音声が、ブラウザの提供元（Chrome なら Google）のサーバーへ送られます。人に知られたくない内容のときは、やめてください。', ok: '送って聞き取る' }))) return null;
  const q = { ...s, afx: [], vol: 0, k: null, tracks: s.tracks.filter((t) => tracks.includes(t.id)).map((t) => ({ ...t, off: false, k: null })) }, k = RATE / fps, total = list.reduce((a, x) => a + x.b - x.a, 0), ctx = new AudioContext({ sampleRate: RATE }), word = h('p', { class: 'au-word' });
  try {
    return await job.run('聞き取っています…', async (tick) => {
      const out = [];
      let at = 0;
      await ctx.resume();
      for (const x of list) {
        const mix = new Mixer({ p: A.p, s: q, media: A.store.media, pos: Math.round(x.a * k), inner: true }), n = Math.round((x.b - x.a) * k), pad = Math.round(RATE * 0.25);
        let l, r;
        try { [l, r] = await mix.pull(n); } finally { mix.close(); }
        const buf = ctx.createBuffer(1, n + pad * 2, RATE), c = buf.getChannelData(0);
        for (let i = 0; i < n; i++) c[pad + i] = (l[i] + r[i]) * 0.5;
        let live = true;
        const began = performance.now(), p = listen(ctx, buf, { lang, local });
        p.finally(() => { live = false; }).catch(() => {});
        while (live) { await tick((at + Math.min(x.b - x.a, ((performance.now() - began) / 1000) * fps)) / total); await sleep(100); }
        const text = await p;
        out.push(text); word.textContent = text; at += x.b - x.a;
      }
      return out;
    }, { view: word });
  } catch (e) { toast(e.message, { bad: true }); return null; } finally { ctx.close(); }
}
