/**
 * 一般ユーザー向け OS 画面(1 ページ・サイドバー型)。既存の /api/* を呼ぶだけで、画面側に権限判断を持たせない。
 * - 表示データはすべて textContent で描画する(HTML として解釈しない = XSS 対策)。
 * - POST には X-Requested-With: shigotoku を付ける(サーバー側が検査する CSRF 対策)。
 * - 実装済みの機能だけを動くように見せる。未実装(タスク・カレンダー等)は「準備中」と明示する。
 * - 注意: この文字列は TS のテンプレートリテラル。中にバッククォートと「$」+「{」を書かないこと。
 */
/** GA4 の計測コード。測定 ID が設定されたときだけ画面に含める(未設定のときは外部配信元の URL も含めない) */
const GA_JS = `/* ---------- 計測(GA4。本番だけ。同意した人だけ。画面の種類だけを送る) ---------- */
const GA_ON=GA_ID&&location.hostname!=='localhost'&&location.hostname!=='127.0.0.1';
let gaReady=false,gaLast='';
function gaChoice(){try{return localStorage.getItem('sgk_analytics')}catch(e){return null}}
function gaLoad(){if(!GA_ON||gaReady||gaChoice()!=='granted')return;gaReady=true;window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments)};gtag('js',new Date());gtag('config',GA_ID,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false});const s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id='+GA_ID;document.head.appendChild(s)}
/* URL のクエリ・ハッシュ・個別 ID は送らず、画面の種類(home / area / files など)だけを送る。連続した同じ画面では送らない(重複防止) */
function gaView(){if(!gaReady)return;const sec=route().split('/')[0]||'home';if(sec===gaLast)return;gaLast=sec;gtag('event','page_view',{page_location:location.origin+'/app/'+sec,page_path:'/app/'+sec,page_title:sec,page_referrer:location.origin+'/app'})}
function gaSet(v){try{localStorage.setItem('sgk_analytics',v)}catch(e){}if(v==='granted'){gaLoad();gaView()}}
function gaBanner(){if(!GA_ON||gaChoice())return;const b=el('div',undefined,'notice');b.style.cssText='position:fixed;left:16px;right:16px;bottom:16px;z-index:20;max-width:720px;margin:0 auto;box-shadow:0 8px 30px rgba(0,0,0,.15)';
 b.appendChild(el('div','利用状況の改善のため、Google アナリティクスで「どの画面が使われたか」だけを計測します。メールアドレス・ファイル名・資料の内容・AI への指示は送りません。'));
 const r=el('div',undefined,'fld');r.appendChild(btn('許可する',()=>{gaSet('granted');b.remove()}));r.appendChild(btn('許可しない',()=>{gaSet('denied');b.remove()},'act ghost'));b.appendChild(r);document.body.appendChild(b)}`;
const GA_STUB = 'const GA_ON=false;function gaView(){}function gaLoad(){}function gaBanner(){}function gaChoice(){return null}function gaSet(){}';

export function appHtml(opts: { gaId?: string } = {}): string {
  const gaId = opts.gaId && /^G-[A-Z0-9]{6,12}$/.test(opts.gaId) ? opts.gaId : '';
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shigotoku OS</title>
<style>
:root{--b50:#fff4ec;--b100:#ffe6d3;--b200:#ffd9a6;--b500:#ffa573;--b600:#f2874f;--b700:#9a4a14;--v500:#f2874f;--dk:#07070b;--ink:#2b1408;--fg:#111827;--mut:#6b7280;--line:#e5e7eb;--bg:#f8fafc;--ok:#059669;--bad:#dc2626;--warn:#b45309;--r:0.875rem}
*{box-sizing:border-box}html,body{height:100%}
body{margin:0;font:1rem/1.6 Inter,"Noto Sans JP","Hiragino Sans","Yu Gothic",system-ui,sans-serif;color:var(--fg);background:var(--bg);-webkit-font-smoothing:antialiased;word-break:normal;word-break:auto-phrase;line-break:strict;overflow-wrap:break-word}
.shell{display:grid;grid-template-columns:13.5rem 1fr;grid-template-rows:3rem 1fr;min-height:100%}
header{grid-column:1/3;background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:1rem;padding:0 1.25rem;position:sticky;top:0;z-index:5}
.logo{display:flex;align-items:center;gap:0.625rem;font-weight:700;font-size:1.125rem;color:var(--fg);cursor:pointer;white-space:nowrap}
.logo i{width:1.875rem;height:1.875rem;border-radius:0.5625rem;background:linear-gradient(135deg,#ffa573,#ffc08a 60%,#ffd9a6);display:inline-block;box-shadow:2px 2px 0 var(--dk)}
.gsearch{flex:1;max-width:32.5rem;margin-left:0.75rem;display:flex;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:62.4375rem;padding:0 0.875rem}
.gsearch input{border:0;background:none;padding:0.5625rem 0.375rem;flex:1;font:inherit;outline:none;min-width:0}
.gsearch:focus-within{border-color:var(--b500);box-shadow:0 0 0 3px var(--b100)}
.who{margin-left:auto;color:var(--mut);font-size:0.85rem;text-align:right}
aside{background:var(--dk);border-right:0;padding:1rem 0.75rem;overflow:auto;position:sticky;top:3rem;height:calc(100vh - 3rem)}
.ws{padding:0.375rem 0.625rem 0.875rem;border-bottom:1px solid rgba(255,255,255,.12);margin-bottom:0.625rem}.ws small{display:block;color:#94a3b8;font-size:0.85rem}.ws b{font-size:0.9375rem;color:#fff}
aside h4{margin:0.875rem 0.625rem 4px;font-size:0.85rem;color:#64748b;font-weight:700;letter-spacing:.12em}
.nv{display:flex;align-items:center;gap:0.5rem;padding:0.38rem 0.55rem;border-radius:0.625rem;cursor:pointer;color:#cbd5e1;border:0;background:none;width:100%;font:inherit;text-align:left}
.nv:hover{background:rgba(255,255,255,.08);color:#fff}.nv.on{background:#e8651a;color:#fff;font-weight:800}
.nv .dot{width:1.375rem;height:1.375rem;border-radius:0.4375rem;background:rgba(255,165,115,.18);color:#ffc4a3;display:inline-flex;align-items:center;justify-content:center;font-size:0.85rem;font-weight:700;flex:none}
.nv.on .dot{background:rgba(43,20,8,.15);color:var(--ink)}
.nv.soon{color:#64748b}.nv.soon .dot{background:rgba(255,255,255,.06);color:#64748b}.nv .tag{margin-left:auto;font-size:0.85rem;color:#64748b;border:1px solid rgba(255,255,255,.15);border-radius:62.4375rem;padding:0 0.4375rem}main{padding:1.75rem;min-width:0;max-width:68.75rem;width:100%}
h1{margin:0 0 .15rem;font-size:1.3rem}h2{margin:0 0 .5rem;font-size:.98rem}h3{margin:1rem 0 0.375rem;font-size:0.85rem;color:#374151}
.sub{color:var(--mut);margin:0 0 .5rem}
.grid{display:grid;gap:.55rem}.g4{grid-template-columns:repeat(4,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g2{grid-template-columns:repeat(2,1fr)}.g5{grid-template-columns:repeat(5,1fr)}
.card{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:1.125rem;margin-bottom:0.875rem}.card h2{border-left:4px solid var(--b500);padding-left:0.625rem}.grid .card{margin-bottom:0}
.stat{display:block;text-align:left;cursor:pointer;font:inherit;color:inherit}.stat:hover{border-color:var(--b500);box-shadow:4px 4px 0 var(--b500)}
.stat .l{color:var(--mut);font-size:0.85rem}.stat .n{font-size:1.875rem;font-weight:700;line-height:1.3}
.tile{display:flex;flex-direction:column;gap:0.375rem;cursor:pointer;text-align:left;font:inherit;color:inherit}.tile:hover{border-color:var(--b500);box-shadow:4px 4px 0 var(--b500)}
.tile .ic{width:2.25rem;height:2.25rem;border-radius:0.625rem;background:var(--b50);color:var(--b600);display:flex;align-items:center;justify-content:center;font-weight:700}
.tile small{color:var(--mut)}.tile.soon{opacity:.55;cursor:default}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:0.4rem 0.5rem;border-bottom:1px solid var(--line);vertical-align:top;font-size:0.85rem}th{color:var(--mut);font-weight:500}
button.act,.btn{background:linear-gradient(95deg,#ffa573,#ffc08a);color:var(--ink);font-weight:800;border:0;border-radius:0.625rem;padding:0.4375rem 0.875rem;cursor:pointer;font:inherit;font-weight:800}
button.act:hover{filter:brightness(1.07)}button.ghost{background:#fff;color:var(--b700);border:1px solid var(--b200)}button.ghost:hover{background:var(--b50)}button.danger{background:var(--bad);color:#fff}
button:disabled{opacity:.5;cursor:default}
code{background:var(--b50);color:#7a3410;padding:3px 0.5rem;border-radius:0.375rem;word-break:break-all}
input,select{font:inherit;padding:0.5rem 0.625rem;border:1px solid var(--line);border-radius:0.625rem;background:#fff}input:focus,select:focus{outline:none;border-color:var(--b500);box-shadow:0 0 0 3px var(--b100)}
.mut{color:var(--mut)}.ok{color:var(--ok)}.bad{color:var(--bad)}
.badge{display:inline-block;font-size:0.85rem;border-radius:62.4375rem;padding:1px 0.5625rem;background:var(--b50);color:var(--b700)}.badge.ok{background:#ecfdf5;color:var(--ok)}.badge.warn{background:#fffbeb;color:var(--warn)}.badge.gray{background:#f3f4f6;color:#6b7280}
.notice{background:#fffbeb;border:1px solid #fde68a;color:#78350f;border-radius:0.75rem;padding:0.625rem 0.875rem;margin:0 0 0.875rem;font-size:0.85rem}
.row{display:flex;gap:0.625rem;align-items:center;margin:0.375rem 0}.row code{flex:1}
.step{display:flex;gap:0.75rem;align-items:flex-start;padding:0.625rem 0;border-bottom:1px solid var(--line)}.step:last-child{border:0}
.chk{width:1.5rem;height:1.5rem;border-radius:50%;border:2px solid var(--b200);flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font-size:0.85rem}.chk.done{background:var(--ok);border-color:var(--ok)}
.chips{display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.5rem}.chip{border:1px solid var(--line);background:#fff;border-radius:62.4375rem;padding:0.3125rem 0.875rem;cursor:pointer;font:inherit}.chip:hover{border-color:var(--b500);color:var(--b700)}
pre#prev{white-space:pre-wrap;background:var(--bg);border:1px solid var(--line);border-radius:0.75rem;padding:0.875rem;max-height:28.75rem;overflow:auto}
.cal{table-layout:fixed}.cal th{text-align:center;padding:0.375rem}.cal td{height:5.75rem;padding:4px 0.375rem;border:1px solid var(--line);cursor:pointer;vertical-align:top;font-size:0.85rem;overflow:hidden}.cal td:hover{background:var(--b50)}.cal td.out{background:#fafafa;color:#9ca3af}.cal td.sel{outline:2px solid var(--b500);outline-offset:-2px}.cal td.today .d{background:var(--b600);color:#fff;border-radius:62.4375rem;padding:0 0.4375rem}
.cal .d{font-weight:600;display:inline-block}.ev{display:block;margin-top:2px;padding:1px 0.375rem;border-radius:0.375rem;background:var(--b100);color:var(--b700);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ev.pv{background:#ede9fe;color:#6d28d9}
.lock{font-size:0.85rem;color:var(--warn)}.tdone{text-decoration:line-through;color:var(--mut)}.fld{display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;margin:0.5rem 0}
html{font-size:clamp(12px,.3vw + 8px,17px)}
main{max-width:none;display:block;columns:22rem;column-gap:.65rem;padding:.75rem 1rem}
main>h1,main>h2,main>h3,main>.sub,main>.notice,main>.grid,main>.chips,main>.split{column-span:all}
main>.card{break-inside:avoid;margin:0 0 .65rem}main>.grid,main>.split{margin-bottom:.65rem}
main>h1{margin:0}main>.sub{margin:0 0 .5rem}main>h2,main>h3{margin:.25rem 0 .5rem}main>.notice{margin:0 0 .65rem}
main .grid .card{margin-bottom:0}main>div:empty{display:none}
.g3{grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))}.g2{grid-template-columns:repeat(auto-fit,minmax(min(20rem,100%),1fr))}
.cal td{height:clamp(4rem,calc((100vh - 19rem)/6),9rem)}
.card{padding:.7rem .85rem;box-shadow:0 1px 2px rgba(16,24,40,.05)}
main>.card:has(.cal),main>.card:has(th:nth-child(5)){column-span:all}
.split{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:.65rem;align-items:start}.split>.card{margin:0}.split .grid{grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr))}.split h3{margin:.25rem 0 .5rem}.split .card.tile{padding:.65rem .8rem;gap:.25rem}.split .tile .ic{width:1.9rem;height:1.9rem}.split .grid{grid-template-columns:repeat(auto-fill,minmax(10rem,1fr))}.split .card{padding:.6rem .7rem}main>.card:has(.g3){column-span:all}.stat .n{font-size:1.4rem;line-height:1.2}.stat{padding:.5rem .8rem}.step{padding:.35rem 0}main>.sub{margin:0 0 .6rem}.stat .l{font-size:.875rem}@media(max-width:1100px){.split{grid-template-columns:1fr}}
.gsearch{max-width:36rem}
::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-thumb{background:#cbd5e1;border-radius:8px}@media(max-width:900px){.shell{grid-template-columns:1fr}header{grid-column:1}aside{position:static;height:auto;display:flex;overflow-x:auto;padding:0.5rem;border-right:0;border-bottom:1px solid var(--line);gap:4px}aside h4,.ws{display:none}.nv{width:auto;white-space:nowrap}.g4,.g5{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:1fr 1fr}.g2{grid-template-columns:1fr}main{padding:1rem}.gsearch{display:none}}
</style></head><body>
<div class="shell">
<header><div class="logo" id="logo"><i></i>Shigotoku OS</div><div class="gsearch"><span class="mut">&#128269;</span><input id="gq" placeholder="資料を探す(保存先のフォルダの中を検索します)"></div><div class="who" id="who">読み込み中…</div><button class="act ghost" id="lo" style="display:none">ログアウト</button></header>
<aside id="side"></aside>
<main id="main"></main>
</div>
<script>
const GA_ID=${JSON.stringify(gaId)};
const $=(id)=>document.getElementById(id);
const H={'X-Requested-With':'shigotoku'};
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined&&text!==null)e.textContent=text;if(cls)e.className=cls;return e};
const S={me:null,apps:[],areas:[],arts:[],conns:[],tasks:[],events:[],people:[],q:'',open:null};
async function api(path,opt){const r=await fetch(path,{credentials:'same-origin',...opt,headers:{...H,...(opt&&opt.headers)}});if(r.status===401){location.href='/app';throw new Error('unauthorized')}let j={};try{j=await r.json()}catch(e){}return {ok:r.ok,status:r.status,body:j}}
const post=(p,b)=>api(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});
const fmt=(s)=>s?new Date(s).toLocaleString('ja-JP'):'-';
const go=(h)=>{location.hash=h};
function btn(t,fn,cls){const b=el('button',t,cls||'act');b.onclick=fn;return b}
function copyBtn(text,label){const b=el('button',label||'コピー','act ghost');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.textContent='コピーしました'}catch(e){b.textContent='コピーできません'}};return b}
function card(title,...kids){const c=el('div',undefined,'card');if(title)c.appendChild(el('h2',title));for(const k of kids)if(k)c.appendChild(k);return c}
function table(head,rows){const t=el('table');const tr=el('tr');for(const h of head)tr.appendChild(el('th',h));t.appendChild(tr);for(const r of rows){const row=el('tr');for(const c of r){const td=el('td');if(c instanceof Node)td.appendChild(c);else td.textContent=c===undefined||c===null?'-':String(c);row.appendChild(td)}t.appendChild(row)}return t}
function promptRow(p){const r=el('div',undefined,'row');r.appendChild(el('code',p));r.appendChild(copyBtn(p));return r}
const stateLabel={DRAFT:['承認待ち','warn'],APPROVED:['承認済み','ok'],APPROVAL_INVALIDATED:['要再承認','warn'],SUPERSEDED:['新しい版あり','gray']};
const badgeFor=(s)=>{const l=stateLabel[s]||[s,'gray'];return el('span',l[0],'badge '+l[1])};
const isAdmin=()=>S.me&&(S.me.role==='owner'||S.me.role==='admin');

const ymd=(y,m,d)=>{const x=new Date(y,m,d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
const todayStr=()=>{const d=new Date();return ymd(d.getFullYear(),d.getMonth(),d.getDate())};
const who=(id)=>{const p=S.people.find((x)=>x.id===id);return p?p.email.split('@')[0]:'-'};
const areaName=(id)=>{const a=S.areas.find((x)=>x.id===id);return a?a.name:''};
/* アプリの開き先: 契約中で許可あり → アプリ / 未契約 → 紹介ページ(サーバーが決めた openUrl だけを使う。https 以外は開かない) */
function safeUrl(u){return typeof u==='string'&&/^https:[/][/]/.test(u)?u:null}
function appTile(a){
 const url=safeUrl(a.openUrl);const locked=a.contracted&&!a.allowed;
 const t=url?el('a',undefined,'card tile'):el('div',undefined,'card tile soon');
 if(url){t.href=url;t.target='_blank';t.rel='noopener noreferrer';t.style.textDecoration='none'}
 t.appendChild(el('div',a.name[0],'ic'));t.appendChild(el('b',a.name.replace(/[(].*[)]/,'')));
 t.appendChild(el('span',locked?'権限がありません(管理者に依頼)':a.contracted?'開く →':'詳しく見る →',locked?'badge gray':a.contracted?'badge ok':'badge'));return t}
function appGrid(m){
 const ps=S.apps.filter((a)=>a.product);const mine=ps.filter((a)=>a.contracted),other=ps.filter((a)=>!a.contracted);
 m.appendChild(el('h3','契約中のアプリ'));
 if(!mine.length)m.appendChild(el('p','契約中のアプリはまだありません。下の「ほかのアプリ」で紹介を見られます。','mut'));
 else{const g=el('div',undefined,'grid g4');for(const a of mine)g.appendChild(appTile(a));m.appendChild(g)}
 if(other.length){const h=el('h3','ほかのアプリ(紹介ページが開きます)');h.style.marginTop='20px';m.appendChild(h);const g=el('div',undefined,'grid g4');for(const a of other)g.appendChild(appTile(a));m.appendChild(g)}}
const NAV=[
 ['home','ホーム','H'],
 ['@領域'],
 ['area/labor','労務','労'],['area/accounting','会計','会'],['area/hr','人事','人'],['area/sales','営業','営'],['area/general','総務・法務','総'],
 ['@仕事'],['tasks','タスク','✓'],['calendar','カレンダー','日'],['files','ファイル','F'],['artifacts','成果物','成'],['apps','アプリ','A'],['team','チーム','T'],
 ['@準備中'],['soon/projects','プロジェクト','P','soon'],['soon/knowledge','ナレッジ','K','soon'],['soon/automation','自動化','自','soon'],
 ['@設定'],['connect','AI 接続','AI'],['settings','設定・使用量','設']
];
function route(){const h=(location.hash||'#/home').replace(/^#\\/?/,'').split('?')[0];return h||'home'}
function renderSide(){const cur=route();const s=$('side');s.replaceChildren();
 const ws=el('div',undefined,'ws');ws.appendChild(el('small','ワークスペース'));ws.appendChild(el('b',S.me?S.me.tenantName:''));s.appendChild(ws);
 for(const n of NAV){if(n[0][0]==='@'){s.appendChild(el('h4',n[0].slice(1)));continue}
  const b=el('button',undefined,'nv'+(cur===n[0]?' on':'')+(n[3]?' soon':''));b.appendChild(el('span',n[1]));if(n[3])b.appendChild(el('span','準備中','tag'));b.onclick=()=>go('/'+n[0]);s.appendChild(b)}}

async function loadCore(){
 const t0=new Date();const from=ymd(t0.getFullYear(),t0.getMonth(),1),to=ymd(t0.getFullYear(),t0.getMonth()+2,0);const [me,apps,areas,arts,conns,tasks,events,people]=await Promise.all([api('/api/me'),api('/api/apps'),api('/api/areas'),api('/api/artifacts'),api('/api/connections'),api('/api/tasks'),api('/api/events?from='+from+'&to='+to),api('/api/people')]);
 S.me=me.body;S.apps=apps.body.apps||[];S.areas=areas.body.areas||[];S.arts=arts.body.artifacts||[];S.conns=conns.body.connections||[];S.tasks=tasks.body.tasks||[];S.events=events.body.events||[];S.people=people.body.people||[];
 $('who').textContent=S.me.email+'('+(S.me.role==='owner'?'オーナー':S.me.role==='admin'?'管理者':'メンバー')+')'}

/* ---------- ホーム ---------- */
function pageHome(m){
 const d=new Date();m.appendChild(el('h1','今日の仕事'));m.appendChild(el('p',d.toLocaleDateString('ja-JP',{year:'numeric',month:'long',day:'numeric',weekday:'long'}),'sub'));
 const pending=S.arts.filter((a)=>a.state==='DRAFT'||a.state==='APPROVAL_INVALIDATED');
 const week=Date.now()-7*86400000;const newer=S.arts.filter((a)=>new Date(a.updatedAt).getTime()>week);
 const live=S.conns.filter((c)=>!c.revokedAt);
 const stats=el('div',undefined,'grid g4');
 const td=todayStr();const myDue=S.tasks.filter((t)=>t.status==='open'&&t.assigneeId===S.me.id&&t.dueDate&&t.dueDate<=td);const todayEv=S.events.filter((e)=>e.date===td);
 for(const x of [['今日までのタスク',myDue.length,'/tasks'],['承認待ちの成果物',pending.length,'/artifacts'],['接続中の AI',live.length,'/connect'],['今月の AI 操作',S.me.usageThisMonth+(S.me.monthlyLimit?' / '+S.me.monthlyLimit:''),'/settings']]){
  const c=el('button',undefined,'card stat');c.appendChild(el('div',x[0],'l'));c.appendChild(el('div',String(x[1]),'n'));c.onclick=()=>go(x[2]);stats.appendChild(c)}
 m.appendChild(stats);
 const steps=[[S.me.driveConnected,'保存先(Google Drive のフォルダ)を決める','AI が作った資料の保存先です。管理者が 1 回だけ設定します。','/settings'],[live.length>0,'AI(ChatGPT・Cursor など)をつなぐ','つなぎ方と接続先 URL を案内します。','/connect'],[S.arts.length>0,'AI に最初の資料づくりを頼む','「領域」から依頼文をコピーして AI に貼るだけです。','/area/general']];
 const left=steps.filter((s)=>!s[0]).length;
 if(left){const c=card('はじめかた(あと '+left+' ステップ)');for(const s of steps){const r=el('div',undefined,'step');r.appendChild(el('div',s[0]?'✓':'','chk'+(s[0]?' done':'')));const x=el('div');x.appendChild(el('b',s[1]));x.appendChild(el('div',s[2],'mut'));r.appendChild(x);if(!s[0]){const b=btn('進める',()=>go(s[3]),'act ghost');b.style.marginLeft='auto';r.appendChild(b)}c.appendChild(r)}m.appendChild(c)}
 const todo=card('今日やること');
 for(const t of myDue.slice(0,8)){const r=el('div',undefined,'step');const x=el('div');x.appendChild(el('b',t.title));x.appendChild(el('div',(t.dueDate<td?'期限超過 '+t.dueDate:'今日が期限')+(t.areaId?'・'+areaName(t.areaId):''),t.dueDate<td?'bad':'mut'));r.appendChild(x);const b=btn('完了',async()=>{await post('/api/tasks/'+encodeURIComponent(t.id),{status:'done'});await loadCore();render()},'act ghost');b.style.marginLeft='auto';r.appendChild(b);todo.appendChild(r)}
 for(const e of todayEv.slice(0,5)){const r=el('div',undefined,'step');const x=el('div');x.appendChild(el('b',(e.startTime?e.startTime+' ':'')+e.title));x.appendChild(el('div','今日の予定'+(e.scope==='private'?'(自分だけ)':''),'mut'));r.appendChild(x);todo.appendChild(r)}
 if(!pending.length&&!myDue.length&&!todayEv.length)todo.appendChild(el('p','今日の予定・期限のタスク・承認待ちの成果物はありません。','mut'));
 for(const a of pending.slice(0,6)){const r=el('div',undefined,'step');const x=el('div');x.appendChild(el('b',a.title));x.appendChild(el('div',(a.sourceClient||'AI')+' が作成・'+fmt(a.updatedAt),'mut'));r.appendChild(x);const b=btn('確認して承認',()=>go('/artifacts'));b.style.marginLeft='auto';r.appendChild(b);todo.appendChild(r)}
 m.appendChild(todo);
 const ai=card('AI アシスタント');ai.appendChild(el('p','仕事は ChatGPT や Cursor など、普段使っている AI に頼みます。OS につなぐと、AI が社内の資料を探して読み、作った資料を保存先に保存します(承認は人が行います)。','mut'));
 const chips=el('div',undefined,'chips');
 const chip=(t,fn)=>{const c=el('button',t,'chip');c.onclick=fn;chips.appendChild(c)};
 chip('資料を探す',()=>go('/files'));
 chip('文章を作る(依頼文をコピー)',async()=>{try{await navigator.clipboard.writeText('社内の資料を参考に、次の文章のたたき台を作って、成果物として保存して: ')}catch(e){}go('/connect')});
 chip('議事録をまとめる(依頼文をコピー)',async()=>{try{await navigator.clipboard.writeText('この議事録を要約して、決まったことと次のアクションを分けて、成果物として保存して: ')}catch(e){}go('/connect')});
 chip('AI をつなぐ',()=>go('/connect'));ai.appendChild(chips);m.appendChild(ai);
 const split=el('div',undefined,'split');const lp=card('仕事の領域');const rp=card('マイアプリ');const ag=el('div',undefined,'grid');
 for(const a of S.areas){const t=el('button',undefined,'card tile');t.appendChild(el('div',a.name[0],'ic'));t.appendChild(el('b',a.name));t.appendChild(el('small',a.tagline));if(!a.canView)t.appendChild(el('span','閲覧が制限されています','lock'));t.onclick=()=>go('/area/'+a.id);ag.appendChild(t)}lp.appendChild(ag);appGrid(rp);split.appendChild(lp);split.appendChild(rp);m.appendChild(split)}

/* ---------- 領域 ---------- */
function areaAdmin(m,a){
 const c=card('この領域の公開設定(オーナー・管理者)');
 c.appendChild(el('p','領域のフォルダを結び付け、閲覧できる人を絞ります。制限は画面・検索・AI(ChatGPT / Cursor)のすべてに効き、許可されていない人にはフォルダも資料も「存在しない」ものとして扱われます。オーナー・管理者は常に閲覧できます。','mut'));
 const f=el('div',undefined,'fld');const inp=el('input');inp.placeholder='この領域の Drive フォルダ ID(保存先フォルダの中)';inp.style.flex='1';inp.value=a.folderId||'';f.appendChild(inp);c.appendChild(f);
 const rl=el('label',undefined,'fld');const cb=el('input');cb.type='checkbox';cb.checked=!!a.restricted;rl.appendChild(cb);rl.appendChild(el('span','閲覧を制限する(許可したメンバーだけ)'));c.appendChild(rl);
 const box=el('div',undefined,'fld');const allowed=new Set(a.allowedUserIds||[]);
 for(const p of S.people){if(p.id===S.me.id)continue;const l=el('label',undefined,'chip');const k=el('input');k.type='checkbox';k.checked=allowed.has(p.id);k.onchange=()=>{if(k.checked)allowed.add(p.id);else allowed.delete(p.id)};l.appendChild(k);l.appendChild(el('span',' '+p.email));box.appendChild(l)}
 c.appendChild(el('h3','閲覧を許可するメンバー'));c.appendChild(S.people.length>1?box:el('p','ほかのメンバーはいません。','mut'));
 const allowedG=new Set(a.allowedGroupIds||[]);const gbox=el('div',undefined,'fld');
 for(const g of (S.groups||[])){const l=el('label',undefined,'chip');const k=el('input');k.type='checkbox';k.checked=allowedG.has(g.id);k.onchange=()=>{if(k.checked)allowedG.add(g.id);else allowedG.delete(g.id)};l.appendChild(k);l.appendChild(el('span',' '+g.name+'('+g.memberIds.length+'人)'));gbox.appendChild(l)}
 c.appendChild(el('h3','閲覧を許可するグループ(部署・チーム)'));c.appendChild(S.groups&&S.groups.length?gbox:el('p','グループはまだありません。「チーム」画面で作れます。','mut'));
 const out=el('div');
 c.appendChild(btn('保存する',async()=>{const x=await post('/api/areas/'+encodeURIComponent(a.id)+'/settings',{folderId:inp.value.trim()||null,restricted:cb.checked,allowedUserIds:[...allowed],allowedGroupIds:[...allowedG]});
  if(!x.ok){out.replaceChildren(el('p','保存できませんでした: '+({folder_not_found:'フォルダが保存先の中に見つかりません',folder_in_use:'そのフォルダは別の領域で使われています',drive_not_connected:'保存先が未設定です'}[x.body.error]||x.body.error||x.status),'bad'));return}
  await loadCore();render()}));c.appendChild(out);m.appendChild(c)}
async function pageArea(m,id){
 if(isAdmin()){const g=await api('/api/groups');S.groups=g.ok?g.body.groups:[]}
 const a=S.areas.find((x)=>x.id===id);if(!a){m.appendChild(el('p','見つかりません。'));return}
 const h=el('h1',a.name);m.appendChild(h);m.appendChild(el('p',a.tagline,'sub'));
 if(!a.canView){m.appendChild(card('閲覧が制限されています',el('p','この領域の資料は、許可されたメンバーだけが見られます。必要な場合は、オーナーまたは管理者に依頼してください。'),el('p','領域に関する予定やタスクも表示されません。','mut')));return}
 if(a.restricted)m.appendChild(el('div','この領域は閲覧が制限されています(許可されたメンバーとオーナー・管理者だけが見られます)。','notice'));
 else if(a.sensitive)m.appendChild(el('div','この領域は個人情報・機微情報を含みやすい資料です。'+(isAdmin()?'下の「公開設定」で、領域のフォルダを設定して閲覧を制限してください。':'現在は制限されていません。管理者に相談してください。'),'notice'));
 if(a.duties&&a.duties.length){const dc=card('この領域の仕事');const g=el('div',undefined,'grid g3');
  for(const d of a.duties){const app=d.appId?S.apps.find((x)=>x.id===d.appId):null;const t=el('button',undefined,'card tile'+(d.appId&&!app?' soon':''));t.appendChild(el('b',d.name));t.appendChild(el('small',d.detail));
   if(d.appId){t.appendChild(el('span',app&&app.status==='available'?'アプリを開く →':'アプリ準備中',app&&app.status==='available'?'badge ok':'badge gray'));if(app&&app.status==='available')t.onclick=()=>go('/apps')}
   else t.onclick=()=>{const p=d.name+'について、社内の資料を探して要点を整理して、成果物として保存して';navigator.clipboard.writeText(p).then(()=>{t.querySelector('small').textContent='依頼文をコピーしました'},()=>{})};
   g.appendChild(t)}dc.appendChild(g);m.appendChild(dc)}
 const g=el('div',undefined,'grid g2');
 const c1=card('AI への依頼(コピーして ChatGPT / Cursor に貼る)');for(const p of a.prompts)c1.appendChild(promptRow(p));c1.appendChild(el('p','AI が作った資料は「成果物」に下書きで保存され、人が承認するまで確定しません。','mut'));
 const c2=card('この領域の資料');const box=el('div');box.appendChild(el('p','探しています…','mut'));c2.appendChild(box);g.appendChild(c1);g.appendChild(c2);m.appendChild(g);
 const tk=S.tasks.filter((t)=>t.areaId===a.id&&t.status==='open');
 const tc=card('この領域のタスク');if(!tk.length)tc.appendChild(el('p','開いているタスクはありません。','mut'));else tc.appendChild(table(['タスク','担当','期限'],tk.slice(0,8).map((t)=>[t.title,who(t.assigneeId),t.dueDate||'-'])));tc.appendChild(btn('タスクを追加',()=>{S.newTaskArea=a.id;go('/tasks')},'act ghost'));m.appendChild(tc);
 if(isAdmin())areaAdmin(m,a);
 const seen=new Map();let fail=null;
 for(const k of a.keywords){const r=await api('/api/documents/search?area='+encodeURIComponent(a.id)+'&q='+encodeURIComponent(k));if(!r.ok){fail=r.status;break}for(const d of r.body.results||[])if(!seen.has(d.id))seen.set(d.id,d)}
 box.replaceChildren();
 if(fail){box.appendChild(el('p',fail===409?'保存先が未設定です。「設定」で保存先を決めると、資料が探せます。':'検索できませんでした。','mut'));return}
 if(!seen.size){box.appendChild(el('p','関連する資料はまだありません(探した言葉: '+a.keywords.join('・')+')。'+(a.folderConfigured?'':' 領域のフォルダは未設定です。'),'mut'))}
 else box.appendChild(table(['タイトル','更新',''],[...seen.values()].slice(0,10).map((d)=>[d.title,fmt(d.modifiedTime),btn('開く',()=>{S.q='';S.open=d.id;S.openArea=a.id;go('/files')},'act ghost')])));
 const mine=S.arts.filter((x)=>a.keywords.some((k)=>x.title.includes(k)));
 if(mine.length){c2.appendChild(el('h3','この領域の成果物'));c2.appendChild(table(['タイトル','状態'],mine.slice(0,8).map((x)=>[x.title,badgeFor(x.state)])))}}

/* ---------- タスク ---------- */
async function pageTasks(m){
 m.appendChild(el('h1','タスク'));m.appendChild(el('p','担当と期限のある仕事です。自分が担当、または自分が作ったタスクが並びます。「ホーム」の今日やることにも出ます。','sub'));
 const f=card('タスクを追加');const row=el('div',undefined,'fld');
 const ti=el('input');ti.placeholder='やること(例: 請求書を送る)';ti.style.flex='1';ti.style.minWidth='220px';
 const di=el('input');di.type='date';
 const as=el('select');for(const p of S.people){const o=el('option',p.email+(p.id===S.me.id?'(自分)':''));o.value=p.id;if(p.id===S.me.id)o.selected=true;as.appendChild(o)}
 const ar=el('select');const o0=el('option','領域なし');o0.value='';ar.appendChild(o0);for(const a of S.areas)if(a.canView){const o=el('option',a.name);o.value=a.id;if(S.newTaskArea===a.id)o.selected=true;ar.appendChild(o)}S.newTaskArea=null;
 const out=el('div');
 row.appendChild(ti);row.appendChild(di);row.appendChild(as);row.appendChild(ar);
 row.appendChild(btn('追加',async()=>{if(!ti.value.trim())return;const x=await post('/api/tasks',{title:ti.value,dueDate:di.value||undefined,assigneeId:as.value,areaId:ar.value||undefined});if(!x.ok){out.replaceChildren(el('p','追加できませんでした: '+(x.body.error||x.status),'bad'));return}await loadCore();render()}));
 f.appendChild(row);f.appendChild(out);m.appendChild(f);
 let all=false;const c=card('');const body=el('div');
 const load=async()=>{const r=await api('/api/tasks'+(all?'?scope=all':''));const ts=r.body.tasks||[];const td=todayStr();body.replaceChildren();
  if(!ts.length){body.appendChild(el('p','タスクはありません。','mut'));return}
  const open=ts.filter((t)=>t.status==='open'),done=ts.filter((t)=>t.status==='done').slice(-10);
  const rowOf=(t)=>{const tt=el('span',t.title,t.status==='done'?'tdone':'');const due=t.dueDate?el('span',t.dueDate,'badge '+(t.status==='open'&&t.dueDate<td?'warn':t.dueDate===td?'':'gray')):'-';
   const cell=el('span');cell.appendChild(btn(t.status==='done'?'戻す':'完了',async()=>{await post('/api/tasks/'+encodeURIComponent(t.id),{status:t.status==='done'?'open':'done'});await loadCore();render()},'act ghost'));
   if(t.createdBy===S.me.id||isAdmin()){const d=btn('削除',async()=>{if(!confirm('「'+t.title+'」を削除しますか?'))return;await post('/api/tasks/'+encodeURIComponent(t.id)+'/delete');await loadCore();render()},'act danger');d.style.marginLeft='6px';cell.appendChild(d)}
   return [tt,who(t.assigneeId),due,areaName(t.areaId)||'-',cell]};
  body.appendChild(table(['タスク','担当','期限','領域',''],[...open,...done].map(rowOf)))};
 if(isAdmin()){const tg=btn('全員のタスクを表示',async()=>{all=!all;tg.textContent=all?'自分のタスクだけ表示':'全員のタスクを表示';await load()},'act ghost');c.appendChild(tg)}
 c.appendChild(body);m.appendChild(c);await load()}

/* ---------- カレンダー ---------- */
const CAL={y:new Date().getFullYear(),mo:new Date().getMonth(),sel:todayStr()};
async function pageCalendar(m){
 m.appendChild(el('h1','カレンダー'));m.appendChild(el('p','全社の予定は全員に表示されます。「自分だけ」の予定は作った人だけに表示されます。期限のあるタスクも日付に出ます。','sub'));
 const first=ymd(CAL.y,CAL.mo,1),last=ymd(CAL.y,CAL.mo+1,0);
 const [er,tr]=await Promise.all([api('/api/events?from='+first+'&to='+last),api('/api/tasks')]);
 const evs=er.body.events||[];const tks=(tr.body.tasks||[]).filter((t)=>t.status==='open'&&t.dueDate&&t.dueDate>=first&&t.dueDate<=last);
 const nav=el('div',undefined,'fld');nav.appendChild(btn('‹ 前の月',()=>{CAL.mo--;if(CAL.mo<0){CAL.mo=11;CAL.y--}CAL.sel=ymd(CAL.y,CAL.mo,1);render()},'act ghost'));
 const ttl=el('h2',CAL.y+'年'+(CAL.mo+1)+'月');ttl.style.margin='0 12px';nav.appendChild(ttl);
 nav.appendChild(btn('次の月 ›',()=>{CAL.mo++;if(CAL.mo>11){CAL.mo=0;CAL.y++}CAL.sel=ymd(CAL.y,CAL.mo,1);render()},'act ghost'));
 nav.appendChild(btn('今日',()=>{const d=new Date();CAL.y=d.getFullYear();CAL.mo=d.getMonth();CAL.sel=todayStr();render()},'act ghost'));
 const c=card('');c.appendChild(nav);
 const t=el('table',undefined,'cal');const hr=el('tr');for(const w of ['日','月','火','水','木','金','土'])hr.appendChild(el('th',w));t.appendChild(hr);
 const start=new Date(CAL.y,CAL.mo,1).getDay();const td=todayStr();
 for(let w=0;w<6;w++){const tr2=el('tr');for(let d=0;d<7;d++){const dt=new Date(CAL.y,CAL.mo,1-start+w*7+d);const key=ymd(dt.getFullYear(),dt.getMonth(),dt.getDate());
   const cell=el('td',undefined,(dt.getMonth()!==CAL.mo?'out ':'')+(key===CAL.sel?'sel ':'')+(key===td?'today':''));cell.appendChild(el('span',String(dt.getDate()),'d'));
   for(const e of evs.filter((x)=>x.date===key).slice(0,3))cell.appendChild(el('span',(e.startTime?e.startTime+' ':'')+e.title,'ev'+(e.scope==='private'?' pv':'')));
   const nt=tks.filter((x)=>x.dueDate===key).length;if(nt)cell.appendChild(el('span','✓ タスク'+nt+'件','ev pv'));
   cell.onclick=()=>{CAL.sel=key;render()};tr2.appendChild(cell)}
  t.appendChild(tr2)}
 c.appendChild(t);m.appendChild(c);
 const dc=card(CAL.sel+' の予定');
 const day=evs.filter((x)=>x.date===CAL.sel);if(!day.length)dc.appendChild(el('p','予定はありません。','mut'));
 for(const e of day){const r=el('div',undefined,'step');const x=el('div');x.appendChild(el('b',(e.startTime?e.startTime+(e.endTime?'〜'+e.endTime:'')+' ':'')+e.title));x.appendChild(el('div',(e.scope==='private'?'自分だけ':'全社')+(e.areaId?'・'+areaName(e.areaId):'')+(e.notes?'・'+e.notes:''),'mut'));r.appendChild(x);
  if(e.createdBy===S.me.id||(isAdmin()&&e.scope==='company')){const b=btn('削除',async()=>{if(!confirm('「'+e.title+'」を削除しますか?'))return;await post('/api/events/'+encodeURIComponent(e.id)+'/delete');render()},'act danger');b.style.marginLeft='auto';r.appendChild(b)}dc.appendChild(r)}
 for(const k of tks.filter((x)=>x.dueDate===CAL.sel)){const r=el('div',undefined,'step');const x=el('div');x.appendChild(el('b','✓ '+k.title));x.appendChild(el('div','タスクの期限・担当 '+who(k.assigneeId),'mut'));r.appendChild(x);dc.appendChild(r)}
 dc.appendChild(el('h3','予定を追加'));
 const f=el('div',undefined,'fld');const ti=el('input');ti.placeholder='予定のタイトル';ti.style.flex='1';ti.style.minWidth='200px';
 const s1=el('input');s1.type='time';const s2=el('input');s2.type='time';
 const sc=el('select');for(const o of [['company','全社に表示'],['private','自分だけ']]){const op=el('option',o[1]);op.value=o[0];sc.appendChild(op)}
 const ar=el('select');const o0=el('option','領域なし');o0.value='';ar.appendChild(o0);for(const a of S.areas)if(a.canView){const o=el('option',a.name);o.value=a.id;ar.appendChild(o)}
 const out=el('div');
 f.appendChild(ti);f.appendChild(s1);f.appendChild(el('span','〜'));f.appendChild(s2);f.appendChild(sc);f.appendChild(ar);
 f.appendChild(btn('追加',async()=>{if(!ti.value.trim())return;const x=await post('/api/events',{title:ti.value,date:CAL.sel,startTime:s1.value||undefined,endTime:s2.value||undefined,scope:sc.value,areaId:ar.value||undefined});if(!x.ok){out.replaceChildren(el('p','追加できませんでした(時刻を確認してください): '+(x.body.error||x.status),'bad'));return}render()}));
 dc.appendChild(f);dc.appendChild(out);m.appendChild(dc)}
/* ---------- ファイル ---------- */
function pageFiles(m){
 m.appendChild(el('h1','ファイル'));m.appendChild(el('p','保存先に指定したフォルダの中の資料を、全員が同じ入口から探せます。','sub'));
 const c=card('');const row=el('div',undefined,'row');const inp=el('input');inp.placeholder='キーワード(例: 就業規則、見積)';inp.style.flex='1';inp.value=S.q||'';row.appendChild(inp);
 const res=el('div');const prev=el('pre');prev.id='prev';prev.style.display='none';
 async function open(id){const x=await api('/api/documents/'+encodeURIComponent(id));prev.style.display='block';prev.textContent=x.ok?((x.body.title?x.body.title+'\\n\\n':'')+(x.body.content??('(本文を表示できません: '+(x.body.unsupportedReason||'非対応の形式')+')'))+(x.body.truncated?'\\n…(以降は省略)':'')):'読み込めませんでした'}
 async function run(){const q=inp.value.trim();prev.style.display='none';if(!q)return;const r=await api('/api/documents/search?q='+encodeURIComponent(q));
  if(!r.ok){res.replaceChildren(el('p',r.status===409?'保存先が未設定です。「設定」から決めてください。':'検索できませんでした','bad'));return}
  const rows=r.body.results||[];if(!rows.length){res.replaceChildren(el('p','見つかりませんでした。','mut'));return}
  res.replaceChildren(table(['タイトル','更新',''],rows.map((d)=>[d.title,fmt(d.modifiedTime),btn('プレビュー',()=>open(d.id),'act ghost')])))}
 row.appendChild(btn('検索',run));c.appendChild(row);c.appendChild(res);c.appendChild(prev);m.appendChild(c);
 inp.onkeydown=(e)=>{if(e.key==='Enter')run()};
 if(S.open){const id=S.open;S.open=null;open(id)}else if(S.q)run()}

/* ---------- 成果物 ---------- */
function pageArtifacts(m){
 m.appendChild(el('h1','成果物'));m.appendChild(el('p','AI が作った資料の一覧です。AI が保存した資料は下書きで、人が承認すると確定します。','sub'));
 const c=card('');if(!S.arts.length){c.appendChild(el('p','成果物はまだありません。','mut'));m.appendChild(c);return}
 const list=[...S.arts].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
 c.appendChild(table(['タイトル','状態','作成元','版','更新',''],list.map((a)=>{const cell=el('span');if(a.url){const l=el('a','開く');l.href=a.url;l.target='_blank';l.rel='noopener noreferrer';cell.appendChild(l)}
  if(a.state==='DRAFT'||a.state==='APPROVAL_INVALIDATED'){const b=btn('承認',async()=>{if(!confirm('「'+a.title+'」を承認しますか?'))return;const x=await api('/api/artifacts/'+encodeURIComponent(a.id)+'/approve',{method:'POST'});if(!x.ok)alert('承認できませんでした: '+(x.body.error||x.status));await loadCore();render()});b.style.marginLeft='10px';cell.appendChild(b)}
  return [a.title,badgeFor(a.state),a.sourceClient,'#'+a.revisionNumber,fmt(a.updatedAt),cell]})));m.appendChild(c)}

/* ---------- アプリ ---------- */
function pageApps(m){
 m.appendChild(el('h1','アプリ'));m.appendChild(el('p','契約中のアプリはすぐ開けます。未契約のアプリは紹介ページが開きます。','sub'));appGrid(m);
 const ah=el('h2','AI につなぐ');ah.style.marginTop='28px';m.appendChild(ah);m.appendChild(el('p','AI(ChatGPT・Cursor など)につなげるアプリの手順と、AI に頼む文です。','mut'));
 for(const a of S.apps.filter((x)=>x.status==='available'&&(!x.product||x.contracted))){const c=card('');c.style.opacity=a.status==='soon'?'.6':'1';const h=el('div');h.style.cssText='display:flex;justify-content:space-between;align-items:center';h.appendChild(el('h2',a.name));h.appendChild(el('span',a.status==='available'?'利用できます':'準備中','badge '+(a.status==='available'?'ok':'gray')));c.appendChild(h);c.appendChild(el('p',a.tagline,'mut'));
  if(a.status==='available'){c.appendChild(el('h3','AI にできること'));const ul=el('ul');for(const t of a.aiCan)ul.appendChild(el('li',t));c.appendChild(ul);
   const d=el('details');d.appendChild(el('summary','つなぎ方(約3分)'));const ol=el('ol');for(const s of a.steps)ol.appendChild(el('li',s));d.appendChild(ol);if(a.note)d.appendChild(el('p',a.note,'mut'));c.appendChild(d);
   c.appendChild(el('h3','AI に送る依頼文の例'));for(const p of a.prompts)c.appendChild(promptRow(p))}
  m.appendChild(c)}}

/* ---------- AI 接続 ---------- */
function pageConnect(m){
 m.appendChild(el('h1','AI 接続'));m.appendChild(el('p','ChatGPT や Cursor を OS につなぐと、AI が社内の資料を探して読み、作った資料を保存できます。','sub'));
 const how=card('つなぎ方');how.appendChild(el('p','AI の設定で、次の URL をリモート MCP サーバーとして追加し、表示される同意画面で「許可する」を押します。'));
 const r=el('div',undefined,'row');r.appendChild(el('code',S.me.mcpUrl));r.appendChild(copyBtn(S.me.mcpUrl));how.appendChild(r);
 how.appendChild(el('h3','ChatGPT'));how.appendChild(el('p','設定 → コネクタ(開発者モード)で上の URL を追加します。※実 ChatGPT との接続は未検証です。','mut'));
 how.appendChild(el('h3','Cursor'));how.appendChild(el('p','~/.cursor/mcp.json の mcpServers に { "url": "上の URL" } を追加し、Cursor で認証を開始します(検証済み)。','mut'));m.appendChild(how);
 const c=card('接続中の AI');
 if(!S.conns.length)c.appendChild(el('p','接続中の AI はありません。','mut'));
 else c.appendChild(table(['AI','権限','接続日時','最終利用','状態',''],S.conns.map((x)=>{const b=btn('解除',async()=>{if(!confirm(x.client+' の接続を解除しますか?以降 AI は資料にアクセスできません。'))return;await api('/api/connections/'+encodeURIComponent(x.id)+'/revoke',{method:'POST'});await loadCore();render()},'act danger');b.disabled=!!x.revokedAt;
  return [x.client,(x.scopes||[]).map((s)=>s==='files:write'?'保存':'読取').join('・'),fmt(x.createdAt),fmt(x.lastUsedAt),el('span',x.revokedAt?'解除済み':'有効','badge '+(x.revokedAt?'gray':'ok')),b]})));m.appendChild(c)}

/* ---------- チーム ---------- */
function checks(items,selected){const box=el('div',undefined,'fld');const set=new Set(selected);for(const it of items){const l=el('label',undefined,'chip');const k=el('input');k.type='checkbox';k.checked=set.has(it.id);k.onchange=()=>{if(k.checked)set.add(it.id);else set.delete(it.id)};l.appendChild(k);l.appendChild(el('span',' '+it.name));box.appendChild(l)}return {box,set}}
const ERR={email_in_use:'このメールアドレスはすでに使われています',seat_limit:'契約のアカウント数の上限に達しています',INVALID:'入力を確認してください',forbidden:'この操作の権限がありません',last_owner:'最後のオーナーは変更できません'};
async function pageTeam(m){
 m.appendChild(el('h1','チーム'));m.appendChild(el('p','社員のアカウントを発行し、アカウントごとに「開けるアプリ」と「見られる領域」を決めます(オーナー・管理者のみ)。','sub'));
 const r=await api('/api/members');if(!r.ok){m.appendChild(card('',el('p','この画面はオーナー・管理者だけが表示できます。','mut')));return}
 const B=r.body;const owner=S.me.role==='owner';
 const inv=card('アカウントを発行する');
 inv.appendChild(el('p','席数: '+B.seatsUsed+(B.seatLimit!==null?' / '+B.seatLimit:'')+'。発行したアカウントは、そのメールアドレスの Google ログインで使います(ログインの仕組みは準備中。発行と権限の設定は今すぐできます)。','mut'));
 const f=el('div',undefined,'fld');const em=el('input');em.type='email';em.placeholder='社員のメールアドレス';em.style.flex='1';em.style.minWidth='240px';
 const ro=el('select');for(const o of [['member','メンバー'],['admin','管理者']]){if(o[0]==='admin'&&!owner)continue;const op=el('option',o[1]);op.value=o[0];ro.appendChild(op)}
 f.appendChild(em);f.appendChild(ro);inv.appendChild(f);
 inv.appendChild(el('h3','開けるアプリ(契約中のものから選ぶ)'));const ac=checks(B.contractedApps,B.contractedApps.map((x)=>x.id));inv.appendChild(B.contractedApps.length?ac.box:el('p','契約中のアプリはありません。','mut'));
 inv.appendChild(el('h3','見られる領域(制限中の領域)'));const rc=checks(B.restrictedAreas,[]);inv.appendChild(B.restrictedAreas.length?rc.box:el('p','制限中の領域はありません。','mut'));
 const out=el('div');
 inv.appendChild(btn('アカウントを発行',async()=>{const x=await post('/api/members',{email:em.value,role:ro.value,appAccess:[...ac.set],areaIds:[...rc.set]});if(!x.ok){out.replaceChildren(el('p','発行できませんでした: '+(ERR[x.body.error]||x.body.error||x.status),'bad'));return}render()}));inv.appendChild(out);m.appendChild(inv);
 const c=card('メンバー');const ed=el('div');
 c.appendChild(table(['メール','権限','開けるアプリ','状態',''],B.members.map((x)=>{
  const sel=el('select');for(const o of [['member','メンバー'],['admin','管理者'],['owner','オーナー']]){const op=el('option',o[1]);op.value=o[0];if(x.role===o[0])op.selected=true;sel.appendChild(op)}
  sel.onchange=async()=>{const y=await post('/api/members/'+encodeURIComponent(x.id),{role:sel.value});if(!y.ok)alert('変更できません: '+(ERR[y.body.error]||y.body.error||y.status));render()};
  const apps=x.appAccess===null?'契約中のすべて':x.appAccess.map((id)=>(B.contractedApps.find((a)=>a.id===id)||{name:id}).name).join('・')||'なし';
  const cell=el('span');
  cell.appendChild(btn('権限を編集',()=>{
   ed.replaceChildren();const k=card(x.email+' の権限');
   k.appendChild(el('h3','開けるアプリ'));const all=el('label',undefined,'fld');const ak=el('input');ak.type='checkbox';ak.checked=x.appAccess===null;all.appendChild(ak);all.appendChild(el('span',' 契約中のすべて'));k.appendChild(all);
   const ac2=checks(B.contractedApps,x.appAccess===null?B.contractedApps.map((a)=>a.id):x.appAccess);k.appendChild(ac2.box);
   k.appendChild(el('h3','見られる領域(制限中の領域)'));const rc2=checks(B.restrictedAreas,x.areaIds);k.appendChild(B.restrictedAreas.length?rc2.box:el('p','制限中の領域はありません。','mut'));
   const o2=el('div');k.appendChild(btn('保存する',async()=>{const y=await post('/api/members/'+encodeURIComponent(x.id),{appAccess:ak.checked?null:[...ac2.set],areaIds:[...rc2.set]});if(!y.ok){o2.replaceChildren(el('p','保存できませんでした: '+(ERR[y.body.error]||y.body.error||y.status),'bad'));return}render()}));
   k.appendChild(btn('閉じる',()=>ed.replaceChildren(),'act ghost'));k.appendChild(o2);ed.appendChild(k);ed.scrollIntoView()},'act ghost'));
  const b=btn(x.status==='active'?'削除':'復帰',async()=>{if(x.status==='active'&&!confirm(x.email+' を削除しますか?AI の接続も解除されます。'))return;const y=await post('/api/members/'+encodeURIComponent(x.id),{status:x.status==='active'?'removed':'active'});if(!y.ok)alert('変更できません: '+(ERR[y.body.error]||y.body.error||y.status));render()},x.status==='active'?'act danger':'act');b.style.marginLeft='6px';cell.appendChild(b);
  return [x.email,sel,apps,el('span',x.status==='active'?'有効':'削除済み','badge '+(x.status==='active'?'ok':'gray')),cell]})));
 m.appendChild(c);m.appendChild(ed);
 const gc=card('グループ(部署・チーム)');gc.appendChild(el('p','領域の閲覧を、人ごとではなくグループ単位で許可できます。1 人が複数のグループに入れます。','mut'));
 const gr=await api('/api/groups');const glist=gr.ok?gr.body.groups:[];const gout=el('div');
 gc.appendChild(table(['グループ','メンバー',''],glist.map((g)=>{const names=g.memberIds.map((id)=>(B.members.find((x)=>x.id===id)||{email:'?'}).email.split('@')[0]).join('・')||'なし';const cell=el('span');cell.appendChild(btn('編集',()=>gform(g),'act ghost'));cell.appendChild(btn('削除',async()=>{if(!confirm(g.name+' を削除しますか?領域の許可からも外れます。'))return;const y=await api('/api/groups/'+encodeURIComponent(g.id),{method:'DELETE'});if(!y.ok){alert('削除できませんでした');return}render()},'act ghost'));return [g.name,names,cell]})));
 const gf=el('div');
 function gform(g){gf.replaceChildren();const k=el('div',undefined,'card');k.appendChild(el('h3',g?g.name+' を編集':'新しいグループ'));const nm=el('input');nm.placeholder='グループ名(例: 営業部)';nm.value=g?g.name:'';nm.maxLength=40;k.appendChild(nm);const mem=new Set(g?g.memberIds:[]);const bx=el('div',undefined,'fld');for(const p of B.members.filter((x)=>x.status==='active')){const l=el('label',undefined,'chip');const c2=el('input');c2.type='checkbox';c2.checked=mem.has(p.id);c2.onchange=()=>{if(c2.checked)mem.add(p.id);else mem.delete(p.id)};l.appendChild(c2);l.appendChild(el('span',' '+p.email));bx.appendChild(l)}k.appendChild(bx);
  k.appendChild(btn('保存する',async()=>{const y=await post(g?'/api/groups/'+encodeURIComponent(g.id):'/api/groups',{name:nm.value,memberIds:[...mem]});if(!y.ok){gout.replaceChildren(el('p','保存できませんでした: '+({name_in_use:'同じ名前のグループがあります',group_limit:'グループの数が上限です',INVALID:'名前とメンバーを確認してください'}[y.body.error]||y.body.error||y.status),'bad'));return}render()}));k.appendChild(btn('閉じる',()=>gf.replaceChildren(),'act ghost'));gf.appendChild(k)}
 gc.appendChild(btn('グループを作る',()=>gform(null)));gc.appendChild(gout);gc.appendChild(gf);m.insertBefore(gc,c);
 m.appendChild(el('p','注意: ここで決める「開けるアプリ」は OS の画面での表示と開き先です。各アプリ内の権限(誰が何を操作できるか)は、アプリ側の設定が別にあります。','mut'))}
/* ---------- 設定(保存先・使用量・監査) ---------- */
/* ---------- 自分の Drive(drive.file) ---------- */
const DRIVE_ERR={denied:'許可されませんでした。もう一度お試しください。',bad_state:'確認に失敗しました。もう一度つなぎ直してください。',token_exchange_failed:'Google との接続に失敗しました。',scope_mismatch:'想定外の権限が付与されたため、接続を中止しました。',no_refresh_token:'接続を維持するための情報が得られませんでした。もう一度つなぎ直してください。',folder_create_failed:'置き場フォルダを作れませんでした。'};
function loadPickerLib(){return new Promise((ok,ng)=>{if(window.gapi&&window.google&&window.google.picker){ok();return}const s=document.createElement('script');s.src='https://apis.google.com/js/api.js';s.onload=()=>window.gapi.load('picker',{callback:ok,onerror:ng});s.onerror=ng;document.head.appendChild(s)})}
async function openPicker(msg){
 const t=await post('/api/drive/picker-token');if(!t.ok){msg.textContent='Picker を開けませんでした。再接続が必要かもしれません。';return}
 try{await loadPickerLib()}catch(e){msg.textContent='Google の選択画面を読み込めませんでした。';return}
 const g=window.google.picker;const v=new g.DocsView().setIncludeFolders(false).setSelectFolderEnabled(false);
 const p=new g.PickerBuilder().addView(v).setOAuthToken(t.body.accessToken).setDeveloperKey(t.body.apiKey).setAppId(t.body.appId).setOrigin(location.protocol+'//'+location.host).enableFeature(g.Feature.MULTISELECT_ENABLED).setCallback(async(d)=>{
  if(d.action!==g.Action.PICKED)return;
  const x=await post('/api/drive/files',{fileIds:d.docs.map((f)=>f.id)});
  if(!x.ok){msg.textContent='登録できませんでした。';return}
  if(x.body.rejected&&x.body.rejected.length)alert('登録できなかったファイルが '+x.body.rejected.length+' 件あります(フォルダ、または開けないファイルです)。');
  render()}).build();p.setVisible(true)}
async function driveCard(m){
 const c=card('自分の Drive をつなぐ(任意)');m.appendChild(c);
 const r=await api('/api/drive/connection');
 if(r.status===404){c.appendChild(el('p','この環境では、個人の Drive 接続は有効になっていません。','mut'));return}
 const d=r.body;const q=new URLSearchParams((location.hash.split('?')[1])||'');const msg=el('p','','bad');
 if(q.get('connected'))c.appendChild(el('p','Drive をつなぎました。','ok'));
 if(q.get('error'))msg.textContent=DRIVE_ERR[q.get('error')]||'接続できませんでした。';
 c.appendChild(el('p','Google アカウントの Drive のうち、このサービスが作ったファイルと、あなたが選んだファイルだけを使います。フォルダ全体や、ほかのファイルには触れません。','mut'));
 if(!d.connected){c.appendChild(btn('Google Drive をつなぐ',()=>{location.href='/drive/oauth/start'}));c.appendChild(msg);return}
 if(d.status==='needs_reauth'){c.appendChild(el('p','接続の期限が切れました。もう一度つなぎ直してください。','bad'));c.appendChild(btn('つなぎ直す',()=>{location.href='/drive/oauth/start'}))}
 else{
  c.appendChild(el('p','接続中。保存先: '+(d.activeSource==='user_oauth'?'この Drive(「Shigotoku OS」フォルダ)':'共有フォルダ方式(上の設定)')));
  if(d.activeSource!=='user_oauth')c.appendChild(btn('この Drive を保存先にする',async()=>{if(!confirm('AI が資料を保存・検索する先を、この Drive に切り替えます。よろしいですか?'))return;const x=await post('/api/drive/activate');if(x.ok){await loadCore();render()}else msg.textContent='切り替えられませんでした。'},'act ghost'));
  c.appendChild(el('h3','選んで登録したファイル(読み取り専用)'));
  if(!d.files.length)c.appendChild(el('p','まだありません。','mut'));
  for(const f of d.files){const row=el('div',undefined,'row');row.appendChild(el('span',f.name||f.id));row.appendChild(btn('登録を外す',async()=>{await api('/api/drive/files/'+encodeURIComponent(f.id),{method:'DELETE'});render()},'act ghost'));c.appendChild(row)}
  if(d.pickerAvailable)c.appendChild(btn('ファイルを選んで登録',()=>openPicker(msg)));else c.appendChild(el('p','ファイルの選択画面は、この環境ではまだ使えません。','mut'))}
 c.appendChild(btn('Drive の接続を解除',async()=>{if(!confirm('Drive の接続を解除します(ログインはそのままです)。よろしいですか?'))return;const x=await api('/api/drive/connection',{method:'DELETE'});if(x.ok){await loadCore();render()}else msg.textContent='解除できませんでした。'},'act ghost'));
 c.appendChild(msg)}
async function pageSettings(m){
 m.appendChild(el('h1','設定・使用量'));m.appendChild(el('p','保存先、AI の使用量、操作の記録を確認します。','sub'));
 if(GA_ON){const pc=card('利用状況の計測');pc.appendChild(el('p','現在: '+(gaChoice()==='granted'?'許可している':'許可していない')+'。画面の種類だけを計測し、個人情報・資料の内容は送りません。','mut'));pc.appendChild(btn(gaChoice()==='granted'?'計測を止める':'計測を許可する',()=>{gaSet(gaChoice()==='granted'?'denied':'granted');if(gaChoice()==='denied')location.reload();else render()},'act ghost'));m.appendChild(pc)}
 const sc=card('セキュリティ');
 sc.appendChild(el('p','スマートフォンの扱い・ログイン端末を管理します。端末の判定はブラウザの情報によるもので、確実な端末の制御は、会社の Google / Microsoft の端末ポリシーと併せて行ってください。','mut'));
 if(isAdmin()){const cur=await api('/api/workspace/security');const sel=el('select');for(const o of [['restrict','制限(標準): 労務・人事・会計など制限中の領域はスマホで見えない'],['allow','許可: パソコンと同じ'],['block','ブロック: スマホからは使えない']]){const op=el('option',o[1]);op.value=o[0];if((cur.body.mobilePolicy||'restrict')===o[0])op.selected=true;sel.appendChild(op)}
  const row=el('div',undefined,'fld');row.appendChild(el('b','スマートフォン'));row.appendChild(sel);row.appendChild(btn('保存',async()=>{const x=await post('/api/workspace/security',{mobilePolicy:sel.value});alert(x.ok?'保存しました':'保存できませんでした')}));sc.appendChild(row)}
 sc.appendChild(btn('自分の全端末からログアウト',async()=>{if(!confirm('すべての端末でログアウトします(AI の接続も解除されます)。よろしいですか?'))return;await post('/api/members/me/signout');location.href='/app'},'act ghost'));
 m.appendChild(sc); const f=card('保存先(Google Drive)');m.appendChild(f);
 const r=await api('/api/workspace/folder');const b=r.body;
 f.appendChild(el('p',b.folderId?'登録済みのフォルダ ID: '+b.folderId:'保存先フォルダは未登録です。'));
 f.appendChild(el('p','手順: ① Drive に保存用フォルダを作る → ② 次のアドレスに「編集者」で共有する → ③ フォルダ ID を入力して確認ファイルを置く → ④「確認する」。','mut'));
 f.appendChild(el('p',b.shareWith?'共有先: '+b.shareWith:'共有先アドレスは未設定です(管理者が設定します)。'));
 if(isAdmin()){const row=el('div',undefined,'row');const inp=el('input');inp.placeholder='フォルダ ID';inp.style.flex='1';const out=el('div');
  row.appendChild(inp);row.appendChild(btn('確認ファイル名を発行',async()=>{const x=await post('/api/workspace/folder/challenge',{folderId:inp.value.trim()});
   if(!x.ok){out.replaceChildren(el('p','失敗しました: '+(x.body.error||x.status),'bad'));return}
   out.replaceChildren(el('p','フォルダに、次の名前の空ファイルを作成してください: '+x.body.markerFileName),btn('確認する',async()=>{const y=await api('/api/workspace/folder/verify',{method:'POST'});if(!y.ok){out.replaceChildren(el('p','確認できませんでした: '+(y.body.error||y.status),'bad'));return}await loadCore();render()}))}));
  f.appendChild(row);f.appendChild(out)}else f.appendChild(el('p','保存先の設定はオーナー・管理者が行います。','mut'));
 await driveCard(m);
 const u=await api('/api/usage');const uc=card('使用量');m.appendChild(uc);
 if(!u.ok){uc.appendChild(el('p','オーナー・管理者のみ表示できます。','mut'));return}
 uc.appendChild(el('p','AI からの操作回数(月ごと)。上限: '+(u.body.monthlyLimit??'-'),'mut'));uc.appendChild(table(['月','回数'],(u.body.months||[]).map((x)=>[x.period,x.count])));
 const a=await api('/api/audit');const ev=a.body.events||[];const ac=card('操作の記録(監査ログ)');m.appendChild(ac);ac.appendChild(el('p',(a.body.note||'')+'(秘密情報は記録されません)','mut'));
 ac.appendChild(ev.length?table(['日時','出来事','詳細'],ev.map((e)=>[fmt(e.ts),e.event,Object.entries(e).filter((kv)=>!['ts','event','tenant_id'].includes(kv[0])).map((kv)=>kv[0]+'='+kv[1]).join(' ')])):el('p','まだありません。','mut'))}

/* ---------- 準備中 ---------- */
const SOON={projects:['プロジェクト','案件ごとの資料・タスクのまとまり。準備中です。'],knowledge:['ナレッジ','社内の知識の蓄積。現在は「ファイル」で保存先の資料を探せます。'],automation:['自動化','定型業務の自動化。AI の無人実行は、契約条件と費用上限を確認するまで行いません。']};
function pageSoon(m,k){const s=SOON[k]||['準備中','準備中です。'];m.appendChild(el('h1',s[0]));m.appendChild(el('p','準備中','sub'));m.appendChild(card('',el('p',s[1])))}

${gaId ? GA_JS : GA_STUB}
/* ---------- ルーティング ---------- */
async function render(){const r=route();renderSide();const m=$('main');m.replaceChildren();
 try{
  if(r==='home')pageHome(m);else if(r.startsWith('area/'))await pageArea(m,r.slice(5));else if(r==='tasks')await pageTasks(m);else if(r==='calendar')await pageCalendar(m);else if(r==='files')pageFiles(m);else if(r==='artifacts')pageArtifacts(m);else if(r==='apps')pageApps(m);
  else if(r==='connect')pageConnect(m);else if(r==='team')await pageTeam(m);else if(r==='settings'||r==='drive')await pageSettings(m);else if(r.startsWith('soon/'))pageSoon(m,r.slice(5));else pageHome(m)
 }catch(e){if(String(e.message)!=='unauthorized')m.appendChild(el('p','表示できませんでした。再読み込みしてください。','bad'))}
 window.scrollTo(0,0);fitCols();gaView()}
function fitCols(){const m=$('main');m.style.columnCount='';m.style.columns='';const rem=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;const max=Math.max(1,Math.floor(m.clientWidth/(20*rem)));const n=[...m.children].filter((c)=>c.classList.contains('card')&&getComputedStyle(c).columnSpan!=='all').length;m.style.columnCount=String(Math.max(1,Math.min(n||1,max,4)))}
window.addEventListener('resize',fitCols);
window.addEventListener('hashchange',render);
$('logo').onclick=()=>go('/home');
$('gq').onkeydown=(e)=>{if(e.key==='Enter'){S.q=e.target.value.trim();if(route()==='files')render();else go('/files')}};
lo.onclick=async()=>{await post('/logout');location.href='/login'};fetch('/login',{method:'HEAD'}).then((r)=>{if(r.ok)lo.style.display=''}).catch(()=>{});
gaLoad();gaBanner();
(async()=>{try{await loadCore();await render()}catch(e){}})();
</script></body></html>`;
}
