# SHIGOTOKU_GCP_REQUEST(GCP 設定変更依頼書・統合版)

- 作成: 2026-12-03 / 版: 1.0(ドラフト・責任者承認前)
- 宛先: ChatGPT(GCP 設定担当)。**Cursor 側は GCP・DNS・Google 設定を一切変更していない。**
- 統合元: 本書(Firestore 移行・旧プロジェクト整理)+ `shigotoku-os/docs/infrastructure/GCP_REQUEST.md`(OS 共通)+ `MCP_OAUTH_REQUEST.md`(MCP・OAuth)。OS 側の詳細・コマンド案・費用概算は元の 2 文書を正とし、本書は**実施順序と承認ゲート**を一本化する。
- 根拠: `SHIGOTOKU_GCP_DEPENDENCY_REPORT.md`、`SHIGOTOKU_FIRESTORE_MIGRATION_PLAN.md`
- 原則: 秘密情報(鍵・トークン・クライアントシークレット)は Git・チャットに書かない。**破壊的操作(削除・上書き・ルール変更・DNS 変更)は個別承認**。コマンドは案であり、実施前に公式資料でオプションを確認する。

## 凡例

- 【R】読取のみ(承認不要で実施可) / 【W】変更(承認後)/ 【D】破壊的・不可逆(個別承認)

---

## A. 読取確認(最初に実施・変更なし)【R】

| # | 確認内容 | 目的 | コマンド案 |
|---|---|---|---|
| A1 | DeckIt の `(default)` DB: ロケーション・タイプ・PITR・削除保護 | 移行元の把握 | `gcloud firestore databases list --project shigotoku-deckit-prod` |
| A2 | Runwith の `(default)` DB: 同上 | 同上 | `gcloud firestore databases list --project shigotoku-runwith-prod` |
| A3 | 両 DB のコレクション別件数・概算容量・最終更新(コンソールまたは Admin SDK の読取) | 移行方式の判断(§B 方式 A/B) | コンソール「データ」、使用量メトリクス |
| A4 | 東京確保済み 6 製品(BuzzIt・ClipIt・ShapeIt・RaiseIt・PreDeck・WrapIt)の DB 名とロケーション | `(default)` か名前付きか(名前付きならコード修正が必要) | 各プロジェクトで `databases list` |
| A5 | 既存の Firestore バックアップ・スケジュール・PITR | 切替前バックアップの要否 | `gcloud firestore backups schedules list` ほか |
| A6 | DeckIt Cloud Run のサービスアカウントと付与ロール、条件付き IAM の有無 | 名前付き DB への書込権限 | `gcloud run services describe deckit-app --region asia-northeast1`、`gcloud projects get-iam-policy` |
| A7 | `shigotoku-prod` の現状: Firestore のコレクション一覧、Cloud Scheduler の状態(PAUSED か)、Functions、Hosting サイト、請求、Auth ユーザー数 | 旧環境の二重稼働・残存データの把握 | `gcloud scheduler jobs list --location asia-northeast1 --project shigotoku-prod` ほか(すべて list/describe) |
| A8 | `deploy.yml` が使う `FIREBASE_TOKEN` の発行者・権限範囲 | 長寿命トークンのリスク確認 | GitHub Secrets の発行者(値は見ない)、発行アカウントの IAM |
| A9 | 組織・請求先・組織ポリシー(鍵作成禁止・リージョン制限)・ドメイン所有者 | OS 新規プロジェクトの前提 | `gcloud organizations list`、`gcloud billing accounts list`、`gcloud resource-manager org-policies list` |
| A10 | Firestore の名前付き DB 数の上限・課金単価・東京リージョンの料金 | 費用見積り | 公式料金表・クォータページ |

**回答を `docs/` に記録できる形(値の要約。秘密を含めない)で共有してほしい。**

---

## B. DeckIt・Runwith の東京 Firestore(名前付き DB `tokyo`)【W】

承認条件: A1〜A6 の回答 + 責任者の方式承認(`MIGRATION_PLAN` §5.3 G-M0)。

| # | 作業 | 備考 |
|---|---|---|
| B1 | 両プロジェクトに名前付き DB `tokyo` を作成(Native、`asia-northeast1`)。**削除保護を有効化**【W】 | `gcloud firestore databases create --database=tokyo --location=asia-northeast1 --type=firestore-native --delete-protection --project <PROJECT>`(**オプションは実施時に確認**) |
| B2 | `tokyo` の PITR・バックアップスケジュール(保持期間は責任者決定)【W】 | A5 の結果に合わせる |
| B3 | IAM: Cloud Run の SA(DeckIt)と、管理者がルール配備できる権限が `tokyo` にも及ぶこと【W】 | A6 の結果で判断。条件付き IAM がある場合は DB 条件を追加 |
| B4 | ルール・インデックス配備(`tokyo` のみ。**`(default)` には配備しない**)【W】 | Cursor がファイルを用意(`firebase.*.json` の配列化)。配備は ChatGPT またはローカル管理者が実行。インデックスは**データ投入前**に作成し完了を待つ |
| B5 | データ複製方式の準備: 方式 A なら一時 GCS バケット(東京)とエクスポート権限、方式 B なら Admin SDK 用の読取権限【W】 | 複製元は**読取のみ**。一時バケットは作業後に削除(別承認) |
| B6 | 切替前に `(default)` のバックアップ(マネージドエクスポート)取得【W】 | 取得先・保持期間を責任者が決定 |
| B7 | DeckIt: Cloud Run の環境変数 `FIRESTORE_DATABASE_ID=tokyo` 設定(切替時のみ)【W】 | コード反映が先。切替・ロールバックはリビジョン単位 |
| B8 | Runwith: ビルド変数 `VITE_FIRESTORE_DATABASE_ID=tokyo` での再配備(切替時のみ)【W】 | 本番 Hosting の更新を伴う。ローカル配備 |
| B9 | 切替後の観察完了後、`(default)` の扱い(保持 / 読取専用ルール / 削除)を決定 | **削除は【D】。今回の範囲外・別承認** |

---

## C. 旧 `shigotoku-prod` の整理(**読取と提案のみ。削除・停止は別承認**)

| # | 作業 | 区分 | 備考 |
|---|---|---|---|
| C1 | A7 の結果を提出(Scheduler・Functions・Hosting・Firestore・Auth の実在と状態) | 【R】 | 旧 BuzzIt Scheduler が PAUSED であることを確認(二重投稿防止) |
| C2 | **共有 Web(`shigotoku-web`)の移転要否の検討** | 【R】→提案 | 全 8 製品の LP とコーポレートが旧プロジェクトで配信されている。旧を閉じる前に、配信先を新設の「共有 Web 用プロジェクト」へ移す設計が必要(DNS 変更を伴う → 別承認) |
| C3 | 旧 Runwith データ(`runwith_*`)・旧 BuzzIt データの扱い(保持期間・削除方針)の決定材料を提出 | 【R】 | **削除は【D】。実施しない** |
| C4 | 旧環境の費用(月額)と、残すリソースの最小構成 | 【R】 | Hosting のみ残す案を想定 |
| C5 | `.firebaserc` の `default` 廃止・旧 `firebase.json` の退避(**リポジトリ変更**) | 提案(Cursor) | 承認後に Cursor が提案差分を出す。GCP 側の作業なし |

---

## D. Shigotoku OS 用の新規プロジェクト(詳細は OS 側 2 文書)

Phase 1 の最優先は**ChatGPT・Cursor ↔ Google Drive の往復試験**。以下は往復試験に必要な最小構成。

| # | 作業 | 区分 | 備考 |
|---|---|---|---|
| D1 | 請求先確認(法人名義)・**予算アラート**(金額は責任者決定) | 【W】 | 既存 8 プロジェクトは再利用しない |
| D2 | プロジェクト作成 `shigotoku-os-prod`(候補名) | 【W】 | 本番のみ。dev なし(責任者回答) |
| D3 | API 有効化: Cloud Run、Artifact Registry、Firestore、Identity Platform/Auth、Cloud KMS、Secret Manager、Drive API、Logging/Monitoring。Docs/Sheets/Slides は**有効化しない** | 【W】 | Picker 用の API 名は Console で確認【未確認】 |
| D4 | Firestore: **名前付き `tokyo`** または `(default)` を東京で作成(**他製品と揃えるため、名前は責任者が決定**) | 【W】 | OS コードは `FIRESTORE_DATABASE_ID` で切替可能にする(REQ-DAT-006) |
| D5 | サービスアカウント(**JSON 鍵は作らない**): `mcp-runtime`、`os-api-runtime`。最小ロール(リソース単位) | 【W】 | 付与ロールは `GCP_REQUEST.md` §5 |
| D6 | KMS: キーリング 1・対称鍵 1(OAuth リフレッシュトークン暗号化用)。`os-api-runtime` にのみ暗復号 | 【W】 | 直接暗号化 vs 封筒暗号は ADR-OS-0019 |
| D7 | Secret Manager: Google OAuth クライアントシークレット、トークン署名鍵。**顧客別シークレットは作らない** | 【W】 | |
| D8 | **Google OAuth(Drive)**: 同意画面を**テストモード**で作成。クライアント ID 作成。スコープは `openid email profile` + `drive.file`。リダイレクト URI は確定ドメインで登録 | 【W】 | **ユーザー単位の認可**。審査要否・費用・期間を確認【未確認】。`drive` 等の制限付きスコープは検証結果が出るまで申請しない |
| D9 | Cloud Run: `shigotoku-mcp`、`shigotoku-os-api`(`asia-northeast1`、min=0、max 小さく) | 【W】 | 初回は人間がローカルからデプロイ(GitHub Actions は使わない) |
| D10 | ドメイン・DNS: `os.shigotoku.com`、`mcp.shigotoku.com` | 【W】**要・個別承認** | **DNS 変更は責任者承認後のみ**。それまで URL は仮置き。`shigotoku.com` 本体・各製品の DNS は触らない |
| D11 | 試験用 Drive: 試験専用フォルダ(`AI-Bridge/` 等)と共有設定。**既存共有ドライブ「社内情報 ChatGPT×Cursor」は無断変更しない** | 【W】 | 試験用フォルダのみ |
| D12 | 実接続スパイク(G0): ChatGPT・Cursor からの MCP 接続(OAuth メタデータ探索・クライアント登録方式・リダイレクト URI) | 試験 | 結果で `MCP_OAUTH_REQUEST.md` を確定 |
| D13 | 監視・アラート(5xx、429、予算、KMS 失敗) | 【W】 | |

### 往復試験(REQ-TST-001)の最終合格条件【最優先】

1. ChatGPT で資料 A を作成 → MCP の `save_document` で**ユーザー自身の Drive**に保存。
2. Cursor で A を `search_documents` / `read_document` で読み、資料 B を作成して保存。
3. ChatGPT で B を読み、レビュー。
4. OS 上(または Drive)で A・B を確認。
5. **別ユーザー**の接続では A・B が読めず、他ユーザーの Drive トークンが使われないこと(越境・トークン非共有の確認)。接続解除後は新規操作が拒否されること。

> モック・エミュレータでの合格のみで最終合格としない(REQ-TST-004)。自動モック試験はローカルで 81 件合格済み。

---

## E. 実施順序(承認ゲート付き)

| 順 | 作業 | ゲート |
|---|---|---|
| 1 | **A(読取確認)** | なし(読取のみ) |
| 2 | 結果レビュー → 方式・ロケーション・名前の決定 | 責任者承認 |
| 3 | **D1〜D8(OS 基盤)**。往復試験を最優先 | 予算・名義・OAuth 公開範囲の承認 |
| 4 | D9〜D12(デプロイ・DNS・実接続) | DNS 変更は個別承認 |
| 5 | **B(DeckIt・Runwith 移行)**:B1〜B4 → 複製 → 切替 | `MIGRATION_PLAN` のゲート G-M0〜G-M4 |
| 6 | 観察後、B9・C の扱い決定 | 別承認(削除は最後) |

優先度: **OS の往復試験(3→4)を、Firestore 移行(5)より先**に進める(責任者方針: OS の Phase 1 を遅らせない)。ただし A(読取確認)は並行して早期に実施する。

---

## F. 禁止事項(再掲)

- 既存 8 プロジェクトの設定変更(B・C の承認済み項目を除く)、本番デプロイ、データ削除、DNS 変更、既存ワークフロー(`.github/`)変更を、承認なしに行わない。
- `(default)` DB の削除・上書き・ルール変更を行わない。
- サービスアカウント JSON 鍵の作成、ドメイン全体の委任を使わない。
- OAuth トークン・クライアントシークレットをログ・Git・チャットに出さない。

## G. Cursor 側が用意するもの

| 項目 | 状態 |
|---|---|
| `firebase.deckit.json` / `firebase.runwith.json` の `tokyo` 対応案、環境変数追加、コード差分(`MIGRATION_PLAN` §3) | 承認後に作成 |
| 移行スクリプト(読取元ガード付き) | 承認後に作成 |
| OS の `FIRESTORE_DATABASE_ID` 対応(Firestore 実装時) | Phase 1 実装時 |
| 回答の取り込み・文書更新 | 随時 |
