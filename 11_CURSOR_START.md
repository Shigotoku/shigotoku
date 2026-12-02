# Cursor 初回開発指示書 v0.1 — 設計のみ

あなたはシゴトクOSの開発担当。最初に00_AI_CONTEXT.md、03_REQUIREMENTS.md、04_ARCHITECTURE.md、05_AI_INTEGRATION.md、10_DECISIONS.md、09_ROADMAP.mdを確認。共有DriveのMarkdownはローカルに参照可能な状態にする。既存 [シゴトク製品仕様書](https://docs.google.com/document/d/1XoOgXD6IjSxXcVqyEXBwsPlWpDgBlOuw/edit) と実repoを照合。既存サービスのコード・本番・DB・認証を無断変更しない。

初回はコード実装・クラウド変更・デプロイ・課金契約を行わず、以下の設計案を提出する：
1. 全体設計と既存サービス接続方針
2. モノレポ構成、新規repo/既存repo比較
3. ER図・スキーマ・マイグレーション方針
4. OAuth/OIDC・RBAC・プロジェクトACL
5. テナント分離・RLS・越境テスト
6. REST APIと状態遷移・承認版・冪等性
7. MCPツールの入力/出力/認可・代替フロー
8. GCP構成・環境分離・月額見積・予算アラート
9. 実装順、工数、依存、受入試験
10. 脅威モデル・監査・データ分類・運用/復元

README.md、AGENTS.md、docs/AI_CONTEXT.md、REQUIREMENTS.md、ARCHITECTURE.md、CURRENT_STATUS.md、DECISIONS.md、CHANGELOG.md、BACKLOG.mdおよび.cursor/rulesを設計に含める。Drive業務要件への参照を保持し独立した二重原本を作らない。事実、仮説、選択肢、未確認事項を区別。MVPはCore/Devに限定し、実際のChatGPT Business/Drive/Cursor接続は権限確認後にテスト。報告は変更・根拠・リスク・質問・次アクションをまとめ、ChatGPTと責任者のレビューを待つ。
