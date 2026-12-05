# ChatGPT(インフラ担当)への引き継ぎ指示書 — Shigotoku OS(2026-12-05)

宛先: GCP・インフラ担当の ChatGPT / 責任者
作成: Cursor 側(開発)
詳細は同じフォルダの `SHIGOTOKU_OS_GCP_REQUEST.md` と `SHIGOTOKU_MCP_GCP_REQUEST.md`、および `../GCP_REMAINING_REQUEST.md` を参照。本書は「前回以降の変更」と「お願いの順序」をまとめたもの。

## 0. 確定方針(責任者の回答)
- **デプロイは、ローカル(Cloud Shell またはこの PC の gcloud / firebase CLI)から行うことを標準とする。** GitHub Actions は課金の問題があるため使わない。WIF(Workload Identity Federation)も原則使わない。
- サービスアカウントのキー(JSON)は新規発行しない。ローカルでは自分の Google アカウントのログイン(`gcloud auth login` / ADC)で実行する。
- GCP の本番変更・DNS 変更は、責任者の承認後に行う。開発側(Cursor)は GCP を変更していない。

## 1. 開発側の現状(ローカルで実装・モックテスト済み)
テスト: OS サーバー 170 件成功(Firestore エミュレータでの契約テストを含む)。

| 機能 | 状態 |
|---|---|
| テナント分離、Drive 接続・保存先指定、Remote MCP、検索・読取・保存・更新・競合検出、監査、接続解除 | 実装済み(モック) |
| 領域ごとの閲覧制限(労務・会計・人事は標準で制限) | 実装済み |
| タスク・カレンダー(AI 用 MCP ツール 3 本) | 実装済み |
| 契約アプリの管理、社員アカウント発行と権限 | 実装済み(契約内容の登録は運営操作) |
| **Google / Microsoft ログイン(OIDC)** | 実装済み(模擬 IdP でテスト)。**本番の接続情報が未設定** |
| **OS を IdP とする SSO(`/sso/authorize` `/sso/token`)** | 実装済み(模擬) |
| **バジット側 SSO** | 実装済み。環境変数が揃うまで 404 で無効 |
| スマホ制限(許可/制限/ブロック。標準は制限) | 実装済み。ブラウザ情報による判定のため確実な境界ではない |
| GA4(本番のみ・同意バナーあり) | 実装済み。測定 ID の設定待ち |

### 開発側に残っている作業(インフラ整備と並行で進める)
- 監査ログの永続化(現状はメモリのみ)。Firestore の TTL(`oauth_*` コレクション)の設定。
- クライアントシークレットの暗号化(KMS)、運営用の契約管理画面。

## 2. お願いしたい GCP 作業(順序)
1. プロジェクト・請求の確認(上限緩和の要否)。既存 8 製品のプロジェクトとは分離した OS 用プロジェクトを推奨(`SHIGOTOKU_OS_GCP_REQUEST.md` §1)。
2. 必要 API の有効化、Firestore(Native)、Firebase Authentication、Secret Manager、Cloud KMS、Cloud Run、Artifact Registry。
3. サービスアカウントを最小権限で作成(キーは発行しない)。
4. **Google OAuth クライアントを 2 種類作成**(新規。下記)
   - (a) **OS へのログイン用**(Web アプリケーション)
     - リダイレクト URI: `https://os.shigotoku.com/login/google/callback`(ドメインは確定後に差し替え)
     - スコープ: `openid` `email` `profile` のみ。
   - (b) **Google Drive 接続用**(既存設計どおり。Drive のスコープは `SHIGOTOKU_MCP_GCP_REQUEST.md` の最小範囲)
   - 同意画面は「外部」。本番公開には Google の審査が必要になる可能性があるため、早めに確認。
5. **Microsoft(Entra ID)アプリ登録**(マルチテナント。ログイン用)
   - リダイレクト URI: `https://os.shigotoku.com/login/microsoft/callback`
   - 権限: `openid` `email` `profile`。
   - シークレットの有効期限(最長 24 か月)を運用カレンダーに登録。
6. Secret Manager にシークレットを格納(値は Git・チャット・ログに出さない)。
7. Cloud Run のサービスを作成し、シークレットを環境変数として参照。ドメイン・DNS・HTTPS(責任者の承認後)。
8. GA4 プロパティ作成と測定 ID の提供。
9. 監視・バックアップ・予算アラート。

## 3. 環境変数・シークレット(実装済み。`apps/server/src/prod-config.ts`、起動は `npm run start:prod -w @shigotoku-os/server`)
値は Secret Manager から Cloud Run の環境変数へ注入する。Git には入れない。**不備があれば起動せず終了する(フェイルクローズ。エラーに値は出さない)。**

| 名前 | 必須 | 内容 |
|---|---|---|
| `SHIGOTOKU_CSRF_SECRET` | ○(本番) | 32 文字以上のランダムな値。**全インスタンスで共通**(同意画面の CSRF トークンを別のインスタンスが検証するため) |
| `SHIGOTOKU_ENV` | ○ | `production`(https 必須・GA4 有効化) |
| `SHIGOTOKU_BASE_URL` | ○ | `https://os.shigotoku.com` のように、パスなしの https URL |
| `SHIGOTOKU_GOOGLE_CLIENT_ID` / `_SECRET` | どちらか | OS ログイン用 Google(両方そろえて設定) |
| `SHIGOTOKU_MICROSOFT_CLIENT_ID` / `_SECRET` | どちらか | OS ログイン用 Microsoft(両方そろえて設定)。Google か Microsoft の少なくとも一方が必要 |
| `SHIGOTOKU_KMS_KEY_NAME` | ○(本番) | 秘密の保存時暗号化に使う Cloud KMS の鍵名(`projects/…/locations/asia-northeast1/keyRings/…/cryptoKeys/…`)。Cloud Run のサービスアカウントに `roles/cloudkms.cryptoKeyEncrypterDecrypter` をその鍵だけに付与 |
| `SHIGOTOKU_IMPERSONATE_SERVICE_ACCOUNT` | 推奨 | Drive 用サービスアカウント(ADC から成り代わり。鍵なし) |
| `SHIGOTOKU_SERVICE_ACCOUNT_EMAIL` | 推奨 | 顧客がフォルダを共有する先(画面の案内用) |
| `SHIGOTOKU_DRIVE_SCOPES` | 任意 | 既定は `drive`(読み書き)。Drive 系のスコープ以外は拒否 |
| `SHIGOTOKU_GA_MEASUREMENT_ID` | 任意 | GA4 の測定 ID(`G-…`) |
| `SHIGOTOKU_SSO_APPS` | 任意 | JSON 配列 `[{"id":"buzzit","secretSha256":"<SHA-256 16進>","redirectUris":["https://…/callback"],"startUrl":"https://…"}]`。**シークレット本体ではなく SHA-256 を入れる**。https のみ |
| `SHIGOTOKU_MCP_URL` | 任意 | MCP のリソース URL(例 `https://mcp.shigotoku.com/mcp`)。未設定は `<BASE_URL>/mcp` |
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_ID` / `SHIGOTOKU_DRIVE_OAUTH_CLIENT_SECRET` | 任意(対) | Drive 用 OAuth(drive.file)。ログイン用とは別のクライアント。リダイレクト URI は `<BASE_URL>/drive/oauth/callback`。有効にすると KMS と CSRF 共有鍵(32 文字以上)が必須。SECRET は Secret Manager |
| `SHIGOTOKU_DRIVE_PICKER_API_KEY` / `SHIGOTOKU_DRIVE_PICKER_APP_ID` | 任意(対) | Google Picker 用の API キー(リファラ制限)とプロジェクト番号 |
| `SHIGOTOKU_OPERATOR_TOKENS` | 任意 | 運営用の契約管理(`/operator`)。`メール:トークンのSHA-256` のカンマ区切り(例 `admin@shigotoku.com:<sha256>`)。未設定なら画面は存在しない。旧 `SHIGOTOKU_OPERATOR_TOKEN_SHA256` は廃止(設定すると起動しない) |
| `SHIGOTOKU_OPERATOR_EMAILS` | 任意 | 運営者として入れるメール(カンマ区切り)。既定は `admin@shigotoku.com` のみ。`shigotoku.com` 以外は常に不可 |
| `SHIGOTOKU_OPERATOR_DOMAIN_OPEN` | 任意 | `true` にすると `shigotoku.com` のメールを持つ人は誰でも入れる(責任者が決めたら切り替える)。既定は false。公開範囲は IP 制限・IAP などで運営者に絞ることを推奨 |
| `PORT` | 任意 | 既定 8080(Cloud Run が設定) |
| (バジットの API)`SHIGOTOKU_SSO_ISSUER` `_CLIENT_SECRET` `_REDIRECT_URI` `_CLIENT_ID` | | バジット側。`BUZZIT_EXTERNAL_READ_ENABLED=true` も必要 |

- Firestore は ADC(Cloud Run のサービスアカウント)で接続する。プロジェクト ID はランタイムから取得される。
- テナントごとの `allowedDomains` / `microsoftTenantId` / `verifiedDomains` / `contractedApps` は Firestore のテナント文書に運営が登録する(管理画面は未実装)。
## 4. ローカルデプロイの標準手順(案。実コマンドは担当者が確定)
```powershell
# 1. 品質確認(必ず先に)
cd shigotoku-os
npm ci
npx vitest run
npx tsc --noEmit -p apps/server

# 2. ログイン(キーは使わない)
gcloud auth login
gcloud config set project <OS用プロジェクトID>

# 3. ビルドとデプロイ(Cloud Build を使う場合は課金・上限を先に確認。使わない場合はローカルで docker build / push)
gcloud run deploy shigotoku-os --source . --region asia-northeast1 --no-allow-unauthenticated   # 初回は非公開
```
- 初回は非公開(認証必須)で起動し、動作確認後に公開を判断する。
- ロールバックは直前のリビジョンへのトラフィック切替。
- **自動デプロイは停止済み。** `.github/workflows/deploy.yml` は手動実行(workflow_dispatch)のみにした。push や毎朝 5:30 の定期実行では動かない。既存 8 製品のデプロイも、同様にローカルから手動で行う。
  - 副作用: これまで毎朝自動で更新していた Jグランツの公募データ(ランウィズ)は、手動で更新・デプロイするまで更新されない。

## 5. 受入試験(インフラ整備後に実施)
1. ChatGPT で資料 A を作成し、Drive に保存 → Cursor から読取り、資料 B を作成・保存 → ChatGPT から B を読取りレビュー → OS 上で A・B を確認。
2. 拒否の確認: 別テナント、未許可フォルダ、接続解除後。
3. 同時更新・重複保存・権限変更・障害時の整合性。
4. **追加(今回分)**: Google ログイン、Microsoft ログイン(テナント固定)、未発行メールの拒否、全端末ログアウト、スマホ(制限・ブロック)、バジットへの SSO(別アカウントのメールでは入れないこと)。
- メディトクでの試用は、指定共有ドライブ「社内情報　ChatGPT×Cursor」の許可された領域に限る。ID はコードに書かず、設定で渡す。

## 6. 禁止事項(再掲)
- 既存資料の無断上書き・削除・外部共有・権限変更。
- シークレット・トークンを Git・チャット・ログに出すこと。サービスアカウントキーの新規発行。
- 無承認での有料 API 利用、IAM・請求の変更、本番データの削除。
- 契約条件と費用上限が確定するまでの常時稼働。

## 7. 既知の制約(正直な記載)
- 実際の Google / Microsoft / ChatGPT / Cursor / Drive での接続は未検証(モックのみ)。Cursor CLI の動作も未確認。
- スマホ判定はブラウザ情報によるため偽装可能で、iPad の Safari は検出できない。確実な制御は Google / Microsoft 側の端末ポリシーを併用する。
- バジットの SSO は OS が「メール確認済み」と伝えた場合のみ既存アカウントに結び付ける。Microsoft のみの会社は、運営側で「確認済みドメイン」の登録が必要。
- グループ・部署単位の権限は未実装。他 7 アプリの SSO は未着手。
