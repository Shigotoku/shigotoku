// ローカル確認用(メモリ上のデータ・簡易ログイン)。本番では使わない。
//   node apps/server/src/dev-os.ts   → http://localhost:8787
//   /dev/login?user=u1 でログインし、MCP クライアントから http://localhost:8787/mcp に接続する
import { MemoryDriveClient, ScopedStorage } from '@shigotoku-os/storage';
import { MemoryRepository } from './domain.ts';
import { ShigotokuOAuthProvider } from './oauth.ts';
import { DevIdentityProvider, createOsApp, listen } from './os-app.ts';

const port = Number(process.env.PORT ?? 8787);
const base = `http://localhost:${port}`;
const mcpUrl = new URL(`${base}/mcp`);

const repo = new MemoryRepository();
repo.tenants.set('demo', { id: 'demo', name: 'デモ会社', status: 'active', monthlyOpLimit: 10_000 });
repo.users.set('u1', { id: 'u1', tenantId: 'demo', email: 'u1@demo.example', role: 'owner', status: 'active' });
repo.bindings.set('u1', { userId: 'u1', tenantId: 'demo', rootFolderId: 'ROOT' });
const drive = new MemoryDriveClient([{ id: 'ROOT', name: 'Shigotoku', mimeType: 'application/vnd.google-apps.folder', parents: ['DRIVE'] }]);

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
});
await listen(app, port);
console.log(JSON.stringify({ event: 'started', mode: 'dev-os', base, login: `${base}/dev/login?user=u1` }));
