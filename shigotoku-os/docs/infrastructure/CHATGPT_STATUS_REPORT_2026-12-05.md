# ChatGPT(インフラ担当)への報告書 v2(2026-12-05)

対象指示: 「Shigotoku OS・MCP 開発継続指示 v1.2」。指示書の項目ごとに、**調査結果・実装報告・GCP 設定依頼**をまとめる。前回版は、指示書との対応が不十分だったため作り直した。
作成: Cursor 側(開発)。**GCP の変更・本番デプロイ・DNS 変更・既存データの変更は行っていない。**

## 0. 結論
- ローカルでの実装とモックテストは、v1.2 の範囲で一通り完了。テストは通常 185 件成功(11 件は Firestore エミュレータ専用でスキップ)、エミュレータ込みでは全件成功。
- **未実施: 実 ChatGPT・実 Google / Microsoft ログイン・実 KMS・実 Cloud Run での確認**(GCP 整備後)。デプロイもしていない(OS 用プロジェクト・OAuth クライアント・KMS 鍵・ドメインがまだ無い)。
- 方針どおり、**GitHub Actions の自動デプロイは停止**(`deploy.yml` は手動実行のみ)。デプロイはローカルから手動に統一。
- 今回、見直しで見つかった不備を直した: ①複数インスタンスで同意画面の CSRF トークンが検証できなくなる問題(共有鍵 `SHIGOTOKU_CSRF_SECRET` を導入)、②GCP 依頼書の古い記述(Firebase Auth 前提・Google ログイン未実装・GA4 未設定・監査ログがメモリ上・MCP スコープの説明)。

## 1. 既存実装の調査(v1.2 §1)
| 項目 | 内容 |
|---|---|
| OS 用の MCP サーバー | **本番には存在しない。** ローカルで実装・検証済み(`shigotoku-os/apps/server`、`createOsApp`。Web・REST・OAuth・MCP を同一コードで提供) |
| URL(予定) | `https://os.shigotoku.com`(画面・API)、`https://mcp.shigotoku.com/mcp`(MCP)。**いずれも未作成** |
| 認証 | MCP: OAuth 2.1 + PKCE(S256)・動的クライアント登録・リフレッシュのローテーション・`resource` 固定。アクセストークン 15 分、リフレッシュ 30 日。画面: Google / Microsoft ログイン(OIDC)。MCP のトークンと Google の OAuth トークンは別系統 |
| 対応ツール(8) | `search_documents`、`read_document`、`save_document`、`update_document`、`get_document_info`、`list_my_tasks`、`create_task`、`create_event`。**削除・共有設定・権限変更・承認のツールは無い** |
| Google Drive 連携 | 実 Drive での検証済み(サービスアカウント impersonation。メディトクの指定共有ドライブの許可フォルダのみ)。本番の方式は、顧客が OS のサービスアカウントにフォルダを共有する方式(実装済み)。ユーザー単位 OAuth(`drive.file` + Picker)は**未実装・未検証** |
| 既存の別系統 MCP | バジットのリモート MCP(`buzzit/api/src/services/mcpRemote.ts`、Cloud Functions、API キー方式)。OS とは認証・データが別で、触っていない |
| 再利用できるもの | ストレージ層(範囲固定の `ScopedStorage`、Drive / メモリ実装)、Repository(Memory / Firestore の同一契約テスト)、OAuth 認可サーバー、KMS 暗号化の枠組み |

## 2. MVP の実装状況(v1.2 §2)
| 項目 | 状態 |
|---|---|
| 共通認証・テナント分離 | 実装済み(ID 設計と Repository 層で強制。契約テスト・別テナント拒否テスト) |
| Google Drive 接続・保存先フォルダ指定 | 実装済み(共有フォルダ方式。取り違え防止の検証ファイル。フォルダの専有登録) |
| Remote MCP サーバー | 実装済み(ローカル)。実クライアントとの接続は Cursor で確認済み、ChatGPT は未 |
| 検索・読取・新規保存 | 実装済み(冪等キー、重複保存防止、状態遷移 `PENDING → COMMITTED / FAILED / RECONCILE_REQUIRED`) |
| 更新・競合検出 | 実装済み(`expected_version`。承認済み・古い版は上書きせず改訂版を作る) |
| ChatGPT 接続 | **未実施**(公開 HTTPS が前提) |
| Cursor 接続 | 実 Cursor(MCP)で確認済み。Cursor CLI は未確認 |
| OS 成果物ライブラリ | 実装済み(承認待ち・承認済み・要再承認・新しい版あり。承認は人間のみ) |
| 操作履歴・監査 | 実装済み。**Firestore に永続化**(`tenants/{tid}/audit`、保持 400 日)。本文・トークン・検索語は記録しない |
| 接続解除・権限失効 | 実装済み(解除後の新規操作は即時拒否、リフレッシュ再提示は接続ごと失効) |
| (追加)会社の契約・社員アカウント・権限 | 実装済み(契約アプリ・席数・アカウントごとの開けるアプリと領域) |
| (追加)Google / Microsoft ログイン、OS を IdP とする SSO、スマホ制限、領域ごとの閲覧制限、タスク・カレンダー | 実装済み(模擬 IdP とモックで検証) |
| (追加)運営用の契約管理 `/operator` | 実装済み(運営用トークン。公開範囲は IP 制限・IAP を推奨) |
| (追加)秘密の保存時暗号化 | 実装済み(OAuth の `client_secret`。本番は Cloud KMS 必須) |
- Web・REST・MCP は共通の認可・業務ロジックを使う。共有ドライブ ID・フォルダ ID は商用コードに含めず、設定で渡す。

## 3. セキュリティ(v1.2 §5)の確認
| 要求 | 状況 |
|---|---|
| 無断の上書き・削除・外部共有・権限変更の禁止 | MCP にそのツールは無い。既存ファイルは上書きしない |
| 承認済み文書の更新は承認フロー | 承認済みの更新は改訂版を作り、再承認が必要。承認は画面・API のみ |
| トークン・Secret をログ・GitHub に残さない | 監査ログのテストで確認。環境変数の検証エラーにも値を出さない |
| Drive と OS の双方の権限を検証 | OS 側は領域・アカウントの権限、Drive 側は共有範囲。**ただし Drive を直接開く人は OS では止められない**(機微な領域は Drive 側の共有も絞る運用) |
| MCP のトークンと Google の OAuth トークンの分離 | 完全に別系統 |

## 4. 受入試験(v1.2 §4)
- **模擬クライアントでは完了**(`os-app.test.ts`): 別テナント・未許可フォルダ・接続解除後の拒否、同時更新、重複保存、権限変更、障害時の整合性。
- **実環境は未実施**: ChatGPT で資料 A → Cursor で A を読み B を保存 → ChatGPT で B をレビュー → OS 画面で確認。追加分: Google / Microsoft ログイン、未発行メールの拒否、全端末ログアウト、スマホ制限、バジットへの SSO。

## 5. GCP 設定依頼書(v1.2 §3)
次の 3 点で構成する。**今回、現状に合わせて改訂した。**
- `infrastructure/SHIGOTOKU_MCP_GCP_REQUEST.md`: MCP 固有(既存リソース・構成・API・IAM・Firestore・OAuth 仕様・Drive 接続・Secret / KMS・DNS・監視・費用・コマンド案)
- `infrastructure/SHIGOTOKU_OS_GCP_REQUEST.md`: OS(ログイン・OAuth クライアント・Firestore・DNS・GA4・監視)
- `infrastructure/CHATGPT_HANDOVER_INFRA.md`: **環境変数の一覧、ローカルデプロイ手順、お願いの順序**(最新)。共通項目は `infrastructure/GCP_REQUEST.md`

### インフラ担当へのお願い(要点。順序は引き継ぎ書 第 2 節)
1. OS 用プロジェクト(別製品と分離)、API の有効化(`iamcredentials` を含む)、Firestore(東京)、Secret Manager、Artifact Registry、Cloud Run。
2. **OAuth**: Google ログイン用クライアント(Web。リダイレクト `/login/google/callback`)、Microsoft アプリ登録(`/login/microsoft/callback`)、Drive 用は別クライアント。**Firebase Authentication は使わない。**
3. **Cloud KMS**(東京)の鍵。Cloud Run のサービスアカウントに、その鍵だけ `cryptoKeyEncrypterDecrypter`。`SHIGOTOKU_KMS_KEY_NAME` は本番で必須。
4. **シークレット**: ログイン用の各クライアントシークレット、`SHIGOTOKU_CSRF_SECRET`(32 文字以上・全インスタンス共通・本番で必須)。
5. **Firestore の TTL ポリシー**: `oauth_*` と、コレクショングループ `audit` の `expireAt`。
6. **`/operator` の公開範囲**: IP 制限または Cloud IAP などで運営者だけに絞る。
7. サービスアカウントのキーは発行しない。デプロイはローカルから手動で、初回は非公開(認証必須)で起動して確認する。Cloud Build・GitHub Actions・WIF は使わない。
8. DNS・独自ドメイン・GA4 は責任者の承認後(GA4 は測定 ID の提供)。

## 6. 責任者の判断待ち・未実施
- 他 7 アプリの SSO(既存製品の変更。バジットのみ承認済み)。
- グループ・部署単位の権限(仕様判断が先)。
- Drive のユーザー単位 OAuth(`drive.file` + Picker)に進むかの判断(REQ-DRV-010 の検証が先)。
- 契約条件と費用上限の確定(常時稼働の前提)。
- 運営用トークンの発行と保管方法(SHA-256 のみ環境変数に入れる)。

## 7. 限界・未検証(正直な記載)
- 実 ChatGPT・実 Google / Microsoft ログイン・実 KMS・実 Cloud Run・Cursor CLI は未検証。
- スマホ制限はブラウザ情報による判定で偽装可能。iPad の Safari は検出できない。確実な端末制御は Google / Microsoft の端末ポリシーも併用する。
- 領域ごとの閲覧制限は OS 経由の経路のみ。
- バジットの SSO は、OS が「メール確認済み」と伝えた場合のみ既存アカウントに結び付ける。Microsoft のみの会社は確認済みドメインの登録が必要。
- 複数インスタンス時の CSRF 共有鍵は設定の検証までで、実際の複数インスタンス構成では未確認。
- 画面の見た目は 1707×900 前後で確認。他の解像度・他ブラウザは未確認。

## 8. 禁止事項(再掲)
既存資料の無断上書き・削除・外部共有・権限変更、シークレットや認証情報のログ・Git への記録、サービスアカウントキーの新規発行、無承認の有料 API 利用、IAM・請求の変更、本番データの削除、契約条件確定前の常時稼働。