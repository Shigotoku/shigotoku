# ChatGPT(インフラ担当)への作業指示書: Drive 用 OAuth・Picker の GCP 設定

作成: Cursor 側(開発)/ 日付: 2026-12-05 / 対象プロジェクト: `shigotoku-os-prod`
背景: 開発継続指示 v1.3 §2。実装は完了済み(`docs/adr/ADR-OS-0024.md`)。**この設定が整えば、実 Google での接続確認ができる。**

## 0. 守ること
- 作業は **`shigotoku-os-prod` のみ**。他のプロジェクト・既存製品・DNS・IAM(下記で指示した範囲以外)・請求は変更しない。
- **シークレット(クライアントシークレット、API キーの値)をチャット・Git・ログに貼らない。** Secret Manager に直接入れる。API キーは「制限つき」を前提とし、値は Cloud Run の環境変数にだけ設定する。
- スコープは **`https://www.googleapis.com/auth/drive.file` のみ**。`drive`・`drive.readonly` などの広い権限は追加しない。
- サービスアカウントキー(JSON)は新規発行しない。
- 本番へのデプロイは行わない(環境変数の注入は、デプロイ時に責任者が承認した手順で)。

## 1. API の有効化
```bash
gcloud config set project shigotoku-os-prod
gcloud services enable drive.googleapis.com picker.googleapis.com
```
(Picker API のサービス名は `picker.googleapis.com`。コンソールの表示名が異なる場合は、「Google Picker API」を検索して有効化。)

## 2. Drive 用 OAuth クライアントの作成(コンソール)
Google Auth Platform / 「API とサービス」→「認証情報」→「OAuth クライアント ID を作成」。

| 項目 | 値 |
|---|---|
| アプリケーションの種類 | **ウェブ アプリケーション** |
| 名前 | `shigotoku-os-drive`(**ログイン用クライアントとは別に新規作成**。既存のログイン用クライアントは流用しない) |
| 承認済みのリダイレクト URI | **`https://os.shigotoku.com/drive/oauth/callback`**(この 1 つだけ) |
| 承認済みの JavaScript 生成元 | 不要(空) |

- 作成後に表示されるクライアント ID とシークレットは、次の手順で保管する(**画面のスクリーンショットや値をチャットに貼らない**)。
- ログイン用のリダイレクト URI(`https://os.shigotoku.com/login/google/callback`)とは**混ぜない**。

### 2-1. 同意画面(ブランディングは設定済み)
- 「データ アクセス」(スコープ)に **`.../auth/drive.file` だけ**を追加する。
- `drive.file` は非センシティブ分類のはずだが、**公開ステータス(テスト/本番)と、確認(verification)が必要かどうか**を画面で確認して報告する。
- 公開ステータスが「テスト」の間は、**テストユーザーに `admin@shigotoku.com` と確認に使うメディトクのアカウントを登録**する(リフレッシュトークンの有効期限が 7 日になる点に注意。報告に含める)。

## 3. Secret Manager
```bash
# シークレットの値は対話入力か標準入力で渡す(コマンド履歴・チャットに値を残さない)
gcloud secrets create drive-oauth-client-secret --replication-policy=automatic
# 値の追加(例: 標準入力から)
#   printf '%s' "$VALUE" | gcloud secrets versions add drive-oauth-client-secret --data-file=-
```
- 参照権限: **Cloud Run の実行用サービスアカウントにだけ** `roles/secretmanager.secretAccessor`(このシークレット単位)。
- CSRF の共有鍵 `SHIGOTOKU_CSRF_SECRET`(32 文字以上のランダム値)も、未作成なら同様に Secret Manager に作成(Drive OAuth の state 署名に使うため必須)。

## 4. KMS(未作成の場合)
- 鍵リング・鍵(用途: 対称暗号化)を作成し、鍵名を `projects/shigotoku-os-prod/locations/<リージョン>/keyRings/<リング>/cryptoKeys/<鍵>` の形で報告する。
- Cloud Run の実行用サービスアカウントに、**その鍵だけ**へ `roles/cloudkms.cryptoKeyEncrypterDecrypter`。
- 用途: Drive のリフレッシュトークンの暗号化(`SHIGOTOKU_KMS_KEY_NAME`)。**KMS が無いと Drive OAuth は起動しない設計。**

## 5. Picker 用 API キー
```bash
gcloud services api-keys create \
  --display-name="shigotoku-os-picker" \
  --allowed-referrers="https://os.shigotoku.com/*" \
  --api-target=service=picker.googleapis.com
```
- **制限は必須**: HTTP リファラ(`https://os.shigotoku.com/*`)と、API 制限(Picker API のみ)。無制限のキーを作らない。
- キーの値は **Cloud Run の環境変数 `SHIGOTOKU_DRIVE_PICKER_API_KEY` にだけ**設定する(ブラウザに渡る公開用キーだが、制限が前提)。チャット・Git には貼らない。
- プロジェクト番号(数字)を確認し、`SHIGOTOKU_DRIVE_PICKER_APP_ID` に設定:
```bash
gcloud projects describe shigotoku-os-prod --format='value(projectNumber)'
```

## 6. Cloud Run に設定する環境変数・Secret(まとめ)
| 名前 | 種別 | 値 |
|---|---|---|
| `SHIGOTOKU_BASE_URL` | 環境変数 | `https://os.shigotoku.com` |
| `SHIGOTOKU_MCP_URL` | 環境変数 | `https://mcp.shigotoku.com/mcp` |
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_ID` | 環境変数 | 手順 2 のクライアント ID |
| `SHIGOTOKU_DRIVE_OAUTH_CLIENT_SECRET` | **Secret** | `drive-oauth-client-secret` |
| `SHIGOTOKU_DRIVE_PICKER_API_KEY` | 環境変数 | 手順 5 の制限つきキー |
| `SHIGOTOKU_DRIVE_PICKER_APP_ID` | 環境変数 | プロジェクト番号(数字) |
| `SHIGOTOKU_KMS_KEY_NAME` | 環境変数 | 手順 4 の鍵名 |
| `SHIGOTOKU_CSRF_SECRET` | **Secret** | 32 文字以上 |
| (既存) Google ログイン用 / `SHIGOTOKU_GA_MEASUREMENT_ID` ほか | | 引き継ぎ書の表のとおり |

- 起動時の検査(不備があれば**起動しない**): Drive 用 ID とシークレットは対、Picker のキーと appId は対、appId は数字、Drive OAuth を使うときは KMS と 32 文字以上の CSRF 鍵が必須。起動しないときのエラー文は値を含まないので、ログをそのまま報告してよい。

## 7. 設定後の確認(Cursor 側と一緒に行う)
1. 責任者の承認を得て、テスト用のデプロイ(またはローカルの本番設定起動)を行う。**デプロイは責任者の承認後。**
2. `admin@shigotoku.com` でログイン → 設定ページの「自分の Drive をつなぐ」→ 同意画面に **「Google Drive のうち、このアプリで開いたり作成したりしたファイルの表示と管理」だけ**が出ることを確認(広い権限が出たらスコープ設定の誤り。そこで中止して報告)。
3. 接続後、Drive に「Shigotoku OS」フォルダが作られること、Picker でファイルを選んで登録できること、登録ファイルが OS の画面から読めることを確認。
4. 解除 → Google アカウントの「サードパーティのアクセス」から OS の権限が消えていること、解除後に Drive 操作が拒否されることを確認。
5. Google 側で権限を取り消して、OS が「再接続が必要」と表示することを確認。

## 8. 報告してほしいこと(値は書かない)
- 有効化した API の一覧、作成したクライアント名・リダイレクト URI(**クライアント ID は可、シークレットは不可**)。
- 同意画面: 追加したスコープ(`drive.file` のみであること)、公開ステータス、確認(verification)の要否、登録したテストユーザー。
- Secret Manager のシークレット名とバージョン、参照を許可したサービスアカウント(**権限の付与範囲**)。
- KMS の鍵名と付与した権限。
- API キーの制限内容(リファラ・API 制限)。キーの値は報告しない。
- Cloud Run に設定した環境変数名の一覧(値は書かない)。
- 気づいた不都合(Picker が表示されない、CSP でブロックされる、同意画面の警告など)。Picker は実機未検証のため、CSP の追加が必要な可能性がある。ブラウザのコンソールの CSP エラー文を報告してほしい。

## 9. やってはいけないこと
`drive` / `drive.readonly` などの広い権限の追加、ログイン用クライアントへのリダイレクト URI の追加(Drive 用は別クライアント)、無制限の API キー、サービスアカウントキーの発行、シークレット値のチャット・Git・ログへの記載、承認なしのデプロイ・DNS・IAM(上記以外)・請求の変更、既存製品の変更。
