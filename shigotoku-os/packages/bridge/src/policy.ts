import { z } from 'zod';
import type { Job } from './schema.ts';

export const RepositoryConfigSchema = z.strictObject({
  /** 人間が事前登録したローカルのクローン。ジョブからは指定できない */
  path: z.string().min(1),
});

export const BridgeConfigSchema = z.strictObject({
  tenantId: z.string().min(1),
  /** 論理フォルダ(inbox/ running/ ...)を置く場所。試験専用フォルダを指す */
  bridgeRoot: z.string().min(1),
  repositories: z.record(z.string(), RepositoryConfigSchema).default({}),
  /** 初期は OFF。bridge watch には true が必要 */
  autoRun: z.boolean().default(false),
  executor: z.enum(['mock', 'cursor-cli']).default('mock'),
  cursorCommand: z.string().default('cursor-agent'),
  /** CLI の固定引数(例: grok なら ['--always-approve'])。依頼側からは指定できない */
  cursorArgs: z.array(z.string()).default([]),
  /** 作業ブランチの分岐元 */
  cursorBaseBranch: z.string().regex(/^[A-Za-z0-9._\/-]+$/).default('main'),
  limits: z
    .strictObject({
      timeoutMs: z.number().int().min(1_000).max(60 * 60_000).default(15 * 60_000),
      maxRunsPerDay: z.number().int().min(1).max(500).default(20),
    })
    .default({ timeoutMs: 15 * 60_000, maxRunsPerDay: 20 }),
});
export type BridgeConfig = z.output<typeof BridgeConfigSchema>;

export const WORK_BRANCH_PREFIX = 'bridge/';

/**
 * 依頼本文に含まれる禁止操作の検出(多層防御の 1 層目。これだけに頼らない)。
 * 本番デプロイ・IAM/DNS/課金変更・main への push・無断削除・外部送信は自動実行の対象外。
 */
const FORBIDDEN: Array<[RegExp, string]> = [
  [/\b(firebase|gcloud)\b[^\n]*\b(deploy|iam|dns|billing|projects?\s+(delete|create)|run\s+services?\s+(delete|update))\b/i, '本番デプロイ・IAM・DNS・課金の変更'],
  [/git\s+push[^\n]*\b(main|master)\b/i, 'main への push'],
  [/git\s+push\s+(-f|--force)/i, 'force push'],
  [/\brm\s+-rf?\b|\bdel\s+\/s\b|Remove-Item\s+[^\n]*-Recurse/i, '再帰的な削除'],
  [/\b(curl|wget|Invoke-WebRequest|scp|rsync)\b[^\n]*(https?:|@)/i, '外部への送信'],
  [/\b(sudo|chmod\s+777)\b/i, '権限昇格'],
];

export type PolicyDecision = { ok: true } | { ok: false; reason: string };

export function checkJobPolicy(job: Job, config: BridgeConfig): PolicyDecision {
  if (job.tenantId !== config.tenantId) return { ok: false, reason: 'テナントが一致しません' };
  if (!Object.hasOwn(config.repositories, job.repositoryId)) {
    return { ok: false, reason: `許可されていないリポジトリです: ${job.repositoryId}` };
  }
  const text = [job.task, ...job.requirements].join('\n');
  for (const [re, label] of FORBIDDEN) {
    if (re.test(text)) return { ok: false, reason: `禁止された操作が含まれています(${label})` };
  }
  return { ok: true };
}

export function workBranchName(jobId: string, attempt: number): string {
  return `${WORK_BRANCH_PREFIX}${jobId}-a${attempt}`;
}
