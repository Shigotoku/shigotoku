# GCP_REQUEST(共通項目)— インフラ担当者への依頼書

- 作成: 2026-12-03 / 版: 0.1(ドラフト・責任者承認前)
- 関連: `REQUIREMENTS.md` v2.0、`MCP_OAUTH_REQUEST.md`(MCP・OAuth 固有)
- **本書はエージェントが作成した依頼書であり、GCP・DNS・Google の設定変更は一切実施していない。**
- 区分の凡例: 【事実】コード・文書で確認 / 【未確認】実環境を見ていない / 【提案】設計案(承認待ち)

## 0. 依頼のお願い(先に確認してほしいこと)

1. 下記の【未確認】項目を、**読み取りのみ**で確認してほしい(§1)。
2. 設定は §9 の順序で、各ステップの承認後に実施してほしい。課金・権限付与・OAuth 公開・DNS 変更は責任者承認が必要。
3. 秘密情報(クライアントシークレット、トークン、鍵)はチャット・Git に書かない。Secret Manager 上でのみ扱う。

## 1. 現在のプロジェクトとリソース

| 項目 | 内容 | 区分 |
|---|---|---|
| 既存本番プロジェクト | 製品ごとに別 GCP/Firebase プロジェクト(8 つ。`deploy/.firebaserc` 参照)。**再利用しない** | 【事実】(リポジトリ内) |
| OS 用プロジェクト | 未作成。候補名 `shigotoku-os-prod`(runbook 例は `shigotoku-os-prod-XXXX`) | 【提案】 |
| 実環境(権限・請求先・組織・名義・ドメイン管理者) | 調べていない | 【未確認】 |
| 既存 MCP の稼働環境 | **存在しない**(`shigotoku-os/apps/server` はローカル実装のみ。Dockerfile は未ビルド検証) | 【事実】 |
| `buzzit/mcp` | README のみ | 【事実】 |
| 既存 `deploy.yml` | `main` push は `shigotoku-os/**` を `paths-ignore`。`schedule`(毎朝 5:30 JST)と `workflow_dispatch` は既存製品を再デプロイ | 【事実】 |

### 担当者が確認してほしい(読み取りのみ)

- 組織(Organization)・フォルダの有無、請求先アカウントとその名義(法人シゴトク名義か)。
- 既存 8 プロジェクトの一覧と、`os.shigotoku.com` / `mcp.shigotoku.com` の現在の DNS・ドメイン所有確認の状況。
- Google Workspace 管理者(OAuth アプリ・共有ドライブ外部共有ポリシーの管理権限)。
- 組織ポリシー(サービスアカウント鍵作成の禁止、リージョン制限、ドメイン制限共有)。

```powershell
gcloud organizations list
gcloud projects list --format="table(projectId,name,projectNumber)"
gcloud billing accounts list
gcloud resource-manager org-policies list --organization <ORG_ID>   # 組織がある場合
```

## 2. 推奨プロジェクト構成【提案】

- **単一プロジェクト `shigotoku-os-prod`**(OS・MCP・Firestore・KMS・Secret Manager)。本番のみ。dev プロジェクトは作らず、ローカルは Emulator を使う(責任者回答済み)。
- MCP は OS と**独立にデプロイ可能**な Cloud Run サービスとする。独立 GCP プロジェクトにするかは、既存 MCP が存在しない現状では確定しない。比較軸: 費用、IAM 分離、Drive API クォータ(プロジェクト単位)、運用の手間。クォータ分離が必要になった時点で再検討する(ADR-OS-0016)。
- 顧客ごとのプロジェクト・サービスアカウントは作らない。

## 3. 有効化する API【提案】

| API | 用途 |
|---|---|
| `run.googleapis.com` | Cloud Run |
| `artifactregistry.googleapis.com` | コンテナ保管 |
| `cloudbuild.googleapis.com` | `--source` デプロイ(使う場合) |
| `firestore.googleapis.com` | メタデータ・状態・利用量 |
| `identitytoolkit.googleapis.com` | Firebase Authentication(OS ログイン) |
| `cloudkms.googleapis.com` | OAuth トークン暗号化 |
| `secretmanager.googleapis.com` | OAuth クライアントシークレット等 |
| `drive.googleapis.com` | Drive API |
| `picker` 用 | Google Picker(API キーと OAuth クライアントを使用。有効化する API 名は担当者が Console で確認【未確認】) |
| `docs.googleapis.com` / `sheets.googleapis.com` / `slides.googleapis.com` | **Phase 1 では有効化しない**(後続フェーズ) |
| `logging.googleapis.com` / `monitoring.googleapis.com` | 監査・運用ログ、監視 |
| `firebasehosting.googleapis.com` | `os.shigotoku.com` の配信(使う場合) |

## 4. Cloud Run 構成【提案】

| サービス | 役割 | 設定案 |
|---|---|---|
| `shigotoku-mcp` | Remote MCP サーバー(リソースサーバー) | リージョン `asia-northeast1`、min=0(初期)、max=2〜5、concurrency 80、timeout 60 秒、認証は**アプリ側の Bearer/OAuth 検証**(入口は未認証許可) |
| `shigotoku-os-api` | OS バックエンド + OAuth 認可サーバー + REST | 同上。Firebase Authentication のセッション検証 |
| OS Web | React SPA | Firebase Hosting(静的)で配信し、`/api/**` を `shigotoku-os-api` へ rewrite【提案】 |

- min=0 はコールドスタートで MCP 接続が不安定になる恐れがある【未確認】。実測し、必要なら min=1 を検討(固定費が発生するため再承認)。
- 暴走防止: `--max-instances` を小さく、予算アラートを設定。緊急停止は `max-instances 0`。
- ビルド: `shigotoku-os/Dockerfile`(MCP v0 用。**未ビルド検証**)。OS API 用の Dockerfile は未作成。

## 5. サービスアカウントと IAM【提案】

JSON 鍵は**作成しない**。Cloud Run のアタッチ ID(実行時サービスアカウント)を使う。

| サービスアカウント | 用途 | 付与ロール(付与範囲) |
|---|---|---|
| `mcp-runtime` | `shigotoku-mcp` の実行 | Firestore: `roles/datastore.user`(プロジェクト、将来は条件付きで絞る)/ KMS: `roles/cloudkms.cryptoKeyDecrypter` は**付与しない**(復号は OS API のみ。MCP は OS API 経由または短命な内部トークンで取得する設計を検討)【要設計】/ Logging 書込 |
| `os-api-runtime` | `shigotoku-os-api` の実行 | Firestore: `roles/datastore.user` / KMS: 指定キー 1 本に対し `roles/cloudkms.cryptoKeyEncrypterDecrypter` / Secret Manager: 対象シークレットのみ `roles/secretmanager.secretAccessor` / Logging 書込 |
| `deployer-admin`(人間のアカウント) | 本番デプロイ | 個人の Google アカウントに `roles/run.admin` 等を**必要最小限**。初期は `admin@shigotoku.com` を単独管理者の暫定利用に限る(ADR-OS-0015)。サービスアカウントの借用が必要な場合は `roles/iam.serviceAccountUser` を対象 SA に限定して付与 |

- ドメイン全体の委任は使わない。
- 付与は**プロジェクト全体ではなくリソース単位**を優先する。上記ロール名・粒度は担当者が最新の公式資料で確認して確定する【未確認】。

## 6. Firestore【提案】

- Native モード、リージョンは東京を第一候補(`asia-northeast1`)。【未確認】: ロケーションは作成後に変更できないため、承認前に確認。
- 構造: `tenants/{tenantId}/...`(ワークスペース、メンバー、成果物メタデータ、操作記録、監査、利用量)、`oauthClients`、`connections`(暗号化トークンの参照のみ)。
- Security Rules: クライアントからの直接アクセスは**全拒否**。アクセスはバックエンド経由のみ。
- インデックスはコード実装後に確定。バックアップ(スケジュールバックアップ / PITR)の有効化と保持期間は別途承認。
- ホットスポット回避: 連番キーを避け、利用量カウンタは分散カウンタ化(設計は実装時)。

## 7. Firebase Authentication【提案】

- OS 画面へのログインは Firebase Authentication(Google ログイン)。招待制。
- Microsoft ログイン等が必要になった時点で Identity Platform へ移行を検討。
- 承認済みドメインに `os.shigotoku.com`(確定後)を追加。
- **MCP 用の認可は Firebase Auth と別**。OS が OAuth 認可サーバーとなり、ログインは Firebase Auth に委譲する(`MCP_OAUTH_REQUEST.md`)。

## 8. Secret Manager / KMS【提案】

| 項目 | 内容 |
|---|---|
| Secret Manager | Google OAuth クライアントシークレット、OAuth 署名鍵(アクセストークン署名)の保管のみ。**顧客ごとのシークレットは作らない**(1 万社でコストと運用が破綻) |
| KMS | キーリング 1、キー 1(対称)。ユーザー別 Google リフレッシュトークンの暗号化に使用。直接暗号化か封筒暗号かは ADR-OS-0019 で比較して確定 |
| ローテーション | KMS 鍵の自動ローテーション期間、署名鍵のローテーション手順は担当者と合意して確定 |

## 9. 設定順序【提案】

1. 請求先・組織の確認、**予算アラート**(月額と通知閾値は責任者が決定)。
2. プロジェクト作成 `shigotoku-os-prod`(名義: 法人)。
3. API 有効化(§3、Phase 1 に必要なもののみ)。
4. サービスアカウント作成(鍵なし)と最小ロール付与(§5)。
5. Firestore 作成(ロケーション確認の承認後)。
6. KMS キーリング/キー、Secret Manager のシークレット枠作成。
7. OAuth 同意画面・クライアント作成(`MCP_OAUTH_REQUEST.md`。**テストモード**で開始)。
8. Artifact Registry、Cloud Run へ初回デプロイ(ローカルデプロイ。デプロイは人間が実施)。
9. DNS・ドメイン(Firebase Hosting または Cloud Run ドメインマッピング)。TLS 証明書。
10. ログベースの監視・アラート。
11. 実接続試験(ChatGPT・Cursor・Google Drive)。

## 10. DNS・独自ドメイン【提案】

| ホスト | 向き先 | 備考 |
|---|---|---|
| `os.shigotoku.com` | Firebase Hosting(静的 + `/api` rewrite)または Cloud Run | OAuth issuer |
| `mcp.shigotoku.com` | Cloud Run `shigotoku-mcp` | Remote MCP(`/mcp`) |

- Cloud Run のドメインマッピングはリージョンによる制約がある可能性がある【未確認】。代替として Hosting の rewrite または外部ロードバランサを検討(ロードバランサは固定費が発生)。
- DNS 変更は責任者承認が必要。レコードの具体値は担当者が Console の指示に従う。

## 11. GA4【提案】

- 目的: LP・OS 画面の利用状況。**MCP の操作内容・ファイル名・テナントの業務データを GA4 に送らない**(個人情報・機密の流出防止)。
- 測定 ID の発行と、同意管理(Cookie バナー)の要否は法務確認後。

## 12. 監視・バックアップ【提案】

| 項目 | 内容 |
|---|---|
| ログ | Cloud Logging。**本文・トークン・検索語を出力しない**(アプリ側の規約)。保持期間は責任者決定(監査ログ保持期間と整合) |
| 監視 | Cloud Run のエラー率・レイテンシ・インスタンス数、Firestore 使用量、Drive API 429 の件数、OAuth 失敗率 |
| アラート | 5xx 率、429 急増、予算閾値、KMS 失敗 |
| バックアップ | Firestore の定期バックアップ。Drive は顧客の原本のため対象外 |
| 復旧手順 | `DEPLOYMENT.md`(未作成)にロールバック手順を記載 |

## 13. 想定費用(概算・**未検証**)

- 根拠: `DESIGN_REVIEW_v0.1.md` の概算(1 処理 ≒ 0.002 円: Cloud Run 約 0.0008 円 + Firestore 約 0.001 円)。単価・無料枠は実施時に公式料金表で再確認すること。
- 計算例(仮定 REQ-SCL-001: 月 3,000 万操作): 3,000 万 × 0.002 円 ≒ **約 6 万円/月**(Cloud Run + Firestore のみ)。
- **上記に含まれていない項目**(個別に見積もる必要あり):

| 項目 | 見積もり上の論点 |
|---|---|
| Secret Manager | バージョン数・アクセス回数。テナント別に作らなければ小さい |
| Cloud KMS | 暗号化/復号の操作回数。直接暗号化だと操作数に比例(ADR-OS-0019) |
| Cloud Logging | 取り込み量(1 操作あたりのログ量 × 月間操作数)。無料枠超過分 |
| ネットワーク(下り) | MCP 応答サイズ(最大 5 万文字/回)× 回数 |
| Drive API クォータ | 費用ではなく上限。1 万社規模ではクォータ引き上げ申請が必要になる見込み |
| Cloud Run min=1(採用時) | 固定費が発生 |
| ロードバランサ(採用時) | 固定費が発生 |
| Google OAuth 審査・セキュリティ評価 | 外部評価費用が発生する場合がある【未確認】 |

- 初期(メディトク 1 社・数名)は、従量課金がほぼ無料枠内に収まる見込み【未検証】。予算アラートは月 1,000 円から開始する案。

## 14. Cloud Shell 設定コマンド案

> **すべて案。実行前に最新の公式ドキュメントでオプションを確認し、承認後に担当者が実施する。** 値は置換する。秘密情報はコマンドに直接書かない。

```bash
export PROJECT_ID=shigotoku-os-prod          # 実際の ID に置換(グローバル一意)
export REGION=asia-northeast1
export BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX  # 承認済みの請求先

gcloud projects create $PROJECT_ID --name="Shigotoku OS" --organization=<ORG_ID>   # 組織がある場合
gcloud billing projects link $PROJECT_ID --billing-account=$BILLING_ACCOUNT
gcloud config set project $PROJECT_ID

gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  firestore.googleapis.com identitytoolkit.googleapis.com cloudkms.googleapis.com \
  secretmanager.googleapis.com drive.googleapis.com logging.googleapis.com monitoring.googleapis.com

# サービスアカウント(鍵は作らない)
gcloud iam service-accounts create mcp-runtime --display-name="MCP runtime"
gcloud iam service-accounts create os-api-runtime --display-name="OS API runtime"

# Firestore(ロケーションは作成後に変更不可)
gcloud firestore databases create --location=$REGION --type=firestore-native

# KMS
gcloud kms keyrings create shigotoku-os --location=$REGION
gcloud kms keys create oauth-token-key --keyring=shigotoku-os --location=$REGION --purpose=encryption

# IAM(例。ロール名・粒度は担当者が確認して確定)
gcloud kms keys add-iam-policy-binding oauth-token-key --keyring=shigotoku-os --location=$REGION \
  --member="serviceAccount:os-api-runtime@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/cloudkms.cryptoKeyEncrypterDecrypter"

# 確認コマンド
gcloud services list --enabled
gcloud iam service-accounts list
gcloud projects get-iam-policy $PROJECT_ID --format=json
gcloud run services list --region=$REGION
gcloud firestore databases list
```

## 15. 未確認・未解決事項

1. 実環境(組織・請求・名義・ドメイン管理者・組織ポリシー)の状態。
2. プロジェクトを OS 単一にするか、MCP を別プロジェクトにするか(クォータ・IAM 分離の観点)。
3. min=0 の MCP 接続安定性。
4. Google OAuth 審査の要否・費用・期間(`MCP_OAUTH_REQUEST.md`)。
5. 費用の個別見積もり(§13 の表)。
6. Cloud Run のカスタムドメイン方式の確定。
