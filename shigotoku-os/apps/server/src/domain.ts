import { randomUUID } from 'node:crypto';

export const SCOPES = ['files:read', 'files:write'] as const;
export type Scope = (typeof SCOPES)[number];

export type OsErrorCode =
  | 'FORBIDDEN'
  | 'TENANT_SUSPENDED'
  | 'LIMIT_REACHED'
  | 'INVALID'
  | 'IN_PROGRESS'
  | 'RECONCILE_REQUIRED'
  | 'NOT_FOUND';

export class OsError extends Error {
  readonly code: OsErrorCode;
  readonly retryable: boolean;
  constructor(code: OsErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'OsError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface Tenant {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  /** 1 か月あたりの MCP 操作回数の上限 */
  monthlyOpLimit: number;
}

export interface User {
  id: string;
  tenantId: string;
  email: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'removed';
}

/** ユーザーごとの Drive 接続(保存先の根)。ログイン時に自動作成される想定(REQ-DRV-009) */
export interface DriveBinding {
  userId: string;
  tenantId: string;
  rootFolderId: string;
}

/** MCP クライアントごとの許可(接続)。接続解除 = revokedAt を立てる */
export interface Grant {
  id: string;
  tenantId: string;
  userId: string;
  clientId: string;
  clientName: string;
  scopes: Scope[];
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export type OperationStatus = 'PENDING' | 'COMMITTED' | 'FAILED' | 'RECONCILE_REQUIRED';

export interface Operation {
  id: string;
  tenantId: string;
  idempotencyKey: string;
  status: OperationStatus;
  grantId: string;
  externalFileId?: string;
  artifactId?: string;
  createdAt: string;
  error?: string;
  kind?: 'save' | 'update';
  /** COMMITTED 時の応答。同じ Idempotency-Key の再送にそのまま返す */
  result?: Record<string, unknown>;
}

export type DocState = 'DRAFT' | 'APPROVED' | 'APPROVAL_INVALIDATED' | 'SUPERSEDED';

export interface Artifact {
  artifactId: string;
  tenantId: string;
  workspaceId: string;
  storageProvider: string;
  externalFileId: string;
  title: string;
  mimeType: string;
  sourceClient: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  tags: string[];
  externalUrl?: string;
  state: DocState;
  operationId: string;
  /** 最後に把握している Drive 上のバージョン */
  version?: string;
  approvedVersion?: string;
  approvedBy?: string;
  approvedAt?: string;
  /** 改訂案の元(承認済み文書の改訂など) */
  revisionOf?: string;
  revisionNumber: number;
}

export interface Repository {
  getTenant(id: string): Promise<Tenant | null>;
  getUser(id: string): Promise<User | null>;
  putTenant(t: Tenant): Promise<void>;
  putUser(u: User): Promise<void>;
  putBinding(b: DriveBinding): Promise<void>;
  getBinding(userId: string): Promise<DriveBinding | null>;
  /** ワークスペース(テナント)の既定の保存先。共有フォルダ 1 つを全員で使う場合 */
  getTenantBinding(tenantId: string): Promise<{ tenantId: string; rootFolderId: string } | null>;
  putTenantBinding(b: { tenantId: string; rootFolderId: string }): Promise<void>;
  /** そのフォルダを保存先にしているテナント(他社による取り違え登録の防止) */
  findTenantBindingByFolder(rootFolderId: string): Promise<{ tenantId: string; rootFolderId: string } | null>;
  getGrant(id: string): Promise<Grant | null>;
  putGrant(g: Grant): Promise<void>;
  listGrants(userId: string): Promise<Grant[]>;
  findOperation(tenantId: string, idempotencyKey: string): Promise<Operation | null>;
  putOperation(op: Operation): Promise<void>;
  putArtifact(a: Artifact): Promise<void>;
  getArtifact(tenantId: string, artifactId: string): Promise<Artifact | null>;
  findArtifactByFile(tenantId: string, externalFileId: string): Promise<Artifact | null>;
  listArtifacts(tenantId: string): Promise<Artifact[]>;
  /** 当月の使用回数を 1 加算して返す */
  incrementUsage(tenantId: string, period: string): Promise<number>;
}

/** ローカル・試験用のメモリ実装。本番は Firestore(`tenants/{tid}/...`)で同じインターフェースを実装する */
export class MemoryRepository implements Repository {
  readonly tenants = new Map<string, Tenant>();
  readonly users = new Map<string, User>();
  readonly bindings = new Map<string, DriveBinding>();
  readonly tenantBindings = new Map<string, { tenantId: string; rootFolderId: string }>();
  private readonly grants = new Map<string, Grant>();
  private readonly ops = new Map<string, Operation>();
  private readonly artifacts = new Map<string, Artifact>();
  private readonly usage = new Map<string, number>();

  async getTenant(id: string) {
    return this.tenants.get(id) ?? null;
  }
  async getUser(id: string) {
    return this.users.get(id) ?? null;
  }
  async putTenant(t: Tenant) {
    this.tenants.set(t.id, { ...t });
  }
  async putUser(u: User) {
    this.users.set(u.id, { ...u });
  }
  async putBinding(b: DriveBinding) {
    this.bindings.set(b.userId, { ...b });
  }
  async getBinding(userId: string) {
    return this.bindings.get(userId) ?? null;
  }
  async getTenantBinding(tenantId: string) {
    return this.tenantBindings.get(tenantId) ?? null;
  }
  async putTenantBinding(b: { tenantId: string; rootFolderId: string }) {
    this.tenantBindings.set(b.tenantId, { ...b });
  }
  async findTenantBindingByFolder(rootFolderId: string) {
    return [...this.tenantBindings.values()].find((b) => b.rootFolderId === rootFolderId) ?? null;
  }
  async getArtifact(tenantId: string, artifactId: string) {
    const a = this.artifacts.get(artifactId);
    return a && a.tenantId === tenantId ? { ...a } : null;
  }
  async findArtifactByFile(tenantId: string, externalFileId: string) {
    const a = [...this.artifacts.values()].find((x) => x.tenantId === tenantId && x.externalFileId === externalFileId);
    return a ? { ...a } : null;
  }
  async getGrant(id: string) {
    const g = this.grants.get(id);
    return g ? { ...g } : null;
  }
  async putGrant(g: Grant) {
    this.grants.set(g.id, { ...g });
  }
  async listGrants(userId: string) {
    return [...this.grants.values()].filter((g) => g.userId === userId).map((g) => ({ ...g }));
  }
  async findOperation(tenantId: string, key: string) {
    const op = [...this.ops.values()].find((o) => o.tenantId === tenantId && o.idempotencyKey === key);
    return op ? { ...op } : null;
  }
  async putOperation(op: Operation) {
    this.ops.set(op.id, { ...op });
  }
  async putArtifact(a: Artifact) {
    this.artifacts.set(a.artifactId, { ...a });
  }
  async listArtifacts(tenantId: string) {
    return [...this.artifacts.values()].filter((a) => a.tenantId === tenantId).map((a) => ({ ...a }));
  }
  async incrementUsage(tenantId: string, period: string) {
    const k = `${tenantId}:${period}`;
    const n = (this.usage.get(k) ?? 0) + 1;
    this.usage.set(k, n);
    return n;
  }
}

export const newId = (prefix: string): string => `${prefix}_${randomUUID()}`;

