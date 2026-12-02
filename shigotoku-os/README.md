# Shigotoku OS

マルチテナント型 SaaS。Web アプリ・ChatGPT・Cursor を同一バックエンド(自社リモート MCP)の入口とし、全社員が開発・経理・営業・マーケ・広報・総務・人事労務を横断して進められるようにする。第 1 号導入企業はメディトク株式会社。

> **状態: 設計フェーズ(G0)。コード・クラウド設定は未作成。**
> 設計案は [`docs/DESIGN_REVIEW_v0.1.md`](./docs/DESIGN_REVIEW_v0.1.md)。承認後に実装を開始する。

## 位置づけ

- 既存製品(`buzzit/` `runwith/` など)とは**独立した新製品**。コード・DB・Auth・GCP プロジェクトを共有しない(ADR-0001 と同じ方針)。
- このフォルダ以外のファイルは変更しない。例外は承認済みのもののみ(`docs/DECISIONS.md` 参照)。

## ドキュメント

| ファイル | 内容 |
|---|---|
| [`AGENTS.md`](./AGENTS.md) | エージェント向け作業規約 |
| [`docs/AI_CONTEXT.md`](./docs/AI_CONTEXT.md) | 参照先ポインタ(二重原本にしない) |
| [`docs/REQUIREMENTS.md`](./docs/REQUIREMENTS.md) | 技術側の要件 |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | アーキテクチャ要約 |
| [`docs/DECISIONS.md`](./docs/DECISIONS.md) | ADR 索引 |
| [`docs/CURRENT_STATUS.md`](./docs/CURRENT_STATUS.md) | 現在地 |
| [`docs/CHANGELOG.md`](./docs/CHANGELOG.md) / [`docs/BACKLOG.md`](./docs/BACKLOG.md) | 変更履歴 / 残課題 |

## 開発コマンド

未整備(G1 で追加)。
