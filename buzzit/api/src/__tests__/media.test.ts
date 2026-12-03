import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_PUBLIC_TTL_SECONDS,
  SERVABLE_TYPES,
  assetIdFromUrl,
  canAccessAsset,
  clampPublicTtl,
  isDirectBucketUrl,
  isValidAssetId,
  isValidPublicId,
  parseRange,
  publicMediaUrl,
  rateLimit,
  type MediaAsset,
} from '../services/mediaAssets';

const asset = (o: Partial<MediaAsset> = {}): MediaAsset => ({
  id: 'A'.repeat(24),
  ownerUid: 'owner-1',
  storagePath: 'uploads/2026-01-01/x.png',
  contentType: 'image/png',
  createdAt: '2026-01-01T00:00:00Z',
  ...o,
});

describe('media: ID 検証（任意パス取得の禁止）', () => {
  it('assetId / publicId の形式', () => {
    assert.equal(isValidAssetId('A'.repeat(24)), true);
    assert.equal(isValidAssetId('../etc/passwd'), false);
    assert.equal(isValidAssetId('uploads/2026/x.png'), false);
    assert.equal(isValidPublicId('a'.repeat(43)), true);
    assert.equal(isValidPublicId('a'.repeat(42)), false);
    assert.equal(isValidPublicId('a'.repeat(42) + '/'), false);
  });

  it('assetIdFromUrl は許可ホストの /api/media/a/ のみ受理', () => {
    const id = 'B'.repeat(24);
    assert.equal(assetIdFromUrl(`https://app.buzzit.shigotoku.com/api/media/a/${id}`, {}), id);
    assert.equal(assetIdFromUrl(`https://shigotoku-buzzit-prod.web.app/api/media/a/${id}`, {}), id);
    assert.equal(assetIdFromUrl(`https://evil.example/api/media/a/${id}`, {}), null);
    assert.equal(assetIdFromUrl(`http://app.buzzit.shigotoku.com/api/media/a/${id}`, {}), null);
    assert.equal(assetIdFromUrl(`https://app.buzzit.shigotoku.com/api/media/a/${id}/../x`, {}), null);
    assert.equal(assetIdFromUrl(`https://app.buzzit.shigotoku.com/api/media/p/${id}`, {}), null);
  });

  it('バケット直接URLは外部公開不可として検出', () => {
    assert.equal(isDirectBucketUrl('https://storage.googleapis.com/b/uploads/x.png'), true);
    assert.equal(isDirectBucketUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y'), true);
    assert.equal(isDirectBucketUrl('https://example.com/a.png'), false);
  });

  it('公開URLは基準URL + /api/media/p/{id}', () => {
    assert.equal(publicMediaUrl('x'.repeat(43), { BUZZIT_MEDIA_BASE_URL: 'https://h.example/' } as NodeJS.ProcessEnv), `https://h.example/api/media/p/${'x'.repeat(43)}`);
  });
});

describe('media: 形式・TTL・Range・レート制限', () => {
  it('HTML/SVG は配信不可', () => {
    for (const t of ['text/html', 'image/svg+xml', 'application/javascript', 'application/pdf']) assert.equal(SERVABLE_TYPES.has(t), false, t);
    assert.equal(SERVABLE_TYPES.has('image/png'), true);
  });

  it('公開TTLは 60秒〜7日にクランプ、無効値は既定', () => {
    assert.equal(clampPublicTtl(undefined), 24 * 3600);
    assert.equal(clampPublicTtl(-5), 24 * 3600);
    assert.equal(clampPublicTtl(5), 60);
    assert.equal(clampPublicTtl(10 ** 9), MAX_PUBLIC_TTL_SECONDS);
  });

  it('Range 解析', () => {
    assert.equal(parseRange(undefined, 100), null);
    assert.deepEqual(parseRange('bytes=0-9', 100), { start: 0, end: 9 });
    assert.deepEqual(parseRange('bytes=90-', 100), { start: 90, end: 99 });
    assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
    assert.deepEqual(parseRange('bytes=50-500', 100), { start: 50, end: 99 });
    assert.equal(parseRange('bytes=100-120', 100), 'invalid');
    assert.equal(parseRange('bytes=9-1', 100), 'invalid');
    assert.equal(parseRange('bytes=0-1,5-9', 100), 'invalid');
    assert.equal(parseRange('items=0-1', 100), 'invalid');
  });

  it('レート制限', () => {
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) assert.equal(rateLimit('k1', 3, 60_000, now), null);
    assert.ok((rateLimit('k1', 3, 60_000, now) ?? 0) > 0);
    assert.equal(rateLimit('k1', 3, 60_000, now + 61_000), null);
  });
});

describe('media: テナント検証', () => {
  const lookup = async (storeId: string, uid: string) => (storeId === 's1' && uid === 'member-1' ? { role: 'staff' } : null);
  it('所有者は可', async () => assert.equal(await canAccessAsset('owner-1', asset(), lookup), true));
  it('他人は不可', async () => assert.equal(await canAccessAsset('other', asset(), lookup), false));
  it('同じ店舗のメンバーは可', async () => assert.equal(await canAccessAsset('member-1', asset({ storeId: 's1' }), lookup), true));
  it('別店舗のメンバーは不可', async () => assert.equal(await canAccessAsset('member-1', asset({ storeId: 's2' }), lookup), false));
});
