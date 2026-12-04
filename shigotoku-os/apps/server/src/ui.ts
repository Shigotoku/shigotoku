/**
 * 一般ユーザー向け OS 画面(1 ページ。既存の /api/* を呼ぶだけで、画面側に権限判断を持たせない)。
 * - 表示するデータはすべて textContent で描画する(HTML として解釈しない = XSS 対策)。
 * - POST には X-Requested-With: shigotoku を付ける(サーバー側が検査する CSRF 対策)。
 * - 未実装の機能(メンバー管理・使用量・監査ログ・ファイル検索)は「準備中」と明示し、動くように見せない。
 */
export function appHtml(): string {
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shigotoku OS</title>
<style>
:root{--fg:#1a1a1a;--mut:#667;--line:#e3e3e8;--bg:#f6f6f9;--acc:#2f5bff;--bad:#c62828;--ok:#1b7f3b}
*{box-sizing:border-box}body{margin:0;font:15px/1.6 system-ui,"Hiragino Sans","Yu Gothic",sans-serif;color:var(--fg);background:var(--bg)}
header{background:#fff;border-bottom:1px solid var(--line);padding:12px 20px;display:flex;justify-content:space-between;align-items:center}
header b{font-size:17px}nav{display:flex;gap:4px;flex-wrap:wrap;padding:10px 20px 0;background:#fff;border-bottom:1px solid var(--line)}
nav button{border:0;background:none;padding:10px 14px;cursor:pointer;font:inherit;color:var(--mut);border-bottom:3px solid transparent}
nav button[aria-selected=true]{color:var(--acc);border-bottom-color:var(--acc);font-weight:600}
main{max-width:920px;margin:20px auto;padding:0 16px}section{display:none}section.on{display:block}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:14px}
h2{margin:0 0 10px;font-size:17px}h3{margin:14px 0 6px;font-size:15px}table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}th{color:var(--mut);font-weight:500}
button.act{background:var(--acc);color:#fff;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit}
button.danger{background:var(--bad)}code{background:#eef;padding:2px 6px;border-radius:4px;word-break:break-all}
.mut{color:var(--mut)}.ok{color:var(--ok)}.bad{color:var(--bad)}.soon{opacity:.6}
</style></head><body>
<header><b>Shigotoku OS</b><span id="who" class="mut">読み込み中…</span></header>
<nav id="tabs" role="tablist"></nav>
<main>
<section id="apps"><div class="card"><h2>アプリ</h2><p class="mut">シゴトクのアプリを、AI(ChatGPT など)につなげて使えます。アプリを選ぶと、つなぎ方と「AIに頼む文」が見られます。</p><div id="applist"></div></div></section>
<section id="dashboard"><div class="card"><h2>ダッシュボード</h2><div id="dash"></div></div></section>
<section id="storage"><div class="card"><h2>保存先(Google Drive)</h2><div id="folder"></div></div></section>
<section id="connect"><div class="card"><h2>ChatGPT / Cursor を接続する</h2><div id="howto"></div></div>
<div class="card"><h2>接続中の AI</h2><div id="conns"></div></div></section>
<section id="artifacts"><div class="card"><h2>成果物ライブラリ</h2><div id="arts"></div></div></section>
<section id="members"><div class="card"><h2>メンバーと権限</h2><p class="mut">owner / admin だけが見られます。削除すると、そのメンバーの AI 接続もすべて解除されます。</p><div id="memb"></div></div></section>
<section id="usage"><div class="card"><h2>使用量</h2><div id="usg"></div></div><div class="card"><h2>監査ログ</h2><div id="aud"></div></div></section>
<section id="search"><div class="card"><h2>ファイル検索・プレビュー</h2><p class="mut">保存先に指定したフォルダの中だけを検索します。</p><div><input id="q" placeholder="キーワード" style="padding:6px;width:60%"> <button id="qgo" class="act">検索</button></div><div id="qres" style="margin-top:10px"></div><pre id="prev" style="white-space:pre-wrap;background:#fafafa;border:1px solid var(--line);border-radius:6px;padding:10px;display:none;max-height:420px;overflow:auto"></pre></div></section>
</main>
<script>
const $=(id)=>document.getElementById(id);
const H={'X-Requested-With':'shigotoku'};
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const TABS=[['apps','アプリ'],['dashboard','ダッシュボード'],['storage','保存先'],['connect','AI 接続'],['artifacts','成果物'],['members','メンバー'],['usage','使用量・監査'],['search','検索']];
function show(id){for(const [k] of TABS){$(k).classList.toggle('on',k===id)}for(const b of $('tabs').children)b.setAttribute('aria-selected',String(b.dataset.id===id));if(location.hash!=='#'+id)history.replaceState(null,'','#'+id)}
for(const [k,label] of TABS){const b=el('button',label);b.dataset.id=k;b.setAttribute('role','tab');b.onclick=()=>show(k);$('tabs').appendChild(b)}
async function api(path,opt){const r=await fetch(path,{credentials:'same-origin',...opt,headers:{...H,...(opt&&opt.headers)}});if(r.status===401){location.href='/app';throw new Error('unauthorized')}let j={};try{j=await r.json()}catch(e){}return {ok:r.ok,status:r.status,body:j}}
const fmt=(s)=>s?new Date(s).toLocaleString('ja-JP'):'-';
function table(head,rows){const t=el('table');const tr=el('tr');for(const h of head)tr.appendChild(el('th',h));t.appendChild(tr);for(const r of rows){const row=el('tr');for(const c of r){const td=el('td');if(c instanceof Node)td.appendChild(c);else td.textContent=c===undefined||c===null?'-':String(c);row.appendChild(td)}t.appendChild(row)}return t}
async function loadMe(){const r=await api('/api/me');const m=r.body;$('who').textContent=m.email+' / '+m.tenantName+'('+m.role+')';
 const d=$('dash');d.replaceChildren(el('p','ようこそ。ここで AI(ChatGPT・Cursor)の接続と、保存された成果物を管理します。'),table(['項目','状態'],[
  ['保存先(Google Drive)',m.driveConnected?'設定済み':'未設定 → 「保存先」から設定してください'],['MCP の接続先 URL',m.mcpUrl],['今月の保存回数',m.usageThisMonth+(m.monthlyLimit?' / '+m.monthlyLimit:'')]]));
 const h=$('howto');h.replaceChildren(el('p','AI から次の URL に接続し、表示される同意画面で「許可する」を押します。'),(()=>{const c=el('code',m.mcpUrl);return c})(),
  el('h3','ChatGPT'),el('p','設定 → コネクタ(開発者モード)でリモート MCP サーバーとして上の URL を追加します。※実 ChatGPT との接続は未検証です。','mut'),
  el('h3','Cursor'),el('p','~/.cursor/mcp.json の mcpServers に { "url": "上の URL" } を追加し、Cursor で認証を開始します(検証済み)。'));
}
async function loadConns(){const r=await api('/api/connections');const box=$('conns');const rows=r.body.connections||[];
 if(!rows.length){box.replaceChildren(el('p','接続中の AI はありません。','mut'));return}
 box.replaceChildren(table(['AI','権限','接続日時','最終利用','状態',''],rows.map((c)=>{const b=el('button','解除','act danger');b.disabled=!!c.revokedAt;b.onclick=async()=>{if(!confirm(c.client+' の接続を解除しますか?以降 AI は資料にアクセスできません。'))return;await api('/api/connections/'+encodeURIComponent(c.id)+'/revoke',{method:'POST'});loadConns()};
  return [c.client,(c.scopes||[]).map((s)=>s==='files:write'?'保存':'読取').join('・'),fmt(c.createdAt),fmt(c.lastUsedAt),c.revokedAt?el('span','解除済み','bad'):el('span','有効','ok'),b]})))}
async function loadArts(){const r=await api('/api/artifacts');const box=$('arts');const rows=r.body.artifacts||[];
 if(!rows.length){box.replaceChildren(el('p','成果物はまだありません。AI が保存した資料がここに並びます。','mut'));return}
 box.replaceChildren(table(['タイトル','状態','作成元','改訂','更新',''],rows.map((a)=>{const cell=el('span');if(a.url){const l=el('a','開く');l.href=a.url;l.target='_blank';l.rel='noopener noreferrer';cell.appendChild(l)}
  if(a.state!=='approved'){const b=el('button','承認','act');b.style.marginLeft='8px';b.onclick=async()=>{const x=await api('/api/artifacts/'+encodeURIComponent(a.id)+'/approve',{method:'POST'});if(!x.ok)alert('承認できませんでした: '+(x.body.error||x.status));loadArts()};cell.appendChild(b)}
  return [a.title,a.state==='approved'?'承認済み':'下書き',a.sourceClient,'#'+a.revisionNumber,fmt(a.updatedAt),cell]})))}
async function loadFolder(){const r=await api('/api/workspace/folder');const b=r.body;const box=$('folder');box.replaceChildren();
 box.appendChild(el('p',b.folderId?'登録済みのフォルダ ID: '+b.folderId:'保存先フォルダは未登録です。'));
 box.appendChild(el('p','手順: ① Drive に保存用フォルダを作る → ② 次のアドレスに「編集者」で共有する → ③ フォルダ ID を入力して確認ファイルを置く → ④「確認する」。','mut'));
 box.appendChild(el('p',b.shareWith?'共有先: '+b.shareWith:'共有先アドレスは未設定です(管理者が設定します)。'));
 const inp=el('input');inp.placeholder='フォルダ ID';inp.style.cssText='padding:6px;width:60%';const go=el('button','確認ファイル名を発行','act');const out=el('div');out.style.marginTop='10px';
 go.onclick=async()=>{const x=await api('/api/workspace/folder/challenge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({folderId:inp.value.trim()})});
  if(!x.ok){out.replaceChildren(el('p','失敗しました: '+(x.body.error||x.status),'bad'));return}
  const v=el('button','確認する','act');v.onclick=async()=>{const y=await api('/api/workspace/folder/verify',{method:'POST'});out.replaceChildren(el('p',y.ok?'保存先を登録しました。':'確認できませんでした: '+(y.body.error||y.status),y.ok?'ok':'bad'));if(y.ok)loadFolder()};
  out.replaceChildren(el('p','フォルダに、次の名前の空ファイルを作成してください: '+x.body.markerFileName),v)};
 box.appendChild(inp);box.appendChild(document.createTextNode(' '));box.appendChild(go);box.appendChild(out)}
async function loadMembers(){const box=$('memb');const r=await api('/api/members');if(!r.ok){box.replaceChildren(el('p','この画面は owner / admin のみ表示できます。','mut'));return}
 box.replaceChildren(table(['メール','権限','状態',''],(r.body.members||[]).map((m)=>{const sel=el('select');for(const [v,l] of [['member','メンバー'],['admin','管理者'],['owner','オーナー']]){const o=el('option',l);o.value=v;if(m.role===v)o.selected=true;sel.appendChild(o)}
  sel.onchange=async()=>{const x=await api('/api/members/'+encodeURIComponent(m.id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:sel.value})});if(!x.ok)alert('変更できません: '+(x.body.error||x.status));loadMembers()};
  const b=el('button',m.status==='active'?'削除':'復帰','act'+(m.status==='active'?' danger':''));b.onclick=async()=>{if(m.status==='active'&&!confirm(m.email+' を削除しますか?AI の接続も解除されます。'))return;const x=await api('/api/members/'+encodeURIComponent(m.id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:m.status==='active'?'removed':'active'})});if(!x.ok)alert('変更できません: '+(x.body.error||x.status));loadMembers()};
  return [m.email,sel,m.status==='active'?el('span','有効','ok'):el('span','削除済み','bad'),b]})))}
async function loadUsage(){const u=await api('/api/usage');const box=$('usg');if(!u.ok){box.replaceChildren(el('p','owner / admin のみ表示できます。','mut'));$('aud').replaceChildren();return}
 box.replaceChildren(el('p','AI からの操作回数(月ごと)。上限: '+(u.body.monthlyLimit??'-'),'mut'),table(['月','回数'],(u.body.months||[]).map((m)=>[m.period,m.count])));
 const a=await api('/api/audit');const ev=a.body.events||[];$('aud').replaceChildren(el('p',(a.body.note||'')+'(秘密情報は記録されません)','mut'),ev.length?table(['日時','出来事','詳細'],ev.map((e)=>[fmt(e.ts),e.event,Object.entries(e).filter(([k])=>!['ts','event','tenant_id'].includes(k)).map(([k,v])=>k+'='+v).join(' ')])):el('p','まだありません。','mut'))}
async function doSearch(){const q=$('q').value.trim();const box=$('qres');$('prev').style.display='none';if(!q)return;const r=await api('/api/documents/search?q='+encodeURIComponent(q));
 if(!r.ok){box.replaceChildren(el('p',r.status===409?'保存先が未設定です。「保存先」から設定してください。':'検索できませんでした: '+(r.body.error||r.status),'bad'));return}
 const rows=r.body.results||[];if(!rows.length){box.replaceChildren(el('p','見つかりませんでした。','mut'));return}
 box.replaceChildren(table(['タイトル','更新',''],rows.map((d)=>{const b=el('button','プレビュー','act');b.onclick=async()=>{const x=await api('/api/documents/'+encodeURIComponent(d.id));const p=$('prev');p.style.display='block';p.textContent=x.ok?(x.body.content??('(本文を表示できません: '+(x.body.unsupportedReason||'非対応の形式')+')'))+(x.body.truncated?'\\n…(以降は省略)':''):'読み込めませんでした';};return [d.title,fmt(d.modifiedTime),b]})))}
$('qgo').onclick=doSearch;$('q').onkeydown=(e)=>{if(e.key==='Enter')doSearch()};
async function loadApps(){const r=await api('/api/apps');const box=$('applist');box.replaceChildren();
 for(const a of r.body.apps||[]){const c=el('div');c.className='card';c.style.cssText='margin:10px 0;'+(a.status==='soon'?'opacity:.6':'');
  const head=el('div');head.style.cssText='display:flex;justify-content:space-between;align-items:center;gap:8px';head.appendChild(el('b',a.name));head.appendChild(el('span',a.status==='available'?'利用できます':'準備中',a.status==='available'?'ok':'mut'));c.appendChild(head);c.appendChild(el('p',a.tagline,'mut'));
  if(a.status==='available'){
   c.appendChild(el('h3','AI にできること'));const ul=el('ul');for(const t of a.aiCan)ul.appendChild(el('li',t));c.appendChild(ul);
   const d=el('details');d.appendChild(el('summary','つなぎ方(約3分)'));const ol=el('ol');for(const s of a.steps)ol.appendChild(el('li',s));d.appendChild(ol);if(a.note)d.appendChild(el('p',a.note,'mut'));c.appendChild(d);
   c.appendChild(el('h3','AI に送る依頼文の例'));for(const p of a.prompts){const row=el('div');row.style.cssText='display:flex;gap:8px;align-items:center;margin:4px 0';const cd=el('code',p);cd.style.flex='1';const b=el('button','コピー','act');b.onclick=async()=>{try{await navigator.clipboard.writeText(p);b.textContent='コピーしました'}catch(e){b.textContent='コピーできません'}};row.appendChild(cd);row.appendChild(b);c.appendChild(row)}}
  box.appendChild(c)}}
(async()=>{try{await loadMe();await Promise.all([loadApps(),loadConns(),loadArts(),loadFolder(),loadMembers(),loadUsage()])}catch(e){}show((location.hash||'#apps').slice(1))})();
</script></body></html>`;
}
