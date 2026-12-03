import { onSchedule } from 'firebase-functions/v2/scheduler';
import { initializeApp, getApps } from 'firebase-admin/app';
import { runAutoModeForAllUsers, sendStrategicNotifications } from './services/autoMode';
import { refreshTrendsForAllUsers } from './services/trends';
import { evaluateAbTestsForAllUsers } from './services/abTest';
import { processDueScheduledJobs } from './services/schedulerWorker';
import { processDueStepProgress, processRichMenuSegmentSwitch } from './services/lineCrm';
import { sendWeeklyReportsToSlack } from './services/weeklyReport';
import { processXSeriesSchedules } from './services/xSeries';
import { sendLowStockAlertsIfNeeded } from './services/xSeriesExtras';
import { getUserSettings, getAllUsersWithSlack } from './services/firestore';
import { syncInsightsForEligibleUsers } from './services/insightsSync';
import { SCHEDULER_SECRETS, WEEKLY_REPORT_SECRETS, secretsFor } from './config/secrets';
import { FUNCTION_SERVICE_ACCOUNT } from './config/gcp';
import { isPublishLive, isReadEnabled } from './config/effects';

if (!getApps().length) initializeApp();

export const buzzitScheduler = onSchedule(
  {
    schedule: '0 7,12,20 * * *',
    timeZone: 'Asia/Tokyo',
    region: 'asia-northeast1',
    serviceAccount: FUNCTION_SERVICE_ACCOUNT,
    secrets: secretsFor(SCHEDULER_SECRETS),
  },
  async () => {
    // 投稿停止中（off/dry/本番以外）は通知・自動予約生成・AI 呼び出しを一切行わない
    if (!isPublishLive()) {
      console.log('buzzitScheduler: skipped (publish mode is not live)');
      return;
    }
    const hour = new Date().getHours();
    let slot: 'morning' | 'noon' | 'evening' = 'morning';
    if (hour >= 11 && hour < 17) slot = 'noon';
    if (hour >= 17) slot = 'evening';

    await sendStrategicNotifications(slot);
    if (slot === 'morning') {
      // トレンド更新(Gemini)は週2回のみ（月・木）
      const dow = new Date(Date.now() + 9 * 3600 * 1000).getUTCDay();
      if (dow === 1 || dow === 4) await refreshTrendsForAllUsers();
      await runAutoModeForAllUsers();
      const users = await getAllUsersWithSlack();
      for (const user of users) {
        if (!['pro', 'team', 'growth', 'enterprise'].includes(user.plan)) continue;
        try {
          const settings = await getUserSettings(user.uid);
          await sendLowStockAlertsIfNeeded(user.uid, settings);
        } catch {
          /* ignore per-user alert errors */
        }
      }
    }
    if (slot === 'evening') {
      await evaluateAbTestsForAllUsers();
    }
  },
);

/** 5分ごと: Firestore 予約ジョブ＋Xシリーズ枠を処理 */
export const buzzitPublishWorker = onSchedule(
  {
    schedule: '*/5 * * * *',
    timeZone: 'Asia/Tokyo',
    region: 'asia-northeast1',
    serviceAccount: FUNCTION_SERVICE_ACCOUNT,
    secrets: secretsFor(SCHEDULER_SECRETS),
  },
  async () => {
    // 投稿系（予約ジョブの claim・Xシリーズ・LINE配信）は live のときだけ。
    // off/dry ではジョブの claim 処理も呼ばない（ステータスを processing に変えない）。
    let result: unknown = 'skipped';
    let series: unknown = 'skipped';
    let line: unknown = 'skipped';
    let richMenu: unknown = 'skipped';
    if (isPublishLive()) {
      result = await processDueScheduledJobs();
      series = await processXSeriesSchedules();
      // LINE ステップ配信も同じ5分ジョブで処理（Cloud Scheduler のジョブ数を減らす）
      line = await processDueStepProgress();
      richMenu = await processRichMenuSegmentSwitch();
    } else {
      console.log('buzzitPublishWorker: publishing skipped (publish mode is not live)');
    }
    // インサイト同期は投稿とは独立。外部取得が明示的に許可されている場合のみ。
    // 毎時の最初の5分に、150人ずつ順番に(X はユーザー側の費用ガードで既定オフ)
    let insights: unknown = 'skipped';
    if (isReadEnabled() && new Date(Date.now() + 9 * 3600 * 1000).getUTCMinutes() < 5) {
      insights = await syncInsightsForEligibleUsers().catch((e) => String(e));
    }
    console.log('buzzitPublishWorker:', result, 'xSeries:', series, 'line:', line, 'richMenu:', richMenu, 'insights:', insights);
  },
);

/** 月曜 8:00: 週次レポートを Slack へ（振り返り→今週の一手） */
export const buzzitWeeklyReport = onSchedule(
  {
    schedule: '0 8 * * 1',
    timeZone: 'Asia/Tokyo',
    region: 'asia-northeast1',
    serviceAccount: FUNCTION_SERVICE_ACCOUNT,
    secrets: secretsFor(WEEKLY_REPORT_SECRETS),
  },
  async () => {
    if (!isPublishLive()) {
      console.log('buzzitWeeklyReport: skipped (publish mode is not live)');
      return;
    }
    const sent = await sendWeeklyReportsToSlack();
    console.log('buzzitWeeklyReport sent:', sent);
  },
);
