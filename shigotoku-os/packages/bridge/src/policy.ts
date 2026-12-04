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
  /** AI 実行エンジン(アダプター)。mock / cursor-cli / grok-cli。CLI を追加するときはアダプターを足す */
  executor: z.enum(['mock', 'cursor-cli', 'grok-cli']).default('mock'),
  /** 汎用設定。未指定なら旧 cursor* 設定(後方互換)、さらに無ければアダプターの既定値 */
  executorCommand: z.string().optional(),
  /** CLI の固定引数。依頼側からは指定できない */
  executorArgs: z.array(z.string()).optional(),
  /** 作業ブランチの分岐元(ジョブごとにこの時点のコミットを固定する) */
  baseBranch: z.string().regex(/^[A-Za-z0-9._\/-]+$/).optional(),
  /** 'verification' = 隔離された検証環境(auto-approve 系の引数を許す唯一の条件。remote を持つリポジトリでは実行時にも拒否) */
  isolation: z.enum(['none', 'verification']).default('none'),
  /** CLI に追加で渡す環境変数名(既定は資格情報を渡さない許可リスト方式) */
  passEnv: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).default([]),
  /** 無人の常時運転(watch)を許すか。契約条件と費用上限を人が確認するまで false のまま */
  unattendedApproved: z.boolean().default(false),
  /** @deprecated executorCommand を使う(後方互換のため読み取りのみ) */
  cursorCommand: z.string().optional(),
  /** @deprecated executorArgs を使う(後方互換) */
  cursorArgs: z.array(z.string()).optional(),
  /** @deprecated baseBranch を使う(後方互換) */
  cursorBaseBranch: z.string().regex(/^[A-Za-z0-9._\/-]+$/).optional(),
  limits: z
    .strictObject({
      timeoutMs: z.number().int().min(1_000).max(60 * 60_000).default(15 * 60_000),
      maxRunsPerDay: z.number().int().min(1).max(500).default(20),
    })
    .default({ timeoutMs: 15 * 60_000, maxRunsPerDay: 20 }),
});
export type BridgeConfig = z.output<typeof BridgeConfigSchema>;

export function resolveExecutorSettings(c: BridgeConfig) {
  return {
    command: c.executorCommand ?? c.cursorCommand,
    args: c.executorArgs ?? c.cursorArgs ?? [],
    baseBranch: c.baseBranch ?? c.cursorBaseBranch ?? 'main',
  };
}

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
