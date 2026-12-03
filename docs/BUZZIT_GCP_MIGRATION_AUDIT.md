# BuzzIt GCP 独立移行 事前調査・移行計画

- 作成日: 2026-12-03
- 状態: **調査と計画のみ。デプロイ・資源変更・削除は未実施。承認後に着手する**
- 移行元: `shigotoku-prod`（コーポレート・各LPと同居）
- 移行先: `shigotoku-buzzit-prod`（新規・BuzzIt専用）
- 秘密情報（APIキー・シークレット値）はこの文書に記載しない。名前のみ記載する。
- 調査はリポジトリのコード・設定のみ。**旧プロジェクトの実データ（Firestore件数、Auth利用者数、リージョン等）はコンソール未確認**で、「要確認」と明記した。

---

## 0. 結論（先に読む）

1. 移行は可能。コード側の旧プロジェクト直書きは少ない（9ファイル）。ただし **「同居物」の切り分け** が最大の論点。
2. 旧 `shigotoku-prod` には BuzzIt 以外（コーポレート、ClipIt LP、ShapeIt LP、各 LP）の Hosting サイト `shigotoku-web` が残る。**旧プロジェクトは削除せず存続**させ、BuzzIt の資源だけ移す。
3. **CI の罠**: `main` への push で `deploy:all-with-clipit` が走り、`--project buzzit` を指して `hosting:shigotoku-web`（コーポレート）をデプロイする。`.firebaserc` の `buzzit` エイリアスを新プロジェクトへ付け替えると、**コーポレートサイトが新プロジェクトにデプロイされる**。エイリアスの分離が必須（§6.2）。
4. **二重投稿の最大リスク**: 新旧で Cloud Scheduler が各々動く。`claimDueScheduledJobs` のトランザクションは同一プロジェクト内でしか効かない。コードに全体の投稿停止スイッチが**存在しない**ため、追加が必要（§10、コード変更は承認後）。
5. **ログイン影響**: UID は Auth のエクスポート/インポートで維持できる。ただし全員が**再ログイン**になる（セッションはプロジェクトをまたいで使えない）。
6. **`AI_KEY_SECRET` は旧と同じ値を新へ登録**しないと、ユーザーが保存した AI キー（`userAiKeys`）を復号できない可能性が高い。
7. ドメイン `app.buzzit.shigotoku.com` を維持すれば、Meta/Google OAuth のリダイレクトURI、LINE/Slack/Stripe の Webhook URL は変更不要。
8. GA の `567004739` は **GA4 プロパティID**。タグに必要なのは **測定ID（`G-XXXXXXXX`）** で、データストリームから取得する（§8）。

---

## 1. 旧GCPプロジェクトへの依存箇所

### 1.1 コード・設定内の直書き

| 場所 | 内容 | 対応 |
|---|---|---|
| `buzzit/api/src/index.ts`（3576行付近） | `buzzitApi` の `serviceAccount: firebase-adminsdk-fbsvc@shigotoku-prod.iam...` | 新プロジェクトのSAに変更。**未変更でデプロイすると失敗する** |
| `buzzit/api/src/scheduler.ts`（22/60/84行） | Scheduler 3関数の同 `serviceAccount` | 同上 |
| `buzzit/api/src/index.ts` ほか | 既定の `BUZZIT_APP_ORIGIN` は `app.buzzit.shigotoku.com` | ドメイン維持なら変更なし |
| `buzzit/api/src/services/stores.ts`（252行） | フォールバック `https://shigotoku-buzzit-app.web.app` | 新サイトIDのURLへ |
| `buzzit/api/scripts/migrate-accounts.mjs` / `delete-buzzit-users.mjs` | `PROJECT = 'shigotoku-prod'` | **移行完了までは旧を指したまま実行しない**。新用に引数化 |
| `buzzit/api/.env.example` | `STORAGE_BUCKET` / `GCLOUD_PROJECT` | 新値へ |
| `buzzit/app/src/lib/firebase.ts`（17–25行） | Web設定のフォールバックが旧プロジェクト | 新Webアプリ設定へ |
| `buzzit/app/.env.example` | 旧 `VITE_FIREBASE_*` | 新値へ |
| `buzzit/app/vite.config.ts`（11行） | エミュレータ proxy 先に旧プロジェクトID | 新IDへ |
| `deploy/build.config.mjs`（26–33行） | `BUZZIT_FIREBASE`（apiKey/authDomain/projectId/bucket/senderId/appId） | 新Webアプリ設定へ。**コーポレート等のビルドも参照するか要確認** |
| `deploy/.firebaserc` / `.firebaserc.example` | `default` と `buzzit` エイリアスが旧、Hosting target `shigotoku-prod` 配下に `shigotoku-web`・`buzzit-app` | §6.2 |
| `deploy/firebase.buzzit.json` | Hosting 2サイト、`functions`(codebase `buzzit-api`, nodejs22)、storage/firestore ルール | 分割が必要（§6.2） |
| `deploy/package.json` | `deploy:*` が `--project buzzit` を使用 | 同上 |
| `.github/workflows/deploy.yml` | `FIREBASE_TOKEN` でデプロイ | 新プロジェクトへの権限・分離が必要 |
| ドキュメント | `docs/*.md`、`PRODUCT-CATALOG.md`、`シゴトク_プロダクト全体仕様書.md`、`BuzzIt 要件定義書.md` ほか | 移行完了後に更新 |

### 1.2 実行時依存（コード外）

- Firebase Web アプリの `authDomain`（`shigotoku-prod.firebaseapp.com`）。Google ログインの承認済みドメインとリダイレクト。
- Hosting サイトID `shigotoku-buzzit-app`（グローバル一意。旧が保持中は新で使えない）。
- カスタムドメイン `app.buzzit.shigotoku.com`（1サイトにしか紐付けられない）。
- Secret Manager のシークレット（プロジェクト単位）。
- Cloud Scheduler ジョブ（Functions デプロイ時に自動作成）。
- 管理者権限: `BUZZIT_ADMIN_EMAILS`、`BUZZIT_DEV_EMAIL_DOMAINS`（既定 `meditoku.com`）等の環境変数。

### 1.3 同居物（旧プロジェクトに残すもの）

| 資源 | 扱い |
|---|---|
| Hosting `shigotoku-web`（コーポレート、BuzzIt/ClipIt/ShapeIt/Runwith 等のLP） | 旧に残す |
| ShapeIt LP（`shigotoku.com/shapeit/`） | **一切変更しない**（ShapeIt 本体は `shigotoku-shapeit-prod`） |
| GA4 `G-3T67LD7FT9`（コーポレート/LP計測） | 触らない |
| 旧の `runwith_*` Firestore データ・Auth | 触らない（移行対象外） |

---

## 2. Firebase 構成の調査

| サービス | 現状（コードから） | 移行時の論点 |
|---|---|---|
| Hosting | サイト `shigotoku-web`（共用）、`shigotoku-buzzit-app`（アプリ）。アプリ側は `/api/**` と `/.well-known/**` を `buzzitApi`(asia-northeast1) へ rewrite | 新サイトID決定、rewrite は新Functionsへ。`/.well-known/**` は MCP の OAuth 用 |
| Authentication | メール/パスワード、Google（ポップアップ→リダイレクト）、匿名（デモ用）。メール認証・パスワード再設定あり | §9 |
| Firestore | Native。ルール `firestore.buzzit.rules`（`users`/`stores` 等はクライアント読取のみ、書込は全てAdmin SDK）。インデックスはコレクショングループ2件＋fieldOverrides 3件 | §3, §7 |
| Storage | バケット `${GCLOUD_PROJECT}.firebasestorage.app`、`uploads/**` は公開読取・クライアント書込不可（サーバのみ書込） | バケット名が変わる。**保存済みの公開URLがDB内に残る場合は書換えが必要（要確認）** |
| Functions | Gen2、nodejs22、asia-northeast1、メモリ512MiB、timeout 120s、`cors: true` | §5 |
| Secret Manager | 10件をバインド（§4） | 新プロジェクトへ再登録 |

---

## 3. Firestore コレクション一覧（BuzzIt）

コードの `collection()/doc()/collectionGroup()` から抽出。

### 3.1 トップレベル

| コレクション | 用途 | 備考 |
|---|---|---|
| `users/{uid}` | ユーザープロファイル・プラン・各SNSトークン | **機密フィールドあり**（下記） |
| `accounts/{id}` + `members` / `invitations` | 組織アカウント | |
| `stores/{id}` + `members` / `invitations` | 店舗（課金単位） | |
| `personas/{id}` + `members` / `accounts` / `auditLogs` | 配信キャラ | |
| `buzzit_invitation_tokens`, `buzzit_account_invitation_tokens` | 招待トークン | |
| `tracking/{token}` | 短縮リンク・計測 | |
| `oauthStates/{state}` | OAuth 往復用の一時state | 移行不要（期限切れ） |
| `oauthClients`, `oauthCodes` | MCP の OAuth（動的クライアント登録） | クライアント登録は移すか再登録 |
| `userAiKeys/{uid}` | ユーザー持込AIキー（暗号化） | **`AI_KEY_SECRET` 同値が必須** |
| `sharedInsightsReports/{token}` | 共有レポート | |
| `admin_audit_log` | 管理者操作ログ | |
| `enterpriseInquiries` | エンタープライズ問い合わせ | |
| `systemState/insightsSync` | インサイト同期のカーソル | 移行時は初期化でよい |

### 3.2 `users/{uid}` 配下

`metrics`, `posts`, `scheduled`（予約ジョブ）, `slackIdeas`, `postInsights`, `insightsDaily`, `postingPlans`, `trends`, `abTests`, `apiKeys`, `agentIdempotency`, `snsRules`, `postCandidates`, `prefs`（`candidatesVersion`/`candidateSeries`/`candidateFp`/`candidateSync`/`candidatePlatformX`/`dupCheck`/`failureMail`）, `usage`（`ai-YYYY-MM`）, `xSeries`（+`items`）, `xSeriesMeta`, `xScheduleRules`, `xScheduleFires`, `hpbConversions`, `gbpTamperAlerts`, `gbpSnapshots`, `auditLogs`, `chatQueue`, `couponRedemptions`, `coupons`, `ideaInbox`, `winningPatterns`,
LINE CRM: `lineFriends`, `lineSources`, `lineSteps`, `lineStepProgress`, `lineTags`, `lineDeliveries`, `lineSourceClicks`, `lineSegments`, `lineRichMenus`。

### 3.3 `users/{uid}` の機密フィールド（名前のみ）

`metaAccessToken`、`lineChannelAccessToken`、`gbpAccessToken`、`xAccessToken`、`xApiKey`、`ayrshareProfileKey`、`slackWebhookUrl`、`stripeCustomerId`（ほかバッファ連携のトークン等）。
→ **これらがコピーされると、新プロジェクトのSchedulerが本物のSNSに投稿できてしまう**。§10 の対策の根拠。

### 3.4 他プロダクトとの共有データ

- コード上、BuzzIt の API は上記コレクションのみ参照。`runwith_*` 等は **BuzzIt コードからは参照していない**。
- ただし `deploy/firestore.rules`（旧の共用ルール）には Runwith のルールが同居。BuzzIt 用は `firestore.buzzit.rules` で分離済み。
- **要確認**: 旧 `shigotoku-prod` の Firestore に、コーポレートサイト・ClipIt/ShapeIt LP・その他（問い合わせフォーム等）が書き込むコレクションがないか。コード検索では見つかっていないが、コンソールで全コレクションを列挙して突合する。

---

## 4. 外部API・OAuth・Webhook・Secret Manager

### 4.1 Secret Manager（`functionSecrets`、値は記載しない）

| 名前 | 用途 | 移行方針 |
|---|---|---|
| `GEMINI_API_KEY` | Gemini（コンテンツ生成） | 同じキー再登録、または新規発行。**どのGCPプロジェクト・請求先のキーか要確認** |
| `AI_KEY_SECRET` | `userAiKeys` の暗号化鍵 | **旧と同値を登録（変更不可）** |
| `AYRSHARE_API_KEY` | Ayrshare 経由の投稿 | 同値。切替まで新側は投稿停止（§10） |
| `SLACK_SIGNING_SECRET` | Slack イベント検証 | 同値（Slackアプリは同じ） |
| `META_APP_ID` / `META_APP_SECRET` | Instagram/Facebook OAuth | 同値。ドメイン維持ならリダイレクト変更なし |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | GBP（Googleビジネス）OAuth | OAuthクライアントは**作成元のGCPプロジェクトに存在**する。移行先へ作り直すか旧のまま使うか要判断（§11） |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | 課金 | 同値（Webhook URLがドメイン経由で不変なら署名シークレットも不変） |
| （任意）`RESEND_API_KEY` | メール送信 | 現在コメントアウト（未使用） |
| 環境変数のみ（Secret外） | `PAYJP_SECRET_KEY`、`BUZZIT_ADMIN_EMAILS`、`BUZZIT_APP_ORIGIN`、`BUZZIT_NOTIFY_FROM`、`MAIL_FROM`、`LINE_PRICE_PER_MSG`、`X_FREE_MONTHLY_LIMIT` 等 | 旧の設定値を棚卸しして新へ反映（**旧の現行値は要確認**） |

### 4.2 外部サービス

| 外部 | 方向 | 認証 | 備考 |
|---|---|---|---|
| X (api.x.com / upload.twitter.com) | 送信 | ユーザー別トークン（Firestore） | 投稿系 |
| Meta Graph API v21.0 | 送信＋OAuth | アプリ＋ユーザートークン | `/api/v1/oauth/meta/callback` |
| LINE Messaging API | 送信 | ユーザー別チャネルトークン | **本物の友だちへ送信される** |
| Google Business Profile 各API | 送信＋OAuth | OAuthクライアント | `/api/v1/oauth/google/callback` |
| Ayrshare | 送信 | APIキー＋ユーザー別ProfileKey | |
| Buffer | 送信 | ユーザー別 | |
| Gemini / OpenAI / Anthropic | 送信 | 共通キー or ユーザー持込 | |
| Stripe / PAY.JP | 送信＋受信 | 秘密鍵 / Webhook署名 | |
| Resend | 送信 | 未使用（設定時のみ） | |
| Slack | 送信（Webhook URL）＋受信（Events） | 署名シークレット | |

### 4.3 Webhook・コールバック（受信側）

| エンドポイント | 登録先 | ドメイン維持時 |
|---|---|---|
| `/api/v1/webhooks/line` | 各ユーザーのLINE Developers | 変更不要 |
| `/api/v1/slack/events` | Slackアプリ設定 | 変更不要 |
| `/api/v1/billing/webhook` | Stripeダッシュボード | 変更不要 |
| `/api/v1/oauth/meta/callback` | Metaアプリの有効なリダイレクトURI | 変更不要 |
| `/api/v1/oauth/google/callback` | Google OAuthクライアントの承認済みURI | 変更不要 |
| `/.well-known/**`, MCPのOAuth | MCPクライアント側 | 変更不要 |
| `/api/r/line/{id}`（短縮リンク） | 配布済みのQR・リンク | **ドメイン維持が必須**（変更すると配布物が壊れる） |

> 切替前の動作確認を新サイトの `*.web.app` で行う場合のみ、一時的なリダイレクトURI追加が必要。**本番OAuthクライアントのURI追加は影響範囲が小さいが、承認後に実施。**

---

## 5. Cloud Functions 4関数 / Scheduler 3件

全関数のコードは同一コードベース（codebase `buzzit-api`、`buzzit/api/src`）。リージョン `asia-northeast1`。

| # | 関数 | 種別 | スケジュール（JST） | 内容 | 副作用（外部影響） |
|---|---|---|---|---|---|
| 1 | `buzzitApi` | HTTPS | — | Express API 全体（`/api` と `/` 両方） | あらゆる操作 |
| 2 | `buzzitScheduler` | Scheduler | `0 7,12,20 * * *` | 戦略通知（Slack）、朝: トレンド更新（月・木）、**自動モード実行**、在庫アラート。夕: A/Bテスト評価 | Slack通知、**自動投稿の予約生成**、Gemini課金 |
| 3 | `buzzitPublishWorker` | Scheduler | `*/5 * * * *` | `processDueScheduledJobs`（予約ジョブ処理）、`processXSeriesSchedules`（Xシリーズ枠）、LINEステップ配信、リッチメニュー切替、毎時: インサイト同期 | **SNSへの実投稿、LINE送信** ← 最重要 |
| 4 | `buzzitWeeklyReport` | Scheduler | `0 8 * * 1` | Slack週次レポート | Slack送信 |

補足:
- 3件のスケジューラは `index.ts` 末尾の `export {...} from './scheduler'` で同一コードベースから公開される。Functions デプロイ時に Cloud Scheduler ジョブ（`firebase-schedule-<関数名>-asia-northeast1`）が自動作成される。
- 二重実行防止: `claimDueScheduledJobs` が `pending→processing` をトランザクションで更新する。**同一プロジェクト内の多重起動は防げるが、別プロジェクトの同データは防げない**。
- X シリーズは `xScheduleFires/{ruleId}_{slotKey}` で発火済みを記録（冪等化に使える。移行時は必ず一緒にコピー）。
- 現状、全体の「投稿停止」フラグ・モードは存在しない（`dryRun` は一部のAPI入力のみ）。

---

## 6. 移行手順

### 6.0 前提（承認後・着手前に確認）

- 新プロジェクト `shigotoku-buzzit-prod`: 課金（Blaze）有効化、必要API有効化（Cloud Functions, Cloud Build, Artifact Registry, Cloud Scheduler, Cloud Run, Eventarc, Secret Manager, Firestore, Identity Toolkit, Cloud Storage, 必要なら Generative Language）。
- 作業アカウントに両プロジェクトの権限を付与（旧は **読取・エクスポート権限のみ**で足りる）。
- 旧の現状を読取専用で採取（Firestoreのリージョン、ユーザー数、コレクション別件数、`scheduled` の `pending/processing` 件数、有効な `xScheduleRules`、`autoModeEnabled` ユーザー数）。

### 6.1 フェーズ

| フェーズ | 内容 | 旧への影響 |
|---|---|---|
| P0 | 採取・棚卸し、コード変更の承認 | なし（読取のみ） |
| P1 | 新プロジェクトの基盤構築（Firestore東京、Storage、Auth、Secret Manager、Webアプリ登録） | なし |
| P2 | コード・設定の変更（別ブランチ、投稿停止スイッチ追加、エイリアス分離） | なし |
| P3 | 新側へ **投稿停止状態**でデプロイ（`BUZZIT_PUBLISH_MODE=off`） | なし |
| P4 | リハーサル: マスク済みデータで通しテスト（§10） | なし |
| P5 | 本番切替: 旧の書込み停止→最終エクスポート→インポート→検証→ドメイン移管→Scheduler有効化 | 旧のSchedulerを**一時停止**（削除しない） |
| P6 | 観察期間（旧は残置・停止のみ）。問題なければ後日、別承認で整理 | — |

### 6.2 構成・CI の分離（重要）

`deploy/firebase.buzzit.json` は「共用Web（`shigotoku-web`）＋BuzzItアプリ＋Functions」を1ファイルに持つ。次のように分ける。

1. `.firebaserc` のエイリアス:
   - `web` = `shigotoku-prod`（コーポレート/LP。**CIのデプロイ先**）
   - `buzzit` = `shigotoku-buzzit-prod`（BuzzIt専用）
2. `firebase.web.json`（新設）: `shigotoku-web` のみ。`deploy:web`、`deploy:clipit-web`、`deploy:corporate-web`、`deploy:buzzit`、`deploy:all-with-clipit` の `--project buzzit` を `--project web` に変更。
3. `firebase.buzzit.json`: `buzzit-app`＋functions＋firestore＋storage のみ。
4. Hosting サイトID: `shigotoku-buzzit-app` は旧保持のため新規取得不可。新ID（例 `shigotoku-buzzit-app-prod`）を決める。旧サイトは削除せず残す。
5. `.firebaserc` の `targets` は **プロジェクトID単位**。`shigotoku-buzzit-prod` 側に `buzzit-app` target を追加。
6. GitHub Actions: `main` push で BuzzIt アプリ/Functions を自動デプロイしない設計を維持（現状CIはWebのみ）。BuzzIt を CI 化するなら別ジョブ・別認証（新プロジェクト用）。**`FIREBASE_TOKEN` の権限範囲を確認**。
7. 本リポジトリは `main` 直 push で CI が動く運用。**P2 の変更が `main` に入るタイミングで旧共用Webが意図せず再デプロイされないか**を確認（影響はコーポレートの再ビルドのみで、データ破壊はない）。

### 6.3 P5 本番切替（詳細）

```text
1. [旧] 告知（必要なら）。メンテナンス時間を決める。
2. [旧] Cloud Scheduler 3ジョブを「一時停止」（削除しない）
     firebase-schedule-buzzitScheduler / buzzitPublishWorker / buzzitWeeklyReport (asia-northeast1)
3. [旧] 進行中の処理が終わるのを待つ（processing 件数が0になるまで）。
4. [旧] 書込み停止の担保: API を 503 メンテナンス応答にする or
     旧Hostingの rewrite をメンテナンスページへ（旧Functionsは削除しない）
5. [旧] Firestore エクスポート → Cloud Storage（GCS）
     gcloud firestore export gs://<export-bucket>/<date> --project shigotoku-prod
6. [旧] Auth エクスポート
     firebase auth:export users.json --project shigotoku-prod
     パスワードハッシュのパラメータ（base64_signer_key 等）を Console の
     Authentication > Users > ︙ から取得して記録（Git に入れない）
7. [新] Auth インポート（UID・メール・パスワードハッシュ・プロバイダ情報を保持）
     firebase auth:import users.json --hash-algo=SCRYPT --hash-key=... ...
8. [新] Firestore インポート（先に空のDB＋インデックス＋ルールをデプロイ済み）
     gcloud firestore import gs://<export-bucket>/<date> --project shigotoku-buzzit-prod
9. [新] **投稿停止モードのまま**スモークテスト（§10）
10. [新] 新Hostingに独自ドメインを紐付け（旧から解除→新へ。DNS TXT/Aレコードは同じ
     Firebase Hostingの別サイトなので値の更新が必要な場合あり。短時間の切替瞬断が出る）
11. [新] 投稿停止モードを段階解除:  off → dry → live（§10）
12. [新] Scheduler の動作確認 → 24〜72時間監視
13. [旧] Scheduler は停止したまま保持（ロールバック用）
```

注意:
- Firestore インポートは「同じドキュメントIDは上書き」。新側にリハーサルデータがあれば**最終インポート前に新DBを空にする**（新プロジェクトなので削除は問題ない。旧では削除しない）。
- Storage の `uploads/**` は `gsutil rsync` / Storage Transfer で複製。DB内に旧バケットURLが保存されている場合は書換えスクリプトが必要（**URL保存の有無は要確認**）。
- 旧Firestoreがマルチリージョンや別リージョンでも、export/import は異なるロケーション間で可能。

---

## 7. 新Firestoreを東京（asia-northeast1）に構築する場合の影響

- **ロケーションは作成後に変更不可**。新プロジェクトでは最初に決める（これが唯一のチャンス）。デフォルトGCSバケット（Storage）のロケーションも同時に決める（東京推奨）。
- 旧のロケーションは**要確認**（`gcloud firestore databases describe`）。Functions は東京のため、旧が `nam5` 等の場合は **レイテンシが改善**（日本→米国往復の削減）する見込み。
- 料金: リージョン（単一）はマルチリージョンより安い傾向。ただし可用性SLAはマルチリージョンの方が高い（単一リージョン 99.99%、マルチ 99.999%）。BuzzIt の規模では単一東京で十分と判断（最終判断は承認事項）。
- データ移行: export/import はクロスリージョン可。GCSバケットは移行用に別途作成（新プロジェクト内、東京またはマルチ）。転送料は小額（データ量要確認）。
- インデックス: コード中の `collectionGroup` クエリ（`scheduled`、`xScheduleRules`、`xSeries`、`lineStepProgress`、`lineSources`、`apiKeys`、`members`）に必要。**データインポート前に `firestore.indexes.json` をデプロイ**し、ビルド完了を待つ。`xSeries`/`lineStepProgress`/`lineSources`/`apiKeys`/`members` の単一フィールドのコレクショングループ索引は fieldOverrides で定義されているか要確認（現行 fieldOverrides は3件）。
- Functions の `asia-northeast1` と同一リージョン → 呼出しレイテンシ・Egress 的に有利。
- 時刻・タイムゾーン: Scheduler は `Asia/Tokyo` 指定で、DBロケーションとは無関係。

---

## 8. Google Analytics（新プロパティID 567004739）への接続

### 8.1 現状

- 計測タグは `Analytics.astro`（`buzzit/landing-page` と `corporate-site`）にあり、`PUBLIC_GA_MEASUREMENT_ID` で `gtag('config', id)` を出力。
- **BuzzIt アプリ（React）には計測タグなし**。
- `deploy/build.config.mjs` は **1つの `GA_MEASUREMENT_ID` を全ビルドに配布**（現行はコーポレート/LP用の既存ID）。

### 8.2 注意点

- `567004739` は **GA4 プロパティID（数値）**。`gtag` に必要なのは**測定ID `G-XXXXXXXXXX`**。
- 取得: GA管理画面 → プロパティ 567004739 →「データストリーム」→ Webストリーム（無ければ作成）→ 測定ID。**測定IDをこちらで確認できないため、ご提供ください。**

### 8.3 接続方法（案）

| 方法 | 内容 | 推奨度 |
|---|---|---|
| A. Firebase と GA4 を連携 | Firebase Console →プロジェクト設定→統合→Google Analytics で、新プロジェクトを `567004739` にリンク。Webアプリ設定に `measurementId` が付く | 推奨（Firebase Auth/Hosting と整合） |
| B. gtag を BuzzIt アプリに追加 | `index.html` または初期化コードで `gtag('config', 'G-...')`。BuzzIt専用の測定IDを `VITE_GA_MEASUREMENT_ID` で注入 | A と併用可 |
| C. LP の BuzzIt ページ | LPは `shigotoku.com/buzzit`（旧 `shigotoku-web`）。BuzzIt専用プロパティに集計したいなら**ページ単位で別ID**にする仕組みが必要。現状は全ビルド共通ID | 要設計（計測を分けたいか確認） |

- 権限: プロパティ 567004739 に対し、連携作業者は **編集者以上**が必要。
- クロスドメイン: `shigotoku.com`（LP）→`app.buzzit.shigotoku.com`（アプリ）は別サブドメイン。同一プロパティで測る場合は GA4 のクロスドメイン設定（ストリーム設定の「ドメインを設定」）が必要。
- 個人情報: ユーザーID/メールをイベントに載せない。同意バナー・プライバシーポリシーの更新要否を確認。

---

## 9. Firebase Authentication（UID維持・プロバイダー・ログイン影響）

### 9.1 現状のプロバイダー

- メール/パスワード（作成・再設定・メール認証）
- Google（`signInWithPopup`、失敗時 `signInWithRedirect`）
- 匿名（デモ。FIREBASE-SPLIT.mdには「削除して問題なし」とある）
- 管理者判定: `getAuth().getUser` で email を参照（`BUZZIT_ADMIN_EMAILS`）。カスタムクレームの使用は検出されなかった（**念のため旧のユーザーで確認**）。

### 9.2 UID維持

- `firebase auth:export` → `auth:import` で **UID・メール・メール認証状態・パスワードハッシュ・外部プロバイダ連携**を保持できる。
- Firestore のドキュメントIDが UID（`users/{uid}`、`members/{uid}` 等）なので、**UID維持が必須**。維持できれば Firestore側の書換えは不要。
- パスワードハッシュ（SCRYPT）には旧プロジェクト固有のパラメータが必要（Console から取得）。これを誤るとパスワードログイン不可になる。**リハーサルで必ず検証**。
- 匿名ユーザーは移行対象外にしてよい（エクスポートに含まれても不要なら除外）。
- Google ログインのユーザー: Firebase が保持する Google の `federatedId` で紐付くため、新プロジェクトで Google プロバイダを有効化すればアカウント照合され **UID も維持**される。

### 9.3 ログインへの影響

| 項目 | 影響 |
|---|---|
| 既存セッション/IDトークン | **全て無効**（audience がプロジェクトに紐付く）。全員が再ログイン |
| パスワード | ハッシュ移行成功なら**そのまま**ログイン可。失敗時は再設定メール |
| Google ログイン | 新プロジェクトでGoogleプロバイダ有効化＋サポートメール設定。初回に同意画面表示の可能性（クライアントがFirebase管理の場合は通常変わらない） |
| 承認済みドメイン | 新プロジェクトに `app.buzzit.shigotoku.com` と `*.web.app/firebaseapp.com` を追加 |
| authDomain | 新 `shigotoku-buzzit-prod.firebaseapp.com`。リダイレクト方式は新ドメインを `__/auth/handler` に使う（カスタムドメインを authDomain にする方法もあるが今回は不要） |
| パスワード再設定メールの送信元・テンプレート | プロジェクト単位。新で再設定（件名・文面・Action URL・送信元ドメイン） |
| メール認証・再認証リンク | 旧の未使用リンクは無効 |
| API Key | 新Webアプリで新規発行。HTTPリファラ制限（`app.buzzit.shigotoku.com`、`*.web.app`）を設定 |
| メールの列挙保護/多要素 | 旧の設定を確認し同じにする（要確認） |

### 9.4 ロールバック時

- 旧Authは触らないので、旧へ戻せばそのままログイン可能。ただし新側で作成された新規ユーザー・変更したパスワードは旧に無い（§12）。

---

## 10. SNS 二重投稿防止と、投稿停止状態でのテスト設計

### 10.1 リスク整理

| # | シナリオ | 結果 |
|---|---|---|
| R1 | 新旧両方のSchedulerが有効なまま `scheduled` の `pending` を処理 | 同じ予約が2回投稿（トランザクションは別プロジェクト間では無力） |
| R2 | データコピー後、新側で機密トークンも有効 → 新Schedulerが投稿 | リハーサルで実SNSに投稿 / 実LINE友だちに送信 |
| R3 | `xSeries` の `xScheduleRules` が新旧で同時発火 | 同じスロットで二重投稿（`xScheduleFires` コピー漏れだと再発火） |
| R4 | インポート時点で `processing` のまま残ったジョブ | 旧が処理中のものを新が再処理 / または永久停滞 |
| R5 | 自動モード（`buzzitScheduler` 朝）が新旧両方で予約を生成 | 重複予約 |
| R6 | LPステップ配信 `lineStepProgress` が新旧両方で配信 | LINEの二重送信（実コスト・信頼影響） |
| R7 | Stripe 実鍵で新側のテストを実行 | 実決済（禁止事項） |
| R8 | Slack 通知（`slackWebhookUrl`）が新旧から二重 | 影響小だが顧客に見える |

現在 **SNS投稿は運用停止中**とのことなので、実際の `pending` ジョブは少ない/無い前提。ただし**自動モード有効ユーザーや有効な `xScheduleRules` が残っている可能性**があるため、P0 で採取する。

### 10.2 多層の防止策

**① 運用（切替順序）**
- 「旧Scheduler停止 → データ凍結 → 最終コピー → 新側は投稿停止で起動 → 検証 → 新側投稿有効化」の順番を厳守。
- 新側の Scheduler は、**最初のデプロイで有効化されるが `BUZZIT_PUBLISH_MODE=off` のため副作用ゼロ**にする。または Scheduler ジョブを作成後すぐ「一時停止」。

**② コード（承認後に実装・別ブランチ）— 全体スイッチ `BUZZIT_PUBLISH_MODE`**
- 値: `off`（既定）/ `dry` / `live`。**未設定は `off` とする（安全側）**。
- `off`: 5つの副作用点の手前で即 return しログのみ（`publishWorker` の投稿・`processDueStepProgress`・`richMenu`・Slack通知・メール）。`claimDueScheduledJobs` もステータスを `processing` に変えない（状態を汚さない）。
- `dry`: 処理は実行するが、外部API呼出しを**スタブ化**して `dryRunLog` に記録（実投稿しない）。ステータスは `pending` のまま、`dryRunAt` を記録。
- `live`: 現状と同じ。
- 対象は、実投稿/送信を行う各クライアント関数（X/Meta/LINE/GBP/Ayrshare/Buffer/Slack/Resend/Stripe）の共通ゲート。**個別関数に分散させず、1か所のラッパで制御**する。
- さらに環境識別 `BUZZIT_ENV=staging|prod` を持たせ、`live` は prod かつ明示許可でのみ有効にする。

**③ データ（マスキング）**
- リハーサル用インポート後、**Schedulerを有効化する前に**スクラブ処理を実行:
  - §3.3 の機密フィールドを全ユーザーで削除（またはダミーに置換）
  - `scheduled` の `pending`/`processing` を `paused_migration` に変更
  - `xScheduleRules` を `enabled=false`
  - `autoModeEnabled=false`
  - `lineStepProgress` を停止
  - `slackWebhookUrl` を削除
  - `stripeCustomerId` は残さない（Stripeテストモードの鍵を使う）
- スクラブは **新プロジェクトにのみ**実行。旧データは変更しない。

**④ 外部サービス側**
- Stripe: 新側の検証は **テストモードのキー**を使う。本番キー登録は P5 最終工程で。
- LINE: リハーサルではWebhook URL・チャネルトークンを一切登録しない。
- Meta/GBP/X: トークンが無ければ `assertConnectedForPublishMode` が「未連携」で落ちるため、実投稿は起きない（スクラブの安全網）。
- Ayrshare: 新側に `AYRSHARE_API_KEY` を入れない（コードは未設定だと `notify` にフォールバック）。

**⑤ 監視**
- 切替直後2時間は `buzzitPublishWorker` のログと、`scheduled.status in (published, failed)` の増分を確認。
- SNS側（X/Instagram）にも手動で投稿一覧を目視。

### 10.3 二重投稿防止の冪等化（任意・推奨）

- 投稿実行時に `users/{uid}/scheduled/{jobId}` へ `publishedExternalId` を保存し、**ジョブIDをSNSへ渡す冪等キー**（可能なAPIのみ）にする。
- `xScheduleFires` と `agentIdempotency` は**必ず本番切替時にコピー**する（再発火防止）。
- `processing` のまま `updatedAt` が一定時間より古いジョブは自動で `pending` へ戻さない（移行中は手動確認）。

### 10.4 テスト計画

| # | テスト | 環境 | 合格基準 |
|---|---|---|---|
| T1 | 新プロジェクト空の状態で API 起動、`/health` 的疎通 | 新（off） | 200系、エラー無し |
| T2 | サインアップ・ログイン（メール/Google）・パスワード再設定 | 新（off、テストユーザー） | 成功、`users/{uid}` 作成 |
| T3 | Authインポート検証: テスト用に旧から数ユーザーを選び、パスワードログイン | 新（off） | UID一致・ログイン成功 |
| T4 | Firestoreインポート整合: コレクション別件数・サンプルdocの一致 | 新（off、スクラブ後） | 件数差0 |
| T5 | 予約ジョブ作成→`BUZZIT_PUBLISH_MODE=off`でWorker実行 | 新 | ステータス不変、外部呼出し0（ログ・ネットワークで確認） |
| T6 | `dry` で Worker 実行 | 新 | `dryRunLog` に記録、外部呼出し0 |
| T7 | Stripe: テストモードでCheckout〜Webhook受信 | 新（Stripeテスト鍵） | `billing/webhook` で署名検証成功、実決済0 |
| T8 | LINE Webhook: 検証用の別チャネルでのみ | 新 | 本番友だちへの送信0 |
| T9 | Slack: テスト用ワークスペース/Webhookのみ | 新 | 本番通知0 |
| T10 | Storage: アップロード→公開URL→新バケット参照 | 新 | 参照可 |
| T11 | Hosting rewrite: `/api/**`・`/.well-known/**` が新Functionsへ | 新 | 200 |
| T12 | GA: `G-...` のリアルタイムレポートにイベント | 新 | 計測される |
| T13 | 切替直前: 新Schedulerが off で動作、旧Schedulerが停止済み | 両方 | 旧に実行ログなし |
| T14 | 切替後: `live` へ段階解除（`dry` → 低リスクユーザー1名で `live` → 全体） | 新 | 想定通り1回だけ投稿 |

---

## 11. リスク一覧と対策

| リスク | 影響 | 対策 |
|---|---|---|
| CIエイリアス付替えで共用Webが新へデプロイ | コーポレート消失・誤配置 | §6.2 でエイリアス分離、変更前にドライラン（`--dry-run` 相当の確認） |
| 二重投稿・二重配信 | 顧客のSNS/LINEに実害 | §10 の多層対策 |
| `AI_KEY_SECRET` 不一致 | 持込AIキーが使えなくなる | 旧と同値を登録。登録前に旧の値の所在を確認（値は報告しない） |
| パスワードハッシュパラメータ誤り | パスワードログイン不可 | リハーサルで検証、再設定メールの手順を用意 |
| 全員再ログイン | 一時的な問い合わせ増 | 事前告知、切替は利用が少ない時間 |
| Hosting サイトID・ドメイン衝突 | 公開断 | 新サイトID決定、ドメインは切替直前に移管（瞬断を許容） |
| Firestoreインデックス未構築 | クエリ失敗（FAILED_PRECONDITION） | インポート前にインデックスをデプロイ・完了確認 |
| Storage URL が旧バケット | 画像リンク切れ | DBのURL保存有無を調査、必要なら書換え |
| `GOOGLE_OAUTH_CLIENT_*` の所在（旧プロジェクト内） | 旧プロジェクト削除時に GBP 連携が壊れる | 当面旧に残す方針。将来、新プロジェクトでOAuthクライアント再作成＋ユーザー再連携 |
| `GEMINI_API_KEY` の所在・請求 | 課金・停止 | どのプロジェクトのキーか確認。スクリーンショットの `Default Gemini Project` 由来か要確認 |
| 旧Scheduler停止漏れ | 旧が投稿し続ける | 切替チェックリストに必須項目化 |
| 最終インポート後に旧へ書込み | データ欠落 | 旧API停止（503）、凍結時間を確保 |
| 東京Firestoreの移行コスト | 軽微 | 事前にデータ量を採取 |
| ShapeIt資源への誤変更 | 禁止事項違反 | **ShapeIt関連ファイル・コマンドに触れない**。デプロイは `--project` を毎回明示 |
| 新プロジェクトの IAM/SA | デプロイ失敗 | `firebase-adminsdk-*` のSAと実行SA（Cloud Functions/Scheduler/Secret Accessor）を事前付与 |

---

## 12. ロールバック手順

**原則: 旧プロジェクトの資源（Auth・Firestore・Storage・Hosting・Functions・Scheduler定義）は削除せず、Schedulerのみ停止して保持する。**

### 12.1 切替前（P1〜P4）
- 新プロジェクトを破棄するだけでよい（旧に影響なし）。

### 12.2 切替後・短時間（Scheduler有効化前）
1. 新の Hosting から独自ドメインを解除し、旧 `buzzit-app` サイトへ戻す。
2. 旧のメンテナンスを解除（rewrite を元へ）。
3. 旧の Scheduler 3ジョブを「再開」。
4. 新の Scheduler を「一時停止」し、`BUZZIT_PUBLISH_MODE=off`。
5. 新側データは破棄または保全（原因調査用）。

### 12.3 切替後・Scheduler有効化後
1. **先に新の Scheduler を停止**（二重投稿を防ぐため、旧再開より先）。
2. 新→旧の差分（切替後に新で発生した投稿・予約・ユーザー作成）を抽出。
   - `scheduled` の `status`、`posts`、新規 `users`、課金状態（Stripe側が正）。
3. 重要な差分のみ旧へ反映（手動/スクリプト）。投稿済みジョブは旧で `published` に更新し再投稿を防ぐ。
4. 旧のメンテナンス解除、ドメインを旧へ。
5. 旧の Scheduler を再開。
6. Stripe/LINE/Slack/Meta の Webhook・OAuth はドメイン不変のため設定変更不要。
7. ユーザーは再度ログイン（新の発行セッションは旧では無効）。

### 12.4 ロールバック判断基準（例）
- 予約投稿の二重/誤投稿が1件でも発生
- パスワードログイン失敗率が閾値超
- Stripe Webhook 失敗が継続
- 主要API（`/v1/auth/bootstrap` 等）のエラー率上昇

---

## 13. 必要な GCP 設定（新プロジェクト チェックリスト）

- [ ] プロジェクト作成・請求先紐付け（Blaze）、予算アラート設定
- [ ] API 有効化: Cloud Functions, Cloud Build, Artifact Registry, Cloud Run, Eventarc, Cloud Scheduler, Secret Manager, Firestore, Identity Toolkit, Cloud Storage, Firebase Hosting, Firebase Management
- [ ] Firebase 追加（Firebase コンソールでプロジェクトを Firebase 対応化）
- [ ] **Firestore 作成（Native、asia-northeast1）**
- [ ] **Storage 既定バケット（asia-northeast1）**
- [ ] Authentication: メール/パスワード、Google（サポートメール）、承認済みドメイン、メールテンプレート、（任意）匿名
- [ ] Webアプリ登録 → 設定値を `.env`/`build.config.mjs` に反映（APIキーにリファラ制限）
- [ ] Hosting サイト作成（新サイトID）、独自ドメインは**切替時**に紐付け
- [ ] Secret Manager: §4.1 の10件を登録（値は安全な経路で）、Functions SA に `Secret Accessor` を付与
- [ ] サービスアカウント: `firebase-adminsdk-*`、Cloud Scheduler 呼出しSA、デプロイ用SA。コードの `serviceAccount` を新SAに更新
- [ ] Firestore ルール・インデックス・Storage ルール デプロイ（データ投入前）
- [ ] GA4 連携（プロパティ 567004739）
- [ ] 監視: Cloud Logging の保持、エラー率アラート、Scheduler失敗アラート、請求アラート
- [ ] IAM: 担当者の権限（`roles/editor` ではなく最小権限）、`FIREBASE_TOKEN`／WIF の再設定
- [ ] 旧プロジェクト: 切替直前に Scheduler 3件を停止する権限を準備

---

## 14. 承認前に確認したい事項

1. 旧 Firestore のロケーション・データ量・ユーザー数（コンソールでの読取確認）
2. 旧に BuzzIt 以外が書き込む Firestore コレクションが無いか
3. GA4 の **測定ID（`G-...`）** と、BuzzIt用に LP/アプリを別計測にしたいか
4. `GOOGLE_OAUTH_CLIENT_*`、`GEMINI_API_KEY` が作成されているGCPプロジェクト
5. DBに旧バケットのURLが保存されているか
6. 旧の環境変数（`BUZZIT_ADMIN_EMAILS` ほか）の現行値
7. 切替の実施日時・メンテナンス許容時間、ユーザーへの告知方針
8. 新Hostingサイトの希望ID
9. コード変更（投稿停止スイッチ `BUZZIT_PUBLISH_MODE`、エイリアス分離）の承認

---

## 15. 次のステップ（承認後）

1. P0: 旧の読取専用採取（件数・設定の棚卸し）
2. P1: 新プロジェクト基盤構築（東京リージョン決定を含む）
3. P2: 別ブランチでコード・設定変更（投稿停止スイッチ、エイリアス分離、`serviceAccount` 更新）
4. P3〜P4: 停止状態でデプロイ、リハーサル（スクラブ済みデータ）
5. 本番切替の日程確定 → P5 → P6

> 現段階で行ったのはリポジトリの読取調査と本書の作成のみ。デプロイ、旧資源の変更・削除、ShapeIt資源の変更、SNS実投稿、Stripe実決済は一切行っていない。
