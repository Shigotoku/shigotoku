# SHIGOTOKU_GCP_DEPENDENCY_REPORT

- 作成: 2026-12-03 / 版: 1.0
- 範囲: リポジトリ内のコード・設定・スクリプト・文書の**読み取り調査のみ**。GCP・Firebase・DNS・GitHub Actions への変更、デプロイ、データ削除は一切行っていない。
- 区分: 【確認済】リポジトリで確認 / 【未確認】実環境(GCP 本体)を見ていないと分からない / 【提案】設計案
- 関連: `SHIGOTOKU_FIRESTORE_MIGRATION_PLAN.md`、`SHIGOTOKU_GCP_REQUEST.md`、`shigotoku-os/docs/REQUIREMENTS.md`(v2.0)

## 0. 結論(要約)

| # | 結論 |
|---|---|
| 1 | DeckIt の Firestore 依存は**サーバー側 1 か所**(`adminDb()` → `getFirestore()`)。Runwith は**ブラウザ側 1 か所**(`firebase.ts` → `getFirestore(app)`)。どちらも `databaseId` を指定していないため `(default)` 固定。 |
| 2 | 名前付き DB `tokyo` には**対応可能**。現行の SDK(`firebase` 11.10.0 / `firebase-admin` 13.10.0)と `firebase-tools` 14.27.0 が名前付き DB を型・スキーマ上サポートしていることをローカルで確認した。コード変更は小さい(各 1 行 + 環境変数)。 |
| 3 | DeckIt・Runwith に **Cloud Functions トリガー・Firestore REST 直叩きは存在しない**。変更点は SDK 初期化、`firebase.json`(rules/indexes の対象 DB)、デプロイ手順、環境変数。 |
| 4 | 旧 `shigotoku-prod` は**8 製品すべてで「共有 Web(コーポレート + 各 LP)の配信先」として現役**。データ・API としての依存は BuzzIt の移行スクリプト(ガード付き)と、Runwith の旧データ(削除保留)のみ。 |
| 5 | **誤デプロイの危険箇所**: `deploy/firebase.json`・`deploy/firestore.rules`・`.firebaserc` の `default` が `shigotoku-prod` を指しており、旧 Runwith/BuzzIt の定義が残っている。`--project`/`--config` なしで実行すると旧プロジェクトを更新しうる。 |
| 6 | 既存の MCP サーバーは **本番に存在しない**。`shigotoku-os/apps/server` のローカル実装のみ(未デプロイ)。BuzzIt には別物の「AI 連携用リモート MCP」がある(§6)。 |

---

## 1. DeckIt の `(default)` 依存箇所

対象プロジェクト: `shigotoku-deckit-prod`(`deploy/.firebaserc` の `deckit`)。

### 1.1 コード

| 層 | ファイル | 内容 | 名前付き DB 対応 |
|---|---|---|---|
| Admin SDK | `deckit/app/lib/server/firebase-admin.ts` L82-85 | `adminDb()` が `getFirestore()`(引数なし)を返す。**全サーバー処理の唯一の入口** | `getFirestore(app, id)` に 1 行変更で可 【確認済】 |
| Web SDK | `deckit/app/lib/firebase/client.ts` L65-67 | `getFirebaseDb()` が `getFirestore(getFirebaseApp())`。**呼び出し元なし**(未使用) | 同上(使うなら) |
| 利用側 | `bootstrap-service.ts` / `projects-service.ts` / `provisioning.ts` / `request-auth.ts` / `capabilities` / `google/drive/*` | すべて `adminDb()` 経由。`databaseId` を直接扱わない | 変更不要 |
| ヘルスチェック | `app/api/health/route.ts` | `adminDb()` を呼ぶだけ(読み書きなし) | 変更不要。DB 接続の検査にはならない点に注意 |
| コレクション | `lib/server/deckit-collections.ts` | `deckit_users / organizations / memberships / projects / styles / references / google_connections / idempotency`(接頭辞あり) | 変更不要 |
| 初期化 | `firebase-admin.ts` L33-60 | サービスアカウント JSON(`FIREBASE_SERVICE_ACCOUNT_JSON` または `GOOGLE_APPLICATION_CREDENTIALS`)+ `FIREBASE_PROJECT_ID`。プロジェクト ID は env 由来で**ハードコードなし** | 変更不要 |

- **REST API**: DeckIt のコードに Firestore REST(`firestore.googleapis.com`)の直接呼び出しは**ない** 【確認済】。
- **Functions トリガー**: DeckIt は Cloud Run(Next.js)。Firestore トリガーは**ない** 【確認済】。
- 複合クエリ: `deckit_projects` の `organizationId ==` + `updatedAt desc`(`bootstrap-service.ts` L27)→ 複合インデックスが 1 本必要。

### 1.2 ルール・インデックス・設定

| 資源 | ファイル | 現状 | 名前付き DB での扱い |
|---|---|---|---|
| Security Rules | `deploy/firestore.deckit.rules` | `match /databases/{database}/documents`(汎用)。`exists(/databases/$(database)/...)` は変数で参照 | **ルール本体は無修正で `tokyo` に配備可**(`$(database)` が DB 名に解決される) |
| インデックス | `deploy/firestore.deckit.indexes.json` | `deckit_projects (organizationId ASC, updatedAt DESC)` の 1 本 | `tokyo` 側に**別途作成が必要**(インデックスは DB ごと) |
| Firebase 設定 | `deploy/firebase.deckit.json` | `"firestore": { "rules": ..., "indexes": ... }`(オブジェクト形式 = `(default)` 対象) | 配列形式 `[{ "database": "tokyo", ... }]` に変更が必要(`firebase-tools` 14.27.0 のスキーマに `database` あり【確認済】) |

### 1.3 環境変数・デプロイ

| 項目 | 場所 | 内容 |
|---|---|---|
| ビルド時 | `deckit/Dockerfile`、`deploy/cloudbuild.deckit.yaml`、`deploy/build.config.mjs`(`DECKIT_FIREBASE`) | `NEXT_PUBLIC_FIREBASE_*`(Web 設定)。**`databaseId` 用の変数はなし** |
| 実行時 | `deploy/scripts/deploy-deckit-cloudrun.mjs` L149-173 | `FIREBASE_PROJECT_ID=shigotoku-deckit-prod`、`GOOGLE_APPLICATION_CREDENTIALS=/secrets/deckit-admin.json`、Secret `deckit-admin-sa` |
| 診断 | `deckit/app/scripts/deckit-doctor.mjs`、`.env.example` | `FIREBASE_PROJECT_ID=shigotoku-deckit-prod` を要求 |
| ルール配備 | `deploy/package.json` `deploy:deckit-firestore` | `firebase deploy --project deckit --config firebase.deckit.json --only firestore` |
| 自動デプロイ | `.github/workflows/deploy.yml` | **DeckIt は対象外**(`deploy:all-with-clipit` → `deploy:clipit-web` = 共有 Web のみ)。DeckIt 本体のデプロイは手動(ローカル) |

---

## 2. Runwith の `(default)` 依存箇所

対象プロジェクト: `shigotoku-runwith-prod`(`deploy/.firebaserc` の `runwith`)。

### 2.1 コード

| 層 | ファイル | 内容 | 名前付き DB 対応 |
|---|---|---|---|
| Web SDK | `runwith/app/src/lib/firebase.ts` L31 | `export const db = getFirestore(app)`。**ブラウザ(Vite SPA)から直接 Firestore を使う構成** | `getFirestore(app, id)` に変更で可 【確認済】 |
| 利用側 | `lib/firestore.ts`、`lib/companyStorage.ts`、`lib/companyPersistStorage.ts`、`services/{auth,companies,invitations,subscriptions,audit,admin}.ts` | すべて `db`(上記)を共有。`databaseId` を個別に持たない | 変更不要 |
| コレクション | `lib/firestore.ts` `COL` | `runwith_users`、`runwith_companies`(下に `members`/`invitations`/`audit_logs`/`data`)、`runwith_invitation_tokens` | 変更不要 |
| 設定 | `firebase.ts` L21-28 | `VITE_FIREBASE_*`。`projectId` 等に**既定値のハードコード**あり(`shigotoku-runwith-prod`)。`databaseId` 用の変数はなし | 新規 `VITE_FIRESTORE_DATABASE_ID` が必要 |

- **Admin SDK・Cloud Functions・REST・サーバーコードは存在しない** 【確認済】(`runwith/` に `api/` なし。`runwith/supabase/` の SQL は旧実装の遺物で Firestore と無関係)。
- クエリ: `orderBy('created_at','desc')`(`firestore.ts` L409, L575)と `where('owner_id','==',…)`(L618)。L575 の前後に `where` が付く場合は複合インデックスが必要になる【未確認: 該当行の周辺を実装時に確認】。インデックス定義ファイルは**存在しない**(= 現状、複合インデックスは使っていない想定)。

### 2.2 ルール・設定・デプロイ

| 資源 | ファイル | 現状 | 名前付き DB での扱い |
|---|---|---|---|
| Firestore Rules | `deploy/firestore.runwith.rules` | 汎用 `{database}` パターン | 無修正で `tokyo` に配備可 |
| Storage Rules | `deploy/storage.runwith.rules` | `firestore.get()` 等の**Firestore 参照なし** 【確認済】 | 影響なし |
| Firebase 設定 | `deploy/firebase.runwith.json` | `"firestore": { "rules": "firestore.runwith.rules" }`(インデックス指定なし) | 配列形式 + `database: "tokyo"` に変更 |
| 配備 | `deploy/package.json` `deploy:runwith`、`deploy/scripts/deploy-everything.mjs` L72 | `--only hosting,storage,firestore`(`(default)` 対象) | **`firestore` を同時に配備する構成が危険**。移行中は rules を分離して実行する(移行計画 §6) |
| 自動デプロイ | `deploy.yml` | Runwith のアプリ・ルールは**対象外**。ただし毎朝 `runwith/app/scripts/fetch-jgrants.mjs` を実行し、データ(JSON)は共有 Web に同梱 | 影響なし |

### 2.3 DeckIt / Runwith 共通の注意

- **Firebase Auth・Storage・Hosting はプロジェクト単位**。DB を名前付きにしても影響しない(UID・ログイン状態は維持)【確認済(仕組み)】。
- 現在の `(default)` DB のロケーションは、本調査では**確認できない**【未確認】。依頼書で `gcloud firestore databases list` の読取確認を依頼する。
- `(default)` を削除・置換するのではなく、**`tokyo` を追加して切り替える**方式を前提とする(`(default)` のロケーションは変更できないため)。

---

## 3. 名前付き DB `tokyo` への対応可否(ローカル検証結果)

| 検証項目 | 結果 | 根拠 |
|---|---|---|
| Admin SDK が `databaseId` を受け取れるか | **可** | `deckit/app/node_modules/firebase-admin/lib/firestore/index.d.ts` に `getFirestore(app: App, databaseId: string)` を確認(`firebase-admin` 13.10.0 / `@google-cloud/firestore` 7.11.6) |
| Web SDK が `databaseId` を受け取れるか | **可** | `@firebase/firestore/dist/index.d.ts` L1437 に `getFirestore(app: FirebaseApp, databaseId: string)`(`firebase` 11.10.0。DeckIt・Runwith とも同一版でロック) |
| `firebase.json` で DB を指定できるか | **可** | `deploy/node_modules/firebase-tools`(14.27.0)の `schema/firebase-config.json` の `firestore` に `database` キーあり |
| Rules が名前付き DB で動くか | 構文上は**可**(汎用 `{database}` パターン) | 実配備での挙動は【未確認】(承認後に `tokyo` へ配備して確認) |
| Firestore エミュレータでの名前付き DB 試験 | 【未確認】 | 本調査では未実施。移行計画 §7 でローカル試験として定義 |

> 名前付き DB 識別子は小文字・数字・ハイフンで構成される必要がある。`tokyo` は適合する。

---

## 4. 全 8 製品の旧 `shigotoku-prod` 参照

製品と新プロジェクト(`deploy/.firebaserc`):

| 製品 | 新プロジェクト | Firestore 初期化 |
|---|---|---|
| BuzzIt | `shigotoku-buzzit-prod` | `getFirestore()`(`buzzit/api`) |
| Runwith | `shigotoku-runwith-prod` | `getFirestore(app)`(Web) — **東京移行対象** |
| ClipIt | `shigotoku-clipit-prod-ad9ee` | `getFirestore()`(`clipit/api`)+ Web |
| ShapeIt | `shigotoku-shapeit-prod` | `getFirestore()`(`shapeit/api`)+ Web |
| DeckIt | `shigotoku-deckit-prod` | `getFirestore()`(`deckit/app`) — **東京移行対象** |
| RaiseIt | `shigotoku-raiseit-prod` | `getFirestore()`(`raiseit/server`)ほか |
| PreDeck | `shigotoku-predeck-prod` | 同様(ルールのみ確認) |
| WrapIt | `shigotoku-wrapit-prod` | `getFirestore()`(`wrapit/app`) |

東京 Firestore を確保済みの 6 製品は、コードに `databaseId` 指定が**一切ない**(リポジトリ全体で `databaseId` の使用は 0 件。`(default)` 文字列は `deploy-raiseit-job.mjs` の DB 作成確認のみ)。したがって、**6 製品が `(default)` を東京で確保している前提**であれば変更不要。名前付き DB で確保した製品があれば、その製品のコード修正が必要になる【未確認: 責任者・ChatGPT 側で、6 製品の DB 名を確認してほしい】。

### 4.1 `shigotoku-prod` の参照一覧(コード・設定)

| 場所 | 内容 | 判定 |
|---|---|---|
| `deploy/.firebaserc` `default`・`web`、Hosting target `shigotoku-web` | 共有 Web の配信先 | **現役(正当)**。ただし `default` が旧プロジェクトである点が危険(§4.3) |
| `deploy/.firebaserc.example` | `"buzzit": "shigotoku-prod"` | **古い**。BuzzIt は `shigotoku-buzzit-prod` |
| `deploy/firebase.json`(既定の設定) | `runwith-app`・`buzzit-app` の Hosting、`functions/buzzit-api`、`storage.rules`、`firestore.rules` を含む | **旧構成の残骸**。`--config` なしで使うと旧プロジェクトに配備される |
| `deploy/firestore.rules`(ルート) | `runwith_*` と `users`/`tracking` 等(BuzzIt 用)を含む | 旧共有 DB 用。現行の製品別ルールとは別物 |
| `deploy/scripts/assert-buzzit-project.mjs` | `FORBIDDEN` に `shigotoku-prod` 等。`web` エイリアスが `shigotoku-prod` であることを要求 | ガード(正当) |
| `deploy/scripts/deploy-buzzit-local.mjs` | 旧プロジェクト混入で中止 | ガード(正当) |
| `deploy/build.config.mjs` L27 | コメントのみ | 無害 |
| `buzzit/api/scripts/migrate-from-legacy.mjs`、`lib/migration-core.mjs`(`SOURCE_PROJECT`) | 旧 → 新の選別移行。許可リスト方式 | 移行用(読取元)。実行は承認制 |
| `buzzit/api/scripts/migrate-accounts.mjs`、`delete-buzzit-users.mjs`(`PROJECT='shigotoku-prod'`) | `--legacy-project-confirmed` なしでは実行不可 | **削除系を含む**。移行完了まで実行禁止。完了後は削除を推奨 |
| `buzzit/api/scripts/filter-auth-export.mjs` | 旧 Auth のエクスポート用 | 移行用 |
| `buzzit/api/scripts/check-no-raw-fetch.mjs` | 旧 ID の混入検出(`/shigotoku-prod(?![a-z-])/`) | ガード |
| `buzzit/api/src/__tests__/*.test.ts` | 旧 ID が含まれないことを検証 | ガード |
| `shigotoku-os/docs/DESIGN_REVIEW_v0.1.md` | 説明文 | 無害 |

実行コード(`src/`)に旧プロジェクトへの**ハードコード参照は残っていない**(BuzzIt のサービスアカウントは `buzzit-runtime@shigotoku-buzzit-prod…` に変更済み、テストで担保)【確認済】。

### 4.2 文書内の旧参照(整理対象)

`docs/FIREBASE-SPLIT.md`、`FIREBASE-SHAPEIT-SETUP.md`、`FIREBASE-CLIPIT-SETUP.md`、`DEPLOY-STATUS.md`、`DEPLOY-WORKFLOW.md`、`PRODUCT-CATALOG.md`(BuzzIt の GCP が `shigotoku-prod` のまま)、`GCP-DEPLOY.md`、`BUZZIT_MIGRATION_*.md`(履歴として保持)、`シゴトク_プロダクト全体仕様書.md`(8 件)、`clipit/docs/クリッピット要件定義書.md`、`buzzit/docs/BuzzIt 要件定義書.md`。
→ **BuzzIt を `shigotoku-prod` と書いている箇所(`PRODUCT-CATALOG.md`、`DEPLOY-STATUS.md`、`DEPLOY-WORKFLOW.md` の `deploy:buzzit-app` 行など)は事実と異なる**。文書修正を別途提案(今回は変更しない)。

### 4.3 リスク一覧

| ID | リスク | 影響 | 対策案 |
|---|---|---|---|
| R1 | `.firebaserc` の `default` = `shigotoku-prod`、`firebase.json` に旧 Runwith/BuzzIt 構成 | 引数なしの `firebase deploy` が旧プロジェクトのルール・関数・Hosting を更新 | `default` を廃止(未設定)し、`--project` 必須にする。旧 `firebase.json` は `firebase.legacy.json.disabled` へ退避(承認後) |
| R2 | `deploy:runwith` / `deploy:everything` が `firestore` を `(default)` に配備 | 移行中に `(default)` のルールを意図せず更新 | 移行中は rules を別スクリプトに分離し、`database` を明示 |
| R3 | `deploy.yml` の毎朝 cron(`FIREBASE_TOKEN`)が共有 Web を再配備 | 旧プロジェクトの Hosting のみ更新(現状想定どおり)。**`FIREBASE_TOKEN` は個人ユーザーの長寿命トークン** | 変更は別承認(OS 側 `DEPLOY_YML_REVIEW.md` 参照)。今回は読取のみ |
| R4 | 旧 BuzzIt 破壊的スクリプト(`delete-buzzit-users.mjs`)がリポジトリに残存 | 誤実行で旧 Auth ユーザー削除 | 移行完了後に削除(承認後)。現状はフラグでガード |
| R5 | 旧 `shigotoku-prod` の Runwith データ(`runwith_*`)・BuzzIt データ・旧 Scheduler・旧 Functions の**実在確認ができていない** | 旧環境のコスト・個人情報の残存、二重稼働 | 依頼書で**読取確認**を依頼(削除は別承認) |

---

## 5. ShapeIt・Runwith・BuzzIt の旧共通プロジェクト依存

> 旧共通プロジェクト = `shigotoku-prod`。実環境の状態は【未確認】。以下は文書・コード上の依存。

### 5.1 3 製品共通

- **LP と共有 Web**: すべての LP(`shigotoku.com/runwith|buzzit|clipit|shapeit|deckit|wrapit`)とコーポレートは `shigotoku-prod` の Hosting サイト `shigotoku-web` から配信される(`deploy/firebase.web.json`、`deploy.yml`)。**旧プロジェクトを閉じる・課金を止めると全製品の LP が止まる**。
- DNS(`shigotoku.com`)の向き先、Search Console、GA4(`PUBLIC_GA_MEASUREMENT_ID`)は共有 Web に紐づく。
- `deploy.yml` の `FIREBASE_TOKEN` は、共有 Web 配備のため `shigotoku-prod` へ権限を持つ。

### 5.2 BuzzIt(新: `shigotoku-buzzit-prod`)

| 依存 | 状態 |
|---|---|
| Firestore/Auth/Storage/Functions | 新プロジェクトへ移行済み(コードは新を指す)。**データ移行の実施状況は【未確認】**(`BUZZIT_MIGRATION_PLAN.md` は計画段階の記述を含む) |
| 旧 Cloud Scheduler 3 ジョブ | 「PAUSED を確認」が計画上の手順。**現状は【未確認】**。再開すると二重投稿の恐れ |
| 旧 Storage の URL | `storage.googleapis.com/shigotoku-prod.firebasestorage.app/uploads/...` が既存データに残る可能性。移行スクリプトは書換え対応(`migration-core.mjs`) |
| 旧 Functions(`buzzitApi`)・旧サービスアカウント | 旧環境に残存している可能性【未確認】 |
| `app.buzzit.shigotoku.com` | `deploy/.firebaserc` では新プロジェクト。`docs/DEPLOY-STATUS.md` 等が旧のままで**文書不整合** |
| 旧 Auth ユーザー | `delete-buzzit-users.mjs` が対象(実行禁止のまま) |

### 5.3 Runwith(新: `shigotoku-runwith-prod`)

| 依存 | 状態 |
|---|---|
| コード | 新プロジェクトを既定値に持つ(`firebase.ts`)。旧への参照なし |
| 旧データ | `FIREBASE-SPLIT.md`: 旧 `shigotoku-prod` の `runwith_*` データは「**削除予定・新プロジェクトで再登録**」。**削除は未実施の想定で、実施しない**(今回の禁止事項) |
| 旧アカウント | 旧環境のユーザーは新環境で使えない(再登録)。旧 Auth ユーザーの扱いは別途 |
| ルート `firestore.rules` / `firebase.json` | 旧 `runwith_*` ルールと `runwith-app` Hosting が残存(R1) |
| LP | `shigotoku.com/runwith` は共有 Web(旧プロジェクト)。アプリ本体 `app.runwith.shigotoku.com` は新プロジェクト |
| Jグランツ | 毎朝の `deploy.yml` が JSON を更新して共有 Web に配信(旧プロジェクト依存) |

### 5.4 ShapeIt(新: `shigotoku-shapeit-prod`)

| 依存 | 状態 |
|---|---|
| コード | `shapeit/api`(Functions)・Web ともに新プロジェクト。旧への実行コード参照なし |
| LP | `shigotoku.com/shapeit` は共有 Web(旧)。`dist/web/shapeit/downloads/shapeit-chrome-extension.zip` も旧 Hosting から配信 |
| 移行メモ | `FIREBASE-SHAPEIT-SETUP.md` §「旧 `shigotoku-prod` からの移行メモ」: 旧 `shigotoku-shapeit-app` サイトが旧環境に残っている可能性【未確認】 |
| Chrome 拡張 | 拡張は Firebase ID トークンで API を呼ぶ。API の向き先は新(確認はコードのみ。拡張 ID・OAuth クライアントの紐づきは【未確認】) |
| 管理者 | `shapeit/api/src/services/invite.ts` に `admin@shigotoku.com` ほかが直書き(プロジェクト非依存) |

---

## 6. 既存 MCP サーバー

| 項目 | Shigotoku OS MCP(`shigotoku-os/apps/server`) | BuzzIt のリモート MCP |
|---|---|---|
| 実装場所 | `shigotoku-os/apps/server/src/`(`server.ts` / `os-app.ts` / `oauth.ts` / `tools.ts`)、公式 `@modelcontextprotocol/sdk` | `buzzit/api/src/services/mcpRemote.ts`、`agentApi.ts`、`oauthMcp.ts`。`buzzit/mcp/` は README のみ |
| 認証方式 | v0: 固定 Bearer(SHA-256 照合)/ Phase 1: OAuth 2.1 + PKCE(S256)、audience 検証、15 分アクセストークン、リフレッシュのローテーション、接続単位の失効(ローカル試験 81 件合格)【確認済】 | 手動発行 API キー(`bzk_...`)、または OAuth(認可コード → **API キーを access_token として返す**独自方式) |
| デプロイ先 | **未デプロイ**(ローカルのみ。Dockerfile も未ビルド検証) | `shigotoku-buzzit-prod` の Cloud Functions 第 2 世代 `buzzitApi`(`asia-northeast1`)。URL `https://app.buzzit.shigotoku.com/api/v1/agent/mcp`(Hosting の `/api/**` rewrite) |
| 目的 | 業務資料(Drive)の読取・新規保存。テナント分離 | BuzzIt への投稿下書き作成(承認・投稿は不可) |
| Google OAuth(Drive) | 設計のみ(未実装) | なし |

- **再利用の判断**: BuzzIt の MCP は用途・認証とも別系統で、OS には流用しない。OS 側のユーザー単位 Drive OAuth・テナント分離は新規設計。BuzzIt の `oauthMcp.ts`(トークンとして API キーを返す)は、**OS では採用しない**(アクセストークンの失効管理と audience 検証が不十分なため)。
- 本番に稼働中の「Shigotoku OS 用 MCP」は**存在しない**。したがって、OS の MCP をデプロイしても既存の接続を壊さない。

---

## 7. OS v2.0 レビューの反映状況(要点)

詳細は `shigotoku-os/docs/REQUIREMENTS.md` v2.0。今回の追記点:

- **最優先**(MCP・OAuth・Drive の読取 / 新規保存の往復試験): REQUIREMENTS §15 に「往復試験パッケージ」(自動モック済み・エミュレータ・実接続の 3 段階)として明確化。実接続は GCP・ドメイン・Google OAuth クライアントの設定後(ChatGPT 側作業)。
- **Drive OAuth はユーザー単位**: REQ-DRV-001/011。他ユーザーのトークンは共有しない。保存先は `connections/{tenantId}/{userId}` 単位、読み出しは本人の操作時のみ。他メンバー操作で他人の接続を使う設計は採らない。
- **Core 未完成でも MVP**: REQ-TEN-002、`packages/contracts` 境界(ADR-OS-0010)。OS 内に最小の認証・テナント状態・利用量を実装し、Core/Control へ後付け接続。
- **Firestore 東京**: OS 自身の DB も `FIRESTORE_DATABASE_ID` で切替可能な設計(REQ-DAT-006)。

---

## 8. 未確認事項(ChatGPT 側の読取確認を依頼)

1. DeckIt・Runwith の `(default)` DB のロケーション・件数・サイズ・PITR/バックアップ状態。
2. 東京確保済み 6 製品の DB が `(default)` か名前付きか。
3. `shigotoku-prod` の現状: Firestore 内容、Scheduler(PAUSED か)、Functions、Hosting サイト、課金、Auth ユーザー数。
4. `FIREBASE_TOKEN` の発行者・権限範囲。
5. DeckIt の Cloud Run サービスアカウントのロール(`datastore.user` で名前付き DB に書けるか)。

(コマンド集は `SHIGOTOKU_GCP_REQUEST.md` に記載)
