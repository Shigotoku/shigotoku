import { describe, expect, it } from 'vitest';
import { GoogleDriveClient, escapeQ } from './index.ts';

describe('escapeQ', () => {
  it("' と \\ をエスケープし、クエリ注入を防ぐ", () => {
    expect(escapeQ("a' or 'x'='x")).toBe("a\\' or \\'x\\'=\\'x");
    expect(escapeQ('a\\b')).toBe('a\\\\b');
  });
});

describe('GoogleDriveClient のエラー処理', () => {
  function fakeAuth(responses: Array<{ status: number; headers?: Record<string, string> } | { data: unknown }>) {
    let i = 0;
    return {
      getClient: async () => ({
        request: async () => {
          const r = responses[Math.min(i++, responses.length - 1)]!;
          if ('status' in r) throw Object.assign(new Error('x'), { response: { status: r.status, headers: r.headers } });
          return { data: r.data };
        },
      }),
    } as never;
  }

  it('404/403 は null(存在を漏らさない)', async () => {
    const c = new GoogleDriveClient({ auth: fakeAuth([{ status: 403 }]) });
    expect(await c.getFile('x')).toBeNull();
  });

  it('429 は Retry-After を待って再試行し成功する', async () => {
    const waits: number[] = [];
    const c = new GoogleDriveClient({
      auth: fakeAuth([{ status: 429, headers: { 'retry-after': '2' } }, { data: { id: 'x', name: 'n', mimeType: 'text/plain' } }]),
      sleep: async (ms) => void waits.push(ms),
    });
    expect((await c.getFile('x'))?.id).toBe('x');
    expect(waits).toEqual([2000]);
  });

  it('5xx が続くと RATE_LIMITED/UPSTREAM を retryable で返す', async () => {
    const c = new GoogleDriveClient({ auth: fakeAuth([{ status: 503 }]), maxAttempts: 2, sleep: async () => {} });
    await expect(c.getFile('x')).rejects.toMatchObject({ code: 'UPSTREAM', retryable: true });
  });
});
