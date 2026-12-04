import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Circle, Compass, ExternalLink, Lightbulb, Phone } from "lucide-react";
import { useCompanyStore } from "../../../store/company";
import { useCompanyStorageState } from "../../../hooks/useCompanyStorageState";
import { useFiscalEndMonth } from "../../../hooks/useFiscalEndMonth";
import { addDays, fmt, lastDayOfMonth, monthsInPeriod, parseIso, shiftWeekend, twoMonthsAfterEnd, WEEK } from "../../settlement/lib/dates";

/** 月を加算（月末超過は末日に丸める） */
function addMonths(d: Date, n: number) {
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = lastDayOfMonth(t.getFullYear(), t.getMonth() + 1).getDate();
  return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), last));
}

interface Item {
  id: string;
  title: string;
  /** 期限（算出できない場合は null） */
  due: (f: Date, end: Date) => Date | null;
  dueNote: string;
  why: string;
  tip: string;
  link?: { label: string; to: string };
}

const ITEMS: Item[] = [
  {
    id: "setup_notify", title: "法人設立届出書（税務署）＋県・市への設立届",
    due: (f) => addMonths(f, 2), dueNote: "設立日から2か月以内（税務署）。県・市の期限は自治体で異なる（要確認）",
    why: "会社の存在を税務署・自治体に知らせる最初の届出。ここから税の通知が届き始めます。",
    tip: "登記簿謄本・定款の写しを添付します。県税事務所・市役所は別提出なので、3か所分をまとめて今週中に出すと忘れません。",
    link: { label: "届出・手続きナビ", to: "/notifications" },
  },
  {
    id: "blue", title: "青色申告承認申請書（税務署）",
    due: (f, e) => { const a = addMonths(f, 3); return a < e ? a : e; },
    dueNote: "設立日から3か月以内、または第1期の末日のいずれか早い日",
    why: "出し忘れると、赤字の繰越（最大10年）や特別償却などの青色の特典が使えません。創業期で最も取り返しがつかない届出です。",
    tip: "「あとでいい」が最も危険。第1期は赤字になりやすいので、欠損金の繰越を使うためにも最優先で提出します。",
    link: { label: "届出・手続きナビ", to: "/notifications" },
  },
  {
    id: "payroll_office", title: "給与支払事務所等の開設届出書（税務署）",
    due: (f) => addMonths(f, 1), dueNote: "給与の支払いを始めた日から1か月以内",
    why: "役員報酬にも源泉所得税がかかります。支払う会社として税務署に登録する届出です。",
    tip: "同時に「源泉所得税の納期の特例の承認申請書」を出すと、源泉税を毎月ではなく年2回（7月・1月）にまとめて納付できます（常時給与を支払う人が10人未満の場合）。",
  },
  {
    id: "exec_pay", title: "役員報酬の金額を決める（定期同額給与）",
    due: (f) => addMonths(f, 3), dueNote: "設立から3か月以内に株主総会（または社員総会）で決定",
    why: "役員報酬は、原則として期中に増額・減額すると、変更部分が経費（損金）にならないルールがあります。最初の金額が1年間の基本線になります。",
    tip: "赤字見込みの第1期は「無理のない額を毎月同額」で。議事録は必ず残します。1人会社でも決議の議事録が必要です。事前確定届出給与は届出期限が短い（要確認）ので、使うなら専門家に確認を。",
    link: { label: "書類自動作成", to: "/documents" },
  },
  {
    id: "social", title: "社会保険（健康保険・厚生年金）の加入手続き",
    due: (f) => addDays(f, 5), dueNote: "役員報酬の支払いなど加入の事実が生じてから5日以内が目安（要確認）",
    why: "法人は役員1人でも原則加入が必要です。報酬が0円の場合は対象外になる場合があります（要確認）。加入すると保険料は会社と個人の折半です。",
    tip: "加入するか否かで手取りと会社の固定費が大きく変わります。役員報酬の金額とセットで年金事務所に相談すると確実です。",
  },
  {
    id: "labor", title: "従業員を雇う場合：労働保険・雇用保険の手続き",
    due: () => null, dueNote: "従業員を雇った日から10日以内に雇用保険の届出（要確認）",
    why: "従業員を1人でも雇うと、労災保険・雇用保険の対象になります。役員のみなら不要です。",
    tip: "助成金（雇用系）は、雇用保険に加入していることが前提になるものが多いです。",
    link: { label: "労務管理ガイド", to: "/labor" },
  },
  {
    id: "bank_books", title: "法人口座・クレカを事業専用にし、freeeを連携する",
    due: (f) => addMonths(f, 1), dueNote: "設立後1か月以内を推奨",
    why: "個人と会社のお金が混ざると、決算のときに原因不明の差額で時間を失います。最初の1か月で仕組みを作るのが最も効率的です。",
    tip: "個人で立て替えた設立費用・備品は、領収書をまとめて「立替金（役員借入金）」として登録します。決算で必ず出てきます。",
    link: { label: "銀行口座開設", to: "/bank" },
  },
  {
    id: "invoice", title: "消費税：課税か免税か、インボイス登録を決める",
    due: (_f, e) => e, dueNote: "第1期の末日までに方針を決める（登録の期限は要確認）",
    why: "資本金1,000万円未満の新設法人は、原則として最初の2期は消費税が免税です。ただしインボイス登録をすると課税事業者になります。取引先が課税事業者なら登録が必要な場合があります。",
    tip: "「取引先がインボイスを求めるか」「大きな設備投資で消費税の還付を受けたいか」で判断します。迷うなら、税務カレンダーと消費税の概算で先に試算しましょう。",
    link: { label: "決算・申告ナビ（消費税）", to: "/journey/settlement" },
  },
  {
    id: "monthly", title: "毎月の締め：明細の仕訳消化と残高の突合",
    due: () => null, dueNote: "毎月10日までに前月分を締める習慣を推奨",
    why: "決算の苦労の大半は、1年分の未処理明細をまとめて片付けることから生まれます。月1回30分の習慣で、決算がほぼ終わっている状態になります。",
    tip: "「内容が不明なその他」「10万円以上の雑収入」は、その月のうちに相手先と内容を記録します。決算時の内訳書でそのまま使えます。",
    link: { label: "決算・申告ナビ（毎月ルーチン）", to: "/journey/settlement" },
  },
  {
    id: "pre_close", title: "決算の1〜2か月前：税額の見込みと資金の準備",
    due: (_f, e) => addMonths(e, -1), dueNote: "決算日の1か月前までに実施",
    why: "赤字でも均等割（県・市）は必ず発生します。納付資金が足りないと慌てます。固定資産の購入や役員報酬の見直しは、期末前でないと間に合いません。",
    tip: "10万円以上の備品は固定資産、30万円未満は少額減価償却資産の特例が使える場合があります（青色申告・中小企業者が対象。要確認）。期末までに事業で使い始めたものが対象です。",
    link: { label: "決算・申告ナビ（税額計算）", to: "/journey/settlement" },
  },
  {
    id: "closing", title: "決算申告と納税（第1期）",
    due: (_f, e) => shiftWeekend(twoMonthsAfterEnd(e)), dueNote: "決算日から2か月以内（土日祝の場合は翌営業日）",
    why: "申告と納付は別の手続きです。申告が受理されても、払っていなければ未納です。",
    tip: "延長の特例は、事業年度終了後45日以内の申請が必要です。電子申告のID・証明書は決算の1か月前までに準備します。",
    link: { label: "決算・申告ナビ", to: "/journey/settlement" },
  },
];

const PITFALLS = [
  { t: "役員報酬を期中に変える", d: "原則として、期中の増額・減額で変更後の部分が経費にならないことがあります。変更は期首に。" },
  { t: "私的な支出を会社の経費にする", d: "家賃・食費・家族の費用などは、会社の経費と認められない場合があります。按分には根拠（面積・使用時間）を残します。" },
  { t: "領収書・請求書を残さない", d: "帳簿書類は法人税の青色申告では7年間の保存が必要です。電子取引は電子データのまま保存します。" },
  { t: "代表者との貸し借りを記録しない", d: "立替・借入・貸付は決算書に載ります。金額と日付がわからないと整合が取れません。" },
  { t: "届出を「あとで」にする", d: "青色申告承認申請書、源泉所得税の納期の特例などは、期限を過ぎるとその期は使えません。" },
  { t: "納税資金を考えず利益を出す・出さない", d: "赤字でも均等割は発生します。黒字なら法人税・事業税の納付資金が必要です。" },
];

const SPOT = [
  "増資・第三者割当・ストックオプションなど、株式が動くとき",
  "役員報酬の期中変更・事前確定届出給与・退職金を検討するとき",
  "多額の設備投資や、消費税の還付を狙うとき",
  "海外との取引・海外子会社・国外のサービス利用が大きいとき",
  "税務署から問い合わせが来たとき",
  "法人を譲渡・M&A・IPO準備に入るとき",
];

export default function FounderAdvicePage() {
  const company = useCompanyStore((s) => s.company);
  const [fiscalEnd, setFiscalEnd] = useFiscalEndMonth();
  const [doneMap, setDoneMap] = useCompanyStorageState<Record<string, boolean>>("founder-advice-v1", EMPTY);
  const [manualDate, setManualDate] = useState("");

  const foundedIso = (company?.foundedDate?.slice(0, 10) ?? "") || manualDate;
  const founded = foundedIso ? parseIso(foundedIso) : null;
  const today = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

  const calc = useMemo(() => {
    if (!founded) return null;
    let end = lastDayOfMonth(founded.getFullYear(), fiscalEnd);
    if (end < founded) end = lastDayOfMonth(founded.getFullYear() + 1, fiscalEnd);
    const months = monthsInPeriod(founded, end);
    const deadline = shiftWeekend(twoMonthsAfterEnd(end));
    // 均等割は期間の月数で按分。決算月を変えた場合の比較（12か月に近い方が「1期が長い」）
    return { end, months, deadline };
  }, [founded, fiscalEnd]);

  const rows = useMemo(() => {
    if (!founded || !calc) return [];
    return ITEMS.map((it) => {
      const due = it.due(founded, calc.end);
      const days = due ? Math.round((due.getTime() - today.getTime()) / 86400000) : null;
      return { it, due, days };
    }).sort((a, b) => (a.due?.getTime() ?? Infinity) - (b.due?.getTime() ?? Infinity));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [founded, calc]);

  const doneCount = ITEMS.filter((i) => doneMap[i.id]).length;
  const urgent = rows.filter((r) => !doneMap[r.it.id] && r.days !== null && r.days <= 14);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-8">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><Compass className="h-6 w-6 text-primary-600" />創業コンサル：設立〜第1期決算</h1>
        <p className="mt-1 text-sm text-slate-500">
          会社設立から第1期の決算まで、「いつ・何を・なぜ」を設立日から自動で並べます。コンサルや税理士に聞く内容の多くを、ここで先回りして確認できます。
        </p>
      </div>

      {/* 設定 */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="text-xs text-slate-600">設立日</label>
            {company?.foundedDate ? (
              <p className="mt-1 text-sm font-bold text-slate-900">{fmt(parseIso(company.foundedDate.slice(0, 10)))}（会社情報より）</p>
            ) : (
              <input type="date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            )}
          </div>
          <div>
            <label className="text-xs text-slate-600">決算月</label>
            <select value={fiscalEnd} onChange={(e) => setFiscalEnd(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}月</option>)}
            </select>
          </div>
        </div>
        {calc && founded && (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Stat label="第1期の期間" value={`${calc.months}か月`} sub={`${fmt(founded)} 〜 ${fmt(calc.end)}`} />
            <Stat label="第1期の申告・納付期限" value={fmt(calc.deadline)} sub={`（${WEEK[calc.deadline.getDay()]}）`} />
            <Stat label="進捗" value={`${doneCount} / ${ITEMS.length}`} sub="完了した項目" />
          </div>
        )}
        {calc && calc.months <= 3 && (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />第1期が{calc.months}か月と短く、すぐ決算になります。決算月を後ろにずらすと、準備の時間と第1期の実績を確保できます（変更は定款・登記が必要な場合があります。要確認）。</p>
        )}
        {calc && calc.months >= 12 && (
          <p className="mt-3 flex items-start gap-1.5 text-xs text-slate-600"><Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0" />第1期が12か月近いと、納付資金・帳簿が溜まりやすくなります。月次の締めを必ず習慣にしましょう。</p>
        )}
      </section>

      {!founded && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">設立日を入れると、期限付きのタイムラインが表示されます。</p>}

      {urgent.length > 0 && (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm font-bold text-red-800">いま優先すること（期限が14日以内、または超過）</p>
          <ul className="mt-2 space-y-1 text-sm text-red-900">
            {urgent.map((r) => <li key={r.it.id}>・{r.it.title}（{r.days! < 0 ? `${-r.days!}日超過` : `あと${r.days}日`}）</li>)}
          </ul>
        </section>
      )}

      {/* タイムライン */}
      {rows.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">設立〜第1期決算のタイムライン</h2>
          {rows.map(({ it, due, days }) => {
            const done = !!doneMap[it.id];
            return (
              <article key={it.id} className={`rounded-2xl border bg-white p-5 ${done ? "border-slate-200 opacity-60" : days !== null && days < 0 ? "border-red-300" : "border-slate-200"}`}>
                <div className="flex items-start gap-3">
                  <button onClick={() => setDoneMap({ ...doneMap, [it.id]: !done })} aria-label="完了を切り替え" className="mt-0.5">
                    {done ? <CheckCircle2 className="h-5 w-5 text-emerald-500" /> : <Circle className="h-5 w-5 text-slate-300" />}
                  </button>
                  <div className="flex-1">
                    <p className="text-sm font-bold text-slate-900">{it.title}</p>
                    <p className="mt-0.5 text-xs font-semibold text-primary-700">
                      {due ? `${fmt(due)}（${WEEK[due.getDay()]}）まで` : "状況に応じて"}
                      {days !== null && !done && <span className={`ml-2 ${days < 0 ? "text-red-600" : days <= 14 ? "text-amber-600" : "text-slate-400"}`}>{days < 0 ? `${-days}日超過` : `あと${days}日`}</span>}
                    </p>
                    <p className="text-[11px] text-slate-400">{it.dueNote}</p>
                    <p className="mt-2 text-xs text-slate-700"><b>なぜ重要か：</b>{it.why}</p>
                    <p className="mt-1 text-xs text-emerald-800"><b>コンサルならこう助言：</b>{it.tip}</p>
                    {it.link && <Link to={it.link.to} className="mt-2 inline-flex items-center gap-1 text-xs text-primary-600 hover:underline">{it.link.label} <ExternalLink className="h-3 w-3" /></Link>}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* やってはいけない */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">創業期にやりがちな失敗</h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {PITFALLS.map((p) => (
            <li key={p.t} className="rounded-xl bg-slate-50 p-3">
              <p className="flex items-center gap-1 text-xs font-bold text-slate-900"><AlertTriangle className="h-3.5 w-3.5 text-amber-500" />{p.t}</p>
              <p className="mt-1 text-[11px] text-slate-600">{p.d}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* 専門家に相談 */}
      <section className="rounded-2xl border border-primary-200 bg-primary-50/40 p-5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Phone className="h-5 w-5 text-primary-600" />自分でやる範囲と、専門家に聞く境界</h2>
        <p className="mt-1 text-xs text-slate-600">日常の記帳・申告までは自分でも十分対応できます。次のような場面だけ、スポット相談（1時間数千円〜が目安。要確認）を使うのが、コストと安心感のバランスが良い方法です。</p>
        <ul className="mt-3 space-y-1 text-xs text-slate-800">{SPOT.map((s) => <li key={s}>・{s}</li>)}</ul>
        <p className="mt-3 text-[11px] text-slate-500">この画面の内容は一般的な情報です。個別の判断が必要な場合は、国税庁・税務署・年金事務所などの公的窓口や専門家に確認してください。</p>
      </section>
    </div>
  );
}

const EMPTY: Record<string, boolean> = {};

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-4">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className="text-base font-bold text-slate-900">{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}
