# REQUIREMENTS(技術側・ドラフト)

業務要件の原本は Drive(`AI_CONTEXT.md` 参照)。以下は 13_CURSOR_KICKOFF_v0.2 から抽出した技術要件で、**承認前**。

## MVP(Core/Dev に限定)

- 招待制ログイン(Google)。2 テナントの完全分離。
- 画面: ホーム / 資料 / タスク / 意思決定 / 管理 / 接続ガイド。
- MCP: get_company_context, get_project_context, search_documents, read_document, save_artifact, propose_document_update, create_task, get_my_tasks, create_handoff, submit_work_report, request_approval, get_approval_status, save_decision。
- StorageProvider: GoogleDriveProvider + MockProvider。SharePointProvider は stub。
- 書込は Drive の 90 のみ。承認・公開・削除・権限変更は MCP から不可。

## 非機能

- スケール・ツー・ゼロ。環境は本番 1 つ+ローカル Emulator(dev なし)。固定費ほぼ 0 円、変動費は 1 社約 9 円/月(要検証)。テナントごとにリソースを作らない。
- テナント別の回数・費用上限。予算通知は停止装置ではない。
- 監査ログに本文・トークン・秘密を含めない。
- 顧客データのエクスポート・削除・退会フロー。

## 受入ゲート

G0〜G5 は `DESIGN_REVIEW_v0.1.md` §11.2。

