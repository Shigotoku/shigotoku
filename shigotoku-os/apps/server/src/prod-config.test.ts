import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, prodConfigFromEnv } from './prod-config.ts';

const base = { SHIGOTOKU_ENV: 'production', SHIGOTOKU_BASE_URL: 'https://os.example.com', SHIGOTOKU_GOOGLE_CLIENT_ID: 'gid', SHIGOTOKU_GOOGLE_CLIENT_SECRET: 'gsec', SHIGOTOKU_KMS_KEY_NAME: 'projects/p/locations/asia-northeast1/keyRings/r/cryptoKeys/k', SHIGOTOKU_CSRF_SECRET: 'x'.repeat(40) };
const sha = createHash('sha256').update('x').digest('hex');

describe('本番設定(環境変数)', () => {
  it('必要な値がそろえば組み立てる(https なら Secure Cookie)', () => {
    const c = prodConfigFromEnv({ ...base, SHIGOTOKU_MICROSOFT_CLIENT_ID: 'mid', SHIGOTOKU_MICROSOFT_CLIENT_SECRET: 'msec', SHIGOTOKU_GA_MEASUREMENT_ID: 'G-ABCDEF1234' });
    expect(c.login.secureCookie).toBe(true);
    expect(c.login.google?.clientId).toBe('gid');
    expect(c.login.microsoft?.clientId).toBe('mid');
    expect(c.analytics?.measurementId).toBe('G-ABCDEF1234');
    expect(c.port).toBe(8080);
    expect(c.driveScopes).toEqual(['https://www.googleapis.com/auth/drive']);
  });
  it('運営者の設定: 既定は admin@shigotoku.com のみ。形式の不備・旧変数は起動させない', () => {
    const c = prodConfigFromEnv({ ...base, SHIGOTOKU_OPERATOR_TOKENS: `admin@shigotoku.com:${sha},Staff@shigotoku.com:${sha}` });
    expect(c.operator?.tokens.map((t) => t.email)).toEqual(['admin@shigotoku.com', 'staff@shigotoku.com']);
    expect(c.operator?.policy).toEqual({ emails: ['admin@shigotoku.com'], domain: 'shigotoku.com', domainOpen: false });
    const open = prodConfigFromEnv({ ...base, SHIGOTOKU_OPERATOR_TOKENS: `admin@shigotoku.com:${sha}`, SHIGOTOKU_OPERATOR_DOMAIN_OPEN: 'true', SHIGOTOKU_OPERATOR_EMAILS: 'a@shigotoku.com,b@shigotoku.com' });
    expect(open.operator?.policy.domainOpen).toBe(true);
    expect(open.operator?.policy.emails).toEqual(['a@shigotoku.com', 'b@shigotoku.com']);
    expect(prodConfigFromEnv(base).operator).toBeUndefined();
    const bad = (env: Record<string, string>) => expect(() => prodConfigFromEnv(env)).toThrow(ConfigError);
    bad({ ...base, SHIGOTOKU_OPERATOR_TOKENS: sha }); // メールなし
    bad({ ...base, SHIGOTOKU_OPERATOR_TOKENS: 'admin@shigotoku.com:plain-token' }); // ハッシュではない
    bad({ ...base, SHIGOTOKU_OPERATOR_TOKEN_SHA256: sha }); // 旧変数
  });  it('Drive 用 OAuth の設定: ログイン用とは別。KMS・CSRF 共有鍵・対の指定が必要', () => {
    const d = { ...base, SHIGOTOKU_DRIVE_OAUTH_CLIENT_ID: 'did', SHIGOTOKU_DRIVE_OAUTH_CLIENT_SECRET: 'dsec' };
    const c = prodConfigFromEnv({ ...d, SHIGOTOKU_DRIVE_PICKER_API_KEY: 'pk', SHIGOTOKU_DRIVE_PICKER_APP_ID: '123456789012' });
    expect(c.driveOAuth).toEqual({ clientId: 'did', clientSecret: 'dsec', redirectUri: 'https://os.example.com/drive/oauth/callback', pickerApiKey: 'pk', pickerAppId: '123456789012' });
    expect(c.driveOAuth?.redirectUri).not.toBe(new URL('/login/google/callback', 'https://os.example.com').toString());
    expect(prodConfigFromEnv(base).driveOAuth).toBeUndefined();
    const bad = (env: Record<string, string>) => expect(() => prodConfigFromEnv(env)).toThrow(ConfigError);
    bad({ ...base, SHIGOTOKU_DRIVE_OAUTH_CLIENT_ID: 'did' }); // 片方だけ
    bad({ ...d, SHIGOTOKU_DRIVE_PICKER_API_KEY: 'pk' }); // appId なし
    bad({ ...d, SHIGOTOKU_DRIVE_PICKER_API_KEY: 'pk', SHIGOTOKU_DRIVE_PICKER_APP_ID: 'abc' }); // 数字でない
    bad({ ...base, SHIGOTOKU_DRIVE_PICKER_API_KEY: 'pk', SHIGOTOKU_DRIVE_PICKER_APP_ID: '123456789012' }); // OAuth なしの Picker
    bad({ ...d, SHIGOTOKU_KMS_KEY_NAME: '', SHIGOTOKU_ENV: 'development', SHIGOTOKU_BASE_URL: 'http://localhost:8790' }); // KMS なし
  });  it('MCP の公開 URL: 既定は <baseUrl>/mcp。別ホスト(mcp.…)も指定できる。不備は起動しない', () => {
    expect(prodConfigFromEnv(base).mcpUrl.href).toBe('https://os.example.com/mcp');
    expect(prodConfigFromEnv({ ...base, SHIGOTOKU_MCP_URL: 'https://mcp.example.com/mcp' }).mcpUrl.href).toBe('https://mcp.example.com/mcp');
    const bad = (env: Record<string, string>) => expect(() => prodConfigFromEnv(env)).toThrow(ConfigError);
    bad({ ...base, SHIGOTOKU_MCP_URL: 'http://mcp.example.com/mcp' });
    bad({ ...base, SHIGOTOKU_MCP_URL: 'https://mcp.example.com/' });
    bad({ ...base, SHIGOTOKU_MCP_URL: 'https://mcp.example.com/mcp/' });
    bad({ ...base, SHIGOTOKU_MCP_URL: 'https://mcp.example.com/mcp?x=1' });
  });  it('不備があれば起動させない', () => {
    const bad = (env: Record<string, string>) => expect(() => prodConfigFromEnv(env)).toThrow(ConfigError);
    bad({});
    bad({ ...base, SHIGOTOKU_BASE_URL: 'http://os.example.com' });
    bad({ ...base, SHIGOTOKU_CSRF_SECRET: 'short' }); // 本番は共有鍵が必須
    bad({ ...base, SHIGOTOKU_KMS_KEY_NAME: '' }); // 本番は秘密の暗号化が必須
    bad({ ...base, SHIGOTOKU_KMS_KEY_NAME: 'not-a-key-name' });
    bad({ ...base, SHIGOTOKU_BASE_URL: 'https://os.example.com/path' });
    bad({ ...base, SHIGOTOKU_GOOGLE_CLIENT_SECRET: '' });
    bad({ SHIGOTOKU_ENV: 'production', SHIGOTOKU_BASE_URL: 'https://os.example.com', SHIGOTOKU_KMS_KEY_NAME: 'projects/p/locations/l/keyRings/r/cryptoKeys/k', SHIGOTOKU_CSRF_SECRET: 'x'.repeat(40) });
    bad({ ...base, SHIGOTOKU_DRIVE_SCOPES: 'https://www.googleapis.com/auth/cloud-platform' });
  });
  it('SSO アプリは SHA-256 と https のみ。シークレットそのものや http は拒否', () => {
    const app = { id: 'buzzit', secretSha256: sha, redirectUris: ['https://app.buzzit.example/cb'], startUrl: 'https://app.buzzit.example/start' };
    expect(prodConfigFromEnv({ ...base, SHIGOTOKU_SSO_APPS: JSON.stringify([app]) }).sso[0]?.id).toBe('buzzit');
    for (const x of [{ ...app, secretSha256: 'plain-secret' }, { ...app, redirectUris: ['http://a/cb'] }, { ...app, startUrl: 'javascript:1' }, { ...app, id: 'A B' }]) {
      expect(() => prodConfigFromEnv({ ...base, SHIGOTOKU_SSO_APPS: JSON.stringify([x]) })).toThrow(ConfigError);
    }
    expect(() => prodConfigFromEnv({ ...base, SHIGOTOKU_SSO_APPS: JSON.stringify([app, app]) })).toThrow(ConfigError);
    expect(() => prodConfigFromEnv({ ...base, SHIGOTOKU_SSO_APPS: 'not json' })).toThrow(ConfigError);
  });
  it('エラーメッセージにシークレットの値を含めない', () => {
    try {
      prodConfigFromEnv({ ...base, SHIGOTOKU_BASE_URL: 'http://x', SHIGOTOKU_GOOGLE_CLIENT_SECRET: 'TOPSECRETVALUE' });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('TOPSECRETVALUE');
    }
  });
});
