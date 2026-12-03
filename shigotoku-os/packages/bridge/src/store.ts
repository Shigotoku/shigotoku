import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canTransition,
  JobRequestSchema,
  JobResultSchema,
  JobSchema,
  ReviewSchema,
  type Actor,
  type Job,
  type JobRequest,
  type JobResult,
  type JobStatus,
  type Review,
} from './schema.ts';

export class BridgeError extends Error {
  readonly code: 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN_TRANSITION' | 'TENANT_MISMATCH' | 'LIMIT_REACHED' | 'INVALID';
  constructor(code: BridgeError['code'], message: string) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
  }
}

/** 論理フォルダ。暫定版ではローカルの同期フォルダ(Drive for desktop 等)を指す。1 ジョブ = 1 JSON ファイル */
const DIR_OF: Record<JobStatus, string> = {
  QUEUED: 'inbox',
  RUNNING: 'running',
  REVIEW_REQUIRED: 'results',
  APPROVAL_REQUIRED: 'results',
  REVISION_REQUIRED: 'reviews',
  COMPLETED: 'approved',
  FAILED: 'archive',
  CANCELLED: 'archive',
};
const ALL_DIRS = [...new Set(Object.values(DIR_OF))];

export interface StoreOptions {
  root: string;
  /** すべての操作は、このテナントのジョブにのみ作用する(入力のテナントは信用しない) */
  tenantId: string;
  now?: () => Date;
}

/**
 * ファイルベースのジョブストア(Phase 0 暫定版)。
 * 取得の排他は rename の原子性に依存する(単一ワーカー前提。複数 PC 同時取得は正式版で Firestore リースへ)。
 */
export class FsJobStore {
  readonly root: string;
  readonly tenantId: string;
  private readonly now: () => Date;

  constructor(opts: StoreOptions) {
    this.root = opts.root;
    this.tenantId = opts.tenantId;
    this.now = opts.now ?? (() => new Date());
  }

  async init(): Promise<void> {
    for (const d of ALL_DIRS) await mkdir(join(this.root, d), { recursive: true });
  }

  private path(dir: string, jobId: string): string {
    return join(this.root, dir, `${jobId}.json`);
  }

  private stamp(): string {
    return this.now().toISOString();
  }

  /** 登録。同じ idempotencyKey の再送は既存ジョブを返す(重複作成しない) */
  async submit(input: JobRequest): Promise<{ job: Job; duplicate: boolean }> {
    const parsed = JobRequestSchema.safeParse(input);
    if (!parsed.success) throw new BridgeError('INVALID', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const req = parsed.data;
    if (req.tenantId !== this.tenantId) throw new BridgeError('TENANT_MISMATCH', 'テナントが一致しません');

    const existing = (await this.list()).find((j) => j.idempotencyKey === req.idempotencyKey);
    if (existing) return { job: existing, duplicate: true };

    const t = this.stamp();
    const job: Job = JobSchema.parse({
      jobId: req.jobId ?? `job-${randomUUID()}`,
      projectId: req.projectId,
      tenantId: req.tenantId,
      task: req.task,
      requirements: req.requirements,
      repositoryId: req.repositoryId,
      artifactIds: req.artifactIds,
      status: 'QUEUED',
      createdAt: t,
      updatedAt: t,
      attempt: 0,
      maxAttempts: req.maxAttempts,
      idempotencyKey: req.idempotencyKey,
      approvalRequired: req.approvalRequired,
      reviews: [],
      history: [{ at: t, from: null, to: 'QUEUED', actor: 'requester' }],
    });
    if (await this.find(job.jobId)) throw new BridgeError('CONFLICT', '同じ jobId が既に存在します');
    await writeFile(this.path('inbox', job.jobId), JSON.stringify(job, null, 2), { flag: 'wx' });
    return { job, duplicate: false };
  }

  async list(status?: JobStatus): Promise<Job[]> {
    const jobs: Job[] = [];
    for (const d of ALL_DIRS) {
      let names: string[] = [];
      try {
        names = await readdir(join(this.root, d));
      } catch {
        continue;
      }
      for (const n of names.filter((x) => x.endsWith('.json'))) {
        const job = await this.readFile(join(this.root, d, n));
        if (job && job.tenantId === this.tenantId && (!status || job.status === status)) jobs.push(job);
      }
    }
    return jobs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async get(jobId: string): Promise<Job> {
    const found = await this.find(jobId);
    if (!found) throw new BridgeError('NOT_FOUND', `ジョブが見つかりません: ${jobId}`);
    return found;
  }

  private async find(jobId: string): Promise<Job | null> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(jobId)) return null;
    for (const d of ALL_DIRS) {
      const job = await this.readFile(this.path(d, jobId));
      if (job && job.tenantId === this.tenantId) return job;
    }
    return null;
  }

  private async readFile(p: string): Promise<Job | null> {
    try {
      const parsed = JobSchema.safeParse(JSON.parse(await readFile(p, 'utf8')));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /** 状態遷移の唯一の入口。遷移表と actor を検証し、フォルダを移動してから内容を書き換える */
  async transition(
    jobId: string,
    to: JobStatus,
    actor: Actor,
    patch: Partial<Pick<Job, 'result' | 'attempt' | 'failureReason' | 'reviews'>> & { note?: string } = {},
  ): Promise<Job> {
    const job = await this.get(jobId);
    if (!canTransition(job.status, to, actor)) {
      throw new BridgeError('FORBIDDEN_TRANSITION', `${actor} は ${job.status} → ${to} を実行できません`);
    }
    const t = this.stamp();
    const { note, ...rest } = patch;
    const next: Job = JobSchema.parse({
      ...job,
      ...rest,
      status: to,
      updatedAt: t,
      history: [...job.history, { at: t, from: job.status, to, actor, ...(note ? { note } : {}) }],
    });
    const from = this.path(DIR_OF[job.status], jobId);
    const dest = this.path(DIR_OF[to], jobId);
    if (from !== dest) {
      try {
        await rename(from, dest); // 原子的。先に別の取得者が動かしていれば ENOENT
      } catch {
        throw new BridgeError('CONFLICT', '他の処理が先にジョブを更新しました');
      }
    }
    await writeFile(dest, JSON.stringify(next, null, 2));
    return next;
  }

  /** ワーカーが次の QUEUED を 1 件取得する。attempt を加算。上限超過は FAILED にして次へ */
  async claimNext(): Promise<Job | null> {
    for (const job of await this.list('QUEUED')) {
      if (job.attempt >= job.maxAttempts) {
        await this.transition(job.jobId, 'RUNNING', 'worker').then(() =>
          this.transition(job.jobId, 'FAILED', 'system', { failureReason: '自動実行の上限回数に達しました' }),
        ).catch(() => undefined);
        continue;
      }
      // 排他の取得: 先に rename(原子的)で inbox → running へ動かせた 1 者だけが勝つ。
      // 勝者の確定後に内容を読み書きする(読んでから動かすと、同時取得で二重実行になる)
      const inbox = this.path('inbox', job.jobId);
      const running = this.path('running', job.jobId);
      try {
        // rename だけでは Windows で同時取得が両方成功する事象を実測したため、排他作成(wx)のロックファイルを併用する。
        // ロックは「ジョブ ID + 試行回数」単位なので、修正依頼での再取得は妨げない
        await mkdir(join(this.root, 'locks'), { recursive: true });
        await writeFile(join(this.root, 'locks', `${job.jobId}-a${job.attempt + 1}.lock`), '', { flag: 'wx' });
        await rename(inbox, running);
      } catch {
        continue; // 他のワーカーが先に取得した
      }
      const claimed = await this.readFile(running);
      if (!claimed || claimed.status !== 'QUEUED' || !canTransition('QUEUED', 'RUNNING', 'worker')) continue;
      const t = this.stamp();
      const next: Job = JobSchema.parse({
        ...claimed,
        status: 'RUNNING',
        attempt: claimed.attempt + 1,
        updatedAt: t,
        history: [...claimed.history, { at: t, from: 'QUEUED', to: 'RUNNING', actor: 'worker' }],
      });
      await writeFile(running, JSON.stringify(next, null, 2));
      return next;
    }
    return null;
  }

  async submitResult(jobId: string, result: unknown): Promise<Job> {
    const parsed = JobResultSchema.safeParse(result);
    if (!parsed.success) throw new BridgeError('INVALID', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    if (parsed.data.jobId !== jobId) throw new BridgeError('INVALID', 'jobId が一致しません');
    return this.transition(jobId, 'REVIEW_REQUIRED', 'worker', { result: parsed.data });
  }

  /** レビュー提出。revise なら REVISION_REQUIRED、ok なら承認要否に応じて APPROVAL_REQUIRED(承認は人間のみ) */
  async submitReview(jobId: string, input: { reviewer: string; verdict: 'ok' | 'revise'; comments: string }): Promise<Job> {
    const job = await this.get(jobId);
    const review: Review = ReviewSchema.parse({ ...input, createdAt: this.stamp() });
    const reviews = [...job.reviews, review];
    if (input.verdict === 'revise') return this.transition(jobId, 'REVISION_REQUIRED', 'reviewer', { reviews });
    return this.transition(jobId, 'APPROVAL_REQUIRED', 'reviewer', { reviews });
  }

  /** 修正依頼の再登録(REVISION_REQUIRED → QUEUED)。上限到達なら FAILED */
  async requeueRevision(jobId: string, actor: Actor = 'requester'): Promise<Job> {
    const job = await this.get(jobId);
    if (job.attempt >= job.maxAttempts) {
      return this.transition(jobId, 'FAILED', 'system', { failureReason: '自動修正の上限回数に達しました' });
    }
    return this.transition(jobId, 'QUEUED', actor);
  }

  async approve(jobId: string): Promise<Job> {
    return this.transition(jobId, 'COMPLETED', 'human');
  }

  async cancel(jobId: string, actor: Actor = 'human'): Promise<Job> {
    return this.transition(jobId, 'CANCELLED', actor);
  }

  /** 異常終了で残った RUNNING を QUEUED に戻す(リース切れ相当)。上限超過は FAILED */
  async recoverStale(olderThanMs: number): Promise<string[]> {
    const recovered: string[] = [];
    for (const job of await this.list('RUNNING')) {
      if (this.now().getTime() - Date.parse(job.updatedAt) < olderThanMs) continue;
      if (job.attempt >= job.maxAttempts) {
        await this.transition(job.jobId, 'FAILED', 'system', { failureReason: '異常終了のまま上限に達しました' });
      } else {
        await this.transition(job.jobId, 'QUEUED', 'system', { note: 'stale recovery' });
      }
      recovered.push(job.jobId);
    }
    return recovered;
  }
}

export type { JobResult };
