# MCP v0 セットアップ手順書(承認後に人間が実施)

> 課金・権限・DNS を伴うため、**実行は責任者**。エージェントは実行しない。
> 単価・無料枠・コマンドのオプションは実施時に公式ドキュメントで確認すること。

## 全体像

```
Cursor ──(Bearer)──> https://os.shigotoku.com/mcp
                        │ Firebase Hosting rewrite(無料)
                        ▼
                    Cloud Run(東京, min=0) ──(アタッチ ID)──> Drive API(drive.readonly)
                                                                  └ 「Cursor用」フォルダだけ閲覧者共有
```

秘密は**ほぼ無い**: サービスアカウントキーなし、Secret Manager なし。サーバーにはトークンの**ハッシュ**だけを環境変数で渡す。

## 0. 先に決めること

| 項目 | 決定 |
|---|---|
| 読ませるフォルダ | **「Cursor用」**(共有ドライブ「社内情報 ChatGPT×Cursor」内、またはマイドライブ。§3 参照) |
| 入れる内容 | 開発情報のみ。患者情報・個人情報・機微資料は入れない |

## 1. GCP プロジェクト(法人シゴトク名義)

1. 請求先アカウントを確認し、**予算アラート**(月 1,000 円、50%・100%)を作る。
2. プロジェクト `shigotoku-os-prod-XXXX` を作成(既存 8 つの本番とは別)。
3. API 有効化: `run.googleapis.com`, `drive.googleapis.com`, `artifactregistry.googleapis.com`, `cloudbuild.googleapis.com`(ソースからデプロイする場合)。
4. サービスアカウント `os-runtime`(**キーは作らない**)。付与するロールは無し(Drive へはフォルダ共有で権限を与える)。

## 2. ローカルでトークンを作る

```powershell
cd shigotoku-os
npm run gen-token cursor-tokunaga
```

- 表示される平文トークン(`sgk_...`)は **Windows のユーザー環境変数 `SHIGOTOKU_MCP_TOKEN`** に設定する。Git・チャット・ファイルに書かない。
- `cursor-tokunaga:<64桁ハッシュ>` はサーバーの環境変数に入れる(ハッシュなので漏れても使えない)。
- 失効: 環境変数からそのラベルを外して再デプロイ。ローテーション: 新ラベルを追加 → Cursor を更新 → 旧ラベルを外す。

## 3. Drive 側(読ませる範囲を絞る)

サービスアカウントのメールは `os-runtime@<project-id>.iam.gserviceaccount.com`。

**案 1(推奨): 共有ドライブ内の「Cursor用」フォルダだけに閲覧者として共有**

1. 共有ドライブ「社内情報 ChatGPT×Cursor」に「Cursor用」フォルダを作る。
2. フォルダを右クリック →「共有」→ サービスアカウントのメールを **閲覧者** で追加。
3. 共有ドライブの設定(組織のポリシー)で、**ドライブ外のアカウントとの共有**が拒否される場合がある。拒否されたら案 2。

**案 2: マイドライブに「Cursor用」フォルダを作って共有**(組織が外部共有を許可している場合)

**案 3: 専用の小さな共有ドライブ**を作り、サービスアカウントをメンバー(閲覧者)に追加。

どの案でも、**フォルダ ID**(URL の `folders/` 以降)を控える。

## 4. デプロイ(Cloud Run)

```powershell
cd shigotoku-os
gcloud run deploy shigotoku-os-mcp `
  --project <project-id> --region asia-northeast1 `
  --source . `
  --service-account os-runtime@<project-id>.iam.gserviceaccount.com `
  --min-instances 0 --max-instances 2 --concurrency 80 --timeout 60 `
  --allow-unauthenticated `
  --set-env-vars "STORAGE_PROVIDER=google,DRIVE_ROOT_FOLDER_ID=<フォルダID>,MCP_TOKEN_SHA256=cursor-tokunaga:<ハッシュ>"
```

- `--allow-unauthenticated` は Cloud Run の入口を公開にするだけで、**アプリ側が Bearer を必須**としている(トークンなしは 401。未設定では起動しない)。
- `max-instances 2` で暴走時の費用を抑える。

## 5. ドメイン(os.shigotoku.com)

Cloud Run のドメインマッピングはリージョンの制約があるため、**Firebase Hosting の rewrite**で受ける(無料枠)。

`firebase.json`(OS 専用サイト。**既存の `deploy/` には追加しない**):

```json
{
  "hosting": {
    "site": "<os-site-id>",
    "public": "public",
    "rewrites": [
      { "source": "/mcp", "run": { "serviceId": "shigotoku-os-mcp", "region": "asia-northeast1" } },
      { "source": "/healthz", "run": { "serviceId": "shigotoku-os-mcp", "region": "asia-northeast1" } }
    ]
  }
}
```

DNS は Firebase Hosting の指示(A / TXT レコード)に従い、責任者が設定する。

## 6. Cursor 側

`C:\Users\tokun\.cursor\mcp.json`(トークンは環境変数から読む):

```json
{
  "mcpServers": {
    "shigotoku-os": {
      "url": "https://os.shigotoku.com/mcp",
      "headers": { "Authorization": "Bearer ${env:SHIGOTOKU_MCP_TOKEN}" }
    }
  }
}
```

環境変数の展開形式は Cursor のバージョンで異なる可能性がある【要確認】。展開されない場合は、`mcp.json` を Git 管理外のユーザー領域に置いたまま直書きする(リポジトリには絶対に入れない)。

## 7. 動作確認

1. `https://os.shigotoku.com/healthz` が `{"status":"ok"}`。
2. トークンなしの `POST /mcp` が 401。
3. Cursor のツール一覧に `search_documents` / `read_document` の 2 つだけが出る。
4. 「Cursor用」内の文書が検索・読取できる。
5. **範囲外の確認**: 「Cursor用」の外にある文書の ID を指定して `NOT_FOUND` になる(必ず 1 回は試す)。

## 8. 止め方

- 即時停止: `gcloud run services update shigotoku-os-mcp --max-instances 0` または Drive でサービスアカウントの共有を解除。
- 資料の共有を外すだけで、サーバーは何も読めなくなる。
