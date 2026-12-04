# ADR-OS-0020: AI Bridge 暫定版: ファイルベースのジョブ管理と差し替え可能な実行器

- 状態: 実装済み(Phase 0)。実接続は未検証

## 背景
人間が指示書・報告書をコピー&ペーストする手間をなくしたい。ローカルエージェントは使えない環境がある。ChatGPT の既存チャットを MCP だけで自動起動できるとは仮定しない。

## 選択肢
- A. 最初からクラウドのジョブキュー(Firestore/Cloud Tasks)
- B. Drive 上の JSON と CLI の暫定版(単一ワーカー)

## 決定
B。依頼・結果・レビュー・履歴を 1 JSON にまとめ、状態ごとに論理フォルダ(inbox/running/results/reviews/approved/archive)へ移動。実行器は差し替え式(Mock / Cursor CLI)。承認は人間のみ。安全制限(許可リスト・3 回上限・緊急停止など)をコードで強制。

## 理由
GCP 課金なしで価値を検証できる。ローカル実行がなくても状態管理は単体で成立する。

## 影響
単一ワーカー前提。複数 PC・排他リース・MCP ツール化は Phase 1 以降。Cursor CLI の実機・契約条件は未検証。

## 再検討条件
MCP + Drive 書込が実現し、同じ機能を MCP ツールとして提供できる段階(統合して重複実装をなくす)。

## 追記(2026-12-04)
実行器はアダプター方式に拡張(cursor-cli / grok-cli / mock)。ジョブ単位の基点コミット固定と独立 worktree、auto-approve は検証環境のみ、無人運転は `unattendedApproved` で既定禁止。実機検証は Grok CLI のみ(Cursor CLI は未検証)。詳細は AI_BRIDGE_SETUP.md。
