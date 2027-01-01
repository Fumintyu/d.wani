// 編集の途中を、この端末のブラウザの中（IndexedDB）に保存する。外には送らない。

const NAME = 'wanicut';

let opening = null;
function open() {
  opening ||= new Promise((resolve, reject) => {
    const q = indexedDB.open(NAME, 1);
    q.onupgradeneeded = () => {
      q.result.createObjectStore('projects', { keyPath: 'id' });
      q.result.createObjectStore('media', { keyPath: 'id' });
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
    const tx = db.transaction(store, mode);
    const q = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(q?.result);
    tx.onabort = tx.onerror = () => reject(tx.error || q?.error || new Error('保存できませんでした'));
  });
}

/** 保存できるブラウザか（プライベートモードなどでは使えないことがある） */
export const canStore = () => open().then(() => true, () => false);

/** プロジェクト一覧。新しい順 */
export async function listProjects() {
  const all = await run('projects', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => b.p.updatedAt - a.p.updatedAt);
}
export const getProject = (id) => run('projects', 'readonly', (s) => s.get(id));
/** info = { thumb, duration } は一覧に出すための情報 */
export const putProject = (p, info) => run('projects', 'readwrite', (s) => s.put({ id: p.id, p, ...info }));
export const removeProject = (id) => run('projects', 'readwrite', (s) => s.delete(id));

export const getMedia = (id) => run('media', 'readonly', (s) => s.get(id));
export const putMedia = ({ id, name, blob }) => run('media', 'readwrite', (s) => s.put({ id, name, blob, addedAt: Date.now() }));

/** プロジェクトが使っている素材のid */
export const mediaIds = (p) => [...new Set([...p.clips, ...p.items, ...p.audio].map((o) => o.media).filter(Boolean))];

/**
 * どのプロジェクトからも使われていない素材を消して、容量を空ける。
 * 別のタブで読み込んだばかりの素材を消さないよう、1時間たっていないものは残す（sure に入れたidはすぐ消す）
 */
export async function sweep(sure = []) {
  const used = new Set((await run('projects', 'readonly', (s) => s.getAll())).flatMap((r) => mediaIds(r.p)));
  const ids = await run('media', 'readonly', (s) => s.getAllKeys()), extra = [];
  for (const id of ids) {
    if (!used.has(id) && (sure.includes(id) || Date.now() - ((await getMedia(id))?.addedAt || 0) > 3600000)) extra.push(id);
  }
  if (extra.length) await run('media', 'readwrite', (s) => { for (const id of extra) s.delete(id); });
  return extra.length;
}

/** 端末の容量が減っても勝手に消されないよう、ブラウザにお願いする */
export const keepForever = () => navigator.storage?.persist?.().catch(() => false);
