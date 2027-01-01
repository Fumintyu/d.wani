// 画面で使うアイコンとロゴ（すべて手書きのSVG）

const P = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="5.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18.5" cy="12" r="1.8"/></g>',
  undo: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5.5 5.5 0 010 11h-3"/>',
  redo: '<path d="M16 5l4 4-4 4"/><path d="M20 9H10a5.5 5.5 0 000 11h3"/>',
  play: '<path d="M7.5 5.2v13.6a.8.8 0 001.2.7l11-6.8a.8.8 0 000-1.4l-11-6.8a.8.8 0 00-1.2.7z" fill="currentColor" stroke="none"/>',
  pause: '<g fill="currentColor" stroke="none"><rect x="6" y="5" width="4.2" height="14" rx="1.3"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.3"/></g>',
  home: '<path d="M6 5v14"/><path d="M18.5 6.2v11.6a.7.7 0 01-1.1.6L9.5 12.6a.7.7 0 010-1.2l7.9-5.8a.7.7 0 011.1.6z" fill="currentColor" stroke="none"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  save: '<path d="M12 4v11M7.5 11L12 15.5 16.5 11"/><path d="M5 19.5h14"/>',
  share: '<path d="M12 15V4M8 7.5L12 3.5l4 4"/><path d="M7 11H5.5v9h13v-9H17"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M10.2 9.3v5.4l4.4-2.7z" fill="currentColor"/>',
  text: '<path d="M5 8V5.5h14V8M12 5.5v13M9 18.5h6"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.3 14.2a4.3 4.3 0 007.4 0"/><path d="M9 9.6v.6M15 9.6v.6"/>',
  music: '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  bell: '<path d="M4 10v4h3.5L12 18V6L7.5 10z"/><path d="M15.5 9a4.5 4.5 0 010 6M18 6.5a8 8 0 010 11"/>',
  pip: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><rect x="11.5" y="11" width="6.5" height="5" rx="1" fill="currentColor"/>',
  mosaic: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><g fill="currentColor" stroke="none"><rect x="4.5" y="4.5" width="5" height="5"/><rect x="14.5" y="4.5" width="5" height="5"/><rect x="9.5" y="9.5" width="5" height="5"/><rect x="4.5" y="14.5" width="5" height="5"/><rect x="14.5" y="14.5" width="5" height="5"/></g>',
  card: '<rect x="3.5" y="6" width="17" height="12" rx="2.5" fill="currentColor" fill-opacity=".28"/><path d="M12 9v6M9 12h6"/>',
  ratio: '<rect x="3.5" y="8" width="12" height="8" rx="1.8"/><path d="M18 4.5h1a1.6 1.6 0 011.6 1.6v11.8a1.6 1.6 0 01-1.6 1.6h-3.4"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v2.5"/>',
  split: '<path d="M12 3.5v17" stroke-dasharray="2.4 2.4"/><path d="M8.5 7.5H5A1.5 1.5 0 003.5 9v6A1.5 1.5 0 005 16.5h3.5M15.5 7.5H19A1.5 1.5 0 0120.5 9v6a1.5 1.5 0 01-1.5 1.5h-3.5"/>',
  cutL: '<path d="M9.5 4v16"/><rect x="12.5" y="7.5" width="8" height="9" rx="1.5" fill="currentColor" fill-opacity=".35"/><path d="M6.8 9.5L3.5 14.5M3.5 9.5l3.3 5"/>',
  cutR: '<path d="M14.5 4v16"/><rect x="3.5" y="7.5" width="8" height="9" rx="1.5" fill="currentColor" fill-opacity=".35"/><path d="M20.5 9.5l-3.3 5M17.2 9.5l3.3 5"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.2"/><path d="M15.5 5.8A1.8 1.8 0 0013.7 4H5.8A1.8 1.8 0 004 5.8v7.9a1.8 1.8 0 001.8 1.8"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a1 1 0 001 1h7.4a1 1 0 001-1l.8-12M10.2 11v5M13.8 11v5"/>',
  speed: '<path d="M4.6 17.5a8.5 8.5 0 1114.8 0"/><path d="M12 14l4-5"/><circle cx="12" cy="14" r="1.3" fill="currentColor"/>',
  volume: '<path d="M4 9.5v5h3.6L12.5 18.5v-13L7.6 9.5z"/><path d="M16 9a4.3 4.3 0 010 6M18.6 6.5a8 8 0 010 11"/>',
  mute: '<path d="M4 9.5v5h3.6L12.5 18.5v-13L7.6 9.5z"/><path d="M16 9.7l4.6 4.6M20.6 9.7L16 14.3"/>',
  filter: '<circle cx="9" cy="9.3" r="5"/><circle cx="15" cy="9.3" r="5"/><circle cx="12" cy="14.7" r="5"/>',
  tune: '<path d="M4 7h9M17.5 7H20M4 12h3M11.5 12H20M4 17h7M15.5 17H20"/><circle cx="15.2" cy="7" r="2.2"/><circle cx="9.2" cy="12" r="2.2"/><circle cx="13.2" cy="17" r="2.2"/>',
  place: '<path d="M12 3.5v17M3.5 12h17M9.5 6L12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5M6 9.5L3.5 12 6 14.5M18 9.5l2.5 2.5-2.5 2.5"/>',
  motion: '<path d="M4 8h7M3.5 12h5M4 16h7"/><circle cx="16" cy="12" r="4.5"/>',
  fade: '<path d="M3.5 18.5L9 6h6l5.5 12.5z"/><path d="M9 6v12.5M15 6v12.5" stroke-opacity=".5"/>',
  trans: '<path d="M4 6v12l8-6zM20 6v12l-8-6z" fill="currentColor" fill-opacity=".28"/>',
  style: '<path d="M6.5 19L12 5l5.5 14M8.6 14h6.8"/>',
  font: '<path d="M3.5 18L8 7l4.5 11M5 14.5h6"/><path d="M15 12.2a3 3 0 015.5 1.6V18"/><circle cx="17.6" cy="15.7" r="2.4"/>',
  paint: '<path d="M12 3.8a8.3 8.3 0 000 16.5c1.6 0 2-1 1.5-2-.6-1.3.1-2.4 1.5-2.4h2.2a3.1 3.1 0 003.1-3.2c0-5-3.8-8.9-8.3-8.9z"/><g fill="currentColor" stroke="none"><circle cx="8" cy="10.5" r="1.25"/><circle cx="12" cy="7.8" r="1.25"/><circle cx="16" cy="10.5" r="1.25"/></g>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.3V12l3 2.2"/>',
  left: '<path d="M4 6h16M4 12h9M4 18h13"/>',
  center: '<path d="M4 6h16M7.5 12h9M5.5 18h13"/>',
  right: '<path d="M4 6h16M11 12h9M7 18h13"/>',
  flipH: '<path d="M12 4v16" stroke-dasharray="2.4 2.4"/><path d="M9 7.5v9H3.5z" fill="currentColor" fill-opacity=".35"/><path d="M15 7.5v9h5.5z"/>',
  flipV: '<path d="M4 12h16" stroke-dasharray="2.4 2.4"/><path d="M7.5 9h9V3.5z" fill="currentColor" fill-opacity=".35"/><path d="M7.5 15h9v5.5z"/>',
  rotate: '<path d="M18.8 8.5A8 8 0 104.5 14"/><path d="M19.5 4v5h-5"/>',
  swap: '<path d="M4 8.5h14M14.5 5L18 8.5 14.5 12"/><path d="M20 15.5H6M9.5 12L6 15.5 9.5 19"/>',
  detach: '<rect x="3.5" y="4" width="17" height="7" rx="1.8"/><path d="M4 17.5h1.5l1.5-3 2 5.5 2.2-7 2 6 1.6-3 1 1.5H20"/>',
  repeat: '<path d="M5 11V9.5A3.5 3.5 0 018.5 6H19M16 3l3 3-3 3M19 13v1.5a3.5 3.5 0 01-3.5 3.5H5M8 21l-3-3 3-3"/>',
  forward: '<path d="M4 7h8M4 12h6M4 17h8"/><path d="M14.5 7.5L19 12l-4.5 4.5"/>',
  earlier: '<path d="M20 7h-8M20 12h-6M20 17h-8"/><path d="M9.5 7.5L5 12l4.5 4.5"/>',
  layerUp: '<path d="M12 4l8 4.3-8 4.3-8-4.3z" fill="currentColor" fill-opacity=".35"/><path d="M4 12.5l8 4.3 8-4.3"/>',
  layerDown: '<path d="M12 4l8 4.3-8 4.3-8-4.3z"/><path d="M4 13.5l8-4.2 8 4.2-8 4.3z" fill="currentColor" fill-opacity=".35"/>',
  edit: '<path d="M5 19l1-4.5L15.8 4.7a1.6 1.6 0 012.3 0l1.2 1.2a1.6 1.6 0 010 2.3L9.5 18z"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4 3.5 2.6L16 11.5l4.5 4.5"/>',
  reset: '<path d="M5.2 8.5A8 8 0 1119.5 14"/><path d="M4.5 4v5h5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11.3V16M12 8v.3"/>',
  keys: '<rect x="3" y="6.5" width="18" height="11" rx="2.2"/><path d="M6.5 10h.1M10 10h.1M13.5 10h.1M17 10h.1M8 14h8"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5"/>',
  rec: '<circle cx="12" cy="12" r="5.5" fill="currentColor" stroke="none"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.8" fill="currentColor" stroke="none"/>',
};

export const icon = (name) =>
  `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

/** カチンコの上の板がワニの口になっているロゴ */
export const LOGO = `<svg class="logo" viewBox="0 0 64 64" aria-hidden="true">
<g class="logo-low"><path d="M8 33h48v17a6 6 0 01-6 6H14a6 6 0 01-6-6z" fill="#3f9a63"/>
<path d="M11 33l4.6-7 4.6 7 4.6-7 4.6 7 4.6-7 4.6 7 4.6-7 4.6 7 1 0v1.5H11z" fill="#fffdf2"/>
<path d="M27.5 39.2v10.6a1 1 0 001.5.9l9-5.3a1 1 0 000-1.8l-9-5.3a1 1 0 00-1.5.9z" fill="#fffdf2"/></g>
<g class="logo-top"><path d="M7 20.5C7 15 10 11 15.5 11c3 0 5.2 1.3 6.5 3.5h28a6 6 0 016 6V25H7z" fill="#4db077"/>
<path d="M13 24.6h42l-4.4 6.6-4.4-6.6-4.6 6.6-4.6-6.6-4.6 6.6-4.6-6.6-4.6 6.6-4.6-6.6z" fill="#fffdf2"/>
<circle cx="15.4" cy="17.4" r="4.3" fill="#ffd94a"/><ellipse cx="16" cy="17.4" rx="1.3" ry="3.2" fill="#16211a"/>
<circle cx="50.5" cy="18.6" r="1.3" fill="#256b45"/></g></svg>`;
