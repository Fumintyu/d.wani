// 編集の途中を、この端末のブラウザの中（IndexedDB）に保存する。外には送らない。

import { mediaIn } from './model.js';

const NAME = 'wanicut', KEEP = 24; // 自動バックアップを、作品ごとに何個まで残すか

let opening = null;
function open() {
  opening ||= new Promise((resolve, reject) => {
    const q = indexedDB.open(NAME, 2);
    q.onupgradeneeded = () => {
      const db = q.result, has = (x) => db.objectStoreNames.contains(x);
      if (!has('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!has('media')) db.createObjectStore('media', { keyPath: 'id' });
      if (!has('versions')) db.createObjectStore('versions', { keyPath: ['pid', 'at'] });
    };
    q.onsuccess = () => {
      q.result.onversionchange = () => { q.result.close(); opening = null; };
      q.result.onclose = () => { opening = null; }; // 容量の整理などで、ブラウザ側が閉じることがある
      resolve(q.result);
    };
    q.onerror = () => reject(q.error);
    q.onblocked = () => reject(new Error('blocked'));
  }).catch((e) => { opening = null; throw e; });
  return opening;
}

/** 読み書きを1回行い、終わったら結果を返す */
async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode), q = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(q?.result);
    tx.onabort = tx.onerror = () => reject(tx.error || q?.error || new Error('保存できませんでした'));
  });
}

/** 保存できるブラウザか（プライベートモードなどでは使えないことがある） */
export const canStore = () => open().then(() => true, () => false);

/** プロジェクト一覧。新しい順 */
export async function listProjects() { return (await run('projects', 'readonly', (s) => s.getAll())).sort((a, b) => b.p.updatedAt - a.p.updatedAt); }
export const getProject = (id) => run('projects', 'readonly', (s) => s.get(id));
/** info = { thumb, duration } は一覧に出すための情報 */
export const putProject = (p, info) => run('projects', 'readwrite', (s) => s.put({ id: p.id, p, ...info }));
export async function removeProject(id) {
  await run('projects', 'readwrite', (s) => s.delete(id));
  await run('versions', 'readwrite', (s) => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
}

export const getMedia = (id) => run('media', 'readonly', (s) => s.get(id));
export const removeMedia = (id) => run('media', 'readwrite', (s) => s.delete(id));
export const putMedia = ({ id, name, blob, info }) => run('media', 'readwrite', (s) => s.put({ id, name, blob, addedAt: Date.now(), ...(info && { info }) }));
/** id が head で始まるもの全部 */
export const listMedia = (head) => run('media', 'readonly', (s) => s.getAll(IDBKeyRange.bound(head, `${head}\uffff`)));

// ---- 自動バックアップ ------------------------------------------------------

export const listVersions = (pid) => run('versions', 'readonly', (s) => s.getAll(IDBKeyRange.bound([pid, 0], [pid, Infinity]))).then((l) => l.reverse());
/** いまの状態を控えておく。古いものから捨てる */
export async function putVersion(p, info) {
  const at = Date.now(), old = await run('versions', 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound([p.id, 0], [p.id, Infinity])));
  await run('versions', 'readwrite', (s) => { s.put({ pid: p.id, at, json: JSON.stringify(p), ...info }); for (const k of old.slice(0, Math.max(0, old.length - KEEP + 1))) s.delete(k); });
}

// ---- 片づけ ----------------------------------------------------------------

/** プロジェクトが使っている素材の id（前の版の作品も読める） */
export const mediaIds = (p) => (p.seqs ? [...mediaIn(p), ...(p.luts || []).map((x) => x.id), ...(p.fonts || []).map((x) => x.id)] : [...new Set([...p.clips, ...p.items, ...p.audio].map((o) => o.media).filter(Boolean))]);

/**
 * どのプロジェクトからも使われていない素材を消して、容量を空ける。
 * 別のタブで読み込んだばかりの素材を消さないよう、1時間たっていないものは残す（sure に入れたidはすぐ消す）
 */
export async function sweep(sure = []) {
  const used = new Set((await run('projects', 'readonly', (s) => s.getAll())).flatMap((r) => [`bake:${r.id}`, ...mediaIds(r.p)]));
  for (const v of await run('versions', 'readonly', (s) => s.getAll())) for (const id of mediaIds(JSON.parse(v.json))) used.add(id);
  const ids = await run('media', 'readonly', (s) => s.getAllKeys()), extra = [];
  for (const id of ids) {
    const base = id.startsWith('bake:') ? id.split(':', 2).join(':') : id.replace(/^proxy:/, ''); // 先に描いておいた分は、作品があるあいだ残す
    if (!used.has(base) && (sure.includes(base) || Date.now() - ((await getMedia(id))?.addedAt || 0) > 3600000)) extra.push(id);
  }
  if (extra.length) await run('media', 'readwrite', (s) => { for (const id of extra) s.delete(id); });
  return extra.length;
}

/** 端末の容量が減っても勝手に消されないよう、ブラウザにお願いする */
export const keepForever = () => navigator.storage?.persist?.().catch(() => false);
/** 使っている量と使える量（わからないブラウザでは null） */
export const usage = async () => { const e = await navigator.storage?.estimate?.().catch(() => null); return e?.quota ? { used: e.usage || 0, max: e.quota } : null; };
