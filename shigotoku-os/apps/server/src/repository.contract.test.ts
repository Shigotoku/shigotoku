import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryRepository, OsError, type Artifact, type Repository } from './domain.ts';
import { FirestoreRepository } from './firestore-repository.ts';

/** Repository の契約テスト。Memory は常時、Firestore は FIRESTORE_EMULATOR_HOST があるときのみ実行 */
function contract(name: string, make: () => Repository, opts: { skip?: boolean; close?: () => Promise<void> } = {}) {
  describe.skipIf(opts.skip)(`Repository 契約: ${name}`, () => {
    const repo = make();
    const run = randomUUID().slice(0, 8);
    const T1 = `t1-${run}`;
    const T2 = `t2-${run}`;
    const art = (tenantId: string, id: string, file: string): Artifact => ({
      artifactId: id, tenantId, workspaceId: tenantId, storageProvider: 'x', externalFileId: file, title: id, mimeType: 'text/markdown', sourceClient: 'c',
      createdBy: 'u', updatedBy: 'u', createdAt: '2026-12-03T00:00:00Z', updatedAt: '2026-12-03T00:00:00Z', revision: 1, tags: [], state: 'DRAFT', operationId: 'op', revisionNumber: 1,
    });
    afterAll(async () => opts.close?.());

    it('テナント・ユーザー・保存先の保存と取得(なければ null)', async () => {
      await repo.putTenant({ id: T1, name: '会社1', status: 'active', monthlyOpLimit: 5 });
      await repo.putUser({ id: `u-${run}`, tenantId: T1, email: 'a@example.com', role: 'owner', status: 'active' });
      await repo.putBinding({ userId: `u-${run}`, tenantId: T1, rootFolderId: `F-${run}` });
      expect((await repo.getTenant(T1))?.name).toBe('会社1');
      expect((await repo.getUser(`u-${run}`))?.role).toBe('owner');
      expect((await repo.getBinding(`u-${run}`))?.rootFolderId).toBe(`F-${run}`);
      expect((await repo.findUserByEmail('A@Example.com'))?.id).toBe(`u-${run}`);
      expect(await repo.findUserByEmail('nobody@example.com')).toBeNull();
      expect(await repo.getTenant('none')).toBeNull();
      expect(await repo.getBinding('none')).toBeNull();
    });

    it('テナント共有フォルダ: 他テナントは同じフォルダを確保できない', async () => {
      await repo.putTenantBinding({ tenantId: T1, rootFolderId: `S-${run}` });
      expect((await repo.getTenantBinding(T1))?.rootFolderId).toBe(`S-${run}`);
      expect((await repo.findTenantBindingByFolder(`S-${run}`))?.tenantId).toBe(T1);
      if (repo instanceof FirestoreRepository) {
        await expect(repo.putTenantBinding({ tenantId: T2, rootFolderId: `S-${run}` })).rejects.toBeInstanceOf(OsError);
      }
      expect((await repo.findTenantBindingByFolder(`S-${run}`))?.tenantId).toBe(T1);
    });

    it('Drive 接続: 利用者ごと・テナントごとに分かれ、保存・更新・削除できる。保存先(binding)も削除できる', async () => {
      const uid = `du-${run}`;
      const sealed = { v: 1 as const, kid: 'k', iv: 'aa', ct: 'bb', tag: 'cc' } as never;
      const c = { userId: uid, tenantId: T1, status: 'active' as const, scopes: ['https://www.googleapis.com/auth/drive.file'], refreshSealed: sealed, rootFolderId: 'root1', files: [], connectedAt: 'a', updatedAt: 'a' };
      await repo.putDriveConnection(c);
      expect((await repo.getDriveConnection(T1, uid))?.rootFolderId).toBe('root1');
      expect(await repo.getDriveConnection(T2, uid)).toBeNull();
      await repo.putDriveConnection({ ...c, status: 'needs_reauth' });
      expect((await repo.getDriveConnection(T1, uid))?.status).toBe('needs_reauth');
      await repo.deleteDriveConnection(T1, uid);
      expect(await repo.getDriveConnection(T1, uid)).toBeNull();
      await repo.putBinding({ userId: uid, tenantId: T1, rootFolderId: 'r', source: 'user_oauth' });
      expect((await repo.getBinding(uid))?.source).toBe('user_oauth');
      await repo.deleteBinding(uid);
      expect(await repo.getBinding(uid)).toBeNull();
    });
    it('グループ: テナントごとに分かれ、保存・更新・削除できる', async () => {
      const g = { id: `grp-${run}`, tenantId: T1, name: '営業部', memberIds: ['a'] };
      await repo.putGroup(g);
      expect((await repo.listGroups(T1)).find((x) => x.id === g.id)?.memberIds).toEqual(['a']);
      expect(await repo.listGroups(T2)).toEqual([]);
      await repo.putGroup({ ...g, memberIds: ['a', 'b'] });
      expect((await repo.listGroups(T1)).find((x) => x.id === g.id)?.memberIds).toEqual(['a', 'b']);
      await repo.deleteGroup(T2, g.id);
      expect((await repo.listGroups(T1)).some((x) => x.id === g.id)).toBe(true);
      await repo.deleteGroup(T1, g.id);
      expect((await repo.listGroups(T1)).some((x) => x.id === g.id)).toBe(false);
    });

    it('運営者用: テナントの一覧に登録済みのテナントが含まれる', async () => {
      expect((await repo.listTenants()).map((t) => t.id)).toContain(T1);
    });

    it('監査ログ: テナントごとに追記され、新しい順に読める(他テナントからは見えない)', async () => {
      const a = '2026-12-04T00:00:00.000Z';
      await repo.appendAudit(T1, { ts: a, event: 'first' }, Date.now() + 60_000);
      await repo.appendAudit(T1, { ts: '2099-01-01T00:00:00.000Z', event: 'second' }, Date.now() + 60_000);
      const l = await repo.listAudit(T1, 2);
      expect(l[0]?.event).toBe('second');
      expect(l.map((e) => e.event)).toContain('first');
      expect(l.every((e) => !('expireAt' in e))).toBe(true);
      expect((await repo.listAudit(T2, 5)).some((e) => e.event === 'second')).toBe(false);
    });

    it('領域の閲覧設定・タスク・予定: テナントごとに分かれ、保存・更新・削除できる', async () => {
      await repo.putAreaAcl({ tenantId: T1, areaId: 'labor', folderId: `L-${run}`, restricted: true, allowedUserIds: ['a'], updatedBy: 'u', updatedAt: '2026-12-04T00:00:00Z' });
      expect((await repo.listAreaAcls(T1)).map((a) => a.areaId)).toContain('labor');
      expect(await repo.listAreaAcls(T2)).toEqual([]);
      const task = { id: `task-${run}`, tenantId: T1, title: 'x', assigneeId: 'a', createdBy: 'a', status: 'open' as const, createdAt: '2026-12-04T00:00:00Z' };
      await repo.putTask(task);
      expect((await repo.getTask(T1, task.id))?.title).toBe('x');
      expect(await repo.getTask(T2, task.id)).toBeNull();
      await repo.putTask({ ...task, status: 'done', doneAt: '2026-12-04T01:00:00Z' });
      expect((await repo.listTasks(T1)).find((t) => t.id === task.id)?.status).toBe('done');
      await repo.deleteTask(T1, task.id);
      expect(await repo.getTask(T1, task.id)).toBeNull();
      const ev = { id: `evt-${run}`, tenantId: T1, title: 'e', date: '2026-12-05', createdBy: 'a', scope: 'company' as const };
      await repo.putEvent(ev);
      expect((await repo.getEvent(T1, ev.id))?.date).toBe('2026-12-05');
      expect(await repo.listEvents(T2)).toEqual([]);
      await repo.deleteEvent(T1, ev.id);
      expect(await repo.getEvent(T1, ev.id)).toBeNull();
    });
    it('grant: 保存・取得・利用者ごとの一覧・失効の反映', async () => {
      const g = { id: `g-${run}`, tenantId: T1, userId: `u-${run}`, clientId: 'c', clientName: 'ChatGPT', scopes: ['files:read' as const], createdAt: '2026-12-03T00:00:00Z' };
      await repo.putGrant(g);
      await repo.putGrant({ ...g, id: `g2-${run}`, createdAt: '2026-12-03T00:00:01Z' });
      expect((await repo.listGrants(`u-${run}`)).map((x) => x.id)).toEqual([`g-${run}`, `g2-${run}`]);
      await repo.putGrant({ ...g, revokedAt: '2026-12-03T01:00:00Z' });
      expect((await repo.getGrant(`g-${run}`))?.revokedAt).toBeDefined();
      expect(await repo.listGrants('nobody')).toEqual([]);
    });

    it('操作記録: 冪等キーで取得でき、テナントをまたいで見えない。更新は上書き', async () => {
      const op = { id: 'op1', tenantId: T1, idempotencyKey: 'k-0000001', status: 'PENDING' as const, grantId: 'g', createdAt: '2026-12-03T00:00:00Z' };
      await repo.putOperation(op);
      expect((await repo.findOperation(T1, 'k-0000001'))?.status).toBe('PENDING');
      expect(await repo.findOperation(T2, 'k-0000001')).toBeNull();
      await repo.putOperation({ ...op, status: 'COMMITTED', result: { a: 1 } });
      expect((await repo.findOperation(T1, 'k-0000001'))?.result).toEqual({ a: 1 });
    });

    it('成果物: テナント分離(他テナントの ID・ファイルでは取得できない)', async () => {
      await repo.putArtifact(art(T1, `a1-${run}`, `file-${run}`));
      expect((await repo.getArtifact(T1, `a1-${run}`))?.title).toBe(`a1-${run}`);
      expect(await repo.getArtifact(T2, `a1-${run}`)).toBeNull();
      expect((await repo.findArtifactByFile(T1, `file-${run}`))?.artifactId).toBe(`a1-${run}`);
      expect(await repo.findArtifactByFile(T2, `file-${run}`)).toBeNull();
      expect((await repo.listArtifacts(T1)).length).toBe(1);
      expect(await repo.listArtifacts(T2)).toEqual([]);
    });

    it('月次使用量: 順に加算、期間・テナントごとに独立、並行加算で取りこぼさない', async () => {
      expect(await repo.incrementUsage(T1, '2026-12')).toBe(1);
      expect(await repo.incrementUsage(T1, '2026-12')).toBe(2);
      expect(await repo.incrementUsage(T1, '2027-01')).toBe(1);
      expect(await repo.incrementUsage(T2, '2026-12')).toBe(1);
      const res = await Promise.all(Array.from({ length: 10 }, () => repo.incrementUsage(T2, '2026-12')));
      expect([...res].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    }, 30_000);

    it('OAuth 永続状態: 保存・取得・1回限りの取り出し(並行しても1人だけ)', async () => {
      const k = `code-${run}`;
      await repo.putOAuth('code', k, { a: 1, nested: { b: [1, 2] } }, Date.now() + 60_000);
      expect(await repo.getOAuth('code', k)).toEqual({ a: 1, nested: { b: [1, 2] } });
      expect(await repo.getOAuth('access', k)).toBeNull(); // 種別が違えば別物
      const got = await Promise.all([repo.takeOAuth('code', k), repo.takeOAuth('code', k), repo.takeOAuth('code', k)]);
      expect(got.filter((x) => x !== null).length).toBe(1);
      expect(await repo.getOAuth('code', k)).toBeNull();
    });

    it('OAuth リフレッシュ: 使用済みマークは原子的(並行しても ok は1回だけ)・再提示は reused', async () => {
      const k = `rt-${run}`;
      expect(await repo.useRefresh(k)).toEqual({ status: 'missing' });
      await repo.putOAuth('refresh', k, { grantId: 'g', used: false });
      const res = await Promise.all([repo.useRefresh(k), repo.useRefresh(k), repo.useRefresh(k)]);
      expect(res.filter((r) => r.status === 'ok').length).toBe(1);
      expect(res.filter((r) => r.status === 'reused').length).toBe(2);
      expect((await repo.useRefresh(k)).status).toBe('reused');
    });
  });
}

contract('Memory', () => new MemoryRepository());

const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let fs: FirestoreRepository | undefined;
contract('Firestore(エミュレータ)', () => (fs ??= FirestoreRepository.create({ projectId: 'demo-shigotoku-os' })), { skip: !emulator, close: () => fs?.close() ?? Promise.resolve() });
