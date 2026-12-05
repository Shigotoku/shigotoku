# CHANGELOG

## 2026-12-02
- `shigotoku-os/` を新設。設計レビュー資料 v0.1、README、AGENTS、管理ドキュメント、Cursor ルールの雛形を追加。コード・クラウド設定・既存ファイルの変更なし。

- .github/workflows/deploy.yml の push トリガーに paths-ignore: shigotoku-os/** を追加(責任者承認済み)。
- 設計 v0.2: dev 環境を廃止、費用試算を再計算(固定費ほぼ 0、1 社約 9 円/月)、責任者回答を反映、Drive 暫定参照手段を追加。

- v0.3 案: 暫定手動運用をやめ最初から自社 MCP(MCP v0)を作る案、連携方針、分離可能性の方針を追加(承認待ち)。

- MCP v0 実装(ローカル): packages/storage(範囲固定の読取専用ストレージ、Google/Memory 実装)、apps/server(MCP: search_documents / read_document、Bearer 認証、レート制限、監査ログ)、試験 32 件、os-ci.yml、Dockerfile、セットアップ手順書。HTTP フレームワークは v0 では Hono でなく素の `node:http`(依存最小化)。

## 2026-12-03
- AI Bridge Phase 0(暫定版): packages/bridge(スキーマ・状態遷移・ファイルベースのジョブストア・許可リスト・実行器・ランナー)、apps/agent(bridge CLI)、試験 26 件、AI_BRIDGE_SETUP / TEST_PLAN / IMPLEMENTATION_REPORT を追加。実 Cursor CLI・実 Drive は未検証。既存コード・他製品は無変更。
- 要件定義書 v2.0(docs/REQUIREMENTS.md、正本)、ADR-OS-0009〜0020 本文(docs/adr/)、docs/infrastructure/GCP_REQUEST.md、MCP_OAUTH_REQUEST.md を追加。DECISIONS.md に索引を追記。実環境の確認・設定変更は未実施。

## 2026-12-03(Phase 1 ローカル実装)
- 文書: ROADMAP / SECURITY / DEPLOYMENT / MCP_TOOL_SPEC / TEST_PLAN、proposals/DEPLOY_YML_REVIEW を追加。REQUIREMENTS に REQ-DRV-009/010(ログイン時 Drive 自動接続と drive.file の共有リスク)、REQ-OPS-006(admin 恒常運用)、責任者回答を反映。ADR-0009 / 0012 / 0015 を追記。
- 実装: OAuth 認可サーバー(公式 MCP SDK のハンドラ + 不透明トークン・15 分・ローテーション・盗用検知・即時失効)、MCP に save_document(新規保存のみ・冪等・操作状態)、テナント/ユーザー/接続/保存先/利用量モデル、同意画面、接続解除 API、ScopedStorage(新規作成)、Google Drive の createTextFile(未検証)、ローカル確認用 dev-os。試験 81 件合格(越境・失効・部分失敗を含む)。


## 2026-12-03
- Phase 2: update_document / get_document_info、競合検出と改訂版、承認 API、文書状態、テナント共有フォルダ(REQ-DRV-011)。テスト 94 件。


- 案 B 採用: ワークスペース共有フォルダ登録 API(検証ファイルによる取り違え防止)。テスト 99 件。

- 実 Drive 接続(ADC + impersonation、検証専用)、live 試験スクリプト、AI Bridge 同時取得の二重実行バグ修正、FirestoreRepository(エミュレータ契約テスト付き・未実行)、KeyProvider(Local/CloudKms)。テスト 113 件 + 6 スキップ。

- 2026-12-04: 新PCで再開。実 Drive 試験(live:drive 18/live:mcp 10/live:bridge 10 PASS、各 1 SKIP)を実施し 04_TestResults に保存。コード変更なし(ドキュメントのみ)。

- 2026-12-04: 実 Cursor から MCP 接続試験(全 PASS)。ドキュメントのみ変更。

## 旧 CURRENT_STATUS の履歴(2026-12-04 に CURRENT_STATUS を現状のみへ書き直したため退避)

# CURRENT_STATUS

最終更新: 2026-12-03(要件定義 v2.0 / Phase 1 ローカル実装)

## フェーズ

**G0.5(MCP v0)** — 責任者承認済み(読取専用 2 ツール・1 フォルダ限定・Bearer)。**ローカル実装とテストは完了。クラウド構築・Drive 共有・デプロイは未実施(`infra/runbooks/mcp-v0-setup.md`、人間が実施)。**

## 実施済み

- 既存リポジトリの読み取り調査(構成、ADR、CI/CD、Firebase プロジェクト一覧)。
- `shigotoku-os/` に設計レビュー資料と管理ドキュメントの雛形を作成。

## 責任者回答の反映(2026-12-02)

モノレポ / Firestore / `os.shigotoku.com` / 法人名義 / サービスアカウント方式 / dev なし(本番のみ)を確定。`deploy.yml` に `shigotoku-os/**` の除外を追加(コミット済み)。詳細は `DESIGN_REVIEW_v0.1.md` §13.0。

## 未実施・ブロッカー

| 項目 | 状態 |
|---|---|
| Drive 既存資料(00_AI_CONTEXT 等)の照合 | **未実施**。`docs/_drive-import/` に資料が置かれ次第、照合(暫定手段は §13.5) |
| 既存製品仕様書(Google ドキュメント)の照合 | 未実施 |
| GCP/Firebase 実環境(権限・請求・名義)の調査 | 未実施(承認後に読み取りのみ) |
| ChatGPT/Cursor の MCP 実接続要件の確認 | 未実施(G0 スパイク) |
| 設計承認 | 待ち |

## 次のアクション

1. 責任者・ChatGPT が `DESIGN_REVIEW_v0.1.md` をレビュー(§13.1 Q1〜Q11 に回答)。
2. Drive 資料を読める状態にし、要件・意思決定記録と照合して差分を提出。
3. 承認後、G0 スパイク(MCP OAuth)→ G1 着手。



## 2026-12-03 の状況
- 要件定義書 v2.0(REQUIREMENTS.md)が正本(承認待ち)。ADR-OS-0009〜0020、GCP/OAuth 依頼書を作成。
- Phase 0(AI Bridge)・Phase 1(OAuth + MCP + 新規保存)はローカルで実装済み。**実接続・Firestore・KMS・Google ログインは未**。
- ブロッカー: GCP プロジェクト、os. / mcp. ドメイン(責任者が用意)、Google OAuth クライアント、実 ChatGPT/Cursor の接続確認。
- 最大のリスク: drive.file で企業の共有利用が成立するか(REQ-DRV-010)。
- 詳細: IMPLEMENTATION_REPORT.md、TEST_PLAN.md。



## 2026-12-03
Phase 2 完了(モック環境)。次は実 Drive 方式検証(ADR-OS-0009 追記)と、GCP・ドメイン確定後の Firestore/KMS・Google ログイン・画面。



## 2026-12-04(新PCで再開)
- 新PC(Windows 11 / Node 22.20)で既存実装の復旧を確認。
pm install 後、型チェック合格、テスト 7 ファイル / 113 合格・6 スキップ。
- ADC を admin@shigotoku.com で設定後、**実 Drive 試験**を実行: live:drive 18 PASS / 0 FAIL / 1 SKIP(B8e 人手再現)、live:mcp 10 PASS / 0 FAIL / 1 SKIP(C9 実クライアント)、live:bridge 10 PASS / 0 FAIL / 1 SKIP(D10 実 Cursor CLI)。結果は 04_TestResults に保存済み。
- 注意: live:mcp は SDK による**模擬クライアント**で、実 ChatGPT / 実 Cursor の接続は未確認。live:bridge の実行は Mock。
- 未実施: 実 Cursor からの MCP 接続(serve モード)、実 ChatGPT 接続(外部 HTTPS 要)、Firestore Emulator 試験、KMS 実環境、請求先上限緩和の確認(GCP 側)。

- 実 Cursor からの MCP 接続試験(Phase 4)を実施し全 PASS(MCP_REAL_CONNECTION_REPORT §6)。ポートは 8788 を使うこと(8787 は Cursor の OAuth 戻りと衝突)。実 ChatGPT 接続は未。


## 2026-12-04(追記)
- OAuth 状態(クライアント・同意要求・認可コード・トークン)を Repository へ永続化。失効トークンで 500 + スタック漏えいしていた不具合を修正(認証エラー文面を ASCII 化)。dev login の本番ガード。追加セキュリティ試験。Firestore エミュレータ 130 件合格。
- AI Bridge を実 Grok CLI で検証、作業ブランチを毎回基点ブランチから分岐するよう修正。

## 2026-12-05
- Drive ユーザー OAuth(drive.file)のサーバー側を追加(認可・暗号化保存・更新・失効検知・解除・Picker 用トークン・ファイル登録・監査)。DriveConnection をリポジトリに追加(Memory / Firestore)。テスト 14 件。
- `SHIGOTOKU_MCP_URL` を追加(MCP を別ホストで公開できる)。
- 運営者の入場ポリシー(shigotoku.com かつ許可リスト。既定 admin@shigotoku.com のみ)と、運営者ごとのトークン(`SHIGOTOKU_OPERATOR_TOKENS`)。旧 `SHIGOTOKU_OPERATOR_TOKEN_SHA256` は廃止。
- グループ(部署・チーム)単位の領域閲覧許可。`packages/core` の切り出し(型・カタログ・契約・席数・権限の判定)。
- 使い方ガイド(バジット)を再構成。
- ADR-OS-0023〜0026、CONTROL_REQUIREMENTS、CHATGPT_REPORT_v1.3 を追加。
