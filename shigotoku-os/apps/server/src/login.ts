import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Express, Request, Response } from 'express';
import type { IdentityProvider } from './os-app.ts';
import type { Repository, Tenant, User } from './domain.ts';

/**
 * 組織のアカウントでのログイン(OIDC: Google / Microsoft)。
 * - 認可コード + PKCE + state + nonce。ID トークンは署名・発行元・宛先・期限・nonce を検証する。
 * - 入れるのは「OS で発行済みのアカウント」だけ。メールアドレスの一致で結び付ける。
 *   - Google: email_verified が true。会社に allowedDomains があれば hd(組織ドメイン)も一致が必要。
 *   - Microsoft: 顧客の Entra テナント ID(microsoftTenantId)と一致するときだけ。Microsoft の email は
 *     他のテナントで自由に設定できるため、テナント ID の確認なしには信用しない(nOAuth 対策)。
 * - セッションはサーバー側(ハッシュで保存)。Cookie は HttpOnly / SameSite=Lax(本番は Secure)。
 */
export interface ProviderCreds {
  clientId: string;
  clientSecret: string;
}
export interface LoginConfig {
  google?: ProviderCreds;
  microsoft?: ProviderCreds;
  /** OS の公開 URL(コールバックの組み立てに使う) */
  baseUrl: URL;
  secureCookie: boolean;
  sessionHours?: number;
  /** 試験用の差し替え */
  fetchImpl?: typeof fetch;
  keyFor?: (provider: ProviderId) => JWTVerifyGetKey;
  now?: () => number;
}
export type ProviderId = 'google' | 'microsoft';

const META: Record<ProviderId, { name: string; authorize: string; token: string; jwks: string; scope: string }> = {
  google: { name: 'Google', authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', jwks: 'https://www.googleapis.com/oauth2/v3/certs', scope: 'openid email profile' },
  microsoft: { name: 'Microsoft', authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', jwks: 'https://login.microsoftonline.com/common/discovery/v2.0/keys', scope: 'openid email profile' },
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const b64u = (b: Buffer) => b.toString('base64url');
export const SESSION_COOKIE = 'sgk_session';

function cookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
/** ログイン後の戻り先は自サイトの相対パスだけ(オープンリダイレクト対策) */
export function safeNext(v: unknown): string {
  return typeof v === 'string' && /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#]*$/.test(v) && !v.startsWith('//') && !v.startsWith('/\\') ? v : '/app';
}

export interface Claims {
  email?: string;
  email_verified?: boolean | string;
  hd?: string;
  tid?: string;
  sub?: string;
  iss?: string;
  nonce?: string;
  preferred_username?: string;
}

/** ID トークンの内容から、入ってよいアカウントを決める(入れないときは null。理由は呼び出し側が記録) */
export async function resolveLoginUser(repo: Repository, provider: ProviderId, c: Claims): Promise<{ user: User; tenant: Tenant } | { error: string }> {
  const email = (c.email ?? '').toLowerCase();
  if (!email) return { error: 'no_email' };
  if (provider === 'google' && !(c.email_verified === true || c.email_verified === 'true')) return { error: 'email_unverified' };
  const user = await repo.findUserByEmail(email);
  if (!user || user.status !== 'active') return { error: 'no_account' }; // 発行されていない人は入れない(理由は画面に詳しく出さない)
  const tenant = await repo.getTenant(user.tenantId);
  if (!tenant || tenant.status !== 'active') return { error: 'tenant_inactive' };
  if (provider === 'google') {
    const domains = (tenant.allowedDomains ?? []).map((d) => d.toLowerCase());
    if (domains.length && !domains.includes((c.hd ?? '').toLowerCase())) return { error: 'domain_not_allowed' };
  } else {
    if (!tenant.microsoftTenantId || !c.tid || c.tid.toLowerCase() !== tenant.microsoftTenantId.toLowerCase()) return { error: 'ms_tenant_mismatch' };
    if (c.iss !== `https://login.microsoftonline.com/${c.tid}/v2.0`) return { error: 'ms_issuer_mismatch' };
  }
  return { user, tenant };
}

export class SessionIdentityProvider implements IdentityProvider {
  private readonly repo: Repository;
  private readonly now: () => number;
  constructor(repo: Repository, now: () => number = Date.now) {
    this.repo = repo;
    this.now = now;
  }
  async currentUser(req: Request): Promise<User | null> {
    const tok = cookies(req.headers.cookie)[SESSION_COOKIE];
    if (!tok) return null;
    const s = await this.repo.getOAuth<{ userId: string; createdAt: number; expiresAt: number }>('session', sha(tok));
    if (!s || s.expiresAt < this.now()) return null;
    const u = await this.repo.getUser(s.userId);
    if (!u || u.status !== 'active') return null;
    if (u.sessionsValidFrom && s.createdAt < Date.parse(u.sessionsValidFrom)) return null; // 全端末ログアウト後に作られたものだけ有効
    return u;
  }
  loginUrl(next: string): string {
    return `/login?next=${encodeURIComponent(next)}`;
  }
  /** 現在のセッションのログイン方法(google / microsoft)。なければ null */
  async sessionProvider(req: Request): Promise<string | null> {
    const tok = cookies(req.headers.cookie)[SESSION_COOKIE];
    const s = tok ? await this.repo.getOAuth<{ provider: string }>('session', sha(tok)) : null;
    return s?.provider ?? null;
  }
}

const css = 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#07070b;font:15px/1.7 Inter,"Noto Sans JP",system-ui,sans-serif;color:#111827}.c{background:#fff;border-radius:16px;padding:32px;width:min(420px,92vw);box-shadow:6px 6px 0 #ffa573}h1{font-size:20px;margin:0 0 6px}p{color:#6b7280;margin:0 0 18px}a.b{display:block;text-align:center;padding:12px;border-radius:12px;border:1px solid #e5e7eb;color:#111827;text-decoration:none;font-weight:700;margin:10px 0}a.b:hover{border-color:#ffa573;background:#fff4ec}.e{color:#b91c1c}';
const page = (title: string, body: string) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${css}</style></head><body><div class="c">${body}</div></body></html>`;

export function mountLogin(app: Express, repo: Repository, cfg: LoginConfig, audit: (e: Record<string, unknown>) => void): void {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const now = cfg.now ?? Date.now;
  const keys = new Map<ProviderId, JWTVerifyGetKey>();
  const keyFor = (p: ProviderId) => cfg.keyFor?.(p) ?? keys.get(p) ?? (keys.set(p, createRemoteJWKSet(new URL(META[p].jwks))), keys.get(p)!);
  const creds = (p: string): { id: ProviderId; c: ProviderCreds } | null => (p === 'google' && cfg.google ? { id: 'google', c: cfg.google } : p === 'microsoft' && cfg.microsoft ? { id: 'microsoft', c: cfg.microsoft } : null);
  const redirectUri = (p: ProviderId) => new URL(`/login/${p}/callback`, cfg.baseUrl).href;
  const noStore = (res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  };

  app.get('/login', (req, res) => {
    noStore(res);
    const next = encodeURIComponent(safeNext(req.query.next));
    const btns = [cfg.google ? `<a class="b" href="/login/google?next=${next}">Google アカウントでログイン</a>` : '', cfg.microsoft ? `<a class="b" href="/login/microsoft?next=${next}">Microsoft アカウントでログイン</a>` : ''].join('');
    const err = typeof req.query.error === 'string' ? '<p class="e">ログインできませんでした。会社から発行されたアカウント(メールアドレス)でログインしてください。心当たりがない場合は管理者に確認してください。</p>' : '';
    res.type('html').send(page('ログイン | Shigotoku OS', `<h1>Shigotoku OS</h1><p>会社のアカウントでログインします。</p>${err}${btns || '<p class="e">ログイン方法が設定されていません。</p>'}`));
  });

  app.get('/login/:provider', async (req, res) => {
    const p = creds(String(req.params.provider));
    if (!p) return void res.status(404).type('html').send(page('エラー', '<p>このログイン方法は使えません。</p>'));
    noStore(res);
    const state = b64u(randomBytes(24));
    const nonce = b64u(randomBytes(24));
    const verifier = b64u(randomBytes(32));
    await repo.putOAuth('login', sha(state), { provider: p.id, nonce, verifier, next: safeNext(req.query.next), expiresAt: now() + 10 * 60_000 }, now() + 10 * 60_000);
    const u = new URL(META[p.id].authorize);
    u.search = new URLSearchParams({ client_id: p.c.clientId, redirect_uri: redirectUri(p.id), response_type: 'code', scope: META[p.id].scope, state, nonce, code_challenge: b64u(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', ...(p.id === 'google' ? { prompt: 'select_account' } : {}) }).toString();
    res.redirect(302, u.href);
  });

  const fail = (res: Response, reason: string, extra: Record<string, unknown> = {}) => {
    audit({ event: 'login_failed', reason, ...extra });
    res.redirect(302, '/login?error=1'); // 理由は画面に出さない(アカウントの有無を漏らさない)
  };
  app.get('/login/:provider/callback', async (req: Request, res: Response) => {
    const p = creds(String(req.params.provider));
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!p || !state) return fail(res, 'bad_request');
    const txn = await repo.takeOAuth<{ provider: ProviderId; nonce: string; verifier: string; next: string; expiresAt: number }>('login', sha(state)); // 1 回限り
    if (!txn || txn.provider !== p.id || txn.expiresAt < now()) return fail(res, 'bad_state');
    if (!code) return fail(res, 'no_code', { provider: p.id });
    try {
      const r = await fetchImpl(META[p.id].token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(p.id), client_id: p.c.clientId, client_secret: p.c.clientSecret, code_verifier: txn.verifier }) });
      const tok = (await r.json()) as { id_token?: string };
      if (!r.ok || !tok.id_token) return fail(res, 'token_exchange_failed', { provider: p.id });
      const { payload } = await jwtVerify(tok.id_token, keyFor(p.id), {
        audience: p.c.clientId,
        algorithms: ['RS256'],
        ...(p.id === 'google' ? { issuer: ['https://accounts.google.com', 'accounts.google.com'] } : {}),
        currentDate: new Date(now()),
      });
      if (payload.nonce !== txn.nonce) return fail(res, 'bad_nonce', { provider: p.id });
      const found = await resolveLoginUser(repo, p.id, payload as Claims);
      if ('error' in found) return fail(res, found.error, { provider: p.id });
      const token = b64u(randomBytes(32));
      const hours = cfg.sessionHours ?? 12;
      await repo.putOAuth('session', sha(token), { userId: found.user.id, provider: p.id, createdAt: now(), expiresAt: now() + hours * 3600_000 }, now() + hours * 3600_000);
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${hours * 3600}${cfg.secureCookie ? '; Secure' : ''}`);
      audit({ event: 'login', user_id: found.user.id, tenant_id: found.user.tenantId, provider: p.id });
      res.redirect(302, txn.next);
    } catch {
      fail(res, 'verify_failed', { provider: p.id });
    }
  });

  app.post('/logout', async (req, res) => {
    if (req.headers['x-requested-with'] !== 'shigotoku') return void res.status(403).json({ error: 'forbidden' });
    const tok = cookies(req.headers.cookie)[SESSION_COOKIE];
    if (tok) await repo.takeOAuth('session', sha(tok));
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.secureCookie ? '; Secure' : ''}`);
    res.json({ status: 'ok' });
  });
}