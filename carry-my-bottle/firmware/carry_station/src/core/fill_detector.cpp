#include "fill_detector.h"

#include <algorithm>
#include <cmath>

namespace cmb {

float FillDetector::median(int64_t ms, float g) {
  buf_.push_back(g);
  bufMs_.push_back(ms);
  if (buf_.size() > 5) {
    buf_.erase(buf_.begin());
    bufMs_.erase(bufMs_.begin());
  }
  std::vector<float> s = buf_;
  std::sort(s.begin(), s.end());
  return s[s.size() / 2];
}

void FillDetector::resetFlow() {
  acc_ = peak_ = 0;
  flowing_ = false;
}

void FillDetector::trackStable(int64_t ms, float w) {
  if (std::fabs(w - stableRef_) > 3) {
    stableRef_ = w;
    stableSince_ = ms;
  }
}

void FillDetector::finish(bool removed) {
  if (flowing_) {
    int ml = static_cast<int>(std::lround(acc_));
    bool tooShort = lastRiseMs_ - flowStartMs_ < c_.minFlowMs;
    Outcome o = Outcome::Filled;
    if (ml < c_.minFillMl || tooShort) o = Outcome::TooSmall;
    else if (ml > c_.maxFillMl) o = Outcome::TooLarge;
    else if (bottle_.empty()) o = Outcome::NoTag;
    // シールがまだ読めていないだけなら、ボトルが載っている間は待つ
    if (o == Outcome::NoTag && !removed) return;
    out_.push_back({o, bottle_, ml, lastRiseMs_});
  }
  resetFlow();
}

void FillDetector::setBottle(const std::string& id) {
  if (!occupied_ || id.empty() || id == bottle_) return;
  if (!bottle_.empty()) finish(false);  // 載せ替えに気づかなかった場合：前のボトルの分を確定
  bottle_ = id;
}

bool FillDetector::take(FillResult& out) {
  if (out_.empty()) return false;
  out = out_.front();
  out_.erase(out_.begin());
  return true;
}

void FillDetector::addSample(int64_t ms, float g) {
  float raw = median(ms, g);
  int64_t mid = bufMs_[bufMs_.size() / 2];  // 中央値が表す時刻。読み落としがあっても速さを正しく出すため
  if (!started_) {  // 電源を入れたときに載っている物はゼロ点に含める
    started_ = true;
    zero_ = raw;
    prev_ = 0;
    prevMid_ = mid;
    stableSince_ = ms;
    return;
  }
  float w = raw - zero_;
  float d = w - prev_;
  float dt = std::max<int64_t>(mid - prevMid_, 1) / 1000.0f;
  prev_ = w;
  prevMid_ = mid;
  trackStable(ms, w);

  if (!occupied_) {
    if (w > c_.presentG) {
      occupied_ = true;
      calm_ = 0;
      bottle_.clear();
      resetFlow();
    } else if (ms - stableSince_ >= c_.rezeroMs) {
      zero_ = raw;
      prev_ = 0;
      stableRef_ = 0;
      stableSince_ = ms;
    }
    return;
  }

  if (w < c_.presentG) {  // 持ち上げた
    finish(true);
    occupied_ = false;
    bottle_.clear();
    stableSince_ = ms;
    return;
  }

  bool step = std::fabs(d) > c_.maxFlowGps * dt + c_.noiseG;
  if (calm_ < 2) {  // 置いた直後。揺れが収まるまで足さない
    calm_ = step ? 0 : calm_ + 1;
    return;
  }
  if (!step) acc_ += d;

  if (!flowing_) {
    if (acc_ < 0) acc_ = 0;  // 給水前に手を離して軽くなった分は基準をずらす
    if (acc_ > c_.flowStartG) {
      flowing_ = true;
      flowStartMs_ = lastRiseMs_ = ms;
      peak_ = acc_;
    } else if (bottle_.empty() && ms - stableSince_ >= c_.strayMs) {
      zero_ = raw;  // 置き忘れなど
      prev_ = 0;
      stableRef_ = 0;
      occupied_ = false;
    }
    return;
  }
  if (acc_ > peak_ + 2) {
    peak_ = acc_;
    lastRiseMs_ = ms;
  }
  if (ms - lastRiseMs_ >= c_.quietMs) finish(false);
}

}  // namespace cmb
