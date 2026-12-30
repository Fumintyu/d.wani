// 送信待ちの給水記録。電源が切れても残るよう、1件ずつファイルに保存する。
#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace cmb {

struct FillEvent {
  std::string id;         // 記録ID（乱数）。再送しても二重に登録されないための鍵
  std::string bottleId;
  int ml = 0;
  int64_t atMs = 0;       // 給水した時刻（1970年からのミリ秒）。0 = 時計が合う前の給水
  int64_t uptimeMs = 0;   // 給水した時刻（起動からのミリ秒）
  std::string bootId;     // どの起動中の記録か
  bool timeApprox = false;  // 時刻が推定なら true
  int rejects = 0;        // サーバーに拒否された回数
};

std::string toJson(const FillEvent& e);
bool fromJson(const std::string& json, FillEvent& e);

// 保存先（実機ではLittleFS、テストではメモリ）
class Storage {
 public:
  virtual ~Storage() = default;
  virtual std::vector<std::string> list() = 0;                           // 名前の一覧（順不同）
  virtual bool read(const std::string& name, std::string& data) = 0;
  virtual bool write(const std::string& name, const std::string& data) = 0;  // 途中で切れても壊れないこと
  virtual void remove(const std::string& name) = 0;
};

class FillQueue {
 public:
  FillQueue(Storage& s, size_t maxItems = 500) : s_(s), max_(maxItems) {}
  void load();  // 起動時に1回
  bool push(const FillEvent& e);
  bool front(FillEvent& e);       // 一番古い記録。なければ false
  void updateFront(const FillEvent& e);
  void popFront();                // 送信できたら消す
  void discardFront();            // 何度も拒否された記録を、送信待ちから外して残しておく
  int requeueDiscarded();         // 設定ミスを直したあと、外した記録を送信待ちに戻す
  size_t size() const { return seqs_.size(); }

 private:
  static std::string name(char kind, uint32_t seq);
  Storage& s_;
  size_t max_;
  std::vector<uint32_t> seqs_;
  uint32_t next_ = 1;
};

}  // namespace cmb
