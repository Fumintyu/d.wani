// Firestoreへの送信。HTTP通信そのものは HttpClient として外から渡す（PCでもテストできる）。
#pragma once
#include <cstdint>
#include <string>

#include "fill_queue.h"
#include "points.h"

namespace cmb {

struct HttpResponse {
  int status = 0;  // 0 = つながらなかった
  std::string body;
};

class HttpClient {
 public:
  virtual ~HttpClient() = default;
  virtual HttpResponse post(const std::string& url, const std::string& bearer, const std::string& json) = 0;
};

struct UploaderConfig {
  std::string projectId, apiKey, email, password, stationId;
  std::string authBase = "https://identitytoolkit.googleapis.com";
  std::string dbBase = "https://firestore.googleapis.com";
};

enum class SendResult {
  Sent,      // 登録できた（前回の送信で登録済みだった場合も含む）
  Retry,     // 通信エラーなど。記録は残して、あとで再送する
  Rejected,  // サーバーが内容を拒否した。設定ミスのほか、別の置き台と同時に書いたときも
             // こうなることがある（読み直せば通る）。すぐには捨てず、間をあけて再送する
};

class Uploader {
 public:
  Uploader(HttpClient& http, UploaderConfig c) : http_(http), c_(c) {}
  // nowMs は起動からのミリ秒（ログインの期限を見るため）。e.atMs は確定済みであること
  SendResult send(const FillEvent& e, int64_t nowMs);
  int lastPoints() const { return lastPoints_; }
  const std::string& lastError() const { return lastError_; }

 private:
  bool login(int64_t nowMs);
  HttpClient& http_;
  UploaderConfig c_;
  std::string token_;
  int64_t tokenUntil_ = 0;
  int lastPoints_ = 0;
  std::string lastError_;
};

// 時計が合う前に保存した記録の時刻を決める。
// 同じ起動中なら逆算できる。再起動をはさんでいたら今の時刻で代用し、timeApprox を立てる
void resolveTime(FillEvent& e, const std::string& bootId, int64_t uptimeMs, int64_t nowEpochMs);

// 再送までの待ち時間：5秒から始めて倍にし、最大10分
int64_t backoffMs(int failures);

}  // namespace cmb
