# ROADMAP

正本: `REQUIREMENTS.md` §3。状態は 2026-12-03 時点。

| Phase | 内容 | 状態 | 完了の目安(実接続を要するものは実接続で) |
|---|---|---|---|
| G0 | 実接続スパイク: ChatGPT・Cursor の OAuth 接続条件、`drive.file` の能力、Google 審査区分 | **未着手(インフラ・ドメイン待ち)** | 互換性表と ADR-0009 / 0012 の確定 |
| 0 | AI Bridge 暫定版 | 完了(実 CLI・実 Drive は未検証) | — |
| 1 | MCP + OAuth + Drive 読取・新規保存(最低限の認証・テナント分離・権限) | **ローカル実装完了(模擬クライアントで検証。実接続・Firestore・Google ログインは未)** | ChatGPT・Cursor が実 Drive で保存→読取できる |
| 2 | 更新・競合検出・文書状態管理(DRAFT/APPROVED 等) | 未着手 | 同時更新で上書きが起きない |
| 3 | テナント・ロール・利用量管理の拡充 | 未着手 | 上限到達・停止・退会 |
| 4 | OS 成果物ライブラリ・操作履歴(画面) | 未着手(ドメイン確定後に画面設計) | OS 上で資料 A・B を確認 |
| 5 | 一般業務機能・商用化(Core/Control、OneDrive 等、法務文書、OAuth 審査) | 未着手 | 商用公開前チェック |

## Phase 1 の分割(ローカルで完了できる範囲 / 実環境が必要な範囲)

| 項目 | ローカル(モック・Emulator) | 実環境が必要 |
|---|---|---|
| テナント・ユーザー・接続のモデルと分離 | ○ | Firestore 実機 |
| OAuth 認可サーバー(PKCE・DCR・ローテーション・失効) | ○(SDK のハンドラ + 自前プロバイダ) | ChatGPT・Cursor との接続 |
| MCP ツール(検索・読取・新規保存) | ○ | 実 Drive |
| Google ログイン + Drive 同時接続 | 設計・インターフェースのみ | Google OAuth クライアント・同意画面 |
| トークン暗号化(KMS) | インターフェース + ローカル鍵 | Cloud KMS |
| 監査・利用量・レート制限 | ○ | — |

## 外部依存(待ち)

- GCP プロジェクト・API・Firestore・KMS(`infrastructure/GCP_REQUEST.md`)
- `os.` / `mcp.` ドメイン(責任者が用意)
- Google OAuth クライアント・同意画面(`infrastructure/MCP_OAUTH_REQUEST.md`)



## 進捗(2026-12-03)
- Phase 1(読取・保存)・Phase 2(更新・競合検出・承認・文書状態)・AI Bridge Phase 0: ローカル/モックで実装・テスト済み(94 テスト)。
- 次: 実 Drive での方式検証(ADR-OS-0009 追記の A/B)、GCP・ドメイン後に Firestore/KMS、Google ログイン + Drive 自動接続、OS 画面。

## 追記(2026-12-03 夜)
- 実 Drive 試験(直接/MCP/Bridge)完了。Firestore Repository + 契約テスト、KMS 暗号化インターフェース(Local/CloudKms)を実装。エミュレータ・実 KMS は未検証(環境待ち)。
