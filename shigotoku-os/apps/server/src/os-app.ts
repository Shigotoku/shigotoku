import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import type { WritableStorage } from '@shigotoku-os/storage';
import express, { type Express, type Request, type Response } from 'express';
import { RateLimiter } from './auth.ts';
import { approveArtifact, getDocumentInfo, saveArtifact, updateArtifact } from './artifacts.ts';
import { canOpenApp, canUseAppNow, canViewArea, hasFreeSeat, isAdmin } from '@shigotoku-os/core';
import { OsError, SCOPES, newId, type DriveBinding, type Repository, type Scope, type User } from './domain.ts';
import type { ShigotokuOAuthProvider } from './oauth.ts';
import { createMcpServer } from './tools.ts';

/** ログイン済みユーザーの特定。本番は Google ログイン(REQ-DRV-009)で実装する。ここは差し替え点 */
import { APP_CATALOG } from './apps-catalog.ts';
import { AREA_CATALOG } from './areas-catalog.ts';
import { appHtml } from './ui.ts';
import { mountLogin, type LoginConfig } from './login.ts';
import { mountOperator, type OperatorConfig } from './operator.ts';
import { mountDriveOAuth, type DriveOAuthDeps } from './drive-oauth.ts';

export interface IdentityProvider {
  currentUser(req: Request): Promise<User | null>;
  /** ログイン方法(google / microsoft)。開発用ログインは未提供 */
  sessionProvider?(req: Request): Promise<string | null>;
  loginUrl(next: string): string;
}

/**
 * 本番では開発用ログイン(dev login)を使えない。環境変数 NODE_ENV または SHIGOTOKU_ENV が production のとき、
 * DevIdentityProvider の生成と devLogin: true の起動はどちらも例外で拒否する(多層防御)。
 */
export function assertDevLoginAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production' || env.SHIGOTOKU_ENV === 'production') {
    throw new Error('本番環境では開発用ログイン(dev login)は使えません');
  }
}
/** ローカル試験専用の簡易ログイン(cookie にユーザー ID)。devLogin を明示したときだけ有効 */
export class DevIdentityProvider implements IdentityProvider {
  private readonly repo: Repository;
  constructor(repo: Repository) {
    assertDevLoginAllowed();
    this.repo = repo;
  }
  async currentUser(req: Request): Promise<User | null> {
    const id = parseCookies(req.headers.cookie)['sgk_dev_user'];
    const u = id ? await this.repo.getUser(id) : null;
    return u && u.status === 'active' ? u : null;
  }
  loginUrl(next: string): string {
    return `/dev/login?next=${encodeURIComponent(next)}`;
  }
}

/** アプリ・コネクタ(ADR-OS-0021)。アプリの資格情報は SHA-256 のみ保持し、宛先(resource)が一致するトークンだけ検証できる */
export interface ConnectorApp {
  id: string;
  secretSha256: string;
  resource: string;
}

/** シングルサインオンの対象アプリ(ファーストパーティ)。OS がログインを担い、アプリは認可コードを受け取ってサーバー間で本人情報を受け取る */
/** 監査ログの保持期間(既定 400 日。契約・法令に合わせて見直す) */
const AUDIT_RETENTION_MS = 400 * 24 * 3600 * 1000;

export interface SsoApp {
  id: string;
  secretSha256: string;
  /** 戻り先(完全一致のみ許可) */
  redirectUris: string[];
  /** アプリ側のログイン開始 URL(OS のタイルから開く) */
  startUrl: string;
}

export interface OsAppDeps {
  /** Google / Microsoft ログイン。指定しなければ本番のログインは無効(開発用ログインのみ) */
  login?: LoginConfig;
  sso?: SsoApp[];
  /** 運営者用の契約管理(/operator)。指定しなければ存在しない */
  operator?: OperatorConfig;
  /** Drive のユーザー単位 OAuth(drive.file)。設定したときだけ /drive/oauth/* と /api/drive/* が有効 */
  driveOAuth?: DriveOAuthDeps;
  /** CSRF トークンの共有鍵(Secret Manager から。16 文字以上)。複数インスタンスの本番では必須 */
  csrfSecret?: string;
  /** GA4 の計測(本番のみ。analyticsFromEnv の結果を渡す)。未指定は計測しない */
  analytics?: { measurementId: string };
  connectors?: ConnectorApp[];
  repo: Repository;
  provider: ShigotokuOAuthProvider;
  identity: IdentityProvider;
  /** 保存先の解決。バインディング(ユーザー × 根フォルダ)から範囲固定のストレージを作る */
  resolveStorage: (binding: DriveBinding) => Promise<WritableStorage>;
  storageProvider: string;
  /** 顧客がフォルダを共有する先(OS の共通サービスアカウントのメール)。画面での案内用 */
  serviceAccountEmail?: string;
  /** OAuth issuer(OS 側の URL) */
  issuerUrl: URL;
  /** MCP リソース URL(例: https://mcp.example/mcp) */
  mcpUrl: URL;
  devLogin?: boolean;
  rateLimitPerMinute?: number;
  audit?: (entry: Record<string, unknown>) => void;
}

export function createOsApp(deps: OsAppDeps): Express {
  if (deps.devLogin) assertDevLoginAllowed();
  const baseAudit = deps.audit ?? ((e) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...e })));
  // 画面用の直近の監査イベント(テナントごと 200 件。※インスタンスのメモリ上。本番は Cloud Logging / Firestore から読む)
  const recentAudit = new Map<string, Array<Record<string, unknown>>>();
  const audit: typeof baseAudit = (e) => {
    baseAudit(e);
    const tid = (e as Record<string, unknown>).tenant_id;
    if (typeof tid === 'string') {
      const entry = { ts: new Date().toISOString(), ...(e as Record<string, unknown>) };
      // 永続化(失敗しても業務は止めない。失敗は件数のみ標準出力へ。本文・トークンは元から入れていない)
      deps.repo.appendAudit(tid, entry, Date.now() + AUDIT_RETENTION_MS).catch(() => console.error(JSON.stringify({ event: 'audit_persist_failed' })));
      const list = recentAudit.get(tid) ?? [];
      list.push(entry);
      if (list.length > 200) list.shift();
      recentAudit.set(tid, list);
    }
  };
  const limiter = new RateLimiter(deps.rateLimitPerMinute ?? 60);
  // CSRF トークンの鍵。複数インスタンスで同じ値を使う必要がある(同意画面のトークンを別のインスタンスが検証するため)。未指定はプロセスごとの乱数(開発・単体用)
  const secret = deps.csrfSecret ? createHash('sha256').update(deps.csrfSecret).digest() : randomBytes(32);
  const csrf = (txnOrScope: string, userId: string): string =>
    createHash('sha256').update(secret).update(`${txnOrScope}|${userId}`).digest('hex');

  const app = express();
  app.disable('x-powered-by');
  app.get('/healthz', (_req, res) => void res.json({ status: 'ok' }));
  if (deps.login) mountLogin(app, deps.repo, deps.login, (e) => audit(e));
  if (deps.operator) mountOperator(app, deps.repo, deps.operator, (e) => audit(e));
  if (deps.driveOAuth) mountDriveOAuth(app, { deps: deps.driveOAuth, currentUser: (req) => deps.identity.currentUser(req), loginUrl: (next) => deps.identity.loginUrl(next), audit: (e) => audit(e) });

  // --- スマホの扱い(会社の設定)。block: 携帯端末からは画面も API も使えない。restrict(既定)は領域側で制限する。
  // 注意: 端末の種類は User-Agent / Sec-CH-UA-Mobile による判定で、偽装できる。確実な端末の制御は、会社の ID 基盤
  // (Google / Microsoft の端末ポリシー)側で行う。ここは『誤って個人のスマホで開いた』を防ぐための安全網。
  const deviceMobile = (req: express.Request): boolean => req.headers['sec-ch-ua-mobile'] === '?1' || /Mobi|Android|iPhone|iPad|iPod/i.test(String(req.headers['user-agent'] ?? ''));
  const mobileGate = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!deviceMobile(req)) return next();
    const user = await deps.identity.currentUser(req);
    const policy = user ? ((await deps.repo.getTenant(user.tenantId))?.mobilePolicy ?? 'restrict') : 'restrict';
    if (policy !== 'block') return next();
    res.setHeader('Cache-Control', 'no-store');
    if (req.path.startsWith('/api')) return void res.status(403).json({ error: 'mobile_blocked' });
    res.status(403).type('html').send(page('スマートフォンでは使えません', '<p>この会社の設定により、Shigotoku OS はスマートフォンからは使えません。パソコンから開いてください。</p>'));
  };
  app.use(['/app', '/api', '/sso/authorize'], mobileGate);

  // OAuth 認可サーバー(PKCE・動的登録・失効のハンドラは公式 MCP SDK)
  app.use(
    mcpAuthRouter({
      provider: deps.provider,
      issuerUrl: deps.issuerUrl,
      scopesSupported: [...SCOPES],
      resourceServerUrl: deps.mcpUrl,
      resourceName: 'Shigotoku MCP',
    }),
  );

  // --- ローカル試験用ログイン ---
  if (deps.devLogin) {
    app.get('/dev/login', async (req, res) => {
      const userId = typeof req.query.user === 'string' ? req.query.user : '';
      const next = safeNext(req.query.next);
      if (!userId) {
        res.type('html').send(page('開発用ログイン', `<p>ユーザー ID を指定してください: <code>/dev/login?user=ID&amp;next=${esc(next)}</code></p>`));
        return;
      }
      const u = await deps.repo.getUser(userId);
      if (!u || u.status !== 'active') return void res.status(403).send('forbidden');
      res.setHeader('Set-Cookie', `sgk_dev_user=${encodeURIComponent(u.id)}; HttpOnly; SameSite=Lax; Path=/`);
      res.redirect(302, next);
    });
  }

  // --- 同意画面 ---
  app.get('/oauth/consent', async (req, res) => {
    const txn = typeof req.query.txn === 'string' ? req.query.txn : '';
    const info = await deps.provider.getTransaction(txn);
    if (!info) return void res.status(400).type('html').send(page('エラー', '<p>認可リクエストが見つからないか、期限切れです。接続を最初からやり直してください。</p>'));
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.redirect(302, deps.identity.loginUrl(`/oauth/consent?txn=${encodeURIComponent(txn)}`));
    const t = await deps.repo.getTenant(user.tenantId);
    if (!t || t.status !== 'active') return void res.status(403).type('html').send(page('エラー', '<p>このテナントは利用できません。</p>'));
    const wantsWrite = info.scopes.includes('files:write');
    res.type('html').send(
      page(
        'AI の接続を許可しますか',
        `<p><strong>${esc(info.clientName)}</strong> が、あなた(${esc(user.email)} / ${esc(t.name)})の資料にアクセスします。</p>
<form method="post" action="/oauth/consent">
<input type="hidden" name="txn" value="${esc(txn)}"><input type="hidden" name="csrf" value="${csrf(txn, user.id)}">
<label><input type="checkbox" checked disabled> 資料の検索・読取</label><br>
${wantsWrite ? '<label><input type="checkbox" name="write" value="1" checked> 資料の新規保存(既存ファイルの更新・削除はできません)</label><br>' : ''}
<button name="decision" value="allow">許可する</button> <button name="decision" value="deny">拒否する</button>
</form>`,
      ),
    );
  });

  app.post('/oauth/consent', express.urlencoded({ extended: false }), async (req, res) => {
    const user = await deps.identity.currentUser(req);
    const txn = String(req.body?.txn ?? '');
    if (!user || req.body?.csrf !== csrf(txn, user.id)) return void res.status(403).send('forbidden');
    try {
      if (req.body?.decision !== 'allow') return void res.redirect(302, await deps.provider.deny(txn));
      const scopes: Scope[] = req.body?.write ? ['files:read', 'files:write'] : ['files:read'];
      const url = await deps.provider.approve(txn, user, scopes);
      audit({ event: 'grant_approved', user_id: user.id, tenant_id: user.tenantId, scopes });
      res.redirect(302, url);
    } catch {
      res.status(400).type('html').send(page('エラー', '<p>認可リクエストが見つからないか、期限切れです。</p>'));
    }
  });

  // --- アプリ・コネクタ向けトークン検証(RFC 7662 相当。アプリ側がバックチャネルで呼ぶ) ---
  app.post('/oauth/introspect', express.urlencoded({ extended: false }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const m = /^Basic (.+)$/.exec(String(req.headers.authorization ?? ''));
    const [id, secret] = m ? Buffer.from(m[1]!, 'base64').toString('utf8').split(/:(.*)/s) : [];
    const connector = (deps.connectors ?? []).find((c) => c.id === id);
    const given = createHash('sha256').update(secret ?? '').digest();
    const want = Buffer.from(connector?.secretSha256 ?? '0'.repeat(64), 'hex');
    if (!connector || want.length !== given.length || !timingSafeEqual(given, want)) {
      audit({ event: 'rejected', reason: 'connector_auth_failed' });
      return void res.status(401).json({ error: 'invalid_client' });
    }
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const r = await deps.provider.introspect(token, connector.resource);
    audit({ event: 'connector_introspect', connector_id: connector.id, active: r.active });
    res.json(r);
  });

  // --- 一般ユーザー向け画面 ---
  app.get('/app', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.redirect(302, deps.identity.loginUrl('/app'));
    res.setHeader('Cache-Control', 'no-store');
    const ga = deps.analytics && /^G-[A-Z0-9]{6,12}$/.test(deps.analytics.measurementId) ? deps.analytics.measurementId : undefined;
    // 計測を有効にするときだけ、Google の配信元と送信先を CSP で許可する(それ以外は従来どおり自分自身のみ)
    // Google Picker(Drive のファイル選択)を使うときだけ、Google の配信元とフレームを許可する
    const picker = Boolean(deps.driveOAuth?.cfg.pickerApiKey);
    const src = ["'unsafe-inline'", ...(ga ? ['https://www.googletagmanager.com'] : []), ...(picker ? ['https://apis.google.com', 'https://www.gstatic.com'] : [])];
    const conn = ["'self'", ...(ga ? ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com'] : []), ...(picker ? ['https://www.googleapis.com'] : [])];
    const img = ["'self'", ...(ga ? ['https://*.google-analytics.com', 'https://*.googletagmanager.com'] : []), ...(picker ? ['https://*.gstatic.com', 'https://*.googleusercontent.com'] : [])];
    const csp = `default-src 'self'; script-src ${src.join(' ')}; connect-src ${conn.join(' ')}; img-src ${img.join(' ')}; style-src 'unsafe-inline'; ${picker ? "frame-src https://docs.google.com https://drive.google.com; " : ''}frame-ancestors 'none'; base-uri 'none'`;
    res.setHeader('Content-Security-Policy', csp);
    res.type('html').send(appHtml({ gaId: ga }));
  });
  app.get('/api/apps', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    // 契約(テナント)× アカウントの権限で、開き先を決める。契約中で許可あり → アプリ / 未契約 → 紹介ページ / 契約中だが権限なし → 開き先なし
    const tenant = await deps.repo.getTenant(user.tenantId);
    const contracted = new Set(tenant?.contractedApps ?? []);
    res.json({
      apps: APP_CATALOG.map((a) => {
        const { appUrl, lpUrl, ...rest } = a;
        if (!a.product) return { ...rest, contracted: true, allowed: true, openUrl: null };
        const isContracted = contracted.has(a.id);
        const allowed = canOpenApp(tenant, user, a.id);
        return { ...rest, contracted: isContracted, allowed, openUrl: allowed ? ((deps.sso ?? []).find((x) => x.id === a.id)?.startUrl ?? appUrl ?? null) : !isContracted ? (lpUrl ?? null) : null };
      }),
    });
  });
  // --- シングルサインオン(OS がログインを担い、契約中・権限ありのアプリへ ID・パスワードなしで入れる) ---
  // 流れ(アプリ起点): アプリが state と PKCE を作る → /sso/authorize → OS にログイン済みなら自動で戻る → アプリが /sso/token で本人情報を受け取る。
  // 認可コードは 60 秒・1 回限り・戻り先と PKCE に束縛。アプリはサーバー間(クライアント認証)で受け取るため、ブラウザには本人情報が渡らない。
  const ssoApp = (id: unknown) => (deps.sso ?? []).find((x) => x.id === id);
  app.get('/sso/authorize', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const q = req.query;
    const client = ssoApp(q.client_id);
    // クライアントと戻り先が確認できるまでは、戻り先へリダイレクトしない(オープンリダイレクト対策)
    if (!client || typeof q.redirect_uri !== 'string' || !client.redirectUris.includes(q.redirect_uri)) return void res.status(400).type('html').send(page('エラー', '<p>要求が正しくありません。</p>'));
    const back = (params: Record<string, string>) => {
      const u = new URL(client.redirectUris.find((r) => r === q.redirect_uri)!);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      if (typeof q.state === 'string') u.searchParams.set('state', q.state);
      return u.href;
    };
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || typeof q.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge) || typeof q.state !== 'string' || q.state.length < 8 || q.state.length > 200) return void res.redirect(302, back({ error: 'invalid_request' }));
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.redirect(302, deps.identity.loginUrl(req.originalUrl));
    const tenant = await deps.repo.getTenant(user.tenantId);
    const allowed = canUseAppNow(tenant, user, client.id);
    if (!allowed) {
      audit({ event: 'sso_denied', user_id: user.id, tenant_id: user.tenantId, app: client.id });
      return void res.redirect(302, back({ error: 'access_denied' }));
    }
    const code = randomBytes(32).toString('base64url');
    const provider = (await deps.identity.sessionProvider?.(req)) ?? null;
    await deps.repo.putOAuth('ssocode', createHash('sha256').update(code).digest('hex'), { userId: user.id, clientId: client.id, redirectUri: q.redirect_uri, challenge: q.code_challenge, provider, expiresAt: Date.now() + 60_000 }, Date.now() + 60_000);
    audit({ event: 'sso_code_issued', user_id: user.id, tenant_id: user.tenantId, app: client.id });
    res.redirect(302, back({ code }));
  });
  app.post('/sso/token', express.urlencoded({ extended: false }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const m = /^Basic (.+)$/.exec(String(req.headers.authorization ?? ''));
    const [id, sec] = m ? Buffer.from(m[1]!, 'base64').toString('utf8').split(/:(.*)/s) : [];
    const client = ssoApp(id);
    const given = createHash('sha256').update(sec ?? '').digest();
    const want = Buffer.from(client?.secretSha256 ?? '0'.repeat(64), 'hex');
    if (!client || want.length !== given.length || !timingSafeEqual(given, want)) return void res.status(401).json({ error: 'invalid_client' });
    const b = req.body ?? {};
    const rec = typeof b.code === 'string' ? await deps.repo.takeOAuth<{ userId: string; clientId: string; redirectUri: string; challenge: string; provider: string | null; expiresAt: number }>('ssocode', createHash('sha256').update(b.code).digest('hex')) : null; // 1 回限り
    const verifier = typeof b.code_verifier === 'string' ? b.code_verifier : '';
    const okPkce = rec && createHash('sha256').update(verifier).digest('base64url') === rec.challenge;
    if (!rec || rec.expiresAt < Date.now() || rec.clientId !== client.id || rec.redirectUri !== b.redirect_uri || !okPkce) return void res.status(400).json({ error: 'invalid_grant' });
    const user = await deps.repo.getUser(rec.userId);
    const tenant = user ? await deps.repo.getTenant(user.tenantId) : null;
    // 発行後に契約・権限・状態が変わっていたら渡さない
    if (!user || !tenant || !canUseAppNow(tenant, user, client.id)) return void res.status(400).json({ error: 'invalid_grant' });
    // メールを『確認済み』として渡してよいのは、Google ログイン(Google が確認)か、運営者が確認した会社ドメインのときだけ。
    // それ以外では、管理者が他人のメールアドレスでアカウントを発行して、アプリ側の既存アカウントを乗っ取れてしまうため。
    const domain = user.email.split('@')[1]?.toLowerCase() ?? '';
    const verified = rec.provider === 'google' || (tenant.verifiedDomains ?? []).map((x) => x.toLowerCase()).includes(domain);
    audit({ event: 'sso_token_issued', user_id: user.id, tenant_id: user.tenantId, app: client.id, email_verified: verified });
    res.json({ sub: user.id, email: user.email, email_verified: verified, tenant_id: user.tenantId, tenant_name: tenant.name, role: user.role });
  });

  // --- セキュリティ設定(スマホ・全端末ログアウト) ---
  app.get('/api/workspace/security', async (req, res) => {
    const user = await adminOf(req, res, true);
    if (!user) return;
    const t = await deps.repo.getTenant(user.tenantId);
    res.json({ mobilePolicy: t?.mobilePolicy ?? 'restrict' });
  });
  app.post('/api/workspace/security', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const p = req.body?.mobilePolicy;
    if (!['allow', 'restrict', 'block'].includes(p)) return void res.status(400).json({ error: 'INVALID' });
    const t = await deps.repo.getTenant(user.tenantId);
    if (!t) return void res.status(404).json({ error: 'not_found' });
    await deps.repo.putTenant({ ...t, mobilePolicy: p });
    audit({ event: 'mobile_policy_changed', user_id: user.id, tenant_id: user.tenantId, mobile_policy: p });
    res.json({ status: 'ok' });
  });
  // 全端末ログアウト: 自分自身は誰でも、他のメンバーは owner/admin が行える(以降に作られたセッションだけ有効)
  app.post('/api/members/:id/signout', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const target = String(req.params.id) === 'me' ? user : await deps.repo.getUser(String(req.params.id));
    if (!target || target.tenantId !== user.tenantId || (target.id !== user.id && !isAdmin(user))) return void res.status(404).json({ error: 'not_found' });
    await deps.repo.putUser({ ...target, sessionsValidFrom: new Date().toISOString() });
    for (const g of await deps.repo.listGrants(target.id)) await deps.provider.revokeGrant(g.id); // AI の接続も止める
    audit({ event: 'signout_all', user_id: user.id, tenant_id: user.tenantId, target_user_id: target.id });
    res.json({ status: 'ok' });
  });
  // --- メンバーと権限(owner / admin のみ。自分のテナントだけ) ---
  app.get('/api/members', async (req, res) => {
    const user = await adminOf(req, res, true);
    if (!user) return;
    const [users, tenant, acls] = await Promise.all([deps.repo.listUsers(user.tenantId), deps.repo.getTenant(user.tenantId), deps.repo.listAreaAcls(user.tenantId)]);
    const aclOf = new Map(acls.map((x) => [x.areaId, x]));
    const restrictedAreas = AREA_CATALOG.filter((c) => (aclOf.get(c.id) ? aclOf.get(c.id)!.restricted : c.sensitive)).map((c) => ({ id: c.id, name: c.name }));
    const contracted = tenant?.contractedApps ?? [];
    res.json({
      members: users.map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
        status: u.status,
        appAccess: u.appAccess ?? null, // null = 契約中のすべて
        areaIds: restrictedAreas.filter((r) => (aclOf.get(r.id)?.allowedUserIds ?? []).includes(u.id)).map((r) => r.id),
      })),
      contractedApps: APP_CATALOG.filter((a) => a.product && contracted.includes(a.id)).map((a) => ({ id: a.id, name: a.name })),
      restrictedAreas,
      seatLimit: tenant?.seatLimit ?? null,
      seatsUsed: users.filter((u) => u.status === 'active').length,
    });
  });
  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
  /** 領域の許可メンバーを、このユーザーについて設定する(制限中の領域だけが対象) */
  const setMemberAreas = async (tenantId: string, userId: string, areaIds: string[], actorId: string) => {
    const acls = new Map((await deps.repo.listAreaAcls(tenantId)).map((x) => [x.areaId, x]));
    for (const c of AREA_CATALOG) {
      const acl = acls.get(c.id);
      if (!(acl ? acl.restricted : c.sensitive)) continue;
      const set = new Set(acl?.allowedUserIds ?? []);
      if (areaIds.includes(c.id)) set.add(userId);
      else set.delete(userId);
      await deps.repo.putAreaAcl({ tenantId, areaId: c.id, folderId: acl?.folderId, restricted: true, allowedUserIds: [...set], allowedGroupIds: acl?.allowedGroupIds, updatedBy: actorId, updatedAt: new Date().toISOString() });
    }
  };
  const parseAppAccess = async (tenantId: string, v: unknown): Promise<string[] | null | undefined | 'bad'> => {
    if (v === undefined) return undefined; // 変更しない
    if (v === null) return null; // 契約中のすべて
    if (!Array.isArray(v) || v.length > 50) return 'bad';
    const contracted = new Set((await deps.repo.getTenant(tenantId))?.contractedApps ?? []);
    const ids = [...new Set((v as unknown[]).map(String))];
    return ids.every((id) => contracted.has(id)) ? ids : 'bad'; // 契約していないアプリの権限は付けられない
  };
  const validAreaIds = (v: unknown): string[] | undefined | 'bad' => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v)) return 'bad';
    const ids = [...new Set((v as unknown[]).map(String))];
    return ids.every((id) => AREA_CATALOG.some((c) => c.id === id)) ? ids : 'bad';
  };
  // アカウントの発行(owner / admin)。ログインは Google ログインでメールアドレスに結び付く想定(未実装: GCP 整備後)
  app.post('/api/members', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const b = req.body ?? {};
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const role = b.role === undefined ? 'member' : b.role;
    if (!EMAIL_RE.test(email) || !['owner', 'admin', 'member'].includes(role)) return void res.status(400).json({ error: 'INVALID' });
    if (user.role !== 'owner' && role !== 'member') return void res.status(403).json({ error: 'forbidden' }); // 管理者が発行できるのはメンバーだけ
    const appAccess = await parseAppAccess(user.tenantId, b.appAccess);
    const areaIds = validAreaIds(b.areaIds);
    if (appAccess === 'bad' || areaIds === 'bad') return void res.status(400).json({ error: 'INVALID' });
    if (await deps.repo.findUserByEmail(email)) return void res.status(409).json({ error: 'email_in_use' }); // 他社を含め、存在の詳細は返さない
    const [tenant, all] = await Promise.all([deps.repo.getTenant(user.tenantId), deps.repo.listUsers(user.tenantId)]);
    if (!hasFreeSeat(tenant, all.filter((u) => u.status === 'active').length)) return void res.status(409).json({ error: 'seat_limit' });
    const created = { id: newId('usr'), tenantId: user.tenantId, email, role: role as User['role'], status: 'active' as const, ...(appAccess ? { appAccess } : {}) };
    await deps.repo.putUser(created);
    if (areaIds) await setMemberAreas(user.tenantId, created.id, areaIds, user.id);
    audit({ event: 'member_invited', user_id: user.id, tenant_id: user.tenantId, target_user_id: created.id, role });
    res.status(201).json({ member: { id: created.id, email, role, status: 'active' } });
  });
  app.post('/api/members/:id', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const target = await deps.repo.getUser(String(req.params.id));
    if (!target || target.tenantId !== user.tenantId) return void res.status(404).json({ error: 'not_found' }); // 他テナントの有無は漏らさない
    const role = req.body?.role;
    const status = req.body?.status;
    if (role !== undefined && !['owner', 'admin', 'member'].includes(role)) return void res.status(400).json({ error: 'INVALID' });
    if (status !== undefined && !['active', 'removed'].includes(status)) return void res.status(400).json({ error: 'INVALID' });
    if (user.role !== 'owner' && (target.role === 'owner' || role === 'owner' || (target.role === 'admin' && target.id !== user.id))) return void res.status(403).json({ error: 'forbidden' }); // owner の変更は owner だけ。admin 同士の変更も owner だけ
    const appAccess = await parseAppAccess(user.tenantId, req.body?.appAccess);
    const areaIds = validAreaIds(req.body?.areaIds);
    if (appAccess === 'bad' || areaIds === 'bad') return void res.status(400).json({ error: 'INVALID' });
    const next: User = { ...target, ...(role ? { role } : {}), ...(status ? { status } : {}) };
    if (appAccess === null) delete next.appAccess;
    else if (appAccess) next.appAccess = appAccess;
    // 最後の有効な owner を失わせない(自分自身の降格・削除を含む)
    const all = await deps.repo.listUsers(user.tenantId);
    const owners = all.map((u) => (u.id === next.id ? next : u)).filter((u) => u.role === 'owner' && u.status === 'active');
    if (owners.length === 0) return void res.status(409).json({ error: 'last_owner' });
    await deps.repo.putUser(next);
    if (areaIds) await setMemberAreas(user.tenantId, next.id, areaIds, user.id);
    if (next.status === 'removed') for (const g of await deps.repo.listGrants(next.id)) await deps.provider.revokeGrant(g.id); // 削除したら AI の接続も失効
    audit({ event: 'member_updated', user_id: user.id, tenant_id: user.tenantId, target_user_id: next.id, role: next.role, status: next.status, app_access: next.appAccess ?? 'all', areas_changed: areaIds !== undefined });
    res.json({ status: 'ok' });
  });
  // --- 領域ごとの閲覧制限 ---
  // 領域に結び付けたフォルダ配下は、restricted のとき owner/admin と許可されたメンバーだけが見える。
  // 制限は保存先(ストレージ)の層で効かせる: 画面・検索・MCP(AI)のどの経路でも、見えない領域は『存在しない』ものとして扱う。
  const isMobile = (req?: express.Request): boolean => Boolean(req) && (req!.headers['sec-ch-ua-mobile'] === '?1' || /Mobi|Android|iPhone|iPad|iPod/i.test(String(req!.headers['user-agent'] ?? '')));
  /** 携帯端末からのとき、会社の設定が『制限』(既定)なら、制限中の領域はオーナー・管理者にも見せない(Google のコンテキストアウェアアクセスに倣う) */
  const mobileRestricted = async (user: User, req?: express.Request): Promise<boolean> => isMobile(req) && ((await deps.repo.getTenant(user.tenantId))?.mobilePolicy ?? 'restrict') === 'restrict';
  const areaView = async (user: User, req?: express.Request) => {
    const mobileLimit = await mobileRestricted(user, req);
    const acls = new Map((await deps.repo.listAreaAcls(user.tenantId)).map((a) => [a.areaId, a]));
    const myGroups = new Set((await deps.repo.listGroups(user.tenantId)).filter((g) => g.memberIds.includes(user.id)).map((g) => g.id));
    const info = AREA_CATALOG.map((c) => {
      const acl = acls.get(c.id);
      const restricted = acl ? acl.restricted : c.sensitive;
      const canView = canViewArea({ restricted, acl, user, myGroupIds: myGroups, mobileLimited: mobileLimit });
      return { catalog: c, acl, restricted, canView };
    });
    const hiddenFolders = info.filter((i) => !i.canView && i.acl?.folderId).map((i) => i.acl!.folderId!);
    return { info, hiddenFolders, canViewArea: (id?: string) => !id || (info.find((i) => i.catalog.id === id)?.canView ?? false) };
  };
  /** そのユーザーが見てよい範囲のストレージ。制限が必要なのに対応していない保存先では、安全側に倒して使わせない */
  const storageFor = async (user: User, binding: DriveBinding, rootOverride?: string, req?: express.Request): Promise<WritableStorage> => {
    const base = await deps.resolveStorage(rootOverride ? { ...binding, rootFolderId: rootOverride } : binding);
    const { hiddenFolders } = await areaView(user, req);
    if (hiddenFolders.length === 0) return base;
    if (!base.withHidden) throw new Error('この保存先は領域ごとの閲覧制限に対応していません');
    return base.withHidden(hiddenFolders);
  };
  const FOLDER_ID = /^[A-Za-z0-9_-]{2,128}$/;
  app.post('/api/areas/:id/settings', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const area = AREA_CATALOG.find((a) => a.id === req.params.id);
    if (!area) return void res.status(404).json({ error: 'not_found' });
    const b = req.body ?? {};
    const folderId = b.folderId === null || b.folderId === '' || b.folderId === undefined ? undefined : String(b.folderId).trim();
    if (folderId !== undefined && !FOLDER_ID.test(folderId)) return void res.status(400).json({ error: 'INVALID' });
    if (typeof b.restricted !== 'boolean' || !Array.isArray(b.allowedUserIds) || b.allowedUserIds.length > 500) return void res.status(400).json({ error: 'INVALID' });
    const members = new Map((await deps.repo.listUsers(user.tenantId)).filter((u) => u.status === 'active').map((u) => [u.id, u]));
    const allowed: string[] = [...new Set<string>((b.allowedUserIds as unknown[]).map(String))];
    if (allowed.some((id) => !members.has(id))) return void res.status(400).json({ error: 'INVALID_MEMBER' });
    const groupsNow = await deps.repo.listGroups(user.tenantId);
    const prev = (await deps.repo.listAreaAcls(user.tenantId)).find((a) => a.areaId === area.id);
    let allowedGroups: string[] = prev?.allowedGroupIds ?? [];
    if (b.allowedGroupIds !== undefined) {
      if (!Array.isArray(b.allowedGroupIds) || b.allowedGroupIds.length > 100) return void res.status(400).json({ error: 'INVALID' });
      allowedGroups = [...new Set<string>((b.allowedGroupIds as unknown[]).map(String))];
      if (allowedGroups.some((id) => !groupsNow.some((g) => g.id === id))) return void res.status(400).json({ error: 'INVALID_GROUP' });
    }
    const others = (await deps.repo.listAreaAcls(user.tenantId)).filter((a) => a.areaId !== area.id);
    if (folderId && others.some((a) => a.folderId === folderId)) return void res.status(409).json({ error: 'folder_in_use' });
    if (folderId) {
      const binding = await resolveBinding(deps.repo, user.id, user.tenantId);
      if (!binding) return void res.status(409).json({ error: 'drive_not_connected' });
      try {
        const st = await deps.resolveStorage(binding);
        await st.stat(folderId); // 保存先の範囲内にあることを確認(範囲外・存在しないは区別しない)
      } catch {
        return void res.status(400).json({ error: 'folder_not_found' });
      }
    }
    await deps.repo.putAreaAcl({ tenantId: user.tenantId, areaId: area.id, folderId, restricted: b.restricted, allowedUserIds: allowed, allowedGroupIds: allowedGroups, updatedBy: user.id, updatedAt: new Date().toISOString() });
    audit({ event: 'area_settings_updated', user_id: user.id, tenant_id: user.tenantId, area_id: area.id, restricted: b.restricted, allowed: allowed.length, has_folder: Boolean(folderId) });
    res.json({ status: 'ok' });
  });

  // --- グループ(部署・チーム。階層なし。領域の閲覧許可をグループ単位で行う) ---
  const groupView = (g: { id: string; name: string; memberIds: string[] }) => ({ id: g.id, name: g.name, memberIds: g.memberIds });
  const parseGroupInput = async (tenantId: string, b: Record<string, unknown>, partial: boolean): Promise<{ name?: string; memberIds?: string[] } | 'bad'> => {
    const out: { name?: string; memberIds?: string[] } = {};
    if (b.name !== undefined || !partial) {
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      if (!name || name.length > 40) return 'bad';
      out.name = name;
    }
    if (b.memberIds !== undefined || !partial) {
      if (!Array.isArray(b.memberIds) || b.memberIds.length > 1000) return 'bad';
      const ids = [...new Set<string>((b.memberIds as unknown[]).map(String))];
      const active = new Set((await deps.repo.listUsers(tenantId)).filter((u) => u.status === 'active').map((u) => u.id));
      if (ids.some((id) => !active.has(id))) return 'bad';
      out.memberIds = ids;
    }
    return out;
  };
  app.get('/api/groups', async (req, res) => {
    const user = await adminOf(req, res, true);
    if (!user) return;
    res.json({ groups: (await deps.repo.listGroups(user.tenantId)).sort((a, b) => a.name.localeCompare(b.name, 'ja')).map(groupView) });
  });
  app.post('/api/groups', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const existing = await deps.repo.listGroups(user.tenantId);
    if (existing.length >= 200) return void res.status(409).json({ error: 'group_limit' });
    const p = await parseGroupInput(user.tenantId, req.body ?? {}, false);
    if (p === 'bad') return void res.status(400).json({ error: 'INVALID' });
    if (existing.some((g) => g.name === p.name)) return void res.status(409).json({ error: 'name_in_use' });
    const g = { id: newId('grp'), tenantId: user.tenantId, name: p.name!, memberIds: p.memberIds! };
    await deps.repo.putGroup(g);
    audit({ event: 'group_created', user_id: user.id, tenant_id: user.tenantId, group_id: g.id, members: g.memberIds.length });
    res.json({ group: groupView(g) });
  });
  app.post('/api/groups/:id', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const cur = (await deps.repo.listGroups(user.tenantId)).find((g) => g.id === req.params.id);
    if (!cur) return void res.status(404).json({ error: 'not_found' });
    const p = await parseGroupInput(user.tenantId, req.body ?? {}, true);
    if (p === 'bad') return void res.status(400).json({ error: 'INVALID' });
    const next = { ...cur, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.memberIds !== undefined ? { memberIds: p.memberIds } : {}) };
    await deps.repo.putGroup(next);
    audit({ event: 'group_updated', user_id: user.id, tenant_id: user.tenantId, group_id: cur.id, members: next.memberIds.length });
    res.json({ group: groupView(next) });
  });
  app.delete('/api/groups/:id', async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const cur = (await deps.repo.listGroups(user.tenantId)).find((g) => g.id === req.params.id);
    if (!cur) return void res.status(404).json({ error: 'not_found' });
    for (const a of await deps.repo.listAreaAcls(user.tenantId)) {
      if (a.allowedGroupIds?.includes(cur.id)) await deps.repo.putAreaAcl({ ...a, allowedGroupIds: a.allowedGroupIds.filter((x) => x !== cur.id), updatedBy: user.id, updatedAt: new Date().toISOString() });
    }
    await deps.repo.deleteGroup(user.tenantId, cur.id);
    audit({ event: 'group_deleted', user_id: user.id, tenant_id: user.tenantId, group_id: cur.id });
    res.json({ status: 'ok' });
  });
  // --- タスク・予定(OS 内の機能。AI にも将来つなぐ) ---
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const validDate = (v: unknown): v is string => typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  const memberOf = async (tenantId: string, id: string) => {
    const u = await deps.repo.getUser(id);
    return u && u.tenantId === tenantId && u.status === 'active' ? u : null;
  };
  const userOf = async (req: express.Request, res: express.Response, write = false) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    if (write && req.headers['x-requested-with'] !== 'shigotoku') return void res.status(403).json({ error: 'forbidden' });
    return user;
  };
  app.get('/api/people', async (req, res) => {
    const user = await userOf(req, res);
    if (!user) return;
    const users = (await deps.repo.listUsers(user.tenantId)).filter((u) => u.status === 'active');
    res.json({ people: users.map((u) => ({ id: u.id, email: u.email })) });
  });
  app.get('/api/tasks', async (req, res) => {
    const user = await userOf(req, res);
    if (!user) return;
    const view = await areaView(user, req);
    const all = req.query.scope === 'all' && isAdmin(user);
    const items = (await deps.repo.listTasks(user.tenantId)).filter((t) => (all || t.assigneeId === user.id || t.createdBy === user.id) && view.canViewArea(t.areaId));
    items.sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.createdAt.localeCompare(b.createdAt));
    res.json({ tasks: items });
  });
  app.post('/api/tasks', express.json(), async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const b = req.body ?? {};
    const title = text(b.title, 200);
    if (!title) return void res.status(400).json({ error: 'INVALID' });
    if (b.dueDate !== undefined && b.dueDate !== null && b.dueDate !== '' && !validDate(b.dueDate)) return void res.status(400).json({ error: 'INVALID' });
    const assigneeId = b.assigneeId ? String(b.assigneeId) : user.id;
    if (!(await memberOf(user.tenantId, assigneeId))) return void res.status(400).json({ error: 'INVALID_MEMBER' });
    const areaId = b.areaId ? String(b.areaId) : undefined;
    if (areaId && !AREA_CATALOG.some((a) => a.id === areaId)) return void res.status(400).json({ error: 'INVALID' });
    if (!(await areaView(user, req)).canViewArea(areaId)) return void res.status(403).json({ error: 'forbidden' });
    const task = { id: newId('task'), tenantId: user.tenantId, title, notes: text(b.notes, 2000) || undefined, assigneeId, createdBy: user.id, dueDate: b.dueDate || undefined, status: 'open' as const, areaId, createdAt: new Date().toISOString() };
    await deps.repo.putTask(task);
    audit({ event: 'task_created', user_id: user.id, tenant_id: user.tenantId, task_id: task.id });
    res.status(201).json({ task });
  });
  app.post('/api/tasks/:id', express.json(), async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const t = await deps.repo.getTask(user.tenantId, String(req.params.id));
    const involved = t && (t.assigneeId === user.id || t.createdBy === user.id || isAdmin(user));
    if (!t || !involved || !(await areaView(user, req)).canViewArea(t.areaId)) return void res.status(404).json({ error: 'not_found' });
    const b = req.body ?? {};
    const next = { ...t };
    if (b.status !== undefined) {
      if (b.status !== 'open' && b.status !== 'done') return void res.status(400).json({ error: 'INVALID' });
      next.status = b.status;
      next.doneAt = b.status === 'done' ? new Date().toISOString() : undefined;
    }
    if (b.title !== undefined) {
      const title = text(b.title, 200);
      if (!title) return void res.status(400).json({ error: 'INVALID' });
      next.title = title;
    }
    if (b.dueDate !== undefined) {
      if (b.dueDate && !validDate(b.dueDate)) return void res.status(400).json({ error: 'INVALID' });
      next.dueDate = b.dueDate || undefined;
    }
    if (b.assigneeId !== undefined) {
      if (!(await memberOf(user.tenantId, String(b.assigneeId)))) return void res.status(400).json({ error: 'INVALID_MEMBER' });
      next.assigneeId = String(b.assigneeId);
    }
    await deps.repo.putTask(next);
    audit({ event: 'task_updated', user_id: user.id, tenant_id: user.tenantId, task_id: t.id, status: next.status });
    res.json({ task: next });
  });
  app.post('/api/tasks/:id/delete', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const t = await deps.repo.getTask(user.tenantId, String(req.params.id));
    if (!t || (t.createdBy !== user.id && !isAdmin(user)) || !(await areaView(user, req)).canViewArea(t.areaId)) return void res.status(404).json({ error: 'not_found' });
    await deps.repo.deleteTask(user.tenantId, t.id);
    audit({ event: 'task_deleted', user_id: user.id, tenant_id: user.tenantId, task_id: t.id });
    res.json({ status: 'deleted' });
  });
  app.get('/api/events', async (req, res) => {
    const user = await userOf(req, res);
    if (!user) return;
    const from = validDate(req.query.from) ? req.query.from : '0000-01-01';
    const to = validDate(req.query.to) ? req.query.to : '9999-12-31';
    const view = await areaView(user, req);
    const items = (await deps.repo.listEvents(user.tenantId)).filter((e) => e.date >= from && e.date <= to && (e.scope === 'company' || e.createdBy === user.id) && view.canViewArea(e.areaId));
    items.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    res.json({ events: items });
  });
  app.post('/api/events', express.json(), async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const b = req.body ?? {};
    const title = text(b.title, 200);
    if (!title || !validDate(b.date)) return void res.status(400).json({ error: 'INVALID' });
    const startTime = b.startTime || undefined;
    const endTime = b.endTime || undefined;
    if ((startTime && !TIME_RE.test(startTime)) || (endTime && (!startTime || !TIME_RE.test(endTime) || endTime < startTime))) return void res.status(400).json({ error: 'INVALID' });
    const scope = b.scope === 'private' ? 'private' : 'company';
    const areaId = b.areaId ? String(b.areaId) : undefined;
    if (areaId && !AREA_CATALOG.some((a) => a.id === areaId)) return void res.status(400).json({ error: 'INVALID' });
    if (!(await areaView(user, req)).canViewArea(areaId)) return void res.status(403).json({ error: 'forbidden' });
    const event = { id: newId('evt'), tenantId: user.tenantId, title, date: b.date, startTime, endTime, notes: text(b.notes, 2000) || undefined, createdBy: user.id, scope: scope as 'company' | 'private', areaId };
    await deps.repo.putEvent(event);
    audit({ event: 'event_created', user_id: user.id, tenant_id: user.tenantId, event_id: event.id });
    res.status(201).json({ event });
  });
  app.post('/api/events/:id/delete', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const e = await deps.repo.getEvent(user.tenantId, String(req.params.id));
    if (!e || (e.createdBy !== user.id && !isAdmin(user)) || (e.scope === 'private' && e.createdBy !== user.id) || !(await areaView(user, req)).canViewArea(e.areaId)) return void res.status(404).json({ error: 'not_found' });
    await deps.repo.deleteEvent(user.tenantId, e.id);
    audit({ event: 'event_deleted', user_id: user.id, tenant_id: user.tenantId, event_id: e.id });
    res.json({ status: 'deleted' });
  });
  // --- ファイル検索・プレビュー(画面用。MCP と同じ ScopedStorage = 許可されたフォルダの中だけ。本文はテキストとして返す) ---
  const docUser = async (req: express.Request, res: express.Response) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    if (!limiter.allow(`ui:${user.id}`)) return void res.status(429).json({ error: 'rate_limited' });
    const binding = await resolveBinding(deps.repo, user.id, user.tenantId);
    if (!binding) return void res.status(409).json({ error: 'drive_not_connected' });
    const areaId = typeof req.query.area === 'string' ? req.query.area : undefined;
    let root: string | undefined;
    if (areaId) {
      const v = await areaView(user, req);
      const a = v.info.find((i) => i.catalog.id === areaId);
      if (!a) return void res.status(404).json({ error: 'not_found' });
      if (!a.canView) return void res.status(403).json({ error: 'forbidden' });
      root = a.acl?.folderId;
    }
    return { user, storage: await storageFor(user, binding, root, req) };
  };
  app.get('/api/documents/search', async (req, res) => {
    const ctx = await docUser(req, res);
    if (!ctx) return;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    if (!q) return void res.status(400).json({ error: 'INVALID' });
    const items = await ctx.storage.search(q, 20);
    audit({ event: 'ui_search', user_id: ctx.user.id, tenant_id: ctx.user.tenantId, results: items.length });
    res.json({ results: items.map((m) => ({ id: m.id, title: m.name, mimeType: m.mimeType, modifiedTime: m.modifiedTime, url: m.url })) });
  });
  app.get('/api/documents/:id', async (req, res) => {
    const ctx = await docUser(req, res);
    if (!ctx) return;
    try {
      const r = await ctx.storage.read(String(req.params.id), 0, 20_000);
      audit({ event: 'ui_read', user_id: ctx.user.id, tenant_id: ctx.user.tenantId, document_id: r.meta.id });
      res.json({ id: r.meta.id, title: r.meta.name, url: r.meta.url, content: r.text ?? null, totalChars: r.totalChars, truncated: r.nextOffset !== undefined && r.nextOffset !== null, unsupportedReason: r.unsupportedReason ?? null });
    } catch {
      res.status(404).json({ error: 'NOT_FOUND' }); // 範囲外・存在しないを区別しない
    }
  });

  // --- 使用量・監査ログ(owner / admin のみ) ---
  app.get('/api/usage', async (req, res) => {
    const user = await adminOf(req, res, true);
    if (!user) return;
    const tenant = await deps.repo.getTenant(user.tenantId);
    const periods: string[] = [];
    const d = new Date();
    for (let i = 0; i < 6; i++) periods.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
    const months = await Promise.all(periods.map(async (p) => ({ period: p, count: await deps.repo.getUsage(user.tenantId, p) })));
    res.json({ monthlyLimit: tenant?.monthlyOpLimit ?? null, months });
  });
  app.get('/api/audit', async (req, res) => {
    const user = await adminOf(req, res, true);
    if (!user) return;
    try {
      res.json({ events: await deps.repo.listAudit(user.tenantId, 100), note: '保存された監査ログの新しい順です' });
    } catch {
      res.json({ events: (recentAudit.get(user.tenantId) ?? []).slice(-100).reverse(), note: '保存先を読めなかったため、このインスタンスの直近のイベントを表示しています' });
    }
  });

  app.get('/api/areas', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    const v = await areaView(user, req);
    const admin = isAdmin(user);
    res.json({
      areas: v.info.map((i) => ({
        ...i.catalog,
        restricted: i.restricted,
        canView: i.canView,
        folderConfigured: Boolean(i.acl?.folderId),
        ...(admin ? { folderId: i.acl?.folderId ?? null, allowedUserIds: i.acl?.allowedUserIds ?? [], allowedGroupIds: i.acl?.allowedGroupIds ?? [] } : {}),
      })),
    });
  });
  app.get('/api/me', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    const [tenant, binding] = await Promise.all([deps.repo.getTenant(user.tenantId), resolveBinding(deps.repo, user.id, user.tenantId)]);
    res.json({
      id: user.id,
      email: user.email,
      role: user.role,
      tenantName: tenant?.name ?? '',
      driveConnected: Boolean(binding),
      mcpUrl: deps.mcpUrl.href,
      usageThisMonth: await deps.repo.getUsage(user.tenantId, new Date().toISOString().slice(0, 7)),
      monthlyLimit: tenant?.monthlyOpLimit ?? null,
    });
  });

  // --- 接続管理(OS 画面の API。接続解除) ---
  app.get('/api/connections', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    const grants = await deps.repo.listGrants(user.id);
    res.json({
      connections: grants.map((g) => ({ id: g.id, client: g.clientName, scopes: g.scopes, createdAt: g.createdAt, lastUsedAt: g.lastUsedAt, revokedAt: g.revokedAt })),
    });
  });
  app.post('/api/connections/:id/revoke', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    if (req.headers['x-requested-with'] !== 'shigotoku') return void res.status(403).json({ error: 'forbidden' });
    const g = await deps.repo.getGrant(String(req.params.id));
    if (!g || g.userId !== user.id) return void res.status(404).json({ error: 'not_found' }); // 他人の接続の有無は漏らさない
    await deps.provider.revokeGrant(g.id);
    audit({ event: 'grant_revoked', user_id: user.id, tenant_id: user.tenantId, grant_id: g.id });
    res.json({ status: 'revoked' });
  });

  // --- 成果物(OS 画面の API。承認は人間のみ。MCP からは呼べない) ---
  app.get('/api/artifacts', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    const items = await deps.repo.listArtifacts(user.tenantId);
    res.json({
      artifacts: items.map((a) => ({ id: a.artifactId, title: a.title, state: a.state, sourceClient: a.sourceClient, revisionOf: a.revisionOf, revisionNumber: a.revisionNumber, updatedAt: a.updatedAt, url: a.externalUrl })),
    });
  });
  app.post('/api/artifacts/:id/approve', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    if (req.headers['x-requested-with'] !== 'shigotoku') return void res.status(403).json({ error: 'forbidden' });
    try {
      const binding = await resolveBinding(deps.repo, user.id, user.tenantId);
      if (!binding) return void res.status(409).json({ error: 'drive_not_connected' });
      const a = await approveArtifact({ repo: deps.repo, storage: await storageFor(user, binding, undefined, req), user }, String(req.params.id));
      audit({ event: 'artifact_approved', user_id: user.id, tenant_id: user.tenantId, artifact_id: a.artifactId });
      res.json({ status: 'approved', state: a.state, approvedVersion: a.approvedVersion });
    } catch (e) {
      const code = e instanceof OsError ? e.code : 'INTERNAL';
      res.status(code === 'FORBIDDEN' ? 403 : code === 'NOT_FOUND' ? 404 : code === 'INTERNAL' ? 500 : 400).json({ error: code });
    }
  });

  // --- ワークスペース共有フォルダの登録(案 B: 顧客が OS の共通サービスアカウントへフォルダを共有する) ---
  // 取り違え防止: 登録者が「そのフォルダに検証ファイルを置ける」ことを確認してから結び付ける。
  // (他社のフォルダ ID を知っているだけでは登録できない。他テナントが使用中のフォルダも登録できない)
  const challenges = new Map<string, { token: string; folderId: string; expires: number }>();
  const adminOf = async (req: express.Request, res: express.Response, readOnly = false) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    if (!readOnly && req.headers['x-requested-with'] !== 'shigotoku') return void res.status(403).json({ error: 'forbidden' });
    if (user.role !== 'owner' && user.role !== 'admin') return void res.status(403).json({ error: 'forbidden' });
    return user;
  };
  app.get('/api/workspace/folder', async (req, res) => {
    const user = await deps.identity.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    const b = await deps.repo.getTenantBinding(user.tenantId);
    res.json({ folderId: b?.rootFolderId ?? null, shareWith: deps.serviceAccountEmail ?? null });
  });
  app.post('/api/workspace/folder/challenge', express.json(), async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const folderId = String(req.body?.folderId ?? '').trim();
    if (!/^[A-Za-z0-9_-]{2,128}$/.test(folderId)) return void res.status(400).json({ error: 'INVALID' });
    const existing = await deps.repo.findTenantBindingByFolder(folderId);
    if (existing && existing.tenantId !== user.tenantId) return void res.status(409).json({ error: 'folder_unavailable' });
    const token = newId('chl').replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
    challenges.set(user.tenantId, { token, folderId, expires: Date.now() + 15 * 60_000 });
    res.json({ markerFileName: `shigotoku-verify-${token}.txt`, shareWith: deps.serviceAccountEmail ?? null, expiresInSeconds: 900 });
  });
  app.post('/api/workspace/folder/verify', async (req, res) => {
    const user = await adminOf(req, res);
    if (!user) return;
    const ch = challenges.get(user.tenantId);
    if (!ch || ch.expires < Date.now()) return void res.status(400).json({ error: 'challenge_expired' });
    const existing = await deps.repo.findTenantBindingByFolder(ch.folderId);
    if (existing && existing.tenantId !== user.tenantId) return void res.status(409).json({ error: 'folder_unavailable' });
    try {
      const probe = await deps.resolveStorage({ userId: user.id, tenantId: user.tenantId, rootFolderId: ch.folderId } as DriveBinding);
      const hits = await probe.search(`shigotoku-verify-${ch.token}`, 5);
      if (!hits.some((h) => h.name === `shigotoku-verify-${ch.token}.txt`)) return void res.status(400).json({ error: 'marker_not_found' });
    } catch {
      return void res.status(400).json({ error: 'marker_not_found' }); // フォルダ未共有・存在しない場合も同じ応答(存在を漏らさない)
    }
    await deps.repo.putTenantBinding({ tenantId: user.tenantId, rootFolderId: ch.folderId });
    challenges.delete(user.tenantId);
    audit({ event: 'workspace_folder_bound', user_id: user.id, tenant_id: user.tenantId });
    res.json({ status: 'bound' });
  });
  // --- MCP(リソースサーバー) ---
  const bearer = requireBearerAuth({
    verifier: deps.provider,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(deps.mcpUrl),
    expectedResource: deps.mcpUrl,
  });
  app.post(deps.mcpUrl.pathname, bearer, express.json({ limit: '1mb' }), async (req, res) => {
    const auth = req.auth!;
    const x = auth.extra as { grantId: string; tenantId: string; userId: string; clientName: string };
    if (!limiter.allow(x.grantId)) {
      audit({ event: 'rejected', reason: 'rate_limited', grant_id: x.grantId });
      res.setHeader('Retry-After', '60');
      return void res.status(429).json({ error: 'rate_limited' });
    }
    const [grant, binding, tenant] = await Promise.all([deps.repo.getGrant(x.grantId), resolveBinding(deps.repo, x.userId, x.tenantId), deps.repo.getTenant(x.tenantId)]);
    // 二重の防御: 検証済みトークンでも、保存先のテナントが grant と一致しなければ拒否する
    if (!grant || !binding || !tenant || binding.tenantId !== grant.tenantId) {
      audit({ event: 'rejected', reason: 'no_drive_binding', grant_id: x.grantId });
      return void res.status(409).json({ error: 'drive_not_connected' });
    }
    void deps.repo.putGrant({ ...grant, lastUsedAt: new Date().toISOString() });
    const mcpUser = await deps.repo.getUser(x.userId);
    if (!mcpUser || mcpUser.status !== 'active') return void res.status(401).json({ error: 'unauthorized' });
    const storage = await storageFor(mcpUser, binding);
    const hiddenAreaIds = new Set((await areaView(mcpUser)).info.filter((i) => !i.canView).map((i) => i.catalog.id));
    const subject = `${x.userId}@${x.tenantId}`;

    const mcp = createMcpServer({
      storage,
      subject,
      audit: (e) => audit({ ...e, tenant_id: x.tenantId, grant_id: x.grantId, client: x.clientName }),
      scopes: auth.scopes,
      guard: async () => {
        const t = await deps.repo.getTenant(x.tenantId);
        if (!t || t.status !== 'active') throw new OsError('TENANT_SUSPENDED', 'このテナントは停止されています');
        const n = await deps.repo.incrementUsage(x.tenantId, new Date().toISOString().slice(0, 7));
        if (n > t.monthlyOpLimit) throw new OsError('LIMIT_REACHED', '今月の利用回数の上限に達しました');
      },
      tasks: {
        list: async () => (await deps.repo.listTasks(x.tenantId)).filter((t) => (t.assigneeId === x.userId || t.createdBy === x.userId) && (!t.areaId || !hiddenAreaIds.has(t.areaId))).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')).slice(0, 100).map((t) => ({ task_id: t.id, title: t.title, due_date: t.dueDate ?? null, status: t.status, notes: t.notes ?? null })),
        create: async (i) => {
          if (i.dueDate && !validDate(i.dueDate)) throw new OsError('INVALID', '期限の日付が正しくありません');
          const id = i.idempotencyKey ? 'task_' + createHash('sha256').update(`${x.userId}|${i.idempotencyKey}`).digest('hex').slice(0, 24) : newId('task');
          const existing = await deps.repo.getTask(x.tenantId, id);
          if (existing) return { task_id: existing.id, title: existing.title, due_date: existing.dueDate ?? null, duplicate: true };
          const task = { id, tenantId: x.tenantId, title: i.title.trim(), notes: i.notes?.trim() || undefined, assigneeId: x.userId, createdBy: x.userId, dueDate: i.dueDate, status: 'open' as const, createdAt: new Date().toISOString(), source: x.clientName };
          await deps.repo.putTask(task);
          return { task_id: id, title: task.title, due_date: task.dueDate ?? null, duplicate: false };
        },
        createEvent: async (i) => {
          if (!validDate(i.date)) throw new OsError('INVALID', '日付が正しくありません');
          const id = i.idempotencyKey ? 'evt_' + createHash('sha256').update(`${x.userId}|${i.idempotencyKey}`).digest('hex').slice(0, 24) : newId('evt');
          const existing = await deps.repo.getEvent(x.tenantId, id);
          if (existing) return { event_id: existing.id, title: existing.title, date: existing.date, duplicate: true };
          const ev = { id, tenantId: x.tenantId, title: i.title.trim(), date: i.date, startTime: i.startTime, endTime: i.endTime, createdBy: x.userId, scope: 'private' as const };
          await deps.repo.putEvent(ev);
          return { event_id: id, title: ev.title, date: ev.date, duplicate: false };
        },
      },
      save: async (input) => {
        const { artifact, duplicate } = await saveArtifact({ repo: deps.repo, storage, storageProvider: deps.storageProvider, grant }, input);
        return {
          artifact_id: artifact.artifactId,
          document_id: artifact.externalFileId,
          title: artifact.title,
          state: artifact.state,
          source_client: artifact.sourceClient,
          url: artifact.externalUrl,
          version: artifact.version,
          duplicate,
        };
      },
      update: async (input) => {
        const r = await updateArtifact({ repo: deps.repo, storage, storageProvider: deps.storageProvider, grant }, input);
        return {
          outcome: r.outcome,
          reason: r.reason,
          artifact_id: r.artifact.artifactId,
          document_id: r.artifact.externalFileId,
          title: r.artifact.title,
          state: r.artifact.state,
          version: r.artifact.version,
          revision_of: r.artifact.revisionOf,
          original_document_id: r.original?.externalFileId,
          url: r.artifact.externalUrl,
          duplicate: r.duplicate,
          ...(r.outcome === 'revision_created' ? { note: '直接の更新はできなかったため、新しい改訂版として保存しました。元の資料は変更されていません。' } : {}),
        };
      },
      info: (documentId) => getDocumentInfo({ repo: deps.repo, storage, grant }, documentId),
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all(deps.mcpUrl.pathname, (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'method_not_allowed' });
  });

  return app;
}

export function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve) => {
    const s = app.listen(port, () => resolve(s));
  });
}

/** ユーザー個別の保存先があればそれを、なければワークスペースの共有フォルダ(REQ-DRV-011)を使う */
async function resolveBinding(repo: Repository, userId: string, tenantId: string): Promise<DriveBinding | null> {
  const own = await repo.getBinding(userId);
  if (own) return own;
  const shared = await repo.getTenantBinding(tenantId);
  return shared ? { userId, tenantId: shared.tenantId, rootFolderId: shared.rootFolderId } : null;
}

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** オープンリダイレクト対策: 同一サイトの相対パスのみ許可 */
function safeNext(v: unknown): string {
  return typeof v === 'string' && /^\/(?!\/)[^\r\n]*$/.test(v) ? v : '/';
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function page(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><body style="font-family:sans-serif;max-width:640px;margin:2rem auto"><h1>${esc(title)}</h1>${body}</body>`;
}

export type { Response };
