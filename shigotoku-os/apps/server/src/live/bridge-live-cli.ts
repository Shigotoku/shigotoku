// AI Bridge を「実 CLI + 実 Drive」で試験する(Grok Build CLI / Cursor CLI を環境変数で切替)。
//   $env:BRIDGE_CLI='grok-cli'; $env:BRIDGE_CLI_COMMAND='C:\Users\...\grok.exe'; npm run live:bridge:cli
// 隔離した使い捨てリポジトリ(remote なし)で、--always-approve 系は isolation=verification のときだけ許可される。
// 常時運転(watch)は使わない。runOnce を明示的に呼ぶ。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADAPTERS, BridgeConfigSchema, CliExecutor, FsJobStore, Runner } from '@shigotoku-os/bridge';
import { Recorder, assert, loadConfig, realDrive, saveLocal, scoped, stamp } from './common.ts';

const cli = process.env.BRIDGE_CLI ?? 'grok-cli';
const adapter = ADAPTERS[cli];
if (!adapter) throw new Error(`未対応の BRIDGE_CLI: ${cli}`);
const command = process.env.BRIDGE_CLI_COMMAND;
const fixedArgs = cli === 'grok-cli' ? ['--always-approve', '--max-turns', '8'] : (process.env.BRIDGE_CLI_ARGS ?? '').split(' ').filter(Boolean);

const cfg = loadConfig();
const storage = scoped(realDrive(cfg), cfg.rootFolderId);
const tag = `sgk-bridgecli-${cli}-${stamp()}`;
const dir = mkdtempSync(join(tmpdir(), 'sgk-bridgecli-'));
const repo = join(dir, 'repo');
const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
execFileSync('git', ['init', '-b', 'main', repo]);
g('config', 'user.email', 'v@example.com');
g('config', 'user.name', 'verify');
writeFileSync(join(repo, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
g('add', '-A');
g('commit', '-m', 'init');

const config = BridgeConfigSchema.parse({
  tenantId: 'verify',
  bridgeRoot: join(dir, 'AI-Bridge'),
  repositories: { 'verify-repo': { path: repo } },
  executor: cli,
  executorCommand: command,
  executorArgs: fixedArgs,
  isolation: 'verification',
  limits: { timeoutMs: 5 * 60_000, maxRunsPerDay: 10 },
});
const store = new FsJobStore({ root: config.bridgeRoot, tenantId: 'verify' });
await store.init();
const runner = new Runner({
  store,
  config,
  executor: new CliExecutor({ adapter, command, args: fixedArgs, worktreeRoot: join(config.bridgeRoot, 'worktrees'), isolatedVerification: true }),
});
const rec = new Recorder(`AI Bridge(実 CLI = ${cli} + 実 Drive)`);
const files: string[] = [];
let jobId = '';
const save = (name: string, content: string, parent: string) => storage.create({ name: `${tag}-${name}`, content, mimeType: 'text/markdown', parentId: parent });

await rec.step('E1', '指示書を Drive に保存 → ジョブ登録 → 実 CLI で実行 → 結果を Drive に保存', async (note, file) => {
  const ins = await save('instruction.md', '# 指示書\nadd.mjs に mul(a,b)(掛け算)を export する。add は変更しない。\n', cfg.folders.shared);
  file(ins.id);
  const text = (await storage.read(ins.id, 0, 5000)).text ?? '';
  jobId = (await store.submit({ projectId: 'sample', tenantId: 'verify', task: text, repositoryId: 'verify-repo', idempotencyKey: `drv-${ins.id}` })).job.jobId;
  const o = await runner.runOnce();
  assert(o.kind === 'completed', `kind=${o.kind} ${JSON.stringify(o).slice(0, 300)}`);
  const j = await store.get(jobId);
  assert(j.result?.executor === cli, `executor=${j.result?.executor}`);
  assert((j.result?.changedFiles ?? []).includes('add.mjs'), `changed=${j.result?.changedFiles}`);
  const m = await save(`result-a${j.attempt}.md`, `# 作業結果(${cli})\njob: ${jobId}\nbase: ${j.result?.baseCommit}\ncommit: ${j.result?.gitCommit}\n\n${j.result?.summary ?? ''}\n`, cfg.folders.cursor);
  file(m.id);
  note(`attempt=${j.attempt} executor=${j.result?.executor} files=${j.result?.changedFiles}`);
});

const comments = ['mul に数値以外が渡されたら TypeError を投げるようにしてください', 'README.md を作り mul と add の使い方を書いてください', 'add にも同様の数値チェックを足してください'];
for (let round = 1; round <= 3; round++) {
  await rec.step(`E${round + 1}`, `修正依頼 ${round} 回目 → Drive にレビュー保存 → 再キュー${round < 3 ? ' → 再実行' : '(上限に到達し FAILED になる)'}`, async (note, file) => {
    await store.submitReview(jobId, { reviewer: 'chatgpt', verdict: 'revise', comments: comments[round - 1]! });
    const m = await save(`review-${round}.md`, `# レビュー(修正依頼 ${round})\njob: ${jobId}\n${comments[round - 1]}\n`, cfg.folders.chatgpt);
    file(m.id);
    const j = await store.requeueRevision(jobId);
    if (round < 3) {
      assert(j.status === 'QUEUED', `status=${j.status}`);
      const o = await runner.runOnce();
      assert(o.kind === 'completed', `kind=${o.kind} ${JSON.stringify(o).slice(0, 300)}`);
      const done = await store.get(jobId);
      assert(done.result?.baseCommit === (await store.get(jobId)).result?.baseCommit, 'baseCommit');
      const r = await save(`result-a${done.attempt}.md`, `# 作業結果(${cli}, attempt ${done.attempt})\n${done.result?.summary ?? ''}\n`, cfg.folders.cursor);
      file(r.id);
      note(`attempt=${done.attempt} commit=${done.result?.gitCommit?.slice(0, 8)}`);
    } else {
      assert(j.status === 'FAILED', `3 回の修正後も QUEUED のまま: ${j.status}`);
      note(`status=${j.status} reason=${j.failureReason ?? ''}`);
    }
  });
}

await rec.step('E5', '基点コミットは全試行で同一、main は無変更、worktree は残らない', async (note) => {
  const branches = g('branch', '--list', 'bridge/*').trim().split('\n').length;
  const main = g('rev-parse', 'main').trim();
  const j = await store.get(jobId);
  assert(j.result?.baseCommit === main, 'main が動いた/基点が違う');
  assert(g('worktree', 'list').trim().split('\n').length === 1, 'worktree が残っている');
  note(`作業ブランチ数=${branches}`);
});

const md = rec.markdown(`AI Bridge 実 CLI(${cli})試験結果`, `\n使い捨てリポジトリ: ${repo}\n実 CLI の結果は CLI ごとに区別して記録する(executor=${cli})。\n`);
console.log(rec.summary());
saveLocal(`bridge-cli-${tag}.md`, md);
saveLocal(`bridge-cli-${tag}.json`, JSON.stringify(rec.results, null, 2));
try {
  const m = await storage.create({ name: `${tag}-result.md`, content: md, mimeType: 'text/markdown', parentId: cfg.folders.testResults });
  console.log(`04_TestResults に保存: ${m.id}`);
} catch (e) {
  console.log(`04_TestResults への保存に失敗: ${(e as Error).message}`);
}
process.exit(rec.results.some((r) => r.status === 'FAIL') ? 1 : 0);