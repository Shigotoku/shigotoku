import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
// 注意: InvalidTokenError のメッセージは WWW-Authenticate ヘッダに入る。ASCII 以外を入れると Express が例外を投げて 500(スタックトレース漏えい)になる。
import { InvalidGrantError, InvalidTargetError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { openSecret, sealSecret, secretContext, type EncryptedBlob, type KeyProvider } from './crypto.ts';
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
  /** OS の MCP 以外に、トークンの宛先(audience)として許可するアプリの MCP リソース(アプリ・コネクタ。ADR-OS-0021) */
  extraResources?: string[];
  now?: () => number;
  /** 指定すると、機密クライアントの client_secret を暗号化して保存する(保存時暗号化。KMS など)。未指定は従来どおり */
  keys?: KeyProvider;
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
 * 状態(クライアント登録・同意要求・認可コード・トークン)は Repository に永続化する(再起動・複数インスタンスに耐える)。
 * トークンと認可コードはハッシュだけを保存する。
 */
export class ShigotokuOAuthProvider implements OAuthServerProvider {
  private readonly o: Required<Omit<OAuthOptions, 'repo' | 'resource' | 'consentUrl' | 'extraResources' | 'keys'>> & Pick<OAuthOptions, 'repo' | 'resource' | 'consentUrl' | 'extraResources' | 'keys'>;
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
      getClient: async (id) => {
        const rec = await this.o.repo.getOAuth<OAuthClientInformationFull & { secret_sealed?: EncryptedBlob }>('client', id);
        if (!rec) return undefined;
        const { secret_sealed: sealed, ...client } = rec;
        if (!sealed) return client; // 暗号化前に登録された既存のクライアント、または公開クライアント
        if (!this.o.keys) return undefined; // 鍵がなければ復号できない。認証できないものとして扱う(安全側)
        try {
          return { ...client, client_secret: await openSecret(this.o.keys, sealed, secretContext('-', id, 'oauth_client_secret')) };
        } catch {
          return undefined;
        }
      },
      registerClient: async (info) => {
        const full = info as OAuthClientInformationFull;
        if (full.client_secret && this.o.keys) {
          const { client_secret: secret, ...rest } = full;
          const secret_sealed = await sealSecret(this.o.keys, secret, secretContext('-', full.client_id, 'oauth_client_secret'));
          await this.o.repo.putOAuth('client', full.client_id, { ...rest, secret_sealed });
        } else {
          await this.o.repo.putOAuth('client', full.client_id, full);
        }
        return full;
      },
    };
  }

  private nowSec(): number {
    return Math.floor(this.o.now() / 1000);
  }

  // --- 認可(ユーザー同意) ---

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (params.resource && params.resource.href !== this.o.resource.href && !(this.o.extraResources ?? []).includes(params.resource.href)) {
      throw new InvalidTargetError('このサーバーは指定された resource を提供しません');
    }
    const requested = (params.scopes ?? []).filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
    const id = rand('txn');
    await this.o.repo.putOAuth('txn', id, {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      state: params.state,
      scopes: requested.length ? requested : ['files:read'],
      codeChallenge: params.codeChallenge,
      resource: (params.resource ?? this.o.resource).href,
      createdAt: this.o.now(),
    } satisfies Txn, this.o.now() + 15 * 60_000);
    const url = new URL(this.o.consentUrl);
    url.searchParams.set('txn', id);
    res.redirect(302, url.href);
  }

  /** 同意画面の表示用 */
  async getTransaction(id: string): Promise<{ clientName: string; scopes: Scope[] } | null> {
    const t = await this.o.repo.getOAuth<Txn>('txn', id);
    if (!t || this.o.now() - t.createdAt > 15 * 60_000) return null;
    const c = await this.o.repo.getOAuth<OAuthClientInformationFull>('client', t.clientId);
    return { clientName: c?.client_name ?? '不明', scopes: t.scopes };
  }

  /** ログイン済みユーザーが同意した。認可コードを発行してリダイレクト先 URL を返す */
  async approve(txnId: string, user: User, allowedScopes: Scope[]): Promise<string> {
    const t = await this.o.repo.takeOAuth<Txn>('txn', txnId);
    if (!t || this.o.now() - t.createdAt > 15 * 60_000) throw new InvalidGrantError('認可リクエストが見つからないか、期限切れです');
    const scopes = t.scopes.filter((s) => allowedScopes.includes(s));
    const code = rand('code');
    const rec: Code = {
      clientId: t.clientId,
      redirectUri: t.redirectUri,
      scopes: scopes.length ? scopes : ['files:read'],
      codeChallenge: t.codeChallenge,
      resource: t.resource,
      user,
      expiresAt: this.nowSec() + this.o.codeTtlSec,
    };
    await this.o.repo.putOAuth('code', sha(code), rec, rec.expiresAt * 1000);
    const u = new URL(t.redirectUri);
    u.searchParams.set('code', code);
    if (t.state) u.searchParams.set('state', t.state);
    return u.href;
  }

  async deny(txnId: string): Promise<string> {
    const t = await this.o.repo.takeOAuth<Txn>('txn', txnId);
    if (!t) throw new InvalidGrantError('認可リクエストが見つからないか、期限切れです');
    const u = new URL(t.redirectUri);
    u.searchParams.set('error', 'access_denied');
    if (t.state) u.searchParams.set('state', t.state);
    return u.href;
  }

  // --- トークン ---

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const c = await this.o.repo.getOAuth<Code>('code', sha(authorizationCode));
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
    const c = await this.o.repo.takeOAuth<Code>('code', sha(authorizationCode)); // 1 回限り(原子的に取り出して削除)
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
    return await this.issue(grant.id, client.client_id, c.scopes, c.resource ?? this.o.resource.href);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const used = await this.o.repo.useRefresh<RefreshRec>(sha(refreshToken)); // 使用済みマークを原子的に行う
    if (used.status === 'missing' || used.value.clientId !== client.client_id) throw new InvalidGrantError('リフレッシュトークンが不正です');
    const r = used.value;
    if (used.status === 'reused') {
      // 使用済みの再提示 = 盗用の疑い。grant ごと失効する
      await this.revokeGrant(r.grantId);
      throw new InvalidGrantError('リフレッシュトークンが再利用されたため、接続を解除しました');
    }
    if (r.expiresAt < this.nowSec()) throw new InvalidGrantError('リフレッシュトークンの期限切れです');
    const grant = await this.o.repo.getGrant(r.grantId);
    if (!grant || grant.revokedAt) throw new InvalidGrantError('接続は解除されています');
    if (resource && resource.href !== r.resource) throw new InvalidTargetError('resource が一致しません');
    const narrowed = scopes?.length ? r.scopes.filter((s) => scopes.includes(s)) : r.scopes;
    return await this.issue(r.grantId, client.client_id, narrowed, r.resource);
  }

  private async issue(grantId: string, clientId: string, scopes: Scope[], resource: string): Promise<OAuthTokens> {
    const at = rand('sgk_at');
    const rt = rand('sgk_rt');
    const now = this.nowSec();
    const ar: AccessRec = { grantId, clientId, scopes, resource, expiresAt: now + this.o.accessTokenTtlSec };
    const rr: RefreshRec = { grantId, clientId, scopes, resource, expiresAt: now + this.o.refreshTokenTtlSec, used: false };
    await this.o.repo.putOAuth('access', sha(at), ar, ar.expiresAt * 1000);
    await this.o.repo.putOAuth('refresh', sha(rt), rr, rr.expiresAt * 1000);
    return { access_token: at, token_type: 'Bearer', expires_in: this.o.accessTokenTtlSec, refresh_token: rt, scope: scopes.join(' ') };
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const rec = await this.o.repo.getOAuth<AccessRec>('access', sha(token));
    if (!rec || rec.expiresAt < this.nowSec()) throw new InvalidTokenError('invalid or expired access token');
    const grant = await this.o.repo.getGrant(rec.grantId);
    if (!grant || grant.revokedAt) throw new InvalidTokenError('connection revoked');
    const user = await this.o.repo.getUser(grant.userId);
    const tenant = await this.o.repo.getTenant(grant.tenantId);
    if (!user || user.status !== 'active' || user.tenantId !== grant.tenantId) throw new InvalidTokenError('user is not active');
    if (!tenant || tenant.status !== 'active') throw new InvalidTokenError('tenant is suspended');
    return {
      token,
      clientId: rec.clientId,
      scopes: rec.scopes,
      expiresAt: rec.expiresAt,
      resource: new URL(rec.resource),
      extra: { grantId: grant.id, tenantId: grant.tenantId, userId: grant.userId, clientName: grant.clientName },
    };
  }

  /**
   * アプリ(リソースサーバー)向けのトークン検証(RFC 7662 相当)。宛先が合わないトークンは active:false。
   * 失効・ユーザー無効・テナント停止はここでも即時に反映される(OS が唯一の真実)。理由は返さない。
   */
  async introspect(token: string, forResource: string): Promise<{ active: false } | { active: true; scope: string; client_id: string; exp: number; sub: string; tenant_id: string; aud: string; grant_id: string }> {
    try {
      const a = await this.verifyAccessToken(token);
      if (a.resource?.href !== forResource) return { active: false };
      const x = a.extra as { grantId: string; tenantId: string; userId: string };
      return { active: true, scope: a.scopes.join(' '), client_id: a.clientId, exp: a.expiresAt ?? 0, sub: x.userId, tenant_id: x.tenantId, aud: forResource, grant_id: x.grantId };
    } catch {
      return { active: false };
    }
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const key = sha(request.token);
    const rec = (await this.o.repo.getOAuth<AccessRec>('access', key)) ?? (await this.o.repo.getOAuth<RefreshRec>('refresh', key));
    if (rec && rec.clientId === client.client_id) await this.revokeGrant(rec.grantId);
  }

  /** 接続解除(OS 画面・管理者から)。以降の新規操作はすべて拒否される */
  async revokeGrant(grantId: string): Promise<void> {
    const g = await this.o.repo.getGrant(grantId);
    if (g && !g.revokedAt) await this.o.repo.putGrant({ ...g, revokedAt: new Date(this.o.now()).toISOString() });
  }
}
