import { BookOpen, CheckCircle2, Circle, FileCheck2, FolderArchive, Landmark, ListChecks, Repeat, Send, UserCheck } from "lucide-react";
import { yen } from "../lib/dates";
import { DEFAULT_FILING, type AuthorityRow, type FilingProgress, type PayStatus } from "../lib/types";
import { Advice, Card, NumField, Row, type Ctx } from "./ui";

const AUTH_LABEL: Record<AuthorityRow["id"], string> = {
  nat: "国税（法人税・地方法人税）／e-Tax",
  pref: "都道府県（事業税・県民税）／eLTAX",
  city: "市町村（法人市民税）／eLTAX",
};
const PAY_FLOW: { id: PayStatus; label: string }[] = [
  { id: "none", label: "未作成" },
  { id: "issued", label: "納付情報発行済" },
  { id: "paying", label: "支払手続中" },
  { id: "paid", label: "納付済" },
];

const BANK_CHECKS = [
  { id: "bank_acc", label: "出金口座が会社の口座である" },
  { id: "bank_amt", label: "払込金額が申告額（本税）と一致している" },
  { id: "bank_dst", label: "払込先が正しい（地方税は「地方税共同機構」）" },
];

const EVIDENCE = [
  { id: "ev_etax", label: "e-Tax 受信通知（受付結果）" },
  { id: "ev_eltax", label: "eLTAX 受付通知" },
  { id: "ev_no", label: "eLTAX 受付番号の控え" },
  { id: "ev_bank", label: "銀行の払込受付完了画面／メール（払込の証拠）" },
  { id: "ev_pdf", label: "申告書・決算書・添付資料のPDF" },
];

const CARRY = [
  "資本金・資本金等の額",
  "税務上の繰越欠損金（会計上の赤字とは別管理）",
  "固定資産・減価償却の残高",
  "売掛金・未払金の残高",
  "役員借入金・立替金",
  "源泉所得税の還付予定",
  "freeeの年度締め（申告・納税のあと）",
];

const FOLDERS = ["01_決算書", "02_法人税申告", "03_地方税申告", "04_内訳書", "05_添付資料", "06_受付通知", "07_納税証跡"];

const AUTO = [
  "必要な別表の判定（赤字なら別表七（一））", "地方税の均等割計算と事業所の存在月数", "資本金の転記（設立初年度）",
  "会計利益と税務所得の差異チェック", "源泉所得税の還付候補の検出", "税額調整（税額を会計へ反映）と決算書の再連携",
  "適用額明細書・内訳書の残高", "電子申告の対象書類一覧", "受付結果の保存・納税期限の管理",
];
const HUMAN = [
  "株主・親族関係、同族会社の判定", "雑収入など10万円以上の取引の内容（「その他」は不可）", "相手先名称が不明な取引",
  "税務上の特殊な加算・減算、特例の適用可否", "電子署名・最終送信", "納税の実行",
];

export default function FilingTab({ ctx }: { ctx: Ctx }) {
  const { term, patchTerm, tax, daysLeft } = ctx;
  const fp: FilingProgress = term.filingProg ?? DEFAULT_FILING;
  const set = (p: Partial<FilingProgress>) => patchTerm({ filingProg: { ...fp, ...p } });
  const auth = (id: AuthorityRow["id"]) => fp.authorities.find((a) => a.id === id) ?? DEFAULT_FILING.authorities.find((a) => a.id === id)!;
  const patchAuth = (id: AuthorityRow["id"], p: Partial<AuthorityRow>) =>
    set({ authorities: DEFAULT_FILING.authorities.map((d) => (d.id === id ? { ...auth(id), ...p } : auth(d.id))) });
  const chk = (id: string) => !!fp.checks[id];
  const toggleChk = (id: string) => set({ checks: { ...fp.checks, [id]: !fp.checks[id] } });

  /* 決算完了判定 */
  const allFiled = fp.authorities.every((a) => a.filed);
  const allPaid = fp.authorities.every((a) => a.amount === 0 || a.pay === "paid");
  const amountsKnown = fp.authorities.some((a) => a.amount > 0) || tax.total === 0;
  const evidenceDone = EVIDENCE.every((e) => chk(e.id));
  const judge = [
    { label: "国税・地方税（県・市）をすべて申告済み", ok: allFiled },
    { label: "納付対象の税額を確認済み", ok: amountsKnown },
    { label: "納付額のある税金をすべて実際に支払済み", ok: allPaid },
    { label: "受付通知・納付証跡を保存済み", ok: evidenceDone },
  ];
  const complete = judge.every((j) => j.ok);

  const payTotal = fp.authorities.reduce((s, a) => s + a.amount, 0);
  const cashOut = payTotal - fp.refund;

  const Check = ({ id, label }: { id: string; label: string }) => (
    <button onClick={() => toggleChk(id)} className="flex w-full items-start gap-2 text-left">
      {chk(id) ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" />}
      <span className={`text-xs ${chk(id) ? "text-slate-400 line-through" : "text-slate-800"}`}>{label}</span>
    </button>
  );

  return (
    <div className="space-y-6">
      {/* 決算完了判定 */}
      <Card title="決算完了判定（「申告」と「納税」は別）" icon={<FileCheck2 className="h-4 w-4 text-primary-600" />}>
        <ul className="space-y-1.5">
          {judge.map((j) => (
            <li key={j.label} className="flex items-center gap-2 text-sm">
              {j.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <Circle className="h-4 w-4 text-slate-300" />}
              <span className={j.ok ? "text-slate-500" : "text-slate-800"}>{j.label}</span>
            </li>
          ))}
        </ul>
        <Advice kind={complete ? "info" : "warn"}>
          {complete
            ? "申告・納税・証跡の保存がそろいました。次は翌期への引継ぎです（下のカード）。"
            : "e-Tax・eLTAXの「受付完了」は、申告書を受け取ったという意味で、税金を払ったという意味ではありません。納付は別の手続きです。"}
          {daysLeft >= 0 && !complete && `（期限まであと${daysLeft}日）`}
        </Advice>
      </Card>

      {/* 電子申告アカウント */}
      <Card title="電子申告アカウントの準備状況" icon={<UserCheck className="h-4 w-4 text-primary-600" />}>
        <div className="grid gap-2 sm:grid-cols-3">
          {([
            ["etax", "e-Tax 利用者識別番号（国税）"],
            ["cert", "電子証明書・マイナンバーカードで署名できる"],
            ["eltax", "eLTAX 利用者ID（地方税）"],
          ] as const).map(([k, label]) => (
            <button key={k} onClick={() => set({ accounts: { ...fp.accounts, [k]: !fp.accounts[k] } })}
              className={`flex items-center gap-2 rounded-xl border p-3 text-left text-xs ${fp.accounts[k] ? "border-emerald-300 bg-emerald-50" : "border-slate-200"}`}>
              {fp.accounts[k] ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <Circle className="h-4 w-4 text-slate-300" />}
              <span>{label}：<b>{fp.accounts[k] ? "準備済み" : "未取得"}</b></span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">e-Tax利用者識別番号とeLTAX利用者IDは別々に事前取得が必要です。</p>
        {fp.accounts.etax && fp.accounts.cert && !fp.accounts.eltax && (
          <Advice kind="tip">eLTAX IDが未取得でも、国税（法人税）だけ先にe-Taxで送信できます。地方税はeLTAX ID取得後に送信しましょう（期限は別途守る必要があります）。</Advice>
        )}
      </Card>

      {/* 申告・納付トラッカー */}
      <Card title="申告・納付トラッカー（国税／県／市は別タスク）" icon={<Landmark className="h-4 w-4 text-primary-600" />}>
        <div className="space-y-4">
          {fp.authorities.map((a) => (
            <div key={a.id} className="rounded-xl border border-slate-200 p-4">
              <p className="text-sm font-bold text-slate-900">{AUTH_LABEL[a.id]}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input type="checkbox" checked={a.filed} onChange={(e) => patchAuth(a.id, { filed: e.target.checked })} /> 申告（送信・受付）が完了した
                </label>
                <div>
                  <label className="text-xs text-slate-600">受付番号</label>
                  <input value={a.receiptNo} onChange={(e) => patchAuth(a.id, { receiptNo: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                </div>
                <NumField label="納付額（本税）" value={a.amount} onChange={(n) => patchAuth(a.id, { amount: n })} step={100} />
                <div>
                  <label className="text-xs text-slate-600">納付日</label>
                  <input type="date" value={a.paidDate} onChange={(e) => patchAuth(a.id, { paidDate: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {PAY_FLOW.map((p, i) => (
                  <button key={p.id} onClick={() => patchAuth(a.id, { pay: p.id })}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${a.pay === p.id ? "bg-primary-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                    {i + 1}. {p.label}
                  </button>
                ))}
              </div>
              {a.pay === "issued" && <p className="mt-2 text-[11px] text-amber-600">納付情報の発行だけでは納税済みではありません。銀行で払込を実行してください。</p>}
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-600">納付額の合計：<b>{yen(payTotal)}</b>（県・市を別々に確認。「地方税合計」だけで管理しないでください）</p>
      </Card>

      {/* 支払前3点照合 */}
      <Card title="銀行画面での最終3点照合（払込実行の前に）" icon={<ListChecks className="h-4 w-4 text-primary-600" />}>
        <ul className="space-y-2">{BANK_CHECKS.map((b) => <li key={b.id}><Check id={b.id} label={b.label} /></li>)}</ul>
        <Advice kind="tip">払込の受付完了画面を閉じてしまっても、受付完了のメールが届けば納付の証跡になります。メールも保存しておきましょう。</Advice>
      </Card>

      {/* eLTAXガイド */}
      <Card title="eLTAXでつまずきやすいところ" icon={<BookOpen className="h-4 w-4 text-primary-600" />}>
        <ul className="space-y-2 text-xs text-slate-700">
          <li>・<b>「納税 → 納付情報一覧」に直接入ると</b>「納付情報発行依頼が存在しません」と表示されます。データがないのではなく、まだ作っていないだけです。正しい順序は <b>納税トップ → 納付情報発行依頼 → 電子申告連動</b> です。</li>
          <li>・<b>途中画面で「納付税額0円」と出ても異常とは限りません。</b>申告額が出ていて納付税額0円と表示されても、次の金額確認画面で本税・合計が正しく表示されることがあります。途中画面だけで判断せず、確認画面の本税を見てください。</li>
          <li>・<b>納付は二段階です。</b>eLTAXで納付情報を作成 → インターネットバンキングへ移動 → 銀行で払込実行。納付情報の発行だけで終わらせないでください。</li>
        </ul>
      </Card>

      {/* 結果の整理 */}
      <Card title="今期の結果（会計・税務・キャッシュ）" icon={<Send className="h-4 w-4 text-primary-600" />}>
        <div className="grid gap-4 sm:grid-cols-3">
          <NumField label="会計上の損失（赤字の額）" value={fp.accountingLoss} onChange={(n) => set({ accountingLoss: n })} step={100} />
          <NumField label="税務上の繰越欠損金" value={fp.taxLoss} onChange={(n) => set({ taxLoss: n })} step={100} hint="会計上の赤字とは一致しません" />
          <NumField label="還付される税金（源泉所得税など）" value={fp.refund} onChange={(n) => set({ refund: n })} step={100} />
        </div>
        <div className="mt-3 rounded-xl bg-slate-50 p-4">
          <Row label="今回支払う税金（上のトラッカーの合計）" value={yen(payTotal)} />
          <Row label="今回戻ってくる税金（還付）" value={yen(fp.refund)} />
          <Row label="実質のキャッシュアウト" value={yen(cashOut)} strong />
        </div>
        <Advice kind="warn">
          赤字でも、地方税の均等割（県・市）は発生します。「赤字なので税金は0円」ではありません。また還付は納付とは別のタイミングで戻るため、相殺されるわけではありません。
        </Advice>
        <Advice kind="tip">
          会計上の赤字と税務上の欠損金は、地方税や源泉所得税の調整により一致しない場合があります。第2期へは税務上の欠損金を引き継ぎます。
        </Advice>
        <div className="mt-2 space-y-2">
          <Check id="refund_check" label="受取利息があり、源泉所得税が引かれていないか確認した（還付候補として別表六（一）・別表五（二）に反映）" />
        </div>
      </Card>

      {/* 税額調整 */}
      <Card title="税額調整（税額を会計へ反映）" icon={<Repeat className="h-4 w-4 text-primary-600" />}>
        <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-700">
          <li>申告書で税額を確定する。</li>
          <li>freee会計へ「法人税・住民税及び事業税／未払法人税等」の仕訳として戻す。</li>
          <li>決算書を更新し、申告書を再更新する。</li>
          <li>会計の当期純利益・別表四の当期利益・会計の税額・申告書の税額が一致することを確認する。</li>
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => set({ taxAdjusted: !fp.taxAdjusted, changedAfterAdjust: false })}
            className={`rounded-lg px-3 py-2 text-xs font-medium ${fp.taxAdjusted && !fp.changedAfterAdjust ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
            {fp.taxAdjusted ? "税額調整：完了済み" : "税額調整を完了にする"}
          </button>
          {fp.taxAdjusted && (
            <button onClick={() => set({ changedAfterAdjust: true, taxAdjusted: false })}
              className="rounded-lg bg-amber-100 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-200">
              税額調整のあとに申告書を変更した
            </button>
          )}
        </div>
        {fp.changedAfterAdjust && (
          <Advice kind="danger">申告書が変更されました。税額調整を再実行してください（別表六（一）・別表五（二）などを直した後は特に忘れやすい工程です）。</Advice>
        )}
      </Card>

      {/* 書類 */}
      <Card title="提出書類は「質問」で判定する" icon={<ListChecks className="h-4 w-4 text-primary-600" />}>
        <ul className="space-y-1.5 text-xs text-slate-700">
          <li>・帳票名で選ばず、事業内容・資本金・赤字の有無などの質問から必要書類を判定します（例：赤字なら別表七（一））。</li>
          <li>・<b>株主資本等変動計算書</b>：金額は連携されても変動事由は自動で入らないことがあります。設立初年度は資本金を「新株の発行」、損失を「当期純利益・損失」として入力します。</li>
          <li>・<b>個別注記表</b>：消費税の処理方式（税込・税抜）や、少額減価償却資産の特例の適用などの会計方針を記載します。</li>
          <li>・<b>法人事業概況説明書</b>：事業内容・支店数・海外取引・従業員などは手入力です。会計数値は連携されます。</li>
          <li>・<b>適用額明細書</b>：税制特例（少額減価償却資産の特例など）を使った場合のみ必要です。</li>
          <li>・<b>勘定科目内訳明細書</b>：「その他（未分類）」のままにせず、相手先名・取引内容を日々の仕訳で残しておきます。雑収入10万円以上は特に内容を分けて登録してください。</li>
          <li>・<b>送信前の確認</b>：別表一の事業年度、別表四の当期利益と損益計算書、別表五（一）の未払法人税等と貸借対照表、資本金、均等割、決算書の「資産＝負債＋純資産」、添付資料の有無。</li>
          <li>・<b>プレビューPDF</b>より、送信対象（帳票数・添付書類・内訳書・決算書）の一覧を確認する方がわかりやすいです。</li>
        </ul>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl bg-emerald-50 p-3">
            <p className="text-xs font-bold text-emerald-800">自動化（アプリ・会計ソフトに任せる）</p>
            <ul className="mt-1 space-y-0.5 text-[11px] text-emerald-900">{AUTO.map((t) => <li key={t}>・{t}</li>)}</ul>
          </div>
          <div className="rounded-xl bg-amber-50 p-3">
            <p className="text-xs font-bold text-amber-800">必ず人が確認する</p>
            <ul className="mt-1 space-y-0.5 text-[11px] text-amber-900">{HUMAN.map((t) => <li key={t}>・{t}</li>)}</ul>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">「AIが判断したから送信」はせず、最終送信と納税は必ず人が確認して実行してください。</p>
      </Card>

      {/* 証跡 */}
      <Card title="受付結果・納税証跡の保存" icon={<FolderArchive className="h-4 w-4 text-primary-600" />}>
        <ul className="space-y-2">{EVIDENCE.map((e) => <li key={e.id}><Check id={e.id} label={e.label} /></li>)}</ul>
        <p className="mt-3 text-xs text-slate-600">保存先の例（Google Drive など）：</p>
        <p className="mt-1 rounded-lg bg-slate-50 p-3 font-mono text-[11px] text-slate-700">
          第{term.termNo}期決算/<br />
          {FOLDERS.map((f) => <span key={f}>&nbsp;&nbsp;{f}<br /></span>)}
        </p>
        <p className="mt-2 text-[11px] text-slate-500">申告受付の通知と納付の証跡は別々に保存します。納付日・納付額・納付先も残してください。</p>
      </Card>

      {/* 翌期繰越 */}
      <Card title="翌期への引継ぎ" icon={<Repeat className="h-4 w-4 text-primary-600" />}>
        <ul className="space-y-2">
          {CARRY.map((t, i) => <li key={t}><Check id={`carry_${i}`} label={t} /></li>)}
        </ul>
        <Advice kind="tip">「履歴・次期」タブで次の事業年度を作成すると、前期の税額を引き継いで中間申告などの計算に使えます。</Advice>
      </Card>
    </div>
  );
}
