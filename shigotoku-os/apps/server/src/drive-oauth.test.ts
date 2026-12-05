import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageError } from '@shigotoku-os/storage';
import { LocalKeyProvider } from './crypto.ts';
import { DRIVE_FILE_SCOPE, mountDriveOAuth, userDriveAuth, type DriveOAuthDeps } from './drive-oauth.ts';
import { MemoryRepository, type User } from './domain.ts';

const U1: User = { id: 'u1', tenantId: 't1', email: 'a@t1.example', role: 'member', status: 'active' };
const U2: User = { id: 'u2', tenantId: 't2', email: 'b@t2.example', role: 'member', status: 'active' };
const REFRESH = 'refresh-token-SECRET-value';
const ACCESS = 'access-token-SECRET-value';

interface Call { url: string; method: string; body: string }
let server: Server;
let base: string;
let repo: MemoryRepository;
let deps: DriveOAuthDeps;
let audits: Record<string, unknown>[];
let calls: Call[];
let tokenResponse: { status: number; body: Record<string, unknown> };
let refreshResponse: { status: number; body: Record<string, unknown> };
let driveFiles: Record<string, { name: string; mimeType: string; trashed?: boolean }>;
let who: User | null;

const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const body = typeof init?.body === 'string' ? init.body : '';
  calls.push({ url, method: String(init?.method ?? 'GET'), body });
  const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  if (url === 'https://oauth2.googleapis.com/token') {
    return body.includes('grant_type=refresh_token') ? json(refreshResponse.status, refreshResponse.body) : json(tokenResponse.status, tokenResponse.body);
  }
  if (url === 'https://oauth2.googleapis.com/revoke') return json(200, {});
  if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && init?.method === 'POST') return json(200, { id: 'folder_created_1' });
  const m = /\/drive\/v3\/files\/([^?]+)/.exec(url);
  if (m) {
    const f = driveFiles[decodeURIComponent(m[1]!)];
    return f ? json(200, { id: m[1], ...f }) : json(404, { error: 'not found' });
  }
  return json(500, {});
};

beforeEach(async () => {
  repo = new MemoryRepository();
  audits = [];
  calls = [];
  who = U1;
  tokenResponse = { status: 200, body: { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600, scope: DRIVE_FILE_SCOPE } };
  refreshResponse = { status: 200, body: { access_token: ACCESS, expires_in: 3600 } };
  driveFiles = { file_aaaaaaaaaa: { name: '資料A', mimeType: 'text/plain' }, folder_aaaaaaaa: { name: 'フォルダ', mimeType: 'application/vnd.google-apps.folder' } };
  deps = {
    repo,
    keys: new LocalKeyProvider({ k1: randomBytes(32) }, 'k1'),
    cfg: { clientId: 'drive-client', clientSecret: 'drive-secret', redirectUri: 'https://os.example.com/drive/oauth/callback', pickerApiKey: 'picker-key', pickerAppId: '123456789012' },
    stateKey: randomBytes(32),
    fetchImpl: fakeFetch,
  };
  const app = express();
  mountDriveOAuth(app, { deps, currentUser: async () => who, loginUrl: (n) => `/login?next=${encodeURIComponent(n)}`, audit: (e) => audits.push(e) });
  await new Promise<void>((r) => {
    server = app.listen(0, () => r());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
});

const W = { 'x-requested-with': 'shigotoku', 'content-type': 'application/json' };
const start = async () => {
  const r = await fetch(`${base}/drive/oauth/start`, { redirect: 'manual' });
  const loc = new URL(r.headers.get('location')!);
  return { r, loc, state: loc.searchParams.get('state')! };
};
const callback = (state: string, extra = '') => fetch(`${base}/drive/oauth/callback?code=abc&state=${encodeURIComponent(state)}${extra}`, { redirect: 'manual' });
const connect = async () => {
  const { state } = await start();
  return callback(state);
};

describe('Drive ユーザー OAuth(drive.file)', () => {
  it('認可 URL: drive.file のみ・PKCE・offline・ログイン用とは別のリダイレクト URI', async () => {
    const { r, loc } = await start();
    expect(r.status).toBe(302);
    expect(loc.origin + loc.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(loc.searchParams.get('scope')).toBe(DRIVE_FILE_SCOPE);
    expect(loc.searchParams.get('redirect_uri')).toBe('https://os.example.com/drive/oauth/callback');
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loc.searchParams.get('code_challenge')).toBeTruthy();
    expect(loc.searchParams.get('access_type')).toBe('offline');
    expect(loc.searchParams.get('include_granted_scopes')).toBe('false');
  });

  it('未ログインはログインへ', async () => {
    who = null;
    const r = await fetch(`${base}/drive/oauth/start`, { redirect: 'manual' });
    expect(r.headers.get('location')).toContain('/login?next=');
  });

  it('接続成功: トークンは暗号化して保存・置き場フォルダを作る・保存先が未設定ならこの接続にする・ログに出さない', async () => {
    const r = await connect();
    expect(r.headers.get('location')).toBe('/app#/drive?connected=1');
    const conn = await repo.getDriveConnection('t1', 'u1');
    expect(conn?.status).toBe('active');
    expect(conn?.rootFolderId).toBe('folder_created_1');
    expect(JSON.stringify(conn)).not.toContain(REFRESH);
    expect((await repo.getBinding('u1'))?.source).toBe('user_oauth');
    expect(JSON.stringify(audits)).not.toContain(REFRESH);
    expect(JSON.stringify(audits)).not.toContain(ACCESS);
    expect(audits.some((a) => a.event === 'drive_connected')).toBe(true);
    const status = await (await fetch(`${base}/api/drive/connection`)).json();
    expect(JSON.stringify(status)).not.toContain(REFRESH);
    expect(status).toMatchObject({ connected: true, status: 'active', scopes: [DRIVE_FILE_SCOPE], pickerAvailable: true, activeSource: 'user_oauth' });
  });

  it('既存の共有フォルダ方式の保存先は上書きしない(切り替えは明示操作)', async () => {
    await repo.putBinding({ userId: 'u1', tenantId: 't1', rootFolderId: 'shared_folder_id' });
    await connect();
    expect((await repo.getBinding('u1'))?.rootFolderId).toBe('shared_folder_id');
    expect((await fetch(`${base}/api/drive/activate`, { method: 'POST' })).status).toBe(403); // CSRF ヘッダなし
    expect((await fetch(`${base}/api/drive/activate`, { method: 'POST', headers: W })).status).toBe(200);
    expect((await repo.getBinding('u1'))?.source).toBe('user_oauth');
  });

  it('広い Drive 権限が付いたら、保存せず失効させて拒否する', async () => {
    tokenResponse.body.scope = `${DRIVE_FILE_SCOPE} https://www.googleapis.com/auth/drive`;
    const r = await connect();
    expect(r.headers.get('location')).toContain('error=scope_mismatch');
    expect(await repo.getDriveConnection('t1', 'u1')).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/revoke'))).toBe(true);
    // drive.file が含まれない場合も拒否
    tokenResponse.body.scope = 'https://www.googleapis.com/auth/drive.readonly';
    expect((await connect()).headers.get('location')).toContain('error=scope_mismatch');
  });

  it('state が別ユーザー・改ざん・期限切れ・欠落は拒否', async () => {
    const { state } = await start();
    who = U2;
    expect((await callback(state)).headers.get('location')).toContain('error=bad_state');
    who = U1;
    expect((await callback(state.slice(0, -2) + 'xx')).headers.get('location')).toContain('error=bad_state');
    expect((await callback('')).headers.get('location')).toContain('error=bad_state');
    let t = Date.now();
    deps.now = () => t;
    const { state: s2 } = await start();
    t += 11 * 60_000;
    expect((await callback(s2)).headers.get('location')).toContain('error=bad_state');
    expect(await repo.getDriveConnection('t1', 'u1')).toBeNull();
  });

  it('同意拒否・リフレッシュトークンなし・トークン交換失敗は接続しない', async () => {
    const { state } = await start();
    expect((await callback(state, '&error=access_denied')).headers.get('location')).toContain('error=denied');
    delete tokenResponse.body.refresh_token;
    expect((await connect()).headers.get('location')).toContain('error=no_refresh_token');
    tokenResponse = { status: 400, body: { error: 'invalid_grant' } };
    expect((await connect()).headers.get('location')).toContain('error=token_exchange_failed');
    expect(await repo.getDriveConnection('t1', 'u1')).toBeNull();
  });

  it('Drive 接続だけを解除できる(Google 側も失効・保存先も外す)。CSRF ヘッダ必須', async () => {
    await connect();
    expect((await fetch(`${base}/api/drive/connection`, { method: 'DELETE' })).status).toBe(403);
    expect((await fetch(`${base}/api/drive/connection`, { method: 'DELETE', headers: W })).status).toBe(200);
    expect(await repo.getDriveConnection('t1', 'u1')).toBeNull();
    expect(await repo.getBinding('u1')).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/revoke') && c.body.includes(encodeURIComponent(REFRESH)))).toBe(true);
    expect(audits.some((a) => a.event === 'drive_disconnected')).toBe(true);
  });

  it('Picker 用の短命トークン: 接続済みのときだけ。未接続は 409', async () => {
    expect((await fetch(`${base}/api/drive/picker-token`, { method: 'POST', headers: W })).status).toBe(409);
    await connect();
    const r = await fetch(`${base}/api/drive/picker-token`, { method: 'POST', headers: W });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toMatchObject({ accessToken: ACCESS, apiKey: 'picker-key', appId: '123456789012' });
    expect(JSON.stringify(audits)).not.toContain(ACCESS);
  });

  it('ファイル登録: 開けるものだけ。フォルダ・開けないもの・形式不正は登録しない', async () => {
    await connect();
    const post = (ids: unknown) => fetch(`${base}/api/drive/files`, { method: 'POST', headers: W, body: JSON.stringify({ fileIds: ids }) });
    const r = (await (await post(['file_aaaaaaaaaa', 'folder_aaaaaaaa', 'missing_aaaaaaaa'])).json()) as { files: { id: string }[]; rejected: unknown[] };
    expect(r.files.map((f) => f.id)).toEqual(['file_aaaaaaaaaa']);
    expect(r.rejected).toEqual([
      { id: 'folder_aaaaaaaa', reason: 'folder_not_supported' },
      { id: 'missing_aaaaaaaa', reason: 'not_accessible' },
    ]);
    expect((await post(['../etc/passwd'])).status).toBe(400);
    expect((await post([])).status).toBe(400);
    expect((await fetch(`${base}/api/drive/files`, { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await fetch(`${base}/api/drive/files/file_aaaaaaaaaa`, { method: 'DELETE', headers: W })).status).toBe(200);
    expect((await repo.getDriveConnection('t1', 'u1'))?.files).toEqual([]);
  });

  it('別テナントの利用者から、他人の接続は見えない・消せない', async () => {
    await connect();
    who = U2;
    expect(await (await fetch(`${base}/api/drive/connection`)).json()).toMatchObject({ connected: false });
    await fetch(`${base}/api/drive/connection`, { method: 'DELETE', headers: W });
    expect(await repo.getDriveConnection('t1', 'u1')).not.toBeNull();
  });

  it('Google 側で失効(invalid_grant)したら『再接続が必要』にして、Drive には触れない', async () => {
    await connect();
    refreshResponse = { status: 400, body: { error: 'invalid_grant' } };
    const auth = userDriveAuth(deps, 't1', 'u1', (e) => audits.push(e));
    const c = await auth.getClient();
    await expect(c.request({ url: 'https://www.googleapis.com/drive/v3/files' })).rejects.toBeInstanceOf(StorageError);
    expect((await repo.getDriveConnection('t1', 'u1'))?.status).toBe('needs_reauth');
    expect(audits.some((a) => a.event === 'drive_reauth_required')).toBe(true);
    const before = calls.length;
    await expect((await auth.getClient()).request({ url: 'https://www.googleapis.com/drive/v3/files' })).rejects.toThrow();
    expect(calls.slice(before).some((x) => x.url.includes('/drive/v3/'))).toBe(false);
    const pt = (await (await fetch(`${base}/api/drive/picker-token`, { method: 'POST', headers: W })).json()) as { error: string };
    expect(pt.error).toBe('drive_not_connected');
  });

  it('接続が無いときは、保存層の認証が UNAUTHENTICATED になる', async () => {
    const c = await userDriveAuth(deps, 't1', 'u1').getClient();
    await expect(c.request({ url: 'https://www.googleapis.com/drive/v3/files' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('接続済みなら、アクセストークンで Drive を呼ぶ(期限内は再取得しない)', async () => {
    await connect();
    const c = await userDriveAuth(deps, 't1', 'u1').getClient();
    const r = await c.request<{ id: string }>({ url: 'https://www.googleapis.com/drive/v3/files/file_aaaaaaaaaa', params: { fields: 'id,name' } });
    expect(r.data.id).toBe('file_aaaaaaaaaa');
    await c.request({ url: 'https://www.googleapis.com/drive/v3/files/file_aaaaaaaaaa' });
    expect(calls.filter((x) => x.url.endsWith('/token') && x.body.includes('refresh_token')).length).toBe(1);
  });
});
