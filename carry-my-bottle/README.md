# 給水ポイント（試作）

マイボトルを給水機の置き台に置いて給水すると、何も操作しなくても、スマホのアプリに量とポイントが出る仕組みです。キャリボト（阪大マイボトル推進プロジェクト）の試作で、まだ実際の運用には使っていません。

```
ボトルの底のNFCシール ──(ID)──┐
                              ├→ 置き台（ESP32） ──Wi-Fi──→ Firestore ──→ アプリ（自動で更新）
給水で増えた重さ ──(mL)──────┘
```

- 給水機は改造しません。下に置き台を置くだけです。
- 最初の1回だけ、シールにスマホをかざしてボトルを登録します。iPhoneのブラウザはNFCを直接読めないので、シールにはURLを書き、iPhone自身の機能でアプリを開きます。
- 仮のルール：1回10pt固定、同じ給水機は1時間に1回、1日5回まで（日本時間）。上限を超えた給水も、量は0ptとして記録します。

## まず試す

`index.html` をブラウザで開くと、デモとして動きます。Firebaseは不要です。「給水を再現」ボタンで、置き台の動きをまねできます。

## 中身

| 場所 | 内容 |
|---|---|
| `index.html` | スマホ用アプリ（HTML1枚）。`FB_CONFIG` が `null` の間はデモ |
| `firmware/carry_station/` | 置き台のプログラム（Arduino IDEで開く）。判定部分は `src/core/` |
| `firebase/` | Firestoreのルールとテスト |
| `shared/points-vectors.json` | ポイントのルールの正解例。アプリ・置き台・Firestoreの3つを同じ例でテストする |
| `tools/new-bottles.html` | シールに書くURLの発行 |
| [`docs/build-guide.md`](docs/build-guide.md) | 製作ガイド（部品、配線、組み立て、校正、設置前の確認） |
| [`docs/data-design.md`](docs/data-design.md) | データ設計、無料枠の計算、Firebaseの設定手順 |

## 確認できていること・いないこと

| 確認済み（PC上） | 未確認（実機・現地が必要） |
|---|---|
| 重さの波形から給水量を出す計算（人工の波形） | 実際の給水機の水の勢い・揺れでの精度 |
| 置き台のプログラムのコンパイル（ESP32コア 4.0.0） | ESP32・PN532・HX711をつないだ動作 |
| 通信切れの保存と再送、二重登録の防止 | 電源を抜き差ししたときの実機の挙動 |
| Firestoreのルール（エミュレータ） | 本物のFirebaseでの動作、無料枠の実際の消費量 |
| 置き台の送信コード → ルール → アプリの自動更新 | 学内Wi-Fiからの接続 |
| アプリの表示（Chromium） | iPhone・Androidの実機で、シールをかざして開く動作 |
| NFCシールのデータの解読（作ったデータ） | 金属ボトルに貼ったシールを、台越しに読めるか |

## テスト

```bash
# 判定・送信部分（g++ と git が必要）
bash firmware/test/run.sh

# ルール・アプリ・通し（Node.js 20以上とJava 21以上が必要。本物のFirebaseにはつながない）
cd firebase && npm install && npm test
```

先に上を実行しておくと、下で置き台の送信コードも含めた通しテストが動きます。ブラウザを使うテストは、Playwrightが入っていなければ飛ばします（`npm install --no-save playwright && npx playwright install chromium` で入る）。

## 気をつけること

- **このリポジトリは公開**です。Wi-Fiのパスワード、置き台のパスワード、名前を入れないでください。置き台の設定は `firmware/carry_station/config.h` に書きます（`.gitignore` で除外済み）。
- ゲーム「単位ほりほり」用のFirebaseは使いません。給水ポイント用に別のプロジェクトを作ります。
- ポイントのルールを変えるときは、`index.html`・`src/core/points.h`・`firebase/firestore.rules` の3か所と `shared/points-vectors.json` を直します。食い違うとテストが失敗します。
