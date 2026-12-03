# CHANGELOG

## 2026-12-02
- `shigotoku-os/` を新設。設計レビュー資料 v0.1、README、AGENTS、管理ドキュメント、Cursor ルールの雛形を追加。コード・クラウド設定・既存ファイルの変更なし。

- .github/workflows/deploy.yml の push トリガーに paths-ignore: shigotoku-os/** を追加(責任者承認済み)。
- 設計 v0.2: dev 環境を廃止、費用試算を再計算(固定費ほぼ 0、1 社約 9 円/月)、責任者回答を反映、Drive 暫定参照手段を追加。

- v0.3 案: 暫定手動運用をやめ最初から自社 MCP(MCP v0)を作る案、連携方針、分離可能性の方針を追加(承認待ち)。

- MCP v0 実装(ローカル): packages/storage(範囲固定の読取専用ストレージ、Google/Memory 実装)、apps/server(MCP: search_documents / read_document、Bearer 認証、レート制限、監査ログ)、試験 32 件、os-ci.yml、Dockerfile、セットアップ手順書。HTTP フレームワークは v0 では Hono でなく素の `node:http`(依存最小化)。

## 2026-12-03
- AI Bridge Phase 0(暫定版): packages/bridge(スキーマ・状態遷移・ファイルベースのジョブストア・許可リスト・実行器・ランナー)、apps/agent(bridge CLI)、試験 26 件、AI_BRIDGE_SETUP / TEST_PLAN / IMPLEMENTATION_REPORT を追加。実 Cursor CLI・実 Drive は未検証。既存コード・他製品は無変更。
- 要件定義書 v2.0(docs/REQUIREMENTS.md、正本)、ADR-OS-0009〜0020 本文(docs/adr/)、docs/infrastructure/GCP_REQUEST.md、MCP_OAUTH_REQUEST.md を追加。DECISIONS.md に索引を追記。実環境の確認・設定変更は未実施。

## 2026-12-03(Phase 1 ローカル実装)
- 文書: ROADMAP / SECURITY / DEPLOYMENT / MCP_TOOL_SPEC / TEST_PLAN、proposals/DEPLOY_YML_REVIEW を追加。REQUIREMENTS に REQ-DRV-009/010(ログイン時 Drive 自動接続と drive.file の共有リスク)、REQ-OPS-006(admin 恒常運用)、責任者回答を反映。ADR-0009 / 0012 / 0015 を追記。
- 実装: OAuth 認可サーバー(公式 MCP SDK のハンドラ + 不透明トークン・15 分・ローテーション・盗用検知・即時失効)、MCP に save_document(新規保存のみ・冪等・操作状態)、テナント/ユーザー/接続/保存先/利用量モデル、同意画面、接続解除 API、ScopedStorage(新規作成)、Google Drive の createTextFile(未検証)、ローカル確認用 dev-os。試験 81 件合格(越境・失効・部分失敗を含む)。


## 2026-12-03
- Phase 2: update_document / get_document_info、競合検出と改訂版、承認 API、文書状態、テナント共有フォルダ(REQ-DRV-011)。テスト 94 件。


- 案 B 採用: ワークスペース共有フォルダ登録 API(検証ファイルによる取り違え防止)。テスト 99 件。

- 実 Drive 接続(ADC + impersonation、検証専用)、live 試験スクリプト、AI Bridge 同時取得の二重実行バグ修正、FirestoreRepository(エミュレータ契約テスト付き・未実行)、KeyProvider(Local/CloudKms)。テスト 113 件 + 6 スキップ。

- 2026-12-04: 新PCで再開。実 Drive 試験(live:drive 18/live:mcp 10/live:bridge 10 PASS、各 1 SKIP)を実施し 04_TestResults に保存。コード変更なし(ドキュメントのみ)。

- 2026-12-04: 実 Cursor から MCP 接続試験(全 PASS)。ドキュメントのみ変更。
