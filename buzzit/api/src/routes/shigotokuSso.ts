import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { effectFetch } from '../config/effects';

/**
 * Shigotoku OS からのシングルサインオン(SSO)。OS にログイン済みの人は、バジットで ID・パスワードなしに入れる。
 *
 * 流れ(バジット起点・認可コード + PKCE): /start で state と PKCE を作って OS の /sso/authorize へ →
 * OS がログイン済み・契約中・権限ありを確認して /callback へ戻す → バジットのサーバーが OS の /sso/token へ
 * クライアント認証つきで交換して本人情報を受け取る → Firebase のカスタムトークンを発行 → 画面で signInWithCustomToken。
 *
 * 安全:
 * - 環境変数が揃っていなければ、このルートは存在しない(404)。既存のログイン(Google・メール)は変更しない。
 * - OS が email_verified=true と伝えたときだけ、メールアドレスで既存アカウントに結び付ける(他人のアカウントの乗っ取り防止)。
 * - カスタムトークンは URL のフラグメントで渡し(サーバーログに残さない)、画面側で即座に消す。
 * - OS への通信は effectFetch(読取: shigotoku.sso.token)を通す。BUZZIT_EXTERNAL_READ_ENABLED が必要。
 */
export interface SsoConfig {
  issuer: string; // 例: https://os.shigotoku.com
  clientId: string;
  clientSecret: string;
  redirectUri: string; // 例: https://app.buzzit.shigotoku.com/api/v1/sso/shigotoku/callback
  appOrigin: string; // 例: https://app.buzzit.shigotoku.com
}

export function ssoConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SsoConfig | null {
  const issuer = (env.SHIGOTOKU_SSO_ISSUER ?? '').trim().replace(/\/$/, '');
  const clientSecret = (env.SHIGOTOKU_SSO_CLIENT_SECRET ?? '').trim();
  const redirectUri = (env.SHIGOTOKU_SSO_REDIRECT_URI ?? '').trim();
  if (!issuer.startsWith('https://') || !clientSecret || !redirectUri.startsWith('https://')) return null;
  return { issuer, clientId: (env.SHIGOTOKU_SSO_CLIENT_ID ?? 'buzzit').trim(), clientSecret, redirectUri, appOrigin: new URL(redirectUri).origin };
}

export interface OsIdentity {
  sub: string;
  email: string;
  email_verified: boolean;
  tenant_id?: string;
}

export interface SsoDeps {
  config?: SsoConfig | null;
  exchange?: (cfg: SsoConfig, code: string, verifier: string) => Promise<OsIdentity | null>;
  users?: {
    findByEmail: (email: string) => Promise<{ uid: string; disabled?: boolean } | null>;
    create: (email: string) => Promise<{ uid: string }>;
    customToken: (uid: string, claims: Record<string, unknown>) => Promise<string>;
  };
}

const COOKIE = 'bz_sso';
const b64u = (b: Buffer) => b.toString('base64url');

async function defaultExchange(cfg: SsoConfig, code: string, verifier: string): Promise<OsIdentity | null> {
  const res = await effectFetch('read', 'shigotoku.sso.token', `${cfg.issuer}/sso/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64')}` },
    body: new URLSearchParams({ code, code_verifier: verifier, redirect_uri: cfg.redirectUri }),
  });
  if (!res.ok) return null;
  return (await res.json()) as OsIdentity;
}

const defaultUsers: NonNullable<SsoDeps['users']> = {
  async findByEmail(email) {
    try {
      const u = await getAuth().getUserByEmail(email);
      return { uid: u.uid, disabled: u.disabled };
    } catch (e) {
      if ((e as { code?: string }).code === 'auth/user-not-found') return null;
      throw e;
    }
  },
  async create(email) {
    const u = await getAuth().createUser({ email, emailVerified: true });
    return { uid: u.uid };
  },
  customToken: (uid, claims) => getAuth().createCustomToken(uid, claims),
};

function cookie(req: Request, name: string): string {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

export function createShigotokuSsoRouter(deps: SsoDeps = {}): Router {
  const router = Router();
  const exchange = deps.exchange ?? defaultExchange;
  const users = deps.users ?? defaultUsers;
  const cfg = (): SsoConfig | null => (deps.config !== undefined ? deps.config : ssoConfigFromEnv());
  const clearCookie = (res: Response) => res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  const fail = (res: Response, c: SsoConfig, why: string) => {
    console.warn(JSON.stringify({ severity: 'WARNING', message: 'shigotoku_sso_failed', reason: why }));
    clearCookie(res);
    res.redirect(302, `${c.appOrigin}/login?sso=failed`);
  };

  router.get('/shigotoku/start', (_req, res) => {
    const c = cfg();
    if (!c) return void res.status(404).json({ error: 'not_found' });
    const state = b64u(randomBytes(24));
    const verifier = b64u(randomBytes(32));
    res.append('Set-Cookie', `${COOKIE}=${state}.${verifier}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
    res.setHeader('Cache-Control', 'no-store');
    const u = new URL(`${c.issuer}/sso/authorize`);
    u.search = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, response_type: 'code', state, code_challenge: b64u(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' }).toString();
    res.redirect(302, u.href);
  });

  router.get('/shigotoku/callback', async (req, res) => {
    const c = cfg();
    if (!c) return void res.status(404).json({ error: 'not_found' });
    res.setHeader('Cache-Control', 'no-store');
    const [state, verifier] = cookie(req, COOKIE).split('.');
    const q = req.query;
    // state が自分のブラウザに保存した値と一致しなければ拒否(他人のコードを使ったログインの強制を防ぐ)
    if (!state || !verifier || typeof q.state !== 'string' || q.state !== state) return fail(res, c, 'bad_state');
    if (typeof q.code !== 'string' || !q.code) return fail(res, c, typeof q.error === 'string' ? 'denied' : 'no_code');
    try {
      const id = await exchange(c, q.code, verifier);
      if (!id || typeof id.email !== 'string' || id.email_verified !== true) return fail(res, c, 'identity_rejected');
      const email = id.email.toLowerCase();
      let user = await users.findByEmail(email);
      if (user?.disabled) return fail(res, c, 'disabled');
      if (!user) user = await users.create(email);
      const token = await users.customToken(user.uid, { sso: 'shigotoku' });
      clearCookie(res);
      res.redirect(302, `${c.appOrigin}/sso/complete#token=${encodeURIComponent(token)}`);
    } catch {
      fail(res, c, 'exchange_failed');
    }
  });

  return router;
}