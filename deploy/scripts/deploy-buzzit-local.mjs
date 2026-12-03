#!/usr/bin/env node
/**
 * BuzzIt ローカルデプロイ（Windows / macOS 共通。Node 22 + firebase-tools が必要）
 *
 *   node scripts/deploy-buzzit-local.mjs --target <rules|api|app|scheduler> [--dry-run] [--allow-dirty] [--health-url URL]
 *
 * 実行順: 1 プロジェクト確認 → 2 Google認証確認 → 3 Git状態 → 4 型検査・テスト → 5 ビルド →
 *         6 承認（プロジェクトIDの手入力） → 7 デプロイ → 8 ヘルスチェック → 9 記録 → 10 ロールバック手順表示
 * 失敗した時点で中止（テスト失敗時はデプロイしない）。
 *
 * 安全:
 *  - 対象は shigotoku-buzzit-prod 固定。旧 shigotoku-prod 等が設定に混入していれば中止
 *  - サービスアカウント鍵(JSON)は使わない（gcloud / firebase のユーザー認証、または ADC のみ）
 *  - 初回は投稿・外部取得・AI・決済を停止（フラグが live 設定ならデプロイ中止）
 *  - scheduler は別工程。専用の確認フレーズが必要
 *  - 承認を自動化するオプション（--yes 等）は用意していない
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const deployDir = dirname(dirname(fileURLToPath(import.meta.url)));
const root = dirname(deployDir);
const PROJECT = 'shigotoku-buzzit-prod';
const LOG_DIR = join(deployDir, 'deploy-logs');
const LOG_FILE = join(LOG_DIR, 'buzzit-deploys.jsonl');

const { values: args } = parseArgs({
  options: {
    target: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    'allow-dirty': { type: 'boolean', default: false },
    'health-url': { type: 'string' },
  },
});

const TARGETS = {
  rules: { script: 'deploy:buzzit-rules', needsApi: false, needsApp: false, desc: 'Firestore/Storage ルール・インデックス' },
  api: { script: 'deploy:buzzit-api', needsApi: true, needsApp: false, desc: 'Functions: buzzitApi のみ（Scheduler 関数は含まない）' },
  app: { script: 'deploy:buzzit-app', needsApi: false, needsApp: true, desc: 'Hosting（フロント）' },
  scheduler: { script: 'deploy:buzzit-scheduler', needsApi: true, needsApp: false, desc: 'Scheduler 3関数（別承認。ジョブは作成後 PAUSED を確認）' },
};
const target = args.target;
if (!TARGETS[target]) die(`--target は ${Object.keys(TARGETS).join(' | ')} のいずれかです`);
const T = TARGETS[target];

function die(msg) {
  console.error(`\n✖ 中止: ${msg}`);
  process.exit(1);
}
function step(n, title) {
  console.log(`\n=== ${n}. ${title} ===`);
}
/** コマンド実行（Windows の npm.cmd / npx.cmd に対応するため shell: true） */
function run(cmd, { cwd = deployDir, capture = false, allowFail = false } = {}) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' });
  if (r.status !== 0 && !allowFail) die(`コマンド失敗: ${cmd}`);
  return capture ? (r.stdout ?? '').trim() : r.status;
}

console.log(`BuzzIt ローカルデプロイ  対象=${target}（${T.desc}）  プロジェクト=${PROJECT}${args['dry-run'] ? '  [DRY-RUN: デプロイしない]' : ''}`);

// 1. プロジェクトID確認
step(1, '対象プロジェクトIDの確認');
run('node scripts/assert-buzzit-project.mjs' + (T.needsApp ? ' --require-api-key' : ''));
const FLAGS = ['BUZZIT_PUBLISH_MODE', 'BUZZIT_EXTERNAL_READ_ENABLED', 'BUZZIT_AI_ENABLED', 'BUZZIT_BILLING_ENABLED'];
const live = FLAGS.filter((k) => {
  const v = (process.env[k] ?? '').trim().toLowerCase();
  return v !== '' && v !== 'off' && v !== 'false' && v !== '0';
});
if (live.length) die(`投稿・外部取得・AI・決済のフラグが有効設定です（${live.join(', ')}）。初回デプロイでは未設定にしてください`);
for (const f of ['.env', '.env.local', `.env.${PROJECT}`]) {
  const p = join(deployDir, 'functions', 'buzzit-api', f);
  if (existsSync(p) && FLAGS.some((k) => new RegExp(`^\\s*${k}\\s*=\\s*(?!off|false|0|\\s*$)`, 'im').test(readFileSync(p, 'utf8')))) {
    die(`${p} にフラグの有効設定があります`);
  }
}
console.log('✓ 設定ファイルは shigotoku-buzzit-prod のみ。外部副作用フラグは停止状態（未設定）。');

// 2. Google 認証アカウント
step(2, 'Google 認証アカウントの確認');
let account = '';
if (run('gcloud --version', { capture: true, allowFail: true })) {
  account = run('gcloud auth list --filter=status:ACTIVE --format="value(account)"', { capture: true, allowFail: true }).split(/\r?\n/)[0] ?? '';
}
const fbAccounts = run('npx --no-install firebase login:list', { capture: true, allowFail: true });
console.log(`gcloud アクティブアカウント: ${account || '(未確認 / gcloud 未導入)'}`);
console.log(`firebase ログイン: ${fbAccounts.split(/\r?\n/).find((l) => /Logged in as/i.test(l)) ?? '(未ログイン: firebase login を実行)'}`);
if (!account && !/Logged in as/i.test(fbAccounts)) die('Google 認証がありません（gcloud auth login / firebase login）。SA鍵は使用しません');
if (/\.json/i.test(process.env.GOOGLE_APPLICATION_CREDENTIALS ?? '') && !/authorized_user|external_account|impersonated/.test(safeRead(process.env.GOOGLE_APPLICATION_CREDENTIALS))) {
  die('GOOGLE_APPLICATION_CREDENTIALS がサービスアカウント鍵を指している可能性があります。鍵は使用しません');
}
function safeRead(p) {
  try { return readFileSync(p, 'utf8'); } catch { return ''; }
}

// 3. Git
step(3, 'Git の変更状況');
const sha = run('git rev-parse HEAD', { cwd: root, capture: true });
const short = sha.slice(0, 9);
const branch = run('git rev-parse --abbrev-ref HEAD', { cwd: root, capture: true });
const dirty = run('git status --porcelain', { cwd: root, capture: true });
console.log(`ブランチ: ${branch}  コミット: ${short}`);
if (dirty) {
  console.log(dirty.split(/\r?\n/).slice(0, 15).join('\n') + (dirty.split(/\r?\n/).length > 15 ? '\n…' : ''));
  if (!args['allow-dirty']) die('未コミットの変更があります。コミットしてから実行してください（記録するコミットIDと内容が一致しなくなるため）');
  console.log('⚠ --allow-dirty 指定: 記録に dirty=true を残します');
}
const upstream = run('git rev-list --left-right --count @{u}...HEAD', { cwd: root, capture: true, allowFail: true });
if (upstream) console.log(`upstream との差（behind ahead）: ${upstream}`);

// 4-5. 型検査・単体テスト・ビルド（失敗したら中止）
step(4, '型検査・静的検査・単体テスト');
const api = join(root, 'buzzit', 'api');
const app = join(root, 'buzzit', 'app');
run('npm run check', { cwd: api });
run('npm test', { cwd: api });
step(5, 'ビルド');
run('npm run build', { cwd: api });
if (T.needsApp) run('npm run build', { cwd: app }); // tsc -b を含む

// 6. 承認
step(6, '本番デプロイ前の承認');
console.log(`  プロジェクト : ${PROJECT}`);
console.log(`  対象         : ${target}（${T.desc}）`);
console.log(`  コミット     : ${short}${dirty ? ' (dirty)' : ''}  ブランチ: ${branch}`);
console.log(`  アカウント   : ${account || '(firebase ログイン)'}`);
if (args['dry-run']) {
  console.log('\n[DRY-RUN] ここまで成功。デプロイはしません。');
  printRollback(target);
  process.exit(0);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
if ((await rl.question(`続行するには ${PROJECT} と入力: `)).trim() !== PROJECT) die('承認されませんでした');
if (target === 'scheduler') {
  console.log('\n⚠ Scheduler は別工程です。フラグが off でも関数が作成されます。作成直後に PAUSED を確認し、再開は別承認です。');
  if ((await rl.question('続行するには DEPLOY SCHEDULER と入力: ')).trim() !== 'DEPLOY SCHEDULER') die('承認されませんでした');
}
rl.close();

// 7. デプロイ（npm スクリプト内でも再度プロジェクト検査を行う）
step(7, 'デプロイ');
const startedAt = new Date().toISOString();
const code = run(`npm run ${T.script}`, { allowFail: true });

// 8. ヘルスチェック
step(8, 'ヘルスチェック');
let health = 'skipped';
if (code === 0 && (target === 'api' || target === 'app' || target === 'scheduler')) {
  const url = args['health-url'] ?? (target === 'app'
    ? `https://${PROJECT}.web.app/api/health`
    : `https://asia-northeast1-${PROJECT}.cloudfunctions.net/buzzitApi/health`);
  health = await healthCheck(url);
} else if (code === 0) {
  console.log('rules は HTTP ヘルスチェック対象外（Firebase Console / エミュレータで確認）。');
}

// 9. 記録
step(9, 'バージョン・実行日時・コミットIDの記録');
mkdirSync(LOG_DIR, { recursive: true });
const prev = existsSync(LOG_FILE)
  ? readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.target === target && r.result === 'success').pop()
  : null;
const apiVersion = JSON.parse(readFileSync(join(api, 'package.json'), 'utf8')).version;
const rec = { startedAt, finishedAt: new Date().toISOString(), project: PROJECT, target, version: apiVersion, commit: sha, branch, dirty: !!dirty, account: account || null, health, result: code === 0 ? 'success' : 'failed' };
appendFileSync(LOG_FILE, JSON.stringify(rec) + '\n');
console.log(`記録: ${LOG_FILE}\n${JSON.stringify(rec)}`);

// 10. ロールバック手順
printRollback(target, prev?.commit);
if (code !== 0) die('デプロイが失敗しました。上記ログを確認してください');
if (health !== 'ok' && health !== 'skipped') process.exit(2);

async function healthCheck(url) {
  console.log(`GET ${url}`);
  for (let i = 1; i <= 5; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        const e = body.effects ?? {};
        const safe = e.publishMode === 'off' && e.externalRead === false && e.ai === false && e.billing === false;
        console.log(`effects: ${JSON.stringify(e)}`);
        if (!safe) {
          console.error('✖ 外部副作用が停止状態ではありません。直ちに原因を確認してください（フラグ・環境変数）');
          return 'unsafe-effects';
        }
        console.log('✓ ヘルスチェックOK（投稿・外部取得・AI・決済は停止中）');
        return 'ok';
      }
      console.log(`  試行${i}: HTTP ${res.status}`);
    } catch (e) {
      console.log(`  試行${i}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  console.error('⚠ ヘルスチェック失敗（未公開 invoker・ルーティング未配備の可能性。app 未デプロイの段階では api の直URLを --health-url で指定）');
  return 'failed';
}

function printRollback(t, prevCommit) {
  step(10, 'ロールバック手順');
  const prevMsg = prevCommit ? `直前の成功コミット: ${prevCommit.slice(0, 9)}` : '直前の成功記録なし（deploy-logs を確認）';
  console.log(`${prevMsg}
- 共通: 旧コミットをチェックアウトして同じスクリプトを再実行
    git switch --detach <コミットID> && node scripts/deploy-buzzit-local.mjs --target ${t}
  （戻したら git switch - で元のブランチへ）`);
  if (t === 'app') console.log('- Hosting: Firebase Console → Hosting → リリース履歴 → 以前のバージョンを「ロールバック」（即時）');
  if (t === 'api') console.log('- Functions: 旧コミットで再デプロイ。緊急時は Cloud Run の buzzitapi → リビジョン → 前のリビジョンへトラフィック 100%');
  if (t === 'rules') console.log('- ルール: 旧コミットで再デプロイ（インデックスは追加のみで削除しないため戻し不要）');
  if (t === 'scheduler') console.log(`- Scheduler: 直ちに一時停止（再開は別承認）
    gcloud scheduler jobs pause <ジョブ名> --project ${PROJECT} --location asia-northeast1
- 旧環境(shigotoku-prod)の Scheduler は自動再開しない。新旧の同時稼働は禁止`);
  console.log('- DNS 切替前なら利用者影響なし。切替後の戻しは DNS を旧へ戻す（別承認）。');
}
