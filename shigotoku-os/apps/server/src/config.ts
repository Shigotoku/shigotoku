export interface Config {
  port: number;
  provider: 'google' | 'mock';
  driveRootFolderId: string;
  /** label -> SHA-256(hex) */
  tokenHashes: Map<string, string>;
  allowedOrigins: string[];
  rateLimitPerMinute: number;
}

/** 環境変数から設定を読む。不備があれば起動時に失敗させる(安全側) */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const provider = (env.STORAGE_PROVIDER ?? 'google') as Config['provider'];
  if (provider !== 'google' && provider !== 'mock') throw new Error('STORAGE_PROVIDER は google か mock');

  const driveRootFolderId = env.DRIVE_ROOT_FOLDER_ID ?? (provider === 'mock' ? 'MOCK_ROOT' : '');
  if (!driveRootFolderId) throw new Error('DRIVE_ROOT_FOLDER_ID が未設定(読み取り範囲を固定するため必須)');

  const tokenHashes = parseTokenHashes(env.MCP_TOKEN_SHA256 ?? '');
  if (tokenHashes.size === 0) throw new Error('MCP_TOKEN_SHA256 が未設定(認証なしでは起動しない)');

  return {
    port: Number(env.PORT ?? 8080),
    provider,
    driveRootFolderId,
    tokenHashes,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 60),
  };
}

/** "label:hex,label2:hex" 形式 */
export function parseTokenHashes(raw: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const idx = part.indexOf(':');
    const label = idx > 0 ? part.slice(0, idx) : 'default';
    const hash = (idx > 0 ? part.slice(idx + 1) : part).toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error(`MCP_TOKEN_SHA256 の形式が不正(${label}): SHA-256 の 16 進 64 桁が必要`);
    map.set(label, hash);
  }
  return map;
}
