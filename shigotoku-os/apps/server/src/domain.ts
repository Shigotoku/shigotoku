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
  /** 契約しているシゴトクのアプリ(apps-catalog の product の id)。契約はシゴトク側が管理し、顧客は変更できない */
  contractedApps?: string[];
  /** 発行できるアカウント数の上限(契約の席数)。未設定は無制限 */
  seatLimit?: number;
  /** スマホ(携帯端末)からの利用。allow: 制限なし / restrict(既定): 制限中の領域は見えない / block: 使えない */
  mobilePolicy?: 'allow' | 'restrict' | 'block';
  /** Google ログインで許可する組織ドメイン(hd)。設定時は、このドメインの Google アカウントだけがログインできる */
  allowedDomains?: string[];
  /** Microsoft ログインを許可する顧客の Microsoft Entra テナント ID(GUID)。未設定なら Microsoft ログインは使えない */
  microsoftTenantId?: string;
  /** 運営者が確認した、この会社のメールドメイン。Microsoft ログインのメールを、アプリへのシングルサインオンで『確認済み』として渡してよい範囲 */
  verifiedDomains?: string[];
}

export interface User {
  id: string;
  tenantId: string;
  email: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'removed';
  /** このアカウントが開けるアプリ(契約中のものに限る)。未設定は契約中のすべて。OS の画面上の権限(アプリ側の権限は別) */
  appAccess?: string[];
  /** この時刻より前に作られたログインセッションは無効(全端末ログアウト) */
  sessionsValidFrom?: string;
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

/** 領域(労務・会計など)の閲覧設定。folderId 配下の資料は、restricted のとき allowedUserIds と owner/admin だけが見える */
export interface AreaAcl {
  tenantId: string;
  areaId: string;
  folderId?: string;
  restricted: boolean;
  allowedUserIds: string[];
  /** 許可するグループ(部署・チームなど)。そのグループのメンバーも見られる */
  allowedGroupIds?: string[];
  updatedBy: string;
  updatedAt: string;
}

/** グループ(部署・チームなど。階層はなく、1 人が複数に入れる)。領域の閲覧許可を、人ごとではなくグループ単位で行うために使う */
export interface Group {
  id: string;
  tenantId: string;
  name: string;
  memberIds: string[];
}

export interface Task {
  id: string;
  tenantId: string;
  title: string;
  notes?: string;
  assigneeId: string;
  createdBy: string;
  /** YYYY-MM-DD */
  dueDate?: string;
  status: 'open' | 'done';
  areaId?: string;
  createdAt: string;
  doneAt?: string;
  /** AI が作ったタスクの作成元クライアント名 */
  source?: string;
}

export interface CalendarEvent {
  id: string;
  tenantId: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM(終日は省略) */
  startTime?: string;
  endTime?: string;
  notes?: string;
  createdBy: string;
  /** company: ワークスペース全員に見える / private: 作成者だけ */
  scope: 'company' | 'private';
  areaId?: string;
}
/** OAuth の永続状態の種別。クライアント登録・同意中の要求・認可コード・アクセス/リフレッシュトークン(キーはハッシュ) */
export type OAuthKind = 'client' | 'txn' | 'code' | 'access' | 'refresh' | 'login' | 'session' | 'ssocode';

export interface Repository {
  getTenant(id: string): Promise<Tenant | null>;
  /** 運営者用。全テナントの一覧(顧客向け API からは使わない) */
  listTenants(): Promise<Tenant[]>;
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
  getUsage(tenantId: string, period: string): Promise<number>;
  listUsers(tenantId: string): Promise<User[]>;
  /** メールアドレスでユーザーを探す(全テナント横断。アカウントの重複発行の防止) */
  findUserByEmail(email: string): Promise<User | null>;

  putAreaAcl(a: AreaAcl): Promise<void>;
  listAreaAcls(tenantId: string): Promise<AreaAcl[]>;
  putGroup(g: Group): Promise<void>;
  listGroups(tenantId: string): Promise<Group[]>;
  deleteGroup(tenantId: string, id: string): Promise<void>;
  putTask(t: Task): Promise<void>;
  getTask(tenantId: string, id: string): Promise<Task | null>;
  listTasks(tenantId: string): Promise<Task[]>;
  deleteTask(tenantId: string, id: string): Promise<void>;
  putEvent(e: CalendarEvent): Promise<void>;
  getEvent(tenantId: string, id: string): Promise<CalendarEvent | null>;
  listEvents(tenantId: string): Promise<CalendarEvent[]>;
  deleteEvent(tenantId: string, id: string): Promise<void>;

  // --- 監査ログ(テナントごと。追記のみ。本文・トークン・検索語は入れない。保持期限は TTL ポリシーで掃除) ---
  appendAudit(tenantId: string, entry: Record<string, unknown>, retainUntilMs: number): Promise<void>;
  /** 新しい順 */
  listAudit(tenantId: string, limit: number): Promise<Array<Record<string, unknown>>>;

  // --- OAuth の永続状態(複数インスタンス・再起動に耐えるため Repository に置く。トークンはハッシュのみ) ---
  /** expiresAtMs は掃除(Firestore の TTL ポリシー)用。有効期限の判定は呼び出し側が行う */
  putOAuth(kind: OAuthKind, key: string, value: unknown, expiresAtMs?: number): Promise<void>;
  getOAuth<T>(kind: OAuthKind, key: string): Promise<T | null>;
  /** 読み取りと削除を原子的に行う(認可コード・同意要求の 1 回限り利用) */
  takeOAuth<T>(kind: OAuthKind, key: string): Promise<T | null>;
  /** リフレッシュトークンの使用済みマークを原子的に行う。2 回目以降は 'reused' */
  useRefresh<T>(key: string): Promise<{ status: 'ok' | 'reused'; value: T } | { status: 'missing' }>;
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
  private readonly oauth = new Map<string, unknown>();
  private readonly acls = new Map<string, AreaAcl>();
  private readonly tasks = new Map<string, Task>();
  private readonly events = new Map<string, CalendarEvent>();

  async listTenants() {
    return [...this.tenants.values()].map((t) => structuredClone(t));
  }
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
  async findUserByEmail(email: string) {
    const u = [...this.users.values()].find((x) => x.email.toLowerCase() === email.toLowerCase());
    return u ? { ...u } : null;
  }
  async listUsers(tenantId: string) {
    return [...this.users.values()].filter((u) => u.tenantId === tenantId).map((u) => ({ ...u }));
  }
  async putAreaAcl(a: AreaAcl) {
    this.acls.set(`${a.tenantId}:${a.areaId}`, structuredClone(a));
  }
  async listAreaAcls(tenantId: string) {
    return [...this.acls.values()].filter((a) => a.tenantId === tenantId).map((a) => structuredClone(a));
  }
  async putTask(t: Task) {
    this.tasks.set(t.id, structuredClone(t));
  }
  async getTask(tenantId: string, id: string) {
    const t = this.tasks.get(id);
    return t && t.tenantId === tenantId ? structuredClone(t) : null;
  }
  async listTasks(tenantId: string) {
    return [...this.tasks.values()].filter((t) => t.tenantId === tenantId).map((t) => structuredClone(t));
  }
  readonly auditLog = new Map<string, Array<Record<string, unknown>>>();
  async appendAudit(tenantId: string, entry: Record<string, unknown>, _retainUntilMs: number) {
    const l = this.auditLog.get(tenantId) ?? [];
    l.push(structuredClone(entry));
    this.auditLog.set(tenantId, l);
  }
  async listAudit(tenantId: string, limit: number) {
    return (this.auditLog.get(tenantId) ?? []).slice(-limit).reverse().map((e) => structuredClone(e));
  }
  readonly groups = new Map<string, Group>();
  async putGroup(g: Group) {
    this.groups.set(g.id, structuredClone(g));
  }
  async listGroups(tenantId: string) {
    return [...this.groups.values()].filter((g) => g.tenantId === tenantId).map((g) => structuredClone(g));
  }
  async deleteGroup(tenantId: string, id: string) {
    if (this.groups.get(id)?.tenantId === tenantId) this.groups.delete(id);
  }
  async deleteTask(tenantId: string, id: string) {
    if (this.tasks.get(id)?.tenantId === tenantId) this.tasks.delete(id);
  }
  async putEvent(e: CalendarEvent) {
    this.events.set(e.id, structuredClone(e));
  }
  async getEvent(tenantId: string, id: string) {
    const e = this.events.get(id);
    return e && e.tenantId === tenantId ? structuredClone(e) : null;
  }
  async listEvents(tenantId: string) {
    return [...this.events.values()].filter((e) => e.tenantId === tenantId).map((e) => structuredClone(e));
  }
  async deleteEvent(tenantId: string, id: string) {
    if (this.events.get(id)?.tenantId === tenantId) this.events.delete(id);
  }  async getUsage(tenantId: string, period: string) {
    return this.usage.get(`${tenantId}:${period}`) ?? 0;
  }
  async putOAuth(kind: OAuthKind, key: string, value: unknown) {
    this.oauth.set(`${kind}:${key}`, structuredClone(value));
  }
  async getOAuth<T>(kind: OAuthKind, key: string) {
    const v = this.oauth.get(`${kind}:${key}`);
    return v === undefined ? null : (structuredClone(v) as T);
  }
  async takeOAuth<T>(kind: OAuthKind, key: string) {
    const k = `${kind}:${key}`;
    const v = this.oauth.get(k);
    this.oauth.delete(k);
    return v === undefined ? null : (structuredClone(v) as T);
  }
  async useRefresh<T>(key: string) {
    const k = `refresh:${key}`;
    const v = this.oauth.get(k) as { used?: boolean } | undefined;
    if (v === undefined) return { status: 'missing' as const };
    const was = Boolean(v.used);
    this.oauth.set(k, { ...v, used: true });
    return { status: was ? ('reused' as const) : ('ok' as const), value: structuredClone(v) as T };
  }
}

export const newId = (prefix: string): string => `${prefix}_${randomUUID()}`;

