# BuzzIt 独立GCP移行 計画書（第4版・実装反映）

- 作成日: 2026-12-03（v4 更新: 2026-12-03）
- 位置づけ: 第3版への回答に基づき**ブランチ `feature/buzzit-gcp-independence` で実装した内容を反映**した計画
- 状態: **ローカル実装・ローカルテストのみ。main への push・デプロイ・IAM/Secret/CORS変更・DNS変更・データ移行・Scheduler作成/再開・SNS実投稿・実決済は未実施**
- 実装の詳細・テスト結果・未解決事項は `BUZZIT_IMPLEMENTATION_REPORT.md`、IAM/CORS コマンド案は `BUZZIT_IAM_CORS_PROPOSAL.md`

## v4 での変更点（要約）

| 領域 | v3 | v4（実装済み） |
|---|---|---|
| 接続設定 | 計画 | API/アプリ/deploy を `shigotoku-buzzit-prod` に分離。Web APIキーは**コミットせず** `BUZZIT_FIREBASE_API_KEY` / `VITE_FIREBASE_API_KEY` で注入（未提供のため旧キーへのフォールバックを撤去） |
| 外部副作用ゲート | フラグ設計 | `effectFetch` に全外部通信を集約。4フラグ（`BUZZIT_PUBLISH_MODE`/`BUZZIT_EXTERNAL_READ_ENABLED`/`BUZZIT_AI_ENABLED`/`BUZZIT_BILLING_ENABLED`）は独立条件・未設定/不正は拒否。生fetch禁止の静的検査 `npm run check` |
| Scheduler | 方針 | off 時は claim 自体を呼ばず終了。静的テストで不変条件を固定。初回デプロイは `buzzitApi` のみ（`deploy:buzzit-api`）、Scheduler 3関数は `deploy:buzzit-scheduler` を別承認で |
| メディア | 設計 | `/api/media`（非公開 `a/{assetId}`＝認証＋テナント検証、公開 `p/{publicId}`＝推測不能ID・失効可・約300秒キャッシュ）。Range/HEAD/ETag/レート制限。Storage は非公開のまま（PAP Enforced維持）。外部投稿直前に短寿命の公開URLへ変換 |
| Storage Rules | 提案 | `storage.buzzit.rules` を deny-all に。直アップロードは署名付きURL（サイズ・Content-Type・期限制限） |
| GA4 | 設計 | `analytics.ts`（gtagのみ・手動 page_view・正式ホストのみ・パス/タイトルをサニタイズ）。測定IDは `deploy/build.config.mjs` の `BUZZIT_GA_MEASUREMENT_ID`（コーポレート/LP用 `GA_MEASUREMENT_ID` と分離） |
| CI/CD | 設計 | **方針変更: GitHub Actions/WIF は使わずローカルデプロイが標準**（`deploy/scripts/deploy-buzzit-local.mjs`。下記「ローカルデプロイ」）。`deploy-buzzit.yml` は削除。`.firebaserc` に `web`(旧)/`buzzit`(新) を分離し、共有Webの自動デプロイが BuzzIt 新環境に触れないように。一括デプロイから BuzzIt を除外 |
| データ移行 | 設計 | `migrate-from-legacy.mjs`（許可リスト・dry-run既定・ソース書込不可・UID/参照整合・ダイジェスト検証）と `filter-auth-export.mjs`。**未実行** |
| 保留方針 | `needs_review` 検討 | 既存型・UI互換のため新ステータスは導入せず、`draft`/`cancelled`/`failed` ＋ `migrationHold` メタで保留 |
| Secret分離 | 提案 | AI鍵は新規暗号化を `AI_KEY_SECRET` のみ、復号は旧 `STRIPE_WEBHOOK_SECRET` へフォールバック（既存暗号文互換） |
| Firestore索引 | 未整理 | `lineStepProgress(status,nextSendAt)` と `members.userId` / `apiKeys.hash` のコレクショングループ設定を追加 |

## v4 追記: 旧環境の実測結果（確定）

| 項目 | 実測 |
|---|---|
| posts / scheduled | 39 件 / 2 件（published 1・failed 1・pending 0・processing 0） |
| agentIdempotency | 1 件（**二重実行防止のため移行対象**。内容を変えず移行） |
| snsRules / xScheduleRules / xScheduleFires / lineStepProgress / userAiKeys | すべて 0 件 |
| 有効なX自動投稿ルール / autoModeEnabled=true | 0 / 0 人 |
| Storage | 732,309 バイト（変化なし） |
| Scheduler | 3 件すべて PAUSED（再確認済み。再開しない） |
| Auth ユーザー | 合計 2（BuzzIt 利用者は Firestore の UID 照合で特定） |
| 複合インデックス | scheduled(status,scheduledAt)・xScheduleRules(enabled,timeHHMM)（COLLECTION_GROUP, READY） |
| 単一フィールド | apiKeys/hash・xScheduleRules/enabled・xSeries/dueCheckAfter（COLLECTION＋COLLECTION_GROUP） |

方針への反映:
- 予約2件は**履歴として移行し既存ステータスを維持**（published/failed は自動再実行しない。テストで固定）。pending/processing は 0 件のため保留処理は発動しないが、安全策として残す。予約は新環境でもフラグ off では実行されない。
- データが小規模のため、許可リスト方式の選別移行を継続。旧環境は読取のみ（インデックス追加・変更なし。scheduled の status 集計は旧インデックス不足で失敗したため、スクリプトは直接読取で検証する）。
- インデックス: `deploy/firestore.indexes.json` は旧の複合2件・単一3件を維持し、既存クエリに必要な `lineStepProgress(status,nextSendAt)`、`members.userId` を新環境にのみ追加（旧環境へは適用しない）。
- Auth: 2 ユーザーを Firestore 由来の UID 集合と照合し、BuzzIt 関連のみ `auth:import` 対象にする。**UID・プロバイダー・カスタムクレーム・パスワードハッシュは加工せず保持**（テスト済み）。匿名は除外。旧 Auth ユーザーは削除しない。
- userAiKeys は 0 件のため AI 鍵フォールバック復号は実質不要（互換コードは維持）。


## v4 追記: ローカルデプロイ（標準方式）

方針: GitHub Actions による自動デプロイは必須としない（料金・利用制限）。Cursor で開発 → GitHub で版管理 → **ローカルPCでビルド・テスト・デプロイ**。認証は Google ユーザー認証（`gcloud auth login` / `firebase login`）のみで、SA 鍵(JSON)は使わない。GitHub Actions・WIF の新規設定は保留（`docs/BUZZIT_IAM_CORS_PROPOSAL.md` §4 の WIF は参考として残すが実行しない。`buzzit-deployer` SA は当面使わず、デプロイ担当者のユーザーアカウントに必要ロールを付与する）。

### スクリプト `deploy/scripts/deploy-buzzit-local.mjs`（Windows/macOS 共通・Node 22）
`cd deploy && node scripts/deploy-buzzit-local.mjs --target <rules|api|app|scheduler> [--dry-run] [--allow-dirty] [--health-url URL]`（`npm run deploy:buzzit:local -- --target api` でも可）

| # | 処理 | 内容 |
|---|---|---|
| 1 | プロジェクト確認 | `assert-buzzit-project.mjs`（`.firebaserc`/`firebase.buzzit.json` が `shigotoku-buzzit-prod` のみ・旧/他製品IDの混入で中止）。投稿・外部取得・AI・決済フラグが有効設定なら中止 |
| 2 | 認証確認 | gcloud / firebase のログインアカウントを表示。SA鍵を指す `GOOGLE_APPLICATION_CREDENTIALS` は中止 |
| 3 | Git | ブランチ・コミットID・差分表示。未コミットは既定で中止（`--allow-dirty` で記録に dirty を残す） |
| 4 | 型検査・テスト | `npm run check` / `npm test`（失敗＝中止） |
| 5 | ビルド | API `tsc`、app は `tsc -b && vite build` |
| 6 | 承認 | プロジェクトIDの手入力。`scheduler` は追加で `DEPLOY SCHEDULER`。承認の自動化オプションなし |
| 7 | デプロイ | `npm run deploy:buzzit-*`（内部でも再度プロジェクト検査） |
| 8 | ヘルスチェック | `/health` が `ok` かつ `publishMode=off・externalRead/ai/billing=false` を確認。違えば異常終了 |
| 9 | 記録 | `deploy/deploy-logs/buzzit-deploys.jsonl`（日時・バージョン・コミット・アカウント・結果。Git管理外） |
| 10 | ロールバック | 直前成功コミットと対象別の戻し手順を表示 |

### 手順（初回〜）
0. 前提: `npm ci`（`buzzit/api`、`buzzit/app`、`deploy`）、`gcloud auth login`、`firebase login`、担当者アカウントへのロール付与（別承認で実施）。Web APIキー: `$env:BUZZIT_FIREBASE_API_KEY="..."`（PowerShell）／`export BUZZIT_FIREBASE_API_KEY=...`（macOS）。
1. `--dry-run` で 1〜6 を確認 → 2. `--target rules` → 3. `--target api`（buzzitApi のみ。Scheduler 関数は含まない）→ 4. `--target app` → 5. `*.web.app` で動作確認 → 6. Scheduler は別工程・別承認（`--target scheduler`、作成後 PAUSED 確認、再開も別承認）。
- **本番デプロイは別途承認を得るまで実行しない**（今回は dry-run のみ実施）。

### GitHub Actions の現状調査
| ワークフロー | トリガ | 内容 | BuzzIt新環境への影響 |
|---|---|---|---|
| `deploy.yml` | main への push、毎日 5:30 JST の cron、手動 | `deploy:all-with-clipit` → `deploy:clipit-web`：**共有Web(shigotoku-web)を旧 `shigotoku-prod` へ**（`--project web`、`FIREBASE_TOKEN`） | なし（`firebase.web.json` のみ。BuzzIt の Functions/Hosting/Rules は含まない）。ただし自動実行は残存＝停止要否は別判断 |
| `ci.yml` | main 以外の push・PR・手動 | テストのみ、デプロイなし | なし |
| `os-ci.yml` | Shigotoku OS 用 | デプロイなし | なし |
| `deploy-buzzit.yml` | （今回追加していた） | **削除済み** | — |

→ BuzzIt を自動デプロイする仕組みは存在しない。`deploy.yml`（コーポレートの共有Web・旧プロジェクト）は今回変更していない。停止するかはご判断ください（停止しても `deploy:web` でローカルから配備可能）。
> 以下の本文は第3版の設計。実装で変わった点は上表と実装報告書を優先する。
- 秘密情報（Secret値・トークン・秘密鍵）は記載しない
- ShapeIt（`shapeitApi` 含む）、Runwith、コーポレート、Core の資源は変更しない

## 凡例
- ✅ 確認済み（コード／ご提供情報）　❓ 未確認（実測が必要）　⚠️ 要判断　🔒 安全制約

---

## 0. 確定した前提

| 項目 | 内容 |
|---|---|
| 新プロジェクト | `shigotoku-buzzit-prod`（Shigotoku BuzzIt Prod） |
| 旧プロジェクト | `shigotoku-prod`（**削除しない・変更しない**） |
| URL | https://app.buzzit.shigotoku.com（切替は別承認。今回はDNS変更なし） |
| リージョン/実行環境 | asia-northeast1／Node.js 22／Functions 第2世代／Hosting + Functions 構成を維持 |
| Firestore（新） | asia-northeast1、Native、削除保護・PITR有効 |
| Storage（新） | `shigotoku-buzzit-prod.firebasestorage.app`、**公開アクセス防止 Enforced（解除しない）** |
| Auth（新） | Google・メール/パスワード有効、**匿名は無効のまま**（匿名はAPIが拒否するため不要。調査で確認済み） |
| Secret（新） | 既存10項目をv1で複製済み・内容一致確認済み。**再登録・再発行しない** |
| GA4 | プロパティ `567004739`、ストリーム `16468876196`、測定ID `G-JD9J8PELR8`、Firebase連携済み |
| 旧Firestore | `nam5`、トップレベル8種・21文書 |
| 旧Scheduler | 3件すべて停止済み（**再開しない**） |

---

## 1. 公開方式（Hosting + Functions Gen2 維持）

### 1.1 Hosting サイトID
- 候補: `shigotoku-buzzit-prod`。Firebase プロジェクト作成時に **既定サイト（ID = プロジェクトID）が自動作成されている可能性が高く**、その場合は新規作成不要で、そのまま使える（`shigotoku-buzzit-prod.web.app`）。
- ❓ 確認（読取）: `firebase hosting:sites:list --project shigotoku-buzzit-prod`。
- 旧の `shigotoku-buzzit-app` は旧が保持。新で再利用不可。旧サイトは残置する。
- 独自ドメイン `app.buzzit.shigotoku.com` は切替当日まで旧に接続したまま。**新サイトへの接続は別承認**。

### 1.2 構成
- `firebase.buzzit.json` を BuzzIt 専用（`buzzit-app` + functions + firestore + storage）にし、共用Web（`shigotoku-web`）は別ファイル `firebase.web.json` に分離（§9）。
- rewrite は維持: `/api/**`・`/.well-known/**` → `buzzitApi`（asia-northeast1）、その他は SPA。
- 既存UI・UX・機能は変更しない。変更が入るのは、設定値・サービスアカウント・メディアURL生成・計測タグ・投稿停止ゲートのみ。

---

## 2. 画像公開方式の設計（Storage公開アクセス防止は解除しない）

### 2.1 課題（再掲）
現コードは `https://storage.googleapis.com/<bucket>/uploads/...` を公開URLとして発行し、外部サービスがこのURLを取得する。公開アクセス防止が有効な新バケットでは取得できない。

### 2.2 外部サービスごとの取得要件（✅ コードから）
| 取得者 | 必要なもの |
|---|---|
| Meta（Instagram/Facebook/Threads） | **外部から取得可能な公開 HTTPS URL** |
| Ayrshare | 同上 |
| Google ビジネス（GBP） | 同上 |
| LINE（画像メッセージ・リッチメニュー） | 同上（HTTPS） |
| X | サーバーが一度取得して X へアップロード（`uploadMediaSimple`）。**サーバー側で直接読めばよい**（公開URL不要） |
| ブラウザ表示（アプリ） | 公開URL（`<img src>`） |

### 2.3 方式案
| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| **A（推奨）: 自ドメイン経由の配信** | `https://app.buzzit.shigotoku.com/api/media/<storagePath>` を `buzzitApi` が Admin SDK で読み取り配信。`Cache-Control: public, max-age=31536000, immutable`（Hosting CDN が `/api/**` のキャッシュ可能な応答をエッジにキャッシュ）。バケットは非公開のまま | PAP維持、URLが安定（ドメイン固定）、バケット名への依存が消える、既存の4関数構成のまま（関数追加なし） | Functionsの応答サイズ・時間の制約（大容量動画は要検証）、初回アクセス時のFunctions負荷 |
| B: 公開専用の別バケット | `uploads` 用に別バケット（PAP非適用・UUID名・ライフサイクル削除）。主バケットは非公開のまま | 大容量に強い・実装が単純 | 「公開バケット」が新たに存在する（方針上の判断）。バケット追加の承認が必要 |
| C: 署名付き読取URL | 期限付きURLを発行 | 非公開維持 | 外部サービスの取得・再取得のタイミングで期限切れ。保存URLが失効 |
| D: Cloud CDN＋HTTPS LB（バックエンドバケット） | | 本格的 | 構成が重く、今回の「構成維持」に反する |

**推奨は A**（動画の大容量が問題になる場合のみ、動画だけ B を併用）。実装内容（承認後）:
1. `GET /api/media/*`（`buzzitApi`）: `uploads/` 配下のみ許可、パストラバーサル拒否、Content-Type と ETag を付与、`HEAD` 対応、Range 対応（動画）、認証なし（URLは推測不能なUUID）。
2. `storage.ts` の返却値: `publicUrl` を `${BUZZIT_MEDIA_BASE_URL}/api/media/<storagePath>` にする。`BUZZIT_MEDIA_BASE_URL` 未設定時は `https://app.buzzit.shigotoku.com`。
3. **DBには `storagePath` も保存**（新規データ）。URLはパスから組み立てられるようにして、今後バケット名・ドメイン変更に強くする。
4. リハーサルでは `BUZZIT_MEDIA_BASE_URL` を `*.web.app` にして検証（独自ドメインは旧のため）。
- ❓ 実測が必要: 旧Storageは **732,309バイト**と小規模（動画は無い、または極少）。Functions応答上限（Cloud Run の応答 32MB 制約）の影響は現状軽微。将来の大容量動画は別途B併用を検討。
- Storage Rules（`uploads` read:true / write:false）は Firebase SDK 用で、PAP と併存しても害はない。変更しない。

### 2.4 既存URLの書換え
- 新側へコピーしたデータのうち、`scheduled.mediaUrls`・`posts`・その他に含まれる旧バケットURL（`storage.googleapis.com/shigotoku-prod.firebasestorage.app/uploads/...`）を `${BASE}/api/media/uploads/...` に書換え。
- 旧の投稿済み履歴は、旧バケットURLのままでも旧バケットが存続する限り参照可能（書換えは移行データ側のみ）。
- 書換え対象フィールドは**実データの全文走査（読取）で洗い出す**（❓）。

---

## 3. Google Analytics（BuzzItアプリ専用ID）

### 3.1 方針
- コーポレート・LPの既存GA4（旧設定・`PUBLIC_GA_MEASUREMENT_ID`）は**変更しない**。
- BuzzItアプリ専用に `G-JD9J8PELR8`（測定IDは公開情報。Secret不要）を設定。

### 3.2 実装設計（承認後）
- ビルド変数: **`VITE_GA_MEASUREMENT_ID`**（アプリ専用）。`deploy/build.config.mjs` に `BUZZIT_GA_MEASUREMENT_ID` を新設し、BuzzItアプリのビルドにのみ渡す。**既存の `PUBLIC_GA_MEASUREMENT_ID` はLP/コーポレート用のまま**。
- 方式は **gtag.js 1系統のみ**を採用（`firebase/analytics` の `getAnalytics()` は呼ばない）。Firebaseの `measurementId` を設定ファイルに含めても、SDK初期化しなければ二重計測にならない。
- 実装場所は `app/src/lib/analytics.ts` の1モジュール。`gtag('config', id, { send_page_view: false })` として、**SPAのルート変更時に `page_view` を1回だけ送信**（React Router のロケーション監視）。
- 重複防止: スクリプト読込は1回（`document.getElementById` で存在確認）、HMR・再マウントでの再初期化を防止、LPが同一ページに埋め込まれない（アプリは別オリジン）ことを確認済み。
- 送信データ: ページパス・タイトルのみ。**UID・メール・店舗名・トークン等をパラメータに含めない**（URLにクエリで個人情報が入る画面は `page_location` を整形）。
- CSP: `app/index.html` と Hosting ヘッダーのCSPは `upgrade-insecure-requests` のみで gtag を妨げない。将来CSPを厳格化する場合は `googletagmanager.com`・`google-analytics.com` を許可。
- 環境ゲート: リハーサル（`*.web.app`）では `debug_mode` を有効にし DebugView で確認。本番ホスト名以外のトラフィックは GA 側のデータフィルタ（内部トラフィック/開発データ）で除外する案も併用。
- クロスドメイン: LP（`shigotoku.com`、旧GA）とアプリ（新GA）は別プロパティのため、リンカー設定は不要。同一ユーザーの導線追跡が必要な場合のみ別途設計。
- ❓ 要確認: 同意（Cookie）バナー・プライバシーポリシーへのGA記載。

---

## 4. Secret Manager（権限の限定設計）

### 4.1 前提
- 10項目は複製済み・照合済み。**再登録しない**。値は表示しない。
- ⚠️ F9（`AI_KEY_SECRET` 未設定時は `STRIPE_WEBHOOK_SECRET` を鍵に代用）: 旧に `AI_KEY_SECRET` が存在するなら現状維持で問題なし。複製元に `AI_KEY_SECRET` が含まれているため、**旧でも設定済み**の可能性が高い。❓ 旧で `userAiKeys` が暗号化された時点の鍵がどちらだったか（旧 users は2件のため、`userAiKeys` が0〜2件の想定）。復号テストで確認する（値は出力しない）。

### 4.2 `buzzit-runtime` へのシークレット単位の付与（`roles/secretmanager.secretAccessor`、Secret個別に付与。プロジェクト全体には付与しない）

| Secret | buzzitApi | publishWorker | scheduler | weeklyReport | 備考 |
|---|---|---|---|---|---|
| `GEMINI_API_KEY` | ○ | ○（トレンド・生成） | ○ | △ | 運営AI |
| `AI_KEY_SECRET` | ○ | ○ | ○ | △ | 暗号化キー（認証ミドルウェアが参照） |
| `AYRSHARE_API_KEY` | ○ | ○ | ○（自動モード判定） | — | |
| `META_APP_ID/SECRET` | ○ | ○ | — | — | |
| `GOOGLE_OAUTH_CLIENT_ID/SECRET` | ○ | ○ | — | — | |
| `SLACK_SIGNING_SECRET` | ○ | — | — | — | `/v1/slack/events` のみ |
| `STRIPE_SECRET_KEY` | ○ | — | — | — | |
| `STRIPE_WEBHOOK_SECRET` | ○ | — | — | — | |

- ✅ ランタイムSAは1つ（`buzzit-runtime`）なので、Secretアクセス権は4関数の**和集合**になる。関数ごとの最小化には、**コード上のバインド（`functionSecrets`）を関数別に絞る**（アクセス権は和集合のままだが、不要な Secret が実行環境にマウントされない）。
- さらに厳格にする場合は、Scheduler系3関数用の別ランタイムSA（Stripe・Slackを持たない）を追加する案。SA追加は承認事項（現在は3件で足りる構成を優先）。
- Secret へのアクセス付与は **`gcloud secrets add-iam-policy-binding <名前> --member=serviceAccount:buzzit-runtime@... --role=roles/secretmanager.secretAccessor`** をSecret単位で実行（コマンド例。実行は承認後）。
- Deployer には Secret の **値の読取権限を与えない**（`secretmanager.versions.access` なし）。デプロイは Secret 参照の宣言のみ。

---

## 5. サービスアカウントの必要権限

### 5.1 `buzzit-runtime`（準備済み: Firestore・Storage・Logging・Monitoring の基本権限）
| 権限 | 範囲 | 理由 | 状態 |
|---|---|---|---|
| Firestore: `roles/datastore.user` | プロジェクト | CRUD | 付与済み |
| Storage: `roles/storage.objectAdmin` | **バケット限定**（`shigotoku-buzzit-prod.firebasestorage.app`） | アップロード・読取（`/api/media`）・削除 | 付与済み（範囲を確認） |
| `roles/secretmanager.secretAccessor` | **Secret個別**（§4.2） | Secret参照 | 要付与 |
| `roles/firebaseauth.viewer` | プロジェクト | `getUser` / `getUserByEmail`（読取のみ。コードは作成・更新・削除を行わない） | **要付与**（準備済み一覧に無い） |
| `roles/iam.serviceAccountTokenCreator` | **自分自身（`buzzit-runtime`）にのみ** | 署名付きアップロードURL（`getSignedUrl` が `signBlob` を使用） | **要付与** |
| Logging/Monitoring | | ログ・メトリクス | 付与済み |

### 5.2 `buzzit-scheduler`
- 役割: Cloud Scheduler が Gen2（Cloud Run）サービスを呼び出す際の **OIDC 呼出しID**。Firestore・Storage・Secret の権限は**付与しない**。
- 権限: `roles/run.invoker` を、**3つの Scheduler 関数の Cloud Run サービス単位**（`buzzitscheduler`, `buzzitpublishworker`, `buzzitweeklyreport`）にのみ付与。プロジェクト全体には付与しない。
- ❓ 要検証: Firebase CLI / `firebase-functions` v6 の `onSchedule` が、ジョブの呼出しSAをどう決めるか（SA指定オプションの有無、既定SA）。**Scheduler ジョブは Functions のデプロイ時に自動作成されるため、デプロイ後にジョブのOIDC SAを読取で確認**し、想定と異なる場合は次のいずれか: (a) `buzzit-scheduler` を呼出しSAとして使えるようジョブ側を手動設定、(b) 自動作成されたSAに対し上記 `run.invoker` を付与。いずれも**ジョブは作成直後に停止状態**にしてから行う（§7）。
- Cloud Scheduler サービスエージェントに `buzzit-scheduler` へのトークン作成権限（Googleが既定で付与する範囲）。
- Deployer が `buzzit-scheduler` を指定できるよう、Deployer に当該SAへの `roles/iam.serviceAccountUser`。

### 5.3 `buzzit-deployer`（CI/CD。WIFで借用。**鍵は作成しない**）
| 権限 | 範囲 | 理由 |
|---|---|---|
| `roles/firebasehosting.admin` | プロジェクト | Hosting リリース |
| `roles/cloudfunctions.developer` | プロジェクト | Functions デプロイ |
| `roles/run.developer` | プロジェクト | Gen2 の基盤（Cloud Run）の更新 |
| `roles/cloudscheduler.admin` | プロジェクト | Scheduler ジョブ作成・更新 |
| `roles/firebaserules.admin` | プロジェクト | Firestore/Storage ルール |
| `roles/datastore.indexAdmin` | プロジェクト | インデックスのデプロイ |
| `roles/artifactregistry.writer` | リポジトリ（`gcf-artifacts`） | ビルド成果物 |
| `roles/cloudbuild.builds.editor` | プロジェクト | Gen2 のビルド起動 |
| `roles/iam.serviceAccountUser` | **`buzzit-runtime` と `buzzit-scheduler` に対してのみ** | SAを関数に指定 |
| `roles/serviceusage.serviceUsageConsumer` | プロジェクト | Firebase CLIのAPI利用 |
| `roles/secretmanager.viewer` | プロジェクト（メタデータのみ） | Secretバインド検証 |

- **付与しない**: `roles/owner`、`roles/editor`、Secretの値の読取、Firestore/Storage の読取書込、`roles/iam.serviceAccountKeyAdmin`、Authentication の管理。
- ❓ 実測で調整: Gen2 デプロイで不足が出た場合に限り、最小限を追加（毎回ログで理由を確認）。`allUsers` への `run.invoker`（`buzzitApi` を Hosting から公開）は、**初回のみ管理者が実施**し Deployer には `run.admin` を与えない案を推奨。
- WIF（Workload Identity Federation）:
  - プール/プロバイダ: GitHub OIDC。**属性条件でリポジトリ（`<org>/<repo>`）と、保護されたブランチ／環境を限定**（例: `assertion.repository == '...' && assertion.ref == 'refs/heads/main'` ＋ GitHub Environment `buzzit-prod` の承認）。
  - `buzzit-deployer` に `roles/iam.workloadIdentityUser` をプリンシパルセット（リポジトリ）に付与。
  - Secret（`FIREBASE_TOKEN` 等の長期トークン）はBuzzIt用ワークフローでは使わない。

### 5.4 作業者（人）
- 旧環境は**読取専用**（`roles/viewer` 相当＋ `firebaseauth.viewer`、`datastore.viewer`、`storage.objectViewer`）。旧に書込み権限を付与しない。
- 移行作業用の一時権限は作業終了後に削除。

---

## 6. 旧環境の実測と、データ移行の再設計

### 6.1 実測（ご提供）
| コレクション | 件数 | 区分 | 扱い |
|---|---|---|---|
| `users` | 2 | BuzzIt | **移行** |
| `accounts` | 2 | BuzzIt | **移行** |
| `stores` | 3 | BuzzIt | **移行** |
| `personas` | 6 | BuzzIt | **移行**（配下 `members`/`accounts`/`auditLogs` 含む） |
| `oauthClients` | 2 | BuzzIt（MCP） | **移行**（クライアント登録の維持） |
| `oauthStates` | 4 | 一時 | **移行しない**（短寿命のOAuth往復用） |
| `systemState` | 1 | BuzzIt運用カーソル | **移行しない**（インサイト同期の位置情報。新で初期化） |
| `runwith_users` | 1 | **Runwith** | **対象外・触れない**（保護） |

- 旧 Storage は 732,309 バイト（小規模）。
- ⚠️ 旧 Firestore は **Runwith など他製品のデータが同居**している（`runwith_users`）。Firestore 全体の export/import は禁止（**採用しない**）。
- ❓ トップレベル21文書の**配下のサブコレクション**は未集計（`users/{uid}/scheduled`、`posts`、`xScheduleFires` など）。件数と、`oauthStates` の期限、`systemState` の内容を読取で確認する。

### 6.2 移行方式: **許可リスト方式の選別スクリプト**
データは極小（21文書＋サブコレクション）のため、`gcloud firestore export/import` ではなく、**読取専用の資格情報で旧を読み、許可リストに基づき新へ書込むスクリプト**とする（`nam5`→`asia-northeast1` のロケーション差も吸収）。

設計:
1. **旧は読取専用**: 作業者のユーザー資格情報（ADC）または WIF の短期認証。旧への書込み権限を持たない。**鍵ファイルは作らない**。
2. **許可リスト**: コレクションパスの明示列挙（§6.1「移行」）。`runwith_*`、`oauthStates`、`systemState` と、許可リストに無いパスは**コード上で読まない**（デフォルト拒否）。
3. **サブコレクション**: 許可した親の配下は再帰的に取得し、未知のサブコレクション名があれば**停止して報告**（無条件コピーしない）。
4. **ドライラン**: 既定はドライラン（件数・パス・サイズ・書換え予定フィールドを出力するだけ。値は出力しない／機密フィールドはマスク）。
5. **冪等**: 新側ドキュメントIDは旧と同一。書込みは `set`（既存と差分がある場合は報告して停止、上書きは明示フラグのみ）。
6. **付与メタ**: `migratedFrom: 'shigotoku-prod'`、`migratedAt`。
7. **変換**:
   - メディアURLの書換え（§2.4）
   - 機密フィールド: **リハーサルでは除去またはダミー**、本番切替時のみ原本（§8）
   - タイムスタンプ型は保持
8. **検証**: パス別件数一致、ハッシュ（フィールド値の正規化ダイジェスト）一致、参照整合（`members` の uid が Auth に存在、`stores.accountId` が `accounts` に存在、`personas.members` と `users` の対応）。
9. **実行場所**: 手元PC（承認後）。結果レポートはGit管理外。

### 6.3 予約・投稿履歴・冪等性の整合
| データ | 方針 |
|---|---|
| `scheduled`（`published`/`notified`/`failed`/`draft`/`pending_approval`） | そのまま移行（履歴の維持）。`publishResults` と `externalId` を保持 |
| `scheduled`（`pending`/`processing`） | 移行するが、**本番有効化の前に1件ずつレビュー**。`processing` は停止中のSchedulerによる**取り残し**の可能性があるため自動再処理しない。過去日時の `pending` は自動投稿せず、`needs_review` に変更して手動判断（移行後の新データのみ変更。旧は不変） |
| `posts`, `postInsights`, `insightsDaily` | そのまま移行 |
| `xScheduleFires`（`{ruleId}_{slotKey}`） | **必ず移行**（再発火防止） |
| `agentIdempotency` | **必ず移行** |
| `xSeries`/`items`、`xScheduleRules` | 移行。`xScheduleRules.enabled` は新で**初期は false**（有効化は投稿停止解除時に個別判断） |
| `lineStepProgress`, `lineDeliveries` | 移行。`pending` の進行は停止のまま（配信再開は別承認） |
| `tracking` | 配布済みリンクを維持するため移行（移行元は旧のトップレベル一覧に**無い**ので該当データなし。サブ構造は実測❓） |
| `usage`（月間AI使用量） | 移行（当月分の整合） |

### 6.4 Auth ユーザー
- **対象UIDの特定**（読取のみ）: 
  1. `users` のドキュメントID（2件）
  2. `accounts.ownerUid`、`accounts/*/members`、`stores/*/members`、`personas/*/members` に現れるUID
  3. 上記に `runwith_users` のUIDが含まれるか照合（Runwith専用UIDは対象外。BuzzIt側にも属する場合は移行対象とするが、**旧Authのユーザーは変更しない**）
- `firebase auth:export`（読取）→ **ローカルで対象UIDのみに絞込み** → `auth:import`（新）。エクスポートファイルにはハッシュが含まれるため、暗号化ディスク上で扱い、作業後に安全に削除。**Git管理外**。
- 匿名ユーザーは除外。Runwith のユーザーは除外。
- ハッシュ設定（SCRYPT パラメータ）は旧 Console の値を使用。値は記録・共有しない。
- メール確認状態（`emailVerified`）を維持（パスワードユーザーはAPIが確認済みを要求）。
- 検証: UID一致、`users/{uid}` の紐付け、パスワードログイン（テストユーザー）、Googleログイン。
- 対象は数名規模の見込み（`users` は2件）。❓ 旧Auth全体の件数・BuzzIt/Runwith/匿名の内訳。

---

## 7. 投稿・決済・外部副作用の停止設計（`BUZZIT_PUBLISH_MODE`）

### 7.1 モード定義
| モード | 意味 |
|---|---|
| **`off`（未設定時の既定）** | 外部副作用を**一切実行しない**。ブロックを記録（ログ・`blockedEffects`）。DBのステータスも変更しない |
| `dry` | 外部呼び出しをスタブ化。送信予定の内容（先頭のみ・個人情報マスク）を記録し、成功を**模擬しない**（ステータスは変えない） |
| `live` | 本番動作。`BUZZIT_ENV=prod` かつ明示許可（デプロイ設定）でのみ有効 |

- **未設定・不正値・読取失敗はすべて `off`**（フェイルクローズ）。
- 起動時に現在のモードをログへ出力し、`/api/health`（認証不要・値は mode のみ）で確認可能にする案。

### 7.2 制御対象（単一のゲート関数 `assertEffectAllowed(kind, target)` を全外部送信の入口に置く）
✅ 調査で特定した外部送信ポイント（`fetch` を持つサービス）:

| 種別 | モジュール | 内容 | 備考 |
|---|---|---|---|
| SNS投稿 | `meta.ts`, `xApi.ts`, `gbp.ts`（投稿）, `ayrshare.ts`, `buffer.ts`, `publish.ts`（`executePublish`）, `xSeries.ts`（`publishSeriesNow`） | 投稿 | 手動投稿API・承認フロー・エージェントAPI経由も含む |
| LINE配信 | `lineMessaging.ts`（push/broadcast/narrowcast/multicast/リッチメニュー）, `lineCrm.ts`（ステップ・セグメント送信、Webhook返信） | 友だちへの送信 | **本物の友だちに届く** |
| Slack | `slack.ts`（Webhook送信）, `weeklyReport.ts`, `autoMode.ts`（通知） | 通知 | |
| メール | `mail.ts` | 送信 | 現状Secret未バインドで実質無効だが同様に制御 |
| 決済 | `stripeBilling.ts`（Checkout作成）, `paymentProvider.ts`（顧客作成等）, `accounts.ts` | 課金処理 | 下記 §7.4 |
| 生成AI | `aiClient.ts` | 外部API課金 | 投稿ではないがコスト。`off`/`dry` ではスタブ応答（フラグで実呼出し許可可） |
| 読取のみの外部取得 | `insights.ts`, `gbp.ts`（取得）, `lineMessaging`（insight）, `xSeriesExtras.enrichUrl` | 副作用なし | `off` でも許可するか、あるいは `dry` 以上に限定するか（⚠️要判断。既定は `off` では**無効**） |

- **層構造**:
  - L1（権威）: 各外部クライアント関数の冒頭にゲート。ここを通らない送信経路を作らない（新規 `fetch` 追加時に漏れないよう、共通の `effectFetch` ラッパーに置換し、生の `fetch` を ESLint ルールで禁止）。
  - L2（UX）: ルート・ワーカー側で早期に `409 publishing_disabled` を返す、あるいは「テスト送信のみ」表示。
- **Scheduler 3関数**: ワーカー先頭で `off` を判定し、`claimDueScheduledJobs` を呼ばない（`processing` に変えない）。
- **受信Webhook**: LINE/Slack の受信イベントに対する**返信**（外部送信）もゲート対象。Stripe Webhook の署名検証とDB更新は許可（新環境ではWebhook未登録のため受信なし）。

### 7.3 新旧Schedulerの同時稼働禁止（不変条件）
1. **旧3ジョブは停止済み**（確認済み）。今回およびロールバック時も**自動再開しない**。
2. 新環境の Scheduler は、**手動承認後にのみ作成・有効化**。初回デプロイは `buzzitApi` のみ（`--only functions:buzzit-api:buzzitApi`）。
3. Scheduler デプロイ時は「**作成直後に停止**」を前提にする: ジョブは自動作成で即有効になり得るため、`BUZZIT_PUBLISH_MODE` を `off` にしたうえでデプロイし、直後に停止状態へ（`off` により、有効でも副作用ゼロ）。
4. **同時稼働の確認（読取）**: 有効化の直前に「旧3ジョブ=PAUSED」を `gcloud scheduler jobs list --project shigotoku-prod` 等で確認し、結果をチェックリストに記録（実行ログの不在も確認）。
5. 切替チェックリスト・ロールバックチェックリストに「**旧Scheduler: 再開しない（ロールバックは別途書面承認）**」を明記。

### 7.4 決済
- 実決済は `live` 以外では不可能（ゲート）。
- リハーサルで決済フローを試す場合の追加ルール: **`dry` でも Stripe のテストモードキー（`sk_test_` プレフィックス）の場合のみ Stripe API 呼出しを許可**（キーの先頭の種別のみを検査。値は出力しない）。本番キー（`sk_live_`）は `live` モード以外で**使用不可**。
- 本番キー（v1で複製済み）は**リハーサルでは使用しない**。テスト鍵が必要なら、別名のテスト用 Secret（例: `STRIPE_SECRET_KEY_TEST`、`STRIPE_WEBHOOK_SECRET_TEST`）を**追加作成**（既存10項目は変更しない。作成は別承認）。
- 新環境の Stripe Webhook エンドポイント（本番）は、切替まで**登録しない**。

### 7.5 リハーサルでのSecret取扱い
- 本番Secretは複製済みだが、**リハーサルのコードパスでは外部送信に使わない**（ゲートで阻止）。
- ただし、実行環境に本番Secretがマウントされていること自体のリスクを下げるため、リハーサル用デプロイでは **Secret バインドを必要最小限**（認証・暗号化に必要な `AI_KEY_SECRET` と、テスト用スタブ）にする案を採用候補とする（`functionSecrets` を `BUZZIT_ENV` で切替）。
- LINE・Meta・X・GBP・Ayrshare・Slack: リハーサルでは**テスト用アカウント/スタブ**のみ。移行データの機密トークンは除去（§6.2-7）。

### 7.6 テスト（ゲート）
- 単体: モード別に全外部クライアントがブロック/スタブされること（`fetch` をモックして呼出し0を検証）。
- 静的: 生 `fetch` が `effectFetch` 以外で使われていないこと（CI で検査）。
- 結合: 新環境（`off`）で、投稿API・承認・シリーズ即時投稿・LINE送信・Slack・メール・Checkout を叩き、**外部呼出しが0**であることをログとネットワーク（Cloud NAT/ログ）で確認。

---

## 8. 機密フィールドの取扱い（旧データの `users` 等）

- 機密フィールド（名前のみ）: `metaAccessToken`, `metaPageAccessToken`, `lineChannelAccessToken`, `lineChannelSecret`, `gbpAccessToken`（＋リフレッシュ系）, `xApiKey`, `xApiSecret`, `xAccessToken`, `xAccessSecret`, `bufferApiKey`, `ayrshareProfileKey`, `slackWebhookUrl`, `stripeCustomerId`。
- リハーサル用コピー: **すべて除去**。
- 本番切替用コピー: 原本を移行するが、移行後も `BUZZIT_PUBLISH_MODE=off` のままで確認し、段階的に `live`。
- `userAiKeys`（暗号化済み）: 鍵（`AI_KEY_SECRET`）一致が前提。リハーサルは復号可否のみ検証（値は出力しない）。

---

## 9. CI/CD の分離

### 9.1 現状の問題（再掲）
`deploy.yml` は main push で `deploy:all-with-clipit` を実行し、`--project buzzit` で共用Web（コーポレート）を配布する。エイリアス付替えでコーポレートが新プロジェクトにデプロイされる。

### 9.2 設計
| 項目 | コーポレート/共用Web（旧 `shigotoku-prod`） | BuzzIt（新 `shigotoku-buzzit-prod`） |
|---|---|---|
| `.firebaserc` エイリアス | `web` → `shigotoku-prod` | `buzzit` → `shigotoku-buzzit-prod` |
| Firebase 設定 | `firebase.web.json`（`shigotoku-web` のみ） | `firebase.buzzit.json`（`buzzit-app`、functions、firestore、storage） |
| デプロイスクリプト | `deploy:web` / `deploy:clipit-web` / `deploy:corporate-web` / `deploy:all-with-clipit` → `--project web` | `deploy:buzzit-app` / `deploy:buzzit-api:*` → `--project buzzit` |
| ワークフロー | 既存 `deploy.yml`（main push、現行トリガーのまま）。BuzzItのジョブを**含めない** | 新規 `deploy-buzzit.yml` |
| トリガー | main push | **手動実行（`workflow_dispatch`）＋ GitHub Environment `buzzit-prod` の承認**。`paths: buzzit/**` の自動実行はしない |
| 認証 | 現行（`FIREBASE_TOKEN`）。**変更しない**（長期的にWIF移行を別途検討） | **WIF → `buzzit-deployer`**（短期トークン、鍵なし） |
| ステップ | 現行 | ① テスト/ビルド ② `--dry-run` 的検証（設定整合チェック） ③ `functions:buzzit-api:buzzitApi` ④ 承認後に hosting ⑤ Scheduler は別手動ジョブ |
| ガード | — | ワークフロー冒頭で `projectId == shigotoku-buzzit-prod` を検証し、`shigotoku-prod`/`shapeit` なら失敗させる |

- 補足: `.firebaserc` の `targets` はプロジェクトID単位。新プロジェクト配下に `buzzit-app` ターゲット（サイト `shigotoku-buzzit-prod`）を追加。
- ShapeIt（`firebase.shapeit.json`、`deploy:shapeit-*`）は**一切変更しない**。
- 変更は別ブランチで作成し、レビュー後に反映（今回は未実施。**main へ push しない**）。

---

## 10. 変更対象ファイル（承認後の実装範囲・更新版）

| ファイル | 変更内容 |
|---|---|
| `buzzit/api/src/index.ts` | `serviceAccount` → `buzzit-runtime@shigotoku-buzzit-prod...`、`/api/media/*` 追加、`/api/health` |
| `buzzit/api/src/scheduler.ts` | 3関数の `serviceAccount`、先頭のモード判定、Secretバインドの関数別化 |
| `buzzit/api/src/config/secrets.ts` | 関数別の Secret 配列 |
| `buzzit/api/src/config/publishMode.ts`（新規） | `BUZZIT_PUBLISH_MODE` 解決、`assertEffectAllowed`、`effectFetch` |
| `buzzit/api/src/services/{meta,xApi,gbp,ayrshare,buffer,publish,xSeries,lineMessaging,lineCrm,slack,weeklyReport,autoMode,mail,stripeBilling,paymentProvider,aiClient}.ts` | 外部送信をゲート経由に置換 |
| `buzzit/api/src/services/storage.ts` | 公開URL生成（`BUZZIT_MEDIA_BASE_URL` + `/api/media/`）、`storagePath` 保存 |
| `buzzit/api/src/services/stores.ts` | フォールバックURL |
| `buzzit/app/src/lib/firebase.ts`, `.env.example`, `vite.config.ts` | 新Webアプリ設定（`1:194095220768:web:51d367e6724d17b54f1445` 等） |
| `buzzit/app/src/lib/analytics.ts`（新規）, `main.tsx`/ルート監視 | gtag（`VITE_GA_MEASUREMENT_ID`） |
| `deploy/build.config.mjs` | `BUZZIT_FIREBASE` 更新、`BUZZIT_GA_MEASUREMENT_ID` 追加（コーポレート側の `GA_MEASUREMENT_ID` は不変） |
| `deploy/.firebaserc`, `.firebaserc.example` | エイリアス・target |
| `deploy/firebase.buzzit.json`（縮小）、`deploy/firebase.web.json`（新規） | 設定分離 |
| `deploy/package.json` | `--project web` / `--project buzzit` |
| `.github/workflows/deploy-buzzit.yml`（新規）、`deploy.yml`（BuzzIt分は含めない・基本不変） | CI分離 |
| `deploy/firestore.indexes.json` | 不足インデックス（`lineStepProgress`、`members`）の追加（旧の実インデックス取得後） |
| `buzzit/api/scripts/migrate-from-legacy.mjs`（新規） | 許可リスト方式の移行スクリプト（ドライラン既定） |
| `buzzit/api/scripts/migrate-accounts.mjs`, `delete-buzzit-users.mjs` | 移行完了まで実行禁止。引数化（誤実行防止） |
| ドキュメント各種 | 移行後に更新 |

**変更しない**: ShapeIt関連（`firebase.shapeit.json`、`deploy/functions/shapeit-api` 等）、Runwith、コーポレート/LPの `Analytics.astro` と既存GA設定、旧環境すべて。

---

## 11. リスク（更新）

| # | リスク | 重大度 | 対策 |
|---|---|---|---|
| R1 | 二重投稿・二重配信 | 高 | §7（ゲート・Schedulerは手動承認後・旧は再開しない） |
| R2 | 画像公開（PAP vs 外部取得） | 高 | §2 案A（`/api/media`）、リハーサルで Meta/Ayrshare/LINE の取得確認（テスト用アカウント） |
| R3 | Runwith 等の同居データの巻込み | 高 | §6 許可リスト方式、Firestore全体のexport/import禁止 |
| R4 | CI が共用Webを新へ配布／BuzzItを意図せず自動デプロイ | 高 | §9 分離、手動・承認制 |
| R5 | Auth: Runwith/匿名ユーザーの混入、パスワードハッシュ不一致 | 中 | UID特定→絞込み、リハーサル検証 |
| R6 | インデックス不足 | 中 | 旧の実インデックス取得→反映→データ投入前にビルド完了確認 |
| R7 | `processing`/過去日 `pending` の取扱い | 中 | 自動処理せずレビュー（§6.3） |
| R8 | Scheduler の呼出しSAが想定外 | 中 | デプロイ後に読取確認、必要なら手動調整（§5.2） |
| R9 | GA の二重計測 | 低 | gtag 1系統、`send_page_view:false`、SDK未初期化 |
| R10 | 署名URL・Token Creator 付与漏れ | 中 | §5.1 の付与、T8で確認 |
| R11 | GBP OAuth クライアントの所在 | 中 | ❓確認。当面旧プロジェクトに残す |
| R12 | `/api/media` の性能・悪用 | 低 | `uploads/` 限定、キャッシュ、レート制限、サイズ上限 |
| R13 | ShapeIt 資源の巻込み | 高 | 設定・コマンドの `--project` 明示、ShapeIt関連ファイル非変更 |

---

## 12. 推奨移行手順（更新）

**P0（読取のみ・完了済み分あり）**: 旧実測の残り（§13）を読取で採取。

**P1 設計承認**: 本書の ⚠️ 項目（§2 案、§7.2 読取系外部取得の扱い、§5 Scheduler呼出しSA、§9 ワークフロー）を承認。

**P2 実装（別ブランチ・main へ push しない）**: §10 のファイル変更。ゲート単体テスト・静的検査・ビルドを通す。

**P3 新環境の基盤整備**: 権限付与（§4/§5）、ルール・インデックス（データ投入前）、`/api/media` 用のバケット権限。

**P4 新環境へ `off` でデプロイ**: `buzzitApi` のみ・`*.web.app`。Scheduler は作らない。

**P5 リハーサル**: テストユーザー＋**機密除去済み**の移行データ。決済はテスト鍵（追加Secret）または `dry`。SNS/LINE/Slack はテスト宛のみ。§14 のテスト。

**P6 本番切替（別途日程・承認）**:
1. 旧Scheduler=PAUSED を読取で確認・記録（再開しない）
2. 旧への書込み停止（メンテナンス表示。旧の削除・変更はしない）
3. 選別スクリプトで最終移行（機密は原本、URL書換え、整合検証）
4. Auth（対象UIDのみ）インポート、Storage コピー（`uploads/**`）
5. 新で `off` のまま整合確認、GA確認
6. 新 Scheduler を追加デプロイ（`off`、作成直後に停止状態を確認）
7. **DNS／独自URL切替（別承認）**
8. `dry` → 少数ユーザーで `live`（テスト投稿を事前承認）→ 全体
9. Scheduler 有効化は**段階的に1ジョブずつ**（`buzzitWeeklyReport` → `buzzitScheduler` → `buzzitPublishWorker` の順など、承認ごと）
10. 24〜72時間監視

**P7 観察・整理（別承認）**: 旧は存続。整理は別判断。

---

## 13. 残りのGCP実測（読取のみ・承認後に実施）

| # | 確認項目 | 方法（読取コマンド例） |
|---|---|---|
| 1 | 旧: トップレベル文書配下のサブコレクション一覧と件数 | 管理SDK/コンソールで列挙（読取） |
| 2 | 旧: `oauthStates` の期限、`systemState` の内容 | 読取（値は出力しない） |
| 3 | 旧: Auth ユーザー全件の内訳（BuzzIt/Runwith/匿名） | `firebase auth:export`（出力は暗号化領域・Git外） |
| 4 | 旧: Firestore の実インデックス | `firebase firestore:indexes --project shigotoku-prod` |
| 5 | 旧: Storage オブジェクト一覧・公開設定・CORS | `gcloud storage ls -r` / `buckets describe` |
| 6 | 旧: Scheduler 3ジョブの状態（PAUSED） | `gcloud scheduler jobs list --location=asia-northeast1 --project=shigotoku-prod` |
| 7 | 旧: Functions の環境変数名（値は出さない）と `AI_KEY_SECRET` の有無 | `gcloud functions describe`（値は伏せる） |
| 8 | 新: Hosting サイト一覧（`shigotoku-buzzit-prod` が既定サイトか） | `firebase hosting:sites:list` |
| 9 | 新: SA3件の付与済みロール、バケットIAM、Secret個別IAM | `gcloud projects get-iam-policy` / `secrets get-iam-policy`（読取） |
| 10 | 新: バケットCORS、Uniform access | `gcloud storage buckets describe` |
| 11 | GBP OAuth クライアントと Gemini キーの所属プロジェクト | GCPコンソール（読取） |
| 12 | 旧 Functions（`shapeitApi` 含む）の現状 | 読取のみ（変更しない） |

---

## 14. テスト計画（更新）

| # | テスト | 環境 | 合格基準 |
|---|---|---|---|
| T1 | `buzzitApi`・Hosting rewrite・`/api/health`（mode=off） | 新 | 200、`off` を返す |
| T2 | モード別ゲート単体（全外部クライアントが `off`/`dry` で呼出し0） | CI | 失敗0 |
| T3 | 静的検査（生 `fetch` 禁止） | CI | 違反0 |
| T4 | 手動投稿API・承認・シリーズ即時投稿・LINE送信・Slack・メール・Checkout | 新（off） | 外部呼出し0、`409` 応答 |
| T5 | メール登録（確認必須）・ログイン・再設定／Google ログイン／匿名拒否 | 新 | 想定通り |
| T6 | Authインポート: 対象UIDのみ、UID一致、パスワードログイン | 新 | 一致、Runwith UID 不在 |
| T7 | 選別移行: ドライラン→実行→件数・ダイジェスト・参照整合 | 新 | 差分0、許可外パス0件 |
| T8 | `scheduled` の `pending/processing` の扱い（`needs_review`）、`xScheduleFires`/`agentIdempotency` の移行 | 新 | 想定通り |
| T9 | インデックス: 全 collectionGroup クエリ | 新 | `FAILED_PRECONDITION` なし |
| T10 | 署名URL発行（Token Creator）→PUT→`/api/media` 取得（PAP有効のまま） | 新 | 取得可、バケット直接URLは403 |
| T11 | `/api/media` の `uploads/` 外・`..` 拒否、Range、キャッシュヘッダ | 新 | 想定通り |
| T12 | 外部取得: テスト用アカウントで Meta/Ayrshare/LINE が `/api/media` URL を取得可 | 新（テスト宛のみ・`live` 一時許可は別承認） | 取得可 |
| T13 | 決済: Stripe テストモード（追加Secret）または `dry` | 新 | 実決済0 |
| T14 | GA: DebugView/リアルタイムで `page_view` が1回/遷移（重複なし）、既存GA（LP/コーポレート）に変化なし | 新 | 重複0 |
| T15 | CI分離: ワークフローが `shigotoku-buzzit-prod` のみを対象、コーポレート配信が旧のまま | CI（ドライラン） | 想定通り |
| T16 | Scheduler: 初回デプロイ後に呼出しSA確認、`off` で空回り、旧3ジョブ=PAUSEDの維持 | 新・旧（読取） | 副作用0 |
| T17 | 切替後: 少数のテスト投稿（事前承認のみ）で1回だけ投稿 | 新 | 二重なし |

SNSへの実投稿・実決済は、**T12/T17 の承認済みテスト宛に限る**。今回は未実施。

---

## 15. ロールバック手順（更新）

原則: **旧資源は削除・変更しない。旧 Scheduler は自動再開しない。**

1. **切替前（P1〜P5）**: 新環境を停止・破棄するだけ。旧に影響なし。
2. **切替後（Scheduler有効化前）**: 独自URLを旧へ戻す（承認済みの手順）→ 旧の書込み停止を解除 → 新は `off` 維持。**旧Schedulerは再開しない**（旧は停止中でも稼働に支障なし。予約投稿の処理が必要な場合のみ、下記の別承認で再開）。
3. **新Scheduler有効化後**:
   1. **新の Scheduler を先に停止**、`BUZZIT_PUBLISH_MODE=off`
   2. 新→旧の差分（切替後の投稿結果・新規ユーザー・課金状態）を抽出。`published` 済みの予約は旧でも `published` に反映（再投稿防止）
   3. 独自URLを旧へ戻す
   4. **旧Schedulerの再開は自動で行わない**。必要性（予約の処理が未実施のもの）を人が確認し、**新Schedulerが停止していることを再確認した上で**、1ジョブずつ書面承認で再開
4. ユーザーは再ログイン。外部Webhook/OAuthはURL不変のため変更不要。
5. 判断基準: 誤投稿・二重投稿1件でも発生、ログイン失敗率超過、Stripe Webhook失敗継続、主要APIエラー率上昇、`/api/media` 取得失敗。

---

## 16. 今回の実施内容（制約遵守）

- リポジトリの読取と本書の作成のみ（外部送信ポイントの再確認を含む）。
- コード変更なし／main への push なし／デプロイなし／DNS変更なし。
- 旧環境・新環境のGCPへのアクセス・変更なし。Scheduler再開なし、SNS実投稿なし、実決済なし、既存データ削除なし。
- Secret値・トークン・秘密鍵の出力・作成なし。Firestore のコピー・export/import なし。
- ShapeIt 関連は閲覧・変更とも対象外。
