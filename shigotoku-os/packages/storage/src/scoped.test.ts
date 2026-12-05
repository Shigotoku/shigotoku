import { describe, expect, it } from 'vitest';
import { MemoryDriveClient, ScopedReadOnlyStorage, ScopedStorage, StorageError, type MemoryNode } from './index.ts';

const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';

function tree(): MemoryNode[] {
  return [
    { id: 'ROOT', name: 'Cursor用', mimeType: FOLDER, parents: ['DRIVE'] },
    { id: 'A', name: '設計', mimeType: FOLDER, parents: ['ROOT'] },
    { id: 'A2', name: '深い', mimeType: FOLDER, parents: ['A'] },
    { id: 'd1', name: '要件定義', mimeType: DOC, parents: ['A'], content: '# 要件\nテナント分離', modifiedTime: '2026-12-01T00:00:00Z' },
    { id: 'd2', name: '方針メモ', mimeType: DOC, parents: ['ROOT'], content: '方針: 独立製品', modifiedTime: '2026-12-02T00:00:00Z' },
    { id: 'd3', name: '深いメモ', mimeType: 'text/markdown', parents: ['A2'], content: 'deep テナント' },
    { id: 'pdf', name: '図.pdf', mimeType: 'application/pdf', parents: ['A'] },
    { id: 'trash', name: '削除済み', mimeType: DOC, parents: ['A'], trashed: true, content: 'x' },
    // 範囲外
    { id: 'X', name: '他のフォルダ', mimeType: FOLDER, parents: ['DRIVE'] },
    { id: 'Y', name: '他の配下', mimeType: FOLDER, parents: ['X'] },
    { id: 'dx', name: '給与(範囲外)', mimeType: DOC, parents: ['Y'], content: '秘密 テナント' },
    { id: 'sc', name: 'ショートカット', mimeType: 'application/vnd.google-apps.shortcut', parents: ['ROOT'] },
    // 親が範囲内と範囲外の両方(多重親)
    { id: 'multi', name: '多重親', mimeType: DOC, parents: ['X', 'A'], content: 'multi' },
    // 循環
    { id: 'C1', name: 'c1', mimeType: FOLDER, parents: ['C2'] },
    { id: 'C2', name: 'c2', mimeType: FOLDER, parents: ['C1'] },
    { id: 'dc', name: '循環内', mimeType: DOC, parents: ['C1'], content: 'loop' },
  ];
}

function make() {
  const client = new MemoryDriveClient(tree());
  return { client, storage: new ScopedReadOnlyStorage(client, { rootId: 'ROOT' }) };
}

describe('read: 範囲の検証', () => {
  it('配下の文書(直下・深い階層)を読める', async () => {
    const { storage } = make();
    expect((await storage.read('d2', 0, 1000)).text).toContain('独立製品');
    expect((await storage.read('d1', 0, 1000)).text).toContain('テナント分離');
    expect((await storage.read('d3', 0, 1000)).text).toContain('deep');
  });

  it.each(['dx', 'Y', 'X', 'ROOT', 'DRIVE', 'nope', 'dc', 'C1'])('範囲外/不存在/ルート/循環 %s は NOT_FOUND', async (id) => {
    const { storage } = make();
    await expect(storage.read(id, 0, 100)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('ゴミ箱の項目は NOT_FOUND', async () => {
    const { storage } = make();
    await expect(storage.read('trash', 0, 100)).rejects.toBeInstanceOf(StorageError);
  });

  it('ショートカットは辿らず、本文を返さない', async () => {
    const { storage } = make();
    const r = await storage.read('sc', 0, 100);
    expect(r.text).toBeUndefined();
    expect(r.unsupportedReason).toBeTruthy();
  });

  it('フォルダ・PDF はメタデータのみ', async () => {
    const { storage } = make();
    expect((await storage.read('A', 0, 100)).text).toBeUndefined();
    const pdf = await storage.read('pdf', 0, 100);
    expect(pdf.text).toBeUndefined();
    expect(pdf.meta.name).toBe('図.pdf');
  });

  it('多重親のうち範囲内の親があれば読める', async () => {
    const { storage } = make();
    expect((await storage.read('multi', 0, 100)).text).toBe('multi');
  });

  it('範囲外か存在しないかをエラー内容で区別できない', async () => {
    const { storage } = make();
    const a = await storage.read('dx', 0, 100).catch((e: StorageError) => e.message);
    const b = await storage.read('nope', 0, 100).catch((e: StorageError) => e.message);
    expect(a).toBe(b);
  });
});

describe('read: ページング', () => {
  it('offset / maxChars で分割し nextOffset を返す', async () => {
    const { storage } = make();
    const p1 = await storage.read('d1', 0, 4);
    expect(p1.text).toBe('# 要件');
    expect(p1.nextOffset).toBe(4);
    const p2 = await storage.read('d1', p1.nextOffset!, 100);
    expect(p2.nextOffset).toBeUndefined();
    expect(p1.text! + p2.text!).toBe('# 要件\nテナント分離');
  });
});

describe('search: 範囲の検証', () => {
  it('範囲内だけが返り、範囲外・ゴミ箱・ショートカット・フォルダは含まれない', async () => {
    const { storage } = make();
    const ids = (await storage.search('テナント', 20)).map((m) => m.id);
    expect(ids).toEqual(expect.arrayContaining(['d1', 'd3']));
    expect(ids).not.toContain('dx');
    expect(ids).not.toContain('trash');
    expect(ids).not.toContain('sc');
    expect(ids).not.toContain('A');
  });

  it('更新日時の新しい順で、limit を守る', async () => {
    const { storage } = make();
    const r = await storage.search('', 1);
    expect(r).toHaveLength(1);
    expect(r[0]!.id).toBe('d2');
  });

  it('範囲外にしか無い語句では 0 件', async () => {
    const { storage } = make();
    expect(await storage.search('秘密', 10)).toEqual([]);
  });
});

describe('個別に許可されたファイル(Drive ユーザー OAuth の登録ファイル)', () => {
  const nodes = (): MemoryNode[] => [
    ...tree(),
    { id: 'reg1', name: '登録した議事録', mimeType: 'text/markdown', parents: ['SOMEWHERE'], content: '議事録 本文', version: '1' },
    { id: 'regF', name: '登録したフォルダ', mimeType: FOLDER, parents: ['SOMEWHERE'] },
    { id: 'unreg', name: '登録していない議事録', mimeType: 'text/markdown', parents: ['SOMEWHERE'], content: '秘密' },
  ];
  const mk = (extra: string[]) => new ScopedStorage(new MemoryDriveClient(nodes()), { rootId: 'ROOT', extraFileIds: extra });

  it('登録したファイルは読め、検索(名前)にも出る。登録していないものは範囲外のまま', async () => {
    const s = mk(['reg1']);
    expect((await s.read('reg1', 0, 1000)).text).toContain('議事録');
    expect((await s.search('議事録', 10)).map((m) => m.id)).toEqual(['reg1']);
    await expect(s.read('unreg', 0, 1000)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await mk([]).search('議事録', 10)).length).toBe(0);
  });

  it('登録したフォルダは対象外(配下は見えない)', async () => {
    const s = mk(['regF']);
    await expect(s.read('regF', 0, 100)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await s.search('登録', 10)).length).toBe(0);
  });

  it('登録ファイルは読み取り専用(更新は拒否)。ルート配下の更新は従来どおり', async () => {
    const s = mk(['reg1']);
    await expect(s.update('reg1', 'x', '1')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    await expect(s.stat('reg1')).resolves.toMatchObject({ id: 'reg1' });
  });

  it('領域の非表示(withHidden)を引き継ぎ、登録ファイル自体を隠すことも可能', async () => {
    const s = mk(['reg1']).withHidden(['reg1']);
    await expect(s.read('reg1', 0, 100)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await s.search('議事録', 10)).length).toBe(0);
  });
});