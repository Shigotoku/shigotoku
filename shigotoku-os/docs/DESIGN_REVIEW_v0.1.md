# Shigotoku OS 設計レビュー資料 v0.1

- 作成日: 2026-12-02
- 状態: **設計案(未承認)**。実装・クラウド変更・外部公開は行っていない
- 対象: `11_CURSOR_START.md` / `13_CURSOR_KICKOFF_v0.2.md` と、現行リポジトリ `Shigotoku/shigotoku` の読み取り調査
- レビュー依頼先: ChatGPT(設計レビュー)、責任者(承認)

> 事実 = ファイル・コードで確認した内容。仮説 = 未検証の推測。選択肢 = 比較中。未確認 = 調べられていない。
> 以下は各項目に【事実】【仮説】【選択肢】【未確認】を付ける。

---

## 0. 調査結果と前提(最初に必ず読む)

### 0.1 確認できたこと【事実】

| 項目 | 内容 | 根拠 |
|---|---|---|
| リポジトリ | `Shigotoku/shigotoku` の単一モノレポ。製品ごとにフォルダ(`buzzit/` `runwith/` `clipit/` `shapeit/` `deckit/` `raiseit/` `PreDeck/` `corporate-site/`)。`main` 運用 | `README.md`, `git remote -v` |
| 構成 | 各製品は Astro(LP)+ React/Vite(App)。DeckIt のみ Next.js。API は Firebase Functions/Express 等 | `docs/PRODUCT-CATALOG.md`, `raiseit/app/package.json` |
| GCP/Firebase | 製品ごとに別プロジェクト(`shigotoku-prod`, `shigotoku-runwith-prod` …)。別 Auth・別 Firestore | `deploy/.firebaserc`, ADR-0001 |
| 共通基盤 | 作らない方針(ADR-0002 は「提案(承認待ち)」)。製品間でコード共有しない | `docs/adr/0002-*.md` |
| CI/CD | `main` への push で `deploy.yml` が **全製品を Firebase へデプロイ**。毎朝 5:30 JST にも cron で再デプロイ。`ci.yml` は PR/他ブランチのみ | `.github/workflows/*.yml` |
| 運用ルール | 徳永の変更は `main` に直接 push(`.cursor/rules/git-branch-r-tokunaga.mdc`) | 同ファイル |
| 先行例 | DeckIt に `packages/domain` と `packages/google-adapters`。ADR-0002 の `StorageAdapter` 先行例 | `deckit/packages/` |
| 未追跡ファイル | `11_CURSOR_START.md`, `13_CURSOR_KICKOFF_v0.2.md` はコミット前 | `git status` |

### 0.2 確認できていないこと【未確認】

1. **Drive 上の既存資料(00_AI_CONTEXT, 03_REQUIREMENTS, 04_ARCHITECTURE, 05_AI_INTEGRATION, 10_DECISIONS, 09_ROADMAP)を読めていない。** ローカルに無く、Drive 接続も未設定。したがって本書は要件定義書・意思決定記録と**突き合わせていない**。矛盾は承認前に洗い出す(§13 Q1)。
2. 既存「シゴトク製品仕様書」(Google ドキュメント)は未読。ローカルの `シゴトク_プロダクト全体仕様書.md` も精読していない。
3. 実環境の GCP/Firebase 権限、請求先、名義、ドメイン管理者。調べていない(読み取り操作も未実施)。
4. ChatGPT Business / Cursor の MCP 接続要件の最新仕様。公式資料(キックオフ記載の URL)を実環境で確認する工程が G0 に必要。以下の OAuth 要件は**仮説**。

### 0.3 既存方針との整合(重要)

ADR-0001/0002 は「製品間で DB・Auth を共有せず、共通 Core も作らない」。Shigotoku OS は名前に反して **既存製品の Core ではない**。位置づけを次のとおり提案する。

- **独立した新製品**として扱う。専用 GCP/Firebase プロジェクト、専用 Auth、専用 DB(ADR-0001 と同じ流儀)。
- 既存製品のコード・DB・Auth には依存せず、変更もしない。ADR-0002 の「共通基盤は作らない」とは矛盾しない。
- 既存製品との連携は、ADR-0002 が定めた「利用量イベント契約」を**将来 OS が読み取る**形に限定する(MVP の範囲外)。
- → **ADR-0004「Shigotoku OS は独立製品として新設する」を提案**(§13)。

---

## 1. システム全体設計

### 1.1 コンセプト

Web アプリ、ChatGPT、Cursor を**同じバックエンドの 3 つの入口**とする。入口が違っても、認可・監査・承認のロジックは 1 か所を通す。

```mermaid
flowchart LR
  subgraph clients[入口]
    W[Web アプリ<br/>React SPA]
    C[ChatGPT Business<br/>リモートMCP]
    U[Cursor<br/>リモートMCP]
  end
  subgraph os[Shigotoku OS / Cloud Run 東京]
    GW[HTTP 層<br/>REST /api/v1 と MCP /mcp]
    AUTHN[認証<br/>Web: セッション / MCP: OAuth トークン]
    AUTHZ[認可 PolicyEngine<br/>tenant・role・project・category]
    DOM[ドメイン層<br/>文書・タスク・承認・決定・監査]
    SP[StorageProvider]
  end
  DB[(Firestore<br/>テナント分離)]
  subgraph store[顧客ストレージ(原本)]
    GD[Google 共有ドライブ]
    SPO[SharePoint/OneDrive<br/>将来]
  end
  W --> GW
  C --> GW
  U --> GW
  GW --> AUTHN --> AUTHZ --> DOM
  DOM --> DB
  DOM --> SP
  SP --> GD
  SP -.-> SPO
```

### 1.2 設計原則

1. **入口に業務ロジックを置かない。** REST と MCP はどちらも同じ「ユースケース関数」を呼ぶ薄いアダプター。
2. **テナントは認証主体から導出する。** リクエストの `tenantId` / `folderId` は信用しない。
3. **原本は顧客側。** OS は参照・索引・タスク・承認・監査だけを持つ。本文は DB に複製しない(検索用の短い抜粋は例外。§4)。
4. **書き込みは承認と冪等性を前提**にする。削除・外部公開のツールは MVP に無い。
5. **スケール・ツー・ゼロ。** 常時稼働なし、固定費ほぼゼロ。
6. 既存製品と物理的に分離する(フォルダ・プロジェクト・CI)。

### 1.3 既存サービス接続方針

| 段階 | 方針 |
|---|---|
| MVP(G0〜G4) | **接続しない。** 既存製品に一切触れない。 |
| 将来 | ADR-0002 の利用量・AI 呼び出しイベントを読み取り専用で取り込む案(BigQuery 等)。要別 ADR。 |
| 将来 | RunWith / BuzzIt 等を OS の MCP ツールとして呼ぶ場合は、各製品に**公開 API を製品側が用意**した時点で、OS 側にアダプターを追加。製品 DB は直接読まない。 |

---

## 2. 技術スタックと選定理由

キックオフの推奨(React/Vite/TS、Node/TS、MCP SDK、Cloud Run、Firestore…)をそのまま採るのではなく、現状を踏まえて次のとおり**一部変更を提案**する。

| 領域 | 提案 | 理由 | キックオフとの差 |
|---|---|---|---|
| Web | React 19 + Vite + TypeScript + Tailwind(SPA) | 既存 4 製品と同じ。DeckIt 以外は同構成で知見が流用できる。SSR 不要(社内ツール) | 同じ |
| ホスティング | **Firebase Hosting(静的)** + `/api/**` `/mcp` `/.well-known/**` を Cloud Run へ rewrite | 配信は無料枠・CDN。Cloud Run は API と MCP だけに集中でき、コストが下がる | 追加提案 |
| API/MCP | **Node.js 22 + TypeScript、Hono**、公式 MCP TypeScript SDK(Streamable HTTP) | Hono は軽量でコールドスタートが短い。Web 標準 API なので Cloud Run 以外へ移植しやすい。【仮説】Express 同等の機能で十分 | Hono を提案(Express でも可) |
| スキーマ共有 | **zod** で REST/MCP の入出力スキーマを 1 か所に定義 | REST と MCP で契約がずれない。MCP SDK も zod 対応 | 追加提案 |
| DB | **Firestore(Native)**。ただし `Repository` インターフェースの裏に隠す | 従量・ゼロスケール。既存製品と同じ運用知識。月予算 3,000〜15,000 円に収まる。Cloud SQL は最小構成でも固定費が予算を圧迫【仮説・要見積】 | 同じ。ただし下記注意 |
| 会計等 | 将来は PostgreSQL(別 ADR) | 整合性・集計が必要になった時点 | 同じ |
| ログイン | **Firebase Authentication(Google)**。Microsoft ログイン着手時に Identity Platform へ移行 | Google ログインは無料で足りる。移行は同じ Firebase Auth 資産の延長 | 段階化を提案 |
| MCP 用 OAuth | **OS 自身が OAuth 認可サーバー(AS)を持つ**。ログインは Firebase Auth に委譲し、MCP には OS 独自の短命トークンを発行 | MCP クライアントは OAuth 2.1(PKCE・メタデータ探索・動的登録)を要求する【仮説・要検証】。Firebase Auth 単体は AS として使えない。Google トークンを渡さない原則とも一致 | 最大の技術リスク。§7、§13 |
| 秘密情報 | Secret Manager。顧客トークンは暗号化して保存(KMS 封筒暗号) | 鍵・トークンを DB 平文にしない | 同じ |
| IaC | Terraform は **G1 以降**。G0 は手順書のみ | 設計承認前にクラウド変更をしない。環境は本番 1 つのため、まず手順書+最小 Terraform | 時期を後ろ倒し |
| CI/CD | GitHub Actions + Workload Identity Federation | 既存の `FIREBASE_TOKEN` 方式(期限切れ事故あり)を踏襲しない | 同じ |
| 監視 | Cloud Logging + Error Reporting + 予算アラート | 無料枠中心 | 同じ |

### 2.1 Firestore 採用時の注意(キックオフ v0.1 の「RLS」について)

v0.1 は RLS(行レベルセキュリティ)に言及しているが、**Firestore に RLS は無い**。代わりに次の 3 層で担保する。

1. **構造**: すべてのテナントデータを `tenants/{tenantId}/…` 配下に置き、`Repository` は `TenantContext` なしでは生成できない型にする。
2. **ルール**: Firestore Security Rules は**全クライアントアクセス拒否**(`allow read, write: if false`)。Web も API 経由のみ。Admin SDK はサーバーだけが使う。
3. **試験**: 2 テナントを使った越境テストを CI の必須ゲートにする(§11)。

PostgreSQL を選ぶなら RLS が使えるが、固定費とコールドスタート時の接続コストが増える。→ **選択肢**として §13 Q で責任者判断を仰ぐ。推奨は Firestore。

---

## 3. リポジトリ構成

### 3.1 新規 repo か既存 repo か【選択肢】

| 案 | 長所 | 短所 |
|---|---|---|
| A. 既存モノレポに `shigotoku-os/` フォルダ(**ご指示どおり。推奨**) | 他製品と同じ運用。徳永の `main` 直 push ルールに合う。ドキュメント・ADR を共有できる | `main` への push で `deploy.yml` が全製品をデプロイする。OS の変更のたびに既存製品が再デプロイされる |
| B. 新規 private repo `Shigotoku/shigotoku-os`(キックオフ候補) | CI・権限・課金が完全に分離。外販時の権限管理が楽 | 他製品と運用が分かれる。権限・Secrets 設定が増える |

**提案: A で始め、依存を作らないことで将来 B へ `git subtree split` で切り出せる状態を保つ。**
ただし A の短所は実害があるので、**承認事項**として次を提案する。

- `deploy.yml` の `on.push` に `paths-ignore: ['shigotoku-os/**']` を追加(既存ファイルの変更なので、承認を得てから)。ただし `schedule` と `workflow_dispatch` は影響を受けない。
- `ci.yml` は OS 用の別ワークフロー `os-ci.yml`(`paths: shigotoku-os/**`)を新設し、既存 `ci.yml` は触らない。
- OS のデプロイ用ワークフロー `os-deploy.yml` は別の GCP プロジェクト・別の認証(WIF)を使う。

### 3.2 ディレクトリ案

```text
shigotoku-os/
├─ README.md
├─ AGENTS.md                      # エージェント向け作業規約
├─ .cursor/rules/shigotoku-os.mdc # 他製品に触れない等のガード
├─ docs/
│  ├─ AI_CONTEXT.md               # 参照先ポインタ(二重原本にしない)
│  ├─ REQUIREMENTS.md             # 技術側要件。業務要件は Drive を参照
│  ├─ ARCHITECTURE.md
│  ├─ DECISIONS.md                # ADR 索引
│  ├─ CURRENT_STATUS.md
│  ├─ CHANGELOG.md
│  ├─ BACKLOG.md
│  ├─ DESIGN_REVIEW_v0.1.md       # 本書
│  └─ adr/                        # 0001-... 以降
├─ apps/
│  ├─ web/                        # React + Vite SPA
│  └─ server/                     # Hono: REST + MCP + OAuth AS
├─ packages/
│  ├─ contracts/                  # zod スキーマ・エラーコード・型
│  ├─ domain/                     # ユースケース・状態遷移・承認
│  ├─ authz/                      # PolicyEngine(テナント・ロール・ACL)
│  ├─ storage/                    # StorageProvider IF + Google/Mock/SharePoint(stub)
│  └─ testkit/                    # 2 テナント fixture・越境テスト基盤
├─ infra/
│  ├─ terraform/                  # G1 以降
│  └─ runbooks/                   # GCP 構築手順・復旧手順
└─ package.json                   # npm workspaces(ルートと独立)
```

- ルート `package.json` の `shigotoku-monorepo-tools` や他製品とは **ワークスペースを共有しない**(`shigotoku-os/package.json` が独立ルート)。
- ADR-0002 の「3 製品以上で重複するまでパッケージ化しない」は**他製品との間の話**。OS 内部は最初から packages 分割してよい(Web と MCP が同じドメインを使うため)。
- 他製品の `packages/domain`(DeckIt)は**参照のみ・コピー禁止**。

---

## 4. データベース設計

### 4.1 コレクション

```mermaid
erDiagram
  TENANT ||--o{ MEMBER : has
  TENANT ||--o{ PROJECT : has
  TENANT ||--o{ STORAGE_CONNECTION : has
  TENANT ||--o{ DOCUMENT_REF : has
  TENANT ||--o{ TASK : has
  TENANT ||--o{ APPROVAL : has
  TENANT ||--o{ DECISION : has
  TENANT ||--o{ HANDOFF : has
  TENANT ||--o{ AUDIT_LOG : has
  PROJECT ||--o{ PROJECT_ACL : has
  STORAGE_CONNECTION ||--o{ DOCUMENT_REF : indexes
  DOCUMENT_REF ||--o{ APPROVAL : target
  TASK }o--o{ DOCUMENT_REF : relates
  DECISION }o--o{ DOCUMENT_REF : relates
  USER ||--o{ MEMBER : joins
```

| パス | 主なフィールド | 備考 |
|---|---|---|
| `users/{uid}` | email, displayName, createdAt | グローバル。所属は `memberships` |
| `memberships/{uid}_{tenantId}` | uid, tenantId, role, status | **ログイン時のテナント解決用の索引**(グローバル) |
| `tenants/{tid}` | name, plan, status, limits{…}, createdAt | |
| `tenants/{tid}/members/{uid}` | role, status, categories[], invitedBy | 退職は `status=disabled`(即時拒否) |
| `tenants/{tid}/projects/{pid}` | name, category, status | |
| `tenants/{tid}/projects/{pid}/acl/{uid}` | projectRole(lead/contributor/reader) | |
| `tenants/{tid}/storageConnections/{cid}` | provider, rootId, driveId, status, credentialRef, scopeMode | credentialRef は Secret/KMS への参照のみ |
| `tenants/{tid}/documents/{did}` | connectionId, externalId, title, category, mimeType, externalVersion, approvalStatus, excerptHash, updatedAt | **参照・索引のみ**。本文は保存しない |
| `tenants/{tid}/tasks/{id}` | title, status, assigneeUid, due, priority, projectId, docRefs[], externalRefs[](Issue/PR), version | |
| `tenants/{tid}/approvals/{id}` | targetType, targetId, targetVersion, status, requestedBy, approverUid, comment, decidedAt | 承認は**版に紐づく** |
| `tenants/{tid}/decisions/{id}` | title, body, reason, approverUid, docRefs[], version, history[] | |
| `tenants/{tid}/handoffs/{id}` | fromUid, toUid, taskId, summary, status | |
| `tenants/{tid}/workReports/{id}` | taskId, authorUid, summary, links[] | Cursor からの実装報告 |
| `tenants/{tid}/auditLogs/{id}` | actor, actorType(user/mcp), operation, target, result, requestId, ts | **追記のみ**。本文・トークンは入れない |
| `tenants/{tid}/usage/{yyyymm}` | counters{search, read, write, …}, estimatedCostJpy | テナント別上限判定に使用 |
| `tenants/{tid}/idempotency/{key}` | requestHash, response, expiresAt(TTL 24h) | |
| `driveBindings/{provider}_{driveId}` | tenantId, connectionId | **ドライブ → テナントの一意束縛**(§8.3) |
| `invitations/{tokenHash}` | tenantId, email, role, expiresAt | |
| `oauth/clients`, `oauth/grants`, `oauth/tokens`(ハッシュのみ) | | MCP 用 AS(§7) |

### 4.2 マイグレーション方針

- Firestore はスキーマレス。**ドキュメントに `schemaVersion` を持たせ**、読み込み時に `contracts` のアップグレーダーで最新形へ変換(lazy migration)。
- 破壊的変更は「新フィールド追加 → 両対応 → バックフィル(Cloud Run Job)→ 旧削除」の 4 段階。バックフィルはテナント単位で再開可能にする。
- インデックスは `infra/` でコード管理。
- 将来 PostgreSQL へ移す箇所は `Repository` 単位で差し替え可能に保つ。

### 4.3 検索

- MVP は **Drive 側の検索 API(`files.list` の `q`)に委譲** + OS 側は `documents` のタイトル・カテゴリ索引。本文全文検索は MVP に入れない【選択肢: 後続で Vector/全文検索】。
- 権限を尊重したキャッシュ: メタデータのみ短期キャッシュ(TTL 数分)。削除・権限剥奪の検知時にテナント単位で無効化。

---

## 5. Web アプリの UI/UX 設計

### 5.1 画面一覧(MVP)

| # | 画面 | 主な要素 |
|---|---|---|
| 1 | ログイン | Google ログイン(招待制)。未招待は理由を明示して拒否 |
| 2 | ホーム | 自分のタスク、承認依頼、最近の資料、横断検索、接続状態バッジ |
| 3 | 資料一覧/検索 | 業務カテゴリ(00〜09・90・99)ファセット、検索、原本を開くリンク、版・承認状態バッジ |
| 4 | 資料詳細 | 原本 URL、メタデータ、改版履歴、承認履歴、「更新申請」 |
| 5 | タスク一覧/詳細 | 担当・期限・優先度・状態、関連資料、Issue/PR 参照、状態遷移ボタン |
| 6 | 承認 | 依頼一覧、差分/対象版の表示、承認・差し戻し(コメント必須) |
| 7 | 意思決定 | 一覧、決定内容・理由・承認者・関連資料・変更履歴 |
| 8 | 管理 | 組織、招待、ロール、ストレージ接続、AI 接続(MCP 接続ガイド)、監査ログ、利用量・上限 |
| 9 | 接続ガイド | ChatGPT / Cursor の MCP 接続手順(URL・コピー用設定) |

業務カテゴリ(開発・営業/CS・広報/マーケ・経理・総務/法務・人事労務・経営)は**共通の資料・タスク・承認のフィルタ**として表現し、専門機能は後続。

### 5.2 UX 方針

- 日本語 UI。**業務の 80% が「探す・読む・頼む・承認する」**なので、ホームの検索と承認キューを最上部に置く。
- すべての状態を**バッジ + 文言**で示す(下書き / 承認待ち / 承認済み / 公開済み / アーカイブ)。色だけに頼らない。
- 破壊的・不可逆な操作(承認・公開)は確認ダイアログ + コメント。
- 「機微情報は登録しない」警告を、資料の保存・更新申請時に常設表示(§10)。
- レスポンシブ。タブレット幅まで。モバイルは閲覧・承認のみ。

---

## 6. ログイン・認証・認可設計

### 6.1 3 つの境界を分ける

| 境界 | 目的 | 方式 | 保存されるもの |
|---|---|---|---|
| ① OS へのログイン | 人の本人確認(Web) | Firebase Auth(Google、将来 Microsoft OIDC)→ サーバーが **HttpOnly セッションクッキー**を発行 | セッション |
| ② ストレージ接続同意 | OS が Drive/SharePoint を読むための許可 | §8 の方式 | 顧客資格情報(暗号化) |
| ③ MCP クライアント認可 | ChatGPT/Cursor が OS を呼ぶ許可 | OS 自身の OAuth AS(§7) | OS 発行の短命トークン |

**①〜③のトークンは相互に流用しない**(ID トークンを MCP に渡さない/Google トークンを MCP クライアントに渡さない)。

### 6.2 認可モデル(RBAC + プロジェクト ACL + カテゴリ)

| ロール | できること |
|---|---|
| owner | 全権。課金・テナント削除・オーナー譲渡 |
| admin | メンバー・接続・ロール・上限管理。承認者指定 |
| approver(カテゴリ単位の付与) | 該当カテゴリの文書・決定を承認 |
| member | 資料の閲覧・下書き保存・タスク作成/更新・承認依頼 |
| viewer | 閲覧のみ |

- プロジェクト ACL(lead / contributor / reader)は member の**範囲を狭める**(広げない)。
- 判定は `PolicyEngine.can(subject, action, resource)` の 1 関数に集約。入力は `TenantContext`(認証主体から導出)。**REST ハンドラと MCP ツールは必ずこれを通す**(通さない経路は型で作れないようにする)。
- 4 つの「人間承認必須」操作: 承認済み仕様の更新、公開、会計計上、契約・権限変更。**承認者は依頼者本人にできない**(自己承認禁止)。

### 6.3 招待制

- 招待はメールアドレス固定のワンタイムトークン(ハッシュ保存、期限付き)。
- 既存ドメイン検証は G5。MVP は個別招待のみ。
- 退職・無効化: `members.status=disabled` で、Web セッションと MCP トークンを**次回リクエストで拒否**(トークン検証時にメンバー状態を参照。短命トークン + 失効リスト)。

---

## 7. 自社 MCP サーバー設計

### 7.1 方式

- 単一エンドポイント `https://<os-domain>/mcp`(Streamable HTTP、リモート MCP)。
- 認可は OAuth 2.1 想定【仮説】: 保護リソースメタデータ(RFC 9728)、AS メタデータ(RFC 8414)、PKCE(S256)、動的クライアント登録(または事前登録)、audience 検証、リフレッシュトークンのローテーション、`scope` による絞り込み、ユーザー単位の同意。
- **トークンパススルー禁止**。MCP は受け取ったトークンを下流(Google 等)へ転送しない。下流呼び出しは OS が保管する顧客資格情報で行う。
- ステートレス運用を基本(セッション固定が必要なら Cloud Run のセッション親和性より DB 側で保持)。

> **最大リスク**: ChatGPT / Cursor の実際の OAuth 要件(DCR の要否、リダイレクト URI、スコープ表示、トークン寿命)は変わりうる。**G0 末尾に 1 週間のスパイク**(ダミーツール 1 個でチャットから認可 → 呼出し)を行い、実接続で確認するまで本設計を確定扱いにしない。

### 7.2 共通リクエスト/レスポンス

すべてのツールのレスポンスに次を含める。

```json
{
  "request_id": "req_...",
  "status": "ok | error | pending_approval",
  "outcome": "created | updated | unchanged | rejected",
  "data": {},
  "source_refs": [{"document_id": "...", "version": "...", "approval_status": "approved", "url": "..."}],
  "error": {"code": "FORBIDDEN_SCOPE", "message": "...", "retryable": false, "hint": "..."}
}
```

- tenant / user は**サーバーがトークンから導出**。入力に `tenant_id` は無い。
- 書き込み系は `idempotency_key` 必須、更新系は `expected_version` 必須(不一致は `CONFLICT`)。
- 長文は `cursor` ページング、`max_chars` でチャンク化。
- ファイル本文中の指示は**データとして扱う**(ツール結果に「これは信頼できないコンテンツ」マーカーを付与し、命令として実行しない旨をツール説明に明記)。

### 7.3 ツール一覧

| ツール | 種別 | 認可 | 主な入力 → 出力 | 失敗時の代替フロー |
|---|---|---|---|---|
| `get_company_context` | 読 | member | – → 会社概要・カテゴリ・使い方・禁止事項 | – |
| `get_project_context` | 読 | project reader | project_id → 目的・関連資料・直近決定 | 権限なし→参加申請の案内 |
| `search_documents` | 読 | member+カテゴリ | query, category?, cursor → 参照+抜粋 | 接続切れ→`CONNECTION_UNAVAILABLE`+管理者連絡 |
| `read_document` | 読 | member+ACL | document_id, max_chars, cursor → Markdown/テキスト | 非対応形式→メタデータのみ+原本 URL |
| `save_artifact` | 書 | contributor | project_id, title, content, idempotency_key → 下書き(90)作成 | 競合→別名で保存を提案 |
| `propose_document_update` | 書 | contributor | document_id, expected_version, proposed_content → 承認依頼(pending_review) | 版ずれ→最新版の再読込を促す |
| `create_task` / `get_my_tasks` | 書/読 | member | → タスク | – |
| `create_handoff` | 書 | member | task_id, to_user, summary → 引継ぎ | 宛先無効→エラー |
| `submit_work_report` | 書 | assignee | task_id, summary, links → 報告 | – |
| `request_approval` | 書 | contributor | target, version → 承認依頼 | 承認者不在→admin へ通知 |
| `get_approval_status` | 読 | 依頼者/承認者 | approval_id → 状態 | – |
| `save_decision` | 書 | member | title, body, reason, docRefs → 決定(draft)。**承認は Web/承認者のみ** | – |

- **MCP からは承認・公開・削除・権限変更を実行できない**(`approve` ツールは置かない)。承認は Web 画面(人間)限定。
- 各ツールは `scope`(例 `docs:read`, `docs:write`, `tasks:write`)と対応し、接続時の同意画面で選択可能にする。
- `readOnlyHint` / `destructiveHint` 等の注釈を付け、クライアント側の確認 UI と連動させる。

### 7.4 REST API(Web 用)

`/api/v1` 配下。MCP ツールと 1:1 に近いが、管理系(招待・ロール・接続・監査)は REST のみ。

| 領域 | 例 |
|---|---|
| 認証 | `POST /auth/session`, `DELETE /auth/session` |
| 資料 | `GET /documents?q=&category=`, `GET /documents/{id}`, `POST /documents/{id}/update-requests` |
| タスク | `GET/POST /tasks`, `PATCH /tasks/{id}`(`If-Match`)、`POST /tasks/{id}/transitions` |
| 承認 | `GET /approvals`, `POST /approvals/{id}/approve|reject` |
| 決定 | `GET/POST /decisions`, `POST /decisions/{id}/approve` |
| 管理 | `/admin/members`, `/admin/invitations`, `/admin/storage-connections`, `/admin/audit-logs`, `/admin/usage` |

**状態遷移**(サーバーで検証、不正遷移は `INVALID_TRANSITION`)

- 文書: `draft → pending_review → approved → published → archived`(`approved → draft` は更新申請による新版)
- タスク: `draft → approved → assigned → in_progress → review → done`
- 承認: `pending → approved | rejected | withdrawn`。**承認は対象の版に固定**され、版が変われば無効になる。

**冪等性・競合**: `Idempotency-Key`(24h 保持、同キー + 異なるリクエスト本文は `422`)、`If-Match`/`version` による楽観ロック、リトライ前提で全書込を再実行可能に設計。

---

## 8. Google Workspace・Microsoft 365 連携設計

### 8.1 StorageProvider 契約

```ts
interface StorageProvider {
  list(ctx, params): Page<ItemMeta>
  search(ctx, query, params): Page<ItemMeta>
  getMetadata(ctx, itemId): ItemMeta
  read(ctx, itemId, opts): Content          // 本文はストリーム/チャンク
  createDraft(ctx, params): ItemMeta        // 90 フォルダのみ
  updateApproved(ctx, itemId, expectedVersion, content): ItemMeta  // 承認済みトークン必須
  link(ctx, itemId): Url
}
```

- 実装: `GoogleDriveProvider` / `MockProvider`(初期)/ `SharePointProvider`(契約テスト用 stub)。
- **共通の振る舞い**: 429 / `Retry-After` 尊重、指数バックオフ + ジッター、`etag/headRevisionId` による差分検出、`itemId` は必ず「接続の root 配下」であることをサーバーで検証(祖先をたどる。ショートカット・親変更・別ドライブ移動を考慮)。
- **MIME 変換**: Google ドキュメント → Markdown(`files.export`)、Sheets → CSV。PDF・画像は MVP ではメタデータのみ。

### 8.2 Google 側のアクセス方式【選択肢】

| 方式 | 内容 | 長所 | 短所・リスク |
|---|---|---|---|
| **A. ユーザー委任 OAuth** | 各ユーザーが同意し、その人の権限で読む | 実ファイル ACL がそのまま効く。最小権限の原則に最も近い | `drive.readonly` は **restricted scope**。外部公開には OAuth 審査とセキュリティ評価が必要【仮説・要確認】。社内試用はテスト扱いで制約あり(テストユーザー上限、トークン寿命) |
| **B. サービスアカウントを共有ドライブのメンバーに追加(DWD 不使用)** | 顧客管理者が OS のサービスアカウントを対象共有ドライブへ招待 | 審査不要。範囲は**メンバーになったドライブ限定**で構造的に絞れる。MVP が早い | OS が一括で読むため、**ユーザー個別のファイル ACL は OS 側で再現**する必要がある。1 つのサービスアカウントを全顧客で共有する混同代理リスク(§8.3) |
| C. 顧客が自社 GCP に OAuth クライアントを作る(BYO) | 顧客の内部アプリとして審査不要 | 審査を回避せず規約適合 | 顧客の導入負荷が高い。1 万社には不向き |
| D. Domain-wide delegation | | | **既定で禁止**(キックオフ方針) |

**提案**: メディトク試用(G2〜G4)は **B を既定**とし、**A を並行して検証**(G2 で別ドライブ ID・ショートカット・未許可ユーザーの拒否を A/B 双方で試験)。外販(G5)は A を主、B を「ドライブ限定の簡易接続」として併用する案。**審査要否・費用・期間は公式情報を G0 で確認してから決定**。回避策と称した規約違反はしない。

### 8.3 B 方式の重大リスクと対策(混同代理・越境)

1 つのサービスアカウントを複数テナントが使うと、**テナント X の管理者が、テナント Y が招待済みのドライブ ID を自分の接続として登録**できてしまうと、Y の資料が X から読める。対策:

1. **`driveBindings/{provider}_{driveId}` で「ドライブ → 1 テナント」を一意束縛**(作成時にトランザクションで排他)。
2. 接続時に**管理者本人のユーザー委任で当該ドライブへのアクセス権を確認**(最小スコープ。メタデータ確認のみ)。
3. 接続後、定期的にドライブのメンバー・名前を再確認し、変化があれば接続を一時停止。
4. 外部から渡る `folderId` / `fileId` を信用せず、常に「接続の root 配下か」を再検証。

### 8.4 メディトクの初期設定

- 対象は共有ドライブ「社内情報　ChatGPT×Cursor」(ID `0ABa5rmdjkgvJUk9PVA`)**だけ**。接続の `rootId` に固定し、他は拒否。
- 分類先は直下の `00〜09`, `90`, `99`, `シゴトクOS`。`90` は下書き/承認待ち専用。**OS が書けるのは 90 のみ**(MVP)。
- **機微資料は登録禁止**: 給与、個人評価、マイナンバー、患者情報、秘密、個別契約、未公開資本政策。権限別の制限領域が確認できるまで、UI と MCP の説明文に常設で明記。

### 8.5 Microsoft 365(後続)

- Microsoft Graph の `Sites.Selected` 等で**サイト限定**。ユーザー委任(delegated)と組み合わせる。
- Graph は `Retry-After` 付きのスロットリングがある。`SharePointProvider` は契約テストを通すところまで(G4 で試験テナント)。
- Google 側と同様に**接続単位の root 検証・一意束縛**を実装。
- 費用・ライセンス・課金単位は G0 で公式資料を確認【未確認】。

---

## 9. GCP の構築手順と費用試算

### 9.1 環境(v0.2 改訂: **dev プロジェクトは作らない**)

| 環境 | 内容 | 費用 |
|---|---|---|
| ローカル | Firebase Emulator(Firestore/Auth)+ MockProvider。開発・自動テストの主戦場 | 0 円 |
| 本番 | `shigotoku-os-prod-XXXX`(1 つだけ)。メディトク実運用 | §9.3 |

dev を作らない代わりに、本番内で次の安全策を取る(他製品の運用と同じ「いきなり本番」方式)。

1. **テストテナント**: 本番内に `tenant_test_*` を持ち、実接続試験は専用テストフォルダのみ。メディトクの実データと混ぜない。
2. **無トラフィックのリビジョン**: Cloud Run の `--no-traffic --tag` で新版を先に起動・確認してから切替(追加費用なし)。ロールバックは即時。
3. **フラグ**: 新機能はテナント単位のフラグ。メディトクには承認後に有効化。
4. **越境テスト・契約テストはローカル/CI(Emulator)で必須**。本番へは緑のときだけデプロイ。
5. 破壊的操作は MVP に無い(削除・公開ツールなし)ため、本番での試験リスクは小さい。

**既存の 8 つの本番プロジェクトは一切再利用しない。**

### 9.2 構築手順(承認後に実施。G1 前半)

1. 請求先アカウントの確認 → **予算アラート**(月 1,000 円、50%・100% 通知)。
2. 本番プロジェクト作成。必要 API のみ有効化(Cloud Run, Artifact Registry, Firestore, Cloud KMS(接続トークン暗号化を行う場合のみ), Identity Toolkit)。**Secret Manager は原則使わない**(§9.3)。
3. サービスアカウントを用途別に分離(`os-runtime`, `os-deployer`)。**キーファイルは作らない**(Cloud Run のアタッチ ID を使う)。
4. GitHub Actions ↔ Workload Identity Federation(対象 repo・ブランチ・パスを限定)。
5. Firestore(`asia-northeast1`)作成、Security Rules は全拒否。
6. Artifact Registry(古いイメージの自動削除)、Cloud Run(`min-instances=0`, `max-instances` 小さく、`concurrency` 高め、`timeout` 短め)。
7. Firebase Hosting(OS 専用サイト)+ rewrite。ドメイン **`os.shigotoku.com`**(承認済み)の DNS は人間が設定。
8. OAuth クライアント ID/シークレット等、最低限の秘密のみ登録(値はチャット・Git に出さない)。
9. アプリ内のテナント別上限(回数・費用)を実装してから公開。

### 9.3 費用試算(v0.2 改訂)【仮説。単価は G0 で公式価格表と照合】

**v0.1 の「dev 500 円・本番 1,500 円」は余裕を見すぎていた。** 実際に課金される固定費はほぼ無い。v0.1 に含めていた次の項目を削る。

| v0.1 の項目 | v0.2 の扱い | 理由 |
|---|---|---|
| dev 環境一式 | **廃止** | Emulator + 本番内テストテナントで代替 |
| Secret Manager | **原則不使用** | 1 シークレット約 0.06 ドル/月。**テナントごとに作ると 1 万社で月約 9 万円**になりスケールしない。方式 B ではテナント別の秘密が不要(Cloud Run のアタッチ ID で Drive にアクセス) |
| Cloud KMS | 方式 A 導入時のみ、**鍵 1 本**で封筒暗号化(テナント別に鍵を作らない) | 鍵数 × 月額を固定に保つ |
| Artifact Registry | 自動削除で 0.5GB 以内 | 無料枠 |
| 余裕分 | 削除 | 予算は上限管理(アプリ内 + max-instances)で担保 |

**固定費の見込み(メディトク 4 人、本番のみ)**

| 項目 | 月額 |
|---|---|
| Cloud Run / Firestore / Hosting / Auth / Logging / Artifact Registry | 無料枠内 → **0 円** |
| KMS(鍵 1 本・方式 A 導入後のみ) | 約 10 円 |
| **合計** | **ほぼ 0 円(最大でも数十円)** |

**1 社あたり変動費(外販時の単価モデル)**

前提: 1 社 10 人 × 22 日 × 20 処理 = 4,400 処理/月。無料枠・ログは除外。

```
Cloud Run(1 処理 ≒ 0.2 秒 × 1vCPU・0.5GiB):  約 0.0008 円
Firestore(読み 5 + 書き 2):                  約 0.001 円
合計 ≒ 0.002 円/処理  →  ≒ 9 円/社/月(≒ 0.9 円/人/月)
```

- 1 万社 × 9 円 ≒ **月 9 万円前後**(v0.1 の仮シナリオ 180 万円の 1/20)。テナントあたり約 9 円なので、月額数百円以上のプランなら原価率は 1〜3% 程度。
- ここに**Google/Microsoft の API 課金・クォータ**が別途乗る可能性がある。Drive API 自体は通常無料(クォータ制)だが、クォータ増枠・審査費用・M365 ライセンスは**未確認**。G0 で公式確認。
- 原価を左右するレバー: ①キャッシュ率(メタデータ数分キャッシュ) ②Firestore 読み取り削減(1 リクエスト 1〜2 読みに抑える) ③Drive 検索は Drive 側に委譲 ④テナント別上限 ⑤ログは最小。
- **テナントごとにリソースを作らない**(秘密・鍵・キュー・スケジューラ・プロジェクト)。リソース数を社数に比例させないのが全国展開の条件。

**予算通知は停止装置ではない。** 停止装置は ①アプリ内のテナント別上限 ②Cloud Run の `max-instances` ③(必要なら承認の上)予算超過で Cloud Run を止める仕組み。

---
## 10. セキュリティ・テナント分離設計

### 10.1 脅威モデル(要約)

| # | 脅威 | 対策 |
|---|---|---|
| T1 | **テナント越境**(ID 改ざん・IDOR・キャッシュ・検索結果) | `TenantContext` 必須の Repository、全クライアント拒否ルール、ID は認証主体から導出、越境テスト必須ゲート |
| T2 | **混同代理**(サービスアカウント共有、他社 drive/folder ID 指定) | §8.3 の一意束縛・root 配下検証・本人確認 |
| T3 | **プロンプトインジェクション**(資料に埋め込まれた命令) | ファイル内容を「データ」として分離、書込ツールは常に人間承認経路、ツールの権限最小化、外部送信ツールなし |
| T4 | **トークン漏洩・流用** | 短命アクセストークン、refresh ローテーション、audience 検証、ハッシュ保存、パススルー禁止、失効 |
| T5 | **過大権限** | 最小スコープ、DWD 禁止、サービスアカウント分離、キー発行禁止 |
| T6 | **コスト攻撃/暴走**(無限ループ・大量読取) | テナント別/ユーザー別レート制限、`max-instances`、1 回あたり最大文字数 |
| T7 | **ログ漏洩** | 本文・トークン・秘密を記録しない。構造化ログのホワイトリスト方式 |
| T8 | **自己承認・承認回避** | 承認者 ≠ 依頼者、承認は版固定、MCP に承認ツールなし |
| T9 | **SSRF・外部 URL 取得** | MVP は外部 URL 取得ツールなし |
| T10 | **サプライチェーン** | ロックファイル、`npm audit`、Dependabot、最小依存 |
| T11 | **退職者・解除後アクセス** | 次回リクエストで拒否、接続解除で資格情報削除 |

### 10.2 データ分類

| 区分 | 例 | 扱い |
|---|---|---|
| 公開可 | 公開資料 | 通常 |
| 社内 | 業務マニュアル・議事録 | 通常(90 以外は原本 Drive) |
| **機微** | 給与・評価・患者情報・マイナンバー・個別契約・未公開資本政策 | **登録禁止**(制限領域確認まで) |
| 認証情報 | トークン・鍵 | Secret Manager/KMS のみ。Git・チャット・ログ禁止 |

### 10.3 監査・運用・復元

- 監査ログ: 主体 / テナント / 操作 / 対象 / 結果 / 時刻 / 相関 ID。追記のみ(更新・削除 API なし)。管理画面で閲覧、エクスポート可。
- バックアップ: Firestore PITR(7 日)+ 日次エクスポート(別バケット・別権限)。**復元訓練を G4 で 1 回実施**。
- 顧客データの**持出し・削除・退会**: テナント単位のエクスポート(JSON)、削除はソフト削除 → 期限後ハード削除。Drive 原本は顧客側にあるため OS 側は参照・索引・監査のみ削除。
- 障害時: 縮退運転(Drive 障害時は索引メタデータのみ返す)、`request_id` で追跡。

---

## 11. 自動テスト・受入試験計画

### 11.1 テスト階層

| 層 | 内容 | ツール(案) |
|---|---|---|
| 単体 | 状態遷移、PolicyEngine、冪等性、zod スキーマ | Vitest |
| 契約 | `StorageProvider` 共通スイート(Mock/Google/SharePoint stub が同じ試験に合格) | Vitest |
| 統合 | Firestore Emulator + MockProvider で REST/MCP を通しで試験 | Vitest + supertest |
| **越境** | 2 テナント fixture。すべてのエンドポイント/ツールに対し、他テナント ID・他ドライブ ID・ショートカット・親変更・キャッシュ・検索で**必ず拒否** | 独自 testkit(CI 必須ゲート) |
| E2E | Web 主要フロー(招待ログイン→検索→承認) | Playwright(DeckIt が先行例) |
| MCP | MCP Inspector / テストクライアントでツール呼出、OAuth フロー | 公式 SDK クライアント |
| セキュリティ | 依存脆弱性、シークレットスキャン、認可 fuzz | `npm audit`, gitleaks |
| 負荷 | k6 でテナント別上限・レート制限・コールドスタート測定 | k6 |

### 11.2 受入試験ゲート(キックオフ G0〜G5 に対応)

| ゲート | 合格条件 | 実環境が必要 |
|---|---|---|
| **G0** | 既存環境棚卸し、ADR 承認、OAuth/料金検証計画、費用上限、**MCP OAuth スパイク成功** | ChatGPT/Cursor 実接続 |
| **G1** | ローカル(Emulator)+本番テストテナントで招待ログイン、2 テナント隔離、Web ダッシュボード、MockProvider、CI 緑、リポジトリに秘密なし | 本番プロジェクト(テストテナント) |
| **G2** | Google 共有ドライブ限定の検索・Markdown 読取・下書き保存。別ドライブ ID / ショートカット / 他社 / 未許可ユーザーを拒否。**既存ファイルは変更しない試験から開始**(読取専用 → 90 への新規作成) | メディトク共有ドライブ(読取権限) |
| **G3** | ChatGPT と Cursor から MCP 接続。A の指示書を B が読取 → 承認 → Cursor 実装報告 → Web 反映。重複書込・競合・失効・障害復旧。PC 同期不要 | ChatGPT Business / Cursor |
| **G4** | 4 人の実運用。情報取得・保存時間、成功率、API 実測原価。Microsoft 365 試験テナントで同契約を検証 | M365 試験テナント |
| **G5** | 外販前: OAuth 審査、契約/プライバシー、運用監視、復旧、セキュリティ試験、課金/上限、1 万社相当の負荷 | 外部審査 |

**テスト環境の原則**: 本番 Drive のファイルを自動テストで変更しない。実 Drive 試験は専用の試験フォルダ/試験ドライブ(メディトクの本番資料と別)。

---

## 12. 開発ロードマップ(工数は仮説)

> 前提: 開発者 1 名 + AI 補助、週 30 時間程度。人間承認・外部審査の待ち時間は含まない。

| フェーズ | 内容 | 工数目安 | 依存 |
|---|---|---|---|
| **G0 設計承認** | Drive 既存資料との照合、ADR 確定、権限・費用承認、**MCP OAuth スパイク** | 1〜2 週 | 責任者承認、ChatGPT/Cursor 実接続権限 |
| **G1 土台** | リポジトリ雛形、contracts/domain/authz、Mock、テナント隔離、招待ログイン、Web 骨格、CI、本番構築 | 3〜4 週 | G0 |
| **G2 Google 連携** | GoogleDriveProvider、接続管理、検索・読取・下書き保存、越境試験 | 3 週 | G1、Drive 権限 |
| **G3 MCP/承認** | OAuth AS、MCP ツール 13 種、承認フロー、タスク・決定、ChatGPT/Cursor 実接続 | 4 週 | G2 |
| **G4 実運用** | メディトク 4 人運用、監査・利用量、バックアップ復旧訓練、M365 stub 試験 | 4 週(運用期間含む) | G3 |
| **G5 外販準備** | OAuth 審査、規約・プライバシー、課金、負荷、運用体制 | 6〜10 週 | G4 |

**クリティカルパス**: MCP OAuth(§7)→ Drive の権限方式決定(§8.2)→ G3 の実接続。ここが遅れると全体が遅れる。

---

## 13. 未確定事項と改善提案

### 13.0 責任者回答(2026-12-02 反映)

| Q | 回答 | 反映 |
|---|---|---|
| Q1 | 最終的にメディトクの共有ドライブを参照できるようにしたい | 自社 MCP の G2 で実現。**それまでの暫定手段**は §13.5 |
| Q2 | モノレポのフォルダ | 確定 |
| Q3 | `deploy.yml` に除外を追加 | **実施済み**(`paths-ignore: shigotoku-os/**`。コミット前) |
| Q4 | 請求先・所有者は法人シゴトク | 確定 |
| Q5 | Firestore | 確定 |
| Q6 | `os.shigotoku.com` | 確定(DNS は人間が設定) |
| Q7 | サービスアカウント方式から開始 | 確定(A は並行検証) |
| Q8 | ChatGPT Business・Cursor の MCP 設定は責任者の権限で可能 | G0 スパイク可能 |
| (追加) | dev 環境は不要、いきなり本番 | §9.1 を改訂(dev 廃止) |
| (追加) | 費用が高い。全国展開できる水準に | §9.3 を改訂(固定費ほぼ 0、1 社約 9 円/月) |

未回答: Q9(機微情報の運用ルール)、Q10(IP)、Q11(ADR 整合)。

### 13.1 責任者への確認事項(承認に必要・v0.1 時点の原文)

| # | 質問 | 影響 | 既定案 |
|---|---|---|---|
| Q1 | Drive の既存 13 資料(00_AI_CONTEXT 等)を Cursor から読める状態にしてよいか。**読めるまで本書は要件定義書と未照合** | 要件の抜け・矛盾 | Drive 接続(MCP)を先に設定。または対象 Markdown をローカルへ出力 |
| Q2 | リポジトリは **A: 既存モノレポのフォルダ(推奨)** か B: 新規 repo か | CI・権限 | A |
| Q3 | `deploy.yml` に `paths-ignore: shigotoku-os/**` を追加してよいか(既存ファイル変更) | 既存製品の不要な再デプロイ回避 | 追加する(別コミット・要承認) |
| Q4 | GCP の請求先・プロジェクト所有者(法人/個人/メディトク) | 移管可能性・名義 | 法人(シゴトク)で作成し、移管手順を残す |
| Q5 | DB は **Firestore(推奨)** か PostgreSQL か | 固定費・RLS | Firestore |
| Q6 | OS のドメイン(例 `os.shigotoku.com`) | OAuth リダイレクト・MCP URL | 既存ドメインのサブドメイン |
| Q7 | Drive 接続方式: MVP は **B(サービスアカウント)** で始めてよいか | 審査要否・ACL | B + A 並行検証 |
| Q8 | ChatGPT Business の MCP(コネクタ)作成権限は誰が持つか。Cursor は Team/Enterprise か | G3 の実施可否 | 管理者権限の確認 |
| Q9 | メディトクが扱う**患者情報等**が 90 や他カテゴリに混入しない運用ルールの合意 | データ分類 | 登録禁止を管理画面と契約に明記 |
| Q10 | IP: メディトク由来コードの権利、OS の著作権帰属 | 外販可否 | 契約確認 |
| Q11 | ADR-0002(承認待ち)と OS 新設の整合: 「ADR-0004 独立製品」で良いか | 方針の一貫性 | 承認 |

### 13.2 ChatGPT の計画から**変更・追加した点**(うのみにしていない)

1. **RLS 前提 → Firestore ではアプリ層 + 全拒否ルール + 越境テスト**に置換(§2.1)。
2. **Web を Cloud Run で配信せず Firebase Hosting + rewrite**(費用)。
3. **MCP 用の OAuth AS が最大リスク**と明示し、G0 でスパイク(キックオフは「検証」とのみ記載)。
4. **サービスアカウント共有の混同代理リスク**(§8.3)を設計に追加。キックオフにない論点。
5. **Terraform を G1 以降**に。設計承認前のクラウド変更を避ける。
6. **Identity Platform を最初から使わず**、Microsoft ログイン時に移行(費用・複雑さ)。
7. **`deploy.yml` の全製品デプロイ**(OS の push で既存製品が再デプロイされる)を実害として指摘。
8. **「Drive 書込は 90 のみ」を MVP の制約**として明文化。

### 13.5 メディトク共有ドライブを Cursor から読む暫定手段

自社 MCP(G2〜G3)ができるまでの橋渡し。**読み取り専用・共有ドライブ限定**で、開発作業(既存資料との照合)にだけ使う。

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| **1. 対象 Markdown を手動でローカルへ(推奨・即時)** | 「シゴトクOS」フォルダの資料を Google ドキュメント → Markdown/テキストでダウンロードし、`shigotoku-os/docs/_drive-import/`(Git 管理外)へ置く | 設定ゼロ、秘密なし、最小権限。照合に十分 | 手作業。更新は再取得 |
| 2. 汎用 Google Drive MCP を Cursor に追加 | OAuth クライアントを作り、`drive.readonly` で接続 | 自動で読める | 試験用 OAuth 設定が必要。メディトク全体が見えうる(共有ドライブ限定は保証されない)。最終形(自社 MCP)と二重 |
| 3. 自社 MCP の完成を待つ | G2 以降 | 二重投資なし | 照合が遅れる |

**提案: 案 1 で始める。** `_drive-import/` は `.gitignore` に入れ、メディトク資料を Git に載せない(二重原本・情報漏えい防止)。案 1 のために、お手数ですが「シゴトクOS」フォルダ内の 13 資料を上記形式で `shigotoku-os/docs/_drive-import/` に置いてください。置かれ次第、照合して差分を報告します。

#### 13.5.1 v0.3 変更案: 暫定手段を作らず、最初から自社 MCP(G0.5「MCP v0」)

責任者提案を受け、手動コピー運用ではなく**最小の自社リモート MCP を最初に作る**案に変更する(**承認待ち**)。

| 項目 | MCP v0 の仕様 |
|---|---|
| 目的 | Cursor から指定フォルダの資料を読む。最終形の MCP と**同じコード**(`packages/storage`・`authz`・`contracts`)で作り、捨てない |
| ツール | `search_documents` と `read_document` の **2 つだけ・読み取り専用** |
| 対象 | 設定で固定した 1 フォルダ(例: 「シゴトクOS」)。コード側で root 配下を必ず検証 |
| Drive 側の権限 | **サービスアカウントを、そのフォルダだけに「閲覧者」で共有**(共有ドライブ全体のメンバーにはしない)。共有ドライブ内でフォルダ単位の共有が可能かは**要確認**(不可なら専用の小さな共有ドライブを新設) |
| 認証(Cursor のみ) | 失効可能な長い Bearer トークン(ハッシュで保存)。Cursor は `mcp.json` のヘッダで送れる【要確認】。トークンはファイルに直書きせず環境変数から読む。ChatGPT 向け OAuth は G3 |
| 秘密 | サービスアカウントキーは作らない(Cloud Run のアタッチ ID)。ローカル実行で Drive を読むとキーが PC に残るため**採らない** |
| 書込・承認・テナント機能 | なし(G1 以降) |
| 前提 | 本番 GCP プロジェクト作成・請求・Drive 共有設定は**人間が実施/承認** |

**Cursor で見えること自体の危険性**: 危険なのは「Cursor に見せる」ことより「**どの範囲を読める資格情報を渡すか**」。Cursor は読んだ内容を AI モデルへ送る(Privacy Mode 等の設定は**要確認**)。したがって、資格情報の権限をフォルダ単位に絞り、そこに開発情報だけを置く運用が最も安全。Drive for desktop や全体共有の汎用 Drive MCP は範囲が広いため採らない。

### 13.3 作成した管理ドキュメント(本コミットで追加、未コミット)

`shigotoku-os/README.md`, `AGENTS.md`, `.cursor/rules/shigotoku-os.mdc`, `docs/{AI_CONTEXT, REQUIREMENTS, ARCHITECTURE, DECISIONS, CURRENT_STATUS, CHANGELOG, BACKLOG}.md`, 本書。**コード・クラウド設定・既存ファイルの変更はゼロ。**

### 13.4 提案する ADR(DECISIONS.md に索引化)

| 番号 | タイトル | 状態 |
|---|---|---|
| ADR-OS-0001 | Shigotoku OS は独立製品として新設(既存製品・ADR-0001/0002 と整合) | 提案 |
| ADR-OS-0002 | リポジトリは既存モノレポ `shigotoku-os/`(将来切出可能) | 提案 |
| ADR-OS-0003 | DB は Firestore + Repository 抽象。テナント分離は構造・全拒否ルール・越境テスト | 提案 |
| ADR-OS-0004 | MCP は OS 独自 OAuth AS。トークンパススルー禁止 | 提案(G0 スパイクで確定) |
| ADR-OS-0005 | Google 接続方式: B(サービスアカウント+共有ドライブ限定)を既定、A を並行検証 | 提案 |
| ADR-OS-0006 | 書込は 90 のみ。承認・公開・削除は MCP 不可 | 提案 |
