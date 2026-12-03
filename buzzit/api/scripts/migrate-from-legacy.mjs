#!/usr/bin/env node
/**
 * 旧 shigotoku-prod → 新 shigotoku-buzzit-prod の「選別移行」スクリプト。
 *
 * 安全設計:
 *   - 既定はドライラン。書込みは --apply と --confirm-target shigotoku-buzzit-prod の両方が必要
 *   - 旧への書込みは不可能（読取専用ラッパーのみ。db オブジェクトを外へ出さない）
 *   - 許可リスト方式。Runwith 等は読取もしない（最上位コレクション名の列挙のみ）
 *   - 未知のコレクション/サブコレクションは読まずに報告し、--apply を中止する
 *   - 認証は Application Default Credentials（gcloud auth application-default login / WIF）。鍵ファイルは使わない
 *   - レポートは件数とパスのみ（フィールド値・トークンは出力しない）
 *
 * 使い方（実行はまだ承認されていません）:
 *   node scripts/migrate-from-legacy.mjs --mode rehearsal
 *   node scripts/migrate-from-legacy.mjs --mode rehearsal --apply --confirm-target shigotoku-buzzit-prod
 *   node scripts/migrate-from-legacy.mjs --mode production --media-base https://app.buzzit.shigotoku.com --uids-out uids.json
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  SOURCE_PROJECT,
  TARGET_PROJECT,
  assetIdForObject,
  checkIntegrity,
  classifySubcollection,
  classifyTopLevel,
  collectUids,
  digest,
  transformDoc,
} from './lib/migration-core.mjs';

const { values: args } = parseArgs({
  options: {
    mode: { type: 'string' },
    apply: { type: 'boolean', default: false },
    'confirm-target': { type: 'string' },
    'media-base': { type: 'string' },
    'old-buckets': { type: 'string', default: `${SOURCE_PROJECT}.firebasestorage.app` },
    'new-bucket': { type: 'string', default: `${TARGET_PROJECT}.firebasestorage.app` },
    'include-ai-keys': { type: 'boolean', default: false },
    'max-docs': { type: 'string', default: '20000' },
    report: { type: 'string' },
    'uids-out': { type: 'string' },
  },
});

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

if (!['rehearsal', 'production'].includes(args.mode ?? '')) fail('--mode rehearsal|production が必要です');
const mode = args.mode;
const apply = args.apply;
if (apply && args['confirm-target'] !== TARGET_PROJECT) fail(`--apply には --confirm-target ${TARGET_PROJECT} が必要です`);
if (args['include-ai-keys'] && mode !== 'production') fail('--include-ai-keys は production モードのみ');
const mediaBase =
  args['media-base'] ?? (mode === 'production' ? 'https://app.buzzit.shigotoku.com' : `https://${TARGET_PROJECT}.web.app`);
const oldBuckets = args['old-buckets'].split(',').map((s) => s.trim()).filter(Boolean);
const maxDocs = Number(args['max-docs']);

// ---- 旧: 読取専用ラッパー（書込みメソッドを持たない） ----
class ReadOnlySource {
  #db;
  #storage;
  constructor(app) {
    this.#db = getFirestore(app);
    this.#storage = getStorage(app);
  }
  async rootCollectionNames() {
    return (await this.#db.listCollections()).map((c) => c.id);
  }
  async readCollection(path) {
    const snap = await this.#db.collection(path).get();
    return snap.docs.map((d) => ({ segments: d.ref.path.split('/'), data: d.data() }));
  }
  async subcollectionNames(docPath) {
    return (await this.#db.doc(docPath).listCollections()).map((c) => c.id);
  }
  async objectMetadata(bucket, path) {
    try {
      const [m] = await this.#storage.bucket(bucket).file(path).getMetadata();
      return m;
    } catch {
      return null;
    }
  }
  objectReadStream(bucket, path) {
    return this.#storage.bucket(bucket).file(path).createReadStream();
  }
}

// 認証は ADC。プロジェクトを明示して別アプリとして初期化する
const credential = applicationDefault();
const srcApp = initializeApp({ credential, projectId: SOURCE_PROJECT, storageBucket: oldBuckets[0] }, 'legacy-readonly');
const dstApp = initializeApp({ credential, projectId: TARGET_PROJECT, storageBucket: args['new-bucket'] }, 'target');
if (srcApp.options.projectId === dstApp.options.projectId) fail('移行元と移行先が同一です');
const source = new ReadOnlySource(srcApp);
const dstDb = getFirestore(dstApp);
const dstBucket = getStorage(dstApp).bucket(args['new-bucket']);

const report = {
  mode,
  apply,
  source: SOURCE_PROJECT,
  target: TARGET_PROJECT,
  topLevel: { allowed: [], excluded: [], protected: [], unknown: [] },
  blockers: [],
  perCollection: {},
  totals: { read: 0, written: 0, skippedIdentical: 0, sensitiveRemoved: 0, urlRewrites: 0 },
  holds: {},
  mediaObjects: 0,
  mediaMissing: [],
  integrityIssues: [],
  verifyMismatches: [],
};

// ---- 1) 最上位コレクションの分類（名前のみ。許可外は読まない） ----
const rootNames = await source.rootCollectionNames();
for (const name of rootNames) {
  report.topLevel[classifyTopLevel(name)].push(name);
}
if (report.topLevel.unknown.length) {
  report.blockers.push(`未知の最上位コレクション（読んでいません）: ${report.topLevel.unknown.join(', ')}`);
}

// ---- 2) 許可コレクションの再帰読取（未知のサブコレクションは読まず blocker） ----
const docs = [];
async function readTree(collectionPath) {
  const list = await source.readCollection(collectionPath);
  for (const d of list) {
    docs.push(d);
    if (docs.length > maxDocs) fail(`文書数が --max-docs (${maxDocs}) を超えました`);
    const docPath = d.segments.join('/');
    for (const sub of await source.subcollectionNames(docPath)) {
      const verdict = classifySubcollection(d.segments, sub);
      if (verdict === 'allowed') await readTree(`${docPath}/${sub}`);
      else report.blockers.push(`未知のサブコレクション（読んでいません）: ${docPath}/${sub}`);
    }
  }
}
for (const name of report.topLevel.allowed) {
  if (name === 'userAiKeys' && !(mode === 'production' && args['include-ai-keys'])) continue; // 暗号化済みAIキーは本番切替時のみ明示的に
  await readTree(name);
}
report.totals.read = docs.length;

// ---- 3) 変換 ----
const wanted = new Map(); // `${bucket}/${path}` -> { bucket, objectPath, assetId, ownerUid }
const transformed = docs.map((d) => {
  const ownerUid = d.segments[0] === 'users' ? d.segments[1] : null;
  const { data, stats } = transformDoc({
    segments: d.segments,
    data: d.data,
    mode,
    mediaBase,
    buckets: oldBuckets,
    onObject: (o) => {
      const key = `${o.bucket}/${o.objectPath}`;
      if (!wanted.has(key)) wanted.set(key, { ...o, ownerUid });
      else if (ownerUid && wanted.get(key).ownerUid && wanted.get(key).ownerUid !== ownerUid) {
        report.blockers.push(`メディアの所有者が競合: ${o.objectPath}`);
      }
    },
  });
  const col = d.segments.filter((_, i) => i % 2 === 0).join('/');
  const c = (report.perCollection[col] ??= { docs: 0 });
  c.docs += 1;
  report.totals.sensitiveRemoved += stats.sensitiveRemoved;
  report.totals.urlRewrites += stats.urlRewrites;
  for (const h of stats.holds) report.holds[h] = (report.holds[h] ?? 0) + 1;
  return { segments: d.segments, data };
});
for (const w of wanted.values()) if (!w.ownerUid) report.blockers.push(`メディアの所有者UIDを特定できません: ${w.objectPath}`);

// ---- 4) UID 導出・参照整合 ----
const uids = collectUids(docs);
report.uidCount = uids.size;
report.integrityIssues = checkIntegrity(docs, uids);
if (report.integrityIssues.length) report.blockers.push(`参照整合の問題 ${report.integrityIssues.length} 件`);
if (args['uids-out']) writeFileSync(args['uids-out'], JSON.stringify([...uids].sort(), null, 2), { mode: 0o600 });

// ---- 5) メディア（計画） ----
report.mediaObjects = wanted.size;
const mediaMeta = new Map();
for (const w of wanted.values()) {
  const m = await source.objectMetadata(w.bucket, w.objectPath);
  if (!m) report.mediaMissing.push(w.objectPath);
  else mediaMeta.set(`${w.bucket}/${w.objectPath}`, m);
}

// ---- 6) 書込み（--apply のときのみ。ブロッカーがあれば中止） ----
if (apply) {
  if (report.blockers.length) fail(`ブロッカーがあるため中止します:\n- ${report.blockers.join('\n- ')}`);

  // 競合確認（既存と同一ならスキップ、異なれば中止）
  const toWrite = [];
  for (let i = 0; i < transformed.length; i += 300) {
    const chunk = transformed.slice(i, i + 300);
    const refs = chunk.map((t) => dstDb.doc(t.segments.join('/')));
    const existing = await dstDb.getAll(...refs);
    existing.forEach((snap, j) => {
      if (!snap.exists) toWrite.push(chunk[j]);
      else if (digest(snap.data()) === digest(chunk[j].data)) report.totals.skippedIdentical += 1;
      else report.blockers.push(`移行先に異なる内容の文書が既にあります: ${chunk[j].segments.join('/')}`);
    });
  }
  if (report.blockers.length) fail(`競合のため中止します:\n- ${report.blockers.join('\n- ')}`);

  // メディア: オブジェクトコピー（旧は読取のみ）＋資産台帳の登録
  for (const w of wanted.values()) {
    const meta = mediaMeta.get(`${w.bucket}/${w.objectPath}`);
    if (!meta) continue;
    await new Promise((resolve, reject) => {
      source
        .objectReadStream(w.bucket, w.objectPath)
        .pipe(dstBucket.file(w.objectPath).createWriteStream({ contentType: meta.contentType, resumable: false, metadata: { cacheControl: 'private, no-store' } }))
        .on('finish', resolve)
        .on('error', reject);
    });
    const id = assetIdForObject(w.bucket, w.objectPath);
    await dstDb.doc(`mediaAssets/${id}`).set(
      { id, ownerUid: w.ownerUid, storagePath: w.objectPath, contentType: meta.contentType, declaredSize: Number(meta.size ?? 0), createdAt: new Date().toISOString(), migrated: true },
      { merge: false },
    );
  }

  // 文書の書込み（create: 既存なら失敗）
  for (let i = 0; i < toWrite.length; i += 400) {
    const batch = dstDb.batch();
    for (const t of toWrite.slice(i, i + 400)) batch.create(dstDb.doc(t.segments.join('/')), t.data);
    await batch.commit();
    report.totals.written += Math.min(400, toWrite.length - i);
  }

  // 検証: 書込み後に再読込してダイジェスト一致を確認
  for (let i = 0; i < transformed.length; i += 300) {
    const chunk = transformed.slice(i, i + 300);
    const snaps = await dstDb.getAll(...chunk.map((t) => dstDb.doc(t.segments.join('/'))));
    snaps.forEach((s, j) => {
      if (!s.exists || digest(s.data()) !== digest(chunk[j].data)) report.verifyMismatches.push(chunk[j].segments.join('/'));
    });
  }
}

const out = JSON.stringify(report, null, 2);
if (args.report) writeFileSync(args.report, out, { mode: 0o600 });
console.log(out);
if (report.verifyMismatches.length) process.exit(2);
if (apply === false && report.blockers.length) console.error('\n（ドライラン）ブロッカーあり。解消するまで --apply は実行できません。');
