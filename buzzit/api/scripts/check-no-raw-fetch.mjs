#!/usr/bin/env node
/**
 * 静的検査: 外部 HTTP 呼び出しは config/effects.ts の effectFetch 経由のみ。
 * src 配下で生の `fetch(` を使っていたら失敗する（effects.ts 自身は除く）。
 * 併せて旧プロジェクト ID の直書きも検出する。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const allow = new Set(['config/effects.ts']);
const rawFetch = /(?<![A-Za-z0-9_.])fetch\s*\(/;
const legacy = /shigotoku-prod(?![a-z-])|shigotoku-buzzit-app/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) yield p;
  }
}

const problems = [];
for (const file of walk(root)) {
  const rel = relative(root, file).replaceAll('\\', '/');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    if (!allow.has(rel) && rawFetch.test(code)) problems.push(`${rel}:${i + 1} 生の fetch は禁止（effectFetch を使う）`);
    if (legacy.test(code)) problems.push(`${rel}:${i + 1} 旧プロジェクトの直書き`);
  });
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('check-no-raw-fetch: OK');
