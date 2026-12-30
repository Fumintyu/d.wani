// 置き台の送信コード（C++）→ Firestoreのルール → アプリからの読み取り、を通しで確かめる。
// 先に `bash ../firmware/test/run.sh` を実行して、firmware/build/send を作っておく。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, collection, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';

const SEND = fileURLToPath(new URL('../../firmware/build/send', import.meta.url));
const skip = !existsSync(SEND) && 'firmware/build/send がない（先に firmware/test/run.sh を実行）';
const run = promisify(execFile), tmp = mkdtempSync(join(tmpdir(), 'cmb-'));
const HOUR = 3600e3;
const B = '0123456789abcdef', FREE = 'zzzzzzzzzzzzzzzz';
let env, n = 0;
const newId = () => 'e2e' + String(++n).padStart(17, '0');
async function send({ station = 'demo-a', dev = station, bottle = B, ml = 300, at = Date.now() - 60e3, id = newId(), lose } = {}) {
  const { stdout } = await run(SEND, [station, `${dev}@example.com`, id, bottle, ml, at].map(String),
    { env: { ...process.env, TMP_BASE: join(tmp, id + Math.random()), ...(lose && { LOSE_REPLY: '1' }) } });
  const [result, points] = stdout.split(' ');
  return { result, points: +points, id, out: stdout };
}
async function makeDevice(station, active = true) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${station}@example.com`, password: 'password', returnSecureToken: true }),
  });
  const { localId } = await r.json();
  if (active !== null) await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `devices/${localId}`), { stationId: station, active }));
}
const raw = async path => { let d; await env.withSecurityRulesDisabled(async c => { d = (await getDoc(doc(c.firestore(), path))).data(); }); return d; };

before(async () => {
  if (skip) return;
  env = await initializeTestEnvironment({ projectId: 'demo-carry-my-bottle', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') } });
  await env.clearFirestore();
  for (const s of ['demo-a', 'demo-b', 'demo-c', 'demo-d']) await makeDevice(s);
  await makeDevice('stranger', null);
  const db = env.authenticatedContext('user1').firestore(), w = writeBatch(db);
  w.set(doc(db, `bottles/${B}`), { ownerUid: 'user1', faculty: 'eng', updatedAt: serverTimestamp() });
  w.set(doc(db, `bottles/${B}/private/code`), { hash: createHash('sha256').update('x').digest('hex') });
  await w.commit();
});
after(() => env?.cleanup());

test('置き台から送った記録が、持ち主のアプリに出る', { skip }, async () => {
  const a = await send({ ml: 320 });
  assert.equal(a.result, 'sent', a.out); assert.equal(a.points, 10);
  const b = await send({ ml: 200 });                       // すぐ同じ給水機 → 0pt
  assert.deepEqual([b.result, b.points], ['sent', 0], b.out);
  const c = await send({ station: 'demo-b' });             // 別の給水機 → 10pt
  assert.deepEqual([c.result, c.points], ['sent', 10], c.out);
  const db = env.authenticatedContext('user1').firestore();
  const fills = (await getDocs(collection(db, `bottles/${B}/fills`))).docs.map(d => d.data());
  assert.equal(fills.length, 3);
  assert.ok(fills.every(f => f.at instanceof Timestamp && f.receivedAt instanceof Timestamp));
  const t = (await getDoc(doc(db, `bottles/${B}/stats/total`))).data();
  assert.deepEqual([t.ml, t.points, t.fills], [820, 20, 3]);
});

test('応答だけ失われて再送しても、二重に数えない', { skip }, async () => {
  const before = await raw(`bottles/${B}/stats/total`);
  const a = await send({ station: 'demo-c', lose: true });
  assert.equal(a.result, 'retry');
  const b = await send({ station: 'demo-c', id: a.id });
  assert.deepEqual([b.result, b.points], ['sent', 10], b.out);
  const t = await raw(`bottles/${B}/stats/total`);
  assert.deepEqual([t.fills, t.points], [before.fills + 1, before.points + 10]);
});

test('4台が同時に同じボトルを送っても、再送すれば合計が合う', { skip }, async () => {
  let left = ['demo-a', 'demo-b', 'demo-c', 'demo-d'].map(station => ({ station, bottle: FREE, id: newId() }));
  for (let i = 0; i < 12 && left.length; i++) {
    const r = await Promise.all(left.map(send));
    // 同時に書くと、読んだ値が古くなってルールに拒否されることがある。実機は間をあけて再送する
    left = left.filter((_, k) => r[k].result !== 'sent');
  }
  assert.equal(left.length, 0);
  const t = await raw(`bottles/${FREE}/stats/total`);
  assert.deepEqual([t.fills, t.ml, t.points], [4, 1200, 40]);
});

test('未登録の置き台・古すぎる記録は拒否される', { skip }, async () => {
  assert.equal((await send({ station: 'demo-a', dev: 'stranger' })).result, 'rejected');
  assert.equal((await send({ at: Date.now() - 31 * 24 * HOUR })).result, 'rejected');
  assert.equal((await send({ station: 'demo-b', dev: 'demo-a' })).result, 'rejected');
});

test('ランキングが、登録済みボトルの記録の合計と一致する', { skip }, async () => {
  const t = await raw(`bottles/${B}/stats/total`);
  let sum = { points: 0, ml: 0, fills: 0 };
  await env.withSecurityRulesDisabled(async c => {
    for (const d of (await getDocs(collection(c.firestore(), 'rankings'))).docs)
      for (const k in sum) sum[k] += d.data()[k].eng;
  });
  assert.deepEqual(sum, { points: t.points, ml: t.ml, fills: t.fills });
});
