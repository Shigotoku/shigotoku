# ADR-OS-0018: データ整合性: 操作 ID・冪等性・状態遷移で Drive と Firestore の部分失敗を扱う

- 状態: 提案(責任者回答で方針確定)

## 背景
Drive と Firestore は同一トランザクションにできない。応答喪失・再試行・途中停止で重複や孤児が生じ得る。

## 選択肢
- A. 失敗時は成り行き
- B. 操作記録(PENDING/COMMITTED/FAILED/RECONCILE_REQUIRED)と Idempotency-Key で復旧可能にする

## 決定
B。書込前に PENDING を記録し、Drive 保存後に COMMITTED。Drive 成功・Firestore 失敗は操作 ID でメタデータを復元。Drive 失敗は完了にしない。自動復旧は既存ファイルを削除しない。

## 理由
重複作成・消失・不整合の防止。

## 影響
再同期処理と、応答喪失・同時実行・途中停止の試験が必要。

## 再検討条件
Drive 以外の保存先を追加し、整合性の保証水準が変わる場合。
