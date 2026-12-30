// firestore.rules のテスト。`npm test` でFirestoreエミュレータの上で動く（本物のFirebaseには触らない）
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as ng } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, orderBy, limit,
  runTransaction, writeBatch, serverTimestamp, increment, Timestamp, setLogLevel,
} from 'firebase/firestore';

setLogLevel('silent');
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const B = '0123456789abcdef', B2 = 'zzzzzzzzzzzzzzzz';
const HOUR = 3600e3;
let env, n;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-carry-my-bottle', firestore: { rules: read('../firestore.rules') },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  n = 0;
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => {
    const db = c.firestore();
    await setDoc(doc(db, 'devices/devA'), { stationId: 'demo-a', active: true });
    await setDoc(doc(db, 'devices/devB'), { stationId: 'demo-b', active: true });
    await setDoc(doc(db, 'devices/devOff'), { stationId: 'demo-a', active: false });
    await setDoc(doc(db, 'stations/demo-a'), { name: '給水機A' });
  });
});

const as = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const sha = s => createHash('sha256').update(s).digest('hex');
const jst = ms => new Date(ms + 9 * HOUR).toISOString().slice(0, 10).replaceAll('-', '');
const newId = () => String(++n).padStart(20, '0');

function claim(uid, b = B, faculty = 'eng', code = 'secret-code') {
  const db = as(uid), w = writeBatch(db);
  w.set(doc(db, `bottles/${b}`), { ownerUid: uid, faculty, updatedAt: serverTimestamp() });
  w.set(doc(db, `bottles/${b}/private/code`), { hash: sha(code) });
  return w.commit();
}

// 置き台が送る1回分。change で一部を書き換えて、不正な書き込みを試す
async function fill(uid, { station = 'demo-a', at = Date.now() - 60e3, ml = 300, points = 10, b = B, faculty, id = newId(), change = {} } = {}) {
  const db = as(uid), day = jst(at), when = Timestamp.fromMillis(at);
  const T = doc(db, `bottles/${b}/stats/total`), D = doc(db, `bottles/${b}/days/${day}`);
  const [t0, d0] = (await Promise.all([getDoc(T), getDoc(D)]).catch(() => [{}, {}])).map(s => s.data?.());
  const w = writeBatch(db);
  const f = { stationId: station, ml, points, at: when, timeApprox: false, receivedAt: serverTimestamp(), ...change.fill };
  const t = {
    ml: (t0?.ml ?? 0) + ml, points: (t0?.points ?? 0) + points, fills: (t0?.fills ?? 0) + 1, lastFillId: id,
    lastPointAt: points ? { ...t0?.lastPointAt, [station]: when } : t0?.lastPointAt ?? {}, ...change.total,
  };
  const d = {
    ml: (d0?.ml ?? 0) + ml, points: (d0?.points ?? 0) + points, fills: (d0?.fills ?? 0) + 1,
    pointFills: (d0?.pointFills ?? 0) + (points ? 1 : 0), lastFillId: id, ...change.day,
  };
  if (change.fill !== null) w.set(doc(db, `bottles/${b}/fills/${id}`), f);
  if (change.total !== null) w.set(T, t);
  if (change.day !== null) w.set(D, d);
  if (faculty) w.set(doc(db, `rankings/${day.slice(0, 6)}`), {
    month: day.slice(0, 6), lastFaculty: faculty,
    points: { [faculty]: increment(points) }, ml: { [faculty]: increment(ml) }, fills: { [faculty]: increment(1) }, ...change.ranking,
  }, { merge: true });
  return w.commit();
}

test('置き台は、未登録のボトルにも登録済みのボトルにも記録できる', async () => {
  await ok(fill('devA'));
  await ok(claim('user1'));
  await ok(fill('devB', { station: 'demo-b', faculty: 'eng' }));
  await ok(fill('devB', { station: 'demo-b', faculty: 'eng', points: 0 }));
  const db = as('user1');
  assert.equal((await getDoc(doc(db, `bottles/${B}/stats/total`))).data().points, 20);
  assert.equal((await getDoc(doc(db, `rankings/${jst(Date.now() - 60e3).slice(0, 6)}`))).data().ml.eng, 600);
});

test('給水記録を書けるのは、有効な置き台だけ', async () => {
  await claim('user1');
  for (const uid of ['user1', 'user2', 'devOff', null]) await ng(fill(uid, { faculty: 'eng' }));
  await ng(setDoc(doc(as('user1'), `bottles/${B}/fills/${newId()}`), { ml: 500, points: 10 }));
  await ng(setDoc(doc(as('user1'), `bottles/${B}/stats/total`), { points: 9999 }));
  await ng(setDoc(doc(as('user1'), `bottles/${B}/days/20261230`), { points: 9999 }));
  await ng(setDoc(doc(as('user1'), 'rankings/202612'), { month: '202612', lastFaculty: 'eng', points: { eng: 10 }, ml: { eng: 300 }, fills: { eng: 1 } }));
});

test('ほかの給水機になりすませない・記録は直せない・消せない・二重に登録できない', async () => {
  await ng(fill('devA', { station: 'demo-b' }));
  const id = newId();
  await ok(fill('devA', { id }));
  await ng(fill('devA', { id, points: 0 }));
  const ref = doc(as('devA'), `bottles/${B}/fills/${id}`);
  await ng(updateDoc(ref, { ml: 999 }));
  await ng(fill('devA', { id, points: 0, change: { fill: null } })); // 済んだ記録を使って合計だけ増やす
  await ng(deleteDoc(ref));
});

test('量・時刻・ポイント・合計が合わない書き込みは拒否する', async () => {
  const now = Date.now();
  for (const o of [
    { ml: 49 }, { ml: 2001 }, { ml: 300.5 }, { points: 20 }, { points: 0 },
    { at: now + 20 * 60e3 }, { at: now - 31 * 24 * HOUR }, { b: 'short' }, { id: 'BAD' },
    { change: { fill: { memo: 'x' } } }, { change: { fill: { receivedAt: Timestamp.fromMillis(now) } } },
    { change: { fill: null } }, { change: { total: null } }, { change: { day: null } },
    { change: { total: { points: 500 } } }, { change: { total: { lastPointAt: {} } } },
    { change: { day: { pointFills: 0 } } }, { change: { day: { ml: 1 } } },
  ]) await ng(fill('devA', o));
  await ok(fill('devA', { ml: 50 }));
  await ok(fill('devA', { ml: 2000, points: 0 }));
});

test('登録済みボトルは、同時にランキングへ正しく足さないと記録できない', async () => {
  await claim('user1');
  await ng(fill('devA'));
  await ng(fill('devA', { faculty: 'law' }));
  await ng(fill('devA', { faculty: 'eng', change: { ranking: { points: { eng: increment(100) } } } }));
  await ng(fill('devA', { faculty: 'eng', change: { ranking: { ml: { eng: increment(300), law: increment(300) } } } }));
  await ok(fill('devA', { faculty: 'eng' }));
});

test('ポイントのルールが、ESP32・アプリと一致する（shared/points-vectors.json）', async () => {
  // 記録できるのは30日以内なので、日本時間の同じ時刻のまま直近の日付へずらす
  for (const v of JSON.parse(read('../../shared/points-vectors.json'))) {
    await env.withSecurityRulesDisabled(async c => {
      const db = c.firestore();
      for (const p of ['fills', 'days', 'stats'])
        for (const d of (await getDocs(collection(db, `bottles/${B}/${p}`))).docs) await deleteDoc(d.ref);
      for (const s of ['a', 'b', 'c', 'd']) await setDoc(doc(db, `devices/v${s}`), { stationId: `demo-${s}`, active: true });
    });
    const last = Math.max(...v.fills.map(f => Date.parse(f.at)));
    const shift = Math.floor((Date.now() - last) / (24 * HOUR)) * 24 * HOUR;
    for (const [i, f] of v.fills.entries()) {
      const o = { station: f.station, at: Date.parse(f.at) + shift };
      const dev = 'v' + f.station.at(-1);
      await ng(fill(dev, { ...o, points: 10 - f.points }));
      await ok(fill(dev, { ...o, points: f.points })).catch(e => { throw new Error(`${v.name} の${i + 1}回目: ${e.message}`); });
    }
  }
});

test('ボトルの登録：早い者勝ち、学部は一覧から、IDの形も確認', async () => {
  await ng(claim('user1', 'ABC'));
  await ng(claim('user1', B, 'nashi'));
  await ng(setDoc(doc(as('user1'), `bottles/${B}`), { ownerUid: 'user1', faculty: 'eng', updatedAt: serverTimestamp() })); // コードなし
  await ng(setDoc(doc(as('user2'), `bottles/${B}/private/code`), { hash: sha('x') })); // コードだけ先回り
  await ok(claim('user1'));
  await ng(claim('user2'));
  await ok(updateDoc(doc(as('user1'), `bottles/${B}`), { faculty: 'sci', updatedAt: serverTimestamp() }));
  await ng(updateDoc(doc(as('user1'), `bottles/${B}`), { faculty: 'nashi', updatedAt: serverTimestamp() }));
  await ng(updateDoc(doc(as('user2'), `bottles/${B}`), { faculty: 'law', updatedAt: serverTimestamp() }));
  await ng(deleteDoc(doc(as('user1'), `bottles/${B}`)));
});

test('ほかの人の記録は見られない。ボトルの一覧も取れない', async () => {
  await claim('user1');
  await fill('devA', { faculty: 'eng' });
  const day = jst(Date.now() - 60e3);
  const list = db => getDocs(query(collection(db, `bottles/${B}/fills`), orderBy('at', 'desc'), limit(20)));
  assert.equal((await ok(list(as('user1')))).size, 1);
  await ok(getDoc(doc(as('user1'), `bottles/${B}/days/${day}`)));
  for (const uid of ['user2', null]) {
    const db = as(uid);
    await ng(getDoc(doc(db, `bottles/${B}`)));
    await ng(list(db));
    await ng(getDoc(doc(db, `bottles/${B}/stats/total`)));
    await ng(getDoc(doc(db, `bottles/${B}/days/${day}`)));
    await ng(getDocs(collection(db, 'bottles')));
    await ng(getDocs(collectionGroup(db, 'fills')));
    await ng(getDoc(doc(db, 'devices/devA')));
    await ok(getDoc(doc(db, `rankings/${day.slice(0, 6)}`)));
    await ok(getDoc(doc(db, 'stations/demo-a')));
  }
  await ok(getDoc(doc(as('user2'), `bottles/${B2}`))); // 未登録かどうかは確かめられる
  await ng(getDoc(doc(as('user1'), `bottles/${B}/private/code`)));
  await ng(setDoc(doc(as('user1'), 'stations/x'), { name: 'x' }));
  await ng(setDoc(doc(as('user1'), 'devices/user1'), { stationId: 'demo-a', active: true }));
});

test('引き継ぎ：正しいコードを出した人だけが持ち主になれる', async () => {
  await claim('user1');
  const take = (uid, code, { skipCode, skipBottle } = {}) => {
    const db = as(uid), w = writeBatch(db);
    if (!skipBottle) w.update(doc(db, `bottles/${B}`), { ownerUid: uid, updatedAt: serverTimestamp() });
    if (!skipCode) w.update(doc(db, `bottles/${B}/private/code`), { code, usedBy: uid, usedAt: serverTimestamp() });
    return w.commit();
  };
  await ng(take('user2', 'wrong'));
  await ng(take('user2', 'secret-code', { skipCode: true }));
  await ok(take('user2', 'secret-code'));
  await ok(getDocs(collection(as('user2'), `bottles/${B}/fills`)));
  await ng(getDocs(collection(as('user1'), `bottles/${B}/fills`)));
  await ng(take('user3', '', { skipCode: true })); // 前の人のコードを使い回せない
  await ok(take('user1', 'secret-code'));
});
