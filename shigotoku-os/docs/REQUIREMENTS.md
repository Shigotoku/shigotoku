# REQUIREMENTS(正本)

- **Version: 2.0**(2026-12-03。同日、全製品 GCP 整理の調査結果を追補: REQ-DRV-011、REQ-DAT-006、REQ-TEN-004、REQ-TST-005、§2 の既存資産)
- 状態: **ドラフト(責任者の承認待ち)**。本書が正本。以降、旧版との差分指示を重ねない。
- 統合元(履歴として保管・参照のみ): 追加要件定義書 v1.1、開発継続指示 v1.2、設計レビュー回答・v2.0 策定指示、AI Bridge 追加開発指示、実装開始指示、`13_CURSOR_KICKOFF_v0.2.md`、`DESIGN_REVIEW_v0.1.md`。
- 記法: 【事実】確認済み / 【未確認】未検証 / 【提案】設計案 / 【決定】責任者の回答で確定。要件 ID は `REQ-<領域>-<番号>`、試験は `TEST_PLAN.md` で同じ ID に対応付ける。

---

## 1. 目的と位置付け

- REQ-GEN-001【決定】 Shigotoku OS は**一般ユーザー向け商用 SaaS**。シゴトク製品の開発管理専用アプリにしない。
- REQ-GEN-002【決定】 最重要機能は、自社開発 MCP サーバーを通じて ChatGPT・Cursor・その他 AI と、ユーザー自身の業務データ(Google Drive)を接続すること。「どの AI を使っても、仕事の成果は自分の場所に残る」。
- REQ-GEN-003【決定】 メディトク株式会社は第 1 号導入企業。製品自体は一般向けに作る。将来 1 万社を想定。
- REQ-GEN-004【決定】 特定の AI・ストレージに依存しない。最初の保存先は Google Drive。将来 OneDrive・SharePoint・NAS・ローカル等。
- REQ-GEN-005【決定】 MCP サーバーは基本機能に生成 AI API を必要としない。要約・分類・タグは接続元 AI またはユーザーが生成して渡す(ADR-OS-0011)。
- REQ-GEN-006【決定】 共有ドライブ ID・フォルダ ID を商用コードにハードコードしない。
- REQ-GEN-007【決定】 医療情報・患者情報は初期サービスの対象外。メディトクの試用でも保存禁止を明示し、試験用フォルダを分離する。

## 2. 現状(2026-12-03 時点)

| 項目 | 内容 | 区分 |
|---|---|---|
| 既存 MCP | `shigotoku-os/apps/server`(`node:http` + 公式 MCP SDK、Streamable HTTP、ステートレス)。ツール 2 個: `search_documents` / `read_document`(読取専用) | 【事実】 |
| 認証 | 固定 Bearer(SHA-256 ハッシュを環境変数)。OAuth なし。レート制限(インスタンス内)あり | 【事実】 |
| Drive | `packages/storage`: 範囲固定の読取専用(Google 実装 + メモリ実装)。サービスアカウント方式 | 【事実】 |
| 稼働環境 | **未デプロイ**(ローカル実装・試験のみ。Dockerfile は未ビルド検証) | 【事実】 |
| 書込・Firestore・テナント・OAuth・画面 | 未実装 | 【事実】 |
| AI Bridge Phase 0 | `packages/bridge` + `apps/agent`(ファイルベース。試験 26 件合格)。実 CLI・実 Drive 未検証 | 【事実】 |
| `buzzit/mcp` | README のみ。BuzzIt のリモート MCP の実体は `buzzit/api/src/services/mcpRemote.ts`(BuzzIt の Cloud Functions 上。API キー方式 + 独自 OAuth)。**用途・認証が別系統のため OS では再利用しない** | 【事実】 |
| 本番の OS 用 MCP | **存在しない**。OS の MCP をデプロイしても既存の接続を壊さない | 【事実】 |
| CI/CD | `deploy.yml` は `main` push で全製品をデプロイ。`shigotoku-os/**` は `paths-ignore` 済み。**ただし毎朝 5:30 JST の `schedule` と `workflow_dispatch` は対象外のまま全製品を再デプロイする**。`os-ci.yml`(OS の試験用)が存在する | 【事実】 |
| ChatGPT / Cursor の MCP 実接続 | 未確認 | 【未確認】 |

## 3. 実装順序(固定)

| Phase | 内容 |
|---|---|
| 0 | AI Bridge 暫定版(ローカル。**完了**: 実接続を除く) |
| 1 | MCP + OAuth + Drive 読取・新規保存。最低限の認証・テナント分離・操作権限を含む |
| 2 | 更新・競合検出・文書状態管理 |
| 3 | テナント・ロール・利用量管理の拡充 |
| 4 | OS 成果物ライブラリ・操作履歴 |
| 5 | 一般業務機能・商用化(Core / Control 連携、OneDrive 等) |

最重要目標は、ChatGPT と Cursor がユーザー自身の Google Drive を介して**安全に**情報を共有できる商用基盤を完成させること。それ以外を理由に Phase 1 を遅らせない。

## 4. Google Drive 接続(REQ-DRV)

- REQ-DRV-001【決定】 商用標準は**ユーザーごとの OAuth**。メンバー間でトークンを共有しない。企業利用は共有ドライブのメンバー権限を尊重する。
- REQ-DRV-002【決定】 `drive.file` + Google Picker を第一候補とする。既存ファイルは人間による明示的な選択・登録を基本とする。
- REQ-DRV-003【決定】 広範囲な Drive 権限への変更は、検証結果と審査要件の確認後に判断する。
- REQ-DRV-004【未確認・要検証】 `drive.file` で、選択フォルダ配下の検索・読取・作成・更新、共有ドライブが可能か。不可なら不足機能と追加スコープを明示する。代替案: 「人間が登録したファイルのみ管理対象」とする割り切り(REQ-DOC-005 と整合)。
- REQ-DRV-005【決定】 サービスアカウント方式は、メディトクでの暫定検証に限り使用。商用標準にしない。JSON 秘密鍵・ドメイン全体の委任は安易に使わない。
- REQ-DRV-006【決定】 OAuth のテストユーザー設定と商用公開設定を分ける。審査・セキュリティ評価の要否と費用・期間を早期に調査する。
- REQ-DRV-007 OAuth トークンは KMS で暗号化して保存。ログ・Git・クライアントに出さない。接続解除でトークンを失効・削除する。
- REQ-DRV-009【決定】 **ログインすると Drive に自動接続される体験を目標**とする。OS のログインを自前の Google OAuth(認可コード + access_type=offline)で行い、本人確認(openid email profile)と Drive スコープを**1 回の同意**で取得する。初回ログイン時に既定の保存先フォルダ(例: Shigotoku/)を自動作成し、利用者に Picker の操作を求めない。既存フォルダの利用は任意(後から Picker で追加)。Firebase Auth のクライアント SDK 単体ではリフレッシュトークンを得られないため、サーバー側のコード交換を使う【提案・要検証】。
- REQ-DRV-010【事実に基づく重要リスク・要検証】 drive.file は「ユーザーごと × アプリごと」の権限である。**メンバー A が作成したファイルを、メンバー B は(B が Picker 等で明示的に開くまで)読めない可能性が高い**。企業の共有利用で「ログインだけで全員が共有資料を使える」体験を実現するには、drive 等の制限付きスコープ(審査・セキュリティ評価が必要)か、共有ドライブ + 別の権限設計が必要になる可能性がある。個人ワークスペースは drive.file で成立する見込み。**企業ワークスペースの方式は G0 の検証で決める**(ADR-OS-0009)。
- REQ-DRV-011【決定】 **Drive OAuth はユーザー単位**。(1) 接続は `tenantId + userId` をキーとし、他ユーザーの接続・トークンを参照するコードパスを持たない。(2) リフレッシュトークンは本人の接続にのみ紐づけ、KMS で暗号化する。管理者・運営者も平文を取得できない。(3) MCP 経由の Drive 操作は、アクセストークンの `sub`(本人)の接続だけを使う。メンバー B の操作にメンバー A のトークンを使わない。(4) 企業利用は共有ドライブのメンバー権限を尊重し、権限を拡大しない。(5) 本人の接続解除・退会・除外で、その接続のトークンを失効・削除し、新規操作を拒否する。(6) 試験: 別ユーザーのトークンが使われないこと(REQ-TST-005 の越境確認)。
- REQ-DRV-008【決定】 メディトクの試用は、既存共有ドライブ「社内情報 ChatGPT×Cursor」の**許可された領域に限定**する。既存資料への無断変更をしない。

## 5. MCP(REQ-MCP)

- REQ-MCP-001 Remote MCP / HTTPS / Streamable HTTP。MCP 標準仕様に準拠する。
- REQ-MCP-002【決定(候補)】 OS: `https://os.shigotoku.com`、MCP: `https://mcp.shigotoku.com/mcp`、OAuth issuer: `https://os.shigotoku.com`。
- REQ-MCP-003【決定】 MCP(リソースサーバー)と OAuth 認可サーバーの責務を分離。認可サーバーは OS バックエンド側。
- REQ-MCP-004 PKCE、対象リソース(audience)検証、短命アクセストークン(初期 15 分)、リフレッシュトークンのローテーション、失効管理。独自プロトコルを発明せず、実績のあるライブラリを使う。
- REQ-MCP-005 MCP の認証トークンと Google OAuth トークンは完全に分離。Google のトークンを AI クライアントに渡さない。
- REQ-MCP-006 接続解除後の新規操作はサーバー側で拒否(失効の即時反映)。
- REQ-MCP-007 テナント・ユーザーは認証主体から導出する。入力の `tenantId`・ファイル ID を信用しない。Drive 側の権限と OS 側の権限の**双方**を検証する。
- REQ-MCP-008 ツール: Phase 1 は `search_documents`、`read_document`、`save_document`(新規のみ。実装済み。`MCP_TOOL_SPEC.md`)。Phase 2 以降に更新・一覧・情報取得を追加(名称は既存との互換を優先して確定)。ツール数は最小に保つ。
- REQ-MCP-009 書込ツールは `Idempotency-Key` と `expected_version` を必須とする。読取は信頼できないデータである旨を応答に含める。
- REQ-MCP-010 クライアント互換性表を作る(ChatGPT・Cursor・Claude・Gemini 等。確認項目は §13)。**仕様上の対応**と**実測結果**を分け、未実測は「未実測」と明記する。
- REQ-MCP-011 MCP 公式 SDK 等の模擬クライアントによる自動テスト(OAuth フロー・ツール呼び出し)を用意する。

## 6. 文書管理(REQ-DOC)

- REQ-DOC-001【決定】 文書状態: `DRAFT` / `APPROVED` / `APPROVAL_INVALIDATED` / `SUPERSEDED`。複雑な承認ワークフローは MVP で作らない。
- REQ-DOC-002【決定】 `APPROVED` への変更は、権限を持つ人間が OS 画面から行う。**MCP から実行できない**。AI による承認代行は禁止。
- REQ-DOC-003【決定】 承認時の Drive バージョン情報を保存し、承認後に Drive 上で直接編集された場合は承認を無効化(`APPROVAL_INVALIDATED`)する。
- REQ-DOC-004【決定】 改訂案には `revisionOf` / `supersedes` / `revisionNumber` 等を保持する。
- REQ-DOC-005【決定】 MVP の書込範囲:

| 操作 | 可否 |
|---|---|
| 新規ファイル作成 | 許可 |
| AI が作成した下書きの更新(作成元 AI を問わない) | 許可 |
| 許可された既存ファイルの閲覧 | 許可 |
| 管理対象外の既存ファイルの直接上書き | 禁止 |
| 承認済みファイルの直接上書き | 禁止 |
| 承認済みファイルの改訂案の新規作成 | 許可 |
| 削除・外部共有・権限変更 | 禁止 |

- REQ-DOC-006【決定】 既存ファイルを編集対象にするには、人間による明示的な登録(Picker での選択等)を必要とする。
- REQ-DOC-007【決定】 更新権限は、ユーザー・テナント・ワークスペース・保存先・ファイル状態・Drive 側権限で判定し、作成元 AI では制限しない。
- REQ-DOC-008【決定】 競合を安全に防止できない場合は、直接上書きせず新規改訂版として保存する。OS・MCP 経由の制限と Drive 上の直接操作は区別する。

## 7. データ整合性(REQ-DAT)

- REQ-DAT-001【決定】 原本は Drive。Firestore は管理情報・検索情報・操作状態。
- REQ-DAT-002 メタデータ: `artifactId`、`tenantId`、`workspaceId`、`projectId`、`storageProvider`、`externalFileId`、`title`、`mimeType`、`sourceClient`、`createdBy`、`updatedBy`、`createdAt`、`updatedAt`、`revision`、`tags`、`description`、`externalUrl`、文書状態、承認時バージョン、`revisionOf` 等。`sourceClient` は認証済みクライアント情報から導出し、特定できなければ「不明」。
- REQ-DAT-003【決定】 書込には一意の操作 ID を付与し、状態は `PENDING` / `COMMITTED` / `FAILED` / `RECONCILE_REQUIRED`。
- REQ-DAT-004【決定】 Drive 保存成功後に Firestore 登録が失敗した場合は、操作 ID でメタデータを復元。Drive 保存失敗時は完了にしない。再試行は `Idempotency-Key` で重複を防ぐ。自動復旧は既存ファイルを無断削除しない。
- REQ-DAT-006【決定】 **Firestore のデータベース ID は設定で切替可能**にする(`FIRESTORE_DATABASE_ID`。未設定時は `(default)`)。ロケーションは東京(`asia-northeast1`)。SDK は `getFirestore(app, databaseId)` を使う(DeckIt・Runwith の東京移行と同じ方式。`docs/SHIGOTOKU_FIRESTORE_MIGRATION_PLAN.md`)。OS は別プロジェクトのため既存 8 製品の DB と独立。DB 名の最終決定は責任者。
- REQ-DAT-005 検索は Drive 検索とキーワード検索を基本とする。ベクトル DB・Embedding API は MVP で必須としない。本文を Firestore に複製するか否かは別途決定(複製する場合は権限・保持期間を明記)。

## 8. 認証・セキュリティ・テナント(REQ-SEC)

- REQ-SEC-001 重要操作のユーザー承認、読取/書込のスコープ分離、レート制限、監査ログ(本文・トークン・秘密を記録しない)、接続単位の失効。
- REQ-SEC-002 ファイル内の文章をシステム命令として扱わない(プロンプトインジェクション対策)。ファイル名・パスの検証、応答サイズ上限。
- REQ-SEC-003 Web・REST・MCP は共通の認可・業務ロジックを通す。すべての書込はポリシーエンジンを通す。
- REQ-SEC-004 テナント分離は「構造 + 全拒否ルール + 越境テスト」。越境テストなしでエンドポイント・ツールを増やさない。
- REQ-SEC-005 サービスアカウント JSON 鍵を作らない。MCP と OS のランタイムサービスアカウントを分離する。
- REQ-SEC-006 GitHub・ログ・チャットに秘密を置かない。

## 9. テナント・利用量(REQ-TEN)

- REQ-TEN-001【決定】 MVP から: 個人/企業ワークスペース、メンバー招待、ロール、退会・除外、テナント停止、MCP 接続解除、利用量計測、利用回数上限、上限到達時の明確なエラー。
- REQ-TEN-002【決定】 Core・Control の完成を待たない。OS 内に最低限の認証・テナント状態・利用量管理を持ち、接続用インターフェースを分離する(ADR-OS-0010)。運営者専用機能は将来 Control。販売価格は未確定。
- REQ-TEN-004【決定】 **Core 未完成でも OS の MVP を進める構成**: 認証・テナント状態・利用量・ロールは OS 内の `Repository` 抽象で実装し、将来 Core/Control の実装に差し替え可能にする(`packages/contracts` 境界、ADR-OS-0010)。MVP は Core の存在に依存しない。同一インターフェースで、インメモリ実装(試験)→ Firestore 実装(本番)の順に差し替える。
- REQ-TEN-003 顧客ごとに GCP プロジェクト・サービスアカウントを作る方式は標準にしない。

## 10. スケール(REQ-SCL)

- REQ-SCL-001【仮定】 1 万社 × 5 ユーザー × 1 日 20 操作 = 1 日 100 万 / 月 3,000 万操作。実運用データで修正する。
- REQ-SCL-002 テナント別・ユーザー別の利用量計測とレート制限、Drive API クォータ監視と引き上げ計画、トークン更新の集中防止、Firestore ホットスポット回避、キャッシュ、指数バックオフ + ジッター、429/5xx 処理、テナント停止。
- REQ-SCL-003 Cloud Run `min instances=0` は初期の費用削減策。コールドスタートと接続安定性を実測して調整する。

## 11. データ保護・コンプライアンス(REQ-CMP)

商用公開前の必須項目: 利用規約、プライバシーポリシー、個人情報保護、データエクスポート、アカウント削除、OAuth トークン削除・失効、データ保持期間、監査ログ保持期間、サブプロセッサ一覧、インシデント対応、顧客データの AI 学習利用方針。

- REQ-CMP-001 GCP の主要処理リージョンは東京を第一候補。Drive や外部 AI のデータ所在地まで東京に限定できるとは断定しない。
- REQ-CMP-002 法的文書の作成・確認は**法務担当の責任**。本プロジェクトでは論点整理までとする。

## 12. デプロイ運用(REQ-OPS)

- REQ-OPS-001【決定】 GitHub Actions・WIF は原則使用しない。GitHub はソース・履歴管理。本番デプロイは当面、指定管理者がローカル PC から実施。初期の管理者候補は `admin@shigotoku.com`(**単独管理者の暫定利用に限定**。複数人運用開始前に個人別アカウントと権限分離へ移行)。
- REQ-OPS-002 必須: 既存 `deploy.yml` のトリガー調査、`main` push による意図しないデプロイの防止、パス除外の実効性確認、他製品への影響確認、`FIREBASE_TOKEN` 依存調査、Google ユーザー認証または短期認証、サービスアカウント JSON 鍵の禁止、Windows・macOS 対応のデプロイスクリプト、対象プロジェクト ID の厳格な検証、テスト・型チェック・ビルド、人間の本番デプロイ承認、実行者・コミット・日時・対象・結果の記録、ヘルスチェック、ロールバック手順。詳細は `DEPLOYMENT.md`(未作成)。
- REQ-OPS-003 既存の GitHub Actions を無断で停止・変更しない。変更案を提出し、承認後に `.github/` を変更する。
- REQ-OPS-004【決定(エージェント判断・要承認)】 `os-ci.yml`(型チェック・試験・依存の脆弱性検査のみ。デプロイなし・秘密なし・WIF なし)は、REQ-OPS-001 の「デプロイに GitHub Actions を使わない」の**例外として残す**。品質ゲートであり、本番に触れない。デプロイ系ワークフローを OS 向けに追加しない。
- REQ-OPS-005【調査済み】 結論: OS への影響なし。詳細と変更案は `docs/proposals/DEPLOY_YML_REVIEW.md`。(参考)`paths-ignore` は `push` にのみ効く。`schedule`(毎朝 5:30 JST)と `workflow_dispatch` は引き続き既存製品を再デプロイする(OS 自体はデプロイ対象ではない)。この再デプロイが OS の変更から影響を受けるか、読み取り調査の上、変更案を出す。

## 13. MCP クライアント互換性表(REQ-MCP-010 の項目)

Remote MCP 接続 / Streamable HTTP / OAuth 認証 / ツール検出 / 読取ツール / 書込ツール / ユーザー承認 / ファイルアップロード / ファイルサイズ制限 / エラー処理 / 接続解除 / クライアント固有制限 / 必要な契約プラン。対象: ChatGPT、Cursor、Claude(将来)、Gemini 等(将来)。

現状: **全項目 未実測**。

## 14. AI Bridge(REQ-BRG)

- REQ-BRG-001【決定】 複数 AI 間で作業依頼・成果物・レビュー結果を受け渡す汎用機能。開発専用にしない。既存の MCP・Drive 連携を再利用し重複実装しない。
- REQ-BRG-002 状態: `QUEUED` / `RUNNING` / `REVIEW_REQUIRED` / `REVISION_REQUIRED` / `APPROVAL_REQUIRED` / `COMPLETED` / `FAILED` / `CANCELLED`。遷移表は `packages/bridge/src/schema.ts` に実装済み。承認(完了)は人間のみ。
- REQ-BRG-003 ローカルエージェントは**使えない環境がある**。したがってローカル実行は任意の実行器とし、依頼・結果・レビューの状態管理は単体で成立させる。ChatGPT の既存チャットを MCP だけで自動起動できるとは仮定しない。非公式なブラウザ操作・Cookie 流用は採用しない。OpenAI API の追加契約を必須にしない。
- REQ-BRG-004 安全制限: 自動修正 3 回、実行時間・回数上限、緊急停止、許可リポジトリ、作業ブランチ分離、`main` 無断 push 禁止、本番デプロイ・IAM・DNS・課金変更の禁止、無断削除禁止、外部送信制限、プロンプトインジェクション対策。
- REQ-BRG-005 将来: MCP ツール化(依頼側・実行側でスコープ分離)、Firestore リースによる排他取得。Phase 1 以降。

## 15. 受入試験(REQ-TST)

- REQ-TST-001 最終合格: 実際の ChatGPT・Cursor・Google Drive・Shigotoku OS による往復試験。
  1. ChatGPT で資料 A を作成し Drive に保存 → 2. Cursor で A を読み、資料 B を作成して保存 → 3. ChatGPT で B を読みレビュー → 4. OS 上で A・B を確認。
- REQ-TST-005【最優先】 **往復試験パッケージ**(MCP・OAuth・Drive の読取と新規保存)。3 段階で合否を分けて記録する。(1) 自動モック(`apps/server/src/os-app.test.ts`: OAuth 認可 → MCP → 保存 → 別クライアントで検索・読取、越境、失効、冪等。**合格済み**)。(2) エミュレータ(Firestore 実装後。名前付き DB を含む)。(3) 手動実接続(ChatGPT・Cursor・実 Google Drive・別ユーザーでの越境・接続解除。GCP・ドメイン・OAuth クライアントの設定後。`docs/SHIGOTOKU_GCP_REQUEST.md` §D)。(3) の合格まで Phase 1 完了としない。他機能の追加より優先する。
- REQ-TST-002 拒否の確認: 別テナント、未許可フォルダ、接続解除後。
- REQ-TST-003 異常系: OAuth 期限切れ・リフレッシュ失敗・接続解除、Drive 429/5xx、共有ドライブの権限変更、許可範囲外のファイル ID、巨大ファイル、日本語ファイル名、同名ファイル、同時更新・更新競合・重複保存、通信切断、Drive と Firestore の部分的失敗、承認済みファイルへの更新要求、プロンプトインジェクション・悪意あるファイル内容、利用量上限到達、テナント停止後のアクセス。
- REQ-TST-004 モックで検証できる項目と実接続でのみ検証できる項目を `TEST_PLAN.md` で分け、要件 ID とテスト ID を対応付ける。モックのみで最終合格としない。

## 16. 関連資料

| 資料 | 状態 |
|---|---|
| `ARCHITECTURE.md`、`DECISIONS.md`、`CURRENT_STATUS.md`、`CHANGELOG.md`、`BACKLOG.md` | 既存(本書に合わせた更新は一部のみ) |
| `AI_BRIDGE_SETUP.md`、`AI_BRIDGE_TEST_PLAN.md`、`IMPLEMENTATION_REPORT.md` | 作成済み |
| `adr/ADR-OS-0009〜0020` | 本書と同時に作成(下記) |
| `infrastructure/GCP_REQUEST.md`、`infrastructure/MCP_OAUTH_REQUEST.md` | 本書と同時に作成 |
| `ROADMAP.md`、`MCP_TOOL_SPEC.md`、`SECURITY.md`、`TEST_PLAN.md`、`DEPLOYMENT.md` | 作成済み(`DEPLOYMENT.md` のスクリプトは未作成) |
| `docs/SHIGOTOKU_GCP_DEPENDENCY_REPORT.md`、`SHIGOTOKU_FIRESTORE_MIGRATION_PLAN.md`、`SHIGOTOKU_GCP_REQUEST.md`(リポジトリ共通) | 作成済み(全 8 製品の GCP 依存調査、DeckIt/Runwith の東京移行、統合依頼書) |

## 17. 責任者回答の反映と未決事項

### 回答済み(2026-12-03)

| 論点 | 回答・反映 |
|---|---|
| 企業ワークスペースの接続方式 | 「ログインすると自動で Drive に接続される」ことを希望 → REQ-DRV-009 に反映。**ただし REQ-DRV-010 のとおり、`drive.file` では企業の共有利用が成立しない可能性が高い。G0 検証で方式を決める** |
| `os-ci.yml` | 残す(REQ-OPS-004。エージェント判断、承認待ち) |
| `schedule` の影響調査 | 実施済み。OS への影響なし(`docs/proposals/DEPLOY_YML_REVIEW.md`) |
| `admin@shigotoku.com` | **当面、個人アカウントへ移行する予定はない**(責任者回答)。REQ-OPS-006 で補償策を定める |
| `os.` / `mcp.` ドメイン | 責任者がドメインを用意し、その後に画面を設計する。**それまで URL は仮置き**(REQ-MCP-002) |

- REQ-OPS-006【決定】 `admin@shigotoku.com` を恒常的な本番デプロイ管理者とする。共有認証情報のリスクを次で補う: 2 段階認証(パスキー/セキュリティキー推奨)の強制、パスワードの共有禁止、Cloud Audit Logs(管理アクティビティ)の有効化と定期確認、デプロイ実行者・時刻・コミット・対象の記録(`DEPLOYMENT.md`)、このアカウントに付与する権限は本番デプロイに必要な最小に限定(オーナー権限を日常利用しない)、開発用の認証情報とは分離。**複数人が本番デプロイを行う状態になった時点で再検討**する(ADR-OS-0015 の再検討条件)。

### 未決事項

1. `drive.file` の検証結果と、企業ワークスペースの方式(REQ-DRV-010。不足時は広域スコープ審査 / 共有ドライブ + 別設計 / 登録ファイルのみ)。
2. 本文インデックスを自前で持つか。
3. ドメイン確定後の issuer・リダイレクト URI・Cookie 設計。
4. `deploy.yml` の FIREBASE_TOKEN 依存の扱い(既存製品側の判断。`DEPLOY_YML_REVIEW.md`)。
5. OS の Firestore DB 名(`(default)` か `tokyo` か。REQ-DAT-006)。
6. 旧 `shigotoku-prod`(全 LP の共有 Web を配信中)の扱い。OS のデプロイ先にしない(`SHIGOTOKU_GCP_DEPENDENCY_REPORT.md` §4・§5)。



## 付録 B: 保存先の決定(2026-12-03 追記)

### REQ-DRV-011 ワークスペース共有フォルダ(1 フォルダ)
- 対象は「共有フォルダ(または共有ドライブ)内の 1 つのフォルダ」を基本とする。管理者(owner/admin)が 1 回だけ指定し、`tenantBindings` に保存する。
- メンバーに個別の保存先がない場合は、このテナント共有フォルダを使う(個別設定があればそれを優先)。実装済み(`resolveBinding`)。
- テナント境界は従来どおり、フォルダ ID の祖先検証(ScopedStorage)で担保する。範囲外は NOT_FOUND。
- 未解決(要判断): `drive.file` では「他メンバーが作成したファイルを読めない」可能性が残る(REQ-DRV-010)。1 フォルダ運用ではサービス用アカウントへのフォルダ共有という方式も選べるようになる。詳細は ADR-OS-0009 追記を参照。実 Drive での検証が必要。

### REQ-DOC-001〜004 文書状態(Phase 2 実装済み)
- 状態: DRAFT / APPROVED / APPROVAL_INVALIDATED / SUPERSEDED。承認は人が OS API から行う(owner/admin のみ)。MCP からは承認できない。
- 更新は `expected_version` 必須。競合・承認済み・承認無効化の資料は、上書きせず改訂版ファイル(改訂N)を作る。
- 承認後に Drive で直接編集された場合は APPROVAL_INVALIDATED にする。改訂版を承認すると元は SUPERSEDED。
- 既知の限界: Drive には条件付き更新がないため、複数プロセス間の同時更新はプロセス内ロックのみで守っている(単一インスタンス前提。残余リスクは SECURITY.md に記載)。
