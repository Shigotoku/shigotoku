// ローカル確認用(メモリ上のデータ・簡易ログイン)。本番では使わない。
//   node apps/server/src/dev-os.ts   → http://localhost:8787
//   /dev/login?user=u1 でログインし、MCP クライアントから http://localhost:8787/mcp に接続する
import { createHash } from 'node:crypto';
import { DEFAULT_OPERATOR_POLICY } from '@shigotoku-os/core';
import { MemoryDriveClient, ScopedStorage } from '@shigotoku-os/storage';
import { MemoryRepository } from './domain.ts';
import { ShigotokuOAuthProvider } from './oauth.ts';
import { DevIdentityProvider, createOsApp, listen } from './os-app.ts';

const port = Number(process.env.PORT ?? 8787);
const base = `http://localhost:${port}`;
const mcpUrl = new URL(`${base}/mcp`);

const repo = new MemoryRepository();
repo.tenants.set('demo', { id: 'demo', name: 'デモ会社', status: 'active', monthlyOpLimit: 10_000, contractedApps: ['buzzit', 'clipit', 'runwith'], seatLimit: 10 });
repo.users.set('u1', { id: 'u1', tenantId: 'demo', email: 'u1@demo.example', role: 'owner', status: 'active' });
repo.tenantBindings.set('demo', { tenantId: 'demo', rootFolderId: 'ROOT' }); // 共有フォルダ(全員が使う)
repo.bindings.set('u1', { userId: 'u1', tenantId: 'demo', rootFolderId: 'ROOT' });
repo.users.set('u2', { id: 'u2', tenantId: 'demo', email: 'u2@demo.example', role: 'member', status: 'active' }); // 一般メンバー(/dev/login?user=u2)
const F = 'application/vnd.google-apps.folder';
const drive = new MemoryDriveClient([
  { id: 'ROOT', name: 'Shigotoku', mimeType: F, parents: ['DRIVE'] },
  { id: 'F_labor', name: '労務', mimeType: F, parents: ['ROOT'] },
  { id: 'F_sales', name: '営業', mimeType: F, parents: ['ROOT'] },
  { id: 'd1', name: '就業規則', mimeType: 'text/markdown', parents: ['F_labor'], content: '# 就業規則(デモ)', modifiedTime: '2026-12-01T00:00:00Z' },
  { id: 'd2', name: '提案書のひな形', mimeType: 'text/markdown', parents: ['F_sales'], content: '# 提案書(デモ)', modifiedTime: '2026-12-02T00:00:00Z' },
]);

const provider = new ShigotokuOAuthProvider({ repo, resource: mcpUrl, consentUrl: new URL(`${base}/oauth/consent`) });
const app = createOsApp({
  repo,
  provider,
  identity: new DevIdentityProvider(repo),
  resolveStorage: async (b) => new ScopedStorage(drive, { rootId: b.rootFolderId }),
  storageProvider: 'memory',
  issuerUrl: new URL(base),
  mcpUrl,
  devLogin: true,
  operator: { tokens: [{ email: 'admin@shigotoku.com', sha256: createHash('sha256').update('dev-operator').digest('hex') }], policy: DEFAULT_OPERATOR_POLICY }, // 開発用の運営トークン: dev-operator(本番では使わない)
});
await listen(app, port);
console.log(JSON.stringify({ event: 'started', mode: 'dev-os', base, login: `${base}/dev/login?user=u1` }));
