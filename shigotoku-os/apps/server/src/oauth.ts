import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import { InvalidGrantError, InvalidTargetError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { newId, SCOPES, type Grant, type Repository, type Scope, type User } from './domain.ts';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const rand = (prefix: string): string => `${prefix}_${randomBytes(32).toString('base64url')}`;

export interface OAuthOptions {
  repo: Repository;
  /** MCP リソース識別子(アクセストークンの audience)。例: https://mcp.example/mcp */
  resource: URL;
  /** 同意画面の URL(OS バックエンド側) */
  consentUrl: URL;
  accessTokenTtlSec?: number; // 既定 15 分
  refreshTokenTtlSec?: number; // 既定 30 日
  codeTtlSec?: number;
  now?: () => number;
}

interface Txn {
  clientId: string;
  redirectUri: string;
  state?: string;
  scopes: Scope[];
  codeChallenge: string;
  resource?: string;
  createdAt: number;
}
interface Code {
  clientId: string;
  redirectUri: string;
  scopes: Scope[];
  codeChallenge: string;
  resource?: string;
  user: User;
  expiresAt: number;
}
interface AccessRec {
  grantId: string;
  clientId: string;
  scopes: Scope[];
  resource: string;
  expiresAt: number;
}
interface RefreshRec {
  grantId: string;
  clientId: string;
  scopes: Scope[];
  resource: string;
  expiresAt: number;
  used: boolean;
}

/**
 * OS 側の OAuth 認可サーバー(MCP 向け)。プロトコルの処理(PKCE・登録・失効・エンドポイント)は
 * 公式 MCP SDK のハンドラに任せ、ここでは「ユーザー同意・トークン発行・失効状態の検証」だけを実装する。
 * - Google の OAuth トークンは扱わない(完全に別系統)。
 * - アクセストークンは不透明トークン(ハッシュのみ保存)。毎回の検証で grant の失効を参照するため、
 *   接続解除後の新規操作は即時に拒否される。
 * - リフレッシュトークンはローテーション。使用済みトークンの再提示は grant ごと失効(盗用検知)。
 * 【インメモリ。本番は Firestore。複数インスタンスでは共有ストアが必要】
 */
export class ShigotokuOAuthProvider implements OAuthServerProvider {
  private readonly o: Required<Omit<OAuthOptions, 'repo' | 'resource' | 'consentUrl'>> & Pick<OAuthOptions, 'repo' | 'resource' | 'consentUrl'>;
  private readonly clients = new Map<string, OAuthClientInformationFull>();
  private readonly txns = new Map<string, Txn>();
  private readonly codes = new Map<string, Code>();
  private readonly access = new Map<string, AccessRec>();
  private readonly refresh = new Map<string, RefreshRec>();

  constructor(opts: OAuthOptions) {
    this.o = {
      accessTokenTtlSec: 15 * 60,
      refreshTokenTtlSec: 30 * 24 * 3600,
      codeTtlSec: 600,
      now: Date.now,
      ...opts,
    };
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: (id) => this.clients.get(id),
      registerClient: (info) => {
        const full = info as OAuthClientInformationFull;
        this.clients.set(full.client_id, full);
        return full;
      },
    };
  }

  private nowSec(): number {
    return Math.floor(this.o.now() / 1000);
  }

  // --- 認可(ユーザー同意) ---

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (params.resource && params.resource.href !== this.o.resource.href) {
      throw new InvalidTargetError('このサーバーは指定された resource を提供しません');
    }
    const requested = (params.scopes ?? []).filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
    const id = rand('txn');
    this.txns.set(id, {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      state: params.state,
      scopes: requested.length ? requested : ['files:read'],
      codeChallenge: params.codeChallenge,
      resource: (params.resource ?? this.o.resource).href,
      createdAt: this.o.now(),
    });
    const url = new URL(this.o.consentUrl);
    url.searchParams.set('txn', id);
    res.redirect(302, url.href);
  }

  /** 同意画面の表示用 */
  getTransaction(id: string): { clientName: string; scopes: Scope[] } | null {
    const t = this.txns.get(id);
    if (!t || this.o.now() - t.createdAt > 15 * 60_000) return null;
    const c = this.clients.get(t.clientId);
    return { clientName: c?.client_name ?? '不明', scopes: t.scopes };
  }

  /** ログイン済みユーザーが同意した。認可コードを発行してリダイレクト先 URL を返す */
  approve(txnId: string, user: User, allowedScopes: Scope[]): string {
    const t = this.txns.get(txnId);
    if (!t) throw new InvalidGrantError('認可リクエストが見つからないか、期限切れです');
    this.txns.delete(txnId);
    const scopes = t.scopes.filter((s) => allowedScopes.includes(s));
    const code = rand('code');
    this.codes.set(sha(code), {
      clientId: t.clientId,
      redirectUri: t.redirectUri,
      scopes: scopes.length ? scopes : ['files:read'],
      codeChallenge: t.codeChallenge,
      resource: t.resource,
      user,
      expiresAt: this.nowSec() + this.o.codeTtlSec,
    });
    const u = new URL(t.redirectUri);
    u.searchParams.set('code', code);
    if (t.state) u.searchParams.set('state', t.state);
    return u.href;
  }

  deny(txnId: string): string {
    const t = this.txns.get(txnId);
    if (!t) throw new InvalidGrantError('認可リクエストが見つからないか、期限切れです');
    this.txns.delete(txnId);
    const u = new URL(t.redirectUri);
    u.searchParams.set('error', 'access_denied');
    if (t.state) u.searchParams.set('state', t.state);
    return u.href;
  }

  // --- トークン ---

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const c = this.codes.get(sha(authorizationCode));
    if (!c || c.clientId !== client.client_id) throw new InvalidGrantError('認可コードが不正です');
    return c.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const key = sha(authorizationCode);
    const c = this.codes.get(key);
    this.codes.delete(key); // 1 回限り
    if (!c || c.clientId !== client.client_id || c.expiresAt < this.nowSec()) throw new InvalidGrantError('認可コードが不正または期限切れです');
    if (redirectUri && redirectUri !== c.redirectUri) throw new InvalidGrantError('redirect_uri が一致しません');
    if (resource && c.resource && resource.href !== c.resource) throw new InvalidTargetError('resource が一致しません');

    const grant: Grant = {
      id: newId('grant'),
      tenantId: c.user.tenantId,
      userId: c.user.id,
      clientId: client.client_id,
      clientName: client.client_name ?? '不明',
      scopes: c.scopes,
      createdAt: new Date(this.o.now()).toISOString(),
    };
    await this.o.repo.putGrant(grant);
    return this.issue(grant.id, client.client_id, c.scopes, c.resource ?? this.o.resource.href);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const key = sha(refreshToken);
    const r = this.refresh.get(key);
    if (!r || r.clientId !== client.client_id) throw new InvalidGrantError('リフレッシュトークンが不正です');
    if (r.used) {
      // 使用済みの再提示 = 盗用の疑い。grant ごと失効する
      await this.revokeGrant(r.grantId);
      throw new InvalidGrantError('リフレッシュトークンが再利用されたため、接続を解除しました');
    }
    if (r.expiresAt < this.nowSec()) throw new InvalidGrantError('リフレッシュトークンの期限切れです');
    const grant = await this.o.repo.getGrant(r.grantId);
    if (!grant || grant.revokedAt) throw new InvalidGrantError('接続は解除されています');
    if (resource && resource.href !== r.resource) throw new InvalidTargetError('resource が一致しません');
    r.used = true;
    const narrowed = scopes?.length ? r.scopes.filter((s) => scopes.includes(s)) : r.scopes;
    return this.issue(r.grantId, client.client_id, narrowed, r.resource);
  }

  private issue(grantId: string, clientId: string, scopes: Scope[], resource: string): OAuthTokens {
    const at = rand('sgk_at');
    const rt = rand('sgk_rt');
    const now = this.nowSec();
    this.access.set(sha(at), { grantId, clientId, scopes, resource, expiresAt: now + this.o.accessTokenTtlSec });
    this.refresh.set(sha(rt), { grantId, clientId, scopes, resource, expiresAt: now + this.o.refreshTokenTtlSec, used: false });
    return { access_token: at, token_type: 'Bearer', expires_in: this.o.accessTokenTtlSec, refresh_token: rt, scope: scopes.join(' ') };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const rec = this.access.get(sha(token));
    if (!rec || rec.expiresAt < this.nowSec()) throw new InvalidTokenError('アクセストークンが無効または期限切れです');
    const grant = await this.o.repo.getGrant(rec.grantId);
    if (!grant || grant.revokedAt) throw new InvalidTokenError('接続は解除されています');
    const user = await this.o.repo.getUser(grant.userId);
    const tenant = await this.o.repo.getTenant(grant.tenantId);
    if (!user || user.status !== 'active' || user.tenantId !== grant.tenantId) throw new InvalidTokenError('ユーザーが無効です');
    if (!tenant || tenant.status !== 'active') throw new InvalidTokenError('テナントが停止されています');
    return {
      token,
      clientId: rec.clientId,
      scopes: rec.scopes,
      expiresAt: rec.expiresAt,
      resource: new URL(rec.resource),
      extra: { grantId: grant.id, tenantId: grant.tenantId, userId: grant.userId, clientName: grant.clientName },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const key = sha(request.token);
    const rec = this.access.get(key) ?? this.refresh.get(key);
    if (rec && rec.clientId === client.client_id) await this.revokeGrant(rec.grantId);
  }

  /** 接続解除(OS 画面・管理者から)。以降の新規操作はすべて拒否される */
  async revokeGrant(grantId: string): Promise<void> {
    const g = await this.o.repo.getGrant(grantId);
    if (g && !g.revokedAt) await this.o.repo.putGrant({ ...g, revokedAt: new Date(this.o.now()).toISOString() });
  }
}
