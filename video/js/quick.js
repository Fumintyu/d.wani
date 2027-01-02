// 下ごしらえした小さな絵だけを使って、シーケンスのおおよその見た目を描く。
// タイムラインや素材一覧の小さな絵に使う（文字・エフェクトは省いて、すばやく描く）。

import { camOf, seqOf } from './model.js';
import { fitted, innerFrame, innerPath, matrixOf, sceneAt, sourceTime, stateAt } from './scene.js';

/**
 * シーケンス s の f コマ目を、g の (x, y, w, h) に描く。A はアプリ。
 * only … このトラックだけを描く（カメラの束）、image({ c, key, seq, f }) … 細かい絵があれば返す関数（なければ小さな絵で描く）、path … key の頭につける名前
 */
export function quickPic(A, g, s, f, x, y, w, h, { only = null, image = null, path = '', deep = 0 } = {}) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = s.bg || '#000'; g.fillRect(x, y, w, h);
  const k = Math.min(w / s.w, h / s.h);
  g.translate(x + w / 2, y + h / 2); g.scale(k, k); g.translate(-s.w / 2, -s.h / 2);
  for (const e of sceneAt(s, f, only)) {
    if (e.matte) continue;
    const c = e.c || (e.k < 0.5 ? e.a : e.b) || e.a || e.b;
    if (!c || !['video', 'image', 'color', 'seq'].includes(c.kind)) continue;
    const m = c.media && A.store.medias.get(c.media), q = c.kind === 'seq' ? seqOf(A.p, c.seq) : null, size = m ? { w: m.w, h: m.h } : q, st = stateAt(c, f);
    if (c.kind !== 'color' && !size) continue;
    const box = fitted(s, st, size), r = st.crop, W = box.w, H = box.h;
    g.save();
    g.globalAlpha = Math.max(0, Math.min(1, st.op / 100));
    g.transform(...matrixOf(s, st, box));
    g.beginPath(); g.rect(-W / 2 + (W * r.l) / 100, -H / 2 + (H * r.t) / 100, W * (1 - (r.l + r.r) / 100), H * (1 - (r.t + r.b) / 100)); g.clip();
    if (c.kind === 'color') { g.fillStyle = st.color; g.fillRect(-W / 2, -H / 2, W, H); } else if (q) { if (deep < 3) quickPic(A, g, q, innerFrame(c, s, f, q), -W / 2, -H / 2, W, H, { only: camOf(q, c), image, path: innerPath(s, c, path), deep: deep + 1 }); } else { const pic = image?.({ c, key: path + c.id, seq: s, f })?.img || (m.kind === 'image' ? m.thumbs[0]?.canvas : m.thumbAt(sourceTime(c, s, f, m.duration))); if (pic) g.drawImage(pic, -W / 2, -H / 2, W, H); }
    g.restore();
  }
  g.restore();
}
