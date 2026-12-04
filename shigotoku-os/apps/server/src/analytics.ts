/**
 * GA4(Google アナリティクス)の設定。本番の OS 画面(/app)だけを計測する。
 * - 測定 ID は環境変数 SHIGOTOKU_GA_MEASUREMENT_ID で渡す(コードに書かない)。
 * - 本番(NODE_ENV または SHIGOTOKU_ENV が production)のときだけ有効。開発・localhost では無効。
 * - MCP・REST API・OAuth 同意画面は、このスクリプトを含まない(計測対象外)。
 */
export function analyticsFromEnv(env: NodeJS.ProcessEnv = process.env): { measurementId: string } | undefined {
  const production = env.NODE_ENV === 'production' || env.SHIGOTOKU_ENV === 'production';
  const id = (env.SHIGOTOKU_GA_MEASUREMENT_ID ?? '').trim();
  return production && /^G-[A-Z0-9]{6,12}$/.test(id) ? { measurementId: id } : undefined;
}