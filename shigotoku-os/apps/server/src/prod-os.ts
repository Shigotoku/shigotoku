// 本番の起動ファイル。設定は環境変数のみ(prod-config.ts)。不備があれば起動しない。
//   node apps/server/src/prod-os.ts
import { GoogleDriveClient, ScopedStorage, createDriveAuth } from '@shigotoku-os/storage';
import { ConfigError, prodConfigFromEnv } from './prod-config.ts';
import { FirestoreRepository } from './firestore-repository.ts';
import { CloudKmsKeyProvider, type KmsLike } from './crypto.ts';
import { ShigotokuOAuthProvider } from './oauth.ts';
import { createOsApp, listen } from './os-app.ts';
import { SessionIdentityProvider } from './login.ts';

let cfg;
try {
  cfg = prodConfigFromEnv();
} catch (e) {
  console.error(JSON.stringify({ event: 'config_error', message: e instanceof ConfigError ? e.message : 'invalid' }));
  process.exit(1);
}

const repo = new FirestoreRepository();
const mcpUrl = new URL('/mcp', cfg.baseUrl);
// 秘密の保存時暗号化(Cloud KMS。ADC で接続し、鍵ファイルは使わない)
let keys: CloudKmsKeyProvider | undefined;
if (cfg.kmsKeyName) {
  const { KeyManagementServiceClient } = await import('@google-cloud/kms');
  keys = new CloudKmsKeyProvider(new KeyManagementServiceClient() as unknown as KmsLike, cfg.kmsKeyName);
}
const provider = new ShigotokuOAuthProvider({ repo, resource: mcpUrl, consentUrl: new URL('/oauth/consent', cfg.baseUrl), keys });
const drive = new GoogleDriveClient({ auth: createDriveAuth({ scopes: cfg.driveScopes, impersonateServiceAccount: cfg.impersonateServiceAccount }) });

const app = createOsApp({
  repo,
  provider,
  identity: new SessionIdentityProvider(repo),
  login: cfg.login,
  sso: cfg.sso,
  analytics: cfg.analytics,
  operator: cfg.operator,
  csrfSecret: cfg.csrfSecret || undefined,
  resolveStorage: async (b) => new ScopedStorage(drive, { rootId: b.rootFolderId }),
  storageProvider: 'google-drive',
  serviceAccountEmail: cfg.serviceAccountEmail,
  issuerUrl: cfg.baseUrl,
  mcpUrl,
});
await listen(app, cfg.port);
console.log(JSON.stringify({ event: 'started', port: cfg.port, production: cfg.production, login: { google: !!cfg.login.google, microsoft: !!cfg.login.microsoft }, sso: cfg.sso.map((s) => s.id), analytics: !!cfg.analytics }));