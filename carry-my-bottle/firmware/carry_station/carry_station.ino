// 給水ポイントの置き台（ESP32-DevKitC-32E + PN532 + HX711 + ロードセル5kg）
//
// 役割の分担
//   sensorTask … HX711から重さを読み続ける
//   loop       … 給水の判定（src/core）、NFCシールの読み取り、シリアルコマンド
//   netTask    … Wi-Fi、時計合わせ、Firestoreへの送信と再送
//
// 実機での動作は未確認。判定と送信内容の部分（src/core）はPCでテスト済み。
#include <Adafruit_PN532.h>
#include <Arduino.h>
#include <HTTPClient.h>
#include <HX711.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <SPI.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_timer.h>
#include <sys/time.h>

#if __has_include("config.h")
#include "config.h"
#else
#error "config.example.h を config.h という名前でコピーして、設定を書き込んでください"
#endif
#include "src/core/fill_detector.h"
#include "src/core/fill_queue.h"
#include "google_roots.h"
#include "src/core/tag.h"
#include "src/core/uploader.h"

// ---- 配線（docs/build-guide.md の表と同じ） ----
constexpr int PIN_PN532_SCK = 18, PIN_PN532_MISO = 19, PIN_PN532_MOSI = 23, PIN_PN532_SS = 5;
constexpr int PIN_HX711_DT = 32, PIN_HX711_SCK = 33;
constexpr int PIN_LED = 25;

constexpr int kMaxRejects = 50;  // 拒否がこの回数続いたら、送信待ちから外して後ろを通す（記録は残す）

static int64_t uptimeMs() { return esp_timer_get_time() / 1000; }
static int64_t epochMs() {  // 時計が合っていなければ 0
  timeval tv;
  gettimeofday(&tv, nullptr);
  return tv.tv_sec > 1700000000 ? int64_t(tv.tv_sec) * 1000 + tv.tv_usec / 1000 : 0;
}
static std::string randomId(int n) {
  static const char k[] = "0123456789abcdefghijklmnopqrstuv";
  std::string s;
  while (n--) s += k[esp_random() & 31];
  return s;
}

// ---- LED：シールを読めた=点灯、記録した=ゆっくり3回、記録できない=速く点滅 ----
static struct {
  int blinks = 0, period = 0;
  int64_t since = 0;
  void play(int n, int ms) { blinks = n; period = ms; since = uptimeMs(); }
  void update(bool idle) {
    bool on = idle;
    if (blinks) {
      int64_t k = (uptimeMs() - since) / period;
      if (k >= blinks * 2) blinks = 0;
      else on = k % 2 == 0;
    }
    digitalWrite(PIN_LED, on);
  }
} led;

// ---- 送信待ちの保存先 ----
class FlashStorage : public cmb::Storage {
 public:
  std::vector<std::string> list() override {
    std::vector<std::string> v;
    File dir = LittleFS.open("/q");
    for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
      std::string n = f.name();
      v.push_back(n.substr(n.rfind('/') + 1));
    }
    return v;
  }
  bool read(const std::string& n, std::string& d) override {
    File f = LittleFS.open(path(n), "r");
    if (!f) return false;
    d.resize(f.size());
    return f.read(reinterpret_cast<uint8_t*>(&d[0]), d.size()) == d.size();
  }
  bool write(const std::string& n, const std::string& d) override {
    // 別名で書いてから名前を変える。途中で電源が切れても、前の内容か新しい内容のどちらかが残る
    File f = LittleFS.open("/q/tmp", "w");
    if (!f) return false;
    bool ok = f.write(reinterpret_cast<const uint8_t*>(d.data()), d.size()) == d.size();
    f.close();
    return ok && LittleFS.rename("/q/tmp", path(n));
  }
  void remove(const std::string& n) override { LittleFS.remove(path(n)); }

 private:
  static String path(const std::string& n) { return String("/q/") + n.c_str(); }
};

static FlashStorage storage;
static cmb::FillQueue fills(storage);
static SemaphoreHandle_t fillsLock;
struct Lock {
  Lock() { xSemaphoreTake(fillsLock, portMAX_DELAY); }
  ~Lock() { xSemaphoreGive(fillsLock); }
};
static std::string bootId;

// ---- 重さ ----
struct Sample { int64_t ms; int32_t raw; };
static QueueHandle_t samples;
static HX711 hx;
static Preferences prefs;
static float countsPerGram = 0;  // 0 = 未校正
static int32_t lastRaw = 0, zeroRaw = 0;
static int64_t lastSampleMs = 0;

static void sensorTask(void*) {
  for (;;) {
    if (hx.is_ready()) {
      Sample s{uptimeMs(), int32_t(hx.read())};
      xQueueSend(samples, &s, 0);
    }
    vTaskDelay(pdMS_TO_TICKS(4));
  }
}

// ---- NFC ----
static Adafruit_PN532 nfc(PIN_PN532_SS, &SPI);
static bool nfcReady = false;

static void startNfc() {
  nfc.begin();
  nfcReady = nfc.getFirmwareVersion() != 0;
  if (nfcReady) nfc.SAMConfig();
  else Serial.println("[nfc] PN532が見つかりません。配線とSPIモードのスイッチを確認してください");
}

static std::string readTagUrl() {
  static uint8_t uid[256];  // ライブラリは長さを確かめずに書き込むので、最大の255バイト分を用意しておく
  uint8_t uidLen = 0;
  if (!nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &uidLen, 80) || uidLen != 7) return "";
  std::vector<uint8_t> d;
  size_t need = 16;
  for (uint8_t page = 4; d.size() < need && page < 40; page++) {
    uint8_t b[4];
    if (!nfc.ntag2xx_ReadPage(page, b)) return "";
    d.insert(d.end(), b, b + 4);
    if (d.size() == 16) need = cmb::tagBytesNeeded(d.data(), d.size());
  }
  return cmb::urlFromTag(d.data(), d.size());
}

// ---- 通信 ----
class SecureHttp : public cmb::HttpClient {
 public:
  void begin() {
    tls_.setCACert(kGoogleRoots);
    tls_.setHandshakeTimeout(15);  // 単位は秒
  }
  cmb::HttpResponse post(const std::string& url, const std::string& bearer, const std::string& json) override {
    HTTPClient h;
    h.setTimeout(15000);
    if (!h.begin(tls_, url.c_str())) return {};
    h.addHeader("Content-Type", "application/json");
    if (!bearer.empty()) h.addHeader("Authorization", ("Bearer " + bearer).c_str());
    int code = h.POST(reinterpret_cast<uint8_t*>(const_cast<char*>(json.data())), json.size());
    cmb::HttpResponse r;
    if (code > 0) {
      r.status = code;
      r.body = h.getString().c_str();
    }
    h.end();
    return r;
  }
  // 学内ネットワークがNTPを通さない場合に、GoogleのHTTPS応答の時刻で時計を合わせる
  bool setClockFromServer() {
    HTTPClient h;
    const char* want[] = {"Date"};
    h.setTimeout(15000);
    if (!h.begin(tls_, "https://firestore.googleapis.com/")) return false;
    h.collectHeaders(want, 1);
    int64_t ms = 0;
    bool ok = h.GET() > 0 && cmb::parseHttpDate(h.header("Date").c_str(), ms);
    h.end();
    if (ok) {
      timeval tv{time_t(ms / 1000), 0};
      settimeofday(&tv, nullptr);
    }
    return ok;
  }

 private:
  WiFiClientSecure tls_;
};

static void netTask(void*) {
  static SecureHttp http;
  http.begin();
  cmb::UploaderConfig c;
  c.projectId = FIREBASE_PROJECT_ID;
  c.apiKey = FIREBASE_API_KEY;
  c.email = DEVICE_EMAIL;
  c.password = DEVICE_PASSWORD;
  c.stationId = STATION_ID;
  static cmb::Uploader up(http, c);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, "ntp.nict.jp", "time.google.com");
  int64_t wifiTryMs = uptimeMs(), clockTryMs = uptimeMs() + 20000, nextSendMs = 0;
  int failures = 0;

  for (;;) {
    vTaskDelay(pdMS_TO_TICKS(200));
    int64_t now = uptimeMs();
    if (WiFi.status() != WL_CONNECTED) {
      if (now - wifiTryMs > 30000) {
        wifiTryMs = now;
        WiFi.disconnect();
        WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
      }
      continue;
    }
    wifiTryMs = now;
    if (!epochMs()) {
      if (now > clockTryMs) {
        clockTryMs = now + 60000;
        Serial.println(http.setClockFromServer() ? "[time] サーバーの時刻で合わせました" : "[time] 時計を合わせられません");
      }
      continue;
    }
    if (now < nextSendMs) continue;

    cmb::FillEvent e;
    {
      Lock l;
      if (!fills.front(e)) continue;
      if (!e.atMs) {
        cmb::resolveTime(e, bootId, uptimeMs(), epochMs());
        fills.updateFront(e);  // 再送しても同じ時刻になるように保存する
      }
    }
    cmb::SendResult r = up.send(e, now);  // 通信中はロックしない（給水の記録を止めないため）
    Lock l;
    if (r == cmb::SendResult::Sent) {
      Serial.printf("[net] 送信しました %d mL / %d pt（残り%u件）\n", e.ml, up.lastPoints(), unsigned(fills.size() - 1));
      fills.popFront();
      failures = 0;
      continue;
    }
    Serial.printf("[net] 送信できません: %s\n", up.lastError().c_str());
    if (r == cmb::SendResult::Rejected && ++e.rejects >= kMaxRejects) {
      Serial.println("[net] 拒否が続くため送信待ちから外しました。設定を直したら r で戻せます");
      fills.discardFront();
      failures = 0;
      continue;
    }
    if (r == cmb::SendResult::Rejected) fills.updateFront(e);
    nextSendMs = uptimeMs() + cmb::backoffMs(++failures);
  }
}

// ---- 給水の判定 ----
static cmb::FillDetector detector;

static void onFill(const cmb::FillResult& r) {
  if (r.outcome != cmb::Outcome::Filled) {
    const char* why = r.outcome == cmb::Outcome::NoTag ? "シールを読めなかった"
                    : r.outcome == cmb::Outcome::TooLarge ? "量が多すぎる" : "量が少ない・短い";
    Serial.printf("[fill] 記録しません（%s） %d mL\n", why, r.ml);
    if (r.outcome == cmb::Outcome::NoTag) led.play(8, 80);
    return;
  }
  cmb::FillEvent e;
  e.id = randomId(20);
  e.bottleId = r.bottleId;
  e.ml = r.ml;
  e.uptimeMs = r.endMs;
  e.bootId = bootId;
  if (int64_t now = epochMs()) e.atMs = now - (uptimeMs() - r.endMs);
  bool ok;
  {
    Lock l;
    ok = fills.push(e);
  }
  Serial.printf("[fill] %d mL %s\n", r.ml, ok ? "保存しました" : "保存できません（容量不足）");
  led.play(ok ? 3 : 8, ok ? 250 : 80);
}

// ---- シリアルコマンド（校正と確認用） ----
static bool showWeight = false;

static void command(String s) {
  s.trim();
  if (!s.length()) return;
  char k = s[0];
  float v = s.substring(1).toFloat();
  if (k == 'z') {
    zeroRaw = lastRaw;
    Serial.println("空の状態を覚えました。重さのわかる物を載せて、c 1000 のようにグラム数を入れてください");
  } else if (k == 'c' && v > 0) {
    float f = (lastRaw - zeroRaw) / v;
    if (fabsf(f) < 1) {
      Serial.println("重さが変わっていません。z のあとに載せましたか？");
      return;
    }
    prefs.putFloat("cpg", f);
    Serial.printf("校正しました（%.2f カウント/g）。載せた物を下ろしてください。再起動します\n", f);
    delay(3000);
    ESP.restart();
  } else if (k == 'w') {
    showWeight = !showWeight;
  } else if (k == 'n') {
    std::string u = nfcReady ? readTagUrl() : "";
    Serial.printf("シールのURL: %s\n", u.empty() ? "読めません" : u.c_str());
  } else if (k == 'r') {
    Lock l;
    Serial.printf("%d件を送信待ちに戻しました\n", fills.requeueDiscarded());
  } else if (k == 's') {
    Lock l;
    Serial.printf("給水機ID %s / 校正 %.2f / 重さ %.1f g / NFC %s / Wi-Fi %s %d dBm / MAC %s / 時計 %s / 送信待ち %u件 / 空きメモリ %u\n",
                  STATION_ID, countsPerGram, detector.weight(), nfcReady ? "OK" : "NG",
                  WiFi.status() == WL_CONNECTED ? "OK" : "NG", int(WiFi.RSSI()), WiFi.macAddress().c_str(),
                  epochMs() ? cmb::toRfc3339(epochMs()).c_str() : "未設定", unsigned(fills.size()), unsigned(ESP.getFreeHeap()));
  } else {
    Serial.println("s 状態 / w 重さの表示 / n シールを読む / z 空を覚える / c 1000 校正 / r 外した記録を戻す");
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED, OUTPUT);
  bootId = randomId(8);
  samples = xQueueCreate(100, sizeof(Sample));
  fillsLock = xSemaphoreCreateMutex();
  if (!LittleFS.begin(true)) Serial.println("[flash] 保存領域を使えません");
  if (!LittleFS.exists("/q")) LittleFS.mkdir("/q");
  fills.load();
  prefs.begin("cmb");
  countsPerGram = prefs.getFloat("cpg", 0);

  hx.begin(PIN_HX711_DT, PIN_HX711_SCK);
  SPI.begin(PIN_PN532_SCK, PIN_PN532_MISO, PIN_PN532_MOSI, PIN_PN532_SS);
  startNfc();
  xTaskCreatePinnedToCore(sensorTask, "sensor", 4096, nullptr, 3, nullptr, 1);
  xTaskCreatePinnedToCore(netTask, "net", 16384, nullptr, 1, nullptr, 0);
  if (countsPerGram == 0) Serial.println("[scale] 未校正です。z → c 1000 の順に校正してください（それまで記録しません）");
  command("s");
}

void loop() {
  Sample s;
  while (xQueueReceive(samples, &s, 0)) {
    lastRaw = s.raw;
    lastSampleMs = s.ms;
    if (countsPerGram == 0) continue;
    detector.addSample(s.ms, s.raw / countsPerGram);
    cmb::FillResult r;
    while (detector.take(r)) onFill(r);
  }

  int64_t now = uptimeMs();
  static int64_t nfcMs = 0, printMs = 0, warnMs = 0;
  if (!nfcReady && now - nfcMs > 10000) {
    nfcMs = now;
    startNfc();
  } else if (nfcReady && detector.occupied() && detector.bottleId().empty() && now - nfcMs > 200) {
    nfcMs = now;
    detector.setBottle(cmb::bottleIdFromUrl(readTagUrl()));
    static int misses = 0;  // 読めない状態が続いたら、PN532が止まった場合に備えて初期化し直す
    misses = detector.bottleId().empty() ? misses + 1 : 0;
    if (misses >= 50) {
      misses = 0;
      nfcReady = false;
    }
  }
  if (now - lastSampleMs > 5000 && now - warnMs > 10000) {
    warnMs = now;
    Serial.println("[scale] HX711から値が来ません。配線を確認してください");
  }
  if (showWeight && now - printMs > 500) {
    printMs = now;
    Serial.printf("%.1f g（生の値 %ld）\n", detector.weight(), long(lastRaw));
  }

  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      command(line);
      line = "";
    } else if (line.length() < 40) {
      line += c;
    }
  }
  led.update(detector.occupied() && !detector.bottleId().empty());
  delay(5);
}
