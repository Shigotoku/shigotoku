// 運営者用の契約管理(顧客には見せない・顧客用の API からは到達できない)。
// - 環境変数 SHIGOTOKU_OPERATOR_TOKENS(メール:トークンの SHA-256)を設定したときだけ有効。未設定なら存在しない(404)。
// - 入場ポリシー: shigotoku.com のメールのみ。既定は admin@shigotoku.com だけ(SHIGOTOKU_OPERATOR_EMAILS / SHIGOTOKU_OPERATOR_DOMAIN_OPEN で変更)。
// - 認証は Authorization: Bearer のみ(Cookie を使わないので CSRF の対象外)。失敗が続くと一時的に拒否する。
// - すべての変更を監査ログに残す(トークン・本文は残さない)。
import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import { isOperatorAllowed, type OperatorPolicy } from '@shigotoku-os/core';
import { APP_CATALOG } from './apps-catalog.ts';
import { newId, type Repository, type Tenant, type User } from './domain.ts';

export interface OperatorConfig {
  /** 運営者ごとのトークン(メール + SHA-256 の 16進 64 桁)。トークン本体は保持しない。運営者の本人性はこのメールで決まる */
  tokens: { email: string; sha256: string }[];
  /** 入場ポリシー。既定は admin@shigotoku.com のみ(core の DEFAULT_OPERATOR_POLICY) */
  policy: OperatorPolicy;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const PRODUCT_IDS = new Set(APP_CATALOG.filter((a) => a.product).map((a) => a.id));

const sha = (s: string) => createHash('sha256').update(s).digest();

/** 入力を検証して Tenant にする。不正なら理由(画面に出してよい運営者向けの文)を返す */
export function parseTenantInput(id: string, b: Record<string, unknown>, current: Tenant | null): { tenant: Tenant } | { error: string } {
  if (!ID_RE.test(id)) return { error: 'ID は英小文字・数字・ハイフンの 2〜41 文字です' };
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 80) return { error: '会社名は 1〜80 文字で入力してください' };
  const status = b.status === undefined ? current?.status ?? 'active' : b.status;
  if (status !== 'active' && status !== 'suspended') return { error: '状態が不正です' };
  const limit = b.monthlyOpLimit === undefined ? current?.monthlyOpLimit ?? 10_000 : b.monthlyOpLimit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0 || limit > 10_000_000) return { error: '月間の AI 操作の上限が不正です' };
  const t: Tenant = { id, name, status, monthlyOpLimit: limit };
  const apps = b.contractedApps === undefined ? current?.contractedApps ?? [] : b.contractedApps;
  if (!Array.isArray(apps) || !apps.every((a) => typeof a === 'string' && PRODUCT_IDS.has(a))) return { error: '契約アプリに、存在しないアプリが含まれています' };
  t.contractedApps = [...new Set(apps as string[])];
  const seats = b.seatLimit === undefined ? current?.seatLimit ?? null : b.seatLimit;
  if (seats !== null) {
    if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 1 || seats > 100_000) return { error: '席数は 1 以上の整数にしてください(空欄は無制限)' };
    t.seatLimit = seats;
  }
  const mp = b.mobilePolicy === undefined ? current?.mobilePolicy : b.mobilePolicy;
  if (mp !== undefined && mp !== null) {
    if (mp !== 'allow' && mp !== 'restrict' && mp !== 'block') return { error: 'スマホの扱いが不正です' };
    t.mobilePolicy = mp;
  }
  for (const key of ['allowedDomains', 'verifiedDomains'] as const) {
    const raw = b[key] === undefined ? current?.[key] ?? [] : b[key];
    if (!Array.isArray(raw)) return { error: 'ドメインは一覧で指定してください' };
    const list = raw.map((x) => (typeof x === 'string' ? x.trim().toLowerCase() : ''));
    if (!list.every((x) => DOMAIN_RE.test(x))) return { error: 'ドメインの形式が不正です(例: example.co.jp)' };
    if (list.length) t[key] = [...new Set(list)];
  }
  const ms = b.microsoftTenantId === undefined ? current?.microsoftTenantId ?? null : b.microsoftTenantId;
  if (ms !== null && ms !== '') {
    const g = typeof ms === 'string' ? ms.trim().toLowerCase() : '';
    if (!GUID_RE.test(g)) return { error: 'Microsoft のテナント ID は GUID の形式です' };
    t.microsoftTenantId = g;
  }
  return { tenant: t };
}

export function mountOperator(app: Express, repo: Repository, cfg: OperatorConfig, auditRaw: (e: Record<string, unknown>) => void): void {
  if (!cfg.tokens.length || cfg.tokens.some((t) => !/^[0-9a-f]{64}$/.test(t.sha256) || !EMAIL_RE.test(t.email))) throw new Error('operator tokens are invalid');
  const entries = cfg.tokens.map((t) => ({ email: t.email.trim().toLowerCase(), expected: Buffer.from(t.sha256, 'hex') }));
  const audit = (e: Record<string, unknown>, res?: Response): void => auditRaw(res?.locals?.operator ? { ...e, operator: res.locals.operator } : e);
  const fails = new Map<string, { n: number; until: number }>();

  const ok = (req: Request, res: Response): boolean => {
    const ip = req.ip ?? 'unknown';
    const f = fails.get(ip);
    if (f && f.n >= 5 && Date.now() < f.until) {
      res.status(429).json({ error: 'rate_limited' });
      return false;
    }
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const hit = m ? entries.find((x) => timingSafeEqual(sha(m[1]!), x.expected)) : undefined;
    if (hit) {
      fails.delete(ip);
      // トークンが正しくても、入場ポリシー(shigotoku.com かつ許可リスト)に合わない運営者は入れない
      if (!isOperatorAllowed(hit.email, cfg.policy)) {
        audit({ event: 'operator_forbidden', operator: hit.email });
        res.status(403).json({ error: 'forbidden' });
        return false;
      }
      res.locals.operator = hit.email;
      return true;
    }
    fails.set(ip, { n: (f && Date.now() < f.until ? f.n : 0) + 1, until: Date.now() + 60_000 });
    audit({ event: 'operator_auth_failed' });
    res.status(401).json({ error: 'unauthorized' });
    return false;
  };

  app.get('/operator', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    res.type('html').send(OPERATOR_HTML);
  });

  app.get('/operator/api/tenants', async (req, res) => {
    if (!ok(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    const tenants = await repo.listTenants();
    const out = [];
    for (const t of tenants.sort((a, b) => a.id.localeCompare(b.id))) {
      const users = await repo.listUsers(t.id);
      out.push({ ...t, seatsUsed: users.filter((u) => u.status === 'active').length });
    }
    res.json({ tenants: out, products: APP_CATALOG.filter((a) => a.product).map((a) => ({ id: a.id, name: a.name })) });
  });

  app.put('/operator/api/tenants/:id', express.json(), async (req, res) => {
    if (!ok(req, res)) return;
    const id = String(req.params.id);
    const current = await repo.getTenant(id);
    const r = parseTenantInput(id, (req.body ?? {}) as Record<string, unknown>, current);
    if ('error' in r) return void res.status(400).json({ error: 'INVALID', message: r.error });
    const t = r.tenant;
    if (t.seatLimit !== undefined) {
      const used = (await repo.listUsers(id)).filter((u) => u.status === 'active').length;
      if (used > t.seatLimit) return void res.status(409).json({ error: 'seat_limit_below_usage', message: '現在のアカウント数より少ない席数にはできません' });
    }
    await repo.putTenant(t);
    audit({ event: current ? 'operator_tenant_updated' : 'operator_tenant_created', tenant_id: id, contracted: t.contractedApps?.length ?? 0, seat_limit: t.seatLimit ?? null, status: t.status }, res);
    res.json({ tenant: t, created: !current });
  });

  /** 最初のオーナーを発行する(以降の社員は、顧客のオーナー・管理者が OS 上で発行する) */
  app.post('/operator/api/tenants/:id/owner', express.json(), async (req, res) => {
    if (!ok(req, res)) return;
    const id = String(req.params.id);
    const tenant = await repo.getTenant(id);
    if (!tenant) return void res.status(404).json({ error: 'not_found' });
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email)) return void res.status(400).json({ error: 'INVALID', message: 'メールアドレスの形式が不正です' });
    if (await repo.findUserByEmail(email)) return void res.status(409).json({ error: 'email_in_use', message: 'このメールアドレスはすでに使われています' });
    const users = await repo.listUsers(id);
    if (tenant.seatLimit !== undefined && users.filter((u) => u.status === 'active').length >= tenant.seatLimit) return void res.status(409).json({ error: 'seat_limit', message: '席数の上限に達しています' });
    const owner: User = { id: newId('usr'), tenantId: id, email, role: 'owner', status: 'active' };
    await repo.putUser(owner);
    audit({ event: 'operator_owner_issued', tenant_id: id, target_user_id: owner.id }, res);
    res.json({ user: { id: owner.id, email, role: 'owner' } });
  });
}

const OPERATOR_HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>運営用 契約管理</title>
<style>body{margin:0;font:13px/1.6 "Noto Sans JP",system-ui,sans-serif;background:#f8fafc;color:#111827}header{background:#07070b;color:#fff;padding:10px 16px;font-weight:700}main{padding:12px 16px;max-width:1100px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:12px;margin-bottom:12px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px;border-bottom:1px solid #e5e7eb;vertical-align:top}th{color:#6b7280;font-weight:500}
input,select,textarea{font:inherit;padding:6px 8px;border:1px solid #d1d5db;border-radius:8px;background:#fff}button{font:inherit;font-weight:700;background:#e8651a;color:#fff;border:0;border-radius:8px;padding:6px 12px;cursor:pointer}button.g{background:#fff;color:#9a4a14;border:1px solid #ffd9a6}
.f{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0}.f label{display:flex;gap:4px;align-items:center}.bad{color:#dc2626}.ok{color:#059669}.mut{color:#6b7280}</style></head><body>
<header>シゴトクOS 運営用 契約管理(社内専用)</header><main id="m"></main>
<script>
const m=document.getElementById('m');let tok=sessionStorage.getItem('op')||'';let data=null;
const el=(t,x,c)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;if(c)e.className=c;return e};
async function call(method,path,body){const r=await fetch(path,{method,headers:{Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});let j={};try{j=await r.json()}catch(e){}return{ok:r.ok,status:r.status,body:j}}
function login(){m.replaceChildren();const c=el('div',undefined,'card');c.appendChild(el('b','運営用トークン'));const i=el('input');i.type='password';i.autocomplete='off';i.style.margin='0 8px';const b=el('button','開く');b.onclick=async()=>{tok=i.value;const r=await call('GET','/operator/api/tenants');if(r.ok){sessionStorage.setItem('op',tok);data=r.body;view()}else{msg.textContent=r.status===429?'しばらくしてからやり直してください':'トークンが違います'}};const msg=el('span',undefined,'bad');c.append(i,b,msg);m.appendChild(c)}
function view(){m.replaceChildren();const top=el('div',undefined,'f');top.appendChild(el('b','会社(テナント)'));const nb=el('button','新しい会社');nb.onclick=()=>edit(null);const lo=el('button','閉じる','g');lo.onclick=()=>{sessionStorage.removeItem('op');tok='';login()};top.append(nb,lo);m.appendChild(top);
const t=el('table');const h=el('tr');for(const x of['ID','会社名','状態','契約アプリ','席(使用/上限)','スマホ',''])h.appendChild(el('th',x));t.appendChild(h);
for(const x of data.tenants){const r=el('tr');const names=(x.contractedApps||[]).map((id)=>(data.products.find((p)=>p.id===id)||{name:id}).name).join('、')||'-';
 for(const v of[x.id,x.name,x.status==='active'?'有効':'停止中',names,x.seatsUsed+' / '+(x.seatLimit??'無制限'),x.mobilePolicy||'restrict']){r.appendChild(el('td',v))}
 const td=el('td');const e=el('button','編集','g');e.onclick=()=>edit(x);td.appendChild(e);r.appendChild(td);t.appendChild(r)}
const c=el('div',undefined,'card');c.appendChild(t);m.appendChild(c)}
function edit(x){m.replaceChildren();const c=el('div',undefined,'card');const isNew=!x;x=x||{};const f=(l,node)=>{const d=el('div',undefined,'f');d.appendChild(el('b',l));d.appendChild(node);c.appendChild(d);return node};
const id=f('ID(英小文字・数字・ハイフン)',el('input'));id.value=x.id||'';id.disabled=!isNew;const name=f('会社名',el('input'));name.value=x.name||'';
const st=f('状態',el('select'));for(const[v,l]of[['active','有効'],['suspended','停止中']]){const o=el('option',l);o.value=v;if((x.status||'active')===v)o.selected=true;st.appendChild(o)}
const lim=f('月間の AI 操作の上限',el('input'));lim.type='number';lim.value=x.monthlyOpLimit??10000;const seats=f('席数(空欄は無制限)',el('input'));seats.type='number';seats.value=x.seatLimit??'';
const ap=el('div',undefined,'f');const boxes=[];for(const p of data.products){const lb=el('label');const cb=el('input');cb.type='checkbox';cb.checked=(x.contractedApps||[]).includes(p.id);cb.value=p.id;boxes.push(cb);lb.append(cb,el('span',p.name));ap.appendChild(lb)}c.appendChild(el('b','契約アプリ'));c.appendChild(ap);
const mp=f('スマホの扱い',el('select'));for(const[v,l]of[['restrict','制限(標準)'],['allow','許可'],['block','ブロック']]){const o=el('option',l);o.value=v;if((x.mobilePolicy||'restrict')===v)o.selected=true;mp.appendChild(o)}
const ad=f('Google ログインの許可ドメイン(カンマ区切り)',el('input'));ad.value=(x.allowedDomains||[]).join(',');const vd=f('確認済みドメイン(メールの所有を確認した範囲)',el('input'));vd.value=(x.verifiedDomains||[]).join(',');const ms=f('Microsoft のテナント ID(GUID)',el('input'));ms.value=x.microsoftTenantId||'';ms.style.width='22em';
const out=el('div',undefined,'mut');const list=(s)=>s.value.split(',').map((v)=>v.trim()).filter(Boolean);
const save=el('button','保存');save.onclick=async()=>{const body={name:name.value,status:st.value,monthlyOpLimit:Number(lim.value),seatLimit:seats.value===''?null:Number(seats.value),contractedApps:boxes.filter((b)=>b.checked).map((b)=>b.value),mobilePolicy:mp.value,allowedDomains:list(ad),verifiedDomains:list(vd),microsoftTenantId:ms.value.trim()||null};const r=await call('PUT','/operator/api/tenants/'+encodeURIComponent(id.value.trim()),body);if(r.ok){const l=await call('GET','/operator/api/tenants');data=l.body;out.className='ok';out.textContent='保存しました'}else{out.className='bad';out.textContent=r.body.message||'保存できませんでした'}};
const back=el('button','一覧へ戻る','g');back.onclick=()=>view();const row=el('div',undefined,'f');row.append(save,back,out);c.appendChild(row);
if(!isNew){const o=el('div',undefined,'f');o.appendChild(el('b','最初のオーナーを発行'));const em=el('input');em.placeholder='owner@company.co.jp';const ob=el('button','発行');const om=el('span');ob.onclick=async()=>{const r=await call('POST','/operator/api/tenants/'+encodeURIComponent(x.id)+'/owner',{email:em.value});om.className=r.ok?'ok':'bad';om.textContent=r.ok?'発行しました':(r.body.message||'発行できませんでした')};o.append(em,ob,om);c.appendChild(o)}
m.appendChild(c)}
if(tok){call('GET','/operator/api/tenants').then((r)=>{if(r.ok){data=r.body;view()}else login()})}else login();
</script></body></html>`;
