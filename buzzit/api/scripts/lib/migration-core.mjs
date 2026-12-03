/**
 * 選別移行の純粋ロジック（I/O なし・単体テスト対象）。
 * 旧 shigotoku-prod → 新 shigotoku-buzzit-prod。許可リスト方式で、既定は拒否。
 */
import { createHash } from 'node:crypto';

export const SOURCE_PROJECT = 'shigotoku-prod';
export const TARGET_PROJECT = 'shigotoku-buzzit-prod';

/** 移行する最上位コレクション（許可リスト）。存在しなければ単にスキップ */
export const TOP_LEVEL_ALLOW = new Set([
  'users',
  'accounts',
  'stores',
  'personas',
  'oauthClients',
  'userAiKeys',
  'sharedInsightsReports',
  'admin_audit_log',
  'enterpriseInquiries',
  'tracking',
  'buzzit_invitation_tokens',
  'buzzit_account_invitation_tokens',
]);

/** 明示的に移行しない最上位コレクション（読取もしない）。runwith_* などは接頭辞で保護 */
export const TOP_LEVEL_EXCLUDE = new Set(['oauthStates', 'oauthCodes', 'systemState', 'mediaAssets', 'mediaPublicLinks']);
export const PROTECTED_PREFIXES = ['runwith_', 'shapeit', 'clipit', 'deckit', 'raiseit', 'wrapit', 'predeck', 'core', 'corporate'];

/** 親コレクションごとに許可するサブコレクション */
export const SUBCOLLECTION_ALLOW = {
  users: new Set([
    'metrics', 'posts', 'scheduled', 'slackIdeas', 'postInsights', 'insightsDaily', 'postingPlans', 'trends', 'abTests',
    'apiKeys', 'agentIdempotency', 'snsRules', 'postCandidates', 'prefs', 'usage', 'xSeries', 'xSeriesMeta',
    'xScheduleRules', 'xScheduleFires', 'hpbConversions', 'gbpTamperAlerts', 'gbpSnapshots', 'auditLogs', 'chatQueue',
    'couponRedemptions', 'coupons', 'ideaInbox', 'winningPatterns', 'lineFriends', 'lineSources', 'lineSteps',
    'lineStepProgress', 'lineTags', 'lineDeliveries', 'lineSourceClicks', 'lineSegments', 'lineRichMenus', 'lineRichMenus',
  ]),
  accounts: new Set(['members', 'invitations']),
  stores: new Set(['members', 'invitations']),
  personas: new Set(['members', 'accounts', 'auditLogs']),
  'users/*/xSeries': new Set(['items']),
};

/** 親パス（コレクション名、または users/* / xSeries 形式）を許可リストのキーに正規化 */
function subAllowKey(segments) {
  // segments は「親ドキュメントまでのパス」。例: ['users','u1'] / ['users','u1','xSeries','s1']
  if (segments.length === 2) return segments[0];
  if (segments.length === 4 && segments[0] === 'users' && segments[2] === 'xSeries') return 'users/*/xSeries';
  return null;
}

export function classifyTopLevel(name) {
  if (TOP_LEVEL_EXCLUDE.has(name)) return 'excluded';
  if (PROTECTED_PREFIXES.some((p) => name.startsWith(p))) return 'protected';
  if (TOP_LEVEL_ALLOW.has(name)) return 'allowed';
  return 'unknown';
}

export function classifySubcollection(parentDocSegments, name) {
  const key = subAllowKey(parentDocSegments);
  if (!key) return 'unknown';
  return SUBCOLLECTION_ALLOW[key]?.has(name) ? 'allowed' : 'unknown';
}

// ----------------------------------------------------------------------------- 機密・停止

export const SENSITIVE_FIELDS = new Set([
  'metaAccessToken', 'metaPageAccessToken', 'lineChannelAccessToken', 'lineChannelSecret', 'gbpAccessToken',
  'gbpRefreshToken', 'xApiKey', 'xApiSecret', 'xAccessToken', 'xAccessSecret', 'bufferApiKey', 'ayrshareProfileKey',
  'slackWebhookUrl', 'stripeCustomerId', 'paymentCustomerId',
]);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** 旧バケットの直接URLを検出する正規表現（ホストはバケット名ごとに生成） */
export function legacyUrlPatterns(buckets) {
  return buckets.flatMap((b) => {
    const e = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [
      new RegExp(`https://storage\\.googleapis\\.com/${e}/(uploads/[^\\s"'<>?#]+)`, 'g'),
      new RegExp(`https://firebasestorage\\.googleapis\\.com/v0/b/${e}/o/([^\\s"'<>?#]+)(?:\\?[^\\s"'<>]*)?`, 'g'),
    ];
  });
}

export function assetIdForObject(bucket, objectPath) {
  return `m${createHash('sha256').update(`${bucket}/${objectPath}`).digest('base64url').slice(0, 23)}`; // 24文字
}

/** 文字列中の旧バケットURLを、非公開メディアURL（/api/media/a/{assetId}）に書換える */
export function rewriteStringUrls(str, { buckets, mediaBase, onObject }) {
  let out = str;
  let count = 0;
  for (const re of legacyUrlPatterns(buckets)) {
    out = out.replace(re, (_m, p1) => {
      const bucket = buckets.find((b) => _m.includes(b));
      const objectPath = decodeURIComponent(p1);
      const id = assetIdForObject(bucket, objectPath);
      onObject?.({ bucket, objectPath, assetId: id });
      count += 1;
      return `${mediaBase.replace(/\/+$/, '')}/api/media/a/${id}`;
    });
  }
  return { value: out, count };
}

/** 値の再帰走査（文字列のみ書換え。DocumentReference は検出して失敗させる） */
export function deepMap(value, fn, path = '') {
  if (typeof value === 'string') return fn(value, path);
  if (Array.isArray(value)) return value.map((v, i) => deepMap(v, fn, `${path}[${i}]`));
  if (value && typeof value === 'object' && typeof value.path === 'string' && typeof value.firestore === 'object') {
    throw new Error(`DocumentReference 型のフィールドは移行できません: ${path}`);
  }
  if (isPlainObject(value)) {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = deepMap(v, fn, path ? `${path}.${k}` : k);
    return o;
  }
  return value; // Timestamp / GeoPoint / Bytes / number / boolean / null はそのまま
}

const HOLD_AT = (now) => now.toISOString();

/**
 * 1ドキュメントの変換。
 * - mode: 'rehearsal' は機密フィールドを除去。'production' は保持。
 * - 自動投稿・配信につながる状態は両モードで停止（pending/processing → draft など）。
 */
export function transformDoc({ segments, data, mode, mediaBase, buckets, onObject, now = new Date() }) {
  const stats = { sensitiveRemoved: 0, urlRewrites: 0, holds: [] };
  let out = { ...data };
  const colPath = segments.length % 2 === 1 ? segments : segments.slice(0, -1);
  const leaf = colPath[colPath.length - 1];
  const isUserDoc = segments.length === 2 && segments[0] === 'users';
  const underUser = segments[0] === 'users' && segments.length >= 4;

  if (mode === 'rehearsal') {
    for (const k of Object.keys(out)) {
      if (SENSITIVE_FIELDS.has(k)) {
        delete out[k];
        stats.sensitiveRemoved += 1;
      }
    }
  }

  // userAiKeys（暗号化済み）はリハーサルでは移さない（呼び出し側で除外）。
  if (isUserDoc && out.autoModeEnabled === true) {
    out.autoModeEnabled = false;
    out.migrationHold = { ...(out.migrationHold ?? {}), autoModeWasEnabled: true, at: HOLD_AT(now) };
    stats.holds.push('autoModeEnabled');
  }

  if (underUser && leaf === 'scheduled' && ['pending', 'processing'].includes(out.status)) {
    out.migrationHold = { reason: 'migration', originalStatus: out.status, originalScheduledAt: out.scheduledAt ?? null, at: HOLD_AT(now) };
    out.status = 'draft'; // 既存UI・型・クエリと互換（自動処理されず、画面で確認・再予約できる）
    stats.holds.push(`scheduled:${out.migrationHold.originalStatus}`);
  }

  if (underUser && leaf === 'xScheduleRules' && out.enabled === true) {
    out.enabled = false;
    out.migrationHold = { reason: 'migration', wasEnabled: true, at: HOLD_AT(now) };
    stats.holds.push('xScheduleRules:enabled');
  }

  if (underUser && leaf === 'lineStepProgress' && out.status === 'pending') {
    out.migrationHold = { reason: 'migration', originalStatus: 'pending', originalNextSendAt: out.nextSendAt ?? null, at: HOLD_AT(now) };
    out.status = 'cancelled';
    stats.holds.push('lineStepProgress:pending');
  }

  if (underUser && leaf === 'items' && segments[2] === 'xSeries' && out.status === 'publishing') {
    out.migrationHold = { reason: 'migration', originalStatus: 'publishing', at: HOLD_AT(now) };
    out.status = 'failed';
    out.errorMessage = '移行時に処理中だったため停止しました（内容を確認して再度予約してください）';
    stats.holds.push('xSeries.items:publishing');
  }

  out = deepMap(out, (s) => {
    const r = rewriteStringUrls(s, { buckets, mediaBase, onObject });
    stats.urlRewrites += r.count;
    return r.value;
  });

  out.migratedFrom = SOURCE_PROJECT;
  out.migratedAt = now;
  return { data: out, stats };
}

// ------------------------------------------------------------------------ UID / 整合性

/** BuzzIt に関係する UID を、BuzzIt データのみから導出する（Runwith 等は読まない） */
export function collectUids(docs) {
  const uids = new Set();
  for (const d of docs) {
    const [col, id, sub, subId] = d.segments;
    if (col === 'users' && d.segments.length === 2) uids.add(id);
    if (col === 'accounts' && d.segments.length === 2 && d.data.ownerUid) uids.add(d.data.ownerUid);
    if (['accounts', 'stores', 'personas'].includes(col) && sub === 'members' && subId) uids.add(subId);
    if (sub === 'members' && d.data.userId) uids.add(d.data.userId);
    if (col === 'stores' && d.segments.length === 2 && d.data.ownerId) uids.add(d.data.ownerId);
    if (col === 'personas' && d.segments.length === 2 && d.data.ownerUid) uids.add(d.data.ownerUid);
  }
  return uids;
}

export function checkIntegrity(docs, uids) {
  const issues = [];
  const ids = (col) => new Set(docs.filter((d) => d.segments.length === 2 && d.segments[0] === col).map((d) => d.segments[1]));
  const accounts = ids('accounts');
  const stores = ids('stores');
  const users = ids('users');
  for (const d of docs) {
    const p = d.segments.join('/');
    const [col, , sub, subId] = d.segments;
    if (sub === 'members' && subId && !uids.has(subId)) issues.push(`${p}: メンバーUIDが対象外`);
    if (col === 'users' && d.segments.length === 2) {
      for (const sid of d.data.storeIds ?? []) if (!stores.has(sid)) issues.push(`${p}: storeIds に存在しない店舗 ${sid}`);
      if (d.data.accountId && !accounts.has(d.data.accountId)) issues.push(`${p}: accountId が存在しない`);
    }
    if (col === 'stores' && d.segments.length === 2 && d.data.accountId && !accounts.has(d.data.accountId)) {
      issues.push(`${p}: accountId が存在しない`);
    }
    if (col === 'accounts' && d.segments.length === 2 && d.data.ownerUid && !users.has(d.data.ownerUid)) {
      issues.push(`${p}: ownerUid の users 文書が無い`);
    }
  }
  return issues;
}

// --------------------------------------------------------------------------- Auth

/**
 * `firebase auth:export` の JSON から、対象UIDのみを残す。
 * 匿名（メールも外部プロバイダも無い）は常に除外。PII は結果の統計に含めない（件数のみ）。
 */
export function filterAuthUsers(exportJson, uidSet) {
  const kept = [];
  const stats = { total: exportJson.users?.length ?? 0, kept: 0, droppedAnonymous: 0, droppedNotTarget: 0, missingTargets: 0, unverifiedPasswordUsers: 0 };
  const seen = new Set();
  for (const u of exportJson.users ?? []) {
    const anonymous = !u.email && !(u.providerUserInfo?.length);
    if (anonymous) {
      stats.droppedAnonymous += 1;
      continue;
    }
    if (!uidSet.has(u.localId)) {
      stats.droppedNotTarget += 1;
      continue;
    }
    seen.add(u.localId);
    if (u.passwordHash && !u.emailVerified) stats.unverifiedPasswordUsers += 1;
    kept.push(u);
  }
  stats.kept = kept.length;
  stats.missingTargets = [...uidSet].filter((id) => !seen.has(id)).length;
  return { users: kept, stats };
}

// -------------------------------------------------------------------------- 検証

/** Timestamp / Date / 数値などを安定化した JSON 文字列（検証用ダイジェスト） */
export function stableStringify(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v instanceof Date) return JSON.stringify({ $date: v.toISOString() });
  if (typeof v.toDate === 'function' && typeof v.seconds === 'number') return JSON.stringify({ $ts: [v.seconds, v.nanoseconds] });
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

export const digest = (data, ignore = ['migratedAt']) => {
  const copy = { ...data };
  for (const k of ignore) delete copy[k];
  return createHash('sha256').update(stableStringify(copy)).digest('hex');
};
