import { StorageError, type DriveClient, type RawFile } from './types.ts';

export interface MemoryNode extends RawFile {
  /** テキスト本文(Google ドキュメント/テキストファイル用) */
  content?: string;
}

/** 試験・ローカル確認用のメモリ実装(MockProvider) */
export class MemoryDriveClient implements DriveClient {
  private readonly nodes = new Map<string, MemoryNode>();
  calls = { getFile: 0, listChildren: 0 };

  constructor(nodes: MemoryNode[]) {
    for (const n of nodes) this.nodes.set(n.id, n);
  }

  async getFile(id: string): Promise<RawFile | null> {
    this.calls.getFile++;
    const n = this.nodes.get(id);
    return n ? stripContent(n) : null;
  }

  async listChildren(
    parentIds: string[],
    opts: { text?: string; foldersOnly?: boolean },
  ): Promise<RawFile[]> {
    this.calls.listChildren++;
    const q = opts.text?.toLowerCase();
    return [...this.nodes.values()]
      .filter((n) => n.parents?.some((p) => parentIds.includes(p)))
      .filter((n) => !opts.foldersOnly || n.mimeType === 'application/vnd.google-apps.folder')
      .filter((n) => !q || n.name.toLowerCase().includes(q) || (n.content ?? '').toLowerCase().includes(q))
      .map(stripContent);
  }

  async exportText(id: string, mimeType: string): Promise<string> {
    const n = this.nodes.get(id);
    if (!n) throw new StorageError('NOT_FOUND', 'not found');
    if (mimeType === 'text/markdown' && n.content === undefined) throw new StorageError('UNSUPPORTED', 'no markdown');
    return n.content ?? '';
  }

  async downloadText(id: string): Promise<string> {
    const n = this.nodes.get(id);
    if (!n) throw new StorageError('NOT_FOUND', 'not found');
    return n.content ?? '';
  }
}

function stripContent(n: MemoryNode): RawFile {
  const { content: _content, ...raw } = n;
  return raw;
}
