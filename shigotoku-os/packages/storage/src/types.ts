export type StorageErrorCode =
  | 'NOT_FOUND'
  | 'OUT_OF_SCOPE'
  | 'UNSUPPORTED'
  | 'RATE_LIMITED'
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
