# IMPLEMENTATION_REPORT(2026-12-03・AI Bridge Phase 0 暫定版)

## 実施したこと

| 区分 | 内容 |
|---|---|
| 調査 | 既存 `shigotoku-os/`(MCP v0: `apps/server`、`packages/storage`)を確認。稼働環境は未デプロイ(ローカルのみ)。`buzzit/mcp` は README のみで再利用できるコードなし。 |
| 実装 | `packages/bridge`(スキーマ・状態遷移表・ファイルベースのジョブストア・許可リスト/禁止パターン・実行器・ランナー)、`apps/agent`(`bridge` CLI) |
| 試験 | `packages/bridge/src/bridge.test.ts` 26 件。リポジトリ全体 58 件合格、全ワークスペース型チェック合格 |
| 文書 | `AI_BRIDGE_SETUP.md`、`AI_BRIDGE_TEST_PLAN.md`、本書 |
| スモーク | 一時フォルダで `init → submit(重複)→ run → review → requeue → stop → run(停止確認)→ resume → approve(AI 相当の遷移拒否)` を CLI で実施 |

## 完了条件(指示 §10)の状況

| # | 条件 | 結果 |
|---|---|---|
| 1 | 依頼 JSON を登録 | 達成(モック/ローカル FS) |
| 2 | ローカルエージェントが取得 | 達成(`bridge run` / `watch`) |
| 3 | 許可リポジトリで Cursor CLI を実行 | **一部のみ。** 実 CLI は未検証。偽 CLI + 実 git で「作業ブランチ作成・コミット・main 不変」までを確認 |
| 4 | 結果・テスト結果を保存 | 達成。ただしテスト結果は CLI 出力から自動抽出していない(`testResults` は未設定) |
| 5 | 修正依頼を再登録 | 達成 |
| 6 | 上限到達で自動実行停止 | 達成(3 回、日次上限、STOP) |
| 7 | 未許可リポジトリ・本番操作を拒否 | 達成(許可リスト + 禁止パターン。パターンは完全ではない) |

## 実施していないこと(未解決・要承認)

1. **実 Cursor CLI・実 Drive・実 ChatGPT での検証は未実施。** 契約条件・認証・Windows での起動方式が不明。
2. **指示にあった `REQUIREMENTS.md` v2.0 統合、`docs/adr/` 本文、`GCP_REQUEST.md`、`MCP_OAUTH_REQUEST.md` は今回作成していない。** 実装を先行したため。次の作業として必要。
3. MCP ツール化(`create_job` 等)は未実装。現状は Drive 上の JSON を CLI が読み書きする。MCP + OAuth + Drive 書込(Phase 1)の後に、既存ツールへ統合する。
4. 複数 PC 同時取得、Firestore リース、費用上限(円ベース)は未実装。
5. ジョブ本文のシークレット検出、実行ログのマスキングは未実装。
6. Cursor CLI の実行権限・サンドボックスは制御できていない。専用 OS ユーザー・専用クローン・push 権限なしの Git 認証が実運用の前提。
7. ローカルエージェントは、利用環境によっては使えないとの前提も出ている。そのため実行器は差し替え可能にし、ローカル実行なしでも「依頼・結果・レビュー」の状態管理だけは単体で使える作りにしてある(`MockExecutor`、または人が `submitResult` を呼ぶ)。

## 既存コードとの関係

- `shigotoku-os/` 内のみ変更。`.github`、`deploy/`、他製品は未変更。コミット・push は未実施(`main` への push は `deploy.yml` に影響しうるため、承認後)。
- 既存の `apps/server`、`packages/storage` は無変更。

## 次の作業(提案)

1. Phase 1: MCP + OAuth + Drive 読取・新規保存(最優先。ChatGPT/Cursor の共有基盤)。
2. `REQUIREMENTS.md` v2.0 の統合、ADR、GCP/OAuth 依頼書の作成。
3. Cursor CLI の実機確認(契約・認証・非対話引数)。
4. ジョブを MCP ツール(依頼側/実行側でスコープ分離)として既存サーバーに統合。

---

# 追記: Phase 1 ローカル実装(2026-12-03)

## 実施したこと
- **文書を先に整備**: ROADMAP / SECURITY / DEPLOYMENT / MCP_TOOL_SPEC / TEST_PLAN、`proposals/DEPLOY_YML_REVIEW.md` を追加。責任者の回答を REQUIREMENTS・ADR に反映(ログイン時の Drive 自動接続、`os-ci.yml` の扱い、`admin@` の恒常運用、ドメイン未確定)。
- **OAuth 認可サーバー**(`apps/server/src/oauth.ts`): プロトコル処理は公式 MCP SDK のハンドラ。OS 側は同意・トークン発行・失効検証のみ。アクセストークン 15 分(不透明・ハッシュ保存)、リフレッシュのローテーションと盗用検知、接続単位の即時失効。
- **OS アプリ**(`os-app.ts`): 同意画面(CSRF 対策)、接続一覧・解除 API、`/mcp`(Bearer 検証・audience 検証・レート制限・テナント停止/利用量上限)。ログインは差し替え可能(`IdentityProvider`)。
- **ドメインモデル**(`domain.ts`): テナント・ユーザー・保存先・接続・操作・成果物・利用量。メモリ実装(本番は Firestore で同じ IF を実装)。
- **MCP ツール**: `save_document`(新規保存のみ、冪等、DRAFT、作成元クライアントを記録)。既存の検索・読取に、スコープ検査と共通ガードを追加。
- **ストレージ**: `ScopedStorage`(根配下にのみ新規作成。ファイル名・形式・サイズ検証)、Google Drive の `createTextFile`(非冪等のため自動再試行しない)。
- **試験**: 追加 23 件。リポジトリ全体 81 件合格、型チェック合格。越境・失効・盗用検知・利用量・部分失敗(FAILED / RECONCILE_REQUIRED)・模擬クライアントによる ChatGPT/Cursor 往復を含む。
- `deploy.yml` の `schedule` 調査: **OS への影響なし**。変更案は不要(任意の強化案のみ)。

## 試験中に見つけて直した不具合
1. 失敗した保存を同じキーで再試行すると、操作レコードが 2 つできて状態が食い違う → 失敗した操作は同じレコードを再利用。
2. エラー応答が `OsError` を扱えず `INTERNAL` になっていた → 修正(試験で検出)。

## 未実施・未検証(重要)
1. **実 ChatGPT・Cursor との OAuth 接続は未実施。** クライアント登録方式・リダイレクト URI・ツール数制限などは未確認。模擬クライアントでの検証のみ。
2. **Google ログイン + Drive 自動接続は未実装**(Google OAuth クライアント・ドメインが必要)。IdentityProvider の差し替え点と、設計(REQ-DRV-009)のみ。
3. **`drive.file` の能力が未検証。企業ワークスペースの共有利用が成立しない可能性が高い**(REQ-DRV-010)。これが最大の設計リスク。
4. **Firestore・KMS 未実装。** 状態(トークン・接続・操作・利用量)はすべてインメモリ。複数インスタンス・再起動で失われる。
5. Google Drive の `createTextFile` は実 API で未検証。
6. 更新・競合検出・承認状態(Phase 2)、OS の画面(Phase 4)、Core/Control 連携は未着手。
7. 現行の固定 Bearer の `server.ts`(v0)は残してある。OAuth 版(`os-app.ts`)への一本化は、実接続が確認できてから。
8. ドメイン確定後に、issuer・リダイレクト URI・MCP を別ホスト化(`mcpAuthRouter` の分離配置)する作業が必要。

## 次の作業
1. ドメインと GCP が用意でき次第、G0: ChatGPT・Cursor の実接続スパイク、`drive.file` の検証。
2. Firestore 実装(Emulator で試験)と KMS(ローカル鍵のインターフェース)。
3. Google ログイン実装と既定フォルダの自動作成。
4. Phase 2(更新・競合・状態管理)。


## Phase 2 �ǋL(2026-12-03)
����: ScopedStorage �� create/stat/update �ƃt�@�C���ʃ��b�N�A`update_document`�E`get_document_info`�A���F API�A������ԁA�e�i���g���L�t�H���_�Btypecheck �N���[���A�S 94 �e�X�g���i�B
������: �� Drive �ւ̏����݁A�� AI �N���C�A���g�ڑ��AFirestore/KMS�AGoogle ���O�C���B
