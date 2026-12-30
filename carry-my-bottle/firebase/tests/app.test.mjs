// アプリ（index.html）のテスト。Playwrightがなければ、ブラウザを使う分は飛ばす。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

const file = p => fileURLToPath(new URL(p, import.meta.url));
const html = readFileSync(file('../../index.html'), 'utf8');
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* なければ飛ばす */ }
const SEND = file('../../firmware/build/send');
const B = 'abcdefgh01234567', SHOTS = process.env.SHOTS;
// /demo/ は公開版のまま、/live/ はエミュレータにつなぐ設定を入れて配信する
const server = createServer((q, r) => {
  r.setHeader('content-type', 'text/html; charset=utf-8');
  r.end(q.url.startsWith('/live/') ? html.replace('const FB_CONFIG = null;', "const FB_CONFIG = { projectId: 'demo-carry-my-bottle', apiKey: 'fake', emulator: true };") : html);
});
let browser, base;
before(async () => {
  if (!chromium) return;
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server.close(); });

async function open({ live = false, query = '', context, ...opt } = {}) {
  const ctx = context || await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, locale: 'ja-JP', ...opt });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  if (process.env.DEBUG_APP) page.on('console', m => console.log('[page]', m.text()));
  await page.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({
    contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, path: file('../node_modules/firebase/' + r.request().url().split('/').pop()),
  }));
  const url = `${base}/${live ? 'live' : 'demo'}/`;
  await page.goto(url + query);
  return { url, page, ctx, errors };
}
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const text = (page, id) => page.locator('#' + id).innerText();

test('ポイントのルールが shared/points-vectors.json と一致する', () => {
  const src = html.match(/\/\* rules:start[\s\S]*?\*\/([\s\S]*?)\/\* rules:end/)[1];
  const decidePoints = new Function(src + 'return decidePoints;')();
  for (const v of JSON.parse(readFileSync(file('../../shared/points-vectors.json'), 'utf8'))) {
    const fills = [];
    for (const f of v.fills) {
      const at = Date.parse(f.at), points = decidePoints(fills, f.station, at);
      assert.equal(points, f.points, `${v.name} ${f.at}`);
      fills.push({ station: f.station, at, points });
    }
  }
});

test('学部の一覧がルールと一致する', () => {
  const app = [...html.match(/const FACULTIES = \{(.*?)\}/)[1].matchAll(/(\w+):/g)].map(m => m[1]);
  const rules = [...readFileSync(file('../firestore.rules'), 'utf8').match(/return f in \[(.*?)\]/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
  assert.deepEqual(app, rules);
});

test('公開版のHTMLに、設定や鍵が入っていない', () => {
  assert.match(html, /const FB_CONFIG = null;/);
  assert.doesNotMatch(html, /AIza|tani-horihori/);
});

const noBrowser = !chromium && 'Playwrightがない';
test('デモ：給水を再現すると量とポイントが増え、回数の上限も効く', { skip: noBrowser }, async () => {
  const { page, ctx, errors } = await open();
  await shot(page, 'demo-start');
  const fill = async () => { await page.click('#dFill'); await page.waitForFunction(() => document.getElementById('dFill').textContent === '給水を再現', null, { timeout: 9000 }); };
  const n = async id => Number((await text(page, id)).replaceAll(',', ''));
  const ml0 = await n('ml'), pt0 = await n('pt'), all0 = await n('ptAll');
  await fill();
  assert.deepEqual([await n('ml'), await n('pt'), await n('ptAll')], [ml0 + 350, pt0 + 10, all0 + 10]);
  assert.match(await text(page, 'toast'), /350 mL 給水.*\+10 pt/);
  await shot(page, 'demo-filled');
  await fill(); // 同じ給水機ですぐ
  assert.equal(await n('ptAll'), all0 + 10);
  await page.click('#dClock');
  await fill(); // 1時間後
  assert.equal(await n('ptAll'), all0 + 20);
  await page.reload();
  assert.equal(await n('ptAll'), all0 + 20); // 開き直しても残る
  await page.click('nav [data-v=log]'); assert.ok(await page.locator('#log b').count() >= 7); await shot(page, 'demo-log');
  await page.click('nav [data-v=rank]'); assert.equal(await page.locator('#rank li').count(), 12); await shot(page, 'demo-rank');
  await page.click('nav [data-v=bottle]'); await shot(page, 'demo-bottle');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('デモ：シールをかざす → 所属を選ぶ → 登録', { skip: noBrowser }, async () => {
  const { url, page, ctx, errors } = await open({ query: '?b=' + B });
  await page.waitForSelector('#fac');
  assert.equal(page.url(), url); // IDがアドレス欄に残らない
  await page.click('[data-do=register]');
  assert.match(await page.locator('#bottle').innerText(), /所属を選んでください/);
  await page.selectOption('#fac', 'sci'); await page.click('[data-do=register]');
  await page.waitForSelector('#myFac');
  assert.equal(await page.inputValue('#myFac'), 'sci');
  assert.match(await page.locator('#bottle').innerText(), new RegExp(B));
  assert.equal(await page.locator('#log b').count(), 0);
  await page.click('[data-do=forget]'); await page.click('[data-do=tap]'); await page.waitForSelector('#fac');
  await page.goto(url + '?b=%3Cimg%20src=x%3E'); await page.waitForSelector('#toast:not([hidden])');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('狭い画面・暗い画面でも横にはみ出さない', { skip: noBrowser }, async () => {
  const { page, ctx } = await open({ viewport: { width: 320, height: 640 }, colorScheme: 'dark' });
  for (const v of ['log', 'rank', 'bottle', 'today']) {
    await page.click(`nav [data-v=${v}]`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), v);
  }
  await shot(page, 'dark-320');
  await ctx.close();
});

test('本番の流れ：かざして登録 → 置き台が送信 → 何も操作しなくてもアプリに出る → 引き継ぎ',
  { skip: noBrowser || (!existsSync(SEND) && 'firmware/build/send がない') }, async () => {
    const env = await initializeTestEnvironment({ projectId: 'demo-carry-my-bottle', firestore: { rules: readFileSync(file('../firestore.rules'), 'utf8') } });
    await env.clearFirestore();
    const email = `app${Date.now()}@example.com`;
    const { localId } = await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password' }),
    })).json();
    await env.withSecurityRulesDisabled(async c => {
      await setDoc(doc(c.firestore(), `devices/${localId}`), { stationId: 'demo-a', active: true });
      await setDoc(doc(c.firestore(), 'stations/demo-a'), { name: '給水機<b>A</b>' });
    });
    const send = (k, ml) => promisify(execFile)(SEND, ['demo-a', email, String(k).padStart(20, '0'), B, String(ml), String(Date.now() - 1000)], { env: { ...process.env, TMP_BASE: `${tmpdir()}/app-${k}` } });

    const { page, ctx, errors } = await open({ live: true, query: '?b=' + B });
    await page.waitForSelector('#fac'); await page.selectOption('#fac', 'eng'); await page.click('[data-do=register]');
    await page.waitForSelector('#myFac');
    const code = (await page.locator('.id').nth(1).innerText()).trim();
    assert.match(code, /^\w{4}-\w{4}-\w{4}$/);
    await page.click('nav [data-v=today]');

    assert.match((await send(1, 420)).stdout, /^sent 10/);            // ここから先、画面には触らない
    await page.waitForFunction(() => document.getElementById('ml').textContent === '420', null, { timeout: 5000 });
    await page.waitForSelector('#toast:not([hidden])');
    assert.match(await text(page, 'toast'), /420 mL 給水.*\+10 pt/);
    assert.equal(await text(page, 'ptAll'), '10');
    assert.match((await send(2, 100)).stdout, /^sent 0/);
    await page.waitForFunction(() => document.getElementById('ml').textContent === '520');
    await page.click('nav [data-v=log]');
    assert.match(await page.locator('#log').innerText(), /給水機<b>A<\/b>/); // 名前がHTMLとして解釈されない
    await page.click('nav [data-v=rank]');
    await page.waitForFunction(() => /1位 工学部\s*10 pt/.test(document.getElementById('rank').innerText));

    // 別の端末：コードがないと見られない。正しいコードなら続きから使える
    const two = await open({ live: true, query: '?b=' + B });
    await two.page.waitForSelector('#code');
    await two.page.fill('#code', 'xxxx-xxxx-xxxx'); await two.page.click('[data-do=take]');
    await two.page.waitForSelector('.err:not([hidden])');
    assert.match(await two.page.locator('#bottle').innerText(), /コードが違います/);
    await two.page.fill('#code', code.toUpperCase()); await two.page.click('[data-do=take]');
    await two.page.waitForFunction(() => document.getElementById('ptAll').textContent === '10');
    // 元の端末は、開き直すと引き継ぎ画面になる
    await page.reload(); await page.waitForSelector('#code');
    assert.deepEqual([...errors, ...two.errors], []);
    await ctx.close(); await two.ctx.close(); await env.cleanup();
  });
