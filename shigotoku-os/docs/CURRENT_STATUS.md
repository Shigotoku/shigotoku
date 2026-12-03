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
