// NFCシール（NTAG213など）の中身からボトルIDを取り出す。
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>

namespace cmb {

// ボトルID：数字と小文字（i, l, o, u を除く）の16文字
bool isBottleId(const std::string& s);
// URLの ?b=... からボトルIDを取り出す。なければ空文字
std::string bottleIdFromUrl(const std::string& url);
// シールの4ページ目以降のデータから、最初のURLを取り出す。なければ空文字
std::string urlFromTag(const uint8_t* data, size_t len);
// 先頭4バイト以上を渡すと、URLを読むのに必要なバイト数を返す（NDEFがなければ0）
size_t tagBytesNeeded(const uint8_t* data, size_t len);

}  // namespace cmb
