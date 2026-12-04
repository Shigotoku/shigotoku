# AI_BRIDGE_REAL_TEST_REPORT

状態: **実 Drive 試験を 2026-12-03 に実施。実行できた項目はすべて PASS。** 手動確認が必要な項目(実トークン失効・実 ChatGPT/Cursor・実 Cursor CLI)は未実施。ADC は admin@shigotoku.com の impersonation(検証専用)。

## 1. 構成
指示書・成果・レビュー・承認記録は Drive(03_Shared / 02_Cursor / 01_ChatGPT)、ジョブの状態管理(状態遷移・重複防止・承認)は既存のローカルキュー(FsJobStore)、実行は Mock。自動実行(watch)は既定で無効のまま、unOnce を明示的に呼ぶ。

## 2. 今回の発見と修正(実 Drive とは無関係に確認済み)
**同時取得の二重実行を検出して修正した。** 2 つのワーカーが同時に同じジョブを取得すると、30 回中 11 回でエラー、一部で二重実行が発生した(Windows では rename が両方成功する事象を実測)。claimNext を、排他作成(wx)のロックファイル + rename 後の読み書きに変更。修正後は 30 回 × 複数回で二重実行 0。回帰テスト追加(全 100 テスト合格)。

## 3. 試験項目と状況
| ID | 項目 | 実 Drive | DRYRUN |
|---|---|---|---|
| D0 | 自動実行は既定で無効 | PASS | (疑似 Drive も PASS) |
| D1 | 指示書の保存・取得 | PASS | (疑似 Drive も PASS) |
| D2 | ジョブ登録と重複登録防止 | PASS | (疑似 Drive も PASS) |
| D3 | 手動実行と結果の保存 | PASS | (疑似 Drive も PASS) |
| D4 | 重複実行防止 | PASS | (疑似 Drive も PASS) |
| D5 | 修正依頼の保存と再キュー | PASS | (疑似 Drive も PASS) |
| D6/D7 | レビュー OK → 承認待ち → 人間の承認で完了 | PASS | (疑似 Drive も PASS) |
| D8/D9 | 禁止操作・未許可リポジトリ・STOP の拒否 | PASS | (疑似 Drive も PASS) |
| D10 | 実 CLI(Grok Build `grok`)実行 | PASS(2026-12-04。AI_BRIDGE_SETUP.md の実機検証結果) | - |

## 4. 残存課題
- ジョブキューはローカルのファイル。複数 PC・正式運用では Firestore のリースが必要。
- Drive 上の指示書を自動で取り込む処理(ポーリング)は未実装(取り込みは明示実行のみ。初期無効の方針に沿う)。

