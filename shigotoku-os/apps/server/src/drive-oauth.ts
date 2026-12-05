// Google Drive のユーザー単位 OAuth(drive.file)。ログイン用の OAuth とは別のクライアント・別のリダイレクト URI・別のトークンで扱う。
// 方針:
//  - スコープは drive.file のみ。より広い Drive 権限が付与されたら、保存せずに失効させて拒否する。
//  - drive.file で触れるのは「このアプリが作ったファイル」と「Picker で利用者が選んだファイル」だけ。フォルダを選んでも配下の既存ファイルは見えない(登録はファイル単位)。
//  - リフレッシュトークンは KeyProvider(本番は Cloud KMS)で暗号化して保存。ログ・監査にトークンは出さない。
//  - Drive 接続だけを解除できる(Google 側のトークンも失効させる)。ログインのセッションは変わらない。
//  - 失効(invalid_grant)を検知したら『再接続が必要』にして、以後の Drive 操作を止める。
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import express from 'express';
import { StorageError, type AuthLike } from '@shigotoku-os/storage';
import { openSecret, sealSecret, secretContext, type KeyProvider } from './crypto.ts';
import type { DriveBinding, DriveConnection, Repository, User } from './domain.ts';

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const STATE_TTL_MS = 10 * 60_000;
const MAX_FILES = 500;
const FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;
const ROOT_FOLDER_NAME = 'Shigotoku OS';

export interface DriveOAuthConfig {
  clientId: string;
  clientSecret: string;
  /** 例: https://os.shigotoku.com/drive/oauth/callback(Google Cloud のクライアントに登録するもの。ログイン用とは別) */
  redirectUri: string;
  /** Google Picker 用の API キー(HTTP リファラ制限つき)。未設定なら Picker は使えない */
  pickerApiKey?: string;
  /** Picker の appId(Google Cloud プロジェクト番号) */
  pickerAppId?: string;
}

export interface DriveOAuthDeps {
  repo: Repository;
  keys: KeyProvider;
  cfg: DriveOAuthConfig;
  /** 認可リクエストの state を署名する鍵(CSRF 共有鍵から作る) */
  stateKey: Buffer;
  /** 試験用に差し替える */
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const b64u = (b: Buffer): string => b.toString('base64url');
const hmac = (key: Buffer, s: string): Buffer => createHmac('sha256', key).update(s).digest();
const pkceVerifier = (o: DriveOAuthDeps, nonce: string): string => b64u(hmac(o.stateKey, 'pkce|' + nonce));
const pkceChallenge = (v: string): string => b64u(createHash('sha256').update(v).digest());

function signState(o: DriveOAuthDeps, userId: string): { state: string; nonce: string } {
  const nonce = b64u(randomBytes(16));
  const body = b64u(Buffer.from(JSON.stringify({ u: userId, n: nonce, e: (o.now ?? Date.now)() + STATE_TTL_MS })));
  return { state: `${body}.${b64u(hmac(o.stateKey, 'state|' + body))}`, nonce };
}
function readState(o: DriveOAuthDeps, state: string): { userId: string; nonce: string } | null {
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const want = hmac(o.stateKey, 'state|' + body);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const j = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { u?: string; n?: string; e?: number };
    if (!j.u || !j.n || typeof j.e !== 'number' || j.e < (o.now ?? Date.now)()) return null;
    return { userId: j.u, nonce: j.n };
  } catch {
    return null;
  }
}

const post = async (o: DriveOAuthDeps, url: string, form: Record<string, string>): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> => {
  const r = await (o.fetchImpl ?? fetch)(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  let json: Record<string, unknown> = {};
  try {
    json = (await r.json()) as Record<string, unknown>;
  } catch {
    /* 本文なし */
  }
  return { ok: r.ok, status: r.status, json };
};

const refreshContext = (c: { tenantId: string; userId: string }): string => secretContext(c.tenantId, c.userId, 'drive_refresh_token');

/** 保存済みの接続から、短命のアクセストークンを得る。失効していたら『再接続が必要』にして null */
async function accessTokenFor(o: DriveOAuthDeps, conn: DriveConnection, audit: (e: Record<string, unknown>) => void): Promise<{ token: string; expiresIn: number } | null> {
  let refresh: string;
  try {
    refresh = await openSecret(o.keys, conn.refreshSealed, refreshContext(conn));
  } catch {
    return null;
  }
  const r = await post(o, TOKEN_URL, { grant_type: 'refresh_token', refresh_token: refresh, client_id: o.cfg.clientId, client_secret: o.cfg.clientSecret });
  if (r.ok && typeof r.json.access_token === 'string') return { token: r.json.access_token, expiresIn: Number(r.json.expires_in ?? 3600) };
  if (r.json.error === 'invalid_grant') {
    await o.repo.putDriveConnection({ ...conn, status: 'needs_reauth', updatedAt: new Date().toISOString() });
    audit({ event: 'drive_reauth_required', tenant_id: conn.tenantId, user_id: conn.userId });
  }
  return null;
}

const driveGet = async (o: DriveOAuthDeps, token: string, path: string): Promise<{ ok: boolean; json: Record<string, unknown> }> => {
  const r = await (o.fetchImpl ?? fetch)(`${DRIVE_API}${path}`, { headers: { authorization: `Bearer ${token}` } });
  let json: Record<string, unknown> = {};
  try {
    json = (await r.json()) as Record<string, unknown>;
  } catch {
    /* */
  }
  return { ok: r.ok, json };
};

/** OS の保存層に渡す認証。接続が無い・失効しているときは UNAUTHENTICATED(Drive には一切触れない) */
export function userDriveAuth(o: DriveOAuthDeps, tenantId: string, userId: string, audit: (e: Record<string, unknown>) => void = () => {}): AuthLike {
  let cached: { token: string; at: number; ttl: number } | undefined;
  return {
    async getClient() {
      return {
        async request<T = unknown>(opts: Record<string, unknown>): Promise<{ data: T }> {
          const now = (o.now ?? Date.now)();
          if (!cached || now > cached.at + cached.ttl - 60_000) {
            const conn = await o.repo.getDriveConnection(tenantId, userId);
            if (!conn || conn.status !== 'active') throw new StorageError('UNAUTHENTICATED', 'Drive 接続がありません(再接続が必要です)');
            const t = await accessTokenFor(o, conn, audit);
            if (!t) throw new StorageError('UNAUTHENTICATED', 'Drive 接続が失効しています(再接続が必要です)');
            cached = { token: t.token, at: now, ttl: t.expiresIn * 1000 };
          }
          const url = new URL(String(opts.url));
          for (const [k, v] of Object.entries((opts.params as Record<string, string> | undefined) ?? {})) url.searchParams.set(k, v);
          const headers: Record<string, string> = { authorization: `Bearer ${cached.token}`, ...((opts.headers as Record<string, string> | undefined) ?? {}) };
          const body = opts.data === undefined ? undefined : typeof opts.data === 'string' ? opts.data : JSON.stringify(opts.data);
          const r = await (o.fetchImpl ?? fetch)(url, { method: String(opts.method ?? 'GET'), headers, body });
          if (r.status === 401) cached = undefined;
          if (!r.ok) throw Object.assign(new Error(`drive_http_${r.status}`), { response: { status: r.status, headers: Object.fromEntries(r.headers) } });
          const data = (opts.responseType === 'text' ? await r.text() : await r.json()) as T;
          return { data };
        },
      };
    },
  };
}

export interface MountOptions {
  deps: DriveOAuthDeps;
  currentUser: (req: Request) => Promise<User | null>;
  loginUrl: (next: string) => string;
  audit: (e: Record<string, unknown>) => void;
}

/** ルートを登録する。パスは /drive/oauth/*(ブラウザ遷移)と /api/drive/*(画面の API。書き込みは X-Requested-With 必須) */
export function mountDriveOAuth(app: Express, m: MountOptions): void {
  const o = m.deps;
  const audit = m.audit;
  const writeOk = (req: Request, res: Response): boolean => {
    if (req.headers['x-requested-with'] !== 'shigotoku') {
      res.status(403).json({ error: 'forbidden' });
      return false;
    }
    return true;
  };
  const userOf = async (req: Request, res: Response, write: boolean): Promise<User | undefined> => {
    const user = await m.currentUser(req);
    if (!user) return void res.status(401).json({ error: 'unauthorized' });
    if (write && !writeOk(req, res)) return undefined;
    return user;
  };
  const noStore = (res: Response) => res.setHeader('Cache-Control', 'no-store');
  const back = (res: Response, q: string) => res.redirect(302, `/app#/drive${q}`);

  app.get('/drive/oauth/start', async (req, res) => {
    const user = await m.currentUser(req);
    if (!user) return void res.redirect(302, m.loginUrl('/drive/oauth/start'));
    const { state, nonce } = signState(o, user.id);
    const q = new URLSearchParams({
      client_id: o.cfg.clientId,
      redirect_uri: o.cfg.redirectUri,
      response_type: 'code',
      scope: DRIVE_FILE_SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
      state,
      code_challenge: pkceChallenge(pkceVerifier(o, nonce)),
      code_challenge_method: 'S256',
      login_hint: user.email,
    });
    noStore(res);
    res.redirect(302, `${AUTH_URL}?${q.toString()}`);
  });

  app.get('/drive/oauth/callback', async (req, res) => {
    noStore(res);
    const user = await m.currentUser(req);
    if (!user) return void res.redirect(302, m.loginUrl('/app#/drive'));
    const fail = (reason: string) => {
      audit({ event: 'drive_connect_failed', tenant_id: user.tenantId, user_id: user.id, reason });
      back(res, `?error=${encodeURIComponent(reason)}`);
    };
    if (typeof req.query.error === 'string') return fail('denied');
    const st = typeof req.query.state === 'string' ? readState(o, req.query.state) : null;
    if (!st || st.userId !== user.id) return fail('bad_state');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) return fail('no_code');
    const t = await post(o, TOKEN_URL, {
      grant_type: 'authorization_code',
      code,
      client_id: o.cfg.clientId,
      client_secret: o.cfg.clientSecret,
      redirect_uri: o.cfg.redirectUri,
      code_verifier: pkceVerifier(o, st.nonce),
    });
    if (!t.ok || typeof t.json.access_token !== 'string') return fail('token_exchange_failed');
    const refresh = typeof t.json.refresh_token === 'string' ? t.json.refresh_token : '';
    const scopes = String(t.json.scope ?? '').split(/\s+/).filter(Boolean);
    const driveScopes = scopes.filter((s) => s.includes('/auth/drive'));
    // 広い権限が付いていたら、保存せずに失効させる(承認なしに広い権限を持たない)
    if (driveScopes.some((s) => s !== DRIVE_FILE_SCOPE) || !driveScopes.includes(DRIVE_FILE_SCOPE)) {
      await post(o, REVOKE_URL, { token: refresh || (t.json.access_token as string) });
      return fail('scope_mismatch');
    }
    if (!refresh) return fail('no_refresh_token');
    const access = t.json.access_token as string;
    const prev = await o.repo.getDriveConnection(user.tenantId, user.id);
    let rootFolderId = prev?.rootFolderId;
    if (!rootFolderId) {
      // このアプリが作ったフォルダ(drive.file でアクセスできる)。以後の新規保存の置き場
      const r = await (o.fetchImpl ?? fetch)(`${DRIVE_API}/files?fields=id`, {
        method: 'POST',
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: ROOT_FOLDER_NAME, mimeType: FOLDER_MIME }),
      });
      const j = (await r.json().catch(() => ({}))) as { id?: string };
      if (!r.ok || !j.id) {
        await post(o, REVOKE_URL, { token: refresh });
        return fail('folder_create_failed');
      }
      rootFolderId = j.id;
    }
    const now = new Date().toISOString();
    const conn: DriveConnection = {
      userId: user.id,
      tenantId: user.tenantId,
      status: 'active',
      scopes: [DRIVE_FILE_SCOPE],
      refreshSealed: await sealSecret(o.keys, refresh, refreshContext({ tenantId: user.tenantId, userId: user.id })),
      rootFolderId,
      files: prev?.files ?? [],
      connectedAt: prev?.connectedAt ?? now,
      updatedAt: now,
    };
    await o.repo.putDriveConnection(conn);
    // 共有フォルダ方式(既存の接続)があれば変えない。まだ接続が無いときだけ、この接続を保存先にする
    if (!(await o.repo.getBinding(user.id))) await o.repo.putBinding({ userId: user.id, tenantId: user.tenantId, rootFolderId, source: 'user_oauth' });
    audit({ event: 'drive_connected', tenant_id: user.tenantId, user_id: user.id, scope: 'drive.file', reconnect: Boolean(prev) });
    back(res, '?connected=1');
  });

  app.get('/api/drive/connection', async (req, res) => {
    const user = await userOf(req, res, false);
    if (!user) return;
    noStore(res);
    const [conn, binding] = await Promise.all([o.repo.getDriveConnection(user.tenantId, user.id), o.repo.getBinding(user.id)]);
    res.json({
      available: true,
      connected: Boolean(conn),
      status: conn?.status ?? null,
      scopes: conn?.scopes ?? [],
      rootFolderId: conn?.rootFolderId ?? null,
      files: (conn?.files ?? []).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType })),
      pickerAvailable: Boolean(o.cfg.pickerApiKey && o.cfg.pickerAppId),
      activeSource: binding ? (binding.source ?? 'service_account') : null,
    });
  });

  // この接続を、MCP・画面の保存先として使う(共有フォルダ方式から切り替える)
  app.post('/api/drive/activate', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const conn = await o.repo.getDriveConnection(user.tenantId, user.id);
    if (!conn || conn.status !== 'active') return void res.status(409).json({ error: 'drive_not_connected' });
    await o.repo.putBinding({ userId: user.id, tenantId: user.tenantId, rootFolderId: conn.rootFolderId, source: 'user_oauth' } satisfies DriveBinding);
    audit({ event: 'drive_activated', tenant_id: user.tenantId, user_id: user.id });
    res.json({ ok: true });
  });

  // Drive 接続だけを解除する(ログインは維持)。Google 側のトークンも失効させる
  app.delete('/api/drive/connection', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const conn = await o.repo.getDriveConnection(user.tenantId, user.id);
    if (conn) {
      try {
        const refresh = await openSecret(o.keys, conn.refreshSealed, refreshContext(conn));
        await post(o, REVOKE_URL, { token: refresh });
      } catch {
        /* 失効に失敗しても、こちらの保存は消す(Google 側は利用者がアカウント設定から取り消せる) */
      }
      await o.repo.deleteDriveConnection(user.tenantId, user.id);
    }
    const binding = await o.repo.getBinding(user.id);
    if (binding?.source === 'user_oauth') await o.repo.deleteBinding(user.id);
    audit({ event: 'drive_disconnected', tenant_id: user.tenantId, user_id: user.id, had_connection: Boolean(conn) });
    res.json({ ok: true });
  });

  // Picker 用の短命トークン。この利用者のブラウザにだけ返す(保存はしない)
  app.post('/api/drive/picker-token', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    noStore(res);
    if (!o.cfg.pickerApiKey || !o.cfg.pickerAppId) return void res.status(501).json({ error: 'picker_not_configured' });
    const conn = await o.repo.getDriveConnection(user.tenantId, user.id);
    if (!conn || conn.status !== 'active') return void res.status(409).json({ error: 'drive_not_connected' });
    const t = await accessTokenFor(o, conn, audit);
    if (!t) return void res.status(409).json({ error: 'drive_reauth_required' });
    audit({ event: 'drive_picker_token_issued', tenant_id: user.tenantId, user_id: user.id });
    res.json({ accessToken: t.token, expiresIn: t.expiresIn, apiKey: o.cfg.pickerApiKey, appId: o.cfg.pickerAppId });
  });

  // Picker で選んだファイルを登録する。ID は信用せず、利用者のトークンで実際に開けるかを確認してから保存する
  app.post('/api/drive/files', express.json(), async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const ids = Array.isArray(req.body?.fileIds) ? [...new Set((req.body.fileIds as unknown[]).map(String))] : null;
    if (!ids || ids.length === 0 || ids.length > 50 || ids.some((i) => !FILE_ID.test(i))) return void res.status(400).json({ error: 'INVALID' });
    const conn = await o.repo.getDriveConnection(user.tenantId, user.id);
    if (!conn || conn.status !== 'active') return void res.status(409).json({ error: 'drive_not_connected' });
    const t = await accessTokenFor(o, conn, audit);
    if (!t) return void res.status(409).json({ error: 'drive_reauth_required' });
    const files = [...conn.files];
    const rejected: { id: string; reason: string }[] = [];
    for (const id of ids) {
      if (files.some((f) => f.id === id)) continue;
      if (files.length >= MAX_FILES) {
        rejected.push({ id, reason: 'limit' });
        continue;
      }
      const g = await driveGet(o, t.token, `/files/${encodeURIComponent(id)}?fields=id,name,mimeType,trashed&supportsAllDrives=true`);
      if (!g.ok || g.json.trashed === true) rejected.push({ id, reason: 'not_accessible' });
      else if (g.json.mimeType === FOLDER_MIME) rejected.push({ id, reason: 'folder_not_supported' });
      else files.push({ id, name: String(g.json.name ?? ''), mimeType: String(g.json.mimeType ?? '') });
    }
    await o.repo.putDriveConnection({ ...conn, files, updatedAt: new Date().toISOString() });
    audit({ event: 'drive_files_registered', tenant_id: user.tenantId, user_id: user.id, added: files.length - conn.files.length, rejected: rejected.length });
    res.json({ files: files.map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType })), rejected });
  });

  app.delete('/api/drive/files/:id', async (req, res) => {
    const user = await userOf(req, res, true);
    if (!user) return;
    const conn = await o.repo.getDriveConnection(user.tenantId, user.id);
    if (!conn || !conn.files.some((f) => f.id === req.params.id)) return void res.status(404).json({ error: 'not_found' });
    await o.repo.putDriveConnection({ ...conn, files: conn.files.filter((f) => f.id !== req.params.id), updatedAt: new Date().toISOString() });
    audit({ event: 'drive_file_unregistered', tenant_id: user.tenantId, user_id: user.id });
    res.json({ ok: true });
  });
}
