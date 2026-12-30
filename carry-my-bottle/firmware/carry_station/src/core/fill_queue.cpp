#include "fill_queue.h"

#include <ArduinoJson.h>

#include <algorithm>
#include <cstdio>

namespace cmb {

std::string toJson(const FillEvent& e) {
  JsonDocument d;
  d["id"] = e.id;
  d["b"] = e.bottleId;
  d["ml"] = e.ml;
  d["at"] = e.atMs;
  d["up"] = e.uptimeMs;
  d["boot"] = e.bootId;
  d["approx"] = e.timeApprox;
  d["rej"] = e.rejects;
  std::string s;
  serializeJson(d, s);
  return s;
}

bool fromJson(const std::string& json, FillEvent& e) {
  JsonDocument d;
  if (deserializeJson(d, json)) return false;
  e.id = d["id"] | "";
  e.bottleId = d["b"] | "";
  e.ml = d["ml"] | 0;
  e.atMs = d["at"] | int64_t(0);
  e.uptimeMs = d["up"] | int64_t(0);
  e.bootId = d["boot"] | "";
  e.timeApprox = d["approx"] | false;
  e.rejects = d["rej"] | 0;
  return !e.id.empty() && !e.bottleId.empty() && e.ml > 0;
}

std::string FillQueue::name(char kind, uint32_t seq) {
  char b[16];
  snprintf(b, sizeof b, "%c%08lx", kind, static_cast<unsigned long>(seq));
  return b;
}

void FillQueue::load() {
  seqs_.clear();
  next_ = 1;
  for (const auto& n : s_.list()) {
    unsigned long seq;
    if (n.size() != 9 || sscanf(n.c_str() + 1, "%8lx", &seq) != 1) continue;
    next_ = std::max(next_, uint32_t(seq) + 1);
    if (n[0] == 'q') seqs_.push_back(uint32_t(seq));
  }
  std::sort(seqs_.begin(), seqs_.end());
}

bool FillQueue::push(const FillEvent& e) {
  if (seqs_.size() >= max_) return false;
  if (!s_.write(name('q', next_), toJson(e))) return false;
  seqs_.push_back(next_++);
  return true;
}

bool FillQueue::front(FillEvent& e) {
  while (!seqs_.empty()) {
    std::string d;
    if (s_.read(name('q', seqs_.front()), d) && fromJson(d, e)) return true;
    discardFront();  // 壊れたファイルは後ろを止めないように外す
  }
  return false;
}

void FillQueue::updateFront(const FillEvent& e) {
  if (!seqs_.empty()) s_.write(name('q', seqs_.front()), toJson(e));
}

void FillQueue::popFront() {
  if (seqs_.empty()) return;
  s_.remove(name('q', seqs_.front()));
  seqs_.erase(seqs_.begin());
}

void FillQueue::discardFront() {
  if (seqs_.empty()) return;
  std::string d;
  if (s_.read(name('q', seqs_.front()), d)) s_.write(name('x', seqs_.front()), d);
  popFront();
}

int FillQueue::requeueDiscarded() {
  int n = 0;
  for (const auto& name : s_.list()) {
    std::string d;
    FillEvent e;
    if (name.size() != 9 || name[0] != 'x' || !s_.read(name, d) || !fromJson(d, e)) continue;
    e.rejects = 0;
    if (!push(e)) break;
    s_.remove(name);
    n++;
  }
  return n;
}

}  // namespace cmb
