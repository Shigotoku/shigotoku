import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createShigotokuSsoRouter, ssoConfigFromEnv, type OsIdentity, type SsoConfig } from '../routes/shigotokuSso';

const config: SsoConfig = { issuer: 'https://os.example', clientId: 'buzzit', clientSecret: 's', redirectUri: 'https://app.example/api/v1/sso/shigotoku/callback', appOrigin: 'https://app.example' };

async function boot(over: { identity?: OsIdentity | null; existing?: { uid: string; disabled?: boolean } | null; cfg?: SsoConfig | null }) {
  const calls = { created: [] as string[], exchanged: [] as string[] };
  const app = express();
  app.use('/v1/sso', createShigotokuSsoRouter({
    config: over.cfg === undefined ? config : over.cfg,
    exchange: async (_c, code, verifier) => { calls.exchanged.push(`${code}:${verifier}`); return over.identity === undefined ? { sub: 'u1', email: 'A@Example.com', email_verified: true } : over.identity; },
    users: {
      findByEmail: async () => (over.existing === undefined ? null : over.existing),
      create: async (email) => { calls.created.push(email); return { uid: 'new-uid' }; },
      customToken: async (uid) => `token-for-${uid}`,
    },
  }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/sso`;
  return { base, calls, close: () => server.close() };
}
const get = (url: string, cookie?: string) => fetch(url, { redirect: 'manual', headers: cookie ? { cookie } : {} });

async function start(base: string) {
  const r = await get(`${base}/shigotoku/start`);
  const loc = new URL(r.headers.get('location')!);
  const ck = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return { r, loc, ck };
}

test('環境変数が揃わなければ 404(既存のログインに影響しない)', async () => {
  assert.equal(ssoConfigFromEnv({}), null);
  assert.equal(ssoConfigFromEnv({ SHIGOTOKU_SSO_ISSUER: 'http://insecure', SHIGOTOKU_SSO_CLIENT_SECRET: 'x', SHIGOTOKU_SSO_REDIRECT_URI: 'https://a/cb' }), null);
  const s = await boot({ cfg: null });
  assert.equal((await get(`${s.base}/shigotoku/start`)).status, 404);
  assert.equal((await get(`${s.base}/shigotoku/callback?code=x&state=y`)).status, 404);
  s.close();
});

test('start は PKCE と state つきで OS へ送り、Cookie は HttpOnly', async () => {
  const s = await boot({});
  const { r, loc, ck } = await start(s.base);
  assert.equal(r.status, 302);
  assert.equal(loc.origin + loc.pathname, 'https://os.example/sso/authorize');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  const [state, verifier] = ck.slice('bz_sso='.length).split('.');
  assert.equal(loc.searchParams.get('state'), state);
  assert.equal(loc.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
  assert.match(r.headers.get('set-cookie') ?? '', /HttpOnly/);
  s.close();
});

test('正しく戻ると新規ユーザーを作ってトークンを断片で渡す(emailは小文字)', async () => {
  const s = await boot({});
  const { loc, ck } = await start(s.base);
  const r = await get(`${s.base}/shigotoku/callback?code=C1&state=${loc.searchParams.get('state')}`, ck);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), 'https://app.example/sso/complete#token=token-for-new-uid');
  assert.deepEqual(s.calls.created, ['a@example.com']);
  assert.match(s.calls.exchanged[0], /^C1:/);
  s.close();
});

test('既存ユーザーはそのアカウントに入る(作成しない)', async () => {
  const s = await boot({ existing: { uid: 'old' } });
  const { loc, ck } = await start(s.base);
  const r = await get(`${s.base}/shigotoku/callback?code=C1&state=${loc.searchParams.get('state')}`, ck);
  assert.equal(r.headers.get('location'), 'https://app.example/sso/complete#token=token-for-old');
  assert.equal(s.calls.created.length, 0);
  s.close();
});

test('state 不一致・Cookie なし・メール未確認・停止中は失敗し、トークンは出さない', async () => {
  const bad = 'https://app.example/login?sso=failed';
  let s = await boot({});
  let { loc, ck } = await start(s.base);
  assert.equal((await get(`${s.base}/shigotoku/callback?code=C1&state=WRONG`, ck)).headers.get('location'), bad);
  assert.equal((await get(`${s.base}/shigotoku/callback?code=C1&state=${loc.searchParams.get('state')}`)).headers.get('location'), bad);
  assert.equal(s.calls.exchanged.length, 0);
  s.close();
  s = await boot({ identity: { sub: 'u', email: 'a@example.com', email_verified: false } });
  ({ loc, ck } = await start(s.base));
  assert.equal((await get(`${s.base}/shigotoku/callback?code=C1&state=${loc.searchParams.get('state')}`, ck)).headers.get('location'), bad);
  assert.equal(s.calls.created.length, 0);
  s.close();
  s = await boot({ existing: { uid: 'x', disabled: true } });
  ({ loc, ck } = await start(s.base));
  assert.equal((await get(`${s.base}/shigotoku/callback?code=C1&state=${loc.searchParams.get('state')}`, ck)).headers.get('location'), bad);
  s.close();
});