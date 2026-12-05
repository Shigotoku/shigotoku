# SHIGOTOKU_OS_GCP_REQUEST — OS(Web・REST API)の GCP 設定依頼書(2026-12-05 改訂)

MCP 固有の依頼は `SHIGOTOKU_MCP_GCP_REQUEST.md`、共通項目(プロジェクト構成・API・費用・Cloud Shell コマンド案)は `GCP_REQUEST.md`。**Cursor 側は GCP の変更・本番デプロイ・DNS 変更を行っていない。**

## 1. 構成(提案)
- Cloud Run `os-api`(`os.shigotoku.com`)。画面(`/app`)・REST API(`/api/*`)・OAuth 認可サーバー・MCP を同一コード(`createOsApp`)で提供し、Web・REST・MCP が同じ認可・業務ロジックを使う。実行 SA `os-api-runtime`。
- 起動は `npm run start:prod -w @shigotoku-os/server`(`prod-os.ts`)。設定は環境変数のみで、不備があれば起動しない。環境変数の一覧は `CHATGPT_HANDOVER_INFRA.md` 第 3 節。開発用ログイン `/dev/login` は本番では使えない。
- 複数インスタンスで動かす場合、`SHIGOTOKU_CSRF_SECRET`(32 文字以上、全インスタンス共通)が必須。

## 2. ログイン(Google / Microsoft)・Drive の OAuth
- **Firebase Authentication は使わない。** OS が自前で OIDC(認可コード + PKCE + state + nonce)を実装済み(`login.ts`)。ID トークンは `jose` で署名・発行元・宛先を検証する。**実際の Google / Microsoft への接続は未検証**(クライアントが無いため。模擬 IdP でテスト済み)。
- **Google OAuth クライアント(種別: Web)を新規作成**: リダイレクト URI `https://os.shigotoku.com/login/google/callback`。スコープは `openid email profile` のみ。同意画面は「外部」。
- **Microsoft Entra のアプリ登録**(マルチテナント): リダイレクト URI `https://os.shigotoku.com/login/microsoft/callback`。権限 `openid email profile`。シークレットの有効期限を運用カレンダーに登録。
- ログインできるのは、運営または顧客のオーナー・管理者が事前に発行したアカウントのメールだけ(未発行は拒否)。Google は `email_verified` と組織ドメイン(`hd`)、Microsoft は顧客のテナント ID(`tid`)を固定して検証する。
- **Drive 用の接続は別のクライアント**。現在実装済みなのは「顧客が OS のサービスアカウントにフォルダを共有する」方式(取り違え防止の検証ファイルつき)。ユーザー単位 OAuth(`drive.file` + Picker)は**未実装・未検証**で、企業の共有利用が成立するか(REQ-DRV-010)の検証が先。成立しなければ制限付きスコープの審査が必要。サービスアカウント方式とエンドユーザー OAuth は混同しない。
- Drive のスコープは環境変数 `SHIGOTOKU_DRIVE_SCOPES`(既定は `drive`。最小化は検証後に再判断)。
## 3. Firestore
`tenants`、`users`、`bindings`、`tenantBindings`、`folderClaims`、`grants`、`tenants/{tid}/{operations,artifacts,usage}`、`oauth_*`。詳細と TTL は MCP 依頼書 §5。テナント分離は ID 設計とリポジトリ層で強制(契約テストで検証済み)。

## 4. 画面が使う API(実装済み)
`/api/me`、`/api/apps`、`/api/connections`(+ 解除)、`/api/artifacts`(+ 承認)、`/api/workspace/folder`(+ challenge / verify)、`/api/members`、`/api/usage`、`/api/audit`、`/api/tasks`、`/api/events`、`/api/areas`、`/api/workspace/security`。運営用は別系統で `/operator`(運営用トークン。IP 制限・IAP で運営者に限定)。変更系は `X-Requested-With: shigotoku` を要求(CSRF 対策)、管理系は owner / admin のみ。

## 5. DNS・ドメイン・HTTPS
`os.shigotoku.com` を Cloud Run にマッピング(証明書は自動)。DNS 変更は担当者が実施。

## 6. GA4
実装済み(本番のみ・同意バナーつき・画面の種類だけ送信。MCP・REST・OAuth 画面は計測しない)。測定 ID は担当者が GA4 プロパティを作成して提供し、`SHIGOTOKU_GA_MEASUREMENT_ID` で渡す。公開後に DebugView で確認する。

## 7. 監視・バックアップ・費用
MCP 依頼書 §10・§11 と同じ。監査ログは Firestore(`tenants/{tid}/audit`、保持 400 日)に保存済み。**TTL ポリシー(コレクショングループ `audit` の `expireAt`、および `oauth_*`)の設定が必要。**
## 8. 担当者へのお願い(順序)
1. プロジェクト作成(上限緩和後)→ API 有効化 → Firestore(東京)→ KMS(鍵は本番で必須)→ Secret Manager → Artifact Registry。
2. OAuth 同意画面・OAuth クライアントの作成(Google ログイン用)、Microsoft アプリ登録。
3. Cloud Run へのデプロイは**管理者のローカル PC から**(`DEPLOYMENT.md`。GitHub Actions・WIF は使わない)。
4. DNS 設定。
5. 完了後、実 ChatGPT・実 Cursor・実 Drive での受入試験(MCP 依頼書 §13)。