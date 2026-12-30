#include "tag.h"

#include <cstring>

namespace cmb {
namespace {

// NDEFメッセージ（TLVの種類 0x03）を探す
bool findNdef(const uint8_t* p, size_t n, size_t& start, size_t& len) {
  size_t i = 0;
  while (i < n) {
    uint8_t t = p[i++];
    if (t == 0x00) continue;            // 詰め物
    if (t == 0xFE || i >= n) return false;  // 終わり
    size_t l = p[i++];
    if (l == 0xFF) {
      if (i + 2 > n) return false;
      l = size_t(p[i]) << 8 | p[i + 1];
      i += 2;
    }
    if (t == 0x03) {
      start = i;
      len = l;
      return true;
    }
    i += l;
  }
  return false;
}

}  // namespace

bool isBottleId(const std::string& s) {
  if (s.size() != 16) return false;
  for (char ch : s)
    if (!ch || !strchr("0123456789abcdefghjkmnpqrstvwxyz", ch)) return false;
  return true;
}

std::string bottleIdFromUrl(const std::string& url) {
  for (size_t i = 0; (i = url.find("b=", i)) != std::string::npos; i += 2) {
    if (i == 0 || (url[i - 1] != '?' && url[i - 1] != '&' && url[i - 1] != '#')) continue;
    size_t e = url.find_first_of("&#", i);
    std::string id = url.substr(i + 2, e == std::string::npos ? e : e - i - 2);
    return isBottleId(id) ? id : "";
  }
  return "";
}

size_t tagBytesNeeded(const uint8_t* data, size_t len) {
  size_t s, l;
  return findNdef(data, len, s, l) ? s + l : 0;
}

std::string urlFromTag(const uint8_t* data, size_t n) {
  size_t i, l;
  if (!findNdef(data, n, i, l) || i + l > n) return "";
  size_t end = i + l;
  while (i + 3 <= end) {
    uint8_t h = data[i++];
    size_t typeLen = data[i++], payload;
    if (h & 0x10) {  // 短い形式
      payload = data[i++];
    } else {
      if (i + 4 > end) return "";
      payload = size_t(data[i]) << 24 | size_t(data[i + 1]) << 16 | size_t(data[i + 2]) << 8 | data[i + 3];
      i += 4;
    }
    size_t idLen = 0;
    if (h & 0x08) {
      if (i >= end) return "";
      idLen = data[i++];
    }
    if (typeLen + idLen > end - i || payload > end - i - typeLen - idLen) return "";
    bool isUri = (h & 0x07) == 1 && typeLen == 1 && data[i] == 'U';
    i += typeLen + idLen;
    if (isUri && payload >= 1) {
      static const char* const kPrefix[] = {"", "http://www.", "https://www.", "http://", "https://"};
      uint8_t c = data[i];
      if (c > 4) return "";
      return kPrefix[c] + std::string(reinterpret_cast<const char*>(data + i + 1), payload - 1);
    }
    i += payload;
    if (h & 0x40) break;  // 最後のレコード
  }
  return "";
}

}  // namespace cmb
