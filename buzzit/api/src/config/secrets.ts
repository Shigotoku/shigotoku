/**
 * Firebase Functions v2 にバインドする Secret Manager キー。
 *
 * - 関数ごとに必要な Secret だけをバインドする（最小権限）。
 * - デプロイプロファイル `BUZZIT_DEPLOY_PROFILE=rehearsal` では本番 Secret を一切バインドしない。
 *   リハーサル用の実行 SA（buzzit-rehearsal）には本番 Secret の IAM も付与しない（docs 参照）。
 * - 既存の `functionSecrets` は互換のため API 用の全10件として残す。
 */
import { DEPLOY_PROFILE } from './gcp';

export { DEPLOY_PROFILE };

export const API_SECRETS = [
  'GEMINI_API_KEY',
  'AI_KEY_SECRET',
  'AYRSHARE_API_KEY',
  'SLACK_SIGNING_SECRET',
  'META_APP_ID',
  'META_APP_SECRET',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  // メール送信（Resend）を有効にする場合は Secret Manager に登録後、下記を追加:
  // 'RESEND_API_KEY',
] as const;

/** 定期実行（投稿ワーカー・戦略通知）: Stripe / Slack 署名は不要 */
export const SCHEDULER_SECRETS = [
  'GEMINI_API_KEY',
  'AI_KEY_SECRET',
  'AYRSHARE_API_KEY',
  'META_APP_ID',
  'META_APP_SECRET',
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
] as const;

/** 週次レポート（Slack Webhook は各ユーザーの Firestore 設定。AI のみ） */
export const WEEKLY_REPORT_SECRETS = ['GEMINI_API_KEY', 'AI_KEY_SECRET'] as const;

export function secretsFor<T extends readonly string[]>(list: T): string[] {
  return DEPLOY_PROFILE === 'rehearsal' ? [] : [...list];
}

/** 互換: 旧コードが参照していた全件リスト */
export const functionSecrets = API_SECRETS;
