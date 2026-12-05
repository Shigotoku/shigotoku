# SHIGOTOKU_MCP_GCP_REQUEST — MCP サーバーの GCP 設定依頼書(2026-12-05 改訂)

対象: ChatGPT 側のインフラ担当者。**Cursor 側は GCP の変更・本番デプロイ・DNS 変更を行っていない。** 共通項目は `infrastructure/GCP_REQUEST.md`、OAuth の詳細は `infrastructure/MCP_OAUTH_REQUEST.md`、デプロイ手順は `DEPLOYMENT.md`。本書は MCP 固有の依頼と、2026-12-04 時点の事実・変更点をまとめる。

## 1. 現在のプロジェクトとリソース(事実)
- 本番の OS 用 MCP は**存在しない**。ローカルで実装・検証済み(実 Cursor からの接続、実 Drive、Firestore エミュレータ)。
- 既存の別系統 MCP: バジットのリモート MCP(`buzzit/api/src/services/mcpRemote.ts`、Cloud Functions 上、API キー方式 + 独自 OAuth、キャラ単位)。OS の MCP とは認証・データが別で、**触らない**。
- `shigotoku-os-prod` は未作成(プロジェクト数上限の緩和待ち)。

## 2. 推奨構成(提案)
- プロジェクト `shigotoku-os-prod`、リージョン `asia-northeast1`。
- Cloud Run サービス `mcp`(公開、`mcp.shigotoku.com/mcp`)。実行 SA `mcp-runtime`(`os-api-runtime` とは別。共通の「ユーザーデータ読取」権限は付与しない)。
- OAuth の認可サーバー機能(`/authorize` `/token` `/register` `/revoke` `/oauth/consent` `/oauth/introspect`)は OS 側サービス(`os-api`)と同一アプリで動く。**複数インスタンスで動かしても接続が切れない**(OAuth 状態は Firestore に保存済み。2026-12-04 実装)。最小インスタンス数 ≥ 1 を推奨(コールドスタートで ChatGPT のタイムアウトを避ける)。

## 3. 必要 API
run、firestore、cloudkms、secretmanager、artifactregistry、drive(Drive API)、iamcredentials(サービスアカウントの成り代わり)、(任意)cloudbuild。**Cloud Build と GitHub Actions は課金の問題があるため使わない方針**(ローカルから手動デプロイ)。

## 4. IAM(最小権限・鍵は作らない)
| SA | 付与(対象は当該リソースのみ) |
|---|---|
| `mcp-runtime` | Firestore `roles/datastore.user`、Secret Manager `secretAccessor`(下記シークレットのみ)、KMS `cryptoKeyEncrypterDecrypter`(当該鍵のみ) |
| `drive-test-runtime`(検証専用) | 検証フォルダにのみ共有。**商用の共通方式にしない**(ADR-OS-0009) |

## 5. Firestore(MCP が使う構造)
`oauth_client / oauth_txn / oauth_code / oauth_access / oauth_refresh`(ドキュメント ID = クライアント ID または SHA-256 ハッシュ。トークン本体は保存しない)、`grants/{id}`、`users/{id}`、`tenants/{tid}/{operations,artifacts,usage}`、`tenantBindings`、`folderClaims`。
- **TTL ポリシー依頼:** 上記 `oauth_*` コレクションの `expireAt` フィールド(期限の 24 時間後に設定済み)に TTL を有効化。
- 複合索引は現状不要(単一フィールド照会のみ)。

## 6. MCP クライアント向け OAuth 仕様(実装済み)
OAuth 2.1 + PKCE(S256 のみ)、動的クライアント登録、リフレッシュトークンのローテーション(再提示は接続ごと失効)、`resource` 指定(RFC 8707)でトークンの宛先を固定。メタデータ: `/.well-known/oauth-authorization-server`、`/.well-known/oauth-protected-resource/mcp`。トークンは不透明でハッシュのみ保存。アクセストークン 15 分、リフレッシュ 30 日。MCP のトークンと Google OAuth のトークンは完全に別系統。
- **スコープ:** `files:read`(検索・読取)、`files:write`(新規保存と、OS 管理下の成果物の更新 `update_document`。更新は `expected_version` による競合検出つきで、承認済み・版が古い場合は上書きせず改訂版を新規作成して再承認が必要。Drive 上の既存ファイルの上書き・削除・共有変更・承認のツールは MCP に存在しない。承認は人間のみ)。
- アプリ・コネクタ(ADR-OS-0021): `/oauth/introspect`(RFC 7662 相当)をアプリのバックチャネルから呼ぶ。アプリの資格情報は SHA-256 のみ保持。

## 7. Google Drive・共有ドライブの接続方式
- 検証: サービスアカウント impersonation(admin@shigotoku.com)。メディトクの指定共有ドライブ「社内情報 ChatGPT×Cursor」の許可フォルダのみ。ID は設定ファイルで渡す(コードにハードコードしない)。
- 本番(現状): **実装済みは共有フォルダ方式**(顧客が OS の SA に共有。取り違え防止の検証ファイル方式)。ユーザー単位 OAuth(`drive.file` + Picker)は未実装で、検証後に判断する。`drive.file` で企業の共有利用が成立するか(REQ-DRV-010)は**未検証**。成立しない場合は制限付きスコープの審査(数週間)が必要。

## 8. Secret Manager / KMS
Secret: `google-oauth-client-secret`(ログイン用)、`microsoft-oauth-client-secret`、`csrf-secret`(32 文字以上。全インスタンス共通。環境変数 `SHIGOTOKU_CSRF_SECRET`)、(任意)運営用トークンの SHA-256。KMS: 東京の鍵リング 1 つ、秘密の暗号化用 1 鍵(OAuth の `client_secret` を保存時暗号化。`SHIGOTOKU_KMS_KEY_NAME` が本番で必須。実 KMS は**未検証**)。

## 9. DNS・独自ドメイン
`mcp.shigotoku.com`(Cloud Run ドメインマッピング)。DNS 変更は承認後に担当者が実施。ChatGPT からの接続試験は、この公開 HTTPS が前提。

## 10. 監視・バックアップ・GA4
Cloud Logging の構造化監査ログ(`event`、`tenant_id`、`grant_id`。トークン・秘密は記録されないことをテストで確認済み)。アラート: 401/403/429 の急増、`connector_auth_failed`。Firestore の日次エクスポート。MCP に GA4 は不要(OS 画面側で設定)。

## 11. 想定費用(概算・未検証)
Cloud Run(最小 1 インスタンス)が主。小規模で月数千円程度、Firestore・KMS は少額。実運用で再見積り。

## 12. Cloud Shell 設定コマンド案
`infrastructure/GCP_REQUEST.md` §14 を参照(SA・Firestore・KMS・IAM の例)。**実行前に担当者がオプションを公式資料で確認すること。**

## 13. 依頼後の受入(実クライアント)
インフラ整備後に実施: ChatGPT で資料 A を保存 → Cursor で A を読み B を保存 → ChatGPT で B をレビュー → OS 画面で A・B を確認 → 別テナント・未許可フォルダ・接続解除後の拒否。模擬クライアントでの同等試験は完了(`os-app.test.ts` の「必須受入試験」)。