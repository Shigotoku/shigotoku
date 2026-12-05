import {
  StorageError,
  type DriveClient,
  type ItemMeta,
  type RawFile,
  type ReadOnlyStorage,
  type ReadResult,
  type WritableStorage,
} from './types.ts';

const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';
const GDOC = 'application/vnd.google-apps.document';
const GSHEET = 'application/vnd.google-apps.spreadsheet';

const MAX_TEXT_CHARS = 2_000_000;
const SEARCH_PARENT_CHUNK = 20;

export interface ScopedOptions {
  /** 範囲の根(この ID 配下だけを読める) */
  rootId: string;
  /** 配下フォルダ一覧のキャッシュ秒数(検索用)。権限判定(read)には使わない */
  folderCacheTtlMs?: number;
  /** 祖先をたどる最大の深さ */
  maxDepth?: number;
  /** 検索で走査するフォルダ数の上限 */
  maxFolders?: number;
  now?: () => number;
  /**
   * ルートの外にある、個別に許可されたファイル(Drive のユーザー OAuth で、利用者が Picker で選んで登録したもの)。
   * 読取・検索の対象になるが、**読み取り専用**(更新は拒否)。フォルダは許可しない。
   */
  extraFileIds?: readonly string[];
}

/**
 * 1 つのルート(フォルダ)配下に範囲を固定した読み取り専用ストレージ。
 * - 呼び出し側から渡る ID を信用しない。read は毎回「ルート配下か」を祖先をたどって検証する。
 * - ショートカットは辿らない(リンク先が範囲外の可能性があるため)。
 * - 範囲外・存在しない・権限なしは、区別せず NOT_FOUND として返す(存在の有無を漏らさない)。
 */
export class ScopedReadOnlyStorage implements ReadOnlyStorage {
  protected readonly client: DriveClient;
  protected readonly rootId: string;
  private readonly ttl: number;
  private readonly maxDepth: number;
  private readonly maxFolders: number;
  private readonly now: () => number;
  private folderCache: { ids: string[]; at: number } | null = null;
  private hidden: ReadonlySet<string> = new Set();
  protected readonly extraIds: ReadonlySet<string>;
  private static readonly MAX_EXTRA_SEARCH = 100;

  constructor(client: DriveClient, opts: ScopedOptions) {
    if (!opts.rootId) throw new Error('rootId is required');
    this.client = client;
    this.rootId = opts.rootId;
    this.ttl = opts.folderCacheTtlMs ?? 300_000;
    this.maxDepth = opts.maxDepth ?? 20;
    this.maxFolders = opts.maxFolders ?? 500;
    this.now = opts.now ?? Date.now;
    this.extraIds = new Set(opts.extraFileIds ?? []);
  }

  /**
   * 指定フォルダ配下を『存在しない』ものとして扱う複製を返す(領域ごとの閲覧制限用)。
   * 検索から除外し、read / stat / create / update も NOT_FOUND になる。元のインスタンスは変えない。
   */
  withHidden(folderIds: readonly string[]): this {
    const c = Object.create(this) as this;
    c.hidden = new Set([...this.hidden, ...folderIds]);
    c.folderCache = null;
    return c;
  }

  async search(query: string, limit: number): Promise<ItemMeta[]> {
    const folderIds = await this.listScopeFolders();
    const found = new Map<string, RawFile>();
    for (let i = 0; i < folderIds.length; i += SEARCH_PARENT_CHUNK) {
      const chunk = folderIds.slice(i, i + SEARCH_PARENT_CHUNK);
      const files = await this.client.listChildren(chunk, { text: query, pageSize: 50 });
      for (const f of files) {
        if (f.trashed || f.mimeType === FOLDER || f.mimeType === SHORTCUT) continue;
        found.set(f.id, f);
      }
    }
    // 個別に許可されたファイル(名前に検索語を含むもの)。件数に上限を設け、フォルダ・ごみ箱・ショートカットは除く
    const q = query.trim().toLowerCase();
    if (q) {
      for (const id of [...this.extraIds].slice(0, ScopedReadOnlyStorage.MAX_EXTRA_SEARCH)) {
        if (found.has(id) || this.hidden.has(id)) continue;
        const f = await this.client.getFile(id);
        if (!f || f.trashed || f.mimeType === FOLDER || f.mimeType === SHORTCUT) continue;
        if (f.name.toLowerCase().includes(q)) found.set(f.id, f);
      }
    }
    return [...found.values()]
      .sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''))
      .slice(0, limit)
      .map(toMeta);
  }

  async read(id: string, offset: number, maxChars: number): Promise<ReadResult> {
    const file = await this.client.getFile(id);
    if (!file || file.trashed) throw notFound();
    if (!(await this.isInScope(file))) throw notFound();

    const meta = toMeta(file);
    if (file.mimeType === FOLDER) return unsupported(meta, offset, 'フォルダは読み取れません(search_documents で配下を検索してください)');
    if (file.mimeType === SHORTCUT) return unsupported(meta, offset, 'ショートカットは辿りません');

    let text: string;
    if (file.mimeType === GDOC) {
      try {
        text = await this.client.exportText(id, 'text/markdown');
      } catch (e) {
        if (e instanceof StorageError && e.code === 'UNSUPPORTED') {
          text = await this.client.exportText(id, 'text/plain');
        } else throw e;
      }
    } else if (file.mimeType === GSHEET) {
      text = await this.client.exportText(id, 'text/csv');
    } else if (isTextMime(file.mimeType)) {
      text = await this.client.downloadText(id);
    } else {
      return unsupported(meta, offset, `この形式(${file.mimeType})はメタデータのみ返します。原本 URL を開いてください`);
    }

    if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS);
    const slice = text.slice(offset, offset + maxChars);
    const end = offset + slice.length;
    return {
      meta,
      text: slice,
      offset,
      returnedChars: slice.length,
      totalChars: text.length,
      nextOffset: end < text.length ? end : undefined,
    };
  }

  /** file がルート配下にあるか(祖先をたどって確認)。毎回検証し、結果を長期キャッシュしない */
  protected async isInScope(file: RawFile): Promise<boolean> {
    if (file.id === this.rootId || this.hidden.has(file.id)) return false; // ルート自身・非表示は対象外
    if (this.extraIds.has(file.id)) return file.mimeType !== FOLDER; // 個別に許可されたファイル(フォルダは対象外)
    let inRoot = false;
    const visited = new Set<string>([file.id]);
    let frontier: string[] = file.parents ?? [];
    for (let depth = 0; depth < this.maxDepth && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const pid of frontier) {
        if (this.hidden.has(pid)) return false; // どの経路にも非表示の祖先があれば拒否
        if (pid === this.rootId) {
          inRoot = true;
          continue;
        }
        if (visited.has(pid)) continue;
        visited.add(pid);
        const parent = await this.client.getFile(pid);
        if (parent?.parents) next.push(...parent.parents);
      }
      frontier = next;
    }
    return inRoot;
  }

  private async listScopeFolders(): Promise<string[]> {
    const t = this.now();
    if (this.folderCache && t - this.folderCache.at < this.ttl) return this.folderCache.ids;
    const ids = [this.rootId];
    let frontier = [this.rootId];
    const seen = new Set(ids);
    while (frontier.length > 0 && ids.length < this.maxFolders) {
      const children: RawFile[] = [];
      for (let i = 0; i < frontier.length; i += SEARCH_PARENT_CHUNK) {
        const chunk = frontier.slice(i, i + SEARCH_PARENT_CHUNK);
        children.push(...(await this.client.listChildren(chunk, { foldersOnly: true, pageSize: 100 })));
      }
      frontier = [];
      for (const f of children) {
        if (f.mimeType !== FOLDER || f.trashed || seen.has(f.id) || this.hidden.has(f.id)) continue;
        seen.add(f.id);
        ids.push(f.id);
        frontier.push(f.id);
        if (ids.length >= this.maxFolders) break;
      }
    }
    this.folderCache = { ids, at: t };
    return ids;
  }
}

const ALLOWED_WRITE_MIME = new Set(['text/markdown', 'text/plain', 'application/json', 'text/csv']);
const MAX_WRITE_CHARS = 1_000_000;

/** 保存名の検証。パス区切り・制御文字・予約名・過長を拒否する */
export function validateFileName(name: string): string {
  const n = name.trim();
  // eslint-disable-next-line no-control-regex
  if (!n || n.length > 200 || n === '.' || n === '..' || /[\\/\u0000-\u001f\u007f]/.test(n)) {
    throw new StorageError('INVALID', 'ファイル名が不正です(空、200 文字超、スラッシュ・制御文字は不可)');
  }
  return n;
}

/**
 * 範囲固定 + 新規作成のみ可能なストレージ。更新・削除・共有変更は提供しない。
 * 保存先は「ルート配下のフォルダ」に限る。
 */
export class ScopedStorage extends ScopedReadOnlyStorage implements WritableStorage {
  async create(input: { name: string; content: string; mimeType: string; parentId?: string }): Promise<ItemMeta> {
    if (!this.client.createTextFile) throw new StorageError('UNSUPPORTED', 'この保存先は書込に対応していません');
    const name = validateFileName(input.name);
    if (!ALLOWED_WRITE_MIME.has(input.mimeType)) {
      throw new StorageError('INVALID', `保存できる形式は ${[...ALLOWED_WRITE_MIME].join(', ')} です`);
    }
    if (input.content.length > MAX_WRITE_CHARS) throw new StorageError('INVALID', '内容が大きすぎます(上限 100 万文字)');

    let parentId = this.rootId;
    if (input.parentId && input.parentId !== this.rootId) {
      const parent = await this.client.getFile(input.parentId);
      if (!parent || parent.trashed || parent.mimeType !== FOLDER || !(await this.isInScope(parent))) {
        throw notFound(); // 範囲外・存在しない・フォルダでない、は区別しない
      }
      parentId = parent.id;
    }
    const created = await this.client.createTextFile(parentId, name, input.mimeType, input.content);
    return toMeta(created);
  }

  async stat(id: string): Promise<ItemMeta> {
    const file = await this.client.getFile(id);
    if (!file || file.trashed || !(await this.isInScope(file))) throw notFound();
    return toMeta(file);
  }

  /**
   * 範囲内のテキストファイルを、期待するバージョンのときだけ置き換える。
   * 同一プロセス内ではファイルごとに直列化する。Drive には条件付き更新が無いため、
   * 確認と書込の間に別の経路(他インスタンス・Drive 上の直接編集)が割り込む余地は残る(ADR-OS-0014)。
   */
  async update(id: string, content: string, expectedVersion: string): Promise<ItemMeta> {
    if (!this.client.updateTextFile) throw new StorageError('UNSUPPORTED', 'この保存先は更新に対応していません');
    if (content.length > MAX_WRITE_CHARS) throw new StorageError('INVALID', '内容が大きすぎます(上限 100 万文字)');
    return withFileLock(id, async () => {
      const file = await this.client.getFile(id);
      if (!file || file.trashed || !(await this.isInScope(file))) throw notFound();
      if (this.extraIds.has(id)) throw new StorageError('UNSUPPORTED', '利用者が登録した既存ファイルは読み取り専用です(上書きしません)');
      if (!ALLOWED_WRITE_MIME.has(file.mimeType)) throw new StorageError('UNSUPPORTED', 'この形式のファイルは更新できません');
      if (!file.version || file.version !== expectedVersion) {
        throw new StorageError('CONFLICT', 'ファイルが他で更新されています(バージョンが一致しません)');
      }
      return toMeta(await this.client.updateTextFile!(id, content));
    });
  }
}

const locks = new Map<string, Promise<unknown>>();
async function withFileLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  locks.set(id, tail);
  try {
    return await run;
  } finally {
    if (locks.get(id) === tail) locks.delete(id);
  }
}

function notFound(): StorageError {
  return new StorageError('NOT_FOUND', '指定された資料が見つかりません(存在しない、または参照できない範囲です)');
}

function unsupported(meta: ItemMeta, offset: number, reason: string): ReadResult {
  return { meta, offset, returnedChars: 0, unsupportedReason: reason };
}

function isTextMime(m: string): boolean {
  return m.startsWith('text/') || m === 'application/json' || m === 'application/x-yaml';
}

function toMeta(f: RawFile): ItemMeta {
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    modifiedTime: f.modifiedTime,
    version: f.version,
    url: f.webViewLink,
  };
}

