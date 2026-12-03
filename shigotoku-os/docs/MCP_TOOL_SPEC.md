# MCP_TOOL_SPEC(Phase 1)

正本: `REQUIREMENTS.md` §5。実装: `apps/server/src/tools.ts`。名称は既存(`search_documents` / `read_document`)との互換を優先し、REQ-MCP-008 の暫定名(`search_files` 等)とは一致させていない。クライアントでの実測は未了。

## 共通

- 応答は JSON 文字列 1 つ(`request_id`、`status`、`data` または `error`)。
- 認証: OAuth アクセストークン(`Authorization: Bearer`)。スコープ `files:read` / `files:write`。
- 共通検査(呼び出しごと): テナントが有効か、月間の利用回数上限(`LIMIT_REACHED`)、ユーザー別レート制限。
- エラー: `NOT_FOUND`(範囲外・存在しない・権限なしを区別しない)、`FORBIDDEN`(スコープ不足)、`INVALID`、`LIMIT_REACHED`、`TENANT_SUSPENDED`、`IN_PROGRESS`、`RECONCILE_REQUIRED`、`RATE_LIMITED`、`UPSTREAM`、`UNSUPPORTED`、`INTERNAL`。
- 本文を返す応答には `notice`(信頼できないデータである旨)を付ける。
- 監査ログに本文・トークン・検索語を記録しない。
- **提供しないもの**: 既存ファイルの更新、削除、外部共有、権限変更、承認(`APPROVED` への変更)。

## ツール

| ツール | スコープ | 内容 | 注釈 |
|---|---|---|---|
| `search_documents` | `files:read` | `query`(1〜200 文字)、`limit`(1〜20)。ユーザーの保存先(根フォルダ配下)を全文検索 | readOnly |
| `read_document` | `files:read` | `document_id`、`offset`、`max_chars`(最大 5 万)。本文を Markdown/テキストで返す。続きは `next_offset`。PDF・画像はメタデータのみ | readOnly |
| `save_document` | `files:write` | 新規作成のみ。`title`(ファイル名。`/` `\` 制御文字・`..` 不可、200 文字まで)、`content`(100 万文字まで)、`mime_type`(`text/markdown` / `text/plain` / `application/json` / `text/csv`)、`idempotency_key`(8〜100 文字・必須)、`tags`(任意)、`folder_id`(任意。根配下のフォルダのみ) | 非破壊・冪等 |

### `save_document` の保証

- 保存した資料は `DRAFT`。作成元クライアント名(認証済みクライアントの登録名。不明なら「不明」)と作成者を管理情報に記録する。
- 同じ `idempotency_key` の再送は、成功済みなら同じ結果(`duplicate: true`)を返し、重複作成しない。処理中は `IN_PROGRESS`。
- 操作状態: `PENDING → COMMITTED`。Drive 保存失敗は `FAILED`(同じキーで再試行可)。Drive 成功・登録失敗は `RECONCILE_REQUIRED`(ファイル ID を保持)。
- `folder_id` が範囲外・他テナント・フォルダでない場合は、区別せず `NOT_FOUND`。

## 未実装(Phase 2 以降)

`update_file`(競合検出付き更新)、`list_recent`、`get_file_info`、承認状態の参照、改訂版の作成(`revisionOf`)。Google Docs/Sheets/Slides の直接操作、バイナリのアップロード API。


## Phase 2 �ǉ��c�[��(�����ς�)

### update_document
����: `document_id`, `content`, `expected_version`, `idempotency_key`(���ׂĕK�{)�B�K�v�X�R�[�v `files:write`�B
- `expected_version` ���ŐV�ƈ�v���A������ DRAFT �� OS �Ǘ��� �� �㏑��(`outcome: "updated"`)�B
- �s��v(����)�AAPPROVED / APPROVAL_INVALIDATED �� �㏑�����������ł��쐬(`outcome: "revision_created"`, `reason`, `revision_of`)�B
- SUPERSEDED �� INVALID�BOS �Ǘ��O�̊����t�@�C���� FORBIDDEN�B�͈͊O�E���e�i���g�� NOT_FOUND�B
- ���� `idempotency_key` �̍đ��͕ۑ��ς݌��ʂ�Ԃ�(`duplicate: true`)�B

### get_document_info
����: `document_id`�B�o��: `state`, `version`, `managed`, `approved_version`, `revision_of`, `revision_number`�B���F�ςݎ����� Drive ��Œ��ڕҏW����Ă���΁A���̌Ăяo���� APPROVAL_INVALIDATED �ɍX�V�����B

### �񋟂��Ȃ�����
�폜�E���L�ݒ�ύX�E���F�̃c�[���� MCP �ɑ��݂��Ȃ�(���F�� OS ���/API �̂�)�B
