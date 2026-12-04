# 最終報告(2026-12-04): Shigotoku OS / MCP / AI Bridge 追加開発

## 1. 実装した内容
- **AI Bridge:** 実行エンジンをアダプター方式に(cursor-cli / grok-cli / mock)。`executorArgs` など汎用設定(旧 `cursor*` も読める)。ジョブ単位の基点コミット固定 + 独立 git worktree。auto-approve は `isolation: verification` かつ remote なしのみ。環境変数の許可リスト。`unattendedApproved` なしの常時運転を拒否。結果に実行 CLI 名を記録。
- **OAuth/MCP:** OAuth 状態(クライアント・同意要求・認可コード・トークン)を Repository に永続化(再起動・複数インスタンス対応)。dev login の本番ガード。失効トークンで 500 + スタック漏えいしていた不具合を修正。
- **画面(`/app`):** アプリ(バジット等の AI 連携の入口)、ダッシュボード、保存先、AI 接続と解除、成果物と承認、メンバーと権限、使用量・監査ログ。
- **文書:** CURRENT_STATUS(現状のみに書き直し)、CHANGELOG、GCP_REMAINING_REQUEST、DEPLOYMENT、AI_BRIDGE_SETUP、ADR-OS-0021(アプリ・コネクタ、承認待ち)。

## 2. 変更したファイル(主なもの)
`apps/server/src/{oauth,domain,firestore-repository,os-app,ui,apps-catalog}.ts`、`apps/server/src/live/bridge-live-cli.ts`、`packages/bridge/src/{executor,policy,schema,runner}.ts`、`apps/agent/src/cli.ts`、各テスト、`docs/*`、`docs/adr/ADR-OS-0021.md`。

## 3. テスト結果
- 型チェック合格。通常実行 134 合格 / 8 スキップ。Firestore エミュレータ付き 142 合格。
- 実 Drive(live:drive 18 / live:mcp 10 / live:bridge 10)全 PASS。実 CLI + 実 Drive(live:bridge:cli)5 / 5 PASS。

## 4. 実環境で確認した項目
実 Drive、実 Cursor からの MCP 接続(OAuth・ツール全項目)、実 Grok Build CLI(単体・実 Drive 保存・修正依頼 3 往復と上限での FAILED)、ブラウザでの `/app` 表示(ローカル)。

## 5. モック・模擬のみの項目
MCP 模擬クライアント(失効・回転・越境・インジェクション・レート制限・再起動)、Firestore エミュレータ、Mock Drive での画面 API 試験、偽 CLI での worktree・auto-approve 制限の試験。

## 6. 実施していない項目と理由
- 実 ChatGPT 接続: 公開 HTTPS が必要(GCP 整備待ち)。
- 実 Cursor CLI(`cursor-agent`): 未導入。Grok の結果で代用しない。
- Google ログイン、Firestore/KMS/Secret Manager/Cloud Run の実環境、DNS、本番デプロイ: 承認前の本番変更に当たるため未実施。
- WSL での CLI、契約上の無人実行可否・費用上限の確認(人が確認)。
- ファイル検索・プレビュー画面(API 未実装)。

## 7. 残るセキュリティ課題
1. CLI の OS レベル隔離(ネットワーク・コマンド・ファイル)が未実装。資格情報ファイル(~ 配下)は読める。専用 OS ユーザー/VM が必要。
2. 機密クライアントの `client_secret` が保存時に暗号化されていない。
3. 監査ログの閲覧はインスタンスのメモリ上(本番は Cloud Logging / Firestore)。
4. Firestore の TTL ポリシー(`oauth_*` の `expireAt`)未設定。
5. drive.file + Picker で企業共有が成立するか(REQ-DRV-010)が未検証。
6. Bridge のジョブキューはローカルファイル(複数 PC では Firestore のリースが必要)。

## 8. 責任者に必要な操作
- ADR-OS-0021 の承認(バジットでのスパイクの可否、既存キー方式の併用)。
- Cursor CLI の導入・サインイン(Cursor の実機検証をする場合)。
- 契約条件・費用上限の確認(無人運転を許可する前提)。
- GCP の上限緩和確認。

## 9. ChatGPT に依頼する GCP 構築
GCP_REMAINING_REQUEST.md §3・§6 と DEPLOYMENT.md の構成表のとおり: `shigotoku-os-prod`(asia-northeast1)に Cloud Run 2 サービス(os-api / mcp)、最小権限のサービスアカウント、Firestore(東京)と `oauth_*` の TTL、KMS、Secret Manager、Artifact Registry、OAuth クライアント(リダイレクト URI)、os./mcp. のドメイン。作成前に本書の承認項目を確認すること。

## 10. 次の作業
1. ADR-OS-0021 承認後、バジットで OS 発行トークンの検証スパイク。
2. Google ログインの実装(本番手前まで)。
3. ファイル検索・プレビュー、監査ログの永続化。
4. GCP 整備後に実 ChatGPT 接続の検証。