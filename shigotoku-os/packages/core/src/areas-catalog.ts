/**
 * 仕事の領域(労務・会計・人事 など)。全社員が「領域」から資料と AI への依頼にたどり着けるようにするための入口。
 * - keywords は、保存先フォルダ内の資料を探す語(資料名・本文の検索)。フォルダ構成の規約が決まるまでの暫定。
 * - prompts は、ChatGPT / Cursor(OS に接続済み)へ貼る依頼文のひな形。
 * - sensitive が true の領域は、個人情報・機微情報を含みやすい。フォルダ未設定の間は保存先全体が見える
 *   sensitive の領域は、フォルダを設定すると初期状態で『閲覧を制限』になる(owner/admin と許可したメンバーだけ)。
 */
export interface CatalogArea {
  id: string;
  name: string;
  tagline: string;
  keywords: string[];
  prompts: string[];
  /** この領域の業務。appId があれば、その業務はシゴトクのアプリ(アプリ画面の id)につながる */
  duties: Array<{ name: string; detail: string; appId?: string }>;
  sensitive: boolean;
}

export const AREA_CATALOG: readonly CatalogArea[] = [
  {
    id: 'labor',
    duties: [
      { name: '勤怠管理', detail: '打刻の確認・残業の把握' },
      { name: '給与計算', detail: '給与・賞与の資料' },
      { name: '社会保険・手続き', detail: '入退社・育休などの手続き' },
      { name: '就業規則', detail: '規程の確認と改定' },
    ],
    name: '労務',
    tagline: '勤怠・給与・社会保険・就業規則',
    keywords: ['勤怠', '給与', '就業規則', '社会保険'],
    prompts: [
      '就業規則を読んで、育児休業の手続きを新入社員にもわかるように説明して',
      '雇用契約書のひな形を作って、成果物として保存して(確認と承認は人事・労務担当が行います)',
      '今月の勤怠の集計資料から、残業が多い部署と考えられる原因を整理して',
    ],
    sensitive: true,
  },
  {
    id: 'accounting',
    duties: [
      { name: '経費精算', detail: '申請ルールと精算' },
      { name: '請求・入金', detail: '請求書の発行と確認' },
      { name: '月次・決算', detail: '月次資料と決算の準備' },
    ],
    name: '会計',
    tagline: '経費・請求・月次・決算',
    keywords: ['経費', '請求書', '月次', '決算'],
    prompts: [
      '経費精算の規程を読んで、よくある申請ミスと正しい出し方を1ページにまとめて',
      '先月の月次資料の要点を、経営会議向けに3点でまとめて',
      '請求書の送付手順書を作って、成果物として保存して',
    ],
    sensitive: true,
  },
  {
    id: 'hr',
    duties: [
      { name: '採用', detail: '求人・面接・選考' },
      { name: '評価・育成', detail: '評価制度と研修' },
      { name: '組織', detail: '組織図・配置' },
    ],
    name: '人事',
    tagline: '採用・評価・研修・組織',
    keywords: ['採用', '評価', '研修', '面接'],
    prompts: [
      '採用面接の質問リストを職種別に作って、成果物として保存して',
      '研修資料を読んで、新入社員向けの理解度チェック(10問)を作って',
      '評価制度の説明資料を、社員向けにやさしい言葉で書き直して',
    ],
    sensitive: true,
  },
  {
    id: 'sales',
    duties: [
      { name: '提案・見積', detail: '提案書と見積書' },
      { name: '顧客対応', detail: '議事録とフォロー' },
      { name: 'SNS管理', detail: '投稿づくり・予約・分析(バジット)', appId: 'buzzit' },
    ],
    name: '営業',
    tagline: '提案・見積・顧客対応',
    keywords: ['提案', '見積', '顧客'],
    prompts: [
      '過去の提案書を参考に、新しい取引先向けの提案書の骨子を作って',
      '顧客対応の議事録を要約して、次のアクションを3つ挙げて',
    ],
    sensitive: false,
  },
  {
    id: 'general',
    duties: [
      { name: '規程・稟議', detail: '社内規程と承認の記録' },
      { name: '契約', detail: '契約書の確認と保管' },
    ],
    name: '総務・法務',
    tagline: '規程・契約・稟議',
    keywords: ['規程', '契約', '稟議'],
    prompts: [
      '社内規程の一覧を見て、改定が必要そうなものを根拠付きで挙げて(判断は人が行います)',
      '契約書の内容を読んで、確認すべき点を箇条書きにして(法的判断は専門家に確認します)',
    ],
    sensitive: false,
  },
];
