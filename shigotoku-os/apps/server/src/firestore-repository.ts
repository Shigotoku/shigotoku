import { createHash, randomBytes } from 'node:crypto';
import { Firestore, type DocumentData } from '@google-cloud/firestore';
import { OsError, type Artifact, type AreaAcl, type CalendarEvent, type Task, type OAuthKind, type DriveBinding, type DriveConnection, type Grant, type Group, type Operation, type Repository, type Tenant, type User } from './domain.ts';

/**
 * Firestore 実装(東京リージョン想定)。【エミュレータ未実行: 本 PC に Java/firebase-tools がないため、
 * 契約テスト(repository.contract.test.ts)は FIRESTORE_EMULATOR_HOST 設定時のみ実行される】
 *
 * データ配置(テナント分離):
 *   tenants/{tid}                      テナント
 *   tenants/{tid}/operations/{sha256(key)}  操作記録(冪等キーがそのまま索引)
 *   tenants/{tid}/artifacts/{artifactId}    成果物
 *   tenants/{tid}/usage/{period}            月次使用量
 *   tenants/{tid}/areaAcls/{areaId}         領域の閲覧設定
 *   tenants/{tid}/tasks/{id}, events/{id}   タスク・予定
 *   tenants/{tid}/groups/{id}               グループ(部署・チーム)
 *   tenants/{tid}/audit/{ts-乱数}            監査ログ(追記のみ。expireAt に TTL ポリシーを設定して期限後に自動削除)
 *   tenantBindings/{tid}               ワークスペース共有フォルダ
 *   folderClaims/{folderId}            フォルダの専有(他テナントによる取り違え登録を原子的に防ぐ)
 *   users/{uid}, bindings/{uid}, grants/{id}  ID だけで引く必要があるもの(tenantId を保持)
 *   oauth_{kind}/{key}                 OAuth の永続状態(client/txn/code/access/refresh。トークンはハッシュがキー)。
 *                                      expireAt に Firestore の TTL ポリシーを設定すると自動で掃除される
 * 秘密(OAuth リフレッシュトークン等)はここに平文で置かない(KMS 暗号化 = crypto.ts を介す)。
 */
export class FirestoreRepository implements Repository {
  private readonly db: Firestore;

  constructor(db?: Firestore) {
    this.db = db ?? new Firestore({ ignoreUndefinedProperties: true });
  }

  /** 試験・運用の共通ファクトリ。FIRESTORE_EMULATOR_HOST があればエミュレータへ接続する */
  static create(opts: { projectId: string; databaseId?: string }): FirestoreRepository {
    return new FirestoreRepository(new Firestore({ projectId: opts.projectId, databaseId: opts.databaseId, ignoreUndefinedProperties: true }));
  }

  private opKey(key: string): string {
    return createHash('sha256').update(key).digest('hex');
  }

  private async read<T>(path: string): Promise<T | null> {
    const s = await this.db.doc(path).get();
    return s.exists ? (s.data() as T) : null;
  }

  async putTenant(t: Tenant): Promise<void> {
    await this.db.doc(`tenants/${t.id}`).set(t);
  }
  async listTenants(): Promise<Tenant[]> {
    return (await this.db.collection('tenants').get()).docs.map((d) => d.data() as Tenant);
  }
  async getTenant(id: string): Promise<Tenant | null> {
    return this.read<Tenant>(`tenants/${id}`);
  }
  async putUser(u: User): Promise<void> {
    await this.db.doc(`users/${u.id}`).set(u);
  }
  async getUser(id: string): Promise<User | null> {
    return this.read<User>(`users/${id}`);
  }
  async putBinding(b: DriveBinding): Promise<void> {
    await this.db.doc(`bindings/${b.userId}`).set(b);
  }
  async getBinding(userId: string): Promise<DriveBinding | null> {
    return this.read<DriveBinding>(`bindings/${userId}`);
  }

  async getTenantBinding(tenantId: string) {
    return this.read<{ tenantId: string; rootFolderId: string }>(`tenantBindings/${tenantId}`);
  }

  /** フォルダの専有を原子的に確保する。他テナントが確保済みなら FORBIDDEN */
  async putTenantBinding(b: { tenantId: string; rootFolderId: string }): Promise<void> {
    await this.db.runTransaction(async (tx) => {
      const claimRef = this.db.doc(`folderClaims/${b.rootFolderId}`);
      const bindRef = this.db.doc(`tenantBindings/${b.tenantId}`);
      const [claim, current] = await Promise.all([tx.get(claimRef), tx.get(bindRef)]);
      if (claim.exists && (claim.data() as { tenantId: string }).tenantId !== b.tenantId) {
        throw new OsError('FORBIDDEN', 'そのフォルダは他のワークスペースが使用しています');
      }
      const old = current.exists ? (current.data() as { rootFolderId: string }).rootFolderId : undefined;
      if (old && old !== b.rootFolderId) tx.delete(this.db.doc(`folderClaims/${old}`)); // 付け替え時は旧フォルダを解放
      tx.set(claimRef, { tenantId: b.tenantId });
      tx.set(bindRef, { tenantId: b.tenantId, rootFolderId: b.rootFolderId });
    });
  }

  async findTenantBindingByFolder(rootFolderId: string) {
    const claim = await this.read<{ tenantId: string }>(`folderClaims/${rootFolderId}`);
    return claim ? { tenantId: claim.tenantId, rootFolderId } : null;
  }

  async getGrant(id: string): Promise<Grant | null> {
    return this.read<Grant>(`grants/${id}`);
  }
  async putGrant(g: Grant): Promise<void> {
    await this.db.doc(`grants/${g.id}`).set(g);
  }
  async listGrants(userId: string): Promise<Grant[]> {
    const q = await this.db.collection('grants').where('userId', '==', userId).get();
    return q.docs.map((d) => d.data() as Grant).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async findOperation(tenantId: string, key: string): Promise<Operation | null> {
    return this.read<Operation>(`tenants/${tenantId}/operations/${this.opKey(key)}`);
  }
  async putOperation(op: Operation): Promise<void> {
    await this.db.doc(`tenants/${op.tenantId}/operations/${this.opKey(op.idempotencyKey)}`).set(op as unknown as DocumentData);
  }

  async putArtifact(a: Artifact): Promise<void> {
    await this.db.doc(`tenants/${a.tenantId}/artifacts/${a.artifactId}`).set(a as unknown as DocumentData);
  }
  async getArtifact(tenantId: string, artifactId: string): Promise<Artifact | null> {
    return this.read<Artifact>(`tenants/${tenantId}/artifacts/${artifactId}`);
  }
  async findArtifactByFile(tenantId: string, externalFileId: string): Promise<Artifact | null> {
    const q = await this.db.collection(`tenants/${tenantId}/artifacts`).where('externalFileId', '==', externalFileId).limit(1).get();
    return q.empty ? null : (q.docs[0]!.data() as Artifact);
  }
  async listArtifacts(tenantId: string): Promise<Artifact[]> {
    const q = await this.db.collection(`tenants/${tenantId}/artifacts`).get();
    return q.docs.map((d) => d.data() as Artifact);
  }

  async incrementUsage(tenantId: string, period: string): Promise<number> {
    const ref = this.db.doc(`tenants/${tenantId}/usage/${period}`);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const n = (s.exists ? ((s.data() as { count: number }).count ?? 0) : 0) + 1;
      tx.set(ref, { count: n });
      return n;
    });
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const q = await this.db.collection('users').where('email', '==', email.toLowerCase()).limit(1).get();
    return q.empty ? null : (q.docs[0]!.data() as User);
  }
  async listUsers(tenantId: string): Promise<User[]> {
    const q = await this.db.collection('users').where('tenantId', '==', tenantId).get();
    return q.docs.map((d) => d.data() as User);
  }
  async putAreaAcl(a: AreaAcl): Promise<void> {
    await this.db.doc(`tenants/${a.tenantId}/areaAcls/${a.areaId}`).set(a as unknown as DocumentData);
  }
  async listAreaAcls(tenantId: string): Promise<AreaAcl[]> {
    return (await this.db.collection(`tenants/${tenantId}/areaAcls`).get()).docs.map((d) => d.data() as AreaAcl);
  }
  async putTask(t: Task): Promise<void> {
    await this.db.doc(`tenants/${t.tenantId}/tasks/${t.id}`).set(t as unknown as DocumentData);
  }
  async getTask(tenantId: string, id: string): Promise<Task | null> {
    return this.read<Task>(`tenants/${tenantId}/tasks/${id}`);
  }
  async listTasks(tenantId: string): Promise<Task[]> {
    return (await this.db.collection(`tenants/${tenantId}/tasks`).get()).docs.map((d) => d.data() as Task);
  }
  async appendAudit(tenantId: string, entry: Record<string, unknown>, retainUntilMs: number): Promise<void> {
    const ts = typeof entry.ts === 'string' ? entry.ts : new Date().toISOString();
    const id = `${ts}-${randomBytes(4).toString('hex')}`;
    await this.db.doc(`tenants/${tenantId}/audit/${id}`).set({ ...entry, ts, expireAt: new Date(retainUntilMs) });
  }
  async listAudit(tenantId: string, limit: number): Promise<Array<Record<string, unknown>>> {
    const snap = await this.db.collection(`tenants/${tenantId}/audit`).orderBy('ts', 'desc').limit(limit).get();
    return snap.docs.map((d) => {
      const { expireAt: _e, ...rest } = d.data();
      return rest;
    });
  }
  async putDriveConnection(c: DriveConnection): Promise<void> {
    await this.db.doc('tenants/' + c.tenantId + '/drive_connections/' + c.userId).set(c as unknown as DocumentData);
  }
  async getDriveConnection(tenantId: string, userId: string): Promise<DriveConnection | null> {
    return this.read<DriveConnection>('tenants/' + tenantId + '/drive_connections/' + userId);
  }
  async deleteDriveConnection(tenantId: string, userId: string): Promise<void> {
    await this.db.doc('tenants/' + tenantId + '/drive_connections/' + userId).delete();
  }
  async deleteBinding(userId: string): Promise<void> {
    await this.db.doc('bindings/' + userId).delete();
  }
  async putGroup(g: Group): Promise<void> {
    await this.db.doc(('tenants/' + g.tenantId + '/groups/' + g.id)).set(g as unknown as DocumentData);
  }
  async listGroups(tenantId: string): Promise<Group[]> {
    return (await this.db.collection(('tenants/' + tenantId + '/groups')).get()).docs.map((d) => d.data() as Group);
  }
  async deleteGroup(tenantId: string, id: string): Promise<void> {
    await this.db.doc(('tenants/' + tenantId + '/groups/' + id)).delete();
  }
  async deleteTask(tenantId: string, id: string): Promise<void> {
    await this.db.doc(`tenants/${tenantId}/tasks/${id}`).delete();
  }
  async putEvent(e: CalendarEvent): Promise<void> {
    await this.db.doc(`tenants/${e.tenantId}/events/${e.id}`).set(e as unknown as DocumentData);
  }
  async getEvent(tenantId: string, id: string): Promise<CalendarEvent | null> {
    return this.read<CalendarEvent>(`tenants/${tenantId}/events/${id}`);
  }
  async listEvents(tenantId: string): Promise<CalendarEvent[]> {
    return (await this.db.collection(`tenants/${tenantId}/events`).get()).docs.map((d) => d.data() as CalendarEvent);
  }
  async deleteEvent(tenantId: string, id: string): Promise<void> {
    await this.db.doc(`tenants/${tenantId}/events/${id}`).delete();
  }
  async getUsage(tenantId: string, period: string): Promise<number> {
    const s = await this.db.doc(`tenants/${tenantId}/usage/${period}`).get();
    return s.exists ? ((s.data() as { count: number }).count ?? 0) : 0;
  }

  private oauthRef(kind: OAuthKind, key: string) {
    return this.db.doc(`oauth_${kind}/${key}`);
  }
  async putOAuth(kind: OAuthKind, key: string, value: unknown, expiresAtMs?: number): Promise<void> {
    await this.oauthRef(kind, key).set({ v: value as DocumentData, ...(expiresAtMs ? { expireAt: new Date(expiresAtMs + 24 * 3600_000) } : {}) });
  }
  async getOAuth<T>(kind: OAuthKind, key: string): Promise<T | null> {
    const s = await this.oauthRef(kind, key).get();
    return s.exists ? ((s.data() as { v: T }).v ?? null) : null;
  }
  async takeOAuth<T>(kind: OAuthKind, key: string): Promise<T | null> {
    const ref = this.oauthRef(kind, key);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) return null;
      tx.delete(ref);
      return (s.data() as { v: T }).v ?? null;
    });
  }
  async useRefresh<T>(key: string): Promise<{ status: 'ok' | 'reused'; value: T } | { status: 'missing' }> {
    const ref = this.oauthRef('refresh', key);
    return this.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) return { status: 'missing' as const };
      const d = s.data() as { v: T & { used?: boolean } } & Record<string, unknown>;
      const was = Boolean(d.v.used);
      if (!was) tx.update(ref, { 'v.used': true });
      return { status: was ? ('reused' as const) : ('ok' as const), value: d.v as T };
    });
  }

  async close(): Promise<void> {
    await this.db.terminate();
  }
}
