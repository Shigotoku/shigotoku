#!/usr/bin/env node
/**
 * `firebase auth:export` の JSON から、BuzzIt 対象 UID のみを残して auth:import 用ファイルを作る。
 * ローカル処理のみ（ネットワーク・GCP へは一切アクセスしない）。匿名ユーザーは除外。
 *
 * 用法:
 *   firebase auth:export auth-all.json --project shigotoku-prod        （旧は読取のみ）
 *   node scripts/filter-auth-export.mjs --in auth-all.json --uids uids.json --out auth-buzzit.json
 *
 * 出力ファイルにはパスワードハッシュが含まれる。暗号化ディスク上で扱い、作業後に安全に削除すること（Git 管理外）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { filterAuthUsers } from './lib/migration-core.mjs';

const { values: a } = parseArgs({ options: { in: { type: 'string' }, uids: { type: 'string' }, out: { type: 'string' } } });
if (!a.in || !a.uids || !a.out) {
  console.error('--in, --uids, --out が必要です');
  process.exit(1);
}
const exp = JSON.parse(readFileSync(a.in, 'utf8'));
const uids = new Set(JSON.parse(readFileSync(a.uids, 'utf8')));
const { users, stats } = filterAuthUsers(exp, uids);
writeFileSync(a.out, JSON.stringify({ users }, null, 2), { mode: 0o600 });
console.log(JSON.stringify(stats, null, 2)); // 件数のみ（メール等は出力しない）
