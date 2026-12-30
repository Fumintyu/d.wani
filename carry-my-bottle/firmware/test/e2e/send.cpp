// 実機と同じ送信コード（carry_station/src/core）を、PCからFirestoreエミュレータに向けて動かす。
// 使い方：send <給水機ID> <メール> <記録ID> <ボトルID> <mL> <時刻(ミリ秒)>
// 通信は curl コマンドで行う。firebase/tests/e2e.test.mjs から呼ばれる。
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>

#include "uploader.h"

struct CurlHttp : cmb::HttpClient {
  cmb::HttpResponse post(const std::string& url, const std::string& bearer, const std::string& json) override {
    std::string base = std::string(getenv("TMP_BASE")), in = base + ".in", out = base + ".out";
    std::ofstream(in) << json;
    std::string auth = bearer.empty() ? "" : " -H 'Authorization: Bearer " + bearer + "'";
    std::string cmd = "curl -s --noproxy '*' -o " + out + " -w '%{http_code}' -H 'Content-Type: application/json'" + auth +
                      " --data-binary @" + in + " '" + url + "'";
    FILE* p = popen(cmd.c_str(), "r");
    char b[16] = {0};
    if (!fgets(b, sizeof b, p)) b[0] = 0;
    pclose(p);
    // LOSE_REPLY：書き込みは届いたのに、応答だけ失われた場合のまね
    if (getenv("LOSE_REPLY") && url.find(":commit") != std::string::npos) return {0, ""};
    std::stringstream ss;
    ss << std::ifstream(out).rdbuf();
    return {atoi(b), ss.str()};
  }
};

int main(int, char** a) {
  cmb::UploaderConfig c;
  c.projectId = "demo-carry-my-bottle";
  c.apiKey = "fake";
  c.stationId = a[1];
  c.email = a[2];
  c.password = "password";
  c.authBase = "http://127.0.0.1:9099/identitytoolkit.googleapis.com";
  c.dbBase = "http://127.0.0.1:8080";
  CurlHttp h;
  cmb::Uploader u(h, c);
  cmb::FillEvent e;
  e.id = a[3];
  e.bottleId = a[4];
  e.ml = atoi(a[5]);
  e.atMs = atoll(a[6]);
  const char* names[] = {"sent", "retry", "rejected"};
  cmb::SendResult r = u.send(e, 0);
  std::cout << names[int(r)] << " " << u.lastPoints() << " " << u.lastError() << "\n";
}
