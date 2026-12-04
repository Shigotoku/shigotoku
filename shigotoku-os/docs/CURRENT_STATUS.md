# CURRENT_STATUS

最終更新: 2026-12-04(現在の事実のみ。履歴は CHANGELOG.md)

## 現在のフェーズ
Phase 0〜4 のローカル実装と、実 Drive・実 Cursor(MCP・CLI)での検証が完了。**未実施: 実 ChatGPT からの接続、Google ログイン、Firestore/KMS の実環境、一般ユーザー向け画面、本番デプロイ。**

## 実機で確認済み(実環境)
| 項目 | 内容 |
|---|---|
| 実 Drive | 検証用共有ドライブで live:drive 18 / live:mcp 10 / live:bridge 10 すべて PASS(admin@shigotoku.com の ADC + drive-test-runtime の impersonation。検証専用) |
| 実 Cursor → MCP | OAuth 2.1(PKCE・同意画面)で接続し、ツールの全項目 PASS(MCP_REAL_CONNECTION_REPORT §6)。**検証サーバーは PORT=8788**(8787 は Cursor の OAuth 戻りと衝突する)。検証後に停止し mcp.json のエントリは削除済み |
| 実 Cursor CLI(Grok Build `grok` 2.0.9, Windows) | 取得→変更→自己テスト→コミット→REVIEW_REQUIRED、重複防止、STOP、requeue、タイムアウトを確認(AI_BRIDGE_SETUP.md の「実機検証結果」) |

## 模擬(SDK・Mock・エミュレータ)での確認のみ
- MCP の模擬クライアント(MCP SDK)による試験: 失効・リフレッシュ回転と再利用検知・テナント越境・不正 ID・プロンプトインジェクション・レート制限・監査ログに秘密が入らないこと・サーバー再起動後の継続。
- Firestore エミュレータ(Java 21 が必要。`firebase emulators:exec --only firestore --project demo-shigotoku-os "npx vitest run"`): 130 件合格。テナント分離、並行加算、冪等性、OAuth 状態の永続化と原子的な 1 回限り利用。
- 通常実行(エミュレータなし): 122 合格 / 8 スキップ。
- AI Bridge のジョブキューはローカルファイル(FsJobStore)。Firestore のリースは未実装。

## 未実施
- 実 ChatGPT からの接続(外部 HTTPS の公開が必要。承認前は実施しない)。
- Google ログイン(本番)。現在は dev login のみで、`NODE_ENV` / `SHIGOTOKU_ENV` が production だと起動時に拒否される。
- Firestore・KMS・Secret Manager の実環境、Cloud Run、DNS、本番デプロイ。
- 一般ユーザー向け画面(ダッシュボード、接続管理、成果物ライブラリ等)。
- 実 CLI 経由の Drive 保存、WSL での CLI、最大試行 3 回の実 CLI 通し、契約上の無人実行・費用上限の確認(人が確認)。

## GCP の状況
プロジェクト数上限の緩和待ち(請求先アカウント)。`shigotoku-os-prod` の本番リソースは未作成。詳細と依頼は GCP_REMAINING_REQUEST.md、デプロイ手順は DEPLOYMENT.md。

## 既知の本番前課題
1. Firestore の TTL ポリシー(`oauth_*` の `expireAt`)の設定。
2. 機密クライアントの `client_secret` の保存時暗号化。
3. drive.file + Picker で企業共有が成立するか(REQ-DRV-010)の検証。
4. Bridge ジョブキューの Firestore 化。

## 次のアクション
1. 責任者: GCP 上限緩和の確認、本書「未実施」の承認判断(ChatGPT 接続用の公開手段、契約確認)。
2. 開発: 一般ユーザー向け画面(ローカル・モック)、Google ログイン実装(本番手前まで)。