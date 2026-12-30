// ポイントの仮ルール：1回10pt固定、同じ給水機は1時間に1回、1日5回まで（日付は日本時間）。
// 同じルールが firebase/firestore.rules と index.html（デモ用）にもある。
// 変えるときは3か所を直し、shared/points-vectors.json のテストで一致を確かめる。
#pragma once
#include <cstdint>
#include <map>
#include <string>

namespace cmb {

constexpr int kPointsPerFill = 10;
constexpr int64_t kCooldownMs = 60LL * 60 * 1000;
constexpr int kMaxPointFillsPerDay = 5;

struct BottleState {
  std::map<std::string, int64_t> lastPointAtMs;  // 給水機ID → 最後にポイントが付いた時刻
  int pointFillsToday = 0;
};

int decidePoints(const BottleState& s, const std::string& stationId, int64_t atMs);

std::string jstDayKey(int64_t epochMs);    // 例 "20261230"
std::string jstMonthKey(int64_t epochMs);  // 例 "202612"
std::string toRfc3339(int64_t epochMs);    // 例 "2026-12-30T03:04:05.678Z"
bool parseRfc3339(const std::string& s, int64_t& epochMs);
// HTTPの応答にある Date ヘッダー（NTPが使えないときの時計合わせ用）
bool parseHttpDate(const std::string& s, int64_t& epochMs);

}  // namespace cmb
