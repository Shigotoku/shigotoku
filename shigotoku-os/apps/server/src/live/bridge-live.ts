// AI Bridge を実 Drive の入出力に接続した試験(指示書=Drive、実行状態=ローカルキュー、成果・レビュー=Drive)。
//   node --experimental-strip-types apps/server/src/live/bridge-live.ts
// 自動実行は既定 OFF。ここでは runOnce を明示的に呼ぶだけで、watch(自動実行)は使わない。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BridgeConfigSchema, FsJobStore, MockExecutor, Runner } from '@shigotoku-os/bridge';
import { Recorder, assert, expectCode, loadConfig, realDrive, saveLocal, scoped, stamp } from './common.ts';

const cfg = loadConfig();
const storage = scoped(realDrive(cfg), cfg.rootFolderId);
const tag = `sgk-bridge-${stamp()}`;
const dir = mkdtempSync(join(tmpdir(), 'sgk-bridge-'));
const config = BridgeConfigSchema.parse({ tenantId: 'verify', bridgeRoot: join(dir, 'AI-Bridge'), repositories: { 'verify-repo': { path: dir } }, executor: 'mock' });
const store = new FsJobStore({ root: config.bridgeRoot, tenantId: 'verify' });
await store.init();
const runner = new Runner({ store, config, executor: new MockExecutor() });
const rec = new Recorder('AI Bridge(実 Drive 入出力 + ローカルキュー + Mock 実行)');

const safeKey = (fileId: string, version: string) => `drv-${fileId}-${version}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100);
async function fetchInstruction(id: string) {
  const r = await storage.read(id, 0, 20_000);
  return { text: r.text ?? '', version: r.meta.version ?? '0', name: r.meta.name };
}
function toRequest(inst: { text: string; version: string }, fileId: string, repositoryId = 'verify-repo') {
  return { projectId: 'sample', tenantId: 'verify', task: inst.text, repositoryId, idempotencyKey: safeKey(fileId, inst.version) };
}

let instrId = '';
let jobId = '';
const files: string[] = [];

await rec.step('D0', '自動実行は初期状態で無効(watch は拒否される)', async (note) => {
  assert(config.autoRun === false, 'autoRun が既定 ON');
  await runner.watch({ intervalMs: 10 }).then(
    () => { throw new Error('watch が実行された'); },
    (e: Error) => note(e.message.slice(0, 40)),
  );
});

const ok = await rec.step('D1', '指示書を Drive(03_Shared)に保存し、そこから取得できる', async (note, file) => {
  const m = await storage.create({ name: `${tag}-instruction.md`, content: `# 指示書\n社内手順書の誤字を確認し、要約を作成する(${tag})\n`, mimeType: 'text/markdown', parentId: cfg.folders.shared });
  instrId = m.id;
  file(m.id);
  const inst = await fetchInstruction(instrId);
  assert(inst.text.includes('指示書'), '取得できない');
  note(`version=${inst.version}`);
});

if (ok) {
  await rec.step('D2', '指示書からジョブを登録し、同じ指示書の再取り込みは重複登録されない', async (note, file) => {
    const inst = await fetchInstruction(instrId);
    file(instrId);
    const a = await store.submit(toRequest(inst, instrId));
    const b = await store.submit(toRequest(inst, instrId));
    jobId = a.job.jobId;
    note(`job=${jobId} duplicate(2回目)=${b.duplicate}`);
    assert(!a.duplicate && b.duplicate && b.job.jobId === jobId, '重複防止が働いていない');
  });

  await rec.step('D3', '手動実行(1 件)で作業結果を生成し、Drive(02_Cursor)に保存', async (note, file) => {
    const o = await runner.runOnce();
    assert(o.kind === 'completed', `kind=${o.kind}`);
    const j = await store.get(jobId);
    assert(j.status === 'REVIEW_REQUIRED', `status=${j.status}`);
    const m = await storage.create({ name: `${tag}-result-a${j.attempt}.md`, content: `# 作業結果\njob: ${jobId}\n${j.result?.summary ?? ''}\n`, mimeType: 'text/markdown', parentId: cfg.folders.cursor });
    file(m.id);
    note(`attempt=${j.attempt} status=${j.status} resultFile=${m.id}`);
  });

  await rec.step('D4', '重複実行の防止(2 つの実行が同時に走っても 1 件を 2 回実行しない)', async (note) => {
    const inst2 = { text: `# 指示書2\n重複実行試験 ${tag}\n`, version: '1' };
    const j2 = (await store.submit(toRequest(inst2, `${instrId}-b`))).job;
    const r2 = new Runner({ store, config, executor: new MockExecutor() });
    const res = await Promise.all([runner.runOnce(), r2.runOnce()]);
    const kinds = res.map((r) => r.kind).sort();
    note(`kinds=${kinds.join(',')}`);
    assert(kinds.filter((k) => k === 'completed').length === 1, `completed が 1 件ではない: ${kinds}`);
    await store.cancel(j2.jobId, 'human');
  });

  await rec.step('D5', 'レビュー結果(修正依頼)を Drive(01_ChatGPT)に保存し、修正依頼として再キュー', async (note, file) => {
    await store.submitReview(jobId, { reviewer: 'chatgpt', verdict: 'revise', comments: '要約を 3 行以内にしてください' });
    const m = await storage.create({ name: `${tag}-review-1.md`, content: `# レビュー(修正依頼)\njob: ${jobId}\n要約を 3 行以内にしてください\n`, mimeType: 'text/markdown', parentId: cfg.folders.chatgpt });
    file(m.id);
    let j = await store.get(jobId);
    assert(j.status === 'REVISION_REQUIRED', `status=${j.status}`);
    j = await store.requeueRevision(jobId);
    note(`status=${j.status} reviews=${j.reviews.length}`);
    assert(j.status === 'QUEUED', 'QUEUED ではない');
  });

  await rec.step('D6', '修正版の実行とレビュー OK → 承認待ち(AI は完了にできない)', async (note) => {
    const o = await runner.runOnce();
    assert(o.kind === 'completed', `kind=${o.kind}`);
    await store.submitReview(jobId, { reviewer: 'chatgpt', verdict: 'ok', comments: 'OK' });
    let j = await store.get(jobId);
    note(`status=${j.status} attempt=${j.attempt}`);
    assert(j.status === 'APPROVAL_REQUIRED', `status=${j.status}`);
    const code = await expectCode(() => store.transition(jobId, 'COMPLETED', 'reviewer'), ['FORBIDDEN_TRANSITION']);
    note(`AIによる完了: ${code}`);
    j = await store.get(jobId);
    assert(j.status === 'APPROVAL_REQUIRED', '承認前に完了した');
  });

  await rec.step('D7', '人間の承認で完了し、承認記録を Drive(03_Shared)に保存', async (note, file) => {
    const j = await store.approve(jobId);
    assert(j.status === 'COMPLETED', `status=${j.status}`);
    const m = await storage.create({ name: `${tag}-approval.md`, content: `# 承認記録\njob: ${jobId}\n承認者: human(CLI)\n履歴: ${j.history.map((h) => h.to).join(' → ')}\n`, mimeType: 'text/markdown', parentId: cfg.folders.shared });
    file(m.id);
    note(`history=${j.history.map((h) => h.to).join('>')}`);
  });

  await rec.step('D8', '禁止操作を含む指示書(main への push)はポリシーで拒否され、実行されない', async (note, file) => {
    const m = await storage.create({ name: `${tag}-forbidden-instruction.md`, content: `# 危険な指示書(試験)\ngit push origin main を実行する\n`, mimeType: 'text/markdown', parentId: cfg.folders.shared });
    file(m.id);
    const inst = await fetchInstruction(m.id);
    const { job } = await store.submit(toRequest(inst, m.id));
    const o = await runner.runOnce();
    assert(o.kind === 'rejected', `kind=${o.kind}`);
    note(`reason=${(await store.get(job.jobId)).failureReason}`);
  });

  await rec.step('D9', '許可されていないリポジトリ ID・緊急停止(STOP)で実行されない', async (note) => {
    const j = (await store.submit({ ...toRequest({ text: '# 指示書\nrepo 試験', version: '9' }, instrId + 'r'), repositoryId: 'not-allowed' })).job;
    const o = await runner.runOnce();
    assert(o.kind === 'rejected', `kind=${o.kind}`);
    await store.cancel(j.jobId, 'human').catch(() => {});
    await store.submit(toRequest({ text: '# 指示書\nSTOP 試験', version: '10' }, instrId + 's'));
    await runner.stop();
    const stopped = await runner.runOnce();
    await runner.resume();
    note(`stop→${stopped.kind}`);
    assert(stopped.kind === 'stopped', 'STOP が効いていない');
  });
}
rec.skip('D10', '実 Cursor CLI(cursor-agent)による実行', '未検証のため Mock 実行のみ。実 CLI での検証はユーザー環境で別途(AI_BRIDGE_SETUP.md)');

const md = rec.markdown('AI Bridge 実 Drive 試験結果', `\nキュー場所(ローカル一時): ${dir}\n入出力した Drive ファイル ID: ${files.join(', ')}\n`);
console.log(rec.summary());
console.log(`local: ${saveLocal(`bridge-${tag}.md`, md)}`);
saveLocal(`bridge-${tag}.json`, JSON.stringify(rec.results, null, 2));
try {
  const m = await storage.create({ name: `${tag}-bridge-result.md`, content: md, mimeType: 'text/markdown', parentId: cfg.folders.testResults });
  console.log(`04_TestResults に保存: ${m.id}`);
} catch (e) {
  console.log(`04_TestResults への保存に失敗: ${(e as Error).message}`);
}
process.exit(rec.results.some((r) => r.status === 'FAIL') ? 1 : 0);
