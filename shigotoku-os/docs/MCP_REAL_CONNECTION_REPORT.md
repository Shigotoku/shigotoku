# MCP_REAL_CONNECTION_REPORT

状態: **実 Drive 試験は未実施**(認証待ち)。下記「実施済み」はモック/DRYRUN(疑似 Drive)での確認であり、実 Drive の結果ではない。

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
| C0/C0b | OAuth 接続、無トークンは 401、危険なツールなし | 未実施 | PASS |
| C1/C2 | ChatGPT 役の保存、冪等 | 未実施 | PASS |
| C3 | Cursor 役の検索・読取 | 未実施 | PASS |
| C4-C6 | 成果物保存・更新・競合時の改訂版 | 未実施 | PASS |
| C7/C8 | 範囲外・管理対象外の拒否 | 未実施 | PASS |
| C9 | 実 ChatGPT / 実 Cursor からの接続 | 未実施(ユーザー操作が必要) | - |

## 4. 注意
- ローカルのリポジトリ・ユーザーはメモリ上(Firestore 未構築)。ログインは検証専用の dev login。
- 実 ChatGPT はインターネットから到達できる HTTPS の URL が必要なため、ローカル常駐では接続できない(本番ドメインまたはトンネルが必要。トンネルは別途承認)。実 Cursor は localhost の MCP に接続可能。
