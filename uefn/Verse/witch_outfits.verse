# 5人それぞれの衣装（カスタムアウトフィット）の割り当て
#
# Unreal Canvas で衣装を作ると、衣装クラスを宣言した Verse ファイルが一緒に出力されます。
# そのクラス名（例：kaf_outfit）を、下の配列の該当行に書き換えてください。
#
# まだ衣装ができていない子は creative_mannequin_outfit（UEFNのマネキン）のままでOK。
# 並び順は ClassSelectors と同じ：花譜, 理芽, 春猿火, ヰ世界情緒, 幸祜

using { /Fortnite.com/Characters }
using { /UnrealEngine.com/Characters/Cosmetics }

WitchOutfits : []castable_concrete_subtype(cosmetic) = array{
    creative_mannequin_outfit,   # 0 花譜
    creative_mannequin_outfit,   # 1 理芽
    creative_mannequin_outfit,   # 2 春猿火
    creative_mannequin_outfit,   # 3 ヰ世界情緒
    creative_mannequin_outfit    # 4 幸祜
}
