import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Bearer トークンを検証し、一致したラベル(主体)を返す。不一致は null。
 * サーバーにはハッシュだけを持たせ、比較は定数時間で行う。
 */
export function authenticate(
  authorizationHeader: string | undefined,
  tokenHashes: Map<string, string>,
): string | null {
  if (!authorizationHeader) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!m) return null;
  const given = createHash('sha256').update(m[1]!).digest();
  let matched: string | null = null;
  for (const [label, hex] of tokenHashes) {
    const expected = Buffer.from(hex, 'hex');
    // 全件を必ず比較(早期 return でタイミング差を作らない)
    if (expected.length === given.length && timingSafeEqual(expected, given) && matched === null) {
      matched = label;
    }
  }
  return matched;
}

/** 主体ごとの 1 分あたり呼び出し回数制限(インスタンス内。v0 の暴走防止) */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly now: () => number;

  constructor(limit: number, now: () => number = Date.now) {
    this.limit = limit;
    this.now = now;
  }

  allow(subject: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(subject) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= this.limit) {
      this.hits.set(subject, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(subject, recent);
    return true;
  }
}
