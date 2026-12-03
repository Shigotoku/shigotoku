# MCP_REAL_CONNECTION_REPORT

状態: **実 Drive 試験を 2026-12-03 に実施。実行できた項目はすべて PASS。** 手動確認が必要な項目(実トークン失効・実 ChatGPT/Cursor・実 Cursor CLI)は未実施。ADC は admin@shigotoku.com の impersonation(検証専用)。

## 1. 方針
新しい MCP サーバーは作らず、既存の OS 本体(createOsApp、OAuth 2.1、5 ツール)をそのまま起動し、保存先だけを実 Drive(検証フォルダ)にする。直接 Drive API の試験(DRIVE_REAL_CONNECTION_REPORT.md)とは層を分けて報告する。

## 2. 実装済み
- 
pm run live:mcp: OAuth(登録・PKCE・同意・トークン)→ MCP クライアント(SDK)で ChatGPT 役が 01_ChatGPT に保存 → Cursor 役が検索・読取 → 02_Cursor に成果物保存 → 更新 → 古い版は改訂版 → 範囲外/管理対象外の拒否。
- 
pm run live:mcp:serve: ローカル常駐。実 Cursor を手動接続するための起動(ログイン URL と MCP URL を表示)。

## 3. 試験項目と状況
| ID | 項目 | 実 Drive | DRYRUN |
|---|---|---|---|
| C0/C0b | OAuth 接続、無トークンは 401、危険なツールなし | PASS | (疑似 Drive も PASS) |
| C1/C2 | ChatGPT 役の保存、冪等 | PASS | (疑似 Drive も PASS) |
| C3 | Cursor 役の検索・読取 | PASS | (疑似 Drive も PASS) |
| C4-C6 | 成果物保存・更新・競合時の改訂版 | PASS | (疑似 Drive も PASS) |
| C7/C8 | 範囲外・管理対象外の拒否 | PASS | (疑似 Drive も PASS) |
| C9 | 実 ChatGPT / 実 Cursor からの接続 | 未実施(ユーザー操作が必要) | - |

## 4. 注意
- ローカルのリポジトリ・ユーザーはメモリ上(Firestore 未構築)。ログインは検証専用の dev login。
- 実 ChatGPT はインターネットから到達できる HTTPS の URL が必要なため、ローカル常駐では接続できない(本番ドメインまたはトンネルが必要。トンネルは別途承認)。実 Cursor は localhost の MCP に接続可能。


## 5. 実 Cursor から localhost の MCP への接続(未実施 — ユーザー操作が必要)
- サーバー起動(検証専用・実 Drive・dev login): `npm run live:mcp:serve` → `http://localhost:8787/mcp`。起動確認は済み(起動ログ確認後、停止済み。常時起動はしない)。
- 手順: (1) 起動する (2) ブラウザで `http://localhost:8787/dev/login?user=u1` を開く (3) Cursor の MCP 設定に `{"mcpServers":{"shigotoku-os-verify":{"url":"http://localhost:8787/mcp"}}}` を追加 (4) 認可画面で許可 (5) Cursor から search_documents / save_document(folder_id=02_Cursor) / read_document / update_document を実行。
- 未実施の理由: Cursor 自身の MCP 設定変更と OAuth 同意はユーザー環境の操作であり、本セッションからは行っていない。

## 6. 実 Cursor からの接続試験(2026-12-04 実施・全 PASS)

実際の Cursor アプリを MCP クライアントとして、`live:mcp:serve` の検証サーバー(実 Drive・dev login)へ接続した。SDK による疑似クライアント(§2)とは別の試験。

- 注意(落とし穴): Cursor は OAuth の戻り先受け取りにポート 8787 を使うため、MCP サーバーを 8787 で起動すると同意画面の POST が Cursor 側に届き `Not found.` になる。**`PORT=8788` で起動**し、Cursor 設定は `{"mcpServers":{"shigotoku-os-verify":{"url":"http://localhost:8788/mcp"}}}`(ユーザー設定 `~/.cursor/mcp.json`、Git 管理外)。
- 手順: ブラウザで `http://localhost:8788/dev/login?user=u1` → Cursor から認証開始 → 同意画面で許可。

| 項目 | 結果 |
|---|---|
| OAuth 認証(同意→トークン) | PASS |
| ツール一覧(6 ツール) | PASS |
| search_documents | PASS |
| read_document(既存テストファイル) | PASS |
| save_document(02_Cursor) | PASS |
| get_document_info | PASS |
| update_document(最新版) | PASS |
| 古い版からの更新 → 改訂版作成(元は無変更) | PASS |
| 範囲外(共有ドライブ直下)の読取 | NOT_FOUND で拒否(PASS) |
| 管理対象外ファイルの更新 | FORBIDDEN で拒否(PASS) |

- 結果の要約を 04_TestResults に保存済み(`RealCursor_MCP_Result_20261204.md`)。
- 未実施: 実 ChatGPT 接続(外部から到達できる HTTPS が必要。トンネルは別途承認)。