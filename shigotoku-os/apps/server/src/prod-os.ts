// 本番の起動ファイル。設定は環境変数のみ(prod-config.ts)。不備があれば起動しない。
//   node apps/server/src/prod-os.ts
import { createHash } from 'node:crypto';
import { GoogleDriveClient, ScopedStorage, createDriveAuth } from '@shigotoku-os/storage';
import { userDriveAuth, type DriveOAuthDeps } from './drive-oauth.ts';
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
const mcpUrl = cfg.mcpUrl;
// 秘密の保存時暗号化(Cloud KMS。ADC で接続し、鍵ファイルは使わない)
let keys: CloudKmsKeyProvider | undefined;
if (cfg.kmsKeyName) {
  const { KeyManagementServiceClient } = await import('@google-cloud/kms');
  keys = new CloudKmsKeyProvider(new KeyManagementServiceClient() as unknown as KmsLike, cfg.kmsKeyName);
}
const provider = new ShigotokuOAuthProvider({ repo, resource: mcpUrl, consentUrl: new URL('/oauth/consent', cfg.baseUrl), keys });
const drive = new GoogleDriveClient({ auth: createDriveAuth({ scopes: cfg.driveScopes, impersonateServiceAccount: cfg.impersonateServiceAccount }) });

// Drive のユーザー単位 OAuth(drive.file)。有効なときだけ、利用者ごとの接続で Drive に触れる
let driveOAuth: DriveOAuthDeps | undefined;
if (cfg.driveOAuth) {
  if (!keys) throw new Error('Drive OAuth には KMS が必要です');
  driveOAuth = { repo, keys, cfg: cfg.driveOAuth, stateKey: createHash('sha256').update('drive-oauth|' + cfg.csrfSecret).digest() };
}

const app = createOsApp({
  repo,
  provider,
  identity: new SessionIdentityProvider(repo),
  login: cfg.login,
  sso: cfg.sso,
  analytics: cfg.analytics,
  operator: cfg.operator,
  csrfSecret: cfg.csrfSecret || undefined,
  driveOAuth,
  resolveStorage: async (b) =>
    b.source === 'user_oauth' && driveOAuth
      ? new ScopedStorage(new GoogleDriveClient({ auth: userDriveAuth(driveOAuth, b.tenantId, b.userId, (e) => console.log(JSON.stringify({ ts: new Date().toISOString(), ...e }))) }), {
          rootId: b.rootFolderId,
          // Picker で登録したファイル(読み取り専用)。接続が無い・失効のときは空
          extraFileIds: ((await repo.getDriveConnection(b.tenantId, b.userId))?.files ?? []).map((f) => f.id),
        })
      : new ScopedStorage(drive, { rootId: b.rootFolderId }),
  storageProvider: 'google-drive',
  serviceAccountEmail: cfg.serviceAccountEmail,
  issuerUrl: cfg.baseUrl,
  mcpUrl,
});
await listen(app, cfg.port);
console.log(JSON.stringify({ event: 'started', port: cfg.port, production: cfg.production, login: { google: !!cfg.login.google, microsoft: !!cfg.login.microsoft }, sso: cfg.sso.map((s) => s.id), analytics: !!cfg.analytics }));