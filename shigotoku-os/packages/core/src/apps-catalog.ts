/**
 * シゴトクのアプリのカタログ(OS 画面の「アプリ」)。
 * 方針: OS は「入口」。各アプリの AI 連携(MCP)は当面アプリ側の既存実装をそのまま使い、
 * OS は接続手順・依頼文・状態を 1 か所に集める。将来、OS の認可(1 回のログイン)へ統合する(ADR 候補)。
 * 事実に基づく項目だけ「利用できます」にする。未確認のアプリは「準備中」(動くように見せない)。
 */
export interface CatalogApp {
  id: string;
  name: string;
  tagline: string;
  status: 'available' | 'soon';
  /** AI にできること(アプリ側のツール定義に基づく。準備中は空) */
  aiCan: string[];
  /** 接続の手順(ユーザー向け) */
  steps: string[];
  /** AI に送る依頼文の例(コピーして使う) */
  prompts: string[];
  /** 接続方式の事実(誤解を防ぐ) */
  note?: string;
  /** シゴトクの製品(契約の単位)なら true。OS 内の機能(os-docs)は false */
  product?: boolean;
  /** アプリを開く URL(契約中の人が開く) */
  appUrl?: string;
  /** 紹介ページ(ランディングページ)の URL(未契約の人が開く) */
  lpUrl?: string;
}

/** 製品の URL。corporate-site/src/lib/urls.ts と同じ規則(アプリ = app.<製品>.shigotoku.com、紹介 = shigotoku.com/<製品>/) */
const urlsOf = (id: string) => ({ appUrl: 'https://app.' + id + '.shigotoku.com', lpUrl: 'https://shigotoku.com/' + id + '/' });

export const APP_CATALOG: readonly CatalogApp[] = [
  {
    id: 'buzzit',
    name: 'バジット(BuzzIt)',
    tagline: 'SNS の投稿づくりと予約を、AI に頼める',
    status: 'available',
    product: true,
    ...urlsOf('buzzit'),
    aiCan: ['投稿の下書きを作る(承認・予約はあなたが行う)', 'ネタ帳にネタを追加する', '過去の投稿と似ていないか確認する', '投稿計画・過去の投稿を読んで文脈に合わせる'],
    steps: [
      'バジットを開き、「設定 → 配信キャラ → AI連携」を開きます。',
      '「ChatGPT / Claude(Web)」を選び、表示される MCP サーバー URL をコピーします。',
      'ChatGPT のプラグイン画面(chatgpt.com/plugins)で「カスタム MCP サーバーを追加」を選び、URL を貼って作成します(Plus 以上)。',
      'ChatGPT で新しいチャットを開き、BuzzIt を有効にして、AI連携画面の「AIに送る依頼文」を貼ります。',
      '作られた下書きはバジットのカレンダーで確認し、承認・予約はご自身で行います。接続は「設定 → AI連携」からいつでも解除できます。',
    ],
    prompts: ['X向けに来週分の投稿を3本、下書きで作って', '先週よく読まれた投稿に近いテーマで、重複しない案を5つ出して'],
    note: '接続の認証はバジット側(キー方式)です。ChatGPT で「カスタム MCP サーバーを追加」が出ない場合は Cursor・Claude Code・Gemini CLI の方式を使います。',
  },
  {
    id: 'os-docs',
    name: 'シゴトクOS(資料・成果物)',
    tagline: 'AI が作った資料を、あなたの Google Drive に保存・整理する',
    status: 'available',
    aiCan: ['Drive の資料を検索・読む', 'AI が作った資料を新規保存する(既存の更新・削除はできない)'],
    steps: ['「AI 接続」タブの URL を、Cursor などの MCP 設定に追加します。', '同意画面で「許可する」を押します。', '保存先の Google Drive フォルダを「保存先」タブで登録します。'],
    prompts: ['この議事録を要約して、成果物として保存して', 'Drive から「事業計画」に関する資料を探して要点を教えて'],
    note: 'Cursor からの接続は検証済み。ChatGPT からの接続は未検証です(公開 URL が必要なため)。',
  },
  ...['runwith:RunWith(ランウィズ)', 'clipit:ClipIt', 'deckit:DeckIt', 'predeck:PreDeck', 'shapeit:ShapeIt', 'raiseit:RaiseIt', 'wrapit:WrapIt'].map((s): CatalogApp => {
    const [id, name] = s.split(':') as [string, string];
    return { id, name, tagline: 'AI 連携は準備中です', status: 'soon', product: true, ...urlsOf(id), aiCan: [], steps: [], prompts: [] };
  }),
];