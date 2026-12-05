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
  it('不備があれば起動させない', () => {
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