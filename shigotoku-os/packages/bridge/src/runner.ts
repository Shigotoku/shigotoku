import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Executor } from './executor.ts';
import { checkJobPolicy, type BridgeConfig } from './policy.ts';
import type { Job } from './schema.ts';
import type { FsJobStore } from './store.ts';

export type RunOutcome =
  | { kind: 'idle' }
  | { kind: 'stopped'; reason: 'kill_switch' | 'daily_limit' }
  | { kind: 'rejected'; job: Job; reason: string }
  | { kind: 'completed'; job: Job }
  | { kind: 'failed'; job: Job; reason: string };

export const STOP_FILE = 'STOP';

export class Runner {
  private readonly store: FsJobStore;
  private readonly config: BridgeConfig;
  private readonly executor: Executor;
  private readonly now: () => Date;

  constructor(deps: { store: FsJobStore; config: BridgeConfig; executor: Executor; now?: () => Date }) {
    this.store = deps.store;
    this.config = deps.config;
    this.executor = deps.executor;
    this.now = deps.now ?? (() => new Date());
  }

  /** 緊急停止: bridgeRoot/STOP ファイルがあれば何も実行しない */
  isStopped(): boolean {
    return existsSync(join(this.store.root, STOP_FILE));
  }

  async stop(): Promise<void> {
    await mkdir(this.store.root, { recursive: true });
    await writeFile(join(this.store.root, STOP_FILE), `stopped at ${this.now().toISOString()}\n`);
  }

  async resume(): Promise<void> {
    const { rm } = await import('node:fs/promises');
    await rm(join(this.store.root, STOP_FILE), { force: true });
  }

  private usagePath(): string {
    return join(this.store.root, 'usage.json');
  }

  private async runsToday(): Promise<number> {
    const day = this.now().toISOString().slice(0, 10);
    try {
      const u = JSON.parse(await readFile(this.usagePath(), 'utf8')) as { day: string; runs: number };
      return u.day === day ? u.runs : 0;
    } catch {
      return 0;
    }
  }

  private async countRun(): Promise<void> {
    const day = this.now().toISOString().slice(0, 10);
    await writeFile(this.usagePath(), JSON.stringify({ day, runs: (await this.runsToday()) + 1 }));
  }

  /** 1 件だけ処理する。bridge run / bridge watch の最小単位 */
  async runOnce(): Promise<RunOutcome> {
    if (this.isStopped()) return { kind: 'stopped', reason: 'kill_switch' };
    if ((await this.runsToday()) >= this.config.limits.maxRunsPerDay) return { kind: 'stopped', reason: 'daily_limit' };

    const job = await this.store.claimNext();
    if (!job) return { kind: 'idle' };

    const decision = checkJobPolicy(job, this.config);
    if (!decision.ok) {
      const failed = await this.store.transition(job.jobId, 'FAILED', 'system', { failureReason: decision.reason });
      return { kind: 'rejected', job: failed, reason: decision.reason };
    }

    await this.countRun();
    const repo = this.config.repositories[job.repositoryId]!;
    try {
      const outcome = await this.executor.execute({ job, repoPath: repo.path, timeoutMs: this.config.limits.timeoutMs });
      const done = await this.store.submitResult(job.jobId, {
        ...outcome,
        executor: outcome.executor ?? this.executor.name,
        jobId: job.jobId,
        completedAt: this.now().toISOString(),
      });
      return { kind: 'completed', job: done };
    } catch (e) {
      const reason = e instanceof Error ? e.message.slice(0, 500) : 'unknown error';
      const failed = await this.store.transition(job.jobId, 'FAILED', 'worker', { failureReason: reason }).catch(() => this.store.get(job.jobId));
      return { kind: 'failed', job: failed, reason };
    }
  }

  /** autoRun が true のときだけ繰り返す。停止・上限・停止要求で終了 */
  async watch(opts: { intervalMs: number; signal?: AbortSignal; onEvent?: (o: RunOutcome) => void }): Promise<void> {
    if (!this.config.autoRun) throw new Error('autoRun が OFF です(設定で明示的に有効化してください)');
    if (!this.config.unattendedApproved) throw new Error('unattendedApproved が false です(無人運転の契約条件と費用上限を人が確認するまで常時運転は開始しません)');
    while (!opts.signal?.aborted) {
      const o = await this.runOnce();
      opts.onEvent?.(o);
      if (o.kind === 'stopped') return;
      if (o.kind === 'idle') await new Promise((r) => setTimeout(r, opts.intervalMs));
    }
  }
}
