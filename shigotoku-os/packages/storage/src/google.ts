import { GoogleAuth } from 'google-auth-library';

/** getClient().request() を持つ認証(GoogleAuth / Impersonated のラッパーなど) */
export interface AuthLike {
  getClient(): Promise<{ request<T = unknown>(opts: Record<string, unknown>): Promise<{ data: T }> }>;
}
import { StorageError, type DriveClient, type RawFile } from './types.ts';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const FIELDS = 'id,name,mimeType,parents,modifiedTime,headRevisionId,version,webViewLink,trashed';

export interface GoogleDriveClientOptions {
  /** 既定は Application Default Credentials(Cloud Run のアタッチ ID)。鍵ファイルは使わない */
  auth?: AuthLike;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** 最小権限(drive.readonly)の Drive v3 クライアント。429/5xx は Retry-After を尊重して再試行 */
export class GoogleDriveClient implements DriveClient {
  private readonly auth: AuthLike;
  private readonly maxAttempts: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: GoogleDriveClientOptions = {}) {
    this.auth =
      opts.auth ?? new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
    this.maxAttempts = opts.maxAttempts ?? 4;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async getFile(id: string): Promise<RawFile | null> {
    try {
      const res = await this.request<DriveFile>(`${DRIVE}/files/${encodeURIComponent(id)}`, {
        fields: FIELDS,
        supportsAllDrives: 'true',
      });
      return toRaw(res);
    } catch (e) {
      // 権限なしも存在しないも NOT_FOUND に揃える(存在を漏らさない)
      if (e instanceof StorageError && e.code === 'NOT_FOUND') return null;
      throw e;
    }
  }

  async listChildren(
    parentIds: string[],
    opts: { text?: string; foldersOnly?: boolean; pageSize?: number },
  ): Promise<RawFile[]> {
    const parents = parentIds.map((p) => `'${escapeQ(p)}' in parents`).join(' or ');
    const clauses = [`(${parents})`, 'trashed = false'];
    if (opts.foldersOnly) clauses.push("mimeType = 'application/vnd.google-apps.folder'");
    if (opts.text) clauses.push(`fullText contains '${escapeQ(opts.text)}'`);
    const out: RawFile[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = await this.request<{ files?: DriveFile[]; nextPageToken?: string }>(`${DRIVE}/files`, {
        q: clauses.join(' and '),
        fields: `nextPageToken,files(${FIELDS})`,
        pageSize: String(opts.pageSize ?? 50),
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        corpora: 'allDrives',
        ...(pageToken ? { pageToken } : {}),
      });
      out.push(...(res.files ?? []).map(toRaw));
      pageToken = res.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  }

  async exportText(id: string, mimeType: string): Promise<string> {
    return this.requestText(`${DRIVE}/files/${encodeURIComponent(id)}/export`, { mimeType });
  }

  async downloadText(id: string): Promise<string> {
    return this.requestText(`${DRIVE}/files/${encodeURIComponent(id)}`, {
      alt: 'media',
      supportsAllDrives: 'true',
    });
  }

  /**
   * 新規テキストファイルの作成(multipart upload)。【実 Drive では未検証】
   * 非冪等のため自動再試行しない(重複防止は呼び出し側の操作記録 + Idempotency-Key)。
   * 書込には drive.file 等の書込スコープを持つ認証(options.auth)が必要。
   */
  async createTextFile(parentId: string, name: string, mimeType: string, content: string): Promise<RawFile> {
    const boundary = `sgk_${Math.random().toString(36).slice(2)}`;
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, mimeType, parents: [parentId] }) +
      `\r\n--${boundary}\r\nContent-Type: ${mimeType}; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
    try {
      const client = await this.auth.getClient();
      const res = await client.request<DriveFile>({
        url: 'https://www.googleapis.com/upload/drive/v3/files',
        method: 'POST',
        params: { uploadType: 'multipart', supportsAllDrives: 'true', fields: FIELDS },
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      });
      return toRaw(res.data);
    } catch (e) {
      throw mapError(e);
    }
  }

  /** 本文の置き換え(media upload)。【実 Drive では未検証】非冪等として自動再試行しない */
  async updateTextFile(id: string, content: string): Promise<RawFile> {
    try {
      const client = await this.auth.getClient();
      const res = await client.request<DriveFile>({
        url: `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}`,
        method: 'PATCH',
        params: { uploadType: 'media', supportsAllDrives: 'true', fields: FIELDS },
        headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
        body: content,
      });
      return toRaw(res.data);
    } catch (e) {
      throw mapError(e);
    }
  }

  private async request<T>(url: string, params: Record<string, string>): Promise<T> {
    return this.withRetry(async () => {
      const client = await this.auth.getClient();
      const res = await client.request<T>({ url, params, method: 'GET' });
      return res.data;
    });
  }

  private async requestText(url: string, params: Record<string, string>): Promise<string> {
    return this.withRetry(async () => {
      const client = await this.auth.getClient();
      const res = await client.request<string>({ url, params, method: 'GET', responseType: 'text' });
      return typeof res.data === 'string' ? res.data : String(res.data);
    });
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: StorageError | undefined;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const mapped = mapError(e);
        if (!mapped.retryable) throw mapped;
        lastErr = mapped;
        if (attempt === this.maxAttempts) break;
        const retryAfter = retryAfterMs(e);
        const backoff = Math.min(8000, 500 * 2 ** (attempt - 1));
        await this.sleep(retryAfter ?? backoff + Math.floor(Math.random() * 250));
      }
    }
    throw lastErr ?? new StorageError('UPSTREAM', 'Drive request failed', true);
  }
}

interface DriveFile {
  id?: string;
  name?: string;
  mimeType?: string;
  parents?: string[];
  modifiedTime?: string;
  headRevisionId?: string;
  version?: string;
  webViewLink?: string;
  trashed?: boolean;
}

function toRaw(f: DriveFile): RawFile {
  return {
    id: f.id ?? '',
    name: f.name ?? '',
    mimeType: f.mimeType ?? 'application/octet-stream',
    parents: f.parents,
    modifiedTime: f.modifiedTime,
    version: f.headRevisionId ?? f.version,
    webViewLink: f.webViewLink,
    trashed: f.trashed,
  };
}

/** Drive クエリ文字列のエスケープ(\ と ') */
export function escapeQ(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function statusOf(e: unknown): number | undefined {
  const anyE = e as { status?: number; response?: { status?: number }; code?: number | string };
  return anyE.response?.status ?? anyE.status ?? (typeof anyE.code === 'number' ? anyE.code : undefined);
}

function retryAfterMs(e: unknown): number | undefined {
  const h = (e as { response?: { headers?: Record<string, string> } }).response?.headers;
  const v = h?.['retry-after'];
  if (!v) return undefined;
  const sec = Number(v);
  return Number.isFinite(sec) ? Math.min(30_000, sec * 1000) : undefined;
}

function mapError(e: unknown): StorageError {
  if (e instanceof StorageError) return e;
  const s = statusOf(e);
  if (s === 401) return new StorageError('UNAUTHENTICATED', 'Drive credentials rejected or expired');
  if (s === 404 || s === 403) return new StorageError('NOT_FOUND', 'not found');
  if (s === 400 || s === 415) return new StorageError('UNSUPPORTED', 'unsupported operation');
  if (s === 429) return new StorageError('RATE_LIMITED', 'Drive API rate limited', true);
  if (s !== undefined && s >= 500) return new StorageError('UPSTREAM', 'Drive API error', true);
  return new StorageError('UPSTREAM', 'Drive request failed', true);
}
