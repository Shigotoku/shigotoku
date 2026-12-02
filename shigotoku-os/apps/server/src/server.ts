import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ReadOnlyStorage } from '@shigotoku-os/storage';
import { authenticate, RateLimiter } from './auth.ts';
import type { Config } from './config.ts';
import { createMcpServer } from './tools.ts';

const MAX_BODY_BYTES = 1_000_000;

export interface AppDeps {
  config: Pick<Config, 'tokenHashes' | 'allowedOrigins' | 'rateLimitPerMinute'>;
  storage: ReadOnlyStorage;
  /** 構造化監査ログ。本文・トークン・検索語は渡さない */
  audit?: (entry: Record<string, unknown>) => void;
}

export function createApp(deps: AppDeps): Server {
  const audit = deps.audit ?? ((e) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...e })));
  const limiter = new RateLimiter(deps.config.rateLimitPerMinute);

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/healthz') return json(res, 200, { status: 'ok' });
      if (url.pathname !== '/mcp') return json(res, 404, { error: 'not_found' });

      // DNS リバインディング対策: ブラウザ由来(Origin あり)は許可リストのみ
      const origin = req.headers.origin;
      if (origin && !deps.config.allowedOrigins.includes(origin)) {
        audit({ event: 'rejected', reason: 'origin' });
        return json(res, 403, { error: 'forbidden_origin' });
      }

      const subject = authenticate(req.headers.authorization, deps.config.tokenHashes);
      if (!subject) {
        audit({ event: 'rejected', reason: 'unauthorized' });
        res.setHeader('WWW-Authenticate', 'Bearer');
        return json(res, 401, { error: 'unauthorized' });
      }

      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return json(res, 405, { error: 'method_not_allowed' });
      }

      if (!limiter.allow(subject)) {
        audit({ event: 'rejected', reason: 'rate_limited', subject });
        res.setHeader('Retry-After', '60');
        return json(res, 429, { error: 'rate_limited' });
      }

      const body = await readJson(req);

      // ステートレス: リクエストごとにサーバーとトランスポートを作る(認証主体を束縛)
      const mcp = createMcpServer({ storage: deps.storage, subject, audit });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      audit({ event: 'error', message: e instanceof BodyError ? e.message : 'internal' });
      if (!res.headersSent) json(res, e instanceof BodyError ? e.status : 500, { error: e instanceof BodyError ? e.message : 'internal_error' });
    }
  });
}

class BodyError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new BodyError('payload_too_large', 413);
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BodyError('invalid_json', 400);
  }
}

function json(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}
