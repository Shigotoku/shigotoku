import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assetIdForObject,
  checkIntegrity,
  classifySubcollection,
  classifyTopLevel,
  collectUids,
  deepMap,
  digest,
  filterAuthUsers,
  rewriteStringUrls,
  transformDoc,
} from './migration-core.mjs';

const OLD = 'shigotoku-prod.firebasestorage.app';
const BASE = 'https://shigotoku-buzzit-prod.web.app';
const NOW = new Date('2026-12-04T00:00:00Z');
const t = (segments, data, mode = 'rehearsal', onObject) =>
  transformDoc({ segments, data, mode, mediaBase: BASE, buckets: [OLD], onObject, now: NOW });

describe('許可リスト', () => {
  it('Runwith・ShapeIt・Core 等は保護、一時データは除外、未知は未知', () => {
    assert.equal(classifyTopLevel('users'), 'allowed');
    assert.equal(classifyTopLevel('runwith_users'), 'protected');
    assert.equal(classifyTopLevel('runwith_companies'), 'protected');
    assert.equal(classifyTopLevel('shapeit_projects'), 'protected');
    assert.equal(classifyTopLevel('oauthStates'), 'excluded');
    assert.equal(classifyTopLevel('systemState'), 'excluded');
    assert.equal(classifyTopLevel('something_new'), 'unknown');
  });

  it('サブコレクション: 許可リスト外は unknown', () => {
    assert.equal(classifySubcollection(['users', 'u1'], 'scheduled'), 'allowed');
    assert.equal(classifySubcollection(['users', 'u1'], 'mystery'), 'unknown');
    assert.equal(classifySubcollection(['users', 'u1', 'xSeries', 's1'], 'items'), 'allowed');
    assert.equal(classifySubcollection(['stores', 's1'], 'members'), 'allowed');
    assert.equal(classifySubcollection(['stores', 's1'], 'x'), 'unknown');
    assert.equal(classifySubcollection(['accounts', 'a1', 'members', 'm1'], 'x'), 'unknown');
  });
});

describe('機密除去・停止（pending/processing/過去の予約は自動投稿しない）', () => {
  it('リハーサルでは機密フィールドを除去、本番切替では保持', () => {
    const data = { plan: 'pro', metaAccessToken: 'x', lineChannelAccessToken: 'y', slackWebhookUrl: 'z', stripeCustomerId: 'c' };
    const r = t(['users', 'u1'], data, 'rehearsal');
    assert.deepEqual(Object.keys(r.data).filter((k) => /token|webhook|customer/i.test(k)), []);
    assert.equal(r.stats.sensitiveRemoved, 4);
    const p = t(['users', 'u1'], data, 'production');
    assert.equal(p.data.metaAccessToken, 'x');
    assert.equal(p.stats.sensitiveRemoved, 0);
  });

  it('autoModeEnabled は両モードで false にし、元の状態を記録', () => {
    for (const mode of ['rehearsal', 'production']) {
      const r = t(['users', 'u1'], { autoModeEnabled: true }, mode);
      assert.equal(r.data.autoModeEnabled, false);
      assert.equal(r.data.migrationHold.autoModeWasEnabled, true);
    }
  });

  it('scheduled の pending/processing は draft（既存の型・UIと互換）に保留し、元情報を保持', () => {
    for (const status of ['pending', 'processing']) {
      const r = t(['users', 'u1', 'scheduled', 'j1'], { status, scheduledAt: '2020-01-01T00:00:00Z', publishMode: 'meta' });
      assert.equal(r.data.status, 'draft');
      assert.equal(r.data.migrationHold.originalStatus, status);
      assert.equal(r.data.migrationHold.originalScheduledAt, '2020-01-01T00:00:00Z');
      assert.equal(r.data.publishMode, 'meta');
    }
  });

  it('scheduled の published/failed/draft/pending_approval は状態を変えない（履歴の維持）', () => {
    for (const status of ['published', 'notified', 'failed', 'draft', 'pending_approval']) {
      assert.equal(t(['users', 'u1', 'scheduled', 'j1'], { status }).data.status, status);
    }
  });

  it('xScheduleRules は無効化、lineStepProgress の pending は cancelled、publishing は failed', () => {
    assert.equal(t(['users', 'u1', 'xScheduleRules', 'r1'], { enabled: true }).data.enabled, false);
    const lp = t(['users', 'u1', 'lineStepProgress', 'p1'], { status: 'pending', nextSendAt: 'x' });
    assert.equal(lp.data.status, 'cancelled');
    assert.equal(lp.data.migrationHold.originalStatus, 'pending');
    const it2 = t(['users', 'u1', 'xSeries', 's1', 'items', 'i1'], { status: 'publishing' });
    assert.equal(it2.data.status, 'failed');
  });

  it('冪等性情報（xScheduleFires / agentIdempotency）は内容を変えずに移行', () => {
    const f = t(['users', 'u1', 'xScheduleFires', 'r1_0900'], { firedAt: 'x', itemId: 'i' });
    assert.equal(f.data.firedAt, 'x');
    assert.equal(f.data.itemId, 'i');
    assert.equal(f.stats.holds.length, 0);
  });

  it('移行メタデータを付与', () => {
    const r = t(['accounts', 'a1'], { plan: 'pro' });
    assert.equal(r.data.migratedFrom, 'shigotoku-prod');
    assert.equal(r.data.migratedAt, NOW);
  });
});

describe('メディアURL書換え', () => {
  it('旧バケットURLを非公開メディアURLへ（決定的ID）', () => {
    const seen = [];
    const u = `https://storage.googleapis.com/${OLD}/uploads/2026-05-01/abc-photo.png`;
    const r = rewriteStringUrls(`見て ${u} です`, { buckets: [OLD], mediaBase: BASE, onObject: (o) => seen.push(o) });
    const id = assetIdForObject(OLD, 'uploads/2026-05-01/abc-photo.png');
    assert.equal(id.length, 24);
    assert.equal(r.value, `見て ${BASE}/api/media/a/${id} です`);
    assert.equal(r.count, 1);
    assert.equal(seen[0].objectPath, 'uploads/2026-05-01/abc-photo.png');
  });

  it('配列・入れ子も書換え。無関係なURLは変更しない', () => {
    const doc = { mediaUrls: [`https://storage.googleapis.com/${OLD}/uploads/d/x.jpg`, 'https://example.com/a.png'], nested: { u: 'https://example.com' } };
    const r = t(['users', 'u1', 'scheduled', 'j1'], { ...doc, status: 'published' });
    assert.match(r.data.mediaUrls[0], new RegExp(`^${BASE}/api/media/a/`));
    assert.equal(r.data.mediaUrls[1], 'https://example.com/a.png');
    assert.equal(r.data.nested.u, 'https://example.com');
    assert.equal(r.stats.urlRewrites, 1);
  });

  it('DocumentReference 型は移行不可として失敗', () => {
    const ref = { path: 'users/u1', firestore: {} };
    assert.throws(() => deepMap({ a: ref }, (s) => s));
  });
});

describe('UID・参照整合', () => {
  const docs = [
    { segments: ['users', 'u1'], data: { storeIds: ['s1'] } },
    { segments: ['users', 'u2'], data: {} },
    { segments: ['accounts', 'a1'], data: { ownerUid: 'u1' } },
    { segments: ['accounts', 'a1', 'members', 'u1'], data: { userId: 'u1' } },
    { segments: ['stores', 's1'], data: { accountId: 'a1' } },
    { segments: ['stores', 's1', 'members', 'u2'], data: { userId: 'u2' } },
    { segments: ['personas', 'p1', 'members', 'u1'], data: {} },
  ];
  it('BuzzIt データのみから UID を導出', () => {
    assert.deepEqual([...collectUids(docs)].sort(), ['u1', 'u2']);
  });
  it('整合していれば問題なし', () => assert.deepEqual(checkIntegrity(docs, collectUids(docs)), []));
  it('壊れた参照を検出', () => {
    const bad = [...docs, { segments: ['stores', 's9'], data: { accountId: 'nope' } }, { segments: ['accounts', 'a2'], data: { ownerUid: 'ghost' } }];
    const issues = checkIntegrity(bad, collectUids(bad));
    assert.ok(issues.some((i) => i.includes('stores/s9')));
    assert.ok(issues.some((i) => i.includes('accounts/a2')));
  });
});

describe('Auth エクスポートの絞込み', () => {
  const exp = {
    users: [
      { localId: 'u1', email: 'a@example.com', emailVerified: true, passwordHash: 'h', providerUserInfo: [{ providerId: 'password' }] },
      { localId: 'u2', email: 'b@example.com', emailVerified: false, passwordHash: 'h', providerUserInfo: [{ providerId: 'password' }] },
      { localId: 'rw1', email: 'runwith@example.com', emailVerified: true, providerUserInfo: [{ providerId: 'google.com' }] },
      { localId: 'anon1', providerUserInfo: [] },
      { localId: 'u1', email: 'dup@example.com', providerUserInfo: [] }, // 重複は想定外だが匿名でないので保持される
    ],
  };
  it('対象UIDのみ残し、Runwith・匿名は除外。件数のみ報告', () => {
    const r = filterAuthUsers({ users: exp.users.slice(0, 4) }, new Set(['u1', 'u2', 'u3']));
    assert.deepEqual(r.users.map((u) => u.localId), ['u1', 'u2']);
    assert.equal(r.stats.droppedAnonymous, 1);
    assert.equal(r.stats.droppedNotTarget, 1);
    assert.equal(r.stats.missingTargets, 1); // u3 が Auth に無い
    assert.equal(r.stats.unverifiedPasswordUsers, 1);
    assert.ok(!JSON.stringify(r.stats).includes('@'));
  });
});

describe('検証ダイジェスト', () => {
  it('キー順に依存せず、migratedAt は無視', () => {
    assert.equal(digest({ a: 1, b: { c: 2 }, migratedAt: new Date() }), digest({ b: { c: 2 }, a: 1, migratedAt: new Date(0) }));
    assert.notEqual(digest({ a: 1 }), digest({ a: 2 }));
  });
});

describe('実測反映（旧環境の小規模データ）', () => {
  it('Auth: UID・プロバイダー・カスタムクレーム・パスワードハッシュを加工せず保持', () => {
    const u = { localId: 'u1', email: 'a@example.com', emailVerified: true, passwordHash: 'h', salt: 's', customAttributes: '{"role":"admin"}', providerUserInfo: [{ providerId: 'google.com' }, { providerId: 'password' }] };
    const r = filterAuthUsers({ users: [u] }, new Set(['u1']));
    assert.deepEqual(r.users[0], u);
  });
  it('agentIdempotency は許可リスト対象で内容を変えずに移行', () => {
    assert.equal(classifySubcollection(['users', 'u1'], 'agentIdempotency'), 'allowed');
    const r = t(['users', 'u1', 'agentIdempotency', 'k1'], { key: 'k', result: { ok: true } });
    assert.deepEqual(r.data.result, { ok: true });
    assert.equal(r.stats.holds.length, 0);
  });
  it('published / failed の予約は状態を維持（自動再投稿しない）', () => {
    for (const status of ['published', 'failed']) assert.equal(t(['users', 'u1', 'scheduled', 'j'], { status }).data.status, status);
  });
});