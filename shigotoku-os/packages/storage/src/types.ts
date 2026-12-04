export type StorageErrorCode =
  | 'NOT_FOUND'
  | 'OUT_OF_SCOPE'
  | 'UNSUPPORTED'
  | 'INVALID'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'UNAUTHENTICATED'
  | 'UPSTREAM';

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly retryable: boolean;
  constructor(code: StorageErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.retryable = retryable;
  }
}

/** ストレージ上の 1 ファイル/フォルダの生メタデータ(DriveClient が返す) */
export interface RawFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  modifiedTime?: string;
  /** 内容が変わると変わる値(Drive: headRevisionId または version) */
  version?: string;
  webViewLink?: string;
  trashed?: boolean;
}

/** 低レベルのストレージ操作。Google 実装とメモリ実装(試験用)がある */
export interface DriveClient {
  getFile(id: string): Promise<RawFile | null>;
  /** parentIds のいずれかの直下にある項目。text があれば全文検索で絞る */
  listChildren(
    parentIds: string[],
    opts: { text?: string; foldersOnly?: boolean; pageSize?: number },
  ): Promise<RawFile[]>;
  exportText(id: string, mimeType: string): Promise<string>;
  downloadText(id: string): Promise<string>;
  /** 新規テキストファイルを作成する(更新・削除は提供しない)。書込を使わない実装では未提供 */
  createTextFile?(parentId: string, name: string, mimeType: string, content: string): Promise<RawFile>;
  /** 既存テキストファイルの本文を置き換える(バージョンの確認は呼び出し側) */
  updateTextFile?(id: string, content: string): Promise<RawFile>;
}

/** 新規作成のみ可能な、範囲固定ストレージ(更新・削除・共有変更は提供しない) */
export interface WritableStorage extends ReadOnlyStorage {
  create(input: { name: string; content: string; mimeType: string; parentId?: string }): Promise<ItemMeta>;
  /** 範囲内ファイルのメタデータ(存在しない・範囲外は NOT_FOUND) */
  stat(id: string): Promise<ItemMeta>;
  /** expectedVersion が現在のバージョンと一致するときだけ本文を置き換える。不一致は CONFLICT */
  update(id: string, content: string, expectedVersion: string): Promise<ItemMeta>;
  /** 指定フォルダ配下を存在しないものとして扱う複製(領域ごとの閲覧制限)。非対応の保存先は未提供 */
  withHidden?(folderIds: readonly string[]): WritableStorage;
}

/** MCP / API が使う、範囲が固定された読み取り専用のストレージ */
export interface ReadOnlyStorage {
  search(query: string, limit: number): Promise<ItemMeta[]>;
  read(id: string, offset: number, maxChars: number): Promise<ReadResult>;
}

export interface ItemMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  version?: string;
  url?: string;
}

export interface ReadResult {
  meta: ItemMeta;
  /** 本文。非対応形式のときは undefined(メタデータのみ返す) */
  text?: string;
  offset: number;
  returnedChars: number;
  totalChars?: number;
  nextOffset?: number;
  unsupportedReason?: string;
}
