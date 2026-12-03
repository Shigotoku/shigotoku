/**
 * メディア資産の管理と配信（Storage は非公開のまま）。
 *
 * - 非公開メディア: /api/media/a/{assetId} … 認証＋所有者/店舗メンバー検証。Cache-Control: private, no-store
 * - 外部公開メディア: /api/media/p/{publicId} … 推測困難な公開ID（256bit）。サーバー側で
 *   公開許可・期限・取消を検証。Cache-Control: public, max-age=300
 * - 任意の storagePath を指定した取得は不可（assetId / publicId の台帳経由のみ）
 * - 公開は期限付き（既定24時間、最大7日）。取消・削除が可能
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { APP_ORIGIN_DEFAULT_HOSTING, APP_ORIGIN_PRODUCTION } from '../config/gcp';

/** 配信を許可する形式（HTML/SVG などスクリプトを含みうる形式は含めない） */
export const SERVABLE_TYPES: ReadonlyMap<string, { video: boolean }> = new Map([
  ['image/jpeg', { video: false }],
  ['image/png', { video: false }],
  ['image/webp', { video: false }],
  ['image/gif', { video: false }],
  ['video/mp4', { video: true }],
  ['video/quicktime', { video: true }],
  ['video/webm', { video: true }],
]);

export const MAX_IMAGE_SERVE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_SERVE_BYTES = 32 * 1024 * 1024; // Functions 経由配信の上限。これ超は別途方式を検討
export const PUBLIC_CACHE_SECONDS = 300;
export const DEFAULT_PUBLIC_TTL_SECONDS = 24 * 60 * 60;
export const MAX_PUBLIC_TTL_SECONDS = 7 * 24 * 60 * 60;

const BUCKET_NAME = () => process.env.STORAGE_BUCKET ?? `${process.env.GCLOUD_PROJECT}.firebasestorage.app`;
export const getBucket = () => getStorage().bucket(BUCKET_NAME());

const assetsCol = () => getFirestore().collection('mediaAssets');
const linksCol = () => getFirestore().collection('mediaPublicLinks');

export interface MediaAsset {
  id: string;
  ownerUid: string;
  storeId?: string;
  storagePath: string;
  contentType: string;
  declaredSize?: number;
  createdAt: string;
  deletedAt?: string;
}

export interface AssetOwner {
  ownerUid: string;
  storeId?: string;
}

// ---------------------------------------------------------------- URL helpers

export function mediaBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.BUZZIT_MEDIA_BASE_URL ?? env.BUZZIT_APP_ORIGIN ?? APP_ORIGIN_PRODUCTION).replace(/\/+$/, '');
}

export const privateMediaUrl = (assetId: string, env?: NodeJS.ProcessEnv) => `${mediaBaseUrl(env)}/api/media/a/${assetId}`;
export const publicMediaUrl = (publicId: string, env?: NodeJS.ProcessEnv) => `${mediaBaseUrl(env)}/api/media/p/${publicId}`;

const ASSET_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const PUBLIC_ID_RE = /^[A-Za-z0-9_-]{43}$/;
export const isValidAssetId = (s: string) => ASSET_ID_RE.test(s);
export const isValidPublicId = (s: string) => PUBLIC_ID_RE.test(s);

function allowedHosts(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const hosts = new Set<string>();
  for (const o of [mediaBaseUrl(env), APP_ORIGIN_PRODUCTION, APP_ORIGIN_DEFAULT_HOSTING]) {
    try {
      hosts.add(new URL(o).host);
    } catch {
      /* ignore */
    }
  }
  return hosts;
}

/** 自サービスの非公開メディアURLなら assetId を返す */
export function assetIdFromUrl(raw: string, env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || !allowedHosts(env).has(u.host)) return null;
    const m = /^\/api\/media\/a\/([A-Za-z0-9_-]{16,64})$/.exec(u.pathname);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** 旧バケット/新バケットの直接URL（PAP により外部から取得不可）か */
export function isDirectBucketUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.host === 'storage.googleapis.com' || u.host.endsWith('.firebasestorage.app') || u.host === 'firebasestorage.googleapis.com';
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ registry

export async function registerAsset(input: AssetOwner & { storagePath: string; contentType: string; declaredSize?: number }): Promise<MediaAsset> {
  const id = randomBytes(18).toString('base64url');
  const asset: MediaAsset = {
    id,
    ownerUid: input.ownerUid,
    ...(input.storeId ? { storeId: input.storeId } : {}),
    storagePath: input.storagePath,
    contentType: input.contentType,
    ...(input.declaredSize !== undefined ? { declaredSize: input.declaredSize } : {}),
    createdAt: new Date().toISOString(),
  };
  await assetsCol().doc(id).set(asset);
  return asset;
}

export async function getAsset(id: string): Promise<MediaAsset | null> {
  if (!isValidAssetId(id)) return null;
  const snap = await assetsCol().doc(id).get();
  if (!snap.exists) return null;
  const data = snap.data() as Omit<MediaAsset, 'id'>;
  if (data.deletedAt) return null;
  return { id, ...data };
}

export type StoreRoleLookup = (storeId: string, uid: string) => Promise<unknown | null>;

/** テナント検証: 所有者、または資産に紐づく店舗のメンバー */
export async function canAccessAsset(uid: string, asset: MediaAsset, roleLookup: StoreRoleLookup): Promise<boolean> {
  if (asset.ownerUid === uid) return true;
  if (asset.storeId) return Boolean(await roleLookup(asset.storeId, uid));
  return false;
}

const hashId = (publicId: string) => createHash('sha256').update(publicId).digest('hex');

export function clampPublicTtl(ttlSeconds?: number): number {
  if (!Number.isFinite(ttlSeconds) || (ttlSeconds as number) <= 0) return DEFAULT_PUBLIC_TTL_SECONDS;
  return Math.min(Math.max(Math.floor(ttlSeconds as number), 60), MAX_PUBLIC_TTL_SECONDS);
}

export async function createPublicLink(asset: MediaAsset, ttlSeconds?: number): Promise<{ publicId: string; url: string; expiresAt: string }> {
  const publicId = randomBytes(32).toString('base64url'); // 43文字
  const expiresAt = new Date(Date.now() + clampPublicTtl(ttlSeconds) * 1000).toISOString();
  await linksCol().doc(hashId(publicId)).set({
    assetId: asset.id,
    ownerUid: asset.ownerUid,
    createdAt: new Date().toISOString(),
    expiresAt,
    revokedAt: null,
  });
  return { publicId, url: publicMediaUrl(publicId), expiresAt };
}

export async function revokePublicLinks(assetId: string): Promise<number> {
  const snap = await linksCol().where('assetId', '==', assetId).where('revokedAt', '==', null).get();
  const batch = getFirestore().batch();
  snap.docs.forEach((d) => batch.update(d.ref, { revokedAt: new Date().toISOString() }));
  if (!snap.empty) await batch.commit();
  return snap.size;
}

export async function deleteAsset(asset: MediaAsset): Promise<void> {
  await revokePublicLinks(asset.id);
  await getBucket().file(asset.storagePath).delete({ ignoreNotFound: true });
  await assetsCol().doc(asset.id).update({ deletedAt: new Date().toISOString(), deletedBy: FieldValue.serverTimestamp() });
}

export async function resolvePublicLink(publicId: string): Promise<MediaAsset | null> {
  if (!isValidPublicId(publicId)) return null;
  const snap = await linksCol().doc(hashId(publicId)).get();
  if (!snap.exists) return null;
  const link = snap.data() as { assetId: string; expiresAt: string; revokedAt: string | null };
  if (link.revokedAt) return null;
  if (new Date(link.expiresAt).getTime() <= Date.now()) return null;
  return getAsset(link.assetId);
}

export class MediaNotPublishableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaNotPublishableError';
  }
}

/**
 * 外部サービスへ渡す直前に呼ぶ。自サービスの非公開URLは「期限付きの公開URL」に変換し、
 * バケット直接URL（外部から取得不可）は拒否する。第三者の https URL はそのまま通す。
 */
export async function resolveMediaForExternal(
  uid: string,
  urls: string[] | undefined,
  roleLookup: StoreRoleLookup,
  ttlSeconds?: number,
): Promise<string[] | undefined> {
  if (!urls?.length) return urls;
  const out: string[] = [];
  for (const url of urls) {
    const assetId = assetIdFromUrl(url);
    if (assetId) {
      const asset = await getAsset(assetId);
      if (!asset) throw new MediaNotPublishableError('メディアが見つからないか、削除されています');
      if (!(await canAccessAsset(uid, asset, roleLookup))) throw new MediaNotPublishableError('このメディアを公開する権限がありません');
      out.push((await createPublicLink(asset, ttlSeconds)).url);
    } else if (isDirectBucketUrl(url)) {
      throw new MediaNotPublishableError('旧形式のストレージURLは外部公開できません。メディアを再アップロードしてください');
    } else {
      out.push(url);
    }
  }
  return out;
}

// ---------------------------------------------------------------- rate limit

interface Bucket {
  count: number;
  resetAt: number;
}
const buckets = new Map<string, Bucket>();

/** インスタンス内の簡易レート制限（best-effort）。超過なら残り秒数を返す */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): number | null {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    if (buckets.size > 5000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  b.count += 1;
  return b.count > limit ? Math.ceil((b.resetAt - now) / 1000) : null;
}

export function clientKey(req: Request): string {
  const fwd = req.header('x-forwarded-for')?.split(',')[0]?.trim();
  return fwd || req.ip || 'unknown';
}

// ----------------------------------------------------------------- streaming

export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (!suffix) return 'invalid';
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'invalid';
  return { start, end };
}

export async function serveAsset(req: Request, res: Response, asset: MediaAsset, cacheControl: string, crossOrigin: boolean): Promise<void> {
  const file = getBucket().file(asset.storagePath);
  let meta;
  try {
    [meta] = await file.getMetadata();
  } catch {
    res.status(404).json({ error: 'メディアが見つかりません' });
    return;
  }
  const contentType = String(meta.contentType ?? '').split(';')[0].trim().toLowerCase();
  const kind = SERVABLE_TYPES.get(contentType);
  if (!kind) {
    res.status(415).json({ error: '配信できない形式です' });
    return;
  }
  const size = Number(meta.size ?? 0);
  if (!size || size > (kind.video ? MAX_VIDEO_SERVE_BYTES : MAX_IMAGE_SERVE_BYTES)) {
    res.status(413).json({ error: 'ファイルサイズが配信上限を超えています' });
    return;
  }

  const etag = `"${meta.md5Hash ?? meta.generation ?? size}"`;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', crossOrigin ? 'cross-origin' : 'same-origin');

  if (req.header('if-none-match') === etag) {
    res.status(304).end();
    return;
  }

  const range = parseRange(req.header('range'), size);
  if (range === 'invalid') {
    res.status(416).setHeader('Content-Range', `bytes */${size}`);
    res.end();
    return;
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  res.status(range ? 206 : 200);
  if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.setHeader('Content-Length', String(end - start + 1));

  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = file.createReadStream({ start, end });
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}
