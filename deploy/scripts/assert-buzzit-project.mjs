// BuzzIt 専用デプロイの安全確認。誤って旧プロジェクト/他プロダクトへ配備しないための事前チェック。
// 失敗時は非ゼロ終了。ネットワーク・GCP へはアクセスしない（設定ファイルのみ検査）。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(dirname(fileURLToPath(import.meta.url)));
const EXPECTED = 'shigotoku-buzzit-prod';
const FORBIDDEN = ['shigotoku-prod', 'shigotoku-runwith-prod', 'shigotoku-shapeit-prod', 'shigotoku-clipit-prod-ad9ee'];
const errors = [];

const rc = JSON.parse(readFileSync(join(dir, '.firebaserc'), 'utf8'));
if (rc.projects?.buzzit !== EXPECTED) errors.push(`.firebaserc の buzzit エイリアスが ${EXPECTED} ではありません: ${rc.projects?.buzzit}`);
if (rc.projects?.web !== 'shigotoku-prod') errors.push('.firebaserc の web エイリアスが共有Web用 shigotoku-prod ではありません');

const cfg = JSON.parse(readFileSync(join(dir, 'firebase.buzzit.json'), 'utf8'));
const raw = JSON.stringify(cfg);
for (const f of FORBIDDEN) if (raw.includes(f)) errors.push(`firebase.buzzit.json に禁止プロジェクト ${f} が含まれています`);
const sites = (cfg.hosting ?? []).map((h) => h.site ?? h.target);
if (sites.length !== 1 || sites[0] !== EXPECTED) errors.push(`hosting は site=${EXPECTED} のみ許可: ${JSON.stringify(sites)}`);
if (JSON.stringify((cfg.functions ?? []).map((f) => f.codebase)) !== '["buzzit-api"]') errors.push('functions は buzzit-api コードベースのみ許可');

const bc = readFileSync(join(dir, 'build.config.mjs'), 'utf8');
if (!bc.includes(`projectId: '${EXPECTED}'`)) errors.push('build.config.mjs の BUZZIT_FIREBASE.projectId が不正');
if (process.argv.includes('--require-api-key') && !process.env.BUZZIT_FIREBASE_API_KEY) errors.push('BUZZIT_FIREBASE_API_KEY が未設定です');

if (errors.length) {
  console.error('BuzzIt デプロイ前チェック失敗:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log(`assert-buzzit-project: OK（対象 ${EXPECTED}）`);
