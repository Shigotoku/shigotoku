# ARCHITECTURE(要約・ドラフト)

詳細は [`DESIGN_REVIEW_v0.1.md`](./DESIGN_REVIEW_v0.1.md)。

```text
Web(React SPA, Firebase Hosting) ─┐
ChatGPT(MCP) ─────────────────────┼─> Cloud Run(Hono): REST /api/v1 + MCP /mcp + OAuth AS
Cursor(MCP) ──────────────────────┘        │
                                            ├─> PolicyEngine -> Domain -> Firestore(tenants/{tid}/...)
                                            └─> StorageProvider -> Google 共有ドライブ(原本) / SharePoint(将来)
```

- 3 つの認証境界(ログイン / ストレージ接続 / MCP クライアント)を分離し、トークンを流用しない。
- テナント分離は「構造 + 全拒否ルール + 越境テスト」。
- ドライブは 1 テナントにのみ束縛(`driveBindings`)。
