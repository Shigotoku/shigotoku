# DECISIONS(ADR 索引)

既存の `docs/adr/0001〜0003`(製品全体)とは別に、OS 内の ADR は `shigotoku-os/docs/adr/` に置く。すべて**提案**で、承認待ち。

| 番号 | タイトル | 状態 | 備考 |
|---|---|---|---|
| ADR-OS-0001 | Shigotoku OS は独立製品として新設 | 提案 | 既存 ADR-0001/0002 と整合 |
| ADR-OS-0002 | リポジトリは既存モノレポ `shigotoku-os/`(将来切出可) | 提案 | `deploy.yml` の paths-ignore は要承認(Q3) |
| ADR-OS-0003 | Firestore + Repository 抽象、テナント分離 3 層 | 提案 | PostgreSQL は将来検討 |
| ADR-OS-0004 | MCP は OS 独自 OAuth AS、トークンパススルー禁止 | 提案 | G0 スパイクで確定 |
| ADR-OS-0005 | Google 接続: B(SA+共有ドライブ)既定、A 並行検証 | 提案 | 審査要否を G0 で確認 |
| ADR-OS-0006 | 書込は 90 のみ、承認・公開・削除は MCP 不可 | 提案 | |

ADR 本文は承認後に `docs/adr/` へ作成する(設計レビューの結果で変わりうるため、現時点では索引のみ)。

| ADR-OS-0007 | 他製品との連携は ADR-0002 のイベント契約+各製品の公開 API 経由(OS は製品 DB を直接読まない)。OS は将来メディトクから分離可能な独立資産とする | 提案 | Q10/Q11 回答反映 |
| ADR-OS-0008 | G0.5「MCP v0」: 読取専用 2 ツール・1 フォルダ限定・Bearer 認証で最初から自社 MCP を作る | 提案 | DESIGN_REVIEW §13.5.1 |

> ADR-OS-0008 は 2026-12-02 に責任者承認済み。v0 は `node:http` + 公式 MCP SDK(Hono は G1 で必要になれば採用)。
