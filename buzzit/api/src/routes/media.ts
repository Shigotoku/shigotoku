import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth';
import { getUserRoleInStore } from '../services/stores';
import {
  PUBLIC_CACHE_SECONDS,
  canAccessAsset,
  clientKey,
  createPublicLink,
  deleteAsset,
  getAsset,
  isValidAssetId,
  isValidPublicId,
  rateLimit,
  resolvePublicLink,
  revokePublicLinks,
  serveAsset,
} from '../services/mediaAssets';

/** 配信: /api/media/a/{assetId}（認証）、/api/media/p/{publicId}（公開許可済みのみ） */
export const mediaServeRouter = Router();

mediaServeRouter.get('/a/:assetId', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const wait = rateLimit(`a:${req.uid}`, 300, 60_000);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      res.status(429).json({ error: 'リクエストが多すぎます' });
      return;
    }
    const assetId = String(req.params.assetId);
    const asset = isValidAssetId(assetId) ? await getAsset(assetId) : null;
    // 存在しない/権限なしは同じ 404（存在の推測を防ぐ）
    if (!asset || !(await canAccessAsset(req.uid!, asset, getUserRoleInStore))) {
      res.status(404).json({ error: 'メディアが見つかりません' });
      return;
    }
    await serveAsset(req, res, asset, 'private, no-store', false);
  } catch (err) {
    console.error('media private failed', err);
    if (!res.headersSent) res.status(500).json({ error: '配信に失敗しました' });
  }
});

mediaServeRouter.get('/p/:publicId', async (req, res) => {
  try {
    const wait = rateLimit(`p:${clientKey(req)}`, 120, 60_000);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      res.status(429).json({ error: 'リクエストが多すぎます' });
      return;
    }
    const publicId = String(req.params.publicId);
    const asset = isValidPublicId(publicId) ? await resolvePublicLink(publicId) : null;
    if (!asset) {
      res.status(404).json({ error: 'メディアが見つかりません' });
      return;
    }
    await serveAsset(req, res, asset, `public, max-age=${PUBLIC_CACHE_SECONDS}`, true);
  } catch (err) {
    console.error('media public failed', err);
    if (!res.headersSent) res.status(500).json({ error: '配信に失敗しました' });
  }
});

/** 管理: /v1/media/{assetId}/public（公開許可・取消）、DELETE /v1/media/{assetId}（削除） */
export const mediaManageRouter = Router();

async function loadOwned(req: AuthedRequest) {
  const assetId = String(req.params.assetId);
  const asset = isValidAssetId(assetId) ? await getAsset(assetId) : null;
  if (!asset || !(await canAccessAsset(req.uid!, asset, getUserRoleInStore))) return null;
  return asset;
}

mediaManageRouter.post('/:assetId/public', requireAuth, async (req: AuthedRequest, res) => {
  const asset = await loadOwned(req);
  if (!asset) {
    res.status(404).json({ error: 'メディアが見つかりません' });
    return;
  }
  const ttl = Number((req.body as { ttlSeconds?: number } | undefined)?.ttlSeconds);
  const link = await createPublicLink(asset, Number.isFinite(ttl) ? ttl : undefined);
  res.json({ publicUrl: link.url, expiresAt: link.expiresAt });
});

mediaManageRouter.delete('/:assetId/public', requireAuth, async (req: AuthedRequest, res) => {
  const asset = await loadOwned(req);
  if (!asset) {
    res.status(404).json({ error: 'メディアが見つかりません' });
    return;
  }
  const revoked = await revokePublicLinks(asset.id);
  res.json({ revoked });
});

mediaManageRouter.delete('/:assetId', requireAuth, async (req: AuthedRequest, res) => {
  const asset = await loadOwned(req);
  if (!asset) {
    res.status(404).json({ error: 'メディアが見つかりません' });
    return;
  }
  await deleteAsset(asset);
  res.json({ deleted: true });
});
