# VWP 5人バトル（UEFN・非公開ファンメイド）

> **このアイランドは公開しません。** VWPの名前を使っているため、身内でのテストプレイ専用です。
> 島を公開（Publish）しないでください。

## ゲーム内容（最小版）
1. ロビーで5人（花譜 / 理芽 / 春猿火 / ヰ世界情緒 / 幸祜）から1人を選ぶ
2. スタートボタンでアリーナへ
3. 敵ウェーブ ×3 → ボス戦
4. クリアタイムを表示して終了

| キャラ | 必殺技 |
|---|---|
| 花譜 | 味方全員を回復 |
| 理芽 | 周囲の敵に範囲ダメージ |
| 春猿火 | 自分を加速 |
| ヰ世界情緒 | 味方全員にシールド |
| 幸祜 | 5秒間姿を消す |

必殺技は全員共通のキーで発動、クールダウン15秒です。

---

## 1. 準備
1. Epic Games ランチャーで **Fortnite** と **Unreal Editor for Fortnite (UEFN)** をインストール（Windowsのみ）
2. UEFNを起動 → 新規プロジェクト → **Blank（空の島）** を選ぶ

## 2. Verseコードを入れる（2ファイル）
1. メニュー **Verse → Verse Explorer** を開く
2. プロジェクト名を右クリック → **Create New Verse File** → 名前を `witch_battle_manager` にする
3. 中身を全部消して、`uefn/Verse/witch_battle_manager.verse` の内容を貼り付けて保存
   - 同じように `witch_outfits` というファイルも作り、`uefn/Verse/witch_outfits.verse` の内容を貼り付ける
4. メニュー **Verse → Build Verse Code**（`Ctrl+Shift+B`）
   - エラーが出たら、エラー文をそのままClaudeに貼ってください

## 3. デバイスを置く
コンテンツブラウザの **Fortnite → Devices** から置きます（括弧内は日本語表示の目安）。

### ロビー
| デバイス | 数 | 設定 |
|---|---|---|
| Class Designer（クラスデザイナー） | 5 | Class Identifier を 1〜5 に。武器やHPをキャラごとに変える（例：花譜=回復寄りで武器は軽め、理芽=ショットガン など） |
| Class & Team Selector（クラス&チームセレクター） | 5 | Class to Switch to を 1〜5 に。床に並べて、上に乗ると選べるようにする |
| Billboard（ビルボード） | 5 | 各セレクターの上にキャラ名を書く |
| Button（ボタン） | 1 | ゲーム開始用 |

### アリーナ
| デバイス | 数 | 設定 |
|---|---|---|
| Teleporter（テレポーター） | 1 | アリーナの開始位置に置く |
| Guard Spawner（ガードスポナー） | 3 | ウェーブ1〜3用。**Enabled at Game Start = オフ**。スポーン数をそれぞれ 3 / 5 / 8 に（`WaveEnemyCounts` と合わせる） |
| Guard Spawner（ボス用） | 1 | **Enabled at Game Start = オフ**、スポーン数1、HP・シールドを多めに |

### その他
| デバイス | 数 | 設定 |
|---|---|---|
| Input Trigger（入力トリガー） | 1 | 必殺技を発動するキーの入力を選ぶ |
| Movement Modulator（移動モジュレーター） | 1 | 春猿火の加速用。速度倍率と時間（例：1.5倍・5秒） |
| HUD Message（HUDメッセージ） | 1 | 表示時間 3秒くらい |
| End Game（ゲーム終了） | 1 | 初期設定のままでOK |

## 4. Verseデバイスを置いてつなぐ
1. コンテンツブラウザの **（プロジェクト名）Content → CreativeDevices** に `witch_battle_manager` が出てくるので、マップに置く
2. 選択して **Details（詳細）** パネルで各項目に、置いたデバイスを指定する
   - `ClassSelectors` は **花譜, 理芽, 春猿火, ヰ世界情緒, 幸祜 の順番**で5つ追加
   - `WaveSpawners` はウェーブ1, 2, 3の順で追加
   - `WaveEnemyCounts` はスポナーの数・スポーン数と合わせる

## 4.5 キャラの衣装（カスタムアウトフィット）を作る ※UEFN v44.00以降
キャラを選ぶと、そのキャラの衣装に着替えます（やられて復活しても着せ直します）。
最初は全員 **UEFNマネキン** の見た目になるので、まずそれで着替えが動くか確認してください。

### Canvasで画像から衣装を作る（1人分）
1. コンテンツブラウザで右クリック → `Canvas` を検索 → **Empty Canvas** で作成し、ダブルクリックで開く
2. 参考画像をキャンバスにドラッグ
3. **Generate Image** カード：参考画像＋説明文でキャラ画像を生成（納得いくまで繰り返す）
4. **Generate A Pose** カード：Body Archetype は **Feminine Medium**。キャラ画像をPrompt Imageに入れて、Aポーズ画像を作る
   - アニメ調が崩れたら、Generate Imageカードに「Aポーズ画像＋元の絵」を入れて、絵柄を寄せて作り直す
   - できれば背中側のAポーズ画像も作る
5. **Generate Mesh** カード：正面（と背面）のAポーズを入れて実行（3〜6分）
   - アニメ・イラスト調なら **Material を Shaded** にする
6. **Generate UVs** カード：Modelは `tripo-uv-unwrap/default`
7. **Create Character Outfit** カード：キャラ名、出力先、Body Type（Feminine Medium）を入れて実行
8. 出力先に、スケルタルメッシュ・テクスチャ・プレハブと、**衣装クラスを宣言したVerseファイル**ができる

### 衣装をキャラに割り当てる
1. 出力されたVerseファイルの中の衣装クラス名（`〇〇 := class<concrete>(fort_outfit_cosmetic)` の `〇〇`）を確認
2. `witch_outfits.verse` の該当キャラの行の `creative_mannequin_outfit` をそのクラス名に書き換える
3. Build Verse Code → Launch Session で確認

### 注意
- Epicのガイドでは、Canvasでは既存IPのキャラや実在の人物に似せず、なるべくオリジナルのキャラを作るように求めています。似せすぎない範囲にするのが安全です
- 顔の表情アニメーションには対応していません
- 衣装を変えるのはこの島の中だけで、プレイヤーのロッカーは変わりません

## 5. テストプレイ
- ツールバーの **Launch Session** でFortniteが起動し、島で遊べます
- 友だちとはエディットセッションに招待して一緒にテストできます
- **Publish（公開）は使わない**

## 次にやりたいこと（案）
- キャラごとに必殺技を2つにする／ゲージ制にする
- ボスの攻撃パターン（Verseでフェーズ切り替え）
- チーム全滅でゲームオーバー
- スコア・ランキング
- 神椿市っぽい夜の街マップ
