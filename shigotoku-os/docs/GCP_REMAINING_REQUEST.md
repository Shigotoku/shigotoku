# GCP 残作業依頼書(2026-12-03)

実 Drive 試験を進める中で、ユーザー(管理者)側の操作が必要なもの、および本番化までに必要なものを整理する。Cursor 側では GCP の設定変更・DNS 変更・鍵の作成は行っていない。

## 1. 今すぐ必要(実 Drive 試験の実行に必要)

| # | 依頼 | 理由 | 状態 |
|---|---|---|---|
| 1 | この PC で次を実行し、`admin@shigotoku.com` でログインする: `gcloud auth application-default login --account=admin@shigotoku.com` | 現在の gcloud は `meditoku.jp@gmail.com`(別プロジェクト用)で、`drive-test-runtime` の impersonation 権限がない(トークン発行は拒否された)。ADC も未作成 | 実施済み(2026-12-03、ADC 作成を確認) |
| 2 | (旧)ログイン後の連絡 | 以降の試験(`npm run live:drive` / `live:mcp` / `live:bridge`)を実行するため | 未実施 |

補足: `gcloud auth application-default login` は本人の認証情報をこの PC のユーザーフォルダに保存する(鍵ファイルではない)。試験後に不要なら `gcloud auth application-default revoke` で削除できる。

## 2. 検証用サービスアカウントの権限(確認済みの前提)

- `drive-test-runtime` は共有ドライブ「社内情報 ChatGPT×Cursor」の検証フォルダに共有済み(GCP 側試験で作成・読取・更新が成功済み)。
- 検証コードのスコープは `drive`(フルスコープ)。検証フォルダにしか共有されていないため到達範囲は限られるが、商用では最小化が必要(後述)。
- 要確認: サービスアカウントの共有ドライブ上の権限は「コンテンツ管理者」か「投稿者」か。ファイルの削除を実際に防ぐのは OS 側の設計(削除 API を持たない)であり、Drive 側権限でも防ぐ場合は「投稿者」以下が望ましい(ただし投稿者は他者のファイルを削除できない・ゴミ箱を空にできない等の差がある)。

## 3. 本番化までに必要(承認後に着手)

| # | 項目 | 備考 |
|---|---|---|
| 1 | プロジェクト数上限緩和 | 請求先アカウントの上限待ち(報告済み) |
| 2 | Cloud Run(OS API と MCP を別サービス) | 実行用サービスアカウント `os-api-runtime` / `mcp-runtime`。共通の「ユーザーデータ読取」権限は付与しない |
| 3 | Firestore(東京) | `Repository` インターフェース実装済み(メモリ版)。Firestore 版は次の実装対象。エミュレータで先行可能 |
| 4 | Cloud KMS(東京) | OAuth のリフレッシュトークン等の暗号化に使用。鍵リングの作成とアクセス制御 |
| 5 | Secret Manager | OAuth クライアントシークレット等。コードへの埋め込み禁止 |
| 6 | OAuth 同意画面と OAuth クライアント | 本番はユーザー単位 OAuth。`drive.file` で足りるか(REQ-DRV-010)を先に検証。足りない場合は制限付きスコープの審査(数週間)が必要 |
| 7 | 案 B 本番方式の判断 | 共通サービスアカウント方式は、顧客が自社フォルダへ共有する前提。要件「本番 Drive 認証:ユーザー単位 OAuth」との整理が必要(ADR-OS-0009 に併記。今回の impersonation は検証専用で、商用の共通方式にしない) |
| 8 | ドメイン `os.` / `mcp.` の Cloud Run マッピング | DNS 変更は承認後 |
| 9 | 監査ログ・アラート・予算 | Cloud Logging/Monitoring。Drive API 割当の監視 |

## 4. 禁止事項の遵守状況

秘密鍵の作成: なし / GCP 設定変更: なし / DNS 変更: なし / 本番デプロイ: なし / 既存製品の変更: なし / main への反映: なし(今回の変更はローカル作業ツリーのみ)。


## 5. Firestore エミュレータ試験のための環境(2026-12-03 追記)
`FirestoreRepository` と契約テストは実装済みだが、この PC に Java(JRE 21 以上)と firebase-tools(または gcloud の cloud-firestore-emulator コンポーネント)がなく、エミュレータ試験は未実行(6 件スキップ)。
- 依頼: JRE のインストールと、`gcloud components install cloud-firestore-emulator beta` または `npm i -g firebase-tools` の許可。
- 実行方法(導入後): エミュレータ起動 → `FIRESTORE_EMULATOR_HOST=localhost:8080 npx vitest run apps/server/src/repository.contract.test.ts`
- GCP 側(承認後): Firestore(東京・Native モード)作成、`os-api-runtime` / `mcp-runtime` への最小権限(datastore.user)、複合索引は現状不要(単一フィールド照会のみ)。
- KMS: 鍵リング(東京)・鍵の作成、`os-api-runtime` への `cloudkms.cryptoKeyEncrypterDecrypter`(当該鍵のみ)。作成後に `CloudKmsKeyProvider` へ実クライアントを注入して検証する。


## 6. 2026-12-04 更新
- Java 21 と firebase-tools は導入済みで、Firestore エミュレータ試験は 130 件合格(§5 の依頼は解消)。
- 追加依頼(承認後): Firestore に `oauth_client / oauth_txn / oauth_code / oauth_access / oauth_refresh` の `expireAt` フィールドで TTL ポリシーを設定。複数インスタンスでも接続が切れないようにするため OAuth 状態は Firestore に置く(実装済み)。
- 実 Cursor の MCP 接続・実 CLI 試験は完了。実 ChatGPT 接続には外部 HTTPS(Cloud Run の mcp.shigotoku.com、承認後)が必要。
