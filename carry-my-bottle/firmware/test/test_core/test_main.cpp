// 判定部分のテスト（PCで動く）。実行は firmware/test/run.sh
// 注意：重さの波形は人工的に作ったもの。実機の揺れ方に合うかは未確認。
#include <ArduinoJson.h>

#include <cmath>
#include <cstdio>
#include <fstream>
#include <functional>
#include <map>
#include <random>
#include <sstream>

#include "fill_detector.h"
#include "fill_queue.h"
#include "points.h"
#include "tag.h"
#include "uploader.h"

using namespace cmb;

static int failures = 0, checks = 0;
#define CHECK(c) \
  do { checks++; if (!(c)) { failures++; printf("  NG %s:%d  %s\n", __FILE__, __LINE__, #c); } } while (0)
#define CHECK_NEAR(a, b, tol) \
  do { checks++; double x_ = (a), y_ = (b); \
    if (std::fabs(x_ - y_) > (tol)) { failures++; printf("  NG %s:%d  %s = %g（期待 %g ± %g）\n", __FILE__, __LINE__, #a, x_, y_, double(tol)); } } while (0)

static const char* ID1 = "0123456789abcdef";
static const char* ID2 = "zzzzzzzzzzzzzzzz";

// ---- 置き台のまね：10Hzで重さを流す ----
struct Rig {
  FillDetector det;
  std::mt19937 rng{42};
  std::normal_distribution<float> noise{0, 0.8f};
  int64_t t = 1000;
  float g = 0;            // 今の本当の重さ
  int period = 100;
  const char* tag = nullptr;  // 載っているボトルのシール（実機と同じく、載っている間だけ読む）
  std::vector<FillResult> got;

  explicit Rig(DetectorConfig c = DetectorConfig()) : det(c) {}
  void sample() {
    det.addSample(t, g + noise(rng));
    if (tag && det.occupied()) det.setBottle(tag);
    t += period;
    FillResult r;
    while (det.take(r)) got.push_back(r);
  }
  void hold(double sec) { for (int64_t e = t + int64_t(sec * 1000); t < e;) sample(); }
  void ramp(double sec, float to) {
    int64_t s = t, e = t + int64_t(sec * 1000);
    float from = g;
    while (t < e) { g = from + (to - from) * float(t - s) / float(e - s); sample(); }
    g = to;
  }
  void place(float w, const char* id = ID1) { tag = id; ramp(0.3, w); }
  void lift() { ramp(0.4, 0); hold(1); }
};

static void testDetector() {
  printf("給水の判定\n");
  for (float flow : {15.f, 33.f, 60.f, 100.f}) for (float ml : {80.f, 300.f, 1000.f}) {  // 流量と量
    Rig r; r.hold(1); r.place(350); r.hold(1.5);
    if (ml / flow < 2) continue;
    r.ramp(ml / flow, 350 + ml); r.hold(6);
    CHECK(r.got.size() == 1 && r.got[0].outcome == Outcome::Filled && r.got[0].bottleId == ID1);
    if (r.got.size()) CHECK_NEAR(r.got[0].ml, ml, 6);
    r.lift(); CHECK(r.got.size() == 1);
  }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(8, 650); r.hold(0.3); r.lift();  // 入れてすぐ持ち上げる
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 18); }
  { Rig r; r.hold(1); r.place(350); r.ramp(8, 650); r.lift();  // 置いた瞬間に水が出て、出ている途中で持ち上げる
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 25); }
  { Rig r; r.hold(1); r.place(600); r.hold(20); r.lift();  // 置いただけ
    CHECK(r.got.empty()); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(1, 380); r.hold(6); r.lift();  // 少しだけ
    for (auto& x : r.got) CHECK(x.outcome == Outcome::TooSmall); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(0.2, 850); r.hold(2); r.ramp(0.2, 350); r.hold(6); r.lift();  // 手で押す
    for (auto& x : r.got) CHECK(x.outcome != Outcome::Filled); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(3, 450); r.ramp(0.2, 750); r.ramp(3, 850); r.ramp(0.2, 550); r.ramp(3, 650); r.hold(6);  // 給水中に手で押す
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 20); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(8, 650); r.hold(2); r.ramp(0.1, 690); r.hold(6);  // 40gのフタ
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 6); }
  { Rig r; r.hold(1); r.place(500); r.hold(0.3); r.ramp(1, 470); r.ramp(8, 770); r.hold(6);  // 手を離して軽くなってから給水
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 8); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(5, 500); r.hold(2); r.ramp(5, 650); r.hold(6);  // 2秒止めて続き＝1回
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 6); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(5, 500); r.hold(8); r.ramp(5, 650); r.hold(6);  // 8秒あけたら2回
    CHECK(r.got.size() == 2); }
  { Rig r; r.hold(1); r.place(350, nullptr); r.hold(1); r.ramp(8, 650); r.hold(6);  // シールを後から読めた
    CHECK(r.got.empty()); r.tag = ID1; r.hold(0.5);
    CHECK(r.got.size() == 1 && r.got[0].outcome == Outcome::Filled); }
  { Rig r; r.hold(1); r.place(350, nullptr); r.hold(1); r.ramp(8, 650); r.hold(6); r.lift();  // シールなし
    CHECK(r.got.size() == 1 && r.got[0].outcome == Outcome::NoTag); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(8, 650); r.lift(); r.place(300, ID2); r.hold(1); r.ramp(8, 500); r.hold(6);  // 続けて別の人
    CHECK(r.got.size() == 2 && r.got[0].bottleId == ID1 && r.got[1].bottleId == ID2);
    if (r.got.size() == 2) CHECK_NEAR(r.got[1].ml, 200, 6); }
  { Rig r; r.hold(1); r.ramp(60, 25); r.hold(5); r.place(375); r.hold(1); r.ramp(8, 675); r.hold(6);  // 水滴が25gたまった後
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 6); }
  { Rig r; r.hold(1); r.place(200, nullptr); r.hold(125); CHECK(!r.det.occupied());  // 置き忘れ → ゼロ点に含める
    r.ramp(0.3, 0); r.hold(5); r.place(350); r.hold(1); r.ramp(8, 650); r.hold(6);
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 6); }
  { Rig r; r.g = 400; r.hold(3); r.lift(); r.hold(5); r.place(350); r.hold(1); r.ramp(8, 650); r.hold(6);  // 載せたまま電源を入れた
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 6); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(60, 2600); r.hold(6);  // あふれ・いたずら
    CHECK(r.got.size() == 1 && r.got[0].outcome == Outcome::TooLarge); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.det.addSample(r.t, 9000); r.t += 100; r.ramp(8, 650); r.hold(6);  // 1回だけの異常値
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 6); }
  { Rig r; r.hold(1); r.place(350); r.hold(1); r.ramp(4, 500); r.t += 600; r.g = 522; r.ramp(4, 672); r.hold(6);  // 0.6秒の読み落とし
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 322, 8); }
  { Rig r; r.period = 12; r.hold(1); r.place(350); r.hold(1); r.ramp(8, 650); r.hold(6);  // HX711を80Hzで使う場合
    CHECK(r.got.size() == 1); if (r.got.size()) CHECK_NEAR(r.got[0].ml, 300, 8); }
}

static void testPoints(const std::string& dir) {
  printf("ポイントのルール（shared/points-vectors.json）\n");
  std::ifstream in(dir + "/points-vectors.json");
  std::stringstream ss; ss << in.rdbuf();
  JsonDocument d;
  CHECK(!deserializeJson(d, ss.str()));
  CHECK(d.as<JsonArray>().size() >= 6);
  for (JsonObject v : d.as<JsonArray>()) {
    std::map<std::string, int64_t> last; std::map<std::string, int> perDay;
    for (JsonObject f : v["fills"].as<JsonArray>()) {
      int64_t at = 0; CHECK(parseRfc3339(f["at"].as<std::string>(), at));
      BottleState s; s.lastPointAtMs = last; s.pointFillsToday = perDay[jstDayKey(at)];
      std::string st = f["station"];
      int p = decidePoints(s, st, at);
      if (p != f["points"].as<int>()) printf("  %s / %s\n", v["name"].as<const char*>(), f["at"].as<const char*>());
      CHECK(p == f["points"].as<int>());
      if (p) { last[st] = at; perDay[jstDayKey(at)]++; }
    }
  }
}

static void testTime() {
  printf("日付と時計\n");
  int64_t t = 0;
  CHECK(parseRfc3339("2026-12-31T15:00:00Z", t) && jstDayKey(t) == "20270101" && jstMonthKey(t) == "202701");
  CHECK(jstDayKey(t - 1) == "20261231");
  CHECK(parseRfc3339("2028-02-29T03:04:05.678901Z", t) && toRfc3339(t) == "2028-02-29T03:04:05.678Z");
  CHECK(parseRfc3339("2026-12-30T01:02:03.5Z", t) && t % 1000 == 500);
  CHECK(toRfc3339(0) == "1970-01-01T00:00:00.000Z");
  CHECK(!parseRfc3339("", t) && !parseRfc3339("2026-12-30T01:02:03+09:00", t));
  CHECK(parseHttpDate("Wed, 30 Dec 2026 03:04:05 GMT", t) && toRfc3339(t) == "2026-12-30T03:04:05.000Z");
  CHECK(!parseHttpDate("x", t) && !parseHttpDate("Wed, 30 anF 2026 03:04:05 GMT", t));
  FillEvent e; e.uptimeMs = 10000; e.bootId = "A";
  resolveTime(e, "A", 70000, 1000000); CHECK(e.atMs == 940000 && !e.timeApprox);
  resolveTime(e, "A", 99999, 9999999); CHECK(e.atMs == 940000);
  FillEvent e2; e2.uptimeMs = 10000; e2.bootId = "A";
  resolveTime(e2, "B", 500, 1000000); CHECK(e2.atMs == 1000000 && e2.timeApprox);
  CHECK(backoffMs(1) == 5000 && backoffMs(2) == 10000 && backoffMs(50) == 600000);
}

static std::vector<uint8_t> tagOf(const std::string& url, uint8_t code, bool lockTlv = true) {
  std::vector<uint8_t> v;
  if (lockTlv) v = {0x01, 0x03, 0xA0, 0x0C, 0x34};  // NTAG213の出荷時に入っていることがある
  uint8_t pl = uint8_t(url.size() + 1);
  for (uint8_t b : {uint8_t(0x03), uint8_t(pl + 4), uint8_t(0xD1), uint8_t(1), pl, uint8_t('U'), code}) v.push_back(b);
  v.insert(v.end(), url.begin(), url.end());
  v.push_back(0xFE);
  return v;
}

static void testTag() {
  printf("NFCシールの読み取り\n");
  std::string id = ID1, rest = "example.github.io/repo/carry-my-bottle/?b=" + id;
  for (bool lock : {true, false}) {
    auto v = tagOf(rest, 4, lock);
    CHECK(urlFromTag(v.data(), v.size()) == "https://" + rest);
    CHECK(bottleIdFromUrl(urlFromTag(v.data(), v.size())) == id);
    CHECK(tagBytesNeeded(v.data(), 16) == v.size() - 1);
    for (size_t n = 0; n < v.size() - 1; n++) CHECK(urlFromTag(v.data(), n).empty());  // 読みかけで壊れない
  }
  CHECK(bottleIdFromUrl("https://x/?a=1&b=" + id + "&c=2") == id);
  CHECK(bottleIdFromUrl("https://x/#b=" + id) == id);
  CHECK(bottleIdFromUrl("https://x/?bb=" + id).empty());
  CHECK(bottleIdFromUrl("https://x/?b=" + id + "0").empty());
  CHECK(bottleIdFromUrl("https://x/?b=0123456789ABCDEF").empty());
  CHECK(bottleIdFromUrl("https://x/?b=../../devices/xx").empty());
  uint8_t blank[16] = {0x03, 0x00, 0xFE}; CHECK(urlFromTag(blank, 16).empty());
  std::mt19937 rng(1);  // でたらめなデータでも落ちない（-fsanitize と合わせて確認）
  for (int k = 0; k < 200000; k++) {
    std::vector<uint8_t> v(rng() % 60);
    for (auto& b : v) b = uint8_t(rng());
    if (v.size() > 3 && k % 2) { v[0] = 3; v[1] = uint8_t(v.size() - 2); }
    urlFromTag(v.data(), v.size()); tagBytesNeeded(v.data(), v.size());
  }
}

struct MemStorage : Storage {
  std::map<std::string, std::string> f; bool full = false;
  std::vector<std::string> list() override { std::vector<std::string> v; for (auto& p : f) v.push_back(p.first); return v; }
  bool read(const std::string& n, std::string& d) override { auto i = f.find(n); if (i == f.end()) return false; d = i->second; return true; }
  bool write(const std::string& n, const std::string& d) override { if (full) return false; f[n] = d; return true; }
  void remove(const std::string& n) override { f.erase(n); }
};
static FillEvent ev(const std::string& id, int ml = 300) {
  FillEvent e; e.id = id; e.bottleId = ID1; e.ml = ml; e.atMs = 1798599845678; e.bootId = "boot"; e.uptimeMs = 5; return e;
}

static void testQueue() {
  printf("送信待ちの保存\n");
  MemStorage s;
  { FillQueue q(s); q.load(); for (int i = 0; i < 20; i++) CHECK(q.push(ev("e" + std::to_string(i)))); }
  FillQueue q(s); q.load();  // 電源を入れ直した
  CHECK(q.size() == 20);
  FillEvent e;
  CHECK(q.front(e) && e.id == "e0" && e.atMs == 1798599845678 && e.ml == 300 && e.uptimeMs == 5);
  q.popFront(); CHECK(q.front(e) && e.id == "e1");
  e.rejects = 3; q.updateFront(e);
  s.f["q00000003"] = "{こわれた";  // e2
  { FillQueue r(s); r.load(); CHECK(r.front(e) && e.id == "e1" && e.rejects == 3); r.discardFront(); CHECK(r.front(e) && e.id == "e3"); }
  CHECK(s.f.count("x00000002") && s.f.count("x00000003"));  // 捨てずに残す
  { FillQueue r(s); r.load(); size_t before = r.size(); CHECK(r.requeueDiscarded() == 1 && r.size() == before + 1);  // 設定を直したあとで戻せる（壊れた分は戻さない）
    while (r.size() > 1) r.popFront();
    CHECK(r.front(e) && e.id == "e1" && e.rejects == 0 && !s.f.count("x00000002")); }
  { MemStorage m; FillQueue a(m, 2); a.load(); CHECK(a.push(ev("a")) && a.push(ev("b")) && !a.push(ev("c"))); m.full = true; a.popFront(); CHECK(!a.push(ev("d")) && a.size() == 1); }
  { MemStorage m; m.write("x00000009", "{}"); m.write("junk", ""); FillQueue a(m); a.load(); CHECK(a.push(ev("a")) && m.f.count("q0000000a")); }
}

struct FakeHttp : HttpClient {
  struct Call { std::string url, bearer, body; };
  std::vector<Call> calls;
  std::function<HttpResponse(const Call&)> on;
  HttpResponse post(const std::string& u, const std::string& b, const std::string& j) override { calls.push_back({u, b, j}); return on(calls.back()); }
};
static bool has(const std::string& s, const char* t) { return s.find(t) != std::string::npos; }

static void testUploader() {
  printf("送信と再送\n");
  UploaderConfig c; c.projectId = "p"; c.apiKey = "k"; c.email = "d@example.com"; c.password = "pw"; c.stationId = "demo-a";
  const std::string missing = R"([{"missing":"a"},{"missing":"b"},{"missing":"c"},{"missing":"d"}])";
  HttpResponse read{200, missing}, commit{200, "{}"}, login{200, R"({"idToken":"T1","expiresIn":"3600"})"};
  FakeHttp h;
  h.on = [&](const FakeHttp::Call& x) { return has(x.url, "signIn") ? login : has(x.url, ":batchGet") ? read : commit; };
  Uploader u(h, c);
  CHECK(u.send(ev("e1"), 0) == SendResult::Sent && u.lastPoints() == 10 && h.calls.size() == 3 && h.calls[2].bearer == "T1");
  CHECK(u.send(ev("e2"), 1000) == SendResult::Sent && h.calls.size() == 5);     // ログインは使い回す
  CHECK(u.send(ev("e3"), 3400 * 1000) == SendResult::Sent && h.calls.size() == 8);  // 期限の前に取り直す
  commit = {0, ""}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Retry);
  commit = {503, ""}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Retry);
  commit = {429, ""}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Retry);  // 無料枠を使い切ったとき
  commit = {409, R"({"error":{"status":"ALREADY_EXISTS"}})"}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Retry);
  commit = {400, R"({"error":{"status":"FAILED_PRECONDITION"}})"}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Retry);
  commit = {403, R"({"error":{"status":"PERMISSION_DENIED"}})"}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Rejected);
  commit = {401, ""}; CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Retry);
  size_t before = h.calls.size(); commit = {200, "{}"};
  CHECK(u.send(ev("e4"), 3400 * 1000) == SendResult::Sent && h.calls.size() == before + 3);  // 401のあとはログインし直す
  read = {200, R"([{"found":{"name":"x/fills/e5","fields":{"points":{"integerValue":"10"}}}},{"missing":"b"},{"missing":"c"},{"missing":"d"}])"};
  before = h.calls.size();
  CHECK(u.send(ev("e5"), 3400 * 1000) == SendResult::Sent && h.calls.size() == before + 1);  // 届いていたら書かない
  for (const char* bad : {"", "{}", "[]", "[{\"missing\":\"a\"}]", "<html>login</html>"}) {  // 学内Wi-Fiの認証画面など
    read = {200, bad}; before = h.calls.size();
    CHECK(u.send(ev("e6"), 3400 * 1000) == SendResult::Retry && h.calls.size() == before + 1);
  }
  Uploader v(h, c); login = {400, ""}; CHECK(v.send(ev("e7"), 0) == SendResult::Retry);
}

int main(int argc, char** argv) {
  testDetector();
  testPoints(argc > 1 ? argv[1] : "../shared");
  testTime(); testTag(); testQueue(); testUploader();
  printf("%d件中 %d件失敗\n", checks, failures);
  return failures != 0;
}
