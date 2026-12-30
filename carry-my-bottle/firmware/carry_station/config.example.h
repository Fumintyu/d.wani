// 置き台ごとの設定。
// このファイルを config.h という名前でコピーして、config.h の方に書き込む。
// config.h は .gitignore に入れてあるので、GitHubには上がらない。絶対に上げないこと。
#pragma once

// Wi-Fi（2.4GHzだけ対応。個人の大阪大学IDは入れない）
#define WIFI_SSID "your-ssid"
#define WIFI_PASSWORD "your-password"

// 給水ポイント用のFirebase（ゲーム用とは別のプロジェクト）
#define FIREBASE_PROJECT_ID "your-project-id"
#define FIREBASE_API_KEY "your-web-api-key"

// 置き台1台ごとに作ったアカウント（docs/data-design.md を参照）
#define DEVICE_EMAIL "demo-a@device.example"
#define DEVICE_PASSWORD "long-random-password"

// 給水機ID。Firestoreの devices/{uid}.stationId と同じにする
#define STATION_ID "demo-a"
