// 始まりの所。画面の大きさに合わせてPC用かスマホ用の画面を組み立てる。

import { App } from './app.js';
import { makeCmds } from './cmds.js';
import { Desk } from './desk.js';
import { Keys } from './keys.js';
import { importTo, pickFiles } from './files.js';
import { prefs } from './store.js';
import { toast } from './ui.js';
import { $, h } from './util.js';

const root = $('#app'), canvas = h('canvas', { class: 'stage-pic' });
const A = new App(canvas);
A.cmds = makeCmds(A);
A.keys = new Keys(A.cmds, { run: (id) => A.run(id), busy: () => root.hidden || !!document.querySelector('dialog[open]') });

const shell = new Desk(A);
root.append(shell.el);
root.hidden = false;
shell.start();

A.on('import', (o) => pickFiles().then((f) => importTo(A, f, o || {})).then((l) => A.emit('imported', l)));
A.store.on('trouble', (e) => { console.warn(e); toast('自動保存ができません。', { bad: true }); });
window.__app = A;
await A.store.create({});
export { A, prefs };
