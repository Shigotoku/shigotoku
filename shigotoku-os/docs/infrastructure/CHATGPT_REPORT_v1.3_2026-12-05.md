# ChatGPT(インフラ担当)への報告書 v3(開発継続指示 v1.3 への回答・2026-12-05)

作成: Cursor 側(開発)。**GCP・IAM・DNS・本番デプロイ・既存製品の変更は行っていない。**
前版: `CHATGPT_STATUS_REPORT_2026-12-05.md`(v2)。

## 0. 結論
- 優先順位 1(Drive ユーザー OAuth)を実装(認可・トークンの暗号化・更新・失効検知・解除・Picker 用トークン・ファイル登録・監査・**設定ページの画面**・**登録ファイルの MCP / 画面での読取と名前検索(読み取り専用)**)。モックで検証済み。**実 Google での接続・Picker 表示は未確認**。
- 優先順位 2・3 の準備として、**MCP を別ホスト(`https://mcp.shigotoku.com/mcp`)で公開できるように設定を追加**(`SHIGOTOKU_MCP_URL`)。これまでは `<OS の URL>/mcp` 固定で、ご共有の MCP 本番 URL と合っていなかった。
- 優先順位 4・5(Core 独立・Control)は**設計書(ADR)を作成**。実装は未着手。
- テスト: **229 件すべて成功**(Firestore エミュレータ込み)。型チェックも成功。
- 実 Google / Microsoft / ChatGPT / Cursor / KMS / Cloud Run での確認は**未実施**。

## 1. GCP 側の進捗の反映(v1.3 §1)
共有された値を、設定の前提として扱う(コードへの埋め込みはしない。すべて環境変数)。

| 項目 | 値 | 反映先 |
|---|---|---|
| OS プロジェクト | `shigotoku-os-prod` | 依頼書の前提 |
| Control プロジェクト | `shigotoku-control-prod` | ADR-OS-0026 |
| OS 本番 URL | `https://os.shigotoku.com` | `SHIGOTOKU_BASE_URL` |
| MCP 本番 URL | `https://mcp.shigotoku.com/mcp` | **`SHIGOTOKU_MCP_URL`(新設)** |
| ログイン用リダイレクト URI | `https://os.shigotoku.com/login/google/callback` | コードのルートと一致を確認済み |
| GA4 測定 ID | `G-JS3WXVSR2H` | `SHIGOTOKU_GA_MEASUREMENT_ID`(実装済み) |
| GA4 プロパティ ID / ストリーム ID | `567431261` / `16478504780` | Control の GA4 Data API 用(未実装) |

- **MCP を別ホストで出すときの注意**: OS と MCP は同じ Cloud Run サービスが両方のホスト名を受ける想定(ルートはホスト名に依存しない)。OAuth の認可・トークンのエンドポイントは OS のホスト、リソース(トークンの宛先)は MCP の URL になる。ChatGPT / Cursor が `mcp.shigotoku.com` から認可サーバー(`os.shigotoku.com`)を発見できるかは、**実クライアントでの確認が必要(未検証)**。同じサービスに両ドメインをマッピングする案と、MCP 専用のサービスに分ける案があり、インフラ担当の意見がほしい。

## 2. Google Drive 接続(v1.3 §2)
詳細は `docs/adr/ADR-OS-0024.md`。

- 既存のサービスアカウントによる共有フォルダ方式は**維持**。利用者ごとに保存先の方式を選ぶ(接続しても既存の保存先は上書きしない)。
- **Drive 用 OAuth の正確なリダイレクト URI: `https://os.shigotoku.com/drive/oauth/callback`**(ログイン用とは別。Google Cloud で**ログイン用とは別の OAuth クライアント**を作り、この URI だけを登録)
- **スコープ一覧: `https://www.googleapis.com/auth/drive.file` のみ**。広い権限が付与されたら保存せず失効させて拒否する。
- フォルダを選んでも配下の既存ファイルが見える前提にしていない(フォルダの登録は拒否)。既存ファイルは Picker で**ファイル単位に登録**し、登録時に実際に開けるか確認する。
- ログイン用とDrive 用の OAuth は完全に分離。Drive 接続だけを解除でき(Google 側のトークンも失効)、ログインは維持される。
- リフレッシュトークンは KMS で暗号化(テナント・利用者・用途を文脈に含める)。失効(`invalid_grant`)を検知したら「再接続が必要」にして Drive に触れない。監査に記録(トークン・ファイル名・本文は記録しない)。

### 必要な環境変数・Secret

| 名前 | 種別 | 内容 |
|---|---|---|
| `SHIGOTOKU_BASE_URL` | 環境変数 | `https://os.shigotoku.com`(パスなし) |
| `SHIGOTOKU_MCP_URL` | 環境変数 | `https://mcp.shigotoku.com/mcp`(省略時は `<BASE_URL>/mcp`) |
| `SHIGOTOKU_GOOGLE_CLIENT_ID` / `SHIGOTOKU_GOOGLE_CLIENT_SECRET` | 環境変数 / **Secret** | ログイン用(既存) |
| `SHIGOTOKU_MICROSOFT_CLIENT_ID` / `SHIGOTOKU_MICROSOFT_CLIENT_SECRET` | 環境変数 / **Secret** | Microsoft ログイン用(既存・任意) |
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_ID` | 環境変数 | **Drive 用**クライアント ID(新設) |
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_SECRET` | **Secret** | Drive 用クライアントのシークレット(新設) |
| `SHIGOTOKU_DRIVE_PICKER_API_KEY` | 環境変数(制限つきキー) | Picker 用(`https://os.shigotoku.com/*` のリファラ制限・Picker API のみ)(新設) |
| `SHIGOTOKU_DRIVE_PICKER_APP_ID` | 環境変数 | プロジェクト番号(数字)(新設) |
| `SHIGOTOKU_KMS_KEY_NAME` | 環境変数 | KMS 鍵名(Drive OAuth 有効時は必須) |
| `SHIGOTOKU_CSRF_SECRET` | **Secret** | 32 文字以上、全インスタンス共通(Drive OAuth 有効時は必須) |
| `SHIGOTOKU_GA_MEASUREMENT_ID` | 環境変数 | `G-JS3WXVSR2H` |
| `SHIGOTOKU_OPERATOR_TOKENS` / `SHIGOTOKU_OPERATOR_EMAILS` / `SHIGOTOKU_OPERATOR_DOMAIN_OPEN` | **Secret**(ハッシュ)/ 環境変数 | 暫定の運営者アクセス(ADR-OS-0026 で IAP に置き換え予定) |

### Drive 関連で GCP 側に必要な作業
1. Google Drive API の有効化(`shigotoku-os-prod`)。**Google Picker API の有効化**。
2. **Drive 用 OAuth クライアントの作成**(ウェブアプリ。リダイレクト URI は上記 1 つだけ)。同意画面にスコープ `drive.file` を追加(非センシティブ分類のはずだが、公開状況と確認要否を確認)。
3. **Picker 用 API キーの作成**(HTTP リファラ制限 + API 制限: Picker API のみ)。プロジェクト番号の共有。
4. Secret Manager に `drive-oauth-client-secret` を作成し、Cloud Run のサービスアカウントに参照権限を付与。
5. KMS の鍵(暗号化・復号のみ)と、Cloud Run のサービスアカウントへの `cryptoKeyEncrypterDecrypter`(その鍵のみ)。
6. Firestore の TTL ポリシー(`audit` の `expireAt`、`oauth_*`)。Drive 接続のコレクション(`drive_connections`)に TTL は**不要**(解除で削除)。

## 3. Shigotoku Core(v1.3 §3)
`docs/adr/ADR-OS-0025.md`。正本を Core に集約する方針で、独立サービス化の設計を記載。
- 製品と Core 間は、製品ごとのサービスアカウントによる認証済み API。判定結果は**署名つき(ES256)の短命トークン**。
- **キャッシュ期限: 許可は 5 分。Core 停止中は最大 15 分まで、読み取りに限って延命**。新規権限付与・契約変更・席の確保は Core に接続できなければ拒否。
- **失効**: 変更ごとに `version` を単調増加 + `tenant.changed`(Pub/Sub)で即時破棄。停止状態は 24 時間の墓標として残し、古い許可の復活を防ぐ。「拒否を許可に戻す」キャッシュはしない。
- **データ移行**: ①読み取り専用コピー → ②シャドー運用(判定を比較するだけ) → ③テナント単位で切替(最初はメディトク、戻せる) → ④書き込みの正本を移動 → ⑤旧データは最低 30 日は削除しない。**既存データは変更しない。**
- 実装は未着手(段階1 `packages/core` のみ完了)。

## 4. Shigotoku Control(v1.3 §4)
`docs/adr/ADR-OS-0026.md`、`docs/CONTROL_REQUIREMENTS.md`。
- 運営機能は OS から分離し、独立した Control に集約する。現在の `/operator` は**暫定 API**。
- **運営者認証は、個人別の Google Workspace アカウント + IAP を基本案**。共有トークンは恒久方式にしない。IAP の署名つき ID トークンを Control 側で検証する。入場は `shigotoku.com` のメールのみ、当面 `admin@shigotoku.com` のみ(実装済みのポリシーを再利用)。
- **PAY.JP はモック実装までを予定**(`PaymentProvider` の抽象化 + `MockPaymentProvider`)。実決済・本番 API キーは使わない。申込みは責任者が行う。
- 契約履歴・課金状態・GA4 の製品別利用状況は未実装。

## 5. 優先順位ごとの状況
| 優先 | 項目 | 状況 |
|---|---|---|
| 1 | Drive ユーザー OAuth | サーバー側・画面・登録ファイルの読取/名前検索まで実装(モック検証)。実 Google 確認は未 |
| 2 | Google・Microsoft ログイン実接続の準備 | コードは実装済み(模擬 IdP で検証)。実接続に必要な設定は下の「GCP 側の作業」参照。Microsoft は Entra アプリ登録・リダイレクト URI(`https://os.shigotoku.com/login/microsoft/callback`)が必要 |
| 3 | ChatGPT・Cursor の MCP 実接続の準備 | MCP の別ホスト公開設定(`SHIGOTOKU_MCP_URL`)を追加。実接続は公開 HTTPS・ドメインのマッピング後 |
| 4 | Core 独立サービス設計 | ADR-OS-0025 作成 |
| 5 | Control 運営管理画面 | ADR-OS-0026 作成。画面は未実装 |

## 6. GCP 側で必要な作業の一覧(依頼)
1. **Cloud Run**: `os.shigotoku.com`(必要なら `mcp.shigotoku.com` も同サービスにマッピング)。環境変数・Secret の注入。最小インスタンス数の方針(MCP の応答性)。
2. **Google ログイン用 OAuth クライアント**の環境変数・Secret の注入(作成済みとのこと)。
3. **Drive 用 OAuth クライアント**・Picker API・Picker 用 API キーの作成(§2)。
4. **KMS** の鍵・権限、**Secret Manager**(`CSRF`、Drive 用、ログイン用、運営者トークンのハッシュ)。
5. **Firestore** のデータベース作成と TTL ポリシー。
6. **Microsoft Entra** のアプリ登録(Microsoft ログインを使う場合)。
7. **MCP 別ホスト**の方式の判断(同一サービスの 2 ドメイン or MCP 専用サービス)と、DNS・証明書。
8. **課金枠拡張**(承認待ちとのこと)。
9. **Control**: IAP の設定(Control のサービスの前段)と、`admin@shigotoku.com` のみの許可。GA4 Data API 用サービスアカウントの権限確認。
10. **Core 独立**の前提決定(ADR-OS-0025 の「残る決定事項」)。

## 7. テスト結果と未検証事項
- 結果: 全 229 件成功(Firestore エミュレータ込み)。うち今回追加: Drive OAuth 14 件(認可 URL・PKCE・state の検証・広いスコープの拒否・暗号化保存・トークンがログに出ないこと・解除・失効検知・別テナント・CSRF)、設定の検証、リポジトリの契約テスト(Memory / Firestore)。
- 未検証:
  - 実 Google での Drive 認可・Picker・失効・再接続。
  - Drive の画面は実装済みだが、接続後の画面操作と Picker のブラウザ動作は未確認(Picker 用の CSP: apis.google.com / gstatic / docs.google.com のフレームを許可。実際の表示は未検証)。
  - 登録ファイルの検索は名前一致のみ(本文検索は未対応)。
  - 実 Google / Microsoft ログイン、実 ChatGPT / Cursor の MCP 接続(別ホスト構成での認可サーバーの発見を含む)、実 KMS、実 Cloud Run。
  - Core のサービス化・キャッシュ・移行、Control の画面・課金・GA4 利用状況は、設計のみ。
  - `drive.file` のスコープ分類と OAuth 同意画面の確認要否。

## 8. 禁止事項(再掲)
既存資料の無断上書き・削除・外部共有・権限変更、シークレット・認証情報のログや Git への記録、広範な Drive 権限の無承認追加、サービスアカウントキーの新規発行、PAY.JP の実決済・本番 API キーの利用、IAM・DNS・請求の変更、本番データの削除、既存製品の無承認変更。
