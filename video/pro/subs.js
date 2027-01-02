// 字幕ファイル（SRT・WebVTT・SBV・ASS）の読み書き。

const sec = (x) => { const m = x.trim().replace(',', '.').match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/); return m ? (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] : NaN; };
const clean = (s) => s.replace(/<\/?[a-z][^>]*>|\{\\[^}]*\}/gi, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();

/** 字幕ファイルの中身を [{ a, b, s }]（秒と文字）にする。読めなければ空 */
export function parseSubs(text) {
  const src = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'), out = [];
  if (/^\[Script Info\]|^Dialogue:/m.test(src)) {
    const order = (src.match(/^\[Events\][\s\S]*?^Format:(.*)$/m)?.[1] || 'Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text').split(',').map((x) => x.trim()), at = (k) => order.indexOf(k);
    for (const l of src.split('\n')) { if (!l.startsWith('Dialogue:')) continue; const p = l.slice(9).split(','), s = p.slice(at('Text')).join(','), a = sec(p[at('Start')]), b = sec(p[at('End')]); if (b > a) out.push({ a, b, s: clean(s.replace(/\\N/gi, '\n').replace(/\\h/g, ' ')) }); }
  } else {
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*([\d:.,]+)\s*(?:-->|,(?=\d+:))\s*([\d:.,]+)/);
      if (!m) continue;
      const a = sec(m[1]), b = sec(m[2]), body = [];
      while (++i < lines.length && lines[i].trim() !== '') { if (/^\d+$/.test(lines[i].trim()) && /-->/.test(lines[i + 1] || '')) { i--; break; } if (/-->/.test(lines[i])) { i--; break; } body.push(lines[i]); }
      const s = clean(body.join('\n'));
      if (b > a) out.push({ a, b, s });
    }
  }
  return out.filter((x) => x.s).sort((x, y) => x.a - y.a);
}

const stamp = (t, dot) => { const ms = Math.round(t * 1000), p = (n, w = 2) => String(n).padStart(w, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${dot}${p(ms % 1000, 3)}`; };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** [{ a, b, s }] を字幕ファイルの中身にする。kind … 'srt' | 'vtt' | 'txt' */
export function writeSubs(list, kind) {
  const tidy = (s) => s.trim().replace(/\n{2,}/g, '\n');
  if (kind === 'txt') return list.map((x) => tidy(x.s)).join('\n') + '\n';
  if (kind === 'vtt') return 'WEBVTT\n\n' + list.map((x) => `${stamp(x.a, '.')} --> ${stamp(x.b, '.')}\n${esc(tidy(x.s))}\n`).join('\n');
  return list.map((x, i) => `${i + 1}\r\n${stamp(x.a, ',')} --> ${stamp(x.b, ',')}\r\n${tidy(x.s).replace(/\n/g, '\r\n')}\r\n`).join('\r\n');
}

/** 長い文章を、字幕にちょうどよい長さに分ける。句読点や改行を優先する */
export function wrapSubs(text, max = 22) {
  const out = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = raw.trim();
    while ([...line].length > max) {
      const head = [...line].slice(0, max + 1).join(''), at = Math.max(...['。', '！', '？', '!', '?', '、', '，', ',', ' ', '　', '」', '）'].map((c) => head.lastIndexOf(c)));
      let n = at >= max * 0.4 ? at + 1 : 0;
      if (!n) { // 助詞などの切れ目をさがす
        const m = [...head.matchAll(/(?:から|ので|けど|って|です|ます|ました|でした|では|には|[はがをにへともで])(?=[一-龠ァ-ヶーA-Za-z0-9「])/g)].map((x) => x.index + x[0].length).filter((x) => x >= max * 0.45);
        n = m.at(-1) || [...head].slice(0, max).join('').length;
      }
      out.push(line.slice(0, n).trim()); line = line.slice(n).trim();
    }
    if (line) out.push(line);
  }
  return out;
}
