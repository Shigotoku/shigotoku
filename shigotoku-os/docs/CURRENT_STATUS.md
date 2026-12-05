# CURRENT_STATUS

最終更新: 2026-12-04(現在の事実のみ。履歴は CHANGELOG.md)

## 現在のフェーズ
Phase 0〜4 のローカル実装と、実 Drive・実 Cursor(MCP・CLI)での検証が完了。**未実施: 実 ChatGPT からの接続、Google ログイン、Firestore/KMS の実環境、一般ユーザー向け画面、本番デプロイ。**

## 実機で確認済み(実環境)
| 項目 | 内容 |
|---|---|
| 実 Drive | 検証用共有ドライブで live:drive 18 / live:mcp 10 / live:bridge 10 すべて PASS(admin@shigotoku.com の ADC + drive-test-runtime の impersonation。検証専用) |
| 実 Cursor → MCP | OAuth 2.1(PKCE・同意画面)で接続し、ツールの全項目 PASS(MCP_REAL_CONNECTION_REPORT §6)。**検証サーバーは PORT=8788**(8787 は Cursor の OAuth 戻りと衝突する)。検証後に停止し mcp.json のエントリは削除済み |
| 実 **Grok Build CLI**(`grok` 2.0.9, Windows) | 取得→変更→自己テスト→コミット、重複防止、STOP、requeue、タイムアウト、**実 Drive 保存 + 修正依頼 3 往復(上限で FAILED)**を確認(`npm run live:bridge:cli`) |
| 実 **Cursor CLI**(`cursor-agent`) | **未検証**(未導入)。Grok の結果を Cursor の結果として扱わない |
| AI Bridge の構造 | 実行エンジンはアダプター方式(cursor-cli / grok-cli / mock)。ジョブごとに基点コミット固定 + 独立 worktree。auto-approve は `isolation: verification` かつ remote なしのみ。`unattendedApproved: false` の間は常時運転不可。OS レベルの隔離(ネットワーク・コマンド・ファイル)は未実装 |
| 一般ユーザー向け画面(`/app`) | ローカル実装済み(ダッシュボード・保存先・AI 接続と解除・成果物と承認)。メンバー管理(権限変更・削除と AI 接続の失効)、使用量(6 か月)、監査ログ(直近 200 件。インスタンスのメモリ上)も実装。ファイル検索・プレビュー(許可フォルダ内のみ。他テナントは 404)も実装。試験は `os-app.test.ts`(Mock Drive)。実ブラウザでの目視確認と Google ログインは未 |

## 模擬(SDK・Mock・エミュレータ)での確認のみ
- MCP の模擬クライアント(MCP SDK)による試験: 失効・リフレッシュ回転と再利用検知・テナント越境・不正 ID・プロンプトインジェクション・レート制限・監査ログに秘密が入らないこと・サーバー再起動後の継続。
- Firestore エミュレータ(Java 21 が必要。`firebase emulators:exec --only firestore --project demo-shigotoku-os "npx vitest run"`): 130 件合格。テナント分離、並行加算、冪等性、OAuth 状態の永続化と原子的な 1 回限り利用。
- 通常実行(エミュレータなし): 141 合格 / 8 スキップ(エミュレータ付きは 149)。
- AI Bridge のジョブキューはローカルファイル(FsJobStore)。Firestore のリースは未実装。

## 未実施
- 実 ChatGPT からの接続(外部 HTTPS の公開が必要。承認前は実施しない)。
- Google ログイン(本番)。現在は dev login のみで、`NODE_ENV` / `SHIGOTOKU_ENV` が production だと起動時に拒否される。
- Firestore・KMS・Secret Manager の実環境、Cloud Run、DNS、本番デプロイ。
- 監査ログ表示の永続化(本番は Cloud Logging / Firestore)。
- 実 CLI 経由の Drive 保存、WSL での CLI、最大試行 3 回の実 CLI 通し、契約上の無人実行・費用上限の確認(人が確認)。

## GCP の状況
プロジェクト数上限の緩和待ち(請求先アカウント)。`shigotoku-os-prod` の本番リソースは未作成。詳細と依頼は GCP_REMAINING_REQUEST.md、デプロイ手順は DEPLOYMENT.md。

## 既知の本番前課題
0. **領域ごとの閲覧制限は OS 側で実装済み・Drive 側は未対応**: 領域にフォルダを結び付け、許可メンバーだけに絞れる(画面・検索・MCP すべて。ストレージ層で非表示)。ただし制限は OS 経由の経路だけ。Drive を直接開く人(フォルダの共有設定)は OS では止められないため、機微な領域のフォルダは Drive 側でも共有を絞る運用が必要。複数の親を持つファイルが、見える親経由で検索に出る余地あり(読取は拒否)。部署・グループ単位の許可も実装済み(下記)。
1. Firestore の TTL ポリシー(`oauth_*` の `expireAt`)の設定。
2. 機密クライアントの `client_secret` の保存時暗号化。
3. drive.file + Picker で企業共有が成立するか(REQ-DRV-010)の検証。
4. Bridge ジョブキューの Firestore 化。

## アプリ・コネクタ(ADR-OS-0021 スパイク)
OS 側は実装・試験済み(アプリ宛てトークン + `/oauth/introspect`)。バジット本体は未変更(uid・キャラの対応づけ等の設計が必要。ADR 追記を参照)。バジットの既存キー方式は残す。必須受入試験(資料 A→B→レビュー、越境・解除後の拒否)は模擬クライアントで合格。実クライアントは GCP 整備後。

## 画面の構成(2026-12-04 刷新)
全社員が 1 か所から情報にたどり着ける入口。サイドバー: ホーム / 領域(労務・会計・人事・営業・総務・法務)/ ファイル・成果物・アプリ・チーム / 準備中(タスク・カレンダー・プロジェクト・ナレッジ・自動化)/ AI 接続・設定。ホームは『今日の仕事』(承認待ち・今週の成果物・接続中の AI・今月の AI 操作)、はじめかた、今日やること(承認待ち)、AI アシスタント、領域とアプリの入口。領域ページは『AI への依頼文(コピー)』と『この領域の資料(キーワード検索)』。配色はコーポレートサイトの青×白。領域の資料は暫定のキーワード検索で、フォルダ規約の確定後に置き換える。

## 領域・タスク・カレンダー(2026-12-04)
- 領域(労務・会計・人事・営業・総務法務)に『仕事』(勤怠管理・SNS管理 など)を持たせ、営業のSNS管理はバジットのアプリ画面へつなぐ。他の仕事は AI への依頼文をコピーできる。
- 領域の公開設定(owner/admin): フォルダ ID(保存先の中)・閲覧制限・許可メンバー。機微な領域(労務・会計・人事)は未設定でも既定が『制限』。制限された領域のタスク・予定も本人以外に見えない。owner/admin は常に閲覧可。
- タスク: 担当・期限・領域つき。自分が担当/作成のものだけ見える(管理者は全員分を表示可)。ホームの『今日やること』に期限切れ・今日のタスクと今日の予定が出る。
- カレンダー: 月表示。全社の予定は全員、『自分だけ』は作成者のみ。期限のタスクも日付に出る。予定の編集・繰り返し・外部カレンダー連携・通知は未実装。
- タスク・予定の MCP ツール(AI が作る)は未実装(次の候補。AI 経由は監査・承認の設計が先)。

## 契約・アカウント・権限(2026-12-04)
- **アプリの契約**: テナント(会社)の `contractedApps`(例: buzzit, clipit)と `seatLimit`(アカウント数の上限)で管理する。契約はシゴトク側が決めるため、顧客の画面・API には変更手段がない。現状は Firestore の tenants ドキュメントを運営者が直接設定する(運営者用の管理画面と、請求・契約システムとの連携は未実装)。
- **画面の出し分け**: アプリは 8 製品(RunWith・BuzzIt・ClipIt・ShapeIt・DeckIt・PreDeck・WrapIt・RaiseIt)。契約中で権限あり → アプリ(`https://app.<製品>.shigotoku.com`)を新しいタブで開く / 未契約 → 紹介ページ(`https://shigotoku.com/<製品>/`) / 契約中だが権限なし → 開き先なし。URL は corporate-site の `urls.ts` と同じ規則で、サーバーが決めて返す(権限のないアプリの URL は返さない)。
- **アカウントの発行(owner/admin)**: メールアドレス・ロール・開けるアプリ・見られる領域を指定して発行。メールの重複(他社含む)・席数上限・未契約アプリの権限付与・不正な領域を拒否。admin が発行・変更できるのはメンバーまで(owner・他の admin の変更は owner のみ)。削除すると AI の接続も失効。
- **アカウントごとの権限**: ロール(owner/admin/member)・開けるアプリ(未設定 = 契約中のすべて)・見られる領域(制限中の領域の許可)。
- **限界(重要)**: ①発行したアカウントでログインする仕組み(Google ログイン)は未実装(GCP 整備後)。いまはメールアドレスを登録するだけで、招待メールは送らない。②『開けるアプリ』は OS 画面の表示・開き先の制御で、アプリ側(Buzzit など)の実際の権限・ログインは別。アプリ側で同じ権限を強制するには、ADR-OS-0021 のコネクタ(OS 発行トークンの検証)で各アプリを OS に接続する必要がある(Buzzit 側の変更は承認が必要)。③部署・グループ単位の許可は実装済み(領域の閲覧のみ。『開けるアプリ』は未対応)。
- **AI からのタスク・予定**: MCP に `list_my_tasks` / `create_task` / `create_event` を追加。AI ができるのは本人のタスクの一覧・作成と、自分だけの予定の作成まで。他人への割り当て・全社予定・完了・削除はできない。同じ idempotency_key は重複しない。

## GA4 の計測(実装済み・本番公開後に検証)
- 測定 ID は環境変数 `SHIGOTOKU_GA_MEASUREMENT_ID`(コードに書かない)。`NODE_ENV` または `SHIGOTOKU_ENV` が production のときだけ有効(`analytics.ts` の `analyticsFromEnv`)。localhost・開発では無効。本番のエントリで `createOsApp({ analytics: analyticsFromEnv() })` を渡す。
- 計測するのは OS 画面(`/app`)だけ。MCP・REST API・OAuth 同意画面には計測コードを含めない。未設定のときは計測コードも Google への CSP 許可も出さない。
- 画面の種類(home / area / files など)だけを `page_view` で送る。URL のクエリ・ハッシュ・個別 ID・メール・ユーザー名・ファイル名・資料の内容・AI への指示・認証情報は送らない。`send_page_view:false` で自動送信を止め、同じ画面が続くときは送らない(SPA の重複防止)。広告・Google シグナルは無効。
- 同意: 初回に許可/許可しないのバナーを出し、許可した場合だけ Google のタグを読み込む。設定画面で変更できる。同意の文面・プライバシーポリシーへの追記は運営側の確認が必要。
- Google タグは直接埋め込み(GTM は使わない = 二重実装なし)。拡張計測は GA4 側で無効のまま。
- 未実施: 本番公開後の DebugView・リアルタイムでの確認、Shigotoku Control への OS の追加(GA4 プロパティ ID の共有待ち)。

## 製品方針(アプリ × AI)
シゴトクOS は「シゴトクのアプリを簡単に使い始め、AI に簡単につなげる入口」。画面の最初のタブは「アプリ」で、アプリごとに『AI にできること』『つなぎ方』『AI に送る依頼文』を示す。**当面は各アプリの既存の AI 連携(例: バジットの MCP = キー方式)の手順を 1 か所に集めるだけ**で、OS の 1 回の認可で複数アプリに接続する統合は未実装(次の設計課題: アプリ側 MCP をどう OS の認可・監査・テナントに載せるか)。カタログで『利用できます』にしているのはバジットと OS 資料のみ(事実に基づく)。他アプリは『準備中』。

## 次のアクション
1. 責任者: GCP 上限緩和の確認、本書「未実施」の承認判断(ChatGPT 接続用の公開手段、契約確認)。
2. 開発: ADR-OS-0021(アプリ・コネクタ)の承認後、バジットでスパイク。Google ログイン実装(本番手前まで)。GCP 側の整備は ChatGPT 側で並行して進める。

## ログイン・SSO・スマホ(2026-12-04)
- **実装済み(模擬 IdP でテスト済み)**: Google / Microsoft の OIDC ログイン(コード+PKCE+state+nonce、`email_verified`・`hd`・Microsoft は `tid` 固定で nOAuth 対策)、発行済みアカウントのみ、サーバー側セッション、全端末ログアウト。OS を IdP とする SSO(`/sso/authorize`・`/sso/token`、コード 60 秒・1 回限り)。スマホ制限(許可/制限/ブロック。標準は制限)。設定画面にセキュリティ欄。
- **バジット側 SSO**: `buzzit/api/src/routes/shigotokuSso.ts` と `/sso/complete` 画面。`SHIGOTOKU_SSO_*` が揃うまで 404。OS への通信は `effectFetch`(`shigotoku.sso.token`、`BUZZIT_EXTERNAL_READ_ENABLED` が必要)。
- **UI**: ランウィズの配色(サイドバーは黒、選択はオレンジ)。背景は従来のまま。
- **未実施・制約**: 実際の Google / Microsoft 接続には GCP 側のクライアント ID とシークレット(環境変数。Git に入れない)が必要。UA による端末判定は偽装可能で、iPadOS Safari は検出できない。バジット側はメール連携の安全のため OS の `email_verified` が必須(Microsoft のみの会社は `verifiedDomains` の登録が必要)。テナントの `allowedDomains`・`microsoftTenantId`・`verifiedDomains`・SSO アプリのシークレットは運営管理(管理画面は未実装)。他 7 アプリの SSO は未着手。本番デプロイ・GCP 変更は未実施。
- **監査ログの永続化(2026-12-05)**: テナントごとに `tenants/{tid}/audit` へ追記(Firestore)。保持期間は 400 日。**Firestore の TTL ポリシー(`audit` コレクショングループの `expireAt`)は GCP 側で設定が必要**(oauth_* も同様)。画面の監査ログは保存分を表示する。

- **運営用の契約管理(2026-12-05)**: `/operator`(運営者ごとのトークンで認証。`SHIGOTOKU_OPERATOR_TOKENS` を設定したときだけ存在。入れるのは `shigotoku.com` のメールのみで、既定は `admin@shigotoku.com` だけ。変更の監査記録に運営者のメールが残る)。会社の登録・更新(契約アプリ・席数・許可ドメイン・Microsoft テナント ID・確認済みドメイン・スマホの扱い・状態)と、最初のオーナーの発行ができる。変更は監査ログに残る。トークンは SHA-256 のみ保持し、失敗が続くと一時的に拒否する。顧客向け API からは到達できない。開発用トークンは `dev-operator`(dev-os のみ)。公開範囲は、本番では IP 制限や Cloud IAP などで運営者だけに絞ることを推奨。

- **グループ(部署・チーム)単位の権限(2026-12-05)**: 階層なし・1 人が複数に所属。領域の閲覧許可を、人ごとに加えてグループ単位でも設定できる(画面・検索・AI で共通)。管理はオーナー・管理者のみ(チーム 画面、`/api/groups`)。グループを消すと領域の許可からも外れる。Firestore は `tenants/{tid}/groups`。アプリの開閉(開けるアプリ)はグループ単位にはまだ対応していない。

- **Core / Control(2026-12-05)**: 共通基盤を packages/core に切り出し済み(段階1。契約・席数・権限の判定関数を含む)。別サービス化は未着手。Control の要件・料金の決定は CONTROL_REQUIREMENTS.md、設計は dr/ADR-OS-0023.md。
- **Drive ユーザー OAuth(2026-12-05・v1.3 優先1)**: `drive.file` のみ。ログイン用とは別クライアント・別リダイレクト URI(`https://os.shigotoku.com/drive/oauth/callback`)。リフレッシュトークンは KMS で暗号化、失効検知、Drive 接続だけの解除、Picker 用の短命トークン、ファイル単位の登録、監査。サーバー側・画面(設定ページ)・登録ファイルの読取/検索(読み取り専用)まで実装し、モックで検証。**実 Google での接続・Picker の確認は未**。ADR-OS-0024。
- **MCP の別ホスト公開(2026-12-05)**: `SHIGOTOKU_MCP_URL`(例 `https://mcp.shigotoku.com/mcp`)を追加。未設定は `<BASE_URL>/mcp`。実クライアントでの認可サーバー発見は未検証。
- **Core 独立・Control 分離の設計(2026-12-05)**: ADR-OS-0025(キャッシュ 5 分 / Core 停止時の猶予 15 分・読み取りのみ、失効は version + Pub/Sub、移行手順)、ADR-OS-0026(IAP による運営者認証、PAY.JP はモックまで)。実装は未着手。ChatGPT への報告は `infrastructure/CHATGPT_REPORT_v1.3_2026-12-05.md`。
