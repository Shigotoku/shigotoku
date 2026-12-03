# BuzzIt IAM / CORS / WIF コマンド案（提案のみ・未実行）

> **このファイルのコマンドは一切実行していません。** 承認後に、管理者（admin@shigotoku.com）が内容を確認して実行してください。
> `PROJECT=shigotoku-buzzit-prod`、`PN`（プロジェクト番号）は `gcloud projects describe $PROJECT --format='value(projectNumber)'` で取得（読取のみ）。
> SA 鍵（JSON）は作成しない。Secret の値は表示・出力しない。

```bash
PROJECT=shigotoku-buzzit-prod
REGION=asia-northeast1
BUCKET=shigotoku-buzzit-prod.firebasestorage.app
RUNTIME=buzzit-runtime@$PROJECT.iam.gserviceaccount.com
SCHED=buzzit-scheduler@$PROJECT.iam.gserviceaccount.com
DEPLOYER=buzzit-deployer@$PROJECT.iam.gserviceaccount.com
```

## 1. 実行SA（buzzit-runtime）— 最小権限

既に付与済み: `datastore.user` / `logging.logWriter` / `monitoring.metricWriter` / バケット `storage.objectUser`。`objectAdmin` は付与しない。

### 1.1 Secret（シークレット単位。プロジェクト全体の secretAccessor は付与しない）
API（`buzzitApi`）が使う10件:
```bash
for S in GEMINI_API_KEY AI_KEY_SECRET AYRSHARE_API_KEY SLACK_SIGNING_SECRET META_APP_ID META_APP_SECRET \
         GOOGLE_OAUTH_CLIENT_ID GOOGLE_OAUTH_CLIENT_SECRET STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET; do
  gcloud secrets add-iam-policy-binding $S --project=$PROJECT \
    --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretAccessor
done
```
※ 関数ごとのバインドはコード側（`secrets.ts`）で最小化済み（Scheduler系は7件・週次は2件）。同一の実行SAを共有するため IAM は和集合になる。さらに絞るなら Scheduler 用に別SA（`buzzit-worker`）を作る案（§6）。

### 1.2 署名付きURL（V4 signBlob）— 自分自身のみ
```bash
gcloud iam service-accounts add-iam-policy-binding $RUNTIME --project=$PROJECT \
  --member="serviceAccount:$RUNTIME" --role=roles/iam.serviceAccountTokenCreator
```
他SAへの付与はしない（自己署名のみ）。

### 1.3 Auth 参照（ID トークン検証・ユーザー参照が必要な場合のみ）
```bash
gcloud projects add-iam-policy-binding $PROJECT \
  --member="serviceAccount:$RUNTIME" --role=roles/firebaseauth.viewer
```
※ 既存コードが `getAuth().getUser` / `listUsers` 等を使う箇所があるため付与を提案。不要なら省略（デプロイ後ログで `permission denied` が出た場合のみ追加）。

## 2. Scheduler 呼び出しSA（buzzit-scheduler）
**Firestore / Storage / Secret の権限は付与しない。** 関数（Cloud Run サービス）単位の `run.invoker` のみ。
Scheduler 関数は別承認でデプロイした後に実施:
```bash
for SVC in buzzitscheduler buzzitpublishworker buzzitweeklyreport; do   # Cloud Run サービス名は小文字
  gcloud run services add-iam-policy-binding $SVC --project=$PROJECT --region=$REGION \
    --member="serviceAccount:$SCHED" --role=roles/run.invoker
done
# デプロイ後に実際の OIDC SA を確認（読取）。違う場合のみ Scheduler ジョブを更新（別承認）
gcloud scheduler jobs list --project=$PROJECT --location=$REGION \
  --format='table(name,schedule,state,httpTarget.oidcToken.serviceAccountEmail)'
```
firebase-functions の `onSchedule` は既定でデフォルト Compute SA を OIDC に使うため、確認結果が `buzzit-scheduler` でなければ `gcloud scheduler jobs update http ... --oidc-service-account-email=$SCHED` で合わせる。**ジョブは paused のまま作成**し、再開は別承認。

## 3. デプロイSA（buzzit-deployer）— WIF 経由のみ
```bash
for R in roles/firebasehosting.admin roles/cloudfunctions.developer roles/run.admin \
         roles/artifactregistry.writer roles/firebaserules.admin roles/datastore.indexAdmin \
         roles/cloudscheduler.admin roles/cloudbuild.builds.editor; do
  gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$DEPLOYER" --role=$R
done
# 実行SAを関数にアタッチするため（actAs）。対象SAのみ
for SA in $RUNTIME $SCHED; do
  gcloud iam service-accounts add-iam-policy-binding $SA --project=$PROJECT \
    --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser
done
# Secret を関数にバインドするための参照（値の読取権限は不要。metadata のみ）
gcloud projects add-iam-policy-binding $PROJECT \
  --member="serviceAccount:$DEPLOYER" --role=roles/secretmanager.viewer
```
※ 実デプロイで不足した権限のみ追加する（先に広く付けない）。`roles/run.admin` は `run.invoker` の付与（§2）にも必要。

## 4. Workload Identity Federation（GitHub Actions）
```bash
gcloud iam workload-identity-pools create github --project=$PROJECT --location=global --display-name="GitHub"
gcloud iam workload-identity-pools providers create-oidc github-oidc --project=$PROJECT --location=global \
  --workload-identity-pool=github --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.environment=assertion.environment,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='<ORG>/<REPO>' && assertion.environment=='buzzit-prod' && assertion.ref=='refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding $DEPLOYER --project=$PROJECT \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PN/locations/global/workloadIdentityPools/github/attribute.repository/<ORG>/<REPO>"
```
- GitHub: Environment `buzzit-prod`（Required reviewers）／Variables `BUZZIT_WIF_PROVIDER=projects/$PN/locations/global/workloadIdentityPools/github/providers/github-oidc`、`BUZZIT_FIREBASE_API_KEY`（Web APIキー。公開識別子）。
- `<ORG>/<REPO>` は実リポジトリで置換。ブランチ条件は運用に合わせる（main 以外から手動実行したい場合は `ref` 条件を緩め、Environment 承認で担保）。

## 5. Storage CORS（ワイルドカードなし）
ブラウザ直アップロード（署名付きURL への PUT）のみを許可。読取（GET）は API 経由のため CORS 不要。
```json
[
  {
    "origin": [
      "https://app.buzzit.shigotoku.com",
      "https://shigotoku-buzzit-prod.web.app",
      "https://shigotoku-buzzit-prod.firebaseapp.com"
    ],
    "method": ["PUT"],
    "responseHeader": ["Content-Type", "x-goog-content-length-range"],
    "maxAgeSeconds": 3600
  }
]
```
```bash
# cors.json として保存してから（承認後）
gcloud storage buckets update gs://shigotoku-buzzit-prod.firebasestorage.app --cors-file=cors.json
# 確認（読取）
gcloud storage buckets describe gs://shigotoku-buzzit-prod.firebasestorage.app --format='default(cors_config)'
```
- `*` は使わない。リハーサルでのみ `localhost` が必要なら一時的に追加し、終了後に戻す。
- 署名付きURLの PUT は `Content-Type` と `x-goog-content-length-range` ヘッダを署名に含む（実装済み）。

## 6. リハーサル用SA（本番 Secret に触れない）— 別承認
```bash
gcloud iam service-accounts create buzzit-rehearsal --project=$PROJECT --display-name="BuzzIt Rehearsal"
REH=buzzit-rehearsal@$PROJECT.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$REH" --role=roles/datastore.user
gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$REH" --role=roles/logging.logWriter
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member="serviceAccount:$REH" --role=roles/storage.objectUser
gcloud iam service-accounts add-iam-policy-binding $REH --project=$PROJECT \
  --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser
```
- **Secret への `secretAccessor` は付与しない。** デプロイ時に `BUZZIT_DEPLOY_PROFILE=rehearsal` を指定すると Secret を一切バインドせず、実行SAも `buzzit-rehearsal` になる（実装済み）。
- 検証（読取）: `gcloud secrets get-iam-policy <NAME> --project=$PROJECT` に `buzzit-rehearsal` が**含まれないこと**。
- rehearsal 環境で AI/Stripe を試す場合は、テスト専用 Secret（別名）を別途用意する（本番値は使わない）。

## 7. 事後確認チェック（読取のみ）
```bash
gcloud projects get-iam-policy $PROJECT --flatten=bindings --filter="bindings.members:$RUNTIME" --format='table(bindings.role)'
gcloud projects get-iam-policy $PROJECT --flatten=bindings --filter="bindings.members:$SCHED" --format='table(bindings.role)'   # 期待: 何も出ない
gcloud storage buckets describe gs://$BUCKET --format='value(iamConfiguration.publicAccessPrevention,iamConfiguration.uniformBucketLevelAccess.enabled)'  # enforced / True
```
