# TEST_PLAN

分類: **M**=自動モック / **E**=自動エミュレータ / **R**=手動実接続。要件 ID は `REQUIREMENTS.md`。試験は `apps/server/src/os-app.test.ts`(OS・OAuth・MCP)、`packages/storage/src/*.test.ts`、`apps/server/src/server.test.ts`(v0)、`packages/bridge/src/bridge.test.ts`(AI Bridge。`AI_BRIDGE_TEST_PLAN.md`)。

実行: `cd shigotoku-os && npx vitest run`(現在 81 件合格)。型チェック: `npm run typecheck`。

## Phase 1 試験(自動)

| 要件 | 試験内容 | 分類 | 状態 |
|---|---|---|---|
| REQ-MCP-001/004 | メタデータ公開、未認証 401 + `resource_metadata`、S256 必須 | M | 合格 |
| REQ-MCP-004 | PKCE の verifier 不一致でトークン不発行 | M | 合格 |
| REQ-MCP-004 | `resource` 不一致の認可を拒否 | M | 合格 |
| REQ-MCP-004 | アクセストークン 15 分失効、リフレッシュのローテーション | M | 合格 |
| REQ-MCP-004 | 使用済みリフレッシュの再提示で接続ごと失効 | M | 合格 |
| REQ-MCP-006 | 接続解除の直後に拒否(他の接続は無影響)、リフレッシュも不可 | M | 合格 |
| REQ-SEC-001 | 同意画面の CSRF、未ログインはログインへ、他人の接続は解除不可 | M | 合格 |
| REQ-MCP-007 | **越境**: 他テナントの資料が検索・読取・保存先に出ない | M | 合格 |
| REQ-MCP-007 | 保存先とテナントの不整合を拒否(多層防御) | M | 合格 |
| REQ-DOC-005 | 新規保存のみ。更新・削除ツールが存在しない(`tools/list`) | M | 合格 |
| REQ-MCP-009 | 同じ `idempotency_key` で重複作成しない | M | 合格 |
| REQ-MCP-009 | 読取のみの許可では保存できない(`FORBIDDEN`) | M | 合格 |
| REQ-SEC-002 | 不正ファイル名(`../`、`/`、`\`、`..`)・不正形式・範囲外/他テナント/非フォルダの保存先を拒否 | M | 合格 |
| REQ-TEN-001 | テナント停止・ユーザー除外後の即時拒否 | M | 合格 |
| REQ-TEN-001 | 月間の利用回数上限(`LIMIT_REACHED`)、他テナントは無影響 | M | 合格 |
| REQ-SEC-001 | 監査ログに本文・トークン・検索語がない | M | 合格 |
| REQ-DAT-003/004 | Drive 失敗 → `FAILED`、同キーで再試行可 | M | 合格 |
| REQ-DAT-004 | Drive 成功・登録失敗 → `RECONCILE_REQUIRED`、再送で二重作成しない | M | 合格 |
| REQ-DAT-004 | 処理中(`PENDING`)の同キーを拒否 | M | 合格 |
| REQ-TST-001 | ChatGPT 相当・Cursor 相当(別クライアント名)の往復: 保存 → 別接続から検索・読取 | M(模擬クライアント) | 合格 |

## 未実施(要・実環境)

| 要件 | 内容 | 分類 | 状態 |
|---|---|---|---|
| REQ-MCP-010 | 実 ChatGPT・Cursor の OAuth 接続(探索・登録・同意・更新・解除) | R | **未実施** |
| REQ-DRV-004/010 | `drive.file` の能力(フォルダ配下・共有ドライブ・他メンバー作成ファイル) | R | **未実施** |
| REQ-DRV-009 | Google ログイン + Drive 同時接続、既定フォルダ自動作成 | R | **未実装・未実施** |
| REQ-DRV-007 | KMS による暗号化、接続解除での Google トークン失効 | R/E | **未実装** |
| REQ-DAT-004 | Firestore 実装での部分失敗・同時実行(Emulator) | E | **未実装** |
| REQ-SCL | 複数インスタンスでの失効・レート制限・利用量の整合 | E | **未実装**(現状はインメモリ) |
| REQ-TST-003 | Drive 429/5xx(実 API)、巨大ファイル、共有ドライブ権限変更、通信切断 | R | 一部のみ(Drive クライアントの再試行は既存試験) |
| REQ-TST-003 | Docs/Sheets 等の変換、プロンプトインジェクション(実クライアントでの挙動) | R | 未実施 |
| REQ-TST-001 | 実 ChatGPT・Cursor・Google Drive・OS 画面による最終往復 | R | **未実施(最終合格条件)** |

## 方針

- モックのみで最終合格としない(REQ-TST-004)。
- 越境テストを追加せずに、ツール・エンドポイントを増やさない(REQ-SEC-004)。
- 新しい書込系の機能(Phase 2 の更新)は、競合・状態遷移・承認済みへの更新拒否の試験を先に書く。


## Phase 2 �e�X�g(�����E���b�N Drive�A�����ς�)
�X�V�����ƍŐV�Ŏ擾 / �Â��ł���̍X�V��������(���͖���) / �����X�V(�Е��̂ݔ��f) / �p���ȍđ� / �Ǘ��ΏۊO�t�@�C���� FORBIDDEN / ���e�i���g�E�ǎ��p�X�R�[�v�̋��� / ���F API(�����ECSRF�E���e�i���g) / ���F�ς݂̕ی� / �����ŏ��F�� SUPERSEDED / Drive ���ڕҏW�� APPROVAL_INVALIDATED / �e�i���g���L�t�H���_���p�Ɩ��ݒ莞 409 / ���ʕ��ꗗ�̕����B
������(����): �� Drive �� create/update�A�� ChatGPT�ECursor�A`drive.file` �̃����o�[�ԉ����A�����C���X�^���X�����X�V�B
