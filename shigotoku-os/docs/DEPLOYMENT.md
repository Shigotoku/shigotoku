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
