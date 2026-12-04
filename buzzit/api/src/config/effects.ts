/**
 * 外部副作用の停止ゲート（フェイルクローズ）。
 *
 * すべての外部 HTTP 呼び出しは effectFetch を経由する（生の fetch は
 * scripts/check-no-raw-fetch.mjs で禁止）。許可条件は独立したフラグで、
 * 単一フラグだけで本番投稿・本番決済が可能になることはない。
 *
 *   BUZZIT_PUBLISH_MODE          off(既定) | dry | live
 *   BUZZIT_ENV                   prod のときのみ live が有効
 *   BUZZIT_EXTERNAL_READ_ENABLED 'true' のときのみ許可リスト済みの読取操作が可能
 *   BUZZIT_AI_ENABLED            'true' のときのみ生成AI呼び出しが可能
 *   BUZZIT_BILLING_ENABLED       'true' かつ（live+prod、またはテスト鍵）のときのみ決済が可能
 *
 * 未設定・不正値・読取失敗はすべて「無効」として扱う。
 */

export type EffectKind = 'publish' | 'line' | 'slack' | 'mail' | 'billing' | 'ai' | 'read';
export type PublishMode = 'off' | 'dry' | 'live';

export interface EffectConfig {
  mode: PublishMode;
  isProd: boolean;
  readEnabled: boolean;
  readOps: string[] | null;
  aiEnabled: boolean;
  billingEnabled: boolean;
}

/** 読取として許可できる操作ID（コードで明示。ここに無い操作は常に拒否） */
export const ALLOWED_READ_OPS: ReadonlySet<string> = new Set([
  'insights.facebook',
  'insights.threads',
  'insights.instagram',
  'insights.graph',
  'gbp.performance',
  'gbp.accounts',
  'gbp.locations',
  'gbp.reviews',
  'line.insight.followers',
  'line.insight.demographic',
  'line.profile',
  'meta.graph.get',
  'oauth.meta.exchange',
  'oauth.google.token',
  'x.verify',
  'url.enrich',
  'asset.font',
  'media.fetch-url',
  'shigotoku.sso.token',
]);

export class EffectBlockedError extends Error {
  readonly code = 'effect_blocked';
  constructor(
    readonly kind: EffectKind,
    readonly op: string,
    readonly reason: string,
  ) {
    super(`外部送信は無効です (${kind}:${op} / ${reason})`);
    this.name = 'EffectBlockedError';
  }
}

export function readEffectConfig(env: NodeJS.ProcessEnv = process.env): EffectConfig {
  try {
    const rawMode = (env.BUZZIT_PUBLISH_MODE ?? '').trim().toLowerCase();
    const mode: PublishMode = rawMode === 'live' || rawMode === 'dry' ? rawMode : 'off';
    const opsRaw = (env.BUZZIT_EXTERNAL_READ_OPS ?? '').trim();
    return {
      mode,
      isProd: (env.BUZZIT_ENV ?? '').trim().toLowerCase() === 'prod',
      readEnabled: (env.BUZZIT_EXTERNAL_READ_ENABLED ?? '').trim() === 'true',
      readOps: opsRaw ? opsRaw.split(',').map((s) => s.trim()).filter(Boolean) : null,
      aiEnabled: (env.BUZZIT_AI_ENABLED ?? '').trim() === 'true',
      billingEnabled: (env.BUZZIT_BILLING_ENABLED ?? '').trim() === 'true',
    };
  } catch {
    return { mode: 'off', isProd: false, readEnabled: false, readOps: null, aiEnabled: false, billingEnabled: false };
  }
}

/** 本番投稿系（SNS・LINE・Slack・メール）が実行可能か */
export function isPublishLive(env: NodeJS.ProcessEnv = process.env): boolean {
  const c = readEffectConfig(env);
  return c.mode === 'live' && c.isProd;
}

export function isReadEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readEffectConfig(env).readEnabled;
}

function isTestBillingKey(env: NodeJS.ProcessEnv): boolean {
  // 値は出力せず、種別（テスト鍵か）だけを判定する
  const stripe = env.STRIPE_SECRET_KEY ?? '';
  const payjp = env.PAYJP_SECRET_KEY ?? '';
  const keys = [stripe, payjp].filter(Boolean);
  return keys.length > 0 && keys.every((k) => k.startsWith('sk_test_') || k.startsWith('rk_test_'));
}

export interface EffectDecision {
  allowed: boolean;
  reason: string;
}

export function decideEffect(kind: EffectKind, op: string, env: NodeJS.ProcessEnv = process.env): EffectDecision {
  const c = readEffectConfig(env);
  switch (kind) {
    case 'publish':
    case 'line':
    case 'slack':
    case 'mail':
      if (c.mode !== 'live') return { allowed: false, reason: `mode=${c.mode}` };
      if (!c.isProd) return { allowed: false, reason: 'env_not_prod' };
      return { allowed: true, reason: 'live' };
    case 'billing':
      if (!c.billingEnabled) return { allowed: false, reason: 'billing_disabled' };
      if (c.mode === 'live' && c.isProd) return { allowed: true, reason: 'live' };
      if (isTestBillingKey(env)) return { allowed: true, reason: 'test_key' };
      return { allowed: false, reason: 'billing_requires_live_or_test_key' };
    case 'ai':
      return c.aiEnabled ? { allowed: true, reason: 'ai_enabled' } : { allowed: false, reason: 'ai_disabled' };
    case 'read':
      if (!c.readEnabled) return { allowed: false, reason: 'read_disabled' };
      if (!ALLOWED_READ_OPS.has(op)) return { allowed: false, reason: 'read_op_not_allowlisted' };
      if (c.readOps && !c.readOps.includes(op)) return { allowed: false, reason: 'read_op_not_enabled' };
      return { allowed: true, reason: 'read_enabled' };
    default:
      return { allowed: false, reason: 'unknown_kind' };
  }
}

function safeOrigin(input: unknown): string {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    return new URL(raw).origin; // クエリ（鍵を含みうる）は記録しない
  } catch {
    return 'unknown';
  }
}

export function assertEffectAllowed(kind: EffectKind, op: string, target?: unknown): void {
  let decision: EffectDecision;
  try {
    decision = decideEffect(kind, op);
  } catch {
    decision = { allowed: false, reason: 'gate_error' };
  }
  if (!decision.allowed) {
    console.warn(
      JSON.stringify({ severity: 'WARNING', message: 'effect_blocked', kind, op, reason: decision.reason, target: safeOrigin(target) }),
    );
    throw new EffectBlockedError(kind, op, decision.reason);
  }
}

/** 外部 HTTP 呼び出しの唯一の入口 */
export async function effectFetch(kind: EffectKind, op: string, input: string | URL, init?: RequestInit): Promise<Response> {
  assertEffectAllowed(kind, op, input);
  return fetch(input, init);
}
