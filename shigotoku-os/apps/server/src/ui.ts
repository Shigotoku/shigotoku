/**
 * 一般ユーザー向け OS 画面(1 ページ・サイドバー型)。既存の /api/* を呼ぶだけで、画面側に権限判断を持たせない。
 * - 表示データはすべて textContent で描画する(HTML として解釈しない = XSS 対策)。
 * - POST には X-Requested-With: shigotoku を付ける(サーバー側が検査する CSRF 対策)。
 * - 実装済みの機能だけを動くように見せる。未実装(タスク・カレンダー等)は「準備中」と明示する。
 * - 注意: この文字列は TS のテンプレートリテラル。中にバッククォートと「$」+「{」を書かないこと。
 */
export function appHtml(): string {
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shigotoku OS</title>
<style>
:root{--b50:#eff6ff;--b100:#dbeafe;--b200:#bfdbfe;--b500:#3b82f6;--b600:#2563eb;--b700:#1d4ed8;--v500:#8b5cf6;--fg:#111827;--mut:#6b7280;--line:#e5e7eb;--bg:#f8fafc;--ok:#059669;--bad:#dc2626;--warn:#b45309;--r:14px}
*{box-sizing:border-box}html,body{height:100%}
body{margin:0;font:15px/1.65 Inter,"Noto Sans JP","Hiragino Sans","Yu Gothic",system-ui,sans-serif;color:var(--fg);background:var(--bg);-webkit-font-smoothing:antialiased;word-break:keep-all;line-break:strict;overflow-wrap:break-word}
.shell{display:grid;grid-template-columns:240px 1fr;grid-template-rows:60px 1fr;min-height:100%}
header{grid-column:1/3;background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:16px;padding:0 20px;position:sticky;top:0;z-index:5}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px;color:var(--fg);cursor:pointer;white-space:nowrap}
.logo i{width:30px;height:30px;border-radius:9px;background:linear-gradient(135deg,var(--b500),var(--v500));display:inline-block}
.gsearch{flex:1;max-width:520px;margin-left:12px;display:flex;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:0 14px}
.gsearch input{border:0;background:none;padding:9px 6px;flex:1;font:inherit;outline:none;min-width:0}
.gsearch:focus-within{border-color:var(--b500);box-shadow:0 0 0 3px var(--b100)}
.who{margin-left:auto;color:var(--mut);font-size:13px;text-align:right}
aside{background:#fff;border-right:1px solid var(--line);padding:16px 12px;overflow:auto;position:sticky;top:60px;height:calc(100vh - 60px)}
.ws{padding:6px 10px 14px;border-bottom:1px solid var(--line);margin-bottom:10px}.ws small{display:block;color:var(--mut);font-size:12px}.ws b{font-size:15px}
aside h4{margin:14px 10px 4px;font-size:12px;color:var(--mut);font-weight:600;letter-spacing:.04em}
.nv{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;cursor:pointer;color:#374151;border:0;background:none;width:100%;font:inherit;text-align:left}
.nv:hover{background:var(--b50)}.nv.on{background:var(--b50);color:var(--b700);font-weight:600}
.nv .dot{width:22px;height:22px;border-radius:7px;background:var(--b100);color:var(--b700);display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex:none}
.nv.soon{color:#9ca3af}.nv.soon .dot{background:#f3f4f6;color:#9ca3af}.nv .tag{margin-left:auto;font-size:11px;color:#9ca3af;border:1px solid var(--line);border-radius:999px;padding:0 7px}
main{padding:28px;min-width:0;max-width:1100px;width:100%}
h1{margin:0 0 4px;font-size:24px}h2{margin:0 0 12px;font-size:17px}h3{margin:16px 0 6px;font-size:14px;color:#374151}
.sub{color:var(--mut);margin:0 0 20px}
.grid{display:grid;gap:14px}.g4{grid-template-columns:repeat(4,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g2{grid-template-columns:repeat(2,1fr)}.g5{grid-template-columns:repeat(5,1fr)}
.card{background:#fff;border:1px solid var(--line);border-radius:var(--r);padding:18px;margin-bottom:14px}.grid .card{margin-bottom:0}
.stat{display:block;text-align:left;cursor:pointer;font:inherit;color:inherit}.stat:hover{border-color:var(--b200);box-shadow:0 4px 14px rgba(37,99,235,.08)}
.stat .l{color:var(--mut);font-size:13px}.stat .n{font-size:30px;font-weight:700;line-height:1.3}
.tile{display:flex;flex-direction:column;gap:6px;cursor:pointer;text-align:left;font:inherit;color:inherit}.tile:hover{border-color:var(--b200);box-shadow:0 4px 14px rgba(37,99,235,.08)}
.tile .ic{width:36px;height:36px;border-radius:10px;background:var(--b50);color:var(--b600);display:flex;align-items:center;justify-content:center;font-weight:700}
.tile small{color:var(--mut)}.tile.soon{opacity:.55;cursor:default}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}th{color:var(--mut);font-weight:500}
button.act,.btn{background:var(--b600);color:#fff;border:0;border-radius:10px;padding:7px 14px;cursor:pointer;font:inherit}
button.act:hover{background:var(--b700)}button.ghost{background:#fff;color:var(--b700);border:1px solid var(--b200)}button.danger{background:var(--bad)}
button:disabled{opacity:.5;cursor:default}
code{background:var(--b50);color:#1e3a8a;padding:3px 8px;border-radius:6px;word-break:break-all}
input,select{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:#fff}input:focus,select:focus{outline:none;border-color:var(--b500);box-shadow:0 0 0 3px var(--b100)}
.mut{color:var(--mut)}.ok{color:var(--ok)}.bad{color:var(--bad)}
.badge{display:inline-block;font-size:12px;border-radius:999px;padding:1px 9px;background:var(--b50);color:var(--b700)}.badge.ok{background:#ecfdf5;color:var(--ok)}.badge.warn{background:#fffbeb;color:var(--warn)}.badge.gray{background:#f3f4f6;color:#6b7280}
.notice{background:#fffbeb;border:1px solid #fde68a;color:#78350f;border-radius:12px;padding:10px 14px;margin:0 0 14px;font-size:14px}
.row{display:flex;gap:10px;align-items:center;margin:6px 0}.row code{flex:1}
.step{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--line)}.step:last-child{border:0}
.chk{width:24px;height:24px;border-radius:50%;border:2px solid var(--b200);flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px}.chk.done{background:var(--ok);border-color:var(--ok)}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.chip{border:1px solid var(--line);background:#fff;border-radius:999px;padding:5px 14px;cursor:pointer;font:inherit}.chip:hover{border-color:var(--b500);color:var(--b700)}
pre#prev{white-space:pre-wrap;background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:14px;max-height:460px;overflow:auto}
@media(max-width:900px){.shell{grid-template-columns:1fr}header{grid-column:1}aside{position:static;height:auto;display:flex;overflow-x:auto;padding:8px;border-right:0;border-bottom:1px solid var(--line);gap:4px}aside h4,.ws{display:none}.nv{width:auto;white-space:nowrap}.g4,.g5{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:1fr 1fr}.g2{grid-template-columns:1fr}main{padding:16px}.gsearch{display:none}}
</style></head><body>
<div class="shell">
<header><div class="logo" id="logo"><i></i>Shigotoku OS</div><div class="gsearch"><span class="mut">&#128269;</span><input id="gq" placeholder="資料を探す(保存先のフォルダの中を検索します)"></div><div class="who" id="who">読み込み中…</div></header>
<aside id="side"></aside>
<main id="main"></main>
</div>
<script>
const $=(id)=>document.getElementById(id);
const H={'X-Requested-With':'shigotoku'};
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined&&text!==null)e.textContent=text;if(cls)e.className=cls;return e};
const S={me:null,apps:[],areas:[],arts:[],conns:[],q:'',open:null};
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

const NAV=[
 ['home','ホーム','H'],
 ['@領域'],
 ['area/labor','労務','労'],['area/accounting','会計','会'],['area/hr','人事','人'],['area/sales','営業','営'],['area/general','総務・法務','総'],
 ['@仕事'],['files','ファイル','F'],['artifacts','成果物','成'],['apps','アプリ','A'],['team','チーム','T'],
 ['@準備中'],['soon/tasks','タスク','✓','soon'],['soon/calendar','カレンダー','日','soon'],['soon/projects','プロジェクト','P','soon'],['soon/knowledge','ナレッジ','K','soon'],['soon/automation','自動化','自','soon'],
 ['@設定'],['connect','AI 接続','AI'],['settings','設定・使用量','設']
];
function route(){const h=(location.hash||'#/home').replace(/^#\\/?/,'');return h||'home'}
function renderSide(){const cur=route();const s=$('side');s.replaceChildren();
 const ws=el('div',undefined,'ws');ws.appendChild(el('small','ワークスペース'));ws.appendChild(el('b',S.me?S.me.tenantName:''));s.appendChild(ws);
 for(const n of NAV){if(n[0][0]==='@'){s.appendChild(el('h4',n[0].slice(1)));continue}
  const b=el('button',undefined,'nv'+(cur===n[0]?' on':'')+(n[3]?' soon':''));b.appendChild(el('span',n[2],'dot'));b.appendChild(el('span',n[1]));if(n[3])b.appendChild(el('span','準備中','tag'));b.onclick=()=>go('/'+n[0]);s.appendChild(b)}}

async function loadCore(){
 const [me,apps,areas,arts,conns]=await Promise.all([api('/api/me'),api('/api/apps'),api('/api/areas'),api('/api/artifacts'),api('/api/connections')]);
 S.me=me.body;S.apps=apps.body.apps||[];S.areas=areas.body.areas||[];S.arts=arts.body.artifacts||[];S.conns=conns.body.connections||[];
 $('who').textContent=S.me.email+'('+(S.me.role==='owner'?'オーナー':S.me.role==='admin'?'管理者':'メンバー')+')'}

/* ---------- ホーム ---------- */
function pageHome(m){
 const d=new Date();m.appendChild(el('h1','今日の仕事'));m.appendChild(el('p',d.toLocaleDateString('ja-JP',{year:'numeric',month:'long',day:'numeric',weekday:'long'}),'sub'));
 const pending=S.arts.filter((a)=>a.state==='DRAFT'||a.state==='APPROVAL_INVALIDATED');
 const week=Date.now()-7*86400000;const newer=S.arts.filter((a)=>new Date(a.updatedAt).getTime()>week);
 const live=S.conns.filter((c)=>!c.revokedAt);
 const stats=el('div',undefined,'grid g4');
 for(const x of [['承認待ちの成果物',pending.length,'/artifacts'],['今週の新しい成果物',newer.length,'/artifacts'],['接続中の AI',live.length,'/connect'],['今月の AI 操作',S.me.usageThisMonth+(S.me.monthlyLimit?' / '+S.me.monthlyLimit:''),'/settings']]){
  const c=el('button',undefined,'card stat');c.appendChild(el('div',x[0],'l'));c.appendChild(el('div',String(x[1]),'n'));c.onclick=()=>go(x[2]);stats.appendChild(c)}
 m.appendChild(stats);const gap=el('div');gap.style.height='14px';m.appendChild(gap);
 const steps=[[S.me.driveConnected,'保存先(Google Drive のフォルダ)を決める','AI が作った資料の保存先です。管理者が 1 回だけ設定します。','/settings'],[live.length>0,'AI(ChatGPT・Cursor など)をつなぐ','つなぎ方と接続先 URL を案内します。','/connect'],[S.arts.length>0,'AI に最初の資料づくりを頼む','「領域」から依頼文をコピーして AI に貼るだけです。','/area/general']];
 const left=steps.filter((s)=>!s[0]).length;
 if(left){const c=card('はじめかた(あと '+left+' ステップ)');for(const s of steps){const r=el('div',undefined,'step');r.appendChild(el('div',s[0]?'✓':'','chk'+(s[0]?' done':'')));const x=el('div');x.appendChild(el('b',s[1]));x.appendChild(el('div',s[2],'mut'));r.appendChild(x);if(!s[0]){const b=btn('進める',()=>go(s[3]),'act ghost');b.style.marginLeft='auto';r.appendChild(b)}c.appendChild(r)}m.appendChild(c)}
 const todo=card('今日やること');
 if(!pending.length)todo.appendChild(el('p','承認待ちの成果物はありません。AI が資料を保存すると、ここに並びます。','mut'));
 for(const a of pending.slice(0,6)){const r=el('div',undefined,'step');const x=el('div');x.appendChild(el('b',a.title));x.appendChild(el('div',(a.sourceClient||'AI')+' が作成・'+fmt(a.updatedAt),'mut'));r.appendChild(x);const b=btn('確認して承認',()=>go('/artifacts'));b.style.marginLeft='auto';r.appendChild(b);todo.appendChild(r)}
 m.appendChild(todo);
 const ai=card('AI アシスタント');ai.appendChild(el('p','仕事は ChatGPT や Cursor など、普段使っている AI に頼みます。OS につなぐと、AI が社内の資料を探して読み、作った資料を保存先に保存します(承認は人が行います)。','mut'));
 const chips=el('div',undefined,'chips');
 const chip=(t,fn)=>{const c=el('button',t,'chip');c.onclick=fn;chips.appendChild(c)};
 chip('資料を探す',()=>go('/files'));
 chip('文章を作る(依頼文をコピー)',async()=>{try{await navigator.clipboard.writeText('社内の資料を参考に、次の文章のたたき台を作って、成果物として保存して: ')}catch(e){}go('/connect')});
 chip('議事録をまとめる(依頼文をコピー)',async()=>{try{await navigator.clipboard.writeText('この議事録を要約して、決まったことと次のアクションを分けて、成果物として保存して: ')}catch(e){}go('/connect')});
 chip('AI をつなぐ',()=>go('/connect'));ai.appendChild(chips);m.appendChild(ai);
 m.appendChild(el('h2','仕事の領域'));const ag=el('div',undefined,'grid g5');
 for(const a of S.areas){const t=el('button',undefined,'card tile');t.appendChild(el('div',a.name[0],'ic'));t.appendChild(el('b',a.name));t.appendChild(el('small',a.tagline));t.onclick=()=>go('/area/'+a.id);ag.appendChild(t)}m.appendChild(ag);
 const h=el('h2','マイアプリ');h.style.marginTop='24px';m.appendChild(h);const pg=el('div',undefined,'grid g4');
 for(const a of S.apps){const t=el('button',undefined,'card tile'+(a.status==='soon'?' soon':''));t.appendChild(el('div',a.name[0],'ic'));t.appendChild(el('b',a.name.replace(/\\(.*\\)/,'')));t.appendChild(el('small',a.status==='available'?'AI につなげます':'準備中'));if(a.status==='available')t.onclick=()=>go('/apps');pg.appendChild(t)}m.appendChild(pg)}

/* ---------- 領域 ---------- */
async function pageArea(m,id){
 const a=S.areas.find((x)=>x.id===id);if(!a){m.appendChild(el('p','見つかりません。'));return}
 m.appendChild(el('h1',a.name));m.appendChild(el('p',a.tagline,'sub'));
 if(a.sensitive)m.appendChild(el('div','この領域は個人情報・機微情報を含みやすい資料です。現在は、保存先に指定したフォルダ全体がワークスペースの全員から見えます(領域ごとの閲覧制限は未実装)。機微な資料は、閲覧を絞ったフォルダに分け、AI に渡す前に取り扱いルールを確認してください。','notice'));
 const g=el('div',undefined,'grid g2');
 const c1=card('AI への依頼(コピーして ChatGPT / Cursor に貼る)');for(const p of a.prompts)c1.appendChild(promptRow(p));c1.appendChild(el('p','AI が作った資料は「成果物」に下書きで保存され、人が承認するまで確定しません。','mut'));
 const c2=card('この領域の資料');const box=el('div');box.appendChild(el('p','探しています…','mut'));c2.appendChild(box);g.appendChild(c1);g.appendChild(c2);m.appendChild(g);
 const seen=new Map();let fail=null;
 for(const k of a.keywords){const r=await api('/api/documents/search?q='+encodeURIComponent(k));if(!r.ok){fail=r.status;break}for(const d of r.body.results||[])if(!seen.has(d.id))seen.set(d.id,d)}
 box.replaceChildren();
 if(fail){box.appendChild(el('p',fail===409?'保存先が未設定です。「設定」で保存先を決めると、資料が探せます。':'検索できませんでした。','mut'));return}
 if(!seen.size){box.appendChild(el('p','関連する資料はまだありません(探した言葉: '+a.keywords.join('・')+')。','mut'))}
 else box.appendChild(table(['タイトル','更新',''],[...seen.values()].slice(0,10).map((d)=>[d.title,fmt(d.modifiedTime),btn('開く',()=>{S.q='';S.open=d.id;go('/files')},'act ghost')])));
 const mine=S.arts.filter((x)=>a.keywords.some((k)=>x.title.includes(k)));
 if(mine.length){c2.appendChild(el('h3','この領域の成果物'));c2.appendChild(table(['タイトル','状態'],mine.slice(0,8).map((x)=>[x.title,badgeFor(x.state)])))}}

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
 m.appendChild(el('h1','アプリ'));m.appendChild(el('p','シゴトクのアプリを AI につなげて使えます。つなぎ方と「AI に頼む文」を見られます。','sub'));
 for(const a of S.apps){const c=card('');c.style.opacity=a.status==='soon'?'.6':'1';const h=el('div');h.style.cssText='display:flex;justify-content:space-between;align-items:center';h.appendChild(el('h2',a.name));h.appendChild(el('span',a.status==='available'?'利用できます':'準備中','badge '+(a.status==='available'?'ok':'gray')));c.appendChild(h);c.appendChild(el('p',a.tagline,'mut'));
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
async function pageTeam(m){
 m.appendChild(el('h1','チーム'));m.appendChild(el('p','メンバーと権限を管理します(オーナー・管理者のみ)。削除すると、そのメンバーの AI 接続もすべて解除されます。','sub'));
 const c=card('');m.appendChild(c);const r=await api('/api/members');if(!r.ok){c.appendChild(el('p','この画面はオーナー・管理者だけが表示できます。','mut'));return}
 c.appendChild(table(['メール','権限','状態',''],(r.body.members||[]).map((x)=>{const sel=el('select');for(const o of [['member','メンバー'],['admin','管理者'],['owner','オーナー']]){const op=el('option',o[1]);op.value=o[0];if(x.role===o[0])op.selected=true;sel.appendChild(op)}
  sel.onchange=async()=>{const y=await post('/api/members/'+encodeURIComponent(x.id),{role:sel.value});if(!y.ok)alert('変更できません: '+(y.body.error||y.status));render()};
  const b=btn(x.status==='active'?'削除':'復帰',async()=>{if(x.status==='active'&&!confirm(x.email+' を削除しますか?AI の接続も解除されます。'))return;const y=await post('/api/members/'+encodeURIComponent(x.id),{status:x.status==='active'?'removed':'active'});if(!y.ok)alert('変更できません: '+(y.body.error||y.status));render()},x.status==='active'?'act danger':'act');
  return [x.email,sel,el('span',x.status==='active'?'有効':'削除済み','badge '+(x.status==='active'?'ok':'gray')),b]})))}

/* ---------- 設定(保存先・使用量・監査) ---------- */
async function pageSettings(m){
 m.appendChild(el('h1','設定・使用量'));m.appendChild(el('p','保存先、AI の使用量、操作の記録を確認します。','sub'));
 const f=card('保存先(Google Drive)');m.appendChild(f);
 const r=await api('/api/workspace/folder');const b=r.body;
 f.appendChild(el('p',b.folderId?'登録済みのフォルダ ID: '+b.folderId:'保存先フォルダは未登録です。'));
 f.appendChild(el('p','手順: ① Drive に保存用フォルダを作る → ② 次のアドレスに「編集者」で共有する → ③ フォルダ ID を入力して確認ファイルを置く → ④「確認する」。','mut'));
 f.appendChild(el('p',b.shareWith?'共有先: '+b.shareWith:'共有先アドレスは未設定です(管理者が設定します)。'));
 if(isAdmin()){const row=el('div',undefined,'row');const inp=el('input');inp.placeholder='フォルダ ID';inp.style.flex='1';const out=el('div');
  row.appendChild(inp);row.appendChild(btn('確認ファイル名を発行',async()=>{const x=await post('/api/workspace/folder/challenge',{folderId:inp.value.trim()});
   if(!x.ok){out.replaceChildren(el('p','失敗しました: '+(x.body.error||x.status),'bad'));return}
   out.replaceChildren(el('p','フォルダに、次の名前の空ファイルを作成してください: '+x.body.markerFileName),btn('確認する',async()=>{const y=await api('/api/workspace/folder/verify',{method:'POST'});if(!y.ok){out.replaceChildren(el('p','確認できませんでした: '+(y.body.error||y.status),'bad'));return}await loadCore();render()}))}));
  f.appendChild(row);f.appendChild(out)}else f.appendChild(el('p','保存先の設定はオーナー・管理者が行います。','mut'));
 const u=await api('/api/usage');const uc=card('使用量');m.appendChild(uc);
 if(!u.ok){uc.appendChild(el('p','オーナー・管理者のみ表示できます。','mut'));return}
 uc.appendChild(el('p','AI からの操作回数(月ごと)。上限: '+(u.body.monthlyLimit??'-'),'mut'));uc.appendChild(table(['月','回数'],(u.body.months||[]).map((x)=>[x.period,x.count])));
 const a=await api('/api/audit');const ev=a.body.events||[];const ac=card('操作の記録(監査ログ)');m.appendChild(ac);ac.appendChild(el('p',(a.body.note||'')+'(秘密情報は記録されません)','mut'));
 ac.appendChild(ev.length?table(['日時','出来事','詳細'],ev.map((e)=>[fmt(e.ts),e.event,Object.entries(e).filter((kv)=>!['ts','event','tenant_id'].includes(kv[0])).map((kv)=>kv[0]+'='+kv[1]).join(' ')])):el('p','まだありません。','mut'))}

/* ---------- 準備中 ---------- */
const SOON={tasks:['タスク','担当・期限つきの仕事の管理。現在は「成果物」の承認待ちが「今日やること」に出ます。'],calendar:['カレンダー','予定の共有。準備中です。'],projects:['プロジェクト','案件ごとの資料・タスクのまとまり。準備中です。'],knowledge:['ナレッジ','社内の知識の蓄積。現在は「ファイル」で保存先の資料を探せます。'],automation:['自動化','定型業務の自動化。AI の無人実行は、契約条件と費用上限を確認するまで行いません。']};
function pageSoon(m,k){const s=SOON[k]||['準備中','準備中です。'];m.appendChild(el('h1',s[0]));m.appendChild(el('p','準備中','sub'));m.appendChild(card('',el('p',s[1])))}

/* ---------- ルーティング ---------- */
async function render(){const r=route();renderSide();const m=$('main');m.replaceChildren();
 try{
  if(r==='home')pageHome(m);else if(r.startsWith('area/'))await pageArea(m,r.slice(5));else if(r==='files')pageFiles(m);else if(r==='artifacts')pageArtifacts(m);else if(r==='apps')pageApps(m);
  else if(r==='connect')pageConnect(m);else if(r==='team')await pageTeam(m);else if(r==='settings')await pageSettings(m);else if(r.startsWith('soon/'))pageSoon(m,r.slice(5));else pageHome(m)
 }catch(e){if(String(e.message)!=='unauthorized')m.appendChild(el('p','表示できませんでした。再読み込みしてください。','bad'))}
 window.scrollTo(0,0)}
window.addEventListener('hashchange',render);
$('logo').onclick=()=>go('/home');
$('gq').onkeydown=(e)=>{if(e.key==='Enter'){S.q=e.target.value.trim();if(route()==='files')render();else go('/files')}};
(async()=>{try{await loadCore();await render()}catch(e){}})();
</script></body></html>`;
}
