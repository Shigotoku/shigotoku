# Shigotoku GCP基盤整備完了報告
2026年12月4日

## 1. 今回のGCP設定完了事項

以下のIAM設定を実施し、設定後の反映も確認済みです。

### Shigotoku OS
プロジェクト：shigotoku-os-prod

mcp-runtime、os-api-runtimeに以下を付与済み。
- roles/logging.logWriter
- roles/monitoring.metricWriter

### Shigotoku Control
プロジェクト：shigotoku-control-prod

control-runtimeに以下を付与済み。
- roles/logging.logWriter
- roles/monitoring.metricWriter

### BuzzIt
プロジェクト：shigotoku-buzzit-prod

buzzit-runtimeに以下を追加付与済み。
- roles/firebaseauth.viewer
- 自身のサービスアカウントに対するroles/iam.serviceAccountTokenCreator
- Secret Managerの既存10項目に対する個別secretAccessor

Firestore、Storage、Logging、Monitoringの既存権限も維持しています。

## 2. 残存するGCP側の課題

- OS・Controlの請求先は未接続。
- Googleの上限緩和承認待ち。
- Firestore・KMS・Cloud Run・Artifact Registryの構築は未完了。
- 本番環境での実行権限試験は未実施。

## 3. 役割分担の更新

独自ドメイン・DNS・各アプリのURL管理はCursor側で担当してください。

ChatGPT側はGCP、Firebase、IAM、GA4、データ移行、セキュリティ、クラウド費用管理を担当します。

## 4. 今後の依頼

現在進行中のOS・MCP・AI Bridge開発を優先し、引き続き進めてください。

その作業が完了した段階で、以下をまとめて報告してください。

- OS・MCPの最新GCP_REQUEST.md
- 最新DEPLOYMENT.md
- 必要なFirestore・KMS・Secret Manager構成
- 各実行用サービスアカウントの必要権限
- BuzzItの独立環境へのデプロイ前検証手順
- BuzzItのCORS許可オリジン
- BuzzItのデータ移行リハーサル手順
- DeckIt・RunwithのFirestore東京移行に関するコード依存関係

本番デプロイやデータ移行は別途確認後に実施します。

今回の設定結果をCURRENT_STATUS.mdおよびGCP関連文書に反映してください。