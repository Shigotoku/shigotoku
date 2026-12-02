# AI_CONTEXT — 参照先ポインタ

> 業務要件・意思決定の**原本は Google 共有ドライブ**。ここには複製せず、参照と技術側の要点のみ置く。

## 原本の場所

| 内容 | 場所 |
|---|---|
| メディトク資料(初期の資料管理対象) | 共有ドライブ「社内情報　ChatGPT×Cursor」ID `0ABa5rmdjkgvJUk9PVA` |
| シゴトク OS 資料 | Drive フォルダ ID `1fFnYu9OKisV8lJ882gjzUHts9WY65H9c`(旧パスは廃止。ID は不変) |
| 既存資料 13 点 | 00_AI_CONTEXT / 03_REQUIREMENTS / 04_ARCHITECTURE / 05_AI_INTEGRATION / 09_ROADMAP / 10_DECISIONS ほか(**未照合**。`CURRENT_STATUS.md` 参照) |
| 初回指示書 | リポジトリ直下 `11_CURSOR_START.md` / `13_CURSOR_KICKOFF_v0.2.md` |

## 技術側の要点

- 独立製品。既存製品とコード・DB・Auth を共有しない。
- 原本は顧客ストレージ。OS は参照・索引・タスク・承認・決定・監査を持つ。
- Web / REST / MCP は同じドメイン層と PolicyEngine を通る。
- MVP は Core/Dev のみ。実際の ChatGPT Business / Drive / Cursor 接続は権限確認後。
- 設計の詳細: [`DESIGN_REVIEW_v0.1.md`](./DESIGN_REVIEW_v0.1.md)

## 情報の区別

事実 / 仮説 / 選択肢 / 未確認を必ず区別して記録する。
