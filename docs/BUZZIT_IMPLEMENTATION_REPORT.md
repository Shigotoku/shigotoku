# BuzzIt 独立GCP移行 実装報告書

- ブランチ: `feature/buzzit-gcp-independence`（**ローカルコミットのみ。push していない**）
- 実施範囲: ローカル実装・ローカルテスト・ローカルビルドのみ
- **未実施（禁止事項を遵守）**: main への push／GCP・Firebase へのデプロイ／IAM・Secret・CORS の変更／DNS変更／本番データ移行／Scheduler 作成・再開／SNS実投稿・LINE・Slack送信・実決済／旧環境の変更・削除／SA鍵作成／Secret値の出力／ShapeIt資源の変更
- 関連: `BUZZIT_MIGRATION_PLAN.md`（v4）、`BUZZIT_IAM_CORS_PROPOSAL.md`

## 0. 旧環境の実測結果の反映（追記）

posts 39／scheduled 2（published 1・failed 1）／agentIdempotency 1／その他（snsRules・xScheduleRules・xScheduleFires・lineStepProgress・userAiKeys）0／有効Xルール 0／autoMode 0 人／Storage 732,309B／Scheduler 3件 PAUSED／Auth 2 ユーザー／旧インデックス（複合2・単一3）。詳細は計画書 v4 の追記表。

- 予約2件は既存ステータスのまま履歴として移行（自動再投稿しない）。agentIdempotency は移行対象。いずれも単体テストで固定（`migration-core.test.mjs`、全体 **56 件成功**）。
- `firestore.indexes.json` は旧の実インデックスと一致していることを確認済み（複合2・単一3 は既存のまま）。新環境用に `lineStepProgress`・`members.userId` を追加。旧環境には適用しない。
- Auth 2 ユーザーは UID 照合で BuzzIt 利用者を特定し、UID・プロバイダー・カスタムクレーム・パスワードハッシュを保持して移行する設計（テスト済み）。旧Authユーザーは削除しない。
- 未解決事項 8（旧インデックス・件数の未実測）は**解消**。

## 0.1 ローカルデプロイ方針への変更（追記）

- 仕様・具体的手順・GitHub Actions 調査結果は `BUZZIT_MIGRATION_PLAN.md` の「ローカルデプロイ」節。
- 検証: `node scripts/deploy-buzzit-local.mjs --target api --dry-run --allow-dirty` を実行し、手順1〜6（プロジェクト確認・認証確認・Git確認・型検査/テスト56件・ビルド）が成功し、デプロイせずロールバック手順が表示されることを確認。**本番デプロイは未実施**。
- 注意: 現在の gcloud アクティブアカウントは `meditoku.jp@gmail.com`。デプロイ担当アカウント（例 admin@shigotoku.com）での `gcloud auth login` とロール付与が必要。
- 既存の自動デプロイ: `deploy.yml`（main push・毎日cron）は共有Webを旧 `shigotoku-prod` に配備するのみで BuzzIt 新環境には影響しない。未変更（停止はご判断）。
- 未検証: 実デプロイ・実ヘルスチェック・macOS 実機（Node 標準機能のみ使用）。

## 1. 変更ファイル

### API（`buzzit/api`）
| 区分 | ファイル |
|---|---|
| 新規 | `src/config/effects.ts`（外部副作用ゲート）、`src/config/gcp.ts`（プロジェクト/SA/プロファイル）、`src/services/mediaAssets.ts`、`src/routes/media.ts`、`scripts/check-no-raw-fetch.mjs`、`scripts/migrate-from-legacy.mjs`、`scripts/lib/migration-core.mjs`、`scripts/filter-auth-export.mjs`、`tsconfig.test.json`、テスト（下記） |
| 変更 | `src/config/secrets.ts`（関数別Secret・rehearsalは空）、`src/index.ts`（SA/Secret/メディアルータ/health/409）、`src/scheduler.ts`（ゲート・プロファイル）、`src/services/storage.ts`（所有者付きアップロード・署名付きURL）、`agentApi.ts`、`publish.ts`、`xSeries.ts`、`aiClient.ts`（鍵導出・フォールバック復号）、`stores.ts`、外部通信15ファイル（`ayrshare, buffer, gbp, insights, insightsReportPdf, lineMessaging, mail, meta, paymentProvider, slack, stripeBilling, xApi, xSeriesExtras` ほか）を `effectFetch` 化、`.env.example`、`package.json`（`check`/`test`）、`tsconfig.json`、`.gitignore`（`scripts/lib` をignore対象外に） |
| 保護 | `scripts/migrate-accounts.mjs`、`scripts/delete-buzzit-users.mjs` は旧プロジェクト向けのため `--legacy-project-confirmed` なしでは終了するガードを追加 |

### アプリ（`buzzit/app`）
`src/lib/firebase.ts`（新プロジェクト設定・旧鍵フォールバック撤去）、`src/lib/analytics.ts`・`src/components/AnalyticsTracker.tsx`（GA4）、`src/components/AuthMedia.tsx`（認証付き画像/動画）、`App.tsx`、メディア表示9ファイル（`CandidatesPage, CandidatePreview, XSeriesPage, JobCard, JobMetaFields, CloneStaggerModal, PostPreview, PostHistoryPanel, XSeriesEditModal`）、`.env.example`、`vite.config.ts`（開発プロキシ先）

### デプロイ・CI（`deploy/`, `.github/`）
`deploy/.firebaserc`（`web`=旧共有Web／`buzzit`=新）、`deploy/firebase.buzzit.json`（新プロジェクト専用・site直指定）、`deploy/firebase.web.json`（新規・共有Web専用）、`deploy/build.config.mjs`（BuzzIt設定・GA4分離）、`deploy/package.json`（スクリプト分割）、`deploy/storage.buzzit.rules`（deny-all）、`deploy/firestore.indexes.json`、`deploy/scripts/assert-buzzit-project.mjs`（新規）、`deploy/scripts/deploy-everything.mjs`（BuzzIt除外）、`deploy/scripts/build-clipit-web.mjs`（メッセージ）、`deploy/scripts/deploy-buzzit-local.mjs`（新規・ローカルデプロイ）、`.github/workflows/deploy-buzzit.yml`（**作成後に方針変更で削除**）

### ドキュメント
`docs/BUZZIT_MIGRATION_PLAN.md`（v4）、`docs/BUZZIT_IMPLEMENTATION_REPORT.md`、`docs/BUZZIT_IAM_CORS_PROPOSAL.md`（＋以前の調査報告2件）

## 2. 実装内容の要点

1. **接続設定分離**: プロジェクト `shigotoku-buzzit-prod`、バケット `shigotoku-buzzit-prod.firebasestorage.app`、Web appId `1:194095220768:web:51d367e6724d17b54f1445`。**Web APIキーは未提供のため未記載**（環境変数で注入。未設定ならアプリはFirebase未設定扱い）。
2. **外部副作用ゲート**: 外部通信は `effectFetch(kind, op)` のみ（`npm run check` が生fetchを禁止）。`publish`/`read`/`ai`/`billing` を独立条件で判定、未設定・不正値は拒否。読取は許可リストのAPI操作のみ。billing は `sk_test_` 検出も条件。1つのフラグで本番投稿・決済は不可能。拒否時は 409（`EffectBlockedError`）。
3. **Scheduler**: off/dry では claim を呼ばず・通知せず終了。静的テストで固定。初回は `buzzitApi` のみ。
4. **メディア**: 非公開 `/api/media/a/{id}`（認証・テナント・`private, no-store`）／公開 `/api/media/p/{publicId}`（推測不能ID、失効・削除対応、約300秒キャッシュ）。Content-Type許可リスト（HTML等は配信しない）、`nosniff`、Range/HEAD/ETag、レート制限。任意 `storagePath` は受け付けない。外部投稿直前に短寿命の公開URLへ変換。
5. **GA4**: gtagのみ・`send_page_view:false`・SPA遷移ごと1回・正式ホスト（`app.buzzit.shigotoku.com`）のみ（DebugViewは `VITE_GA_DEBUG=true` で明示）。URLはクエリ/ハッシュ除去・動的セグメント伏せ字、タイトルは固定。広告関連シグナル無効。コーポレート/LPは未変更。
6. **デプロイ（方針変更: ローカルが標準、GitHub Actions/WIF は保留）**: `deploy-buzzit-local.mjs`（プロジェクト確認→認証確認→Git確認→型検査・テスト→ビルド→プロジェクトID手入力の承認→デプロイ→ヘルスチェック→記録→ロールバック表示。テスト失敗で中止、段階 target rules/api/app/scheduler）。既存 `deploy.yml`（main push）は `deploy:all-with-clipit` → **共有Web（旧 `shigotoku-prod`）のみ**。`--project web` 化して BuzzIt 新環境へは到達しない。
7. **選別移行スクリプト**: 許可リスト、Runwith/ShapeIt/コーポレート/Core は保護、一時データ（oauthStates/systemState）は除外、未知コレクションはブロッカー。dry-run既定、`--apply` は `--confirm-target shigotoku-buzzit-prod` 必須。ADCのみ（鍵ファイルなし）、ソースは読取専用ラッパー。URL書換え（旧バケット→非公開アセット）、機密除去（rehearsal時）、保留（pending/processing予約→`draft`、ルール無効化、LINEステップ→`cancelled`、公開中→`failed`、`autoModeEnabled`→false）、UID/参照整合チェック、再読込ダイジェスト検証。報告は件数とパスのみ。**実行していない**。

## 3. テスト結果

| 項目 | 結果 |
|---|---|
| API 単体テスト（node:test） | **53 件 / 53 成功 / 失敗0**（effects、media、AI鍵互換、プロファイル、Schedulerゲート静的検査、移行コア） |
| 生fetch禁止検査 `npm run check` | OK |
| API 型検査・ビルド `tsc` | エラーなし |
| アプリ 型検査＋`vite build` | 成功（チャンクサイズ警告のみ。既存） |
| 新規アプリファイルの ESLint | エラーなし（アプリ全体の lint は既存の87件の指摘が残存＝今回の変更とは無関係） |
| デプロイ前チェック `assert-buzzit-project.mjs` | OK（`--require-api-key` は鍵未設定で想定どおり失敗） |
| 実GCP・実SNS・実決済・Emulator | 未実施（ローカルのみ） |

未テスト: アプリのUI実機動作（認証付きメディア表示・GA4送信）、署名付きURL PUT、Range配信の実環境性能、Firebase Emulator統合。

## 4. 未解決事項・既知の制約

1. **Web APIキー未提供**: 取得して `BUZZIT_FIREBASE_API_KEY`（GitHub Environment の Variable）と `buzzit/app/.env` に設定が必要。
2. LINE画像・リッチメニュー等の一部メディア経路は、まだ `resolveMediaForExternal` を通していない（LINE配信は停止中のため影響なし。実運用前に対応）。
3. プロキシ配信の動画上限は32MB（アップロード上限50MBとの差）。大容量動画は別途性能検証・署名付きGET等の検討が必要。
4. レート制限はインスタンス内メモリ（ベストエフォート）。強化するならFirestore/Redis等。
5. Scheduler の OIDC SA は firebase-functions の既定に従うため、**デプロイ後に実SAを確認**し必要なら合わせる（案は IAM 文書）。
6. `PAYJP_SECRET_KEY` はコードに参照があるが関数Secretに未バインド（Stripe以外の決済は有効化しない前提。必要なら別途）。
7. `signInDemo`（匿名ログイン）は未使用・API側で拒否。新環境は匿名無効のため影響なし。
8. 旧環境の実インデックス・サブコレクション件数は未実測（移行スクリプトは未知サブコレクションをブロッカー扱いにするため、dry-runで洗い出される）。
9. 既存 `deploy.yml` の `FIREBASE_TOKEN`（旧方式）は共有Web用に残存。別途WIF化を推奨。
10. AI鍵は旧 `STRIPE_WEBHOOK_SECRET` での復号フォールバックを維持（互換のため）。移行後に再暗号化できたら廃止検討。
11. GA4: 同意管理（Cookie同意）とプライバシーポリシーの整合は法務確認が必要（広告シグナルは無効化済み）。
12. Auth 移行（`auth:export/import`）は未実施。パスワードハッシュのパラメータ取得と匿名ユーザー除外（`filter-auth-export.mjs`）を手順に含む。

## 5. 必要な GCP 設定（承認後に実施。詳細コマンドは `BUZZIT_IAM_CORS_PROPOSAL.md`）

1. `buzzit-runtime` に Secret 単位の `secretAccessor`（10件）、自己 `serviceAccountTokenCreator`（署名付きURL）、必要なら `firebaseauth.viewer`。
2. `buzzit-scheduler` に Cloud Run サービス単位の `run.invoker` のみ（Scheduler関数デプロイ後）。
3. `buzzit-deployer` のロール、`iam.serviceAccountUser`（runtime/scheduler）、WIF プール/プロバイダ（リポジトリ・Environment・ブランチ条件）。
4. Storage CORS（PUTのみ・3オリジン・ワイルドカードなし）。
5. リハーサル用 `buzzit-rehearsal` SA（Secret権限なし）。
6. デプロイ担当者のユーザーアカウントへの必要ロール付与（WIF・GitHub Environment は保留）。`BUZZIT_FIREBASE_API_KEY` はローカルの環境変数で渡す。
7. Auth の承認済みドメインに `app.buzzit.shigotoku.com` と `shigotoku-buzzit-prod.web.app` を追加（Google ログイン用）。
8. Google OAuth クライアントのリダイレクトURI（Meta/Google連携）に新オリジンを追加（旧設定は残す）。

## 6. デプロイ手順（承認後・段階導入。すべて本番フラグ off のまま）

1. 本ブランチをレビュー → 承認後に main へマージ（別承認）。
2. §5 の GCP 設定・GitHub Environment を整備。
3. ローカルで `node scripts/deploy-buzzit-local.mjs`：`--dry-run` → `rules`（Rules/インデックス）→ `api`（`buzzitApi`のみ。フラグ未設定＝全停止）→ `app`。
4. `*.web.app` で動作確認（ログイン・メディア表示・GA4 DebugView。投稿・外部取得・AI・課金はブロックされること＝`/health` の `effects` と409応答で確認）。
5. 移行リハーサル: `migrate-from-legacy.mjs --mode rehearsal`（dry-run→承認後 `--apply`）、Auth は `filter-auth-export.mjs`。
6. 本番切替（別承認）: 旧Schedulerは停止のまま・旧新の同時稼働なし → 本番モードでデータ移行 → 保留した予約/ルールの内容確認 → フラグを段階的に有効化（read → ai → publish）→ Scheduler 3関数を `scheduler` ターゲットで別承認デプロイ（paused で作成 → 確認後に再開）→ DNS 切替（別承認）。
7. ロールバック: DNSを旧へ戻す。旧Schedulerは自動再開しない（手動判断）。新側は Scheduler を停止してから旧へ。
