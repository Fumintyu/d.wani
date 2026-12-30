#!/usr/bin/env bash
# 判定部分のテスト。必要なもの：g++ と git（初回だけArduinoJsonを取ってくる）
#   bash firmware/test/run.sh
# 取得済みのArduinoJsonを使うときは ARDUINOJSON=/path/to/ArduinoJson/src を付ける。
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
if [ -z "${ARDUINOJSON:-}" ]; then
  [ -d build/ArduinoJson ] || git clone -q --depth 1 -b v7.4.2 https://github.com/bblanchon/ArduinoJson build/ArduinoJson
  ARDUINOJSON=build/ArduinoJson/src
fi
FLAGS="-std=c++17 -Wall -Wextra -I carry_station/src/core -isystem $ARDUINOJSON carry_station/src/core/*.cpp"
g++ -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined $FLAGS test/test_core/test_main.cpp -o build/test_core &
g++ -O1 $FLAGS test/e2e/send.cpp -o build/send &
wait %1; wait %2
./build/test_core ../shared
