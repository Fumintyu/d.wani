# 魔女5人バトル用のゲーム管理デバイス
#
# 流れ：
#   1. ロビーで5つのクラスセレクターから1人を選ぶ
#   2. スタートボタンを押すとアリーナへテレポート
#   3. 敵ウェーブ（ガードスポナー）を順番に倒す
#   4. 最後にボス戦 → クリアタイムを表示してゲーム終了
#
# 必殺技（スキル入力キーで発動・クールダウンあり）：
#   0 アカリ        … 味方全員を回復
#   1 ライカ        … 周囲の敵に範囲ダメージ
#   2 ハヤテ      … 自分を加速（ムーブメントモジュレーター）
#   3 マモリ  … 味方全員にシールド付与
#   4 オボロ        … 一定時間姿を消す

using { /Fortnite.com/Devices }
using { /Fortnite.com/Characters }
using { /Verse.org/Simulation }
using { /UnrealEngine.com/Temporary/Diagnostics }
using { /UnrealEngine.com/Temporary/SpatialMath }
using { /UnrealEngine.com/Characters/Cosmetics/Outfits }
using { /Verse.org/SceneGraph }

# 文字列を画面表示用のメッセージに変換
WitchMsg<localizes>(Text:string):message = "{Text}"

witch_battle_manager := class(creative_device):

    # ---------- エディタで設定する項目 ----------

    # クラス&チームセレクター（順番：アカリ, ライカ, ハヤテ, マモリ, オボロ）
    @editable
    ClassSelectors : []class_and_team_selector_device = array{}

    # ゲーム開始ボタン
    @editable
    StartButton : button_device = button_device{}

    # アリーナへのテレポーター
    @editable
    ArenaTeleporter : teleporter_device = teleporter_device{}

    # 各ウェーブのガードスポナー（ウェーブ1, 2, 3 ...）
    @editable
    WaveSpawners : []guard_spawner_device = array{}

    # 各ウェーブで倒す敵の数（WaveSpawners と同じ順番・同じ数にする）
    @editable
    WaveEnemyCounts : []int = array{3, 5, 8}

    # ボス用のガードスポナー（スポーン数1）
    @editable
    BossSpawner : guard_spawner_device = guard_spawner_device{}

    # 必殺技を発動する入力トリガー
    @editable
    SkillInput : input_trigger_device = input_trigger_device{}

    # ハヤテの加速用ムーブメントモジュレーター
    @editable
    SpeedModulator : movement_modulator_device = movement_modulator_device{}

    # メッセージ表示用のHUDメッセージデバイス
    @editable
    Hud : hud_message_device = hud_message_device{}

    # クリア時に起動するゲーム終了デバイス
    @editable
    EndGame : end_game_device = end_game_device{}

    # 必殺技の調整値
    @editable
    SkillCooldown : float = 15.0
    @editable
    HealAmount : float = 50.0
    @editable
    BlastDamage : float = 80.0
    @editable
    BlastRadius : float = 800.0   # cm（約8m）
    @editable
    ShieldAmount : float = 50.0
    @editable
    StealthSeconds : float = 5.0

    # ---------- 内部の状態 ----------

    var PlayerClass : [agent]int = map{}
    var LastSkillTime : [agent]float = map{}
    var Guards : []agent = array{}
    var RespawnWatched : [agent]logic = map{}
    var EnemiesRemaining : int = 0
    var GameStarted : logic = false

    ClassNames : []string = array{"アカリ", "ライカ", "ハヤテ", "マモリ", "オボロ"}

    # ---------- 開始 ----------

    OnBegin<override>()<suspends>:void =
        # クラス選択の監視
        for (Index -> Selector : ClassSelectors):
            spawn{ WatchClassSelector(Selector, Index) }

        # 敵の出現・撃破を監視
        for (Spawner : WaveSpawners):
            Spawner.SpawnedEvent.Subscribe(OnGuardSpawned)
            Spawner.EliminatedEvent.Subscribe(OnGuardEliminated)
        BossSpawner.SpawnedEvent.Subscribe(OnGuardSpawned)
        BossSpawner.EliminatedEvent.Subscribe(OnGuardEliminated)

        # 必殺技の入力
        SkillInput.PressedEvent.Subscribe(OnSkillPressed)

        ShowAll("キャラを選んで、スタートボタンを押してね")

        # スタートボタンを待つ
        StartButton.InteractedWithEvent.Await()
        set GameStarted = true
        StartTime := GetSimulationElapsedTime()

        for (Player : GetPlayspace().GetPlayers()):
            ArenaTeleporter.Teleport(Player)

        # ウェーブ戦
        for (Index -> Spawner : WaveSpawners, Count := WaveEnemyCounts[Index]):
            ShowAll("WAVE {Index + 1} 開始！")
            Sleep(2.0)
            RunWave(Spawner, Count)
            ShowAll("WAVE {Index + 1} クリア！")
            Sleep(3.0)

        # ボス戦
        ShowAll("BOSS 出現！")
        Sleep(2.0)
        RunWave(BossSpawner, 1)

        # クリア
        ClearTime := GetSimulationElapsedTime() - StartTime
        if (Seconds := Floor[ClearTime], ClearMinutes := Quotient[Seconds, 60], ClearSeconds := Mod[Seconds, 60]):
            ShowAll("ALL CLEAR!  タイム {ClearMinutes}分{ClearSeconds}秒")
        else:
            ShowAll("ALL CLEAR!")
        Sleep(5.0)

        if (FirstPlayer := GetPlayspace().GetPlayers()[0]):
            EndGame.Activate(FirstPlayer)

    # ---------- ウェーブ ----------

    RunWave(Spawner:guard_spawner_device, Count:int)<suspends>:void =
        set EnemiesRemaining = Count
        set Guards = array{}
        Spawner.Enable()
        loop:
            if (EnemiesRemaining <= 0):
                break
            Sleep(0.25)
        Spawner.Disable()

    OnGuardSpawned(Guard:agent):void =
        set Guards += array{Guard}

    OnGuardEliminated(Result:device_ai_interaction_result):void =
        set EnemiesRemaining -= 1

    # ---------- クラス選択 ----------

    WatchClassSelector(Selector:class_and_team_selector_device, Index:int)<suspends>:void =
        loop:
            Agent := Selector.ClassSwitchedEvent.Await()
            if (set PlayerClass[Agent] = Index) {}
            ApplyOutfit(Agent, Index)
            # 復活すると衣装が元に戻るので、復活のたびに着せ直す
            if (not RespawnWatched[Agent]):
                if (set RespawnWatched[Agent] = true) {}
                spawn{ WatchRespawn(Agent) }
            if (Name := ClassNames[Index]):
                ShowTo(Agent, "{Name} を選択！")

    # ---------- 衣装 ----------

    # 選んだキャラの衣装（witch_outfits.verse の WitchOutfits）を着せる
    ApplyOutfit(Agent:agent, ClassIndex:int):void =
        if:
            Outfit := WitchOutfits[ClassIndex]
            Char := Agent.GetFortCharacter[]
            CharEntity := Char.GetEntity[]
            Loadout := CharEntity.GetComponent[fort_cosmetic_loadout_component]
        then:
            Loadout.SetCosmetic(OutfitCosmeticCategory, Outfit)

    # やられて復活したら、選んでいるキャラの衣装を着せ直す
    WatchRespawn(Agent:agent)<suspends>:void =
        loop:
            if (Player := player[Agent], not Player.IsActive[]):
                break
            if (Char := Agent.GetFortCharacter[], Char.IsActive[]):
                Char.EliminatedEvent().Await()
                # 復活するまで待つ
                loop:
                    Sleep(0.5)
                    if (Alive := Agent.GetFortCharacter[], Alive.IsActive[]):
                        break
                    if (Player := player[Agent], not Player.IsActive[]):
                        break
                if (Index := PlayerClass[Agent]):
                    ApplyOutfit(Agent, Index)
            else:
                Sleep(1.0)

    # ---------- 必殺技 ----------

    OnSkillPressed(Agent:agent):void =
        if (ClassIndex := PlayerClass[Agent]):
            Now := GetSimulationElapsedTime()
            var LastUsedAt : float = -1000.0
            if (PreviousTime := LastSkillTime[Agent]):
                set LastUsedAt = PreviousTime
            RemainingTime := SkillCooldown - (Now - LastUsedAt)
            if (RemainingTime > 0.0):
                if (RemainingSeconds := Ceil[RemainingTime]):
                    ShowTo(Agent, "必殺技はあと {RemainingSeconds} 秒")
            else:
                if (set LastSkillTime[Agent] = Now) {}
                UseSkill(Agent, ClassIndex)
        else:
            ShowTo(Agent, "先にキャラを選んでね")

    UseSkill(Agent:agent, ClassIndex:int):void =
        case (ClassIndex):
            0 => HealTeam(Agent)
            1 => AreaBlast(Agent)
            2 => SpeedUp(Agent)
            3 => ShieldTeam(Agent)
            4 => spawn{ Stealth(Agent) }
            _ => Print("未設定のクラス")

    # アカリ：味方全員を回復
    HealTeam(Agent:agent):void =
        for (Player : GetPlayspace().GetPlayers(), Char := Player.GetFortCharacter[]):
            Char.Heal(HealAmount)
        ShowAll("アカリ：みんなを回復！")

    # ライカ：周囲の敵に範囲ダメージ
    AreaBlast(Agent:agent):void =
        if (Char := Agent.GetFortCharacter[]):
            Center := Char.GetTransform().Translation
            var Hits : int = 0
            for (Guard : Guards, GuardChar := Guard.GetFortCharacter[], GuardChar.IsActive[]):
                if (Distance(Center, GuardChar.GetTransform().Translation) <= BlastRadius):
                    GuardChar.Damage(BlastDamage)
                    set Hits += 1
            ShowTo(Agent, "ライカ：範囲攻撃！ {Hits}体にヒット")

    # ハヤテ：自分を加速
    SpeedUp(Agent:agent):void =
        SpeedModulator.Activate(Agent)
        ShowTo(Agent, "ハヤテ：スピードアップ！")

    # マモリ：味方全員にシールド
    ShieldTeam(Agent:agent):void =
        for (Player : GetPlayspace().GetPlayers(), Char := Player.GetFortCharacter[]):
            Char.SetShield(Char.GetShield() + ShieldAmount)
        ShowAll("マモリ：みんなにシールド！")

    # オボロ：一定時間姿を消す
    Stealth(Agent:agent)<suspends>:void =
        if (Char := Agent.GetFortCharacter[]):
            Char.Hide()
            ShowTo(Agent, "オボロ：姿を消した…")
            Sleep(StealthSeconds)
            if (Char.IsActive[]):
                Char.Show()

    # ---------- 表示 ----------

    ShowAll(Text:string):void =
        Hud.SetText(WitchMsg(Text))
        Hud.Show()

    ShowTo(Agent:agent, Text:string):void =
        Hud.SetText(WitchMsg(Text))
        Hud.Show(Agent)
