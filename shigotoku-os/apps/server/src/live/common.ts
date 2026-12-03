import { readFileSync } from 'node:fs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleDriveClient, MemoryDriveClient, ScopedStorage, createDriveAuth, type DriveClient, type WritableStorage } from '@shigotoku-os/storage';

const here = dirname(fileURLToPath(import.meta.url));
export const OS_ROOT = resolve(here, '../../../..');

export interface VerifyConfig {
  sharedDriveId: string;
  rootFolderId: string;
  folders: { chatgpt: string; cursor: string; shared: string; testResults: string };
  existingTestFileId: string;
  impersonateServiceAccount?: string;
  scopes: string[];
}

export function loadConfig(): VerifyConfig {
  const p = process.env.SHIGOTOKU_VERIFY_CONFIG ?? resolve(OS_ROOT, 'config/drive-verification.local.json');
  return JSON.parse(readFileSync(p, 'utf8')) as VerifyConfig;
}

/** 実 Drive クライアント(ADC + サービスアカウント impersonation。鍵ファイルなし。スコープは設定で明示) */
export function realDrive(cfg: VerifyConfig, opts: { maxAttempts?: number } = {}): GoogleDriveClient {
  if (process.env.SHIGOTOKU_LIVE_DRYRUN === '1') return dryRunDrive(cfg) as unknown as GoogleDriveClient; // スクリプト自体の動作確認用(実 Drive には触れない)
  return new GoogleDriveClient({
    auth: createDriveAuth({ scopes: cfg.scopes, impersonateServiceAccount: cfg.impersonateServiceAccount }),
    maxAttempts: opts.maxAttempts,
  });
}

export function scoped(drive: DriveClient, rootId: string): WritableStorage {
  return new ScopedStorage(drive, { rootId });
}

export type Status = 'PASS' | 'FAIL' | 'SKIP';
export interface StepResult {
  id: string;
  title: string;
  layer: string;
  status: Status;
  detail: string;
  fileIds: string[];
}

/** 試験項目の記録。成功・失敗・未実施を明確に区別する */
export class Recorder {
  readonly results: StepResult[] = [];
  readonly layer: string;
  constructor(layer: string) {
    this.layer = layer;
  }

  async step(id: string, title: string, fn: (note: (s: string) => void, file: (id: string) => void) => Promise<void>): Promise<boolean> {
    const notes: string[] = [];
    const files: string[] = [];
    try {
      await fn((s) => notes.push(s), (f) => files.push(f));
      this.results.push({ id, title, layer: this.layer, status: 'PASS', detail: notes.join(' / '), fileIds: files });
      console.log(`PASS ${id} ${title}`);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      this.results.push({ id, title, layer: this.layer, status: 'FAIL', detail: [...notes, msg].join(' / ').slice(0, 800), fileIds: files });
      console.log(`FAIL ${id} ${title} :: ${msg.slice(0, 200)}`);
      return false;
    }
  }

  skip(id: string, title: string, reason: string): void {
    this.results.push({ id, title, layer: this.layer, status: 'SKIP', detail: reason, fileIds: [] });
    console.log(`SKIP ${id} ${title} :: ${reason}`);
  }

  summary(): string {
    const n = (s: Status) => this.results.filter((r) => r.status === s).length;
    return `PASS ${n('PASS')} / FAIL ${n('FAIL')} / SKIP ${n('SKIP')}`;
  }

  markdown(title: string, extra = ''): string {
    const rows = this.results.map((r) => `| ${r.id} | ${r.title} | ${r.status} | ${r.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')} | ${r.fileIds.join(', ')} |`);
    return `# ${title}\n\n実行: ${new Date().toISOString()}\n層: ${this.layer}\n結果: ${this.summary()}\n\n| ID | 項目 | 結果 | 詳細 | ファイル ID |\n|---|---|---|---|---|\n${rows.join('\n')}\n${extra}\n`;
  }
}

export function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
}

export function saveLocal(name: string, text: string): string {
  const p = resolve(OS_ROOT, 'live-results', name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text, 'utf8');
  return p;
}

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

export async function expectCode(fn: () => Promise<unknown>, codes: string[]): Promise<string> {
  try {
    await fn();
  } catch (e) {
    const code = (e as { code?: string }).code ?? 'UNKNOWN';
    assert(codes.includes(code), `期待コード ${codes.join('|')} だが ${code}`);
    return code;
  }
  throw new Error(`拒否されるはずが成功した(期待: ${codes.join('|')})`);
}

let dry: MemoryDriveClient | undefined;
/** メモリ上の疑似 Drive(DRYRUN)。実 Drive の試験結果とは別物として扱う */
function dryRunDrive(cfg: VerifyConfig): MemoryDriveClient {
  const F = 'application/vnd.google-apps.folder';
  dry ??= new MemoryDriveClient([
    { id: cfg.rootFolderId, name: 'root', mimeType: F, parents: [cfg.sharedDriveId] },
    { id: cfg.sharedDriveId, name: 'drive', mimeType: F },
    { id: cfg.folders.chatgpt, name: '01_ChatGPT', mimeType: F, parents: [cfg.rootFolderId] },
    { id: cfg.folders.cursor, name: '02_Cursor', mimeType: F, parents: [cfg.rootFolderId] },
    { id: cfg.folders.shared, name: '03_Shared', mimeType: F, parents: [cfg.rootFolderId] },
    { id: cfg.folders.testResults, name: '04_TestResults', mimeType: F, parents: [cfg.rootFolderId] },
    { id: cfg.existingTestFileId, name: 'existing.txt', mimeType: 'text/plain', parents: [cfg.rootFolderId], content: 'Shigotoku Drive connection test: CREATE OK\nUPDATE OK' },
  ]);
  return dry;
}
