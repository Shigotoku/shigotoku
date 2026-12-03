import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, it } from 'node:test';

function run(profile: string | undefined) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.BUZZIT_DEPLOY_PROFILE;
  if (profile) env.BUZZIT_DEPLOY_PROFILE = profile;
  const script = `
    const s = require(${JSON.stringify(join(__dirname, '../config/secrets'))});
    const g = require(${JSON.stringify(join(__dirname, '../config/gcp'))});
    console.log(JSON.stringify({
      api: s.secretsFor(s.API_SECRETS), sched: s.secretsFor(s.SCHEDULER_SECRETS), weekly: s.secretsFor(s.WEEKLY_REPORT_SECRETS),
      sa: g.FUNCTION_SERVICE_ACCOUNT,
    }));`;
  return JSON.parse(execFileSync(process.execPath, ['-e', script], { env, encoding: 'utf8' }));
}

describe('デプロイプロファイル', () => {
  it('prod: 関数ごとに必要な Secret のみ、専用 runtime SA', () => {
    const r = run(undefined);
    assert.equal(r.api.length, 10);
    assert.ok(!r.sched.includes('STRIPE_SECRET_KEY'));
    assert.ok(!r.sched.includes('STRIPE_WEBHOOK_SECRET'));
    assert.ok(!r.sched.includes('SLACK_SIGNING_SECRET'));
    assert.deepEqual(r.weekly, ['GEMINI_API_KEY', 'AI_KEY_SECRET']);
    assert.equal(r.sa, 'buzzit-runtime@shigotoku-buzzit-prod.iam.gserviceaccount.com');
    assert.ok(!r.sa.includes('shigotoku-prod.'));
  });

  it('rehearsal: 本番 Secret を一切バインドせず、リハーサル専用SAを使う', () => {
    const r = run('rehearsal');
    assert.deepEqual([r.api, r.sched, r.weekly], [[], [], []]);
    assert.equal(r.sa, 'buzzit-rehearsal@shigotoku-buzzit-prod.iam.gserviceaccount.com');
  });

  it('不正なプロファイル（打ち間違い）はデプロイ時に失敗する', () => {
    assert.throws(() => run('REHEARSAL'));
    assert.throws(() => run('staging'));
  });
});
