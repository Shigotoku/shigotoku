# ADR-OS-0024 Google Drive のユーザー単位 OAuth(drive.file + Picker)

- 日付: 2026-12-05
- 状態: 提案(実装はローカルで完了・モックで検証。実 Google での確認は未実施)
- 関連: ADR-OS-0021、開発継続指示 v1.3 §2

## 決定

既存の「サービスアカウントによる共有フォルダ方式」は維持し、**利用者単位の OAuth 方式を追加**する。利用者ごとにどちらの方式を保存先にするかを選べる(`DriveBinding.source`)。

| 項目 | 内容 |
|---|---|
| スコープ | **`https://www.googleapis.com/auth/drive.file` のみ**。広い権限(`drive`、`drive.readonly` など)が付いて返ってきたら、保存せずに失効させて拒否する |
| 触れるファイル | ①このアプリが作ったファイル(置き場フォルダ「Shigotoku OS」を接続時に作成)、②Picker で利用者が選んだファイル。**フォルダを選んでも配下の既存ファイルは見えない前提**(フォルダの登録は受け付けない) |
| 既存ファイル | Picker で**ファイル単位に登録**。登録時に利用者のトークンで実際に開けるか確認し、開けないものは保存しない |
| ログインとの分離 | ログイン用とは**別の OAuth クライアント**・**別のリダイレクト URI**・別のトークン。Drive 接続の解除でログインは切れない |
| トークン | リフレッシュトークンを KeyProvider(本番は Cloud KMS)で暗号化して保存(Firestore `tenants/{tid}/drive_connections/{uid}`)。暗号化の文脈に テナント・利用者・用途 を入れる。アクセストークンは保存せず、メモリで期限内のみ保持 |
| 更新 | リフレッシュトークンで短命のアクセストークンを取得。期限の 60 秒前に更新 |
| 失効 | Google 側で取り消された(`invalid_grant`)ら状態を `needs_reauth` にし、以後 Drive に触れない。利用者に再接続を促す。監査に記録 |
| 解除 | `DELETE /api/drive/connection`: Google 側のトークンを失効 → 保存したトークンを削除 → user_oauth の保存先を外す。ログインは維持 |
| 監査 | `drive_connected` / `drive_connect_failed(reason)` / `drive_disconnected` / `drive_activated` / `drive_files_registered` / `drive_file_unregistered` / `drive_picker_token_issued` / `drive_reauth_required`。トークン・ファイル名・本文は記録しない |
| 認可リクエスト | PKCE(S256)。state は HMAC 署名(利用者 ID・期限 10 分)で、**ログイン中の同じ利用者**のコールバックだけ受け付ける |
| 保存先の切替 | 接続しても、既存の共有フォルダ方式の保存先は**上書きしない**(保存先が未設定のときだけ自動で設定)。切替は `POST /api/drive/activate` の明示操作 |

## 正確なリダイレクト URI・スコープ・設定

- Drive 用リダイレクト URI: **`https://os.shigotoku.com/drive/oauth/callback`**
- ログイン用(別): `https://os.shigotoku.com/login/google/callback`(変更なし)
- スコープ: `https://www.googleapis.com/auth/drive.file` のみ(センシティブ分類ではなく**非センシティブ**。ただし OAuth 同意画面の確認状況は GCP 側で確認する)
- 追加で必要な API: Google Drive API(有効化)、**Google Picker API**(有効化)
- Picker 用: **API キー**(HTTP リファラを `https://os.shigotoku.com/*` に制限、Picker API のみ許可)と、**プロジェクト番号**(appId)
- 環境変数・Secret:

| 名前 | 種別 | 内容 |
|---|---|---|
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_ID` | 環境変数 | Drive 用 OAuth クライアント ID(ログイン用とは別のクライアント) |
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_SECRET` | **Secret** | 同クライアントのシークレット |
| `SHIGOTOKU_DRIVE_PICKER_API_KEY` | 環境変数(制限つきキー) | Picker 用 API キー。未設定なら Picker 無効 |
| `SHIGOTOKU_DRIVE_PICKER_APP_ID` | 環境変数 | プロジェクト番号(数字) |
| (既存・必須化) `SHIGOTOKU_KMS_KEY_NAME` | 環境変数 | Drive OAuth を有効にするとき必須(リフレッシュトークンの暗号化) |
| (既存・必須化) `SHIGOTOKU_CSRF_SECRET` | **Secret** | Drive OAuth を有効にするとき 32 文字以上必須(state の署名鍵の元) |

不備(片方だけ、KMS なし、共有鍵が短い、appId が数字でない など)があれば起動しない。

## API

| メソッド・パス | 内容 |
|---|---|
| `GET /drive/oauth/start` | Google へ遷移(要ログイン) |
| `GET /drive/oauth/callback` | 認可コードの受け取り。完了後 `/app#/drive?connected=1` または `?error=<理由>` へ |
| `GET /api/drive/connection` | 接続状態(トークンは返さない) |
| `POST /api/drive/activate` | この接続を保存先にする |
| `DELETE /api/drive/connection` | Drive 接続の解除 |
| `POST /api/drive/picker-token` | Picker 用の短命アクセストークン(`no-store`)。接続済みの本人にだけ |
| `POST /api/drive/files` / `DELETE /api/drive/files/:id` | Picker で選んだファイルの登録・登録解除 |

書き込み系は `X-Requested-With: shigotoku` が必須(CSRF 対策)。

## 未実装・未検証

- **画面は実装済み(設定・使用量ページの『自分の Drive をつなぐ』)**: 接続・再接続・解除・保存先の切替・Picker・登録ファイルの一覧。ただし、**接続後の画面操作と Picker は実 Google で未確認**(Picker 用の CSP は、Picker を有効にしたときだけ Google の配信元・フレームを許可する設計。実際に表示できるかは未検証)。
- **登録ファイルは MCP・画面の検索(名前)・読取の対象**(`ScopedOptions.extraFileIds`)。**読み取り専用**で、更新は拒否する(既存資料を上書きしない)。フォルダは対象外。検索は登録ファイルの名前一致のみ(本文検索は未対応。最大 100 件まで走査)。領域の非表示設定は引き継ぐ。
- 実 Google での認可・Picker・失効・再接続の確認は未実施(OAuth クライアント・Picker キーの発行後)。
- OAuth 同意画面の公開状況(テスト/本番)と、`drive.file` の確認要否は GCP 側で確認が必要。
- 利用者がアカウント設定から取り消した場合は、次回の更新で検知(即時ではない)。
