// MCP v0 用の Bearer トークンを生成する。
// 平文トークンは「この画面にだけ」表示される。サーバーにはハッシュだけを設定する。
//   node scripts/gen-token.mjs <label>
import { createHash, randomBytes } from 'node:crypto';

const label = (process.argv[2] ?? 'cursor').replace(/[^a-zA-Z0-9_-]/g, '');
const token = `sgk_${randomBytes(32).toString('base64url')}`;
const hash = createHash('sha256').update(token).digest('hex');

console.log('--- 1. Cursor 側(環境変数 SHIGOTOKU_MCP_TOKEN に設定。Git・チャットに貼らない) ---');
console.log(token);
console.log('');
console.log('--- 2. サーバー側(環境変数 MCP_TOKEN_SHA256 に追加。ハッシュなので漏れても使えない) ---');
console.log(`${label}:${hash}`);
