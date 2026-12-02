# CHANGELOG

## 2026-12-02
- `shigotoku-os/` を新設。設計レビュー資料 v0.1、README、AGENTS、管理ドキュメント、Cursor ルールの雛形を追加。コード・クラウド設定・既存ファイルの変更なし。

- .github/workflows/deploy.yml の push トリガーに paths-ignore: shigotoku-os/** を追加(責任者承認済み)。
- 設計 v0.2: dev 環境を廃止、費用試算を再計算(固定費ほぼ 0、1 社約 9 円/月)、責任者回答を反映、Drive 暫定参照手段を追加。

- v0.3 案: 暫定手動運用をやめ最初から自社 MCP(MCP v0)を作る案、連携方針、分離可能性の方針を追加(承認待ち)。

- MCP v0 実装(ローカル): packages/storage(範囲固定の読取専用ストレージ、Google/Memory 実装)、apps/server(MCP: search_documents / read_document、Bearer 認証、レート制限、監査ログ)、試験 32 件、os-ci.yml、Dockerfile、セットアップ手順書。HTTP フレームワークは v0 では Hono でなく素の `node:http`(依存最小化)。
