// キーボードショートカット。「Ctrl+Shift+K」のような書き方で持ち、Mac では Ctrl を ⌘ と読みかえる。

import { prefs } from './store.js';

export const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const NAMES = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc', Del: 'Delete' };
const CODES = { Minus: '-', Equal: '=', Comma: ',', Period: '.', Semicolon: ';', Quote: "'", Slash: '/', Backquote: '`', BracketLeft: '[', BracketRight: ']', Backslash: '\\', IntlRo: '\\', IntlYen: '\\', Space: 'Space' };

/** 押されたキーの呼び名の候補。日本語入力がオンのままでも、キーの位置から読み取る */
export function combos(e) {
  const mod = MAC ? e.metaKey : e.ctrlKey, head = (mod ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : ''), code = e.code || '', ime = e.key === 'Process' || e.key === 'Unidentified' || e.isComposing || (e.key?.length === 1 && e.key.charCodeAt(0) > 126);
  let key = NAMES[e.key] || e.key || '';
  if (/^Digit\d$/.test(code)) key = code[5];
  else if (/^Numpad\d$/.test(code)) key = code[6];
  else if (ime || (e.altKey && MAC)) key = /^Key[A-Z]$/.test(code) ? code[3] : CODES[code] || NAMES[code] || code;
  if (key.length === 1) key = key.toUpperCase();
  const sign = key.length === 1 && !/[A-Z0-9]/.test(key), out = [head + (e.shiftKey ? 'Shift+' : '') + key];
  if (sign && e.shiftKey) out.push(head + key); // 「=」「+」のように、Shiftを押さないと打てない配列もある
  const at = CODES[code];
  if (e.shiftKey && at && at !== key && key.length === 1) out.push(head + 'Shift+' + at); // Shift を押すと別の記号になるキーは、キーの位置でも見る
  return out;
}
const SHOW = { Ctrl: '⌘', Shift: '⇧', Alt: '⌥', Delete: '⌦', Backspace: '⌫' }, WORDS = { Left: '←', Right: '→', Up: '↑', Down: '↓', Space: 'スペース' };
/** 画面に出すときの書き方 */
export function showKey(c) {
  if (!c) return '';
  const parts = c.endsWith('++') ? [...c.slice(0, -2).split('+').filter(Boolean), '+'] : c === '+' ? ['+'] : c.split('+');
  return MAC ? parts.map((x) => SHOW[x] || WORDS[x] || x).join('') : parts.map((x) => WORDS[x] || x).join('+');
}

/** 命令の一覧と、キーの割り当て */
export class Keys {
  #map = new Map();
  constructor(cmds, { run, busy }) { this.cmds = cmds; this.run = run; this.busy = busy; this.build(); addEventListener('keydown', (e) => this.#down(e), true); }
  keysOf(id) { return prefs.keys[id] ?? this.cmds.find((c) => c.id === id)?.keys ?? []; }
  build() { this.#map.clear(); for (const c of this.cmds) for (const k of this.keysOf(c.id)) if (k && !this.#map.has(k)) this.#map.set(k, c); this.hints(); }
  /** ボタンの説明に出すキーを、いまの割り当てに合わせる */
  hints(root = document) { for (const b of root.querySelectorAll('[data-hint]')) b.dataset.key = showKey(this.keysOf(b.dataset.hint)[0]); }
  ownerOf(combo) { return this.#map.get(combo) || null; }

  #down(e) {
    if (this.capture) { this.capture(e); return; }
    const el = e.target, typing = el.closest?.('textarea, [contenteditable="true"], select, input:not([type=range]):not([type=checkbox]):not([type=color]):not([type=button])'), open = document.querySelector('dialog[open]');
    const list = combos(e), hit = list.map((k) => this.#map.get(k)).find(Boolean);
    if (document.querySelector('.menu') || (list[0] === 'Esc' && document.querySelector('.pop'))) return; // 開いている一覧や小さな窓が先
    if (list[0] === 'Enter' && el !== document.body && (!el.closest?.('.tl, .mon') || el.matches('button, [role=button], input'))) return; // 押そうとしているボタンや、一覧の決定が先
    if (!hit || open || (typing && !(hit.always && /^(Ctrl|F\d)/.test(list[0])))) return;
    if (!prefs.keysOn && !/^(Ctrl|Alt|F\d|Space|Delete|Backspace|Left|Right|Up|Down|Home|End|Esc)/.test(list[0])) return;
    if (el.matches?.('input[type=range]') && /^(Left|Right|Up|Down|Home|End)$/.test(list[0])) return;
    if (this.busy?.(e, hit)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat && !hit.repeat) return;
    if (el.matches?.('button, [role=tab]') && list[0] === 'Space') el.blur();
    this.run(hit.id);
  }
}
