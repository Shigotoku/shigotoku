// 本番の設定を環境変数から組み立てる(値は Secret Manager 等から注入。コード・Git には入れない)。
// 方針: 不備があれば起動しない(フェイルクローズ)。開発用ログインは本番では使えない。
import type { LoginConfig } from './login.ts';
import type { SsoApp } from './os-app.ts';
import { analyticsFromEnv } from './analytics.ts';

export interface ProdConfig {
  port: number;
  baseUrl: URL;
  production: boolean;
  login: LoginConfig;
  sso: SsoApp[];
  analytics?: { measurementId: string };
  /** 運営者用の契約管理。運営用トークンの SHA-256。未設定なら /operator は存在しない */
  operator?: { tokenSha256: string };
  /** 秘密(OAuth クライアントの secret 等)の保存時暗号化に使う Cloud KMS の鍵名。本番では必須 */
  kmsKeyName?: string;
  /** CSRF トークンの共有鍵(複数インスタンスで共通) */
  csrfSecret: string;
  /** Drive へのアクセスに使うスコープ(既定は読み書き。絞る場合は環境変数で指定) */
  driveScopes: string[];
  /** ADC から成り代わるサービスアカウント(鍵ファイルは使わない) */
  impersonateServiceAccount?: string;
  /** 顧客がフォルダを共有する先(画面の案内用) */
  serviceAccountEmail?: string;
}

export class ConfigError extends Error {}

const SHA256 = /^[0-9a-f]{64}$/;

function need(env: NodeJS.ProcessEnv, name: string): string {
  const v = (env[name] ?? '').trim();
  if (!v) throw new ConfigError(`${name} が未設定です`);
  return v;
}

function parseSso(raw: string): SsoApp[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ConfigError('SHIGOTOKU_SSO_APPS が JSON として読めません');
  }
  if (!Array.isArray(data)) throw new ConfigError('SHIGOTOKU_SSO_APPS は配列で指定してください');
  const ids = new Set<string>();
  return data.map((x, i) => {
    const a = x as Partial<SsoApp>;
    const where = `SHIGOTOKU_SSO_APPS[${i}]`;
    if (typeof a.id !== 'string' || !/^[a-z0-9-]{2,30}$/.test(a.id) || ids.has(a.id)) throw new ConfigError(`${where}: id が不正または重複しています`);
    ids.add(a.id);
    if (typeof a.secretSha256 !== 'string' || !SHA256.test(a.secretSha256)) throw new ConfigError(`${where}: secretSha256 は SHA-256(16進 64 桁)で指定してください(シークレットそのものは入れない)`);
    const https = (u: unknown) => typeof u === 'string' && /^https:\/\/[^\s#]+$/.test(u);
    if (!Array.isArray(a.redirectUris) || a.redirectUris.length === 0 || !a.redirectUris.every(https)) throw new ConfigError(`${where}: redirectUris は https の URL の配列で指定してください`);
    if (!https(a.startUrl)) throw new ConfigError(`${where}: startUrl は https の URL で指定してください`);
    return { id: a.id, secretSha256: a.secretSha256, redirectUris: a.redirectUris, startUrl: a.startUrl as string };
  });
}

export function prodConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ProdConfig {
  const production = env.NODE_ENV === 'production' || env.SHIGOTOKU_ENV === 'production';
  const baseUrl = new URL(need(env, 'SHIGOTOKU_BASE_URL'));
  if (production && baseUrl.protocol !== 'https:') throw new ConfigError('本番の SHIGOTOKU_BASE_URL は https にしてください');
  if (production && (baseUrl.pathname !== '/' || baseUrl.search || baseUrl.hash)) throw new ConfigError('SHIGOTOKU_BASE_URL にパスやクエリは含めないでください');

  const login: LoginConfig = { baseUrl, secureCookie: baseUrl.protocol === 'https:' };
  const gid = (env.SHIGOTOKU_GOOGLE_CLIENT_ID ?? '').trim();
  const gsec = (env.SHIGOTOKU_GOOGLE_CLIENT_SECRET ?? '').trim();
  const mid = (env.SHIGOTOKU_MICROSOFT_CLIENT_ID ?? '').trim();
  const msec = (env.SHIGOTOKU_MICROSOFT_CLIENT_SECRET ?? '').trim();
  if (!!gid !== !!gsec) throw new ConfigError('Google のクライアント ID とシークレットは、両方そろえて設定してください');
  if (!!mid !== !!msec) throw new ConfigError('Microsoft のクライアント ID とシークレットは、両方そろえて設定してください');
  if (gid) login.google = { clientId: gid, clientSecret: gsec };
  if (mid) login.microsoft = { clientId: mid, clientSecret: msec };
  if (!login.google && !login.microsoft) throw new ConfigError('ログイン方式がありません(Google または Microsoft の設定が必要です)');

  const scopesRaw = (env.SHIGOTOKU_DRIVE_SCOPES ?? '').trim();
  const driveScopes = scopesRaw ? scopesRaw.split(/[\s,]+/).filter(Boolean) : ['https://www.googleapis.com/auth/drive'];
  if (!driveScopes.every((s) => s.startsWith('https://www.googleapis.com/auth/drive'))) throw new ConfigError('SHIGOTOKU_DRIVE_SCOPES は Drive のスコープだけ指定できます');

  const operator = (env.SHIGOTOKU_OPERATOR_TOKEN_SHA256 ?? '').trim().toLowerCase();
  if (operator && !SHA256.test(operator)) throw new ConfigError('SHIGOTOKU_OPERATOR_TOKEN_SHA256 は SHA-256(16進 64 桁)で指定してください(トークンそのものは入れない)');

  const kmsKeyName = (env.SHIGOTOKU_KMS_KEY_NAME ?? '').trim();
  if (production && !kmsKeyName) throw new ConfigError('本番では SHIGOTOKU_KMS_KEY_NAME(秘密の暗号化に使う Cloud KMS の鍵名)が必要です');
  if (kmsKeyName && !/^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/.test(kmsKeyName)) throw new ConfigError('SHIGOTOKU_KMS_KEY_NAME の形式が不正です(projects/…/locations/…/keyRings/…/cryptoKeys/…)');

  const csrfSecret = (env.SHIGOTOKU_CSRF_SECRET ?? '').trim();
  if (production && csrfSecret.length < 32) throw new ConfigError('本番では SHIGOTOKU_CSRF_SECRET(32 文字以上のランダムな値。全インスタンスで共通)が必要です');
  if (csrfSecret && csrfSecret.length < 16) throw new ConfigError('SHIGOTOKU_CSRF_SECRET が短すぎます');

  return {
    port: Number(env.PORT ?? 8080),
    baseUrl,
    production,
    login,
    sso: env.SHIGOTOKU_SSO_APPS?.trim() ? parseSso(env.SHIGOTOKU_SSO_APPS) : [],
    analytics: analyticsFromEnv(env),
    operator: operator ? { tokenSha256: operator } : undefined,
    kmsKeyName: kmsKeyName || undefined,
    csrfSecret,
    driveScopes,
    impersonateServiceAccount: env.SHIGOTOKU_IMPERSONATE_SERVICE_ACCOUNT?.trim() || undefined,
    serviceAccountEmail: env.SHIGOTOKU_SERVICE_ACCOUNT_EMAIL?.trim() || undefined,
  };
}