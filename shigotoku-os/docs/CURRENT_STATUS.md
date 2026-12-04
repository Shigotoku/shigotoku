# CURRENT_STATUS

最終更新: 2026-12-04(現在の事実のみ。履歴は CHANGELOG.md)

## 現在のフェーズ
Phase 0〜4 のローカル実装と、実 Drive・実 Cursor(MCP・CLI)での検証が完了。**未実施: 実 ChatGPT からの接続、Google ログイン、Firestore/KMS の実環境、一般ユーザー向け画面、本番デプロイ。**

## 実機で確認済み(実環境)
| 項目 | 内容 |
|---|---|
| 実 Drive | 検証用共有ドライブで live:drive 18 / live:mcp 10 / live:bridge 10 すべて PASS(admin@shigotoku.com の ADC + drive-test-runtime の impersonation。検証専用) |
| 実 Cursor → MCP | OAuth 2.1(PKCE・同意画面)で接続し、ツールの全項目 PASS(MCP_REAL_CONNECTION_REPORT §6)。**検証サーバーは PORT=8788**(8787 は Cursor の OAuth 戻りと衝突する)。検証後に停止し mcp.json のエントリは削除済み |
| 実 **Grok Build CLI**(`grok` 2.0.9, Windows) | 取得→変更→自己テスト→コミット、重複防止、STOP、requeue、タイムアウト、**実 Drive 保存 + 修正依頼 3 往復(上限で FAILED)**を確認(`npm run live:bridge:cli`) |
| 実 **Cursor CLI**(`cursor-agent`) | **未検証**(未導入)。Grok の結果を Cursor の結果として扱わない |
| AI Bridge の構造 | 実行エンジンはアダプター方式(cursor-cli / grok-cli / mock)。ジョブごとに基点コミット固定 + 独立 worktree。auto-approve は `isolation: verification` かつ remote なしのみ。`unattendedApproved: false` の間は常時運転不可。OS レベルの隔離(ネットワーク・コマンド・ファイル)は未実装 |
| 一般ユーザー向け画面(`/app`) | ローカル実装済み(ダッシュボード・保存先・AI 接続と解除・成果物と承認)。メンバー管理(権限変更・削除と AI 接続の失効)、使用量(6 か月)、監査ログ(直近 200 件。インスタンスのメモリ上)も実装。ファイル検索・プレビュー(許可フォルダ内のみ。他テナントは 404)も実装。試験は `os-app.test.ts`(Mock Drive)。実ブラウザでの目視確認と Google ログインは未 |

## 模擬(SDK・Mock・エミュレータ)での確認のみ
- MCP の模擬クライアント(MCP SDK)による試験: 失効・リフレッシュ回転と再利用検知・テナント越境・不正 ID・プロンプトインジェクション・レート制限・監査ログに秘密が入らないこと・サーバー再起動後の継続。
- Firestore エミュレータ(Java 21 が必要。`firebase emulators:exec --only firestore --project demo-shigotoku-os "npx vitest run"`): 130 件合格。テナント分離、並行加算、冪等性、OAuth 状態の永続化と原子的な 1 回限り利用。
- 通常実行(エミュレータなし): 141 合格 / 8 スキップ(エミュレータ付きは 149)。
- AI Bridge のジョブキューはローカルファイル(FsJobStore)。Firestore のリースは未実装。

## 未実施
- 実 ChatGPT からの接続(外部 HTTPS の公開が必要。承認前は実施しない)。
- Google ログイン(本番)。現在は dev login のみで、`NODE_ENV` / `SHIGOTOKU_ENV` が production だと起動時に拒否される。
- Firestore・KMS・Secret Manager の実環境、Cloud Run、DNS、本番デプロイ。
- 監査ログ表示の永続化(本番は Cloud Logging / Firestore)。
- 実 CLI 経由の Drive 保存、WSL での CLI、最大試行 3 回の実 CLI 通し、契約上の無人実行・費用上限の確認(人が確認)。

## GCP の状況
プロジェクト数上限の緩和待ち(請求先アカウント)。`shigotoku-os-prod` の本番リソースは未作成。詳細と依頼は GCP_REMAINING_REQUEST.md、デプロイ手順は DEPLOYMENT.md。

## 既知の本番前課題
0. **領域ごとの閲覧制限が未実装**: 労務・人事・会計の資料(個人情報を含みやすい)も、保存先フォルダ全体が全員に見える。領域ごとのサブフォルダ + 権限(OS の権限と Drive の権限の両方)の設計が必要(画面には注意書きを表示済み)。
1. Firestore の TTL ポリシー(`oauth_*` の `expireAt`)の設定。
2. 機密クライアントの `client_secret` の保存時暗号化。
3. drive.file + Picker で企業共有が成立するか(REQ-DRV-010)の検証。
4. Bridge ジョブキューの Firestore 化。

## アプリ・コネクタ(ADR-OS-0021 スパイク)
OS 側は実装・試験済み(アプリ宛てトークン + `/oauth/introspect`)。バジット本体は未変更(uid・キャラの対応づけ等の設計が必要。ADR 追記を参照)。バジットの既存キー方式は残す。必須受入試験(資料 A→B→レビュー、越境・解除後の拒否)は模擬クライアントで合格。実クライアントは GCP 整備後。

## 画面の構成(2026-12-04 刷新)
全社員が 1 か所から情報にたどり着ける入口。サイドバー: ホーム / 領域(労務・会計・人事・営業・総務・法務)/ ファイル・成果物・アプリ・チーム / 準備中(タスク・カレンダー・プロジェクト・ナレッジ・自動化)/ AI 接続・設定。ホームは『今日の仕事』(承認待ち・今週の成果物・接続中の AI・今月の AI 操作)、はじめかた、今日やること(承認待ち)、AI アシスタント、領域とアプリの入口。領域ページは『AI への依頼文(コピー)』と『この領域の資料(キーワード検索)』。配色はコーポレートサイトの青×白。領域の資料は暫定のキーワード検索で、フォルダ規約の確定後に置き換える。

## 製品方針(アプリ × AI)
シゴトクOS は「シゴトクのアプリを簡単に使い始め、AI に簡単につなげる入口」。画面の最初のタブは「アプリ」で、アプリごとに『AI にできること』『つなぎ方』『AI に送る依頼文』を示す。**当面は各アプリの既存の AI 連携(例: バジットの MCP = キー方式)の手順を 1 か所に集めるだけ**で、OS の 1 回の認可で複数アプリに接続する統合は未実装(次の設計課題: アプリ側 MCP をどう OS の認可・監査・テナントに載せるか)。カタログで『利用できます』にしているのはバジットと OS 資料のみ(事実に基づく)。他アプリは『準備中』。

## 次のアクション
1. 責任者: GCP 上限緩和の確認、本書「未実施」の承認判断(ChatGPT 接続用の公開手段、契約確認)。
2. 開発: ADR-OS-0021(アプリ・コネクタ)の承認後、バジットでスパイク。Google ログイン実装(本番手前まで)。GCP 側の整備は ChatGPT 側で並行して進める。