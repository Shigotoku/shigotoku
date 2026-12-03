# DEPLOY_YML_REVIEW(読み取り調査と変更案)

- 調査日: 2026-12-03 / 対象: `.github/workflows/deploy.yml`、`os-ci.yml`、`ci.yml`
- **`.github/` は変更していない。** 以下は変更案で、承認後に適用する。

## 1. 事実(ファイルを読んで確認)

| 項目 | 内容 |
|---|---|
| トリガー | `push`(`main`、ただし `paths-ignore: shigotoku-os/**`)、`workflow_dispatch`、`schedule`(毎日 20:30 UTC = 5:30 JST) |
| 内容 | 既存製品(corporate-site、runwith、buzzit、clipit、deckit、PreDeck、raiseit のうち一部)の依存をインストールし、`runwith/app/scripts/fetch-jgrants.mjs` で補助金データを更新、`npm run deploy:all-with-clipit --prefix deploy` で **BuzzIt + Runwith + ClipIt を Firebase にデプロイ** |
| 認証 | `secrets.FIREBASE_TOKEN`(長期トークン方式) |
| 同時実行 | `concurrency: firebase-deploy`、`cancel-in-progress: true` |
| OS の関与 | `shigotoku-os/` を参照・インストール・ビルド・デプロイするステップは**存在しない** |
| `os-ci.yml` | `shigotoku-os/**` の push / PR で、型チェック・試験・`npm audit --omit=dev --audit-level=high`。デプロイなし、秘密の参照なし |
| `ci.yml` | PR・`main` 以外の push・手動。本番デプロイなし |

## 2. 評価

### OS への影響

- **`main` への push**: `shigotoku-os/**` のみの変更なら `deploy.yml` は起動しない(`paths-ignore` が効く)。OS と他製品を**同じコミットで変更すると起動する**(paths-ignore は「すべての変更ファイルが除外対象のとき」のみ起動を止める)。→ OS の変更は OS だけのコミットにする。
- **`schedule` / `workflow_dispatch`**: 毎日、`main` の最新状態で既存 3 製品をデプロイする。OS は含まれない。**OS の変更が原因でこの再デプロイが壊れる・変わることはない**(OS のファイルを読まないため)。
- 結論: **OS 側に起因する誤デプロイのリスクは確認できなかった。`deploy.yml` を OS のために変更する必要はない。**

### 既存製品側の観察(OS の対象外。参考として報告)

| # | 観察 | 影響 | 備考 |
|---|---|---|---|
| 1 | `schedule` により、`main` の状態が毎朝本番にデプロイされる | 他の担当者が `main` に未完成の変更を入れると、翌朝に本番へ反映され得る | 製品側の運用判断 |
| 2 | `FIREBASE_TOKEN`(長期トークン)依存。設計レビューは過去の期限切れ事故を記載 | 期限切れ・漏えい時の影響が大きい | 既存製品側の改善課題 |
| 3 | `cancel-in-progress: true` | 実行中のデプロイが、新しいトリガーで中断されうる(中途半端なデプロイの可能性) | 製品側で要検討 |
| 4 | `continue-on-error: true` の補助金データ更新 | データ更新が失敗しても気づきにくい | 軽微 |

## 3. 変更案(いずれも承認後。OS のためには不要)

| 案 | 内容 | 目的 | 優先度 |
|---|---|---|---|
| A | **変更しない**(推奨)。OS は `paths-ignore` と運用ルール「OS の変更は OS だけのコミット」で十分 | 他製品への影響ゼロ | — |
| B | `os-ci.yml` に `permissions: contents: read` を明示 | 最小権限の明文化 | 低 |
| C | `deploy.yml` に `permissions: contents: read` を明示、`cancel-in-progress` を `false` に | 誤中断の防止 | 製品側の判断 |
| D | `FIREBASE_TOKEN` を、期限の短い認証(WIF 等)へ | 長期トークンの廃止 | **既存製品側の判断**。OS は WIF を使わない方針(REQ-OPS-001)であり、本件は別問題 |
| E | `deploy.yml` の `schedule` に、直前の `main` のテスト合格を条件にする | 毎朝の未完成コード反映の防止 | 製品側の判断 |

## 4. `os-ci.yml` の扱い(判断)

- **残す。** 理由: デプロイせず秘密も使わない品質ゲートで、REQ-OPS-001 の趣旨(本番へ出す経路を GitHub に持たない)に反しない。認証情報の長期保管・本番操作が生じる WIF・デプロイ用ワークフローとは別物。
- 条件: OS 向けのデプロイ系ワークフローを追加しない。`secrets` を参照しない。承認は責任者(REQ-OPS-004)。
- `npm audit` が高重大度で失敗したときは、本番へ出す前にローカルで確認する(CI の失敗はデプロイを自動で止めない = ローカルデプロイ運用では**人が確認する手順**を `DEPLOYMENT.md` に入れる)。

## 5. 追加で必要な確認(未実施)

- GitHub リポジトリ設定(ブランチ保護、必須チェック、Secrets の閲覧権限)。権限が必要なため未確認。
- Firebase 側の実際のデプロイ権限と `FIREBASE_TOKEN` の発行者・期限。
