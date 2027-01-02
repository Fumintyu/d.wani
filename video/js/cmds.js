// 命令の一覧。メニュー・右クリック・ショートカット・検索は、すべてここから作る。

import { EASES } from './anim.js';
import { AFX_PRESETS, AFX, AFX_CATS } from './dsp.js';
import { FX, FX_CATS } from './fx.js';
import { showKey } from './keys.js';
import { camOf, isVisual, lengthOf, seqOf } from './model.js';
import { camsOf } from './multi.js';
import * as O from './ops.js';
import { LABELS } from './presets.js';
import { prefs } from './store.js';
import { TRANS, TRANS_CATS } from './trans.js';
import { openMenu, toast } from './ui.js';
import { TOOLS } from './app.js';

/** 命令を作る。id, g（分類）, name, keys, run, on（使えるか）, check（印）, repeat（押しっぱなしでくり返す） */
export function makeCmds(A) {
  const { store, player } = A, has = () => store.sel.size > 0, any = () => !!A.s && lengthOf(A.s) > 0, vis = () => store.clips.some(isVisual), snd = () => store.clips.some((c) => c.kind === 'audio' || c.link), timed = () => store.clips.some((c) => ['video', 'audio', 'seq'].includes(c.kind)), pref = (k, v = !prefs[k]) => store.pref(k, v), mon = () => A.monitor;
  const L = [];
  const add = (g, list) => { for (const [id, name, keys, run, o] of list) L.push({ id, g, name, keys: keys ? [keys].flat() : [], run, ...o }); };
  add('ファイル', [
    ['home', '作品の一覧へ', 'Ctrl+Alt+H', () => A.emit('home'), { icon: 'back' }],
    ['import', '素材を読み込む…', 'Ctrl+I', () => A.emit('import'), { icon: 'plus' }],
    ['adopt', 'ほかの作品から取り込む…', null, () => A.emit('adopt'), { icon: 'folder' }],
    ['export', '動画を書き出す…', 'Ctrl+M', () => A.emit('export'), { icon: 'share', on: any }],
    ['queue', '続けて書き出す（予約の一覧）…', null, () => A.emit('export', { list: true }), { icon: 'list', on: () => A.p.seqs.some((s) => lengthOf(s)) }],
    ['still', 'いまの画面を画像で保存…', 'Ctrl+Shift+E', () => A.emit('still'), { icon: 'camera', on: any }],
    ['save', '保存する', 'Ctrl+S', () => store.save(true).then((ok) => ok && toast('保存しました。')), { icon: 'save', always: true }],
    ['versions', '前の状態に戻す（自動バックアップ）…', null, () => A.emit('versions'), { icon: 'history' }],
    ['pack', '作品をファイルに書き出す…', null, () => A.emit('pack'), { icon: 'folder' }],
    ['xml', 'Premiere・DaVinci 用の XML を書き出す…', null, () => A.emit('xml'), { on: any }],
    ['capsin', '字幕ファイルを読み込む（SRT・VTT）…', null, () => A.emit('capsin'), { icon: 'cc' }],
    ['capsout', '字幕ファイルを書き出す…', null, () => A.emit('capsout'), { on: () => O.tracksOf(A.s, 'c').some((t) => t.clips.length) }],
    ['name', '作品の名前を変える…', null, () => A.emit('rename'), { icon: 'edit' }],
  ]);
  add('編集', [
    ['undo', '元に戻す', 'Ctrl+Z', () => { if (!store.canUndo && !store.dragging) return; const l = store.hist[store.at]?.label; store.undo(); toast(`元に戻しました：${l}`, { ms: 1400 }); }, { icon: 'undo', on: () => store.canUndo, repeat: true }],
    ['redo', 'やり直す', ['Ctrl+Shift+Z', 'Ctrl+Y'], () => { if (!store.canRedo) return; store.redo(); toast(`やり直しました：${store.hist[store.at].label}`, { ms: 1400 }); }, { icon: 'redo', on: () => store.canRedo, repeat: true }],
    ['cut', '切り取り', 'Ctrl+X', () => A.cut(), { icon: 'scissors', on: has }],
    ['copy', 'コピー', 'Ctrl+C', () => A.copy() && toast('コピーしました。', { ms: 1400 }), { icon: 'copy', on: has }],
    ['paste', '貼りつけ', 'Ctrl+V', () => A.paste(), { on: () => !!store.clip }],
    ['pasteIns', '差しこんで貼りつけ', 'Ctrl+Shift+V', () => A.paste('insert'), { on: () => !!store.clip }],
    ['pasteAttr', '属性を貼りつけ…', 'Ctrl+Alt+V', () => A.emit('attrs'), { on: () => !!store.attrs && has() }],
    ['dup', '複製', 'Ctrl+Shift+/', () => A.duplicate(), { icon: 'dup', on: has }],
    ['del', '消す', ['Delete', 'Backspace'], () => A.del(), { icon: 'trash', on: () => has() || !!store.pick }],
    ['rdel', '消して詰める', ['Shift+Delete', 'Shift+Backspace'], () => A.del(true), { icon: 'trash', on: () => has() || store.pick?.kind === 'gap' }],
    ['all', 'すべて選ぶ', 'Ctrl+A', () => A.selectAll(), { on: any }],
    ['none', '選択を外す', ['Ctrl+Shift+A', 'Esc'], () => { if (A.tl?.cancel()) return; if (A.pm?.escape?.()) return; store.select([]); }, {}],
    ['after', '再生位置より後ろを全部選ぶ', null, () => A.selectFrom(A.f), { on: any }],
    ['here', '再生位置のクリップを選ぶ', 'D', () => A.selectAt(), { on: any }],
    ['find', '機能をさがす…', ['Ctrl+Shift+P', 'F1'], () => A.emit('palette'), { icon: 'search', always: true }],
    ['keys', 'キーボードショートカット…', 'Ctrl+Alt+K', () => A.emit('keys'), { icon: 'keys' }],
  ]);
  add('クリップ', [
    ['speed', '速さと向き…', 'Ctrl+R', () => A.emit('speed'), { icon: 'speed', on: timed }],
    ['rev', '逆再生にする・戻す', null, () => { const on = !store.clips.find((c) => 'rev' in c)?.rev; A.setSpeed({ rev: on }, on ? '逆再生' : '逆再生をやめる'); }, { on: timed }],
    ['freeze', 'いまの場面を2秒止める', 'Ctrl+Shift+F', () => A.freeze(), { icon: 'camera' }],
    ['off', '有効・無効を切りかえる', 'Shift+E', () => A.toggleOff(), { on: has, check: () => store.clips.length > 0 && store.clips.every((c) => !c.off) }],
    ['link', '映像と音声をリンク・解除', 'Ctrl+L', () => A.link(), { icon: 'link', on: has }],
    ['group', 'グループ化', 'Ctrl+G', () => A.group(), { on: () => store.sel.size > 1 }],
    ['ungroup', 'グループを解除', 'Ctrl+Shift+G', () => A.ungroup(), { on: () => store.clips.some((c) => c.grp) }],
    ['nest', 'ネスト（1つにまとめる）…', null, () => A.nest(), { icon: 'nest', on: has }],
    ['rename', '名前を変える…', null, () => A.rename(store.main.id), { on: has }],
    ['gain', '音の大きさ…', 'G', () => A.emit('gain'), { icon: 'volume', on: snd }],
    ['norm', '音の大きさをそろえる（−16 LUFS）', null, () => A.emit('normalize'), { on: snd }],
    ['detach', '音声を消して映像だけにする', null, () => { const ids = store.clips.filter(isVisual).flatMap((c) => O.withLinked(A.s, [c.id])).filter((id) => O.find(A.s, id).c.kind === 'audio'); if (ids.length) A.edit('音声を消す', (q) => { O.remove(q, ids); }); }, { icon: 'detach', on: () => store.clips.some((c) => isVisual(c) && c.link) }],
    ['fitW', '画面に収める', null, () => A.setProp('fit', 'contain', { label: '画面に収める' }), { on: vis }],
    ['fitC', '画面いっぱいに広げる', 'Shift+F', () => A.setProp('fit', 'cover', { label: '画面いっぱいに' }), { on: vis }],
    ['center', '画面のまん中に置く', null, () => A.tweak('まん中に置く', (c) => { delete c.k.x; delete c.k.y; c.x = c.y = 0; }, { ids: store.clips.filter(isVisual).map((c) => c.id) }), { on: vis }],
    ['rotR', '右に90°回す', null, () => A.setProp('rot', (v) => v + 90, { label: '回転' }), { icon: 'rotate', on: vis }],
    ['flipH', '左右を反転', null, () => A.setProp('flipH', (v) => !v, { label: '左右反転' }), { icon: 'flipH', on: vis }],
    ['flipV', '上下を反転', null, () => A.setProp('flipV', (v) => !v, { label: '上下反転' }), { icon: 'flipV', on: vis }],
    ['matte', '上の文字や図形の形で切り抜く・やめる', null, () => A.matte(), { icon: 'matte', on: vis, check: () => A.matted.length > 0 }],
    ['clearFx', 'エフェクトを全部外す', null, () => A.edit('エフェクトを全部外す', (q) => { for (const c of store.clips) { const x = O.find(q, c.id).c, k = x.fx ? 'fx' : 'afx'; x[k] = []; for (const p of Object.keys(x.k)) if (p.startsWith(k + '.')) delete x.k[p]; } }), { on: has }],
    ['subclip', '素材の一部を、別の素材として登録…', 'Ctrl+U', () => A.subclip(), { icon: 'subclip', on: () => (A.focus === 'source' && !!A.sm?.media) || store.clips.some((c) => c.media && c.speed > 0) }],
    ['sameLabel', '同じ色のクリップを全部選ぶ', null, () => A.sameLabel(), { icon: 'paint', on: has }],
    ['match', '素材ビューアーで同じ場面を開く', 'F', () => { const c = store.main?.media ? store.main : A.s.tracks.filter((t) => t.type === 'v').map((t) => O.clipAt(t, A.f)).findLast((x) => x?.media); if (c) A.emit('source', { media: c.media, clip: c, at: A.f }); }],
    ['replace', '素材を別のファイルに入れかえる…', null, () => A.emit('replace'), { on: () => !!store.main?.media }],
    ['reveal', '素材の一覧で見つける', null, () => A.emit('reveal', store.main.media), { on: () => !!store.main?.media }],
  ]);
  add('シーケンス', [
    ['split', '再生位置で切る', ['Ctrl+K', 'Ctrl+B'], () => A.split(), { icon: 'split', on: any }],
    ['splitAll', '全部のトラックを切る', 'Ctrl+Shift+K', () => A.split(true), { on: any }],
    ['trimIn', '再生位置まで頭を削って詰める', 'Q', () => A.trimTo('in'), { icon: 'cutL', on: any }],
    ['trimOut', '再生位置から後ろを削って詰める', 'W', () => A.trimTo('out'), { icon: 'cutR', on: any }],
    ['extend', '端を再生位置まで動かす', 'E', () => A.extend(), { on: any }],
    ['trimMode', '切れ目を2画面で見ながら直す（トリム）', 'Shift+T', () => A.trimMode(), { icon: 'split', on: any, check: () => !!A.trimming }],
    ['join', '切れ目をつなぎ直す', 'Ctrl+J', () => A.join(), { icon: 'join', on: any }],
    ['joinAll', '切っただけの所を全部つなぐ', null, () => A.joinAll(), { on: any }],
    ['trans', '映像のトランジションをつける', 'Ctrl+D', () => A.addTrans(null, { sound: false }), { icon: 'trans', on: any }],
    ['atrans', '音のトランジションをつける', 'Ctrl+Shift+D', () => A.addTrans(null, { sound: true }), { on: any }],
    ['btrans', '映像と音のトランジションをつける', 'Shift+D', () => A.addTrans(), { on: any }],
    ['lift', 'リフト（範囲を消す）', ';', () => A.lift(false), { icon: 'lift', on: any }],
    ['extract', '抽出（範囲を消して詰める）', "'", () => A.lift(true), { icon: 'extract', on: any }],
    ['gap', 'すき間を詰める', null, () => A.closeGap(), { on: any }],
    ['gaps', 'すき間を全部詰める', null, () => A.closeAll(), { on: any }],
    ['newSeq', '新しいシーケンス…', 'Ctrl+N', () => A.emit('newseq'), { icon: 'film' }],
    ['dupSeq', 'シーケンスを複製', null, () => A.dupSeq(), { icon: 'dup' }],
    ['partSeq', '範囲を新しいシーケンスにする', 'Shift+U', () => A.partSeq(), { icon: 'subclip', on: any }],
    ['seqSet', 'シーケンスの設定…', null, () => A.emit('seqset'), { icon: 'gear' }],
    ['addV', '映像トラックを追加', null, () => A.edit('トラックを追加', (q) => { O.addTrack(q, 'v'); })], ['addA', '音声トラックを追加', null, () => A.edit('トラックを追加', (q) => { O.addTrack(q, 'a'); })], ['trackLine', 'トラック全体の音量の線を出す・しまう', null, () => { if (A.phone) { A.emit('open', 'mixer'); return; } const on = A.s.tracks.some((t) => t.line); A.edit('線の表示', (q) => { for (const t of O.tracksOf(q, 'a')) t.line = on ? '' : 'vol'; }, { settle: false }); }, { icon: 'graph', on: any, check: () => !A.phone && !!A.s?.tracks.some((t) => t.line) }], ['addC', '字幕トラックを追加', null, () => { A.edit('字幕トラックを追加', (q) => { O.addTrack(q, 'c'); }); A.emit('open', 'caps'); }],
    ['fit', '全体を表示', '\\', () => A.tl.fit(), { icon: 'expand' }],
    ['zin', '拡大', ['=', '+'], () => A.tl.zoom(A.tl.z * 1.5), { repeat: true }], ['zout', '縮小', '-', () => A.tl.zoom(A.tl.z / 1.5), { repeat: true }],
    ['tall', 'トラックを高く', 'Ctrl+=', () => A.tl.heights(1), { repeat: true }], ['short', 'トラックを低く', 'Ctrl+-', () => A.tl.heights(-1), { repeat: true }],
    ['snap', 'スナップ（吸いつく）', 'S', () => pref('snap'), { icon: 'magnet', check: () => prefs.snap }],
    ['linked', '映像と音声を一緒に選ぶ', null, () => pref('linked'), { icon: 'link', check: () => prefs.linked }],
    ['magnet', 'いつもすき間を詰めておく', null, () => { pref('magnet'); if (prefs.magnet) A.edit('すき間を詰める', () => true); }, { check: () => prefs.magnet }],
  ]);
  add('マーカー', [
    ['in', 'インをマーク', 'I', () => mon().mark('in'), { icon: 'markIn' }], ['out', 'アウトをマーク', 'O', () => mon().mark('out'), { icon: 'markOut' }],
    ['markClip', 'クリップの範囲をマーク', 'X', () => A.markClip(), { on: any }], ['clearIO', 'イン・アウトを消す', 'Ctrl+Shift+X', () => mon().clear()],
    ['goIn', 'インへ移動', 'Shift+I', () => mon().goMark('in'), { icon: 'goIn' }], ['goOut', 'アウトへ移動', 'Shift+O', () => mon().goMark('out'), { icon: 'goOut' }],
    ['marker', 'マーカーを追加', 'M', () => { const id = A.addMark(); if (!player.playing && id && A.s.marks.find((m) => m.id === id)?.name === '' && store.pick?.id === id) A.emit('mark', id); }, { icon: 'marker' }],
    ['nextM', '次のマーカーへ', 'Shift+M', () => A.jump(1, true)], ['prevM', '前のマーカーへ', 'Ctrl+Shift+M', () => A.jump(-1, true)],
    ['clearM', 'マーカーを全部消す', null, () => A.edit('マーカーを全部消す', (q) => { q.marks = []; }), { on: () => A.s?.marks.length > 0 }],
    ['chapters', 'YouTube の目次をコピー', null, () => A.emit('chapters'), { on: () => A.s?.marks.length > 0 }],
  ]);
  add('再生', [
    ['play', '再生・停止', 'Space', () => mon().toggle(), { icon: 'play' }], ['jkl-j', '逆向きに再生（押すたびに速く）', 'J', () => mon().shuttle(-1)], ['jkl-k', '止める', 'K', () => mon().pause()], ['jkl-l', '再生（押すたびに速く）', 'L', () => mon().shuttle(1)],
    ['playIO', 'インからアウトまで再生', 'Ctrl+Shift+Space', () => mon().playRange()], ['around', '再生位置の前後を再生', 'Shift+K', () => { const f = A.f, n = A.sec(2); player.preview(Math.max(0, f - n), Math.min(lengthOf(A.s), f + n), f); }, { on: any }],
    ['prev', '1コマ戻る', 'Left', () => mon().step(-1), { repeat: true }], ['next', '1コマ進む', 'Right', () => mon().step(1), { repeat: true }],
    ['prev5', '5コマ戻る', 'Shift+Left', () => mon().step(-5), { repeat: true }], ['next5', '5コマ進む', 'Shift+Right', () => mon().step(5), { repeat: true }],
    ['prevE', '前の切れ目へ', 'Up', () => mon().jump(-1), { icon: 'prevE', repeat: true }], ['nextE', '次の切れ目へ', 'Down', () => mon().jump(1), { icon: 'nextE', repeat: true }],
    ['top', '最初へ', 'Home', () => mon().seek(0)], ['end', '最後へ', 'End', () => mon().seek(mon().len)],
    ['loop', 'くり返し再生', 'Ctrl+Shift+L', () => { pref('loop'); player.loop = prefs.loop; }, { icon: 'loop', check: () => prefs.loop }],
    ['insert', '素材を差しこむ', ',', () => A.emit('insert', 'insert'), { icon: 'insert' }], ['overwrite', '素材を上書きで置く', '.', () => A.emit('insert', 'over'), { icon: 'overwrite' }],
  ]);
  add('微調整', [
    ['nL', 'クリップを1コマ左へ', 'Alt+Left', () => A.nudge(-1), { repeat: true, on: has }], ['nR', 'クリップを1コマ右へ', 'Alt+Right', () => A.nudge(1), { repeat: true, on: has }], ['nL5', 'クリップを5コマ左へ', 'Alt+Shift+Left', () => A.nudge(-5), { repeat: true, on: has }], ['nR5', 'クリップを5コマ右へ', 'Alt+Shift+Right', () => A.nudge(5), { repeat: true, on: has }],
    ['nU', 'クリップを1つ上のトラックへ', 'Alt+Up', () => A.nudgeTrack(1), { on: has }], ['nD', 'クリップを1つ下のトラックへ', 'Alt+Down', () => A.nudgeTrack(-1), { on: has }],
    ['tL', '切れ目を1コマ左へ（または画面の上で左へ）', 'Ctrl+Left', () => A.shift(-1, 0), { repeat: true }], ['tR', '切れ目を1コマ右へ（または画面の上で右へ）', 'Ctrl+Right', () => A.shift(1, 0), { repeat: true }], ['tU', '画面の上で上へ', 'Ctrl+Up', () => A.shift(0, -1), { repeat: true }], ['tD', '画面の上で下へ', 'Ctrl+Down', () => A.shift(0, 1), { repeat: true }],
    ['tL5', '切れ目を5コマ左へ', 'Ctrl+Shift+Left', () => A.shift(-5, 0), { repeat: true }], ['tR5', '切れ目を5コマ右へ', 'Ctrl+Shift+Right', () => A.shift(5, 0), { repeat: true }], ['tU5', '画面の上で上へ（大きく）', 'Ctrl+Shift+Up', () => A.shift(0, -5), { repeat: true }], ['tD5', '画面の上で下へ（大きく）', 'Ctrl+Shift+Down', () => A.shift(0, 5), { repeat: true }],
    ['sL', '中身を1コマ前へ', 'Ctrl+Alt+Left', () => A.slipBy(-1), { repeat: true, on: has }], ['sR', '中身を1コマ後ろへ', 'Ctrl+Alt+Right', () => A.slipBy(1), { repeat: true, on: has }],
    ['vUp', '音量を1dB上げる', ']', () => A.setProp('vol', (v) => Math.min(12, Math.round((v + 1) * 10) / 10), { label: '音量', tag: 'vol', ids: store.clips.filter((c) => c.kind === 'audio').map((c) => c.id), like: store.clips.find((c) => c.kind === 'audio') }), { repeat: true, on: () => store.clips.some((c) => c.kind === 'audio') }],
    ['vDn', '音量を1dB下げる', '[', () => A.setProp('vol', (v) => Math.max(-60, Math.round((v - 1) * 10) / 10), { label: '音量', tag: 'vol', ids: store.clips.filter((c) => c.kind === 'audio').map((c) => c.id), like: store.clips.find((c) => c.kind === 'audio') }), { repeat: true, on: () => store.clips.some((c) => c.kind === 'audio') }],
  ]);
  add('追加', [
    ['text', '文字を追加', 'Ctrl+T', () => { const id = A.addText(); A.emit('typing', id); }, { icon: 'text' }], ['adjust', '調整レイヤーを追加', null, () => A.addAdjust(), { icon: 'adjust' }], ['black', '黒い画面を追加', null, () => A.addColor('#000000'), { icon: 'card' }], ['color', '単色を追加', null, () => { A.addColor('#3f9a63'); A.emit('open', 'props'); }],
    ['rec', '声を録音する…', null, () => A.emit('rec'), { icon: 'mic' }], ['cam', '画面やカメラを録画する…', null, () => A.emit('cam'), { icon: 'rec' }],
  ]);
  add('自動', [
    ['silence', '無音の部分を自動で切る…', null, () => A.emit('auto', 'silence'), { icon: 'sparkle', on: any }], ['scenes', '場面の変わり目で切る…', null, () => A.emit('auto', 'scenes'), { icon: 'scissors', on: () => store.clips.some((c) => c.kind === 'video') || !!store.s?.tracks.find((t) => t.id === store.s.tv)?.clips.some((c) => c.kind === 'video') }], ['beats', '音楽の拍にマーカーを打つ…', null, () => A.emit('auto', 'beats'), { icon: 'beat', on: any }], ['remix', '音楽の長さを合わせる…', null, () => A.emit('auto', 'remix'), { icon: 'music', on: any }],
    ['track', '動くものを追いかける・くっつける…', null, () => A.emit('auto', 'track'), { icon: 'track', on: () => !!store.main && isVisual(store.main) && store.main.kind !== 'adjust' }], ['stab', '手ぶれをおさえる…', null, () => A.emit('auto', 'stab'), { icon: 'stab', on: () => store.main?.kind === 'video' }], ['duck', '話している間だけ音楽を小さくする…', null, () => A.emit('auto', 'duck'), { icon: 'volume', on: any }],
    ['autocap', '話している所に字幕の枠を作る…', null, () => A.emit('auto', 'caps'), { icon: 'cc', on: any }], ['syncA', '音で位置を合わせる（別録り・複数カメラ）', null, () => A.emit('auto', 'sync'), { icon: 'sync', on: () => store.sel.size > 1 }], ['reframe', 'たて動画・正方形に作りかえる…', null, () => A.emit('auto', 'reframe'), { icon: 'ratio', on: any }], ['proxy', '軽いコピーを作って動きをなめらかに…', null, () => A.emit('auto', 'proxy'), { icon: 'speed', on: () => store.medias.size > 0 }],
    ['bake', '重い所を先に描いておく…', 'Enter', () => A.emit('auto', 'bake'), { icon: 'film', on: any }], ['unbake', '描いておいた分を消す', null, () => { A.bakes.clear(); toast('描いておいた分を消しました。'); }, { on: () => A.bakes.list.length > 0 }],
  ]);
  add('表示', [
    ['max', 'パネルを大きくする・戻す', '`', () => A.docks?.max(A.focusPanel)], ['full', 'プレビューを全画面で見る', ['Ctrl+`', 'Shift+`'], () => A.emit('full'), { icon: 'full' }],
    ['safe', 'セーフマージン', null, () => pref('safe'), { icon: 'safe', check: () => prefs.safe }], ['guides', '3分割の線', null, () => pref('guides'), { check: () => prefs.guides }], ['alpha', '透明なところを市松模様で', null, () => { pref('transparent'); player.showAlpha = prefs.transparent; player.redraw(); }, { check: () => prefs.transparent }],
    ['scrub', '動かしながら音を聞く', 'Shift+S', () => { pref('scrub'); player.scrubSound = prefs.scrub; }, { check: () => prefs.scrub }],
    ['tcTc', '時間：時:分:秒:コマ', null, () => pref('tc', 'tc'), { check: () => prefs.tc === 'tc' }], ['tcSec', '時間：分:秒.小数', null, () => pref('tc', 'sec'), { check: () => prefs.tc === 'sec' }], ['tcFr', '時間：コマ数', null, () => pref('tc', 'frame'), { check: () => prefs.tc === 'frame' }],
    ...[['all', '並べる'], ['head', '両端だけ'], ['none', 'なし']].map(([v, n]) => ['th-' + v, `クリップの絵：${n}`, null, () => pref('thumbs', v), { check: () => prefs.thumbs === v }]), ['waves', '音の波形', null, () => pref('waves'), { check: () => prefs.waves }], ['names', 'クリップの名前', null, () => pref('names'), { check: () => prefs.names }],
    ...[['page', 'ページごとに'], ['smooth', 'なめらかに'], ['none', '動かさない']].map(([v, n]) => ['fo-' + v, `再生中のスクロール：${n}`, null, () => pref('follow', v), { check: () => prefs.follow === v }]),
    ...[['bin', '素材', 'Shift+1'], ['source', '素材ビューアー', 'Shift+2'], ['program', 'プレビュー', 'Shift+4'], ['props', '設定', 'Shift+5'], ['mixer', '音のミキサー', 'Shift+6'], ['effects', 'エフェクト', 'Shift+7'], ['color', 'カラー', 'Shift+8'], ['titles', '文字・図形', 'Shift+9'], ['cams', 'カメラの切りかえ', 'Shift+3'], ['scopes', 'スコープ'], ['caps', '字幕'], ['history', '履歴'], ['marks', 'マーカー']].map(([v, n, k]) => ['w-' + v, `パネル：${n}`, k || null, () => A.emit('open', v)]),
    ['resetWs', '画面の並びを元に戻す', null, () => A.emit('resetws')], ['prefs', '環境設定…', 'Ctrl+,', () => A.emit('prefs'), { icon: 'gear' }],
  ]);
  add('カメラ', [
    ['multicam', 'カメラの束を作る（切りかえ編集）…', null, () => A.emit('multicam'), { icon: 'cams', on: () => [...store.medias.values()].filter((m) => m.kind === 'video').length > 1 || store.sel.size > 1 }],
    ['flatcam', 'カメラの束をばらす', null, () => A.flatCam(), { icon: 'flat', on: () => store.clips.some((c) => c.cam) || !!A.cam }],
    ...Array.from({ length: 9 }, (_, i) => [`cam-${i + 1}`, `カメラ${i + 1}に切りかえる`, String(i + 1), () => A.camTo(i), { on: () => !!A.cam }]),
    ...Array.from({ length: 9 }, (_, i) => [`camcut-${i + 1}`, `ここで切って、後ろをカメラ${i + 1}にする`, `Alt+${i + 1}`, () => A.camTo(i, { cut: true }), { on: () => !!A.cam }]),
  ]);
  add('道具', TOOLS.map((t) => ['tool-' + t.id, t.name, t.id === 'a' ? 'A' : t.id.toUpperCase(), () => A.setTool(t.id), { icon: t.icon, check: () => A.tool === t.id }]));
  add('ヘルプ', [['help', '使い方', null, () => A.emit('help'), { icon: 'info' }]]);
  return L;
}

/** PCの画面だけで意味のある命令。スマホの一覧には出さない */
const DESK_ONLY = new Set(['max', 'resetWs', 'tall', 'short', 'keys', 'fo-page', 'fo-smooth', 'fo-none']);
/** 命令の id の並びから、メニューの項目を作る */
export function menuOf(A, list) {
  return list.map((x) => {
    if (A.phone && DESK_ONLY.has(x)) return false;
    if (x === null || typeof x === 'object') return x?.sub && Array.isArray(x.sub) ? { ...x, sub: menuOf(A, x.sub) } : x;
    const c = A.cmds.find((q) => q.id === x);
    if (!c) throw new Error('知らない命令 ' + x);
    const on = !c.on || !!c.on(), ck = c.check?.();
    return { text: c.name, icon: c.icon, key: showKey(A.keys?.keysOf(c.id)[0]), run: () => A.run(c.id), on, check: ck };
  });
}

/** 上のメニュー */
export const BAR = [
  ['ファイル', ['home', null, 'import', 'adopt', 'rec', 'cam', 'capsin', null, 'save', 'versions', 'name', null, 'export', 'queue', 'still', 'capsout', 'pack', 'xml']],
  ['編集', ['undo', 'redo', null, 'cut', 'copy', 'paste', 'pasteIns', 'pasteAttr', 'dup', null, 'del', 'rdel', null, 'all', 'after', 'none', null, 'find', 'keys', 'prefs']],
  ['クリップ', (A) => ['speed', 'rev', 'freeze', null, { text: 'エフェクト', icon: 'fx', sub: fxMenu(A) }, { text: 'トランジション', icon: 'trans', sub: transMenu(A) }, 'matte', 'pasteAttr', 'clearFx', null, 'gain', 'norm', 'detach', null, { text: '画面の中の位置', icon: 'place', sub: ['fitW', 'fitC', 'center', null, 'rotR', 'flipH', 'flipV'] }, null, 'link', 'group', 'ungroup', 'nest', 'off', null, 'rename', 'replace', 'reveal', 'match']],
  ['シーケンス', ['split', 'splitAll', 'trimIn', 'trimOut', 'extend', 'trimMode', 'join', 'joinAll', null, 'trans', 'atrans', 'btrans', null, 'lift', 'extract', 'gap', 'gaps', null, 'newSeq', 'partSeq', 'dupSeq', 'seqSet', null, 'multicam', 'flatcam', null, 'addV', 'addA', 'addC', 'trackLine', null, 'snap', 'linked', 'magnet', null, 'fit', 'zin', 'zout', 'tall', 'short']],
  ['追加', ['text', 'black', 'color', 'adjust', null, 'rec', 'cam']],
  ['自動', ['silence', 'scenes', null, 'beats', 'remix', null, 'autocap', 'duck', 'syncA', 'multicam', null, 'track', 'stab', 'reframe', null, 'proxy', 'bake', 'unbake']],
  ['マーカー', ['in', 'out', 'markClip', 'clearIO', 'goIn', 'goOut', null, 'marker', 'nextM', 'prevM', 'clearM', null, 'chapters']],
  ['表示', (A) => ['full', 'max', null, 'safe', 'guides', 'alpha', null, { text: '時間の表し方', icon: 'clock', sub: ['tcTc', 'tcSec', 'tcFr'] }, { text: 'タイムライン', icon: 'film', sub: ['th-all', 'th-head', 'th-none', null, 'waves', 'names', null, 'fo-page', 'fo-smooth', 'fo-none'] }, 'loop', 'scrub', null, { text: 'パネル', icon: 'grid', sub: A.cmds.filter((c) => c.id.startsWith('w-')).map((c) => c.id) }, 'resetWs']],
  ['ヘルプ', ['help', 'find', 'keys']],
];
const fxMenu = (A) => FX_CATS.map((cat) => ({ text: cat, sub: FX.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => A.addFx(x.id) })) })).concat([null], AFX_CATS.map((cat) => ({ text: '音：' + cat, sub: AFX.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => A.addAfx([[x.id, {}]]) })) })), [{ text: '音：おすすめの組み合わせ', sub: AFX_PRESETS.map((x, i) => ({ text: x.name, run: () => A.addAfxPreset(i) })) }]);
const transMenu = (A) => TRANS_CATS.map((cat) => ({ text: cat, sub: TRANS.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => A.addTrans(x.id) })) }));

/** 右クリックの一覧 */
export function contextMenu(A, kind, e, data = {}) {
  const { store } = A, at = { x: e.clientX, y: e.clientY }, labels = { text: 'ラベルの色', icon: 'paint', sub: [...LABELS.map(([v, n]) => ({ text: n, color: v || '#555', run: () => A.setLabel(v) })), null, 'sameLabel'] };
  const list = {
    clip: () => { const c = store.main, two = store.sel.size > 1; return ['split', A.seams.length > 0 && 'join', 'dup', 'copy', 'cut', 'pasteAttr', null, 'del', 'rdel', null, c.kind === 'text' && { text: '文字を打ち直す', icon: 'edit', run: () => A.emit('typing', c.id) }, (c.kind === 'seq' || c.seq) && { text: '中を開いて編集する', icon: 'nest', run: () => store.enter(c.seq) }, c.kind === 'seq' && c.cam && { text: 'カメラ', icon: 'cams', sub: camsOf(seqOf(A.p, c.seq)).map((x) => ({ text: `${x.no}．${x.name}`, check: x.id === camOf(seqOf(A.p, c.seq), c), run: () => A.setCam(x.id) })) }, c.cam && 'flatcam', ['video', 'audio', 'seq'].includes(c.kind) && 'speed', c.kind === 'video' && 'freeze', { text: 'エフェクト', icon: 'fx', sub: () => menuOf(A, fxMenu(A)) }, 'trans', isVisual(c) && c.kind !== 'adjust' && 'matte', null, isVisual(c) && { text: '画面の中の位置', icon: 'place', sub: ['fitW', 'fitC', 'center', null, 'rotR', 'flipH', 'flipV'] }, store.clips.some((x) => x.kind === 'audio') && 'gain', store.clips.some((x) => isVisual(x) && x.link) && 'detach', null, 'link', two && 'group', c.grp && 'ungroup', 'nest', 'off', null, labels, 'rename', c.media && 'replace', c.media && 'reveal'].filter((x) => x !== false && x !== undefined && x !== ''); },
    gap: () => [{ text: 'すき間を詰める', run: () => A.closeGap() }, 'gaps', null, 'paste'],
    timeline: () => ['paste', null, 'text', 'adjust', null, 'addV', 'addA', 'addC', null, 'snap', 'fit'],
    trans: () => { const { pick } = store, hit = O.find(A.s, pick.id), isA = hit?.t.type === 'a'; return [isA ? { text: '種類', sub: [['power', 'なめらか'], ['gain', '一定の変化'], ['exp', '急な変化']].map(([v, n]) => ({ text: n, check: hit.c[pick.side].type === v, run: () => A.edit('音のトランジション', (q) => { O.find(q, pick.id).c[pick.side].type = v; }) })) } : { text: '別の種類に変える', icon: 'trans', sub: TRANS_CATS.map((cat) => ({ text: cat, sub: TRANS.filter((x) => x.cat === cat).map((x) => ({ text: x.name, run: () => A.swapTrans(x.id) })) })) }, null, { text: 'トランジションを消す', icon: 'trash', danger: true, run: () => A.del() }]; },
    key: () => [...EASES.map((x) => ({ text: x.name, run: () => A.easeKeys(x.e) })), null, { text: 'キーフレームを消す', icon: 'trash', danger: true, run: () => A.del() }],
    mark: () => [{ text: 'マーカーを編集…', icon: 'edit', run: () => A.emit('mark', data.id) }, { text: '色', icon: 'paint', sub: LABELS.slice(1).map(([v, n]) => ({ text: n, color: v, run: () => A.edit('マーカーの色', (q) => { q.marks.find((m) => m.id === data.id).color = v; }) })) }, null, { text: 'マーカーを消す', icon: 'trash', danger: true, run: () => A.del() }, 'clearM'],
    ruler: () => [{ text: 'ここにマーカーを追加', icon: 'marker', run: () => A.addMark(data.f) }, null, 'in', 'out', 'markClip', 'clearIO', null, 'bake', null, 'tcTc', 'tcSec', 'tcFr'],
  }[kind]();
  const title = A.phone ? { clip: store.sel.size > 1 ? `${store.sel.size}個のクリップ` : store.main?.name || 'クリップ', gap: 'すき間', timeline: 'タイムライン', trans: 'トランジション', key: 'キーフレーム', mark: 'マーカー', ruler: '時間' }[kind] : undefined;
  openMenu(menuOf(A, list), at, { title });
}
