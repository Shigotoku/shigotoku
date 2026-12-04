import { z } from 'zod';

export const MAX_ATTEMPTS_HARD_LIMIT = 3;

export const JOB_STATUSES = [
  'QUEUED',
  'RUNNING',
  'REVIEW_REQUIRED',
  'REVISION_REQUIRED',
  'APPROVAL_REQUIRED',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** 識別子は英数・ハイフン・アンダースコア・ドットのみ。パス区切りやシェル文字を構造的に排除する */
const ident = z.string().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, '使えない文字が含まれています');

/**
 * 作業依頼。ローカルパス・シェルコマンドを指定するフィールドは存在しない。
 * repositoryId は人間が事前登録した許可リストの ID でのみ解決される。
 */
export const JobRequestSchema = z.strictObject({
  jobId: ident.optional(),
  projectId: ident,
  tenantId: ident,
  task: z.string().min(1).max(20_000),
  requirements: z.array(z.string().max(2_000)).max(50).default([]),
  repositoryId: ident,
  artifactIds: z.array(ident).max(50).default([]),
  maxAttempts: z.number().int().min(1).max(MAX_ATTEMPTS_HARD_LIMIT).default(MAX_ATTEMPTS_HARD_LIMIT),
  idempotencyKey: ident,
  approvalRequired: z.boolean().default(true),
});
export type JobRequest = z.input<typeof JobRequestSchema>;

export const JobResultSchema = z.strictObject({
  jobId: ident,
  summary: z.string().max(20_000),
  changedFiles: z.array(z.string().max(500)).max(500).default([]),
  gitCommit: z.string().max(100).optional(),
  /** ジョブごとに固定した基点コミット(修正依頼でも同じ) */
  baseCommit: z.string().max(100).optional(),
  /** 実行した CLI アダプター名(cursor-cli / grok-cli / mock)。実 CLI ごとの試験結果を区別するため */
  executor: z.string().max(50).optional(),
  testResults: z.string().max(20_000).optional(),
  knownIssues: z.array(z.string().max(2_000)).max(100).default([]),
  artifactIds: z.array(ident).max(50).default([]),
  nextActions: z.array(z.string().max(2_000)).max(50).default([]),
  completedAt: z.iso.datetime(),
});
export type JobResult = z.output<typeof JobResultSchema>;

export const ReviewSchema = z.strictObject({
  reviewer: z.string().min(1).max(100),
  verdict: z.enum(['ok', 'revise']),
  comments: z.string().max(20_000),
  createdAt: z.iso.datetime(),
});
export type Review = z.output<typeof ReviewSchema>;

export const JobSchema = z.strictObject({
  jobId: ident,
  projectId: ident,
  tenantId: ident,
  task: z.string(),
  requirements: z.array(z.string()),
  repositoryId: ident,
  artifactIds: z.array(ident),
  status: z.enum(JOB_STATUSES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  attempt: z.number().int().min(0),
  maxAttempts: z.number().int().min(1).max(MAX_ATTEMPTS_HARD_LIMIT),
  idempotencyKey: ident,
  approvalRequired: z.boolean(),
  result: JobResultSchema.optional(),
  reviews: z.array(ReviewSchema).default([]),
  history: z
    .array(z.strictObject({ at: z.iso.datetime(), from: z.enum(JOB_STATUSES).nullable(), to: z.enum(JOB_STATUSES), actor: z.string(), note: z.string().optional() }))
    .default([]),
  failureReason: z.string().optional(),
});
export type Job = z.output<typeof JobSchema>;

export type Actor = 'requester' | 'worker' | 'reviewer' | 'human' | 'system';

/** 状態遷移表。APPROVAL_REQUIRED からの完了は human のみ(AI による承認代行を禁止) */
const TRANSITIONS: Record<JobStatus, Partial<Record<JobStatus, Actor[]>>> = {
  QUEUED: { RUNNING: ['worker'], CANCELLED: ['requester', 'human', 'system'] },
  RUNNING: {
    REVIEW_REQUIRED: ['worker'],
    FAILED: ['worker', 'system'],
    QUEUED: ['system'], // リース切れの差し戻し
    CANCELLED: ['human', 'system'],
  },
  REVIEW_REQUIRED: {
    REVISION_REQUIRED: ['reviewer', 'human'],
    APPROVAL_REQUIRED: ['reviewer', 'human'],
    COMPLETED: ['human'],
    CANCELLED: ['human', 'requester'],
  },
  REVISION_REQUIRED: { QUEUED: ['requester', 'human', 'system'], FAILED: ['system'], CANCELLED: ['human', 'requester'] },
  APPROVAL_REQUIRED: { COMPLETED: ['human'], REVISION_REQUIRED: ['human'], CANCELLED: ['human'] },
  COMPLETED: {},
  FAILED: { QUEUED: ['human'] },
  CANCELLED: {},
};

export function canTransition(from: JobStatus, to: JobStatus, actor: Actor): boolean {
  return TRANSITIONS[from][to]?.includes(actor) ?? false;
}
