import { StorageError, type ItemMeta, type WritableStorage } from '@shigotoku-os/storage';
import { newId, OsError, type Artifact, type Grant, type Operation, type Repository, type User } from './domain.ts';

export interface SaveInput {
  title: string;
  content: string;
  mimeType: string;
  idempotencyKey: string;
  tags?: string[];
  folderId?: string;
}

export interface UpdateInput {
  documentId: string;
  content: string;
  /** read_document / get_document_info で得たバージョン */
  expectedVersion: string;
  idempotencyKey: string;
}

export interface ArtifactDeps {
  repo: Repository;
  storage: WritableStorage;
  storageProvider: string;
  grant: Grant;
  now?: () => Date;
}

const KEY_RE = /^[A-Za-z0-9._:-]{8,100}$/;

function requireWrite(grant: Grant, key: string): void {
  if (!grant.scopes.includes('files:write')) throw new OsError('FORBIDDEN', '書込の許可がありません(files:write)');
  if (!KEY_RE.test(key)) throw new OsError('INVALID', 'idempotency_key は 8〜100 文字の英数字・._:- で指定してください');
}

/**
 * 冪等性: 同じキーの COMMITTED は保存済みの応答をそのまま返す。PENDING は処理中、RECONCILE_REQUIRED は再同期待ち。
 * FAILED は同じ操作レコードを再利用して再試行できる。
 */
async function beginOperation(
  deps: ArtifactDeps,
  key: string,
  kind: 'save' | 'update',
): Promise<{ replay: Record<string, unknown> } | { op: Operation }> {
  const { repo, grant } = deps;
  const now = deps.now ?? (() => new Date());
  const prior = await repo.findOperation(grant.tenantId, key);
  if (prior) {
    if (prior.status === 'COMMITTED' && prior.result) return { replay: prior.result };
    if (prior.status === 'COMMITTED' && prior.artifactId) {
      const a = await repo.getArtifact(grant.tenantId, prior.artifactId);
      if (a) return { replay: { artifact_id: a.artifactId, document_id: a.externalFileId, state: a.state } };
    }
    if (prior.status === 'PENDING') throw new OsError('IN_PROGRESS', '同じ操作が処理中です。しばらくしてから再試行してください', true);
    if (prior.status === 'RECONCILE_REQUIRED') throw new OsError('RECONCILE_REQUIRED', '前回の操作は再同期が必要です。管理者に連絡してください');
  }
  const op: Operation = {
    id: prior?.status === 'FAILED' ? prior.id : newId('op'),
    tenantId: grant.tenantId,
    idempotencyKey: key,
    status: 'PENDING',
    grantId: grant.id,
    createdAt: now().toISOString(),
    kind,
  };
  await repo.putOperation(op);
  return { op };
}

function view(a: Artifact): Record<string, unknown> {
  return {
    artifact_id: a.artifactId,
    document_id: a.externalFileId,
    title: a.title,
    state: a.state,
    version: a.version,
    revision: a.revision,
    revision_number: a.revisionNumber,
    revision_of: a.revisionOf,
    source_client: a.sourceClient,
    url: a.externalUrl,
  };
}

/** 新規保存。Drive 保存失敗は FAILED、Drive 成功・登録失敗は RECONCILE_REQUIRED(ファイル ID を保持) */
export async function saveArtifact(deps: ArtifactDeps, input: SaveInput): Promise<{ artifact: Artifact; duplicate: boolean }> {
  requireWrite(deps.grant, input.idempotencyKey);
  const begun = await beginOperation(deps, input.idempotencyKey, 'save');
  if ('replay' in begun) {
    const a = begun.replay.artifact_id ? await deps.repo.getArtifact(deps.grant.tenantId, String(begun.replay.artifact_id)) : null;
    if (a) return { artifact: a, duplicate: true };
    throw new OsError('INVALID', '同じ idempotency_key が別の種類の操作で使われています');
  }
  const { op } = begun;
  let meta: ItemMeta;
  try {
    meta = await deps.storage.create({ name: input.title, content: input.content, mimeType: input.mimeType, parentId: input.folderId });
  } catch (e) {
    await deps.repo.putOperation({ ...op, status: 'FAILED', error: e instanceof Error ? e.name : 'error' });
    throw e;
  }
  const artifact = newArtifact(deps, meta, op.id, { tags: input.tags });
  await commit(deps, op, artifact, meta.id, { ...view(artifact), duplicate: false });
  return { artifact, duplicate: false };
}

function newArtifact(deps: ArtifactDeps, meta: ItemMeta, operationId: string, extra: Partial<Artifact> = {}): Artifact {
  const t = (deps.now ?? (() => new Date()))().toISOString();
  return {
    artifactId: newId('art'),
    tenantId: deps.grant.tenantId,
    workspaceId: 'default',
    storageProvider: deps.storageProvider,
    externalFileId: meta.id,
    title: meta.name,
    mimeType: meta.mimeType,
    sourceClient: deps.grant.clientName || '不明',
    createdBy: deps.grant.userId,
    updatedBy: deps.grant.userId,
    createdAt: t,
    updatedAt: t,
    revision: 1,
    revisionNumber: 1,
    tags: (extra.tags ?? []).slice(0, 20),
    externalUrl: meta.url,
    version: meta.version,
    state: 'DRAFT',
    operationId,
    ...extra,
  };
}

/** 管理情報の登録と操作の確定。登録失敗時は、Drive の結果を保持したまま RECONCILE_REQUIRED にする */
async function commit(deps: ArtifactDeps, op: Operation, artifact: Artifact, externalFileId: string, result: Record<string, unknown>): Promise<void> {
  try {
    await deps.repo.putArtifact(artifact);
    await deps.repo.putOperation({ ...op, status: 'COMMITTED', externalFileId, artifactId: artifact.artifactId, result });
  } catch {
    await deps.repo.putOperation({ ...op, status: 'RECONCILE_REQUIRED', externalFileId }).catch(() => undefined);
    throw new OsError('RECONCILE_REQUIRED', 'Drive には反映されましたが、管理情報の登録に失敗しました。再同期が必要です');
  }
}

/**
 * 承認後に Drive 上で直接編集されていたら、承認を無効化する(REQ-DOC-003)。
 * 変更の検出は、承認時に保存した Drive のバージョンとの比較で行う。
 */
export async function reconcileApproval(repo: Repository, storage: WritableStorage, a: Artifact): Promise<Artifact> {
  if (a.state !== 'APPROVED') return a;
  const meta = await storage.stat(a.externalFileId);
  if (meta.version === a.approvedVersion) return a;
  const next: Artifact = { ...a, state: 'APPROVAL_INVALIDATED', version: meta.version, updatedAt: new Date().toISOString() };
  await repo.putArtifact(next);
  return next;
}

export type UpdateOutcome = { outcome: 'updated' | 'revision_created'; artifact: Artifact; reason?: string; original?: Artifact; duplicate: boolean };

/**
 * 更新。管理対象(OS に登録された成果物)の DRAFT で、expectedVersion が現在と一致するときだけ直接更新する。
 * 承認済み・承認無効・競合のときは、直接上書きせず新規の改訂版として保存する(ADR-OS-0014)。
 * 管理対象外のファイルは更新できない(人間による登録が必要)。
 */
export async function updateArtifact(deps: ArtifactDeps, input: UpdateInput): Promise<UpdateOutcome> {
  requireWrite(deps.grant, input.idempotencyKey);
  const { repo, storage, grant } = deps;
  const begun = await beginOperation(deps, input.idempotencyKey, 'update');
  if ('replay' in begun) {
    const a = begun.replay.artifact_id ? await repo.getArtifact(grant.tenantId, String(begun.replay.artifact_id)) : null;
    if (!a) throw new OsError('INVALID', '同じ idempotency_key が別の種類の操作で使われています');
    return { outcome: begun.replay.outcome === 'revision_created' ? 'revision_created' : 'updated', artifact: a, reason: begun.replay.reason as string | undefined, duplicate: true };
  }
  const { op } = begun;
  const fail = async (e: unknown): Promise<never> => {
    await repo.putOperation({ ...op, status: 'FAILED', error: e instanceof Error ? e.name : 'error' });
    throw e;
  };

  let current: Artifact;
  try {
    await storage.stat(input.documentId); // 範囲外・存在しない → NOT_FOUND(テナント・保存先の範囲を検証)
    const found = await repo.findArtifactByFile(grant.tenantId, input.documentId);
    if (!found) throw new OsError('FORBIDDEN', '管理対象外のファイルは更新できません(OS への登録が必要です)。新しい資料として save_document で保存してください');
    current = await reconcileApproval(repo, storage, found);
    if (current.state === 'SUPERSEDED') throw new OsError('INVALID', 'この資料は新しい改訂に置き換えられています。最新の改訂を取得してください');
  } catch (e) {
    return fail(e);
  }

  const revise = async (reason: string): Promise<UpdateOutcome> => {
    const n = current.revisionNumber + 1;
    const title = revisionTitle(current.title, n);
    let meta: ItemMeta;
    try {
      meta = await storage.create({ name: title, content: input.content, mimeType: current.mimeType });
    } catch (e) {
      return fail(e);
    }
    const artifact = newArtifact(deps, meta, op.id, { tags: current.tags, revisionOf: current.artifactId, revisionNumber: n });
    await commit(deps, op, artifact, meta.id, { ...view(artifact), outcome: 'revision_created', reason, original_document_id: current.externalFileId, duplicate: false });
    return { outcome: 'revision_created', artifact, reason, original: current, duplicate: false };
  };

  if (current.state !== 'DRAFT') return revise(`state:${current.state}`);

  let meta: ItemMeta;
  try {
    meta = await storage.update(input.documentId, input.content, input.expectedVersion);
  } catch (e) {
    if (e instanceof StorageError && e.code === 'CONFLICT') return revise('conflict');
    return fail(e);
  }
  const updated: Artifact = {
    ...current,
    version: meta.version,
    revision: current.revision + 1,
    updatedBy: grant.userId,
    updatedAt: (deps.now ?? (() => new Date()))().toISOString(),
  };
  await commit(deps, op, updated, meta.id, { ...view(updated), outcome: 'updated', duplicate: false });
  return { outcome: 'updated', artifact: updated, duplicate: false };
}

function revisionTitle(title: string, n: number): string {
  const dot = title.lastIndexOf('.');
  const base = dot > 0 ? title.slice(0, dot) : title;
  const ext = dot > 0 ? title.slice(dot) : '';
  return `${base.replace(/ \(改訂\d+\)$/, '')} (改訂${n})${ext}`;
}

/** 管理情報と、承認の状況(承認後の直接編集があれば無効化を反映)。本文は返さない */
export async function getDocumentInfo(deps: Pick<ArtifactDeps, 'repo' | 'storage' | 'grant'>, documentId: string): Promise<Record<string, unknown>> {
  const meta = await deps.storage.stat(documentId);
  const found = await deps.repo.findArtifactByFile(deps.grant.tenantId, documentId);
  if (!found) {
    return { managed: false, document_id: meta.id, title: meta.name, version: meta.version, note: '管理対象外のファイルです(更新はできません)' };
  }
  const a = await reconcileApproval(deps.repo, deps.storage, found);
  return { managed: true, ...view(a), version: meta.version, approved_version: a.approvedVersion, approved_at: a.approvedAt };
}

/** 承認(人間の操作)。MCP からは呼べない。承認時の Drive バージョンを保存する */
export async function approveArtifact(deps: { repo: Repository; storage: WritableStorage; user: User }, artifactId: string): Promise<Artifact> {
  const { repo, storage, user } = deps;
  if (user.status !== 'active' || (user.role !== 'owner' && user.role !== 'admin')) throw new OsError('FORBIDDEN', '承認できるのは管理者・オーナーのみです');
  const found = await repo.getArtifact(user.tenantId, artifactId);
  if (!found) throw new OsError('NOT_FOUND', '資料が見つかりません');
  const a = await reconcileApproval(repo, storage, found);
  if (a.state !== 'DRAFT' && a.state !== 'APPROVAL_INVALIDATED') throw new OsError('INVALID', `この状態(${a.state})の資料は承認できません`);
  const meta = await storage.stat(a.externalFileId);
  const t = new Date().toISOString();
  const approved: Artifact = { ...a, state: 'APPROVED', approvedVersion: meta.version, version: meta.version, approvedBy: user.id, approvedAt: t, updatedAt: t };
  await repo.putArtifact(approved);
  if (a.revisionOf) {
    const prev = await repo.getArtifact(user.tenantId, a.revisionOf);
    if (prev && prev.state !== 'SUPERSEDED') await repo.putArtifact({ ...prev, state: 'SUPERSEDED', updatedAt: t });
  }
  return approved;
}
