# DRIVE_REAL_CONNECTION_REPORT

状態: **実 Drive 試験は未実施**(認証待ち)。下記「実施済み」はモック/DRYRUN(疑似 Drive)での確認であり、実 Drive の結果ではない。

## 1. 実装済み(コード)
- packages/storage/src/google-auth.ts: createDriveAuth({ scopes, impersonateServiceAccount })。ADC + サービスアカウント impersonation、スコープ必須(既定値なし)、秘密鍵不使用、トークンはメモリのみ。
- google.ts: 共有ドライブ対応(supportsAllDrives/includeItemsFromAllDrives)、作成・更新、401 を UNAUTHENTICATED(再試行しない)に区別、429/5xx/通信エラーのみ再試行。
- 設定: config/drive-verification.local.json(gitignore。ID のみ・秘密情報なし)、雛形 config/drive-verification.example.json。
- 試験: 
pm run live:drive(pps/server/src/live/drive-live.ts)。結果は live-results/(gitignore)と 04_TestResults に保存。

## 2. 試験項目と状況
| ID | 項目 | 実 Drive | DRYRUN |
|---|---|---|---|
| A1/A2 | 検証フォルダ・子フォルダ | 未実施 | PASS |
| B1 | 作成済みテストファイル読取 | 未実施 | PASS |
| B2-B5 | 02_Cursor 保存/読取/更新、03_Shared 作成 | 未実施 | PASS |
| B6a-c | 範囲外の拒否 | 未実施 | PASS |
| B7a-c | 削除・共有・移動の不在、不正入力 | 未実施 | PASS |
| B8a-d | 同時更新・認証失効(401)・通信エラー | 未実施 | PASS |
| B8e | 実際のトークン失効・ネットワーク断 | 未実施(手動) | - |

## 3. ブロッカー
この PC の gcloud は meditoku.jp@gmail.com で、drive-test-runtime のトークン発行が拒否された(権限は admin@shigotoku.com にのみ付与)。ADC 未作成。対応は GCP_REMAINING_REQUEST.md の 1 を参照。

## 4. 残存課題(実測前の見込み)
- 新規作成ファイルの全文検索の索引反映遅れ。
- headRevisionId が更新で変わるか(競合検出の前提)。B4 で実測する。
- 別インスタンス間の同時更新は後勝ちになりうる(B8b で観測)。分散ロックが複数インスタンス前に必要。
