import { randomUUID } from 'crypto';
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from './repurpose';
import { getBucket, privateMediaUrl, registerAsset, type AssetOwner } from './mediaAssets';

function safeFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  const safeBase = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 80) || 'file';
  const safeExt = ext.replace(/[^a-zA-Z0-9._-]/g, '');
  return `${safeBase}${safeExt}`;
}

function buildStoragePath(fileName: string): string {
  return `uploads/${new Date().toISOString().slice(0, 10)}/${randomUUID()}-${safeFileName(fileName)}`;
}

/**
 * バッファを非公開バケットへ保存し、資産台帳に登録する。
 * `publicUrl` は後方互換のキー名で、値は「非公開メディアURL」（/api/media/a/{assetId}、要認証）。
 * 外部サービスへ渡す際は publish 直前に resolveMediaForExternal が期限付き公開URLへ変換する。
 */
export async function uploadBufferToGcp(
  buffer: Buffer,
  fileName: string,
  contentType: string,
  owner: AssetOwner,
): Promise<{ storagePath: string; publicUrl: string; mediaUrl: string; assetId: string }> {
  const storagePath = buildStoragePath(fileName);
  await getBucket().file(storagePath).save(buffer, {
    contentType,
    resumable: false,
    metadata: { cacheControl: 'private, no-store' },
  });
  const asset = await registerAsset({ ...owner, storagePath, contentType, declaredSize: buffer.length });
  const mediaUrl = privateMediaUrl(asset.id);
  return { storagePath, publicUrl: mediaUrl, mediaUrl, assetId: asset.id };
}

/**
 * 署名付きアップロードURL（15分・対象オブジェクト固定・Content-Type 固定・サイズ上限つき）。
 * クライアントは uploadHeaders をそのまま付けて PUT する。ブラウザから直接 PUT する場合は
 * バケットの CORS（必要オリジン・PUT・上記ヘッダーのみ）が必要。
 */
export async function createSignedUploadUrl(fileName: string, contentType: string, owner: AssetOwner) {
  const storagePath = buildStoragePath(fileName);
  const maxBytes = contentType.startsWith('video/') ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  const lengthRange = `0,${maxBytes}`;

  const file = getBucket().file(storagePath);
  const [uploadUrl] = await file.getSignedUrl({
    version: 'v4',
    action: 'write',
    expires: Date.now() + 15 * 60 * 1000,
    contentType,
    extensionHeaders: { 'x-goog-content-length-range': lengthRange },
  });

  const asset = await registerAsset({ ...owner, storagePath, contentType });
  const mediaUrl = privateMediaUrl(asset.id);
  return {
    uploadUrl,
    storagePath,
    publicUrl: mediaUrl,
    mediaUrl,
    assetId: asset.id,
    uploadHeaders: { 'Content-Type': contentType, 'x-goog-content-length-range': lengthRange },
  };
}
