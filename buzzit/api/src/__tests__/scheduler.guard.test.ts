import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

// ソース上の不変条件: off/dry では claim・通知・自動予約より前に必ず return する
const src = readFileSync(join(__dirname, '../../src/scheduler.ts'), 'utf8');

describe('Scheduler ゲート（静的検査）', () => {
  it('scheduler.ts は claimDueScheduledJobs を直接呼ばない', () => {
    assert.ok(!src.includes('claimDueScheduledJobs'));
  });

  it('投稿ワーカーは isPublishLive() の内側でのみ予約ジョブを処理する', () => {
    const guard = src.indexOf('if (isPublishLive())');
    const work = src.indexOf('processDueScheduledJobs()');
    assert.ok(guard > 0 && work > guard);
    // ガードより前に処理が無い
    assert.equal(src.slice(0, guard).includes('await processDueScheduledJobs('), false);
  });

  it('戦略通知・週次レポートは live でなければ最初に return する', () => {
    const early = (marker: string, work: string) => {
      const i = src.indexOf(marker);
      const w = src.indexOf(work);
      assert.ok(i > 0 && w > 0 && i < w, marker);
    };
    early("buzzitScheduler: skipped", 'await sendStrategicNotifications');
    early("buzzitWeeklyReport: skipped", 'await sendWeeklyReportsToSlack');
  });

  it('インサイト同期は外部取得フラグが有効な場合のみ', () => {
    assert.match(src, /isReadEnabled\(\) && new Date/);
  });

  it('serviceAccount は専用SA定数（旧プロジェクトの SA を使わない）', () => {
    assert.ok(!src.includes('shigotoku-prod'));
    assert.ok(src.includes('FUNCTION_SERVICE_ACCOUNT'));
  });
});
