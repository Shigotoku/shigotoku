// BuzzIt 使い方ガイドの記事一覧。本文は ./articles/<id>.html。
// 2 種類の記事を 1 つのガイドにまとめる:
//  - journey: サービス全体を順に説明する「はじめてガイド」(前へ/次へで読み進める)
//  - howto:   「〜するには」の目的別記事(カテゴリで探す)
// 他の製品のガイドも同じ型(meta + 記事 HTML)で作れる。

export type GuideKind = 'journey' | 'howto' | 'faq';

export interface GuideArticle {
  id: string;
  kind: GuideKind;
  title: string;
  summary: string;
  /** howto のカテゴリ id */
  category?: string;
  /** 検索用の追加キーワード */
  keywords?: string;
}

export const CATEGORIES = [
  { id: 'make', label: '投稿をつくる', desc: 'ネタを溜めて、投稿文に仕上げる' },
  { id: 'post', label: '予約・投稿する', desc: '日時を決めて予約し、投稿する' },
  { id: 'connect', label: 'AI・SNSとつなぐ', desc: 'ChatGPT・Claude・各SNSの連携' },
  { id: 'grow', label: '集客・分析', desc: 'LINE・導線・数字の確認' },
  { id: 'manage', label: '管理・料金', desc: 'スタッフ・権限・プラン' },
] as const;

export const ARTICLES: GuideArticle[] = [
  // --- はじめてガイド(順に読む) ---
  { id: 'overview', kind: 'journey', title: 'BuzzItとは・何ができるか', summary: 'BuzzItでできること、大切なルール(AIは勝手に投稿しません)' },
  { id: 'start', kind: 'journey', title: 'はじめての使い方', summary: 'ログイン、「はじめに」の設定、準備チェックリストまで', keywords: 'ログイン 登録 初期設定 セットアップ' },
  { id: 'screens', kind: 'journey', title: '画面の見方', summary: 'サイドバーのメニューと、配信キャラの切り替え', keywords: 'サイドバー メニュー' },
  { id: 'daily', kind: 'journey', title: 'おすすめの一日の流れ', summary: '朝5分・業務中・週1回・月1回のやること', keywords: 'ルーティン 毎日' },

  // --- 〜するには(目的別) ---
  { id: 'inbox', kind: 'howto', category: 'make', title: 'ネタを溜めるには', summary: '思いついたことを1行・写真でメモする', keywords: 'メモ スタッフ' },
  { id: 'candidates', kind: 'howto', category: 'make', title: '投稿候補を選んで予約するには', summary: '採用・保留の判断、重複チェック、CSVの取り込み', keywords: '重複 CSV 採用 保留' },
  { id: 'create', kind: 'howto', category: 'make', title: '投稿を作るには', summary: '1つのネタから媒体別の文章を作る。ボイスドラフトも', keywords: 'AI 生成 音声 ボイス' },
  { id: 'bulk', kind: 'howto', category: 'make', title: '30日分・Xシリーズをまとめて作るには', summary: '30日分のネタ計画と、Xの連続投稿キュー', keywords: 'まとめて シリーズ 30日' },
  { id: 'today', kind: 'howto', category: 'post', title: '今日の投稿を投稿するには', summary: 'コピー、画像保存、投稿画面を開く、完了ボタン', keywords: 'コピー 手動 通知 予約' },
  { id: 'sns', kind: 'howto', category: 'post', title: 'SNSごとにカレンダーで管理するには', summary: '媒体別のカレンダー、失敗時の対処、運用ルール', keywords: '失敗 再試行 カレンダー ルール' },
  { id: 'x-scheduling', who: '店長以上(X連携の設定)、予約は全員', kind: 'howto', category: 'post', title: 'Xに予約投稿するには', summary: '場面別(1本だけ/毎週自動/今すぐ/手動)の方法と早見表', keywords: 'X Twitter 予約 自動投稿 API' },
  { id: 'dashboard', kind: 'howto', category: 'post', title: 'ダッシュボードで予定と承認を確認するには', summary: '予定カレンダー、承認待ち、連携の警告', keywords: '承認 警告' },
  { id: 'persona', who: '全員が切り替え、追加は店長以上', kind: 'howto', category: 'connect', title: '配信キャラを切り替える・追加するには', summary: '公式・個人・キャラを1つのログインで使い分ける', keywords: 'キャラ アカウント 切り替え' },
  { id: 'ai', who: '店長以上(設定画面で接続します)', kind: 'howto', category: 'connect', title: 'ChatGPT・ClaudeなどのAIにつなぐには', summary: '接続手順、安全のしくみ、うまくいかないとき', keywords: 'MCP ChatGPT Claude Cursor 連携' },
  { id: 'settings', who: '店長以上', kind: 'howto', category: 'connect', title: 'SNS・LINE・Slackと連携するには', summary: '設定画面のタブ、各SNSの連携方法、投稿方法の考え方', keywords: 'Instagram Meta LINE Slack TikTok YouTube' },
  { id: 'growth', who: '店長以上', kind: 'howto', category: 'grow', title: 'LINEで集客するには', summary: 'LINE CRM、初期セットアップ、SNS→LINE→予約の導線', keywords: 'LINE 友だち 配信 QR 導線' },
  { id: 'analytics', who: '店長以上', kind: 'howto', category: 'grow', title: '分析・売上を確認するには', summary: '週次レポート、投稿ごとの成果', keywords: 'レポート 数字' },
  { id: 'roadmap', kind: 'howto', category: 'grow', title: '成長ロードマップを進めるには', summary: 'ゼロから整えるための順番つきガイド', keywords: '初心者 ステージ' },
  { id: 'roles', who: '店長以上(プラン・請求の変更はオーナーのみ)', kind: 'howto', category: 'manage', title: 'スタッフを招待する・権限を決めるには', summary: 'オーナー・店長・スタッフでできることの違い', keywords: '招待 権限 スタッフ' },
  { id: 'billing', who: 'オーナー(確認は店長以上)', kind: 'howto', category: 'manage', title: '料金・店舗・追加アカウントを確認するには', summary: '店舗単位の料金、追加枠(¥980/月)', keywords: '料金 プラン 請求' },

  // --- よくある質問 ---
  { id: 'faq', kind: 'faq', title: 'よくある質問', summary: 'AIの投稿、キャラ切り替え、投稿失敗、画面が真っ白、スマホ など', keywords: 'トラブル エラー 失敗 真っ白' },
];

export const byId = (id: string) => ARTICLES.find((a) => a.id === id);
export const journey = () => ARTICLES.filter((a) => a.kind === 'journey');
export const howtos = (category?: string) =>
  ARTICLES.filter((a) => a.kind === 'howto' && (!category || a.category === category));
