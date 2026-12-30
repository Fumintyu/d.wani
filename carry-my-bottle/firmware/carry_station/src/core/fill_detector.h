// 重さの変化から「何mL給水したか」を判定する。ハードウェアには依存しない（PCでテストできる）。
//
// 考え方
//  - 重さの変化を1サンプルずつ見て、給水の速さとしてありえる変化だけを足す。
//  - 一瞬で大きく変わる分（ボトルを置く・持ち上げる・手で押す・フタを乗せる）は足さない。
//  - 変化が止まってしばらくしたら、またはボトルを持ち上げたら、1回の給水として確定する。
#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace cmb {

struct DetectorConfig {
  float presentG = 40;         // これ以上なら「何か載っている」
  float maxFlowGps = 150;      // 給水としてありえる最大の速さ [g/秒]。実機で測って直す
  float noiseG = 3;            // 1サンプルあたりの揺れの許容
  float flowStartG = 15;       // これだけ増えたら給水が始まったとみなす
  float minFillMl = 50;        // これ未満は記録しない（firestore.rules と同じ値）
  float maxFillMl = 2000;      // これを超えたら異常として記録しない（同上）
  int64_t minFlowMs = 1500;    // これより短い増加は、手の動きとみなす
  int64_t quietMs = 4000;      // 増加がこの時間止まったら確定
  int64_t rezeroMs = 3000;     // 空の状態がこの時間安定したら、ゼロ点を合わせ直す
  int64_t strayMs = 120000;    // シールのない物が載ったままこの時間たったら、ゼロ点に含める
};

enum class Outcome { Filled, TooSmall, TooLarge, NoTag };

struct FillResult {
  Outcome outcome;
  std::string bottleId;
  int ml;          // 1g = 1mL とみなす
  int64_t endMs;   // 増加が止まった時刻（起動からのミリ秒）
};

class FillDetector {
 public:
  explicit FillDetector(DetectorConfig c = DetectorConfig()) : c_(c) {}

  // 重さを1サンプル渡す。g は校正済みの値
  void addSample(int64_t ms, float g);
  // NFCでボトルIDを読めたときに呼ぶ。同じIDを何度渡してもよい
  void setBottle(const std::string& id);
  // 確定した給水を取り出す。なければ false
  bool take(FillResult& out);

  bool occupied() const { return occupied_; }
  bool filling() const { return flowing_; }
  float weight() const { return prev_; }
  const std::string& bottleId() const { return bottle_; }

 private:
  float median(int64_t ms, float g);
  void finish(bool removed);
  void resetFlow();
  void trackStable(int64_t ms, float w);

  DetectorConfig c_;
  std::vector<float> buf_;       // 直近5サンプル（中央値を取り、1回だけの異常値を消す）
  std::vector<int64_t> bufMs_;
  float zero_ = 0;
  bool started_ = false;
  float prev_ = 0;
  int64_t prevMid_ = 0;

  bool occupied_ = false;
  int calm_ = 0;            // 置いた直後の揺れが収まったかを数える
  std::string bottle_;
  float acc_ = 0, peak_ = 0;
  bool flowing_ = false;
  int64_t flowStartMs_ = 0, lastRiseMs_ = 0;

  float stableRef_ = 0;
  int64_t stableSince_ = 0;
  std::vector<FillResult> out_;
};

}  // namespace cmb
