#include "uploader.h"

#include <ArduinoJson.h>

#include <cstdlib>

namespace cmb {
namespace {

int64_t intField(JsonVariantConst fields, const char* k) {
  const char* s = fields[k]["integerValue"] | "0";  // Firestoreは整数を文字列で返す
  return strtoll(s, nullptr, 10);
}
void setInt(JsonObject f, const char* k, int64_t v) { f[k]["integerValue"] = std::to_string(v); }
void setStr(JsonObject f, const char* k, const std::string& v) { f[k]["stringValue"] = v; }
void setTime(JsonObject f, const char* k, int64_t ms) { f[k]["timestampValue"] = toRfc3339(ms); }

bool endsWith(const std::string& s, const std::string& t) {
  return s.size() >= t.size() && s.compare(s.size() - t.size(), t.size(), t) == 0;
}

// 読んだときから変わっていなければ書く、という条件。同時の書き込みで数が狂うのを防ぐ
void precondition(JsonObject w, const std::string& updateTime) {
  if (updateTime.empty()) w["currentDocument"]["exists"] = false;
  else w["currentDocument"]["updateTime"] = updateTime;
}

}  // namespace

void resolveTime(FillEvent& e, const std::string& bootId, int64_t uptimeMs, int64_t nowEpochMs) {
  if (e.atMs) return;
  if (e.bootId == bootId) {
    e.atMs = nowEpochMs - (uptimeMs - e.uptimeMs);
  } else {
    e.atMs = nowEpochMs;
    e.timeApprox = true;
  }
}

int64_t backoffMs(int failures) {
  int64_t ms = 5000;
  for (int i = 1; i < failures && ms < 600000; i++) ms *= 2;
  return ms < 600000 ? ms : 600000;
}

bool Uploader::login(int64_t nowMs) {
  if (!token_.empty() && nowMs < tokenUntil_) return true;
  token_.clear();
  JsonDocument q;
  q["email"] = c_.email;
  q["password"] = c_.password;
  q["returnSecureToken"] = true;
  std::string body;
  serializeJson(q, body);
  HttpResponse r = http_.post(c_.authBase + "/v1/accounts:signInWithPassword?key=" + c_.apiKey, "", body);
  JsonDocument d;
  if (r.status != 200 || deserializeJson(d, r.body)) {
    lastError_ = "login HTTP " + std::to_string(r.status);
    return false;
  }
  token_ = d["idToken"] | "";
  int64_t sec = strtoll(d["expiresIn"] | "3600", nullptr, 10);
  tokenUntil_ = nowMs + (sec - 300) * 1000;  // 期限の5分前に取り直す
  return !token_.empty();
}

SendResult Uploader::send(const FillEvent& e, int64_t nowMs) {
  if (!login(nowMs)) return SendResult::Retry;

  const std::string root = "projects/" + c_.projectId + "/databases/(default)/documents";
  const std::string api = c_.dbBase + "/v1/" + root;
  const std::string bottle = root + "/bottles/" + e.bottleId;
  const std::string day = jstDayKey(e.atMs), month = jstMonthKey(e.atMs);
  const std::string fillName = bottle + "/fills/" + e.id;
  const std::string totalName = bottle + "/stats/total";
  const std::string dayName = bottle + "/days/" + day;

  auto fail = [&](const char* step, const HttpResponse& r) {
    lastError_ = std::string(step) + " HTTP " + std::to_string(r.status) + " " + r.body.substr(0, 200);
    if (r.status == 401) token_.clear();
    // 400と403は送る内容か設定の問題。ただし「読んだ後に変わった」(FAILED_PRECONDITION) は読み直せば通る
    bool conflict = r.body.find("FAILED_PRECONDITION") != std::string::npos;
    return (r.status == 400 || r.status == 403) && !conflict ? SendResult::Rejected : SendResult::Retry;
  };

  // 1. 今の状態を読む
  JsonDocument q;
  for (const auto& n : {fillName, bottle, totalName, dayName}) q["documents"].add(n);
  std::string body;
  serializeJson(q, body);
  HttpResponse r = http_.post(api + ":batchGet", token_, body);
  JsonDocument got;
  if (r.status != 200) return fail("read", r);
  if (deserializeJson(got, r.body) || !got.is<JsonArray>()) {
    lastError_ = "read: bad JSON";
    return SendResult::Retry;
  }

  BottleState st;
  std::string faculty, totalUpdated, dayUpdated;
  JsonVariantConst total, today;
  int seen = 0;
  for (JsonObjectConst it : got.as<JsonArrayConst>()) {
    if (it["missing"].is<const char*>()) seen++;
    if (!it["found"].is<JsonObjectConst>()) continue;
    seen++;
    std::string name = it["found"]["name"] | "";
    JsonVariantConst f = it["found"]["fields"];
    std::string updated = it["found"]["updateTime"] | "";
    if (endsWith(name, "/fills/" + e.id)) {  // 前回の送信が届いていた（応答だけ失われた）
      lastPoints_ = int(intField(f, "points"));
      return SendResult::Sent;
    } else if (endsWith(name, "/stats/total")) {
      total = f;
      totalUpdated = updated;
      for (JsonPairConst p : f["lastPointAt"]["mapValue"]["fields"].as<JsonObjectConst>()) {
        int64_t t;
        if (parseRfc3339(p.value()["timestampValue"] | "", t)) st.lastPointAtMs[p.key().c_str()] = t;
      }
    } else if (endsWith(name, "/days/" + day)) {
      today = f;
      dayUpdated = updated;
      st.pointFillsToday = int(intField(f, "pointFills"));
    } else {
      faculty = f["faculty"]["stringValue"] | "";
    }
  }
  if (seen != 4) {  // 一部しか読めていないのに書くと、合計が狂う
    lastError_ = "read: incomplete";
    return SendResult::Retry;
  }

  int points = decidePoints(st, c_.stationId, e.atMs);
  if (points) st.lastPointAtMs[c_.stationId] = e.atMs;

  // 2. 記録・合計・今日の分・ランキングを、まとめて書く（全部成功か、全部なし）
  JsonDocument w;
  JsonArray writes = w["writes"].to<JsonArray>();
  {
    JsonObject x = writes.add<JsonObject>();
    x["update"]["name"] = fillName;
    JsonObject f = x["update"]["fields"].to<JsonObject>();
    setStr(f, "stationId", c_.stationId);
    setInt(f, "ml", e.ml);
    setInt(f, "points", points);
    setTime(f, "at", e.atMs);
    f["timeApprox"]["booleanValue"] = e.timeApprox;
    JsonObject t = x["updateTransforms"].add<JsonObject>();
    t["fieldPath"] = "receivedAt";
    t["setToServerValue"] = "REQUEST_TIME";
    x["currentDocument"]["exists"] = false;
  }
  {
    JsonObject x = writes.add<JsonObject>();
    x["update"]["name"] = totalName;
    JsonObject f = x["update"]["fields"].to<JsonObject>();
    setInt(f, "ml", intField(total, "ml") + e.ml);
    setInt(f, "points", intField(total, "points") + points);
    setInt(f, "fills", intField(total, "fills") + 1);
    setStr(f, "lastFillId", e.id);
    JsonObject m = f["lastPointAt"]["mapValue"]["fields"].to<JsonObject>();
    for (const auto& p : st.lastPointAtMs) m[p.first]["timestampValue"] = toRfc3339(p.second);
    precondition(x, totalUpdated);
  }
  {
    JsonObject x = writes.add<JsonObject>();
    x["update"]["name"] = dayName;
    JsonObject f = x["update"]["fields"].to<JsonObject>();
    setInt(f, "ml", intField(today, "ml") + e.ml);
    setInt(f, "points", intField(today, "points") + points);
    setInt(f, "fills", intField(today, "fills") + 1);
    setInt(f, "pointFills", intField(today, "pointFills") + (points ? 1 : 0));
    setStr(f, "lastFillId", e.id);
    precondition(x, dayUpdated);
  }
  if (!faculty.empty()) {  // 登録済みのボトルだけランキングに入れる
    JsonObject x = writes.add<JsonObject>();
    x["update"]["name"] = root + "/rankings/" + month;
    JsonObject f = x["update"]["fields"].to<JsonObject>();
    setStr(f, "month", month);
    setStr(f, "lastFaculty", faculty);
    x["updateMask"]["fieldPaths"].add("month");
    x["updateMask"]["fieldPaths"].add("lastFaculty");
    auto inc = [&](const char* k, int v) {
      JsonObject t = x["updateTransforms"].add<JsonObject>();
      t["fieldPath"] = std::string(k) + "." + faculty;
      t["increment"]["integerValue"] = std::to_string(v);
    };
    inc("points", points);
    inc("ml", e.ml);
    inc("fills", 1);
  }
  body.clear();
  serializeJson(w, body);
  r = http_.post(api + ":commit", token_, body);
  if (r.status != 200) return fail("write", r);
  lastPoints_ = points;
  lastError_.clear();
  return SendResult::Sent;
}

}  // namespace cmb
