#include "points.h"

#include <cstdio>
#include <cstring>

namespace cmb {
namespace {

// 1970-01-01 からの日数と年月日の変換（グレゴリオ暦）
int64_t daysFromCivil(int64_t y, int m, int d) {
  y -= m <= 2;
  int64_t era = (y >= 0 ? y : y - 399) / 400;
  int64_t yoe = y - era * 400;
  int64_t doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}

void civilFromDays(int64_t z, int& y, int& m, int& d) {
  z += 719468;
  int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  int64_t doe = z - era * 146097;
  int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  int64_t mp = (5 * doy + 2) / 153;
  d = static_cast<int>(doy - (153 * mp + 2) / 5 + 1);
  m = static_cast<int>(mp < 10 ? mp + 3 : mp - 9);
  y = static_cast<int>(yoe + era * 400 + (m <= 2));
}

constexpr int64_t kDay = 86400000;
constexpr int64_t kJst = 9LL * 3600 * 1000;

int64_t floorDiv(int64_t a, int64_t b) { return a / b - (a % b < 0); }

}  // namespace

int decidePoints(const BottleState& s, const std::string& stationId, int64_t atMs) {
  if (s.pointFillsToday >= kMaxPointFillsPerDay) return 0;
  auto it = s.lastPointAtMs.find(stationId);
  if (it != s.lastPointAtMs.end() && atMs < it->second + kCooldownMs) return 0;
  return kPointsPerFill;
}

std::string jstDayKey(int64_t ms) {
  int y, m, d;
  civilFromDays(floorDiv(ms + kJst, kDay), y, m, d);
  char b[40];
  snprintf(b, sizeof b, "%04d%02d%02d", y, m, d);
  return b;
}

std::string jstMonthKey(int64_t ms) { return jstDayKey(ms).substr(0, 6); }

std::string toRfc3339(int64_t ms) {
  int64_t days = floorDiv(ms, kDay);
  int64_t t = ms - days * kDay;
  int y, m, d;
  civilFromDays(days, y, m, d);
  char b[64];
  snprintf(b, sizeof b, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", y, m, d, int(t / 3600000),
           int(t / 60000 % 60), int(t / 1000 % 60), int(t % 1000));
  return b;
}

bool parseRfc3339(const std::string& s, int64_t& out) {
  int y, mo, d, h, mi, se, n = 0;
  if (sscanf(s.c_str(), "%4d-%2d-%2dT%2d:%2d:%2d%n", &y, &mo, &d, &h, &mi, &se, &n) != 6) return false;
  if (s.empty() || s.back() != 'Z') return false;  // Firestoreは常にUTC（Z）で返す
  int ms = 0;
  if (s[n] == '.') {
    int scale = 100;
    for (size_t i = n + 1; i < s.size() && s[i] >= '0' && s[i] <= '9' && scale; i++, scale /= 10)
      ms += (s[i] - '0') * scale;
  }
  out = daysFromCivil(y, mo, d) * kDay + (h * 3600LL + mi * 60 + se) * 1000 + ms;
  return true;
}

bool parseHttpDate(const std::string& s, int64_t& out) {  // "Wed, 30 Dec 2026 03:04:05 GMT"
  char mon[4] = {0};
  int d, y, h, mi, se;
  if (sscanf(s.c_str(), "%*3s, %2d %3s %4d %2d:%2d:%2d GMT", &d, mon, &y, &h, &mi, &se) != 6) return false;
  const char* names = "JanFebMarAprMayJunJulAugSepOctNovDec";
  const char* p = strstr(names, mon);
  if (strlen(mon) != 3 || !p || (p - names) % 3) return false;
  out = daysFromCivil(y, int(p - names) / 3 + 1, d) * kDay + (h * 3600LL + mi * 60 + se) * 1000;
  return true;
}

}  // namespace cmb
