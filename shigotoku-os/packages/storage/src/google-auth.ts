import { GoogleAuth, Impersonated } from 'google-auth-library';
import type { AuthLike } from './google.ts';

export const DRIVE_SCOPE_FULL = 'https://www.googleapis.com/auth/drive';
export const DRIVE_SCOPE_FILE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_SCOPE_READONLY = 'https://www.googleapis.com/auth/drive.readonly';
const CLOUD_PLATFORM = 'https://www.googleapis.com/auth/cloud-platform';

export interface DriveAuthOptions {
  /** 必要な OAuth スコープ(必ず明示する。既定値は持たない) */
  scopes: string[];
  /**
   * 指定すると、ローカルの ADC(利用者本人の認証)でこのサービスアカウントを impersonation する。
   * 秘密鍵は使わない。【検証専用】商用版の共通認証方式にはしない(ユーザー単位 OAuth が本番方式)。
   */
  impersonateServiceAccount?: string;
  lifetimeSeconds?: number;
}

/**
 * Drive 用の認証を作る。トークンは google-auth-library がメモリ上でのみ保持し、
 * ログ・ファイル・Git には出さない。
 * - impersonateServiceAccount あり: ADC(本人) → サービスアカウントの短命トークン
 * - なし: ADC をそのまま使う(Cloud Run のアタッチ ID など。gcloud ADC が impersonation 形式でも可)
 */
export function createDriveAuth(opts: DriveAuthOptions): AuthLike {
  if (opts.scopes.length === 0) throw new Error('OAuth スコープを明示してください');
  const target = opts.impersonateServiceAccount;
  if (!target) return new GoogleAuth({ scopes: opts.scopes }) as unknown as AuthLike;

  let cached: Impersonated | undefined;
  return {
    async getClient() {
      if (!cached) {
        const source = await new GoogleAuth({ scopes: [CLOUD_PLATFORM] }).getClient();
        cached = new Impersonated({
          sourceClient: source,
          targetPrincipal: target,
          targetScopes: opts.scopes,
          lifetime: opts.lifetimeSeconds ?? 3600,
          delegates: [],
        });
      }
      return cached as unknown as Awaited<ReturnType<AuthLike['getClient']>>;
    },
  };
}
