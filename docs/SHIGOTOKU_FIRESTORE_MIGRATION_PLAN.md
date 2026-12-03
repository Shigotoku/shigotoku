# SHIGOTOKU_FIRESTORE_MIGRATION_PLAN(DeckIt・Runwith の東京 Firestore 移行)

- 作成: 2026-12-03 / 版: 1.0(設計のみ・未承認)
- **本書は設計である。GCP 設定変更・データ移行・デプロイ・データ削除・DNS 変更・既存ワークフロー変更は実施していない。コードも変更していない。**
- 根拠: `SHIGOTOKU_GCP_DEPENDENCY_REPORT.md`。GCP 側の作業は ChatGPT が担当(`SHIGOTOKU_GCP_REQUEST.md`)。
- 区分: 【確認済】/【未確認】/【提案】

## 1. 方針

| 項目 | 決定案 |
|---|---|
| 方式 | 既存プロジェクト内に**名前付き DB `tokyo`**(`asia-northeast1`、Native モード)を追加し、アプリの接続先を切り替える。`(default)` はロケーション変更不可のため置換せず、**削除もしない**(削除は別承認) |
| 対象 | `shigotoku-deckit-prod` と `shigotoku-runwith-prod` のみ。他 6 製品は変更しない |
| 切替手段 | 環境変数 `FIRESTORE_DATABASE_ID`(未設定時は `(default)` = 現状維持)。**コードを先に入れても挙動は変わらない**ため、コード配備と切替を分離できる |
| Auth / Storage / Hosting | プロジェクト単位のため影響なし(ユーザー ID・ログインは維持) |

## 2. 現状の整理

| 製品 | SDK | 接続箇所 | ルール | インデックス | Functions トリガー | REST |
|---|---|---|---|---|---|---|
| DeckIt | Admin(サーバー)。Web 版は未使用 | `adminDb()` 1 か所 | `firestore.deckit.rules` | 1 本(`deckit_projects`) | なし | なし |
| Runwith | Web(ブラウザ直) | `firebase.ts` 1 か所 | `firestore.runwith.rules` | 定義ファイルなし | なし | なし |

Runwith は**ブラウザから直接 Firestore に書き込む**ため、切替時に**旧版の画面を開いたままのクライアントが `(default)` に書き続ける**問題がある(§5)。

## 3. コード変更案(未適用)

### 3.1 DeckIt(Admin SDK)

`deckit/app/lib/server/firebase-admin.ts`:

```ts
import { getFirestore } from 'firebase-admin/firestore';

const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID?.trim() || '(default)';

export function adminDb() {
  const app = initAdmin();
  return DATABASE_ID === '(default)' ? getFirestore(app) : getFirestore(app, DATABASE_ID);
}
```

- `initAdmin()` は既に `App` を返す(L33 の `getApps()[0]` など)ので戻り値をそのまま使う。
- `isFirebaseAdminConfigured` / ヘルスチェックは変更不要。ただし**ヘルスチェックは DB 接続を検査しない**ため、移行時は読み取り 1 件の確認エンドポイント(または手動)を併用する。
- `deckit/app/lib/firebase/client.ts` の `getFirebaseDb()` は未使用。使うようになるまで変更不要(使う場合は `NEXT_PUBLIC_FIRESTORE_DATABASE_ID` を追加)。

### 3.2 Runwith(Web SDK)

`runwith/app/src/lib/firebase.ts`:

```ts
const DATABASE_ID = import.meta.env.VITE_FIRESTORE_DATABASE_ID || '(default)';
export const db = DATABASE_ID === '(default)' ? getFirestore(app) : getFirestore(app, DATABASE_ID);
```

- `deploy/build.config.mjs` の `projectEnv`(または `build.mjs` が `VITE_*` を渡す箇所)に `VITE_FIRESTORE_DATABASE_ID` を追加。**値の切替 = 再ビルド + 再配備**が必要(Vite はビルド時に埋め込む)。
- `runwith/app/.env.example` に追記。

### 3.3 環境変数一覧(新規)

| 変数 | 対象 | 既定 | 切替後 |
|---|---|---|---|
| `FIRESTORE_DATABASE_ID` | DeckIt(Cloud Run 実行時) | 未設定 = `(default)` | `tokyo` |
| `NEXT_PUBLIC_FIRESTORE_DATABASE_ID` | DeckIt Web(使う場合のみ) | 同上 | `tokyo` |
| `VITE_FIRESTORE_DATABASE_ID` | Runwith(ビルド時) | 同上 | `tokyo` |

`deploy-deckit-cloudrun.mjs` の `envFlags` に `FIRESTORE_DATABASE_ID` を追加(現状は `FIREBASE_PROJECT_ID` のみ)。

### 3.4 `firebase.*.json`

`deploy/firebase.deckit.json` / `firebase.runwith.json` を、移行期間中は**両 DB を明示した配列**にする:

```json
"firestore": [
  { "database": "(default)", "rules": "firestore.deckit.rules", "indexes": "firestore.deckit.indexes.json" },
  { "database": "tokyo",     "rules": "firestore.deckit.rules", "indexes": "firestore.deckit.indexes.json" }
]
```

- Runwith は `indexes` を省略(現状どおり)。
- `deploy:runwith`(`--only hosting,storage,firestore`)・`deploy:everything` は、**移行完了までは `firestore` を `--only firestore:tokyo` のように DB を明示**する。`firestore` を無指定で実行しない(R2)。
- 配列形式での `--only firestore:<databaseId>` の書式は `firebase-tools` 14.x で**実施時に `firebase deploy --help` と公式資料で確認**する【未確認】。

### 3.5 テスト(ローカル)

| 層 | 試験 | 状態 |
|---|---|---|
| SDK の API | 名前付き DB 引数の型存在確認(Admin / Web / `firebase-tools` スキーマ) | **済**(依存関係レポート §3) |
| ユニット | `FIRESTORE_DATABASE_ID` 未設定 → `(default)`、設定 → その ID を渡す(`getFirestore` をモックして呼び出し引数を検証) | 実装時に追加 |
| エミュレータ | 名前付き DB でのルール試験・CRUD(`firebase-tools` の Firestore エミュレータが名前付き DB に対応するか) | 【未確認】実装時に確認。非対応ならルール文法検証 + 実環境の `tokyo` で承認後に確認 |
| E2E | DeckIt の Playwright(`deckit/e2e`)を `FIRESTORE_DATABASE_ID=tokyo` で再実行 | 承認後・`tokyo` 作成後 |

## 4. データ移行方式

**事前調査(ChatGPT 側・読取のみ)**: `(default)` の各コレクションの件数・容量・最終更新、ロケーション、PITR/バックアップ設定。本番利用者の有無。

| 方式 | 内容 | 長所 | 短所 | 推奨 |
|---|---|---|---|---|
| A. マネージド エクスポート / インポート | `gcloud firestore export` → GCS → `gcloud firestore import --database=tokyo`(同一プロジェクト内) | 大量データ向け、メタデータ保持 | GCS バケット作成・権限・ロケーション要件(要確認)、**インポートは同名ドキュメントを上書き** | 件数が多い場合 |
| B. Admin SDK のコピースクリプト | 旧(読取専用)→ 新へ `BulkWriter` で複製。件数・ハッシュで検証 | 追加インフラ不要、**旧に一切書かない**、差分再実行が容易 | 自作スクリプトの品質に依存。Timestamp・サブコレクションの扱いを要試験 | **データが少量〜中量なら推奨** |

- どちらも**旧 `(default)` は読み取りのみ**。移行スクリプトは書込先 DB が `tokyo` 以外なら起動しないガードを入れる。
- 件数が少ない(DeckIt は未稼働の可能性)場合、移行せず新規開始も選択肢。**判断は件数確認後**に責任者が行う。
- 検証: コレクション別件数の一致、サンプルのフィールド比較、`runwith_companies/*/members` 参照整合(ルールが `exists()` で参照する)、Timestamp 型の保持。

### 4.1 インデックス

- DeckIt: `tokyo` に `deckit_projects (organizationId, updatedAt desc)` を**データ投入前に**作成(配備 → ビルド完了を待つ)。
- Runwith: 現状ファイルなし。単一フィールドのみで足りる想定だが、`firestore.ts` L575 周辺のクエリ条件を確認し、複合が必要なら定義ファイルを新設【未確認】。

### 4.2 ルール

- 両ファイルとも汎用 `{database}` パターンのため、**同一ファイルを `tokyo` に配備**できる見込み【確認済(構文)/未確認(実配備)】。
- 切替後に `(default)` 側ルールを閉じる(全拒否)場合は、**ルール変更となるため別承認**。

## 5. 切替(カットオーバー)手順【提案】

### 5.1 DeckIt(サーバー側のため単純)

1. `tokyo` 作成、ルール・インデックス配備(承認後・ChatGPT 担当の GCP 設定を含む)。
2. データ複製(B 方式、`tokyo` へ)。件数検証。
3. コード(§3.1)を反映した新リビジョンを**環境変数未設定のまま**デプロイ(挙動は不変)。ここまでは `(default)` を使用。
4. 短時間の書込停止(メンテナンス表示)→ 差分を再同期 → `FIRESTORE_DATABASE_ID=tokyo` を設定した新リビジョンへトラフィック切替。
5. スモーク試験(ログイン、組織作成、プロジェクト作成・一覧)。問題があれば**直前リビジョンへ戻す**(旧は `(default)` のまま無傷)。

### 5.2 Runwith(クライアント直書きのため注意)

1. 手順 1〜2 は DeckIt と同様。
2. §3.2 のコードを `VITE_FIRESTORE_DATABASE_ID=tokyo` でビルドし、**ステージング用チャンネル(Hosting preview channel)で確認**【未確認: 利用可否と費用は実施時に確認。本番サイトの変更ではないが GCP 側設定扱いのため承認を得る】。
3. 本番切替時、**旧 JS を保持した既存タブが `(default)` に書き続ける**。対策: (a) 切替後 `(default)` を一定期間**読み取り専用ルール**にする(ルール変更のため別承認)、(b) 切替から一定時間後に `(default)` の更新分を `tokyo` へ**差分再同期**、(c) Service Worker の有無・キャッシュ挙動を事前に確認する【未確認】。
4. 切替直後に `tokyo` で新規登録・会社作成・招待・ログインを確認。
5. ロールバック: 前版の Hosting リリースへ戻す(Firebase Hosting のロールバック)。`tokyo` に書かれた差分は `(default)` へ**逆同期が必要**になるため、切替後の書込量が増える前(目安: 当日中)に判断する。

### 5.3 共通のゲート

| ゲート | 条件 |
|---|---|
| G-M0 | ChatGPT の読取確認(ロケーション・件数・バックアップ)が完了し、責任者が移行方式を承認 |
| G-M1 | `tokyo` 作成・ルール/インデックス配備・バックアップ設定完了(ChatGPT) |
| G-M2 | コード変更のローカル試験(ユニット・可能ならエミュレータ)合格 |
| G-M3 | データ複製と検証一致 |
| G-M4 | 切替承認(日時・停止時間・ロールバック基準を明記) |
| G-M5 | 切替後 7〜14 日の観察 → `(default)` の扱い(保持 / 読取専用 / 削除)を**別承認で決定** |

## 6. 誤デプロイ・自動化との関係

| 事項 | 影響 | 扱い |
|---|---|---|
| コミット(`main` push)→ `deploy.yml` | Runwith/DeckIt のコードを `main` に入れても `deploy.yml` は**共有 Web のみ**配備。アプリ・ルールは自動配備されない。ただし `runwith/app` のビルドと cron は走る | 今回はコードを変更していないため無影響。実装時も、コミットの `main` push は他製品へ配備されないことを確認してから行う |
| `deploy:runwith` の `firestore` | `(default)` に配備される | §3.4 のとおり DB を明示。移行中は無指定の `firestore` を使わない |
| `.firebaserc` の `default = shigotoku-prod` | 引数なしの配備で旧に影響 | 依存関係レポート R1。`--project` 必須化を別承認で提案 |
| 既存ワークフロー変更 | **行わない**(本件の範囲外) | 必要なら `docs/proposals` で案のみ提出 |

## 7. リスクと対策

| リスク | 対策 |
|---|---|
| Runwith の旧クライアントによる `(default)` への書込(データ分岐) | §5.2-3。切替時間帯を絞る、差分再同期、(承認後)`(default)` を読取専用化 |
| 名前付き DB で権限不足(Cloud Run SA のロール) | `roles/datastore.user` はプロジェクト内の全 DB に有効と想定されるが**条件付き IAM を使っている場合は DB 単位の条件が必要**【未確認】。依頼書で確認 |
| インデックス未作成による切替直後のクエリ失敗(DeckIt) | データ投入前に配備しビルド完了を確認(§4.1) |
| 件数・容量が想定より大きい | 方式 A に切替。バッチ上限・コスト(読み書き課金)を事前見積もり |
| `tokyo` の課金・クォータ(DB 数の上限)【未確認】 | 依頼書で確認 |
| Runwith の `runwith_users` 等に個人情報 | 移行スクリプトのログに値を出さない(件数・ID のみ)。作業端末の一時ファイルを残さない |
| ロールバック困難 | 切替前に `(default)` のバックアップ(エクスポート)取得(ChatGPT 担当・承認後) |

## 8. 実施順序(承認後)

1. ChatGPT: 読取確認(依頼書 §A)→ 結果を共有。
2. 責任者: 方式(A/B/新規開始)と切替日を承認。
3. ChatGPT: `tokyo` 作成、バックアップ/PITR、IAM 確認、ルール・インデックス配備(依頼書 §B)。
4. Cursor: コード変更(§3)・ユニット試験・移行スクリプト作成。**コードは OS 以外の変更として、`main` への push 手順に従う**(コミット前に他製品への影響がないことを確認)。
5. Cursor / ChatGPT: データ複製・検証・リハーサル(本番切替前に、コピーした DB でスクリプトを予行)。
6. 切替(§5)→ 観察 → `(default)` の扱いを別承認。

## 9. 今回実施しなかったこと

`tokyo` の作成、ルール・インデックスの配備、データ複製、コード変更、環境変数変更、`(default)` の削除・読取専用化、デプロイ、DNS、ワークフロー変更。
