# SHIGOTOKU_OS_GCP_REQUEST — OS(Web・REST API)の GCP 設定依頼書(2026-12-04)

MCP 固有の依頼は `SHIGOTOKU_MCP_GCP_REQUEST.md`、共通項目(プロジェクト構成・API・費用・Cloud Shell コマンド案)は `GCP_REQUEST.md`。**Cursor 側は GCP の変更・本番デプロイ・DNS 変更を行っていない。**

## 1. 構成(提案)
- Cloud Run `os-api`(`os.shigotoku.com`)。画面(`/app`)・REST API(`/api/*`)・OAuth 認可サーバー・MCP を同一コード(`createOsApp`)で提供し、Web・REST・MCP が同じ認可・業務ロジックを使う。実行 SA `os-api-runtime`。
- 環境変数 `SHIGOTOKU_ENV=production`(開発用ログイン `/dev/login` は本番で起動時にエラー)。

## 2. Firebase Authentication / Google ログイン
- ログインは Google(Firebase Authentication または Google Identity)。**現在は開発用ログインのみ実装**で、Google ログインは未実装(本番手前の次作業)。
- OAuth クライアント(種別: Web)。リダイレクト URI: `https://os.shigotoku.com/auth/google/callback`。ログイン用スコープは `openid email profile` のみ。
- Drive 用の OAuth スコープは `drive.file`(+ Picker)を第一候補とする(理由: 利用者が選んだファイル/フォルダだけに限定でき、審査の負担が小さい)。サービスアカウント方式は内部検証専用で、エンドユーザー OAuth と混同しない。

## 3. Firestore
`tenants`、`users`、`bindings`、`tenantBindings`、`folderClaims`、`grants`、`tenants/{tid}/{operations,artifacts,usage}`、`oauth_*`。詳細と TTL は MCP 依頼書 §5。テナント分離は ID 設計とリポジトリ層で強制(契約テストで検証済み)。

## 4. 画面が使う API(実装済み)
`/api/me`、`/api/apps`、`/api/connections`(+ 解除)、`/api/artifacts`(+ 承認)、`/api/workspace/folder`(+ challenge / verify)、`/api/members`、`/api/usage`、`/api/audit`。変更系は `X-Requested-With: shigotoku` を要求(CSRF 対策)、管理系は owner / admin のみ。

## 5. DNS・ドメイン・HTTPS
`os.shigotoku.com` を Cloud Run にマッピング(証明書は自動)。DNS 変更は担当者が実施。

## 6. GA4
画面の `/app` に GA4 は未設定。測定 ID は担当者が作成して提供する(同意・プライバシー方針の確認が前提)。測定ID未提供のため埋め込まない。

## 7. 監視・バックアップ・費用
MCP 依頼書 §10・§11 と同じ。画面の監査ログ表示は現在インスタンスのメモリ上のため、本番は Cloud Logging / Firestore から読む実装に置き換える(次作業)。

## 8. 担当者へのお願い(順序)
1. プロジェクト作成(上限緩和後)→ API 有効化 → Firestore(東京)→ KMS → Secret Manager → Artifact Registry。
2. OAuth 同意画面・OAuth クライアントの作成(Google ログイン用)。
3. Cloud Run へのデプロイは**管理者のローカル PC から**(`DEPLOYMENT.md`。GitHub Actions・WIF は使わない)。
4. DNS 設定。
5. 完了後、実 ChatGPT・実 Cursor・実 Drive での受入試験(MCP 依頼書 §13)。