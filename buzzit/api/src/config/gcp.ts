/** BuzzIt 専用 GCP プロジェクトの固定値（独立移行後）。 */
export const GCP_PROJECT_ID = 'shigotoku-buzzit-prod';
export const GCP_REGION = 'asia-northeast1' as const;

/** デプロイプロファイル。rehearsal は本番 Secret・本番 SA を使わない */
function resolveDeployProfile(raw: string | undefined): 'prod' | 'rehearsal' {
  if (raw === undefined || raw === '' || raw === 'prod') return 'prod';
  if (raw === 'rehearsal') return 'rehearsal';
  // 打ち間違いで本番SA・本番 Secret のまま動くことを防ぐ（デプロイ時に失敗させる）
  throw new Error(`BUZZIT_DEPLOY_PROFILE は prod または rehearsal のみ指定できます（指定値: ${raw}）`);
}
export const DEPLOY_PROFILE: 'prod' | 'rehearsal' = resolveDeployProfile(process.env.BUZZIT_DEPLOY_PROFILE);

/** Functions の実行サービスアカウント（Firestore / Storage / Secret / Logging 用の最小権限） */
export const RUNTIME_SERVICE_ACCOUNT = `buzzit-runtime@${GCP_PROJECT_ID}.iam.gserviceaccount.com`;

/** リハーサル専用の実行SA（本番 Secret へのアクセス権を持たない。作成は別承認） */
export const REHEARSAL_SERVICE_ACCOUNT = `buzzit-rehearsal@${GCP_PROJECT_ID}.iam.gserviceaccount.com`;

export const FUNCTION_SERVICE_ACCOUNT =
  DEPLOY_PROFILE === 'rehearsal' ? REHEARSAL_SERVICE_ACCOUNT : RUNTIME_SERVICE_ACCOUNT;

/**
 * Cloud Scheduler の OIDC 呼び出しアカウント（run.invoker のみ。他の権限は付与しない）。
 * firebase-functions の onSchedule は呼び出しSAを指定できないため、デプロイ後にジョブの
 * 実際の OIDC SA を確認し、必要なら手動で合わせる（docs の IAM コマンド案を参照）。
 */
export const SCHEDULER_INVOKER_SERVICE_ACCOUNT = `buzzit-scheduler@${GCP_PROJECT_ID}.iam.gserviceaccount.com`;

/** 正式 URL（独自ドメイン）と標準 URL */
export const APP_ORIGIN_PRODUCTION = 'https://app.buzzit.shigotoku.com';
export const APP_ORIGIN_DEFAULT_HOSTING = `https://${GCP_PROJECT_ID}.web.app`;
