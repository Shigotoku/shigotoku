# BuzzIt GCP 独立移行 事前調査報告（第2版）

- 作成日: 2026-12-03
- 対象: `shigotoku-prod` → `shigotoku-buzzit-prod`（Shigotoku BuzzIt Prod / asia-northeast1 / Node.js 22 / Functions 第2世代）
- 独自URL: https://app.buzzit.shigotoku.com（変更しない）
- 範囲: BuzzIt のみ。`shapeitApi` および ShapeIt 資源は対象外（一切触れない）
- 性質: **調査と報告のみ**。ソース変更・デプロイ・旧環境の変更・Scheduler再開・DNS変更・SNS実投稿・秘密鍵作成は行っていない
- Secret の値・トークンは記載しない（名前のみ）
- 関連: 先に作成した `docs/BUZZIT_GCP_MIGRATION_AUDIT.md`（第1版）を、今回の前提（新側の準備済み項目）に合わせて更新・追加調査したもの

## 凡例

- ✅ **確認済み**: リポジトリのコード・設定で確認
- ❓ **未確認**: GCP/Firebase コンソールや実データを見ないと分からない（今回は権限・安全上アクセスしていない）
- ⚠️ **要判断/要対応**

---

## 1. 重要な発見（先に読む）

| # | 発見 | 影響 | 区分 |
|---|---|---|---|
| F1 | **Storage の公開URLと「公開アクセス防止」が衝突する**。コードは `https://storage.googleapis.com/<bucket>/uploads/...` を公開URLとして発行・保存し、Meta/X/Ayrshare などがこのURLを取得する設計。新バケットは公開アクセス防止が有効のため、そのままでは**メディア付き投稿が全て失敗**する | 投稿機能の中核 | ⚠️ 要判断 |
| F2 | **Firestoreのデータ内に旧バケットのURLが保存される**（`scheduled.mediaUrls` ほか）。データコピーだけではリンク切れ/旧バケット参照になる | 画像・動画 | ⚠️ 要対応 |
| F3 | **署名付きアップロードURL（`getSignedUrl`）はサービスアカウントの署名権限が必要**。専用SAに「自分自身への `Service Account Token Creator`（`iam.serviceAccounts.signBlob`）」が無いと失敗 | `/v1/upload/signed-url`、エージェントAPI `upload-url` | ⚠️ 要確認（権限） |
| F4 | **Functions のデプロイ単位**: `deploy:buzzit-api` は codebase 全体（Scheduler 3件含む）をデプロイする。新環境へ初回デプロイすると **Scheduler が有効状態で自動作成**される | 二重投稿 | ⚠️ 要対応 |
| F5 | **CI/エイリアス**: `.firebaserc` の `buzzit` エイリアスを新プロジェクトに付け替えると、`main` push のCIが**コーポレート（`shigotoku-web`）を新プロジェクトへデプロイ**してしまう（CIは `--project buzzit` で `hosting:shigotoku-web` を配布） | 誤デプロイ | ⚠️ 要対応 |
| F6 | **Firestoreインデックス定義がリポジトリで不完全**。コードの collectionGroup クエリのうち `lineStepProgress`（status＋nextSendAt）と `members`（userId）に対応する定義が `firestore.indexes.json` に見当たらない（旧プロジェクトのコンソールで手動作成された可能性） | クエリ失敗（LINEステップ配信等） | ❓ 旧の実インデックスを要エクスポート |
| F7 | **匿名認証は不要**。API は匿名トークンを 403 で拒否。UIの `signInDemo` は定義のみで画面から呼ばれていない | Authの有効化範囲 | ✅ |
| F8 | **パスワード登録は `email_verified=true` が必須**（未確認だとAPIが403）。Authインポート時にメール確認状態の維持が必須 | ログイン | ✅ |
| F9 | **`AI_KEY_SECRET` 未設定時は `STRIPE_WEBHOOK_SECRET` が暗号鍵に代用される**（`aiClient.ts`）。旧でどちらが使われているかで、新側の照合対象が変わる | `userAiKeys` の復号 | ⚠️ 要確認 |
| F10 | `PAYJP_SECRET_KEY` をコードは参照するが、**Functionsの Secret バインド（10件）に含まれない** | PAY.JPが旧でも動いていない可能性 | ❓ |
| F11 | **全4関数が同じ10 Secretをバインド**している（最小権限になっていない） | セキュリティ | ✅（改善提案） |
| F12 | Analytics は **ページビューのみ**（`gtag('config')`）。**カスタムイベント実装なし**。BuzzIt アプリ（React）にはタグ自体が無い | 計測設計 | ✅ |

---

## 2. ソース構造（✅ 確認済み）

```
buzzit/
  api/        Functions 第2世代 (Express) src/index.ts, src/scheduler.ts, src/services/*, src/middleware/*, src/config/secrets.ts
  app/        React + Vite（ダッシュボード。Firebase Auth クライアント）
  landing-page/  Astro（LP。Analytics.astro）
  mcp/, docs/
deploy/
  firebase.buzzit.json        Hosting(shigotoku-web + buzzit-app) + functions(buzzit-api, nodejs22) + rules
  .firebaserc                 default/buzzit = shigotoku-prod、Hosting target
  build.config.mjs            BUZZIT_FIREBASE（Webアプリ設定）ほか各製品
  functions/buzzit-api        デプロイ用に api を複製して作る領域（prepare-buzzit-api.mjs）
  firestore.buzzit.rules / storage.buzzit.rules / firestore.indexes.json（全製品共用）
.github/workflows/deploy.yml  main push → deploy:all-with-clipit（= 共用Webのみ）
```

- Functions エントリ: `buzzitApi`（`index.ts`）と、`index.ts` 末尾で再エクスポートされる `buzzitScheduler` / `buzzitPublishWorker` / `buzzitWeeklyReport`（`scheduler.ts`）。計4関数。
- ShapeIt は別 codebase（`deploy/functions/shapeit-api`、`firebase.shapeit.json`）。BuzzIt のコードから ShapeIt への参照は検出されなかった。

---

## 3. 旧プロジェクトID `shigotoku-prod` への依存箇所（✅）

### 3.1 変更対象ファイル

| ファイル | 内容 | 必須度 |
|---|---|---|
| `buzzit/api/src/index.ts`（`functionOptions.serviceAccount`） | `firebase-adminsdk-fbsvc@shigotoku-prod.iam...` 直書き | **必須**（未変更だとデプロイ失敗） |
| `buzzit/api/src/scheduler.ts`（3関数の `serviceAccount`） | 同上 | **必須** |
| `buzzit/api/src/services/stores.ts` | フォールバックURL `shigotoku-buzzit-app.web.app` | 推奨 |
| `buzzit/api/src/services/storage.ts` | バケット名は `STORAGE_BUCKET` または `${GCLOUD_PROJECT}.firebasestorage.app`（直書きなし）。**公開URL方式の見直し（F1）** | 要判断 |
| `buzzit/api/scripts/migrate-accounts.mjs`, `delete-buzzit-users.mjs` | `PROJECT='shigotoku-prod'`。**移行完了まで実行禁止**。引数化推奨 | 推奨 |
| `buzzit/api/.env.example` | `STORAGE_BUCKET`, `GCLOUD_PROJECT` | 推奨 |
| `buzzit/app/src/lib/firebase.ts` | フォールバックのWebアプリ設定（旧）。ビルド時 `VITE_FIREBASE_*` で上書き可 | **必須** |
| `buzzit/app/.env.example`, `buzzit/app/vite.config.ts` | 旧設定値・エミュレータproxy先 | 推奨 |
| `deploy/build.config.mjs` | `BUZZIT_FIREBASE` を新Webアプリ設定へ。他製品のビルドが参照していないか要確認 | **必須** |
| `deploy/.firebaserc` / `.firebaserc.example` | エイリアス・target（F5） | **必須** |
| `deploy/firebase.buzzit.json` | 共用Web（`shigotoku-web`）を分離（F5） | **必須** |
| `deploy/package.json` | `deploy:*` の `--project buzzit`（web系は `web` エイリアスへ） | **必須** |
| `.github/workflows/deploy.yml` | 認証・デプロイ対象の再確認 | 要確認 |
| `deploy/firestore.indexes.json` | 不足インデックスの追加（F6） | **必須** |
| ドキュメント（`docs/*`, `PRODUCT-CATALOG.md`, 仕様書等） | 旧ID記述 | 移行後 |

### 3.2 コード外の依存（❓）

- 旧Hostingサイト `shigotoku-buzzit-app`（サイトIDは旧が保持中のため新で使えない → 新サイトID要決定）
- 旧のカスタムドメイン接続（今回は変更しない。切替は別承認）
- 旧の環境変数（`BUZZIT_ADMIN_EMAILS` 等）の現行値
- 旧Cloud Scheduler 3ジョブの一時停止状態（今回は再開しない）

---

## 4. Firebase / Hosting / API接続先 / OAuth 設定（✅）

| 項目 | 内容 |
|---|---|
| Hosting | `buzzit-app`: `/api/**` と `/.well-known/**` を `buzzitApi`（asia-northeast1）へ rewrite、他は SPA。HSTS・nosniff・`X-Robots-Tag: noindex` |
| API ベース | 本番は同一オリジン `/api`（`VITE_API_URL` 未設定時）。Express は `/api` と `/` の両方にマウント |
| OAuth リダイレクト | `${BUZZIT_APP_ORIGIN}/api/v1/oauth/meta/callback`、`.../oauth/google/callback`。既定の `BUZZIT_APP_ORIGIN` は `https://app.buzzit.shigotoku.com`（コード内フォールバック） |
| Webhook受信 | `/api/v1/webhooks/line`、`/api/v1/slack/events`、`/api/v1/billing/webhook` |
| 短縮/計測リンク | `/api/r/line/{id}` ほか（`tracking`） |
| MCP/OAuth | `/.well-known/**`（`oauthClients`/`oauthCodes`） |

→ **独自URLを維持する限り、外部サービス側の登録URLは変更不要**（今回の方針と整合）。新Webアプリの `*.web.app` で試験する場合のみ、試験用リダイレクトURIの追加が必要。

---

## 5. 各Functionが使用するSecret（✅ 静的確認）

### 5.1 バインド状況

`buzzit/api/src/config/secrets.ts` の10件を **4関数すべて**に同一でバインド。

`GEMINI_API_KEY`, `AI_KEY_SECRET`, `AYRSHARE_API_KEY`, `SLACK_SIGNING_SECRET`, `META_APP_ID`, `META_APP_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`

### 5.2 実際に参照するコードと関数（コード参照ベース）

| Secret | 参照モジュール | 使う関数 |
|---|---|---|
| `GEMINI_API_KEY` | `aiClient.ts`（運営AI） | buzzitApi／Scheduler（トレンド・自動モード・週次等） |
| `AI_KEY_SECRET`（未設定時 `STRIPE_WEBHOOK_SECRET`で代用） | `aiClient.ts`（`userAiKeys` の暗号化・復号） | buzzitApi（認証ミドルウェアが `withUserAi` で毎回参照）／Scheduler（ユーザー持込AIキー使用時） |
| `AYRSHARE_API_KEY` | `ayrshare.ts`, `publish.ts`, `schedulePublishSafety.ts` | buzzitApi／`buzzitPublishWorker`（投稿） |
| `SLACK_SIGNING_SECRET` | `index.ts`（`/v1/slack/events`） | **buzzitApi のみ** |
| `META_APP_ID` / `META_APP_SECRET` | `meta.ts` | buzzitApi（OAuth）／`buzzitPublishWorker`（トークン更新・投稿） |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | `gbp.ts` | buzzitApi（OAuth）／Worker（GBP投稿・トークン更新） |
| `STRIPE_SECRET_KEY` | `paymentProvider.ts`, `stripeBilling.ts`, `accounts.ts` | **buzzitApi**（課金） |
| `STRIPE_WEBHOOK_SECRET` | `index.ts`（`/v1/billing/webhook`）、`aiClient.ts`（代用） | **buzzitApi のみ**（＋F9） |
| （未バインド）`RESEND_API_KEY` | `mail.ts` | 現状コメントアウト＝メール送信は無効 |
| （未バインド）`PAYJP_SECRET_KEY` | `paymentProvider.ts`, `accounts.ts` | F10 |

- 関数ごとの実行経路の厳密な呼出しグラフ解析は未実施（モジュール参照＋エントリからの用途で整理）。
- **改善案**: Scheduler 3関数には Stripe・Slack署名を不要とし、バインドを絞る（最小権限）。変更は承認後。

### 5.3 照合確認の観点（新側の「10件複製・照合」への補足）

- 値の一致確認は **ハッシュ（SHA-256先頭数文字）の比較等、値を表示しない方法**で行う。
- F9 のとおり `AI_KEY_SECRET` が旧で未設定だった場合、新側は `AI_KEY_SECRET` を**設定しない**（設定すると鍵が変わり復号不能）。旧の状態を確認すること。
- 実行SAに各 Secret の `roles/secretmanager.secretAccessor` が必要（Functions実行SA／ビルドSAの区別は §12）。

---

## 6. Firestore 構造（✅ コード由来。実データの構造・件数は❓）

### 6.1 トップレベル

| コレクション | 用途 | 区分 | 移行方針 |
|---|---|---|---|
| `users/{uid}` | プロファイル・プラン・各トークン | BuzzIt専用 | **移行（機密フィールドは別扱い）** |
| `accounts` (+`members`,`invitations`) | 組織・課金・席数 | BuzzIt専用 | 移行 |
| `stores` (+`members`,`invitations`) | 店舗（課金単位） | BuzzIt専用 | 移行 |
| `personas` (+`members`,`accounts`,`auditLogs`) | 配信キャラ | BuzzIt専用 | 移行 |
| `buzzit_invitation_tokens`, `buzzit_account_invitation_tokens` | 招待 | BuzzIt専用 | 未使用分は破棄可（期限要確認） |
| `tracking/{token}` | クリック計測 | BuzzIt専用 | 移行（配布済みリンク維持のため） |
| `oauthStates` | OAuth一時state | 一時 | **移行しない** |
| `oauthClients`, `oauthCodes` | MCP OAuth | BuzzIt専用 | `oauthClients` のみ移行、`oauthCodes` は不要 |
| `userAiKeys/{uid}` | 暗号化済みAIキー | BuzzIt専用・機密 | 移行（鍵一致が前提） |
| `sharedInsightsReports` | 共有レポート | BuzzIt専用 | 移行 |
| `admin_audit_log` | 管理者操作 | BuzzIt専用 | 移行（保存方針次第） |
| `enterpriseInquiries` | 問い合わせ | BuzzIt専用 | 移行 |
| `systemState/insightsSync` | 同期カーソル | 一時 | 移行しない（初期化） |

### 6.2 `users/{uid}` サブコレクション

`metrics`, `posts`, `scheduled`, `slackIdeas`, `postInsights`, `insightsDaily`, `postingPlans`, `trends`, `abTests`, `apiKeys`, `agentIdempotency`, `snsRules`, `postCandidates`, `prefs`, `usage`, `xSeries`(+`items`), `xSeriesMeta`, `xScheduleRules`, `xScheduleFires`, `hpbConversions`, `gbpTamperAlerts`, `gbpSnapshots`, `auditLogs`, `chatQueue`, `couponRedemptions`, `coupons`, `ideaInbox`, `winningPatterns`, LINE CRM（`lineFriends`, `lineSources`, `lineSteps`, `lineStepProgress`, `lineTags`, `lineDeliveries`, `lineSourceClicks`, `lineSegments`, `lineRichMenus`）。

### 6.3 フィールド構造（主要）

- `scheduled/{jobId}`: `contents[]`, `scheduledAt`(ISO文字列), `status`(`pending_approval|pending|processing|published|notified|failed|draft`), `publishMode`(`notify|approval|meta|line|gbp|ayrshare|x_free|auto`), `mediaUrls[]`（**旧バケットURL: F2**）, `destinationUrl`, `trackingLinks[]`, `publishResults[]`, `errorMessage`。
- `users/{uid}` の**機密フィールド（名前のみ）**: `metaAccessToken`, `metaPageAccessToken`, `lineChannelAccessToken`, `lineChannelSecret`, `gbpAccessToken`（＋refresh系）, `xApiKey`, `xApiSecret`, `xAccessToken`, `xAccessSecret`, `bufferApiKey`, `ayrshareProfileKey`, `slackWebhookUrl`, `stripeCustomerId`。
- 投稿可否に関わるフラグ: `autoModeEnabled`, `defaultPublishMode`, `xScheduleRules.enabled`, `lineStepProgress.status`。

### 6.4 BuzzIt専用データとCore等の共通データの区別

- ✅ BuzzIt の API コードが参照するコレクションは **全て BuzzIt 専用**。Core（共通基盤）や他製品（`runwith_*` 等）を参照するコードは検出されなかった。
- ❓ 旧 `shigotoku-prod` の Firestore に **BuzzIt以外が書き込むコレクション**（コーポレート問い合わせ等）が無いかは、コンソールで全コレクションを列挙して突合が必要。
- したがって移行は **「ホワイトリスト方式」**（§6.1の対象コレクションのみ）で行い、`gcloud firestore export --collection-ids=...` により**Firestore全体を無条件コピーしない**。ただし `--collection-ids` はトップレベル指定で、サブコレクションを含む（`users` を指定すれば配下は含まれる）。コレクショングループ名が重複する場合の挙動は事前に小規模検証すること。

---

## 7. Firebase Authentication（✅）

| 項目 | 内容 |
|---|---|
| プロバイダー | メール/パスワード、Google（popup→redirect フォールバック）、匿名（クライアントにコードはあるが**APIが拒否**＝実質利用不可） |
| 匿名認証の必要性 | **不要**。新側で有効化しなくてよい。FIREBASE-SPLIT.md にも「デモ匿名ユーザーは削除して問題なし」とある |
| メール確認 | パスワード登録は `email_verified=true` 必須（F8）。確認メール送信あり。Googleは確認済みとして扱う |
| UID依存 | Firestore の `users/{uid}`、`members/{uid}`、`stores/*/members/{uid}`、`personas/*/members/{uid}` 等のドキュメントIDがUID。**UID維持が必須** |
| 管理者/権限 | `getAuth().getUser()` でメール参照（`BUZZIT_ADMIN_EMAILS`, `BUZZIT_DEV_EMAIL_DOMAINS` 既定 `meditoku.com`）。カスタムクレームの使用は検出されず |
| 他箇所のAuth利用 | `getUserByEmail`（招待・ログインヒント）、`verifyIdToken`（全認証API） |

**移行上の注意**
- `firebase auth:export`→`auth:import` で UID・メール・確認状態・パスワードハッシュ・外部プロバイダ連携を維持。ハッシュ設定（SCRYPTパラメータ）は旧Consoleから取得（Gitに入れない）。
- **匿名ユーザーは除外**してインポート。
- 全ユーザーの既存セッションは無効になる（再ログイン）。
- Googleログインは新プロジェクトで有効化済み。新旧でGoogleアカウントの照合が成立するかをリハーサルで確認。
- ❓ 旧の Auth ユーザー数・プロバイダ別内訳・MFA/メール列挙保護設定は未確認。
- 新側「承認済みドメイン」設定済みとのこと。`app.buzzit.shigotoku.com` と `*.firebaseapp.com`/`*.web.app` が含まれるか確認。

---

## 8. 外部連携の依存関係（✅ 静的確認）

| 連携 | 認証情報の場所 | 受信URL/コールバック | 移行への影響 |
|---|---|---|---|
| **Ayrshare** | `AYRSHARE_API_KEY`（Secret）＋ユーザー別 `ayrshareProfileKey`（Firestore） | なし（送信のみ） | 同キーのため、新旧同時稼働＝二重投稿。投稿停止が最重要 |
| **Meta (IG/FB)** | `META_APP_ID/SECRET`＋ユーザー別トークン（Firestore） | `/api/v1/oauth/meta/callback` | ドメイン維持で変更不要。トークン期限は `metaTokenExpiresAt` |
| **Google (GBP) OAuth** | `GOOGLE_OAUTH_CLIENT_ID/SECRET`＋ユーザー別トークン | `/api/v1/oauth/google/callback` | OAuthクライアントの**所属GCPプロジェクト❓**。旧プロジェクト内ならそのまま使い続けられるが旧削除時に消える |
| **Slack** | `SLACK_SIGNING_SECRET`＋ユーザー別 `slackWebhookUrl` | `/api/v1/slack/events` | ドメイン維持で変更不要 |
| **Stripe** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `/api/v1/billing/webhook` | 同一URLならWebhook設定不変。**新側の検証はテスト鍵で。実決済しない** |
| **LINE** | ユーザー別 `lineChannelAccessToken/Secret`（Firestore） | `/api/v1/webhooks/line`, `/api/r/line/{id}` | 本物の友だちに送信される。検証データからトークン除去必須 |
| X / Buffer / Gemini / OpenAI / Anthropic | ユーザー別鍵 or 共通キー | なし | 同上 |
| PAY.JP / Resend | 環境変数（Secret未バインド） | — | F10、Resendは無効 |

**共通キーの懸念**: Ayrshare・Gemini・Stripe・Meta は新旧で**同じ外部アカウント**を使う。新側のテストが本番の課金・レート制限・投稿に影響しうる。

---

## 9. Storage（✅ コード／❓ 実バケット）

### 9.1 利用箇所
- `services/storage.ts` のみ。
  - `uploadBufferToGcp`: サーバーがバッファを保存し公開URLを返す（AI生成画像・エージェントAPI経由など）
  - `createSignedUploadUrl`: v4署名PUT URL（15分有効）と公開URLを返す。エンドポイント `POST /v1/upload/signed-url`、エージェントAPI `upload-url`
- バケット: `STORAGE_BUCKET` 環境変数、未設定なら `${GCLOUD_PROJECT}.firebasestorage.app`。Functions では `GCLOUD_PROJECT` が自動設定されるため、**新プロジェクトでは自動で新バケットになる**（`shigotoku-buzzit-prod.firebasestorage.app` と一致）。

### 9.2 ファイル構成
```
uploads/YYYY-MM-DD/<uuid>-<安全化したファイル名>
```
- メタデータ: `Cache-Control: public, max-age=31536000`
- 公開URL形式: `https://storage.googleapis.com/<bucket>/uploads/...`（`allUsers` 読取に依存）
- ブラウザ（`app/src`）から署名URLを直接使うコードは検出されなかった（サーバー/エージェント経由）。❓ ただし MCP クライアント等が使う場合、バケットの **CORS 設定**が必要か要確認（BuzzIt用 CORS ファイルはリポジトリに無い）。

### 9.3 F1 公開アクセス防止との衝突 ⚠️

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| A | `uploads/` を公開する（PAP解除＋オブジェクト公開読取）| 実装変更なし | 新バケットの設計方針に反する。全公開 |
| B | 公開URLを自ドメイン経由に変更（Hosting rewrite → Functionsが読取・返却、または CDN/ロードバランサ） | バケットは非公開のまま | コード変更・配信負荷 |
| C | 署名付き**読取**URL（期限付き）を発行 | 非公開を維持 | Meta/Xは取得まで数分〜かかる場合があり、**長めの期限**が必要。保存済みURLが期限切れになる |
| D | 公開用の**別バケット**（`uploads` 専用）を作り、ここだけ公開 | 影響範囲を限定 | バケット追加の承認が必要 |

→ **方針決定が必要**（推奨は D または B。要承認）。コード変更（`storage.ts`）を伴う。

### 9.4 データ移行
- オブジェクトは `gsutil/gcloud storage rsync`（旧→新）。**旧は読取のみ**。
- ❓ 旧バケットの容量・件数・公開設定。
- F2: `scheduled.mediaUrls` や `posts` 等に旧URLが残る。選択肢:
  1) 公開済み・失敗済みは放置（旧バケット存続）、**未来の予約（pending）のみ書換え**
  2) 全件URL書換えスクリプト（`storage.googleapis.com/shigotoku-prod.firebasestorage.app/` → 新URL）
  いずれも新側データに対してのみ実行。
- Storage ルール: `uploads/**` `read: true / write: false`（Firebase SDK経由のみ有効。サーバーはAdmin権限なのでルール無関係）。**バケットの PAP と併せて、ルールは実質クライアント用のみ**。

---

## 10. Rules・インデックスの移行要件（✅）

### 10.1 Firestore Rules（`deploy/firestore.buzzit.rules`）
- `users/**`: 本人のみ read、write 全拒否（サーバー専用書込）
- `stores/**`: メンバーのみ read、write 拒否。`invitations` 全拒否
- `buzzit_invitation_tokens`: ログイン済み read のみ
- `tracking`, `oauthStates`, `enterpriseInquiries`: 全拒否
- 記載の無いコレクション（`accounts`, `personas`, `userAiKeys` 等）はデフォルト拒否（サーバーのみ）
- → BuzzIt用ルールのみ新へデプロイ。**`firestore.rules`（Runwith混在の旧共用）はデプロイしない**。

### 10.2 Storage Rules
`uploads/**` read のみ。新プロジェクトでも同ファイルを使用可（ただし F1 の方針次第）。

### 10.3 インデックス（F6）
`deploy/firestore.indexes.json`（全製品共用ファイル）に存在するもの:
- 複合: `scheduled(status↑, scheduledAt↑)` [COLLECTION_GROUP]、`xScheduleRules(enabled↑, timeHHMM↑)` [COLLECTION_GROUP]
- fieldOverrides: `xScheduleRules.enabled`、`apiKeys.hash`、`xSeries.dueCheckAfter`（いずれも COLLECTION/COLLECTION_GROUP）

コードのクエリに対し**不足の疑い**:
| クエリ | 必要 | リポジトリ内定義 |
|---|---|---|
| `collectionGroup('lineStepProgress')` `status==pending` ＋ `nextSendAt<=now` | 複合（COLLECTION_GROUP） | **見当たらない** |
| `collectionGroup('members')` `userId==uid` | 単一フィールドの COLLECTION_GROUP override | **見当たらない**（`catch→null` で握りつぶされ、失敗が表面化しない） |
| `users` の `where('plan','in',..)`, `where('autoModeEnabled','==',true)`, `slackWebhookUrl > ''` | 単一フィールド（自動） | 不要 |

→ **旧プロジェクトの実インデックスを `firebase firestore:indexes --project shigotoku-prod`（読取）で取得**し、差分を新の定義に反映する。新側ではデータ投入前にデプロイしてビルド完了を待つ。

---

## 11. Scheduler・二重投稿防止（✅ コード／❓ 旧の実状態）

### 11.1 自動作成・再開条件
- 3 Scheduler は `onSchedule`（Gen2）で定義。**Functionsデプロイ時に Cloud Scheduler ジョブが自動作成**され、作成直後は有効。
  - `buzzitScheduler` `0 7,12,20 * * *`（JST）
  - `buzzitPublishWorker` `*/5 * * * *`
  - `buzzitWeeklyReport` `0 8 * * 1`
- F4: `deploy:buzzit-api`（`--only functions:buzzit-api`）は3件を含む。→ 新側の初回デプロイで3件が即座に有効化され、最短5分で投稿処理が走り得る。
- ❓ 旧の「停止中」ジョブが `firebase deploy` 再実行で再開されるかは未確認。**旧では deploy しない**。旧のジョブは今回触らない。
- **Firestoreのデータ有り状態で新Schedulerを有効にしない**。

### 11.2 既存の二重投稿防止機構（✅）
| 機構 | 範囲 | 限界 |
|---|---|---|
| `claimDueScheduledJobs`: `pending→processing` をトランザクション更新 | 同一Firestore内の多重起動 | **別プロジェクトの同データは防げない** |
| `xScheduleFires/{ruleId}_{slotKey}` | Xシリーズ枠の発火記録 | コピー漏れで再発火 |
| `agentIdempotency` | エージェントAPIの冪等 | 投稿ワーカーとは別 |
| `assertConnectedForPublishMode` | 未連携トークンの場合は投稿せず | トークンが有効だと通る |
| 全体の投稿停止スイッチ | **存在しない** | — |

### 11.3 推奨ガード（コード変更は承認後）
1. 環境変数 `BUZZIT_PUBLISH_MODE`（`off`既定 / `dry` / `live`）。副作用点（`processDueScheduledJobs`、`processXSeriesSchedules`、LINEステップ・リッチメニュー、Slack通知、メール、自動モードの予約生成）の手前の**1か所の共通ゲート**で制御。`off` ではステータスを変更しない。
2. 初回デプロイは `--only functions:buzzit-api:buzzitApi` のように **`buzzitApi` 単体**で行い、Scheduler は投稿停止ゲート実装後に追加。
3. 新側の検証データはトークン・`slackWebhookUrl`・`stripeCustomerId` を除去し、`scheduled` の `pending/processing`・`xScheduleRules.enabled`・`autoModeEnabled`・`lineStepProgress` を停止状態にする。
4. 本番切替は「旧データ凍結（書込み停止）→最終コピー→新側で `off` 確認→段階的に `dry`→`live`」。旧Schedulerは**停止のまま保持**。

---

## 12. Analytics（✅）

- 実装: `buzzit/landing-page` と `corporate-site` の `Analytics.astro`。`PUBLIC_GA_MEASUREMENT_ID` があれば gtag.js を読み込み `gtag('config', id)` のみ。**カスタムイベント・`logEvent` の実装なし**。
- BuzzIt アプリ（`app/`）には計測タグなし。
- `deploy/build.config.mjs` は **全ビルドに同一のID**（環境変数 `PUBLIC_GA_MEASUREMENT_ID`）を渡す。CI は GitHub Secret から注入。
- 既存の測定ID（旧プロパティ）: `docs/DEPLOY-STATUS.md` に `G-3T67LD7FT9`（コーポレート/LP）の記載。BuzzIt 専用ではない。
- ❓ **新プロパティ 567004739 の測定ID（`G-...`）は未確認**。GAの「データストリーム」から取得が必要（プロパティIDは数値でタグに使えない）。
- 推奨: アプリ用は `VITE_GA_MEASUREMENT_ID` を新設（コード変更）。LP（共用Web）は旧のまま。BuzzIt LP だけ別プロパティにするにはページ単位のID切替が必要。サブドメイン跨ぎ（`shigotoku.com`→`app.buzzit...`）はクロスドメイン設定が必要。
- 個人情報（メール・UID）をイベントに載せない。

---

## 13. データ移行対象（ホワイトリスト）

| 対象 | 方針 |
|---|---|
| Auth ユーザー | export/import（匿名除外、UID・メール確認状態維持） |
| Firestore: §6.1 の「移行」列のコレクション | `--collection-ids` で選択コピー |
| 機密フィールド | リハーサルでは除去。本番切替時のみ元データ（Secretと同様に取扱い） |
| `oauthStates`, `oauthCodes`, `systemState` | コピーしない |
| Storage `uploads/**` | rsync（旧は読取のみ）＋URL書換え（F2）＋公開方式（F1） |
| Secret 10項目 | 複製・照合済み（値表示なしで再確認） |
| Hosting | 新サイトを新規作成（旧サイトは残置） |
| 旧プロジェクト | **削除・変更しない** |

**除外**: Core/他製品データ、`runwith_*` 等、ShapeIt 関連すべて。

---

## 14. 必要IAM権限（提案）

### 14.1 ランタイム（専用SA）
専用SA3件の用途は ❓（実行用／デプロイ用／Scheduler用と想定）。以下を割り当てる想定:

| 対象 | 必要ロール/権限 | 理由 |
|---|---|---|
| Functions 実行SA | `roles/datastore.user` | Firestore |
| 同 | Storage: `roles/storage.objectAdmin`（対象バケット限定） | アップロード・削除 |
| 同 | `roles/secretmanager.secretAccessor`（10 Secret個別） | Secret参照 |
| 同 | `roles/iam.serviceAccountTokenCreator`（**自分自身**）または `iam.serviceAccounts.signBlob` | F3: 署名URL |
| 同 | `roles/firebaseauth.admin` 相当（`verifyIdToken`・`getUser`・`getUserByEmail`） | Auth Admin（準備済みリストに**Authが無い**。要確認） |
| 同 | `roles/logging.logWriter`, `roles/monitoring.metricWriter` | 準備済み |
| Scheduler ジョブ | Scheduler サービスエージェント、Scheduler起動SAに `roles/run.invoker`（Gen2は Cloud Run） | 定期実行 |

### 14.2 デプロイ実行者
| ロール | 理由 |
|---|---|
| `roles/firebase.admin` またはHosting/Rules個別 | Hosting・Rules |
| `roles/cloudfunctions.admin`, `roles/run.admin` | Gen2 Functions |
| `roles/iam.serviceAccountUser`（実行SA対象） | SA指定でのデプロイ |
| `roles/cloudscheduler.admin` | Scheduler作成 |
| `roles/secretmanager.viewer` ほか | Secretバインド検証 |
| `roles/artifactregistry.writer`, `roles/cloudbuild.builds.editor` | ビルド |

### 14.3 移行作業（一時付与・終了後削除）
- 旧: **読取のみ**（`roles/datastore.importExportAdmin` は export 用、`roles/storage.objectViewer`、Auth読取）。旧には書込み権限を付与しない。
- 新: インポート用 `roles/datastore.importExportAdmin`、移行用GCSバケットの読み書き。

### 14.4 CI
- `FIREBASE_TOKEN`（個人トークン）の権限範囲・失効管理を確認。**新プロジェクトへ広げる場合は Workload Identity 等への移行を推奨**（鍵JSONは作成しない方針）。

---

## 15. リスク

| # | リスク | 重大度 | 対策 |
|---|---|---|---|
| R1 | 二重投稿/二重LINE配信（F4, §11） | 高 | 投稿停止ゲート、buzzitApi単体デプロイ、トークン除去 |
| R2 | メディア公開URLが機能しない（F1, F2） | 高 | 公開方式の決定、URL書換え |
| R3 | CIが共用Webを新プロジェクトへ配布（F5） | 高 | エイリアス分離、変更前の検証 |
| R4 | 署名URLの失敗（F3） | 中 | 署名権限の付与、事前テスト |
| R5 | インデックス不足でLINE配信等が失敗（F6） | 中 | 旧の実インデックスを取得・反映 |
| R6 | `userAiKeys` 復号不能（F9） | 中 | 旧でどのSecretが鍵か確認 |
| R7 | Authハッシュ不一致で全員パスワード不可 | 中 | リハーサル検証、再設定メール |
| R8 | 全員再ログイン | 低〜中 | 事前告知 |
| R9 | GBP OAuthクライアントの所属プロジェクト（❓） | 中 | 所在確認、旧残置で当面運用 |
| R10 | 外部アカウント共有による課金・レート制限影響 | 中 | テスト鍵・テストモード、本番鍵は最終段階 |
| R11 | 旧Auth/Firestore に BuzzIt以外のデータが混在（❓） | 中 | 突合、ホワイトリスト移行 |
| R12 | ShapeIt資源の巻き込み | 高 | `--project` を毎回明示、ShapeIt関連ファイルに触れない |
| R13 | 旧のロケーション/サイズ差によるコスト（❓） | 低 | 事前採取 |

---

## 16. 未確認事項（コンソール確認・承認が必要）

1. 旧 Firestore のロケーション、コレクション一覧と件数、`scheduled` の `pending/processing` 件数、有効な `xScheduleRules`、`autoModeEnabled` ユーザー数
2. 旧の実インデックス一覧（F6）
3. 旧 Storage の容量・件数・公開設定・CORS、DB内の旧URL保存範囲
4. 旧 Auth のユーザー数・プロバイダ内訳・パスワードハッシュ設定・メール確認状況
5. 旧 Scheduler 3ジョブの現状（停止中の確認のみ。**再開しない**）
6. 旧の環境変数の現行値（`BUZZIT_ADMIN_EMAILS` ほか）
7. `AI_KEY_SECRET` が旧で設定されているか（F9）、`PAYJP_SECRET_KEY` の運用有無（F10）
8. `GOOGLE_OAUTH_CLIENT_*`、`GEMINI_API_KEY` を発行しているGCPプロジェクト
9. 専用SA3件の名前・役割・付与済みロール（Auth Admin 権限の有無）
10. 新バケットの CORS、Uniform access、公開方式（F1）
11. GA4 測定ID（`G-...`）と計測方針
12. 新Hostingサイトの希望ID

---

## 17. 推奨移行手順

> 実施は承認後。各フェーズ末に報告・承認を得る。

**フェーズ0（読取専用の採取・承認前提）**
- §16 の1〜9を旧環境から**読取のみ**で採取（書込み権限は使わない）。

**フェーズ1: 設計確定**
- F1（Storage公開方式）、F5（エイリアス・CI分離）、F9、投稿停止ゲート仕様、新Hostingサイト名、GA方針を決定。

**フェーズ2: コード・設定変更（別ブランチ・レビュー後）**
- `serviceAccount`、Webアプリ設定、`.firebaserc`/`firebase.*.json`/`deploy` スクリプト分離、インデックス追加、`BUZZIT_PUBLISH_MODE` ゲート、（必要なら）`storage.ts`、Secret バインド最小化。
- ShapeIt関連は変更しない。

**フェーズ3: 新環境の準備確認**
- IAM（署名権限・Auth Admin含む）、Secret照合（値非表示）、バケットCORS・公開方式、インデックス・ルールのデプロイ（**データ投入前**）。

**フェーズ4: 新環境へ投稿停止状態でデプロイ**
- `buzzitApi` 単体を `BUZZIT_PUBLISH_MODE=off` でデプロイ。Hostingは新サイトIDで。
- Scheduler はこの段階では作らない。

**フェーズ5: リハーサル**
- テストユーザー＋マスク済みデータで通しテスト（§18）。Stripe はテスト鍵のみ。

**フェーズ6: 本番切替（別途日程承認）**
1. 旧Schedulerが停止中であることを確認（再開しない）
2. 旧への書込み停止（メンテナンス表示）
3. 最終 export（ホワイトリスト）→ 新へ import、Auth import（匿名除外）、Storage rsync、URL書換え
4. 新側で `off` のまま整合確認
5. Scheduler を追加デプロイ → `off` で空回り確認
6. DNS／独自URL切替（**今回の指示では未実施。別承認**）
7. `dry` → 少数ユーザーで `live` → 全体
8. 24〜72時間監視。旧は存続・Scheduler停止のまま

**フェーズ7: 観察・整理（別承認）**
- 旧資源は削除しない方針を継続。整理は十分な観察後に別途判断。

---

## 18. テスト計画

| # | テスト | 環境 | 合格基準 |
|---|---|---|---|
| T1 | `buzzitApi` 疎通・Hosting rewrite（`/api/**`, `/.well-known/**`） | 新(off) | 200系 |
| T2 | メール登録（確認必須）・確認メール・ログイン・再設定 | 新(off) | 確認前403、確認後OK |
| T3 | Google ログイン | 新(off) | 成功 |
| T4 | Authインポート検証（旧から少数ユーザー） | 新(off) | UID一致、パスワードログイン成功 |
| T5 | 匿名トークンの拒否 | 新(off) | 403 |
| T6 | Firestore件数・サンプル整合、機密除去の確認 | 新(off) | 差分0、トークン無し |
| T7 | 全 collectionGroup クエリの実行（インデックス） | 新(off) | `FAILED_PRECONDITION` なし |
| T8 | 署名アップロードURL発行→PUT→公開URL取得（F1/F3） | 新(off) | 方式どおりに取得可 |
| T9 | `off` で Worker 相当を実行 | 新 | ステータス不変、外部呼出し0（ログで確認） |
| T10 | `dry` で実行 | 新 | 記録のみ、外部呼出し0 |
| T11 | Stripe テストモード Checkout〜Webhook署名 | 新 | 実決済0、署名OK |
| T12 | LINE/Slack は専用テスト宛のみ | 新 | 本番友だち・本番チャンネルへ0 |
| T13 | GA リアルタイム（LP/アプリ） | 新 | 計測される |
| T14 | 切替前: 旧Scheduler停止確認、新は `off` | 両方 | 旧実行ログ無し |
| T15 | 切替後: `live` で少数投稿（承認済みテスト投稿のみ） | 新 | 1回のみ投稿 |

SNSへの実投稿は T15 のみ。**今回の調査では実施していない**。

---

## 19. ロールバック手順

原則: **旧資源は削除・変更せず、Scheduler を停止状態で保持**。

1. **切替前（フェーズ1〜5）**: 新環境を停止・破棄するだけ。旧に影響なし。
2. **切替直後（新Scheduler有効化前）**:
   1) 独自URLを旧へ戻す（承認済みの手順）
   2) 旧の書込み停止を解除
   3) 旧Schedulerを再開（**この時点でのみ・承認のうえ**）
   4) 新は `off` 維持
3. **新Scheduler有効化後**:
   1) **先に新Schedulerを停止**し `BUZZIT_PUBLISH_MODE=off`
   2) 新側で発生した差分（投稿結果・新規ユーザー・課金状態）を抽出し、`published` 済みの予約は旧でも `published` にして再投稿を防ぐ
   3) 独自URLを旧へ → 旧Scheduler再開
4. ユーザーは再ログイン。外部Webhook/OAuth設定はURL不変のため変更不要。
5. 判断基準: 誤投稿・二重投稿が1件でも発生、パスワードログイン失敗が閾値超、Stripe Webhook失敗継続、主要APIエラー率上昇。

---

## 20. 今回の実施内容（制約の遵守確認）

- リポジトリの読取と本ドキュメントの作成のみ。
- ソースコード変更なし／デプロイなし／旧GCP環境へのアクセス・変更なし。
- Scheduler 再開なし、SNS実投稿なし、DNS・独自URL変更なし。
- Secret の値・OAuthトークンの出力なし。サービスアカウント鍵の作成なし。
- Firestore のコピーは未実施。
