#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  BridgeConfigSchema,
  BridgeError,
  ADAPTERS,
  CliExecutor,
  resolveExecutorSettings,
  FsJobStore,
  MockExecutor,
  Runner,
  type BridgeConfig,
  type Executor,
} from '@shigotoku-os/bridge';

const USAGE = `bridge <command> [--config bridge.config.json]

  init                         設定ファイルのひな形を作り、論理フォルダを作成
  submit <request.json>        作業依頼 JSON を登録
  status [jobId]               一覧 / 1 件の状態
  run                          キューから 1 件だけ実行
  watch [--interval 30]        自動実行(設定の autoRun=true が必要)
  stop | resume                緊急停止 / 解除
  result <jobId>               実行結果を表示
  review <jobId> --verdict ok|revise --comments "..." [--reviewer name]
  requeue <jobId>              修正依頼を再登録(上限 3 回)
  approve <jobId>              承認(人間のみ。AI/MCP からは不可)
  cancel <jobId>               取り消し
`;

async function loadConfig(path: string): Promise<BridgeConfig> {
  try {
    return BridgeConfigSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (e) {
    throw new Error(`設定を読めません(${path}): ${e instanceof Error ? e.message : e}。先に bridge init を実行してください`);
  }
}

function makeExecutor(c: BridgeConfig): Executor {
  if (c.executor === 'mock') return new MockExecutor();
  const s = resolveExecutorSettings(c);
  return new CliExecutor({
    adapter: ADAPTERS[c.executor]!,
    command: s.command,
    args: s.args,
    baseBranch: s.baseBranch,
    worktreeRoot: join(c.bridgeRoot, 'worktrees'),
    isolatedVerification: c.isolation === 'verification',
    passEnv: c.passEnv,
  });
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: 'string', default: process.env.BRIDGE_CONFIG ?? 'bridge.config.json' },
      interval: { type: 'string', default: '30' },
      verdict: { type: 'string' },
      comments: { type: 'string', default: '' },
      reviewer: { type: 'string', default: 'reviewer' },
    },
  });
  const [cmd, arg] = positionals;
  const configPath = resolve(values.config!);

  if (!cmd || cmd === 'help') {
    console.log(USAGE);
    return cmd ? 0 : 1;
  }

  if (cmd === 'init') {
    const sample = {
      tenantId: 'demo-tenant',
      bridgeRoot: resolve('./AI-Bridge-test'),
      repositories: { 'sample-repo': { path: '/path/to/registered/clone' } },
      autoRun: false,
      executor: 'mock',
      limits: { timeoutMs: 900000, maxRunsPerDay: 20 },
    };
    try {
      await readFile(configPath);
      console.log(`既存の設定を維持します: ${configPath}`);
    } catch {
      await writeFile(configPath, JSON.stringify(sample, null, 2));
      console.log(`設定を作成しました: ${configPath}(試験専用フォルダ・許可リポジトリを編集してください)`);
    }
    const c = await loadConfig(configPath);
    await new FsJobStore({ root: c.bridgeRoot, tenantId: c.tenantId }).init();
    console.log(`論理フォルダを準備しました: ${c.bridgeRoot}`);
    return 0;
  }

  const config = await loadConfig(configPath);
  const store = new FsJobStore({ root: config.bridgeRoot, tenantId: config.tenantId });
  await store.init();
  const runner = new Runner({ store, config, executor: makeExecutor(config) });
  const need = (): string => {
    if (!arg) throw new Error('引数が足りません(bridge help)');
    return arg;
  };

  switch (cmd) {
    case 'submit': {
      const { job, duplicate } = await store.submit(JSON.parse(await readFile(need(), 'utf8')));
      console.log(`${duplicate ? '(重複: 既存を返します) ' : ''}${job.jobId} ${job.status}`);
      return 0;
    }
    case 'status': {
      if (arg) console.log(JSON.stringify(await store.get(arg), null, 2));
      else for (const j of await store.list()) console.log(`${j.jobId}\t${j.status}\tattempt ${j.attempt}/${j.maxAttempts}\t${j.task.slice(0, 40)}`);
      return 0;
    }
    case 'run': {
      const o = await runner.runOnce();
      console.log(o.kind === 'idle' ? '実行する依頼はありません' : JSON.stringify(o, null, 2));
      return o.kind === 'failed' || o.kind === 'rejected' ? 2 : 0;
    }
    case 'watch': {
      const ac = new AbortController();
      process.on('SIGINT', () => ac.abort());
      await runner.watch({
        intervalMs: Number(values.interval) * 1000,
        signal: ac.signal,
        onEvent: (o) => o.kind !== 'idle' && console.log(new Date().toISOString(), o.kind),
      });
      return 0;
    }
    case 'stop':
      await runner.stop();
      console.log('緊急停止しました(bridge resume で解除)');
      return 0;
    case 'resume':
      await runner.resume();
      console.log('停止を解除しました');
      return 0;
    case 'result': {
      const j = await store.get(need());
      console.log(JSON.stringify({ status: j.status, result: j.result, reviews: j.reviews, failureReason: j.failureReason }, null, 2));
      return 0;
    }
    case 'review': {
      if (values.verdict !== 'ok' && values.verdict !== 'revise') throw new Error('--verdict は ok か revise');
      const j = await store.submitReview(need(), { reviewer: values.reviewer!, verdict: values.verdict, comments: values.comments! });
      console.log(`${j.jobId} ${j.status}`);
      return 0;
    }
    case 'requeue': {
      const j = await store.requeueRevision(need(), 'human');
      console.log(`${j.jobId} ${j.status}${j.failureReason ? `(${j.failureReason})` : ''}`);
      return 0;
    }
    case 'approve': {
      const j = await store.approve(need());
      console.log(`${j.jobId} ${j.status}`);
      return 0;
    }
    case 'cancel': {
      const j = await store.cancel(need());
      console.log(`${j.jobId} ${j.status}`);
      return 0;
    }
    default:
      console.error(`不明なコマンド: ${cmd}\n${USAGE}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof BridgeError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
