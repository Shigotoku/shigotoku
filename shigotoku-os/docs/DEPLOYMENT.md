# DEPLOYMENT(ローカルデプロイ標準)

正本: `REQUIREMENTS.md` §12、ADR-OS-0015。**まだ一度も本番デプロイしていない。** 本書は手順の骨子で、スクリプトは未作成。

## 方針

- 本番デプロイは `admin@shigotoku.com` で、管理者のローカル PC から行う(責任者回答により恒常運用。補償策は REQ-OPS-006)。
- GitHub Actions はデプロイに使わない。`os-ci.yml`(試験のみ)は残す。
- サービスアカウント JSON 鍵を作らない・使わない。`gcloud auth login`(ユーザー認証)を使う。

## デプロイ前チェック(スクリプトが自動で行う項目 = 未実装)

| # | 確認 | 失敗時 |
|---|---|---|
| 1 | 対象プロジェクト ID が許可リスト(`shigotoku-os-prod`)と**完全一致**。`gcloud config get project` と引数が一致 | 中止 |
| 2 | 実行アカウントが管理者として許可されたもの | 中止 |
| 3 | `git status` が clean、`main` と同期、コミット ID を記録 | 中止 |
| 4 | `npm ci` → `npm run typecheck` → `npm test` → ビルド | 中止 |
| 5 | `os-ci.yml` の直近結果を確認(`npm audit` 含む) | 人が判断 |
| 6 | 変更の要約を表示し、**人間が `yes` を入力**(承認) | 中止 |

## 実行と記録

- Windows(PowerShell)・macOS(bash)の両方に対応するスクリプトを作る。
- 実行ごとに記録: 実行者、日時、Git コミット、対象プロジェクト、対象サービス、デプロイしたリビジョン、結果。記録先: `shigotoku-os/infra/deploy-log/`(秘密を含めない)。

## デプロイ後

1. `GET /healthz` が `{"status":"ok"}`。
2. トークンなしの `POST /mcp` が 401。
3. 範囲外ファイル ID が `NOT_FOUND`(`infra/runbooks/mcp-v0-setup.md` §7)。
4. 失敗時はロールバック。

## ロールバック

- Cloud Run: 直前の正常リビジョンへトラフィックを戻す(`gcloud run services update-traffic`。オプションは実施時に公式資料で確認)。
- 緊急停止: `--max-instances 0`、またはテナント停止、接続の一括失効。
- データ(Firestore)の変更を伴うリリースは、事前にバックアップと戻し手順を用意する(未整備)。

## 他製品への影響を避けるルール

- OS の変更は **OS だけのコミット**にする(他製品と同じコミットだと `deploy.yml` が起動する。`docs/proposals/DEPLOY_YML_REVIEW.md`)。
- `deploy/` と `.github/` は承認なしに変更しない。
- 既存 8 つの本番プロジェクトに、OS のデプロイ先を向けない(#1 のチェックで防ぐ)。


## 構成(2026-12-04 追記・承認後に作成するもの)

| 項目 | 値 |
|---|---|
| プロジェクト / リージョン | `shigotoku-os-prod` / `asia-northeast1` |
| Cloud Run | `os-api`(os.shigotoku.com)、`mcp`(mcp.shigotoku.com/mcp)。実行 SA は `os-api-runtime` / `mcp-runtime`(別々・最小権限) |
| 有効化する API | run, firestore, cloudkms, secretmanager, artifactregistry, cloudbuild(不要なら省略), drive |
| Firestore | 東京・Native。複合索引は現状不要。TTL: `oauth_*` の `expireAt` |
| KMS | 東京の鍵リング 1 つ。暗号化/復号は対象鍵のみ `os-api-runtime` に付与 |
| Secret Manager | `google-oauth-client-secret`、`session-secret`、`csrf-secret`(コードに埋め込まない) |
| Artifact Registry | `asia-northeast1` に Docker リポジトリ 1 つ |
| OAuth クライアント | 種別: Web。リダイレクト URI: `https://os.shigotoku.com/auth/google/callback`。MCP 側の OAuth 戻り先は MCP クライアントが登録する |
| DNS / HTTPS | Cloud Run ドメインマッピング(証明書は自動)。DNS 変更は承認後 |
| 環境変数 | `SHIGOTOKU_ENV=production`(dev login を拒否)、`PORT` |
| 目安コスト | 小規模は Cloud Run 無料枠 + Firestore 少量で月数百円〜数千円。KMS 鍵 1 つ約 \.06/月。実運用で再見積り |

## ローカルからのデプロイ手順(骨子)
1. 上記チェック → `docker build` → `gcloud run deploy <service> --image ... --region asia-northeast1 --service-account <runtime-sa>`(オプションは実施時に公式資料で確認)。
2. ヘルスチェック: `/healthz`。MCP: トークンなし `POST /mcp` が 401。
3. ロールバック: 前リビジョンへトラフィックを戻す。
