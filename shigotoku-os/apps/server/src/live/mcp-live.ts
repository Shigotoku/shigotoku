// 実 Drive × 既存 MCP サーバー(OS 本体)の接続試験。MCP/OAuth を経由する層。
//   試験: node --experimental-strip-types apps/server/src/live/mcp-live.ts
//   常駐(実 Cursor を手動接続): node --experimental-strip-types apps/server/src/live/mcp-live.ts serve
// 新しい MCP サーバーは作らない。既存の createOsApp をそのまま使い、保存先だけ実 Drive にする。
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MemoryRepository } from '../domain.ts';
import { ShigotokuOAuthProvider } from '../oauth.ts';
import { DevIdentityProvider, createOsApp, listen } from '../os-app.ts';
import { Recorder, assert, loadConfig, realDrive, saveLocal, scoped, stamp } from './common.ts';

const cfg = loadConfig();
const drive = realDrive(cfg);
const serve = process.argv[2] === 'serve';
const tag = `sgk-mcp-${stamp()}`;

const repo = new MemoryRepository();
repo.tenants.set('verify', { id: 'verify', name: 'Shigotoku OS 検証', status: 'active', monthlyOpLimit: 10_000 });
repo.users.set('u1', { id: 'u1', tenantId: 'verify', email: 'verify-owner@example.invalid', role: 'owner', status: 'active' });
repo.tenantBindings.set('verify', { tenantId: 'verify', rootFolderId: cfg.rootFolderId });

const probe = await listen((await import('express')).default(), serve ? Number(process.env.PORT ?? 8787) : 0);
const port = (probe.address() as AddressInfo).port;
await new Promise((r) => probe.close(r));
const base = `http://localhost:${port}`;
const mcpUrl = new URL(`${base}/mcp`);
const provider = new ShigotokuOAuthProvider({ repo, resource: mcpUrl, consentUrl: new URL(`${base}/oauth/consent`) });
const audits: Record<string, unknown>[] = [];
const server = await listen(
  createOsApp({
    repo,
    provider,
    identity: new DevIdentityProvider(repo),
    resolveStorage: async (b) => scoped(drive, b.rootFolderId),
    storageProvider: 'google-drive(impersonation:検証専用)',
    issuerUrl: new URL(base),
    mcpUrl,
    devLogin: true,
    audit: (e) => audits.push(e),
  }),
  port,
);

if (serve) {
  console.log(JSON.stringify({ event: 'serving', mcp: mcpUrl.href, login: `${base}/dev/login?user=u1`, note: '検証専用。Cursor の MCP 設定に上記 mcp URL を追加し、先にブラウザでログイン URL を開く' }));
} else {
  await runTests();
  server.close();
}

async function connect(name: string): Promise<string> {
  const redirect = 'http://localhost:9999/cb';
  const reg = (await (await fetch(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) })).json()) as { client_id: string };
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'files:read files:write', resource: mcpUrl.href });
  const a = await fetch(`${base}/authorize?${q}`, { redirect: 'manual' });
  const consent = a.headers.get('location')!;
  const cookie = 'sgk_dev_user=u1';
  const html = await (await fetch(consent, { headers: { cookie } })).text();
  const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(html)![1]!;
  const txn = new URL(consent).searchParams.get('txn')!;
  const c = await fetch(`${base}/oauth/consent`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ txn, csrf, decision: 'allow', write: '1' }), redirect: 'manual' });
  const code = new URL(c.headers.get('location')!).searchParams.get('code')!;
  const t = (await (await fetch(`${base}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: redirect, resource: mcpUrl.href }) })).json()) as { access_token: string };
  return t.access_token;
}

async function call(access: string, tool: string, args: Record<string, unknown>): Promise<{ isError: boolean; body: any }> {
  const client = new Client({ name: 'live-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${access}` } } }));
  try {
    const r = (await client.callTool({ name: tool, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    const text = r.content.find((c) => c.type === 'text')?.text ?? '{}';
    return { isError: Boolean(r.isError), body: JSON.parse(text) };
  } finally {
    await client.close();
  }
}

async function runTests(): Promise<void> {
  const rec = new Recorder('MCP 経由(OAuth + 既存 MCP サーバー + 実 Drive)');
  const chatgpt = await connect('ChatGPT(模擬)');
  const cursor = await connect('Cursor(模擬)');
  const key = (s: string) => `${tag}-${s}`.slice(0, 100);
  let chatgptDoc = '';
  let cursorDoc = '';
  let cursorVersion = '';

  await rec.step('C0', 'OAuth(登録・PKCE・同意・トークン)で ChatGPT/Cursor 模擬クライアントが接続できる', async (note) => {
    assert(chatgpt && cursor, 'トークンなし');
    const c = new Client({ name: 'x', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: { Authorization: `Bearer ${cursor}` } } }));
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    await c.close();
    note(`tools=${names.join(',')}`);
    assert(!names.some((n) => /delete|share|approve|move/.test(n)), '危険なツールがある');
  });
  await rec.step('C0b', 'トークンなしの MCP 呼び出しは 401', async () => {
    const r = await fetch(mcpUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    assert(r.status === 401, `status=${r.status}`);
  });

  await rec.step('C1', 'ChatGPT が 01_ChatGPT に資料を保存(save_document)', async (note, file) => {
    const r = await call(chatgpt, 'save_document', { title: `${tag}-chatgpt-spec.md`, content: `# 仕様案(ChatGPT)\n${tag}\n要件: 社内情報共有\n`, idempotency_key: key('c1'), folder_id: cfg.folders.chatgpt });
    assert(!r.isError, JSON.stringify(r.body).slice(0, 300));
    chatgptDoc = r.body.data.document_id;
    file(chatgptDoc);
    note(`state=${r.body.data.state ?? ''}`);
  });
  await rec.step('C2', '同じ idempotency_key の再送で重複作成しない', async (note, file) => {
    const r = await call(chatgpt, 'save_document', { title: `${tag}-chatgpt-spec.md`, content: `# 仕様案(ChatGPT)\n${tag}\n要件: 社内情報共有\n`, idempotency_key: key('c1'), folder_id: cfg.folders.chatgpt });
    file(r.body.data.document_id);
    assert(r.body.data.document_id === chatgptDoc && r.body.data.duplicate === true, `dup=${r.body.data.duplicate} id=${r.body.data.document_id}`);
  });
  await rec.step('C3', 'Cursor が ChatGPT の保存資料を検索・読取できる', async (note, file) => {
    let found = false;
    for (let i = 0; i < 8 && !found; i++) {
      const s = await call(cursor, 'search_documents', { query: `${tag}-chatgpt-spec` });
      found = (s.body.data.results as Array<{ document_id: string }>).some((x) => x.document_id === chatgptDoc);
      if (!found) await new Promise((r) => setTimeout(r, 3000)); // Drive の索引反映待ち
    }
    note(`searchFound=${found}(新規ファイルは索引反映に遅れがありうる)`);
    const r = await call(cursor, 'read_document', { document_id: chatgptDoc });
    file(chatgptDoc);
    assert(r.body.data.content.includes('要件: 社内情報共有'), '本文が読めない');
    assert(found, '検索では見つからなかった(読取は成功)');
  });
  await rec.step('C4', 'Cursor が成果物を 02_Cursor に保存', async (note, file) => {
    const r = await call(cursor, 'save_document', { title: `${tag}-cursor-output.md`, content: `# 成果物(Cursor)\nChatGPT の仕様案 ${chatgptDoc} を基に実装\n`, idempotency_key: key('c4'), folder_id: cfg.folders.cursor });
    assert(!r.isError, JSON.stringify(r.body).slice(0, 300));
    cursorDoc = r.body.data.document_id;
    file(cursorDoc);
  });
  await rec.step('C5', 'Cursor が成果物を読み、バージョン付きで更新(update_document)', async (note, file) => {
    file(cursorDoc);
    const r = await call(cursor, 'read_document', { document_id: cursorDoc });
    cursorVersion = r.body.source_refs[0].version;
    note(`version=${cursorVersion}`);
    const u = await call(cursor, 'update_document', { document_id: cursorDoc, content: `# 成果物(Cursor)\n更新済み\n`, expected_version: cursorVersion, idempotency_key: key('c5') });
    assert(!u.isError && u.body.data.outcome === 'updated', JSON.stringify(u.body).slice(0, 300));
    const r2 = await call(chatgpt, 'read_document', { document_id: cursorDoc });
    assert(r2.body.data.content.includes('更新済み'), 'ChatGPT 側から更新が見えない');
  });
  await rec.step('C6', '古い版からの更新は上書きされず改訂版になる', async (note, file) => {
    const u = await call(chatgpt, 'update_document', { document_id: cursorDoc, content: '# 古い版からの更新', expected_version: cursorVersion, idempotency_key: key('c6') });
    file(cursorDoc);
    file(u.body.data.document_id ?? '');
    note(`outcome=${u.body.data.outcome} reason=${u.body.data.reason}`);
    assert(u.body.data.outcome === 'revision_created', JSON.stringify(u.body).slice(0, 300));
    const r = await call(cursor, 'read_document', { document_id: cursorDoc });
    assert(r.body.data.content.includes('更新済み'), '元ファイルが上書きされた');
  });
  await rec.step('C7', '検証フォルダ外・存在しない ID の読取は NOT_FOUND(存在を漏らさない)', async () => {
    for (const id of [cfg.sharedDriveId, 'nonexistent-id-0000']) {
      const r = await call(cursor, 'read_document', { document_id: id });
      assert(r.isError && r.body.error?.code === 'NOT_FOUND', JSON.stringify(r.body).slice(0, 200));
    }
  });
  await rec.step('C8', 'ChatGPT 保存資料(管理対象)以外の既存ファイルは更新できない', async (note, file) => {
    file(cfg.existingTestFileId);
    const r = await call(cursor, 'update_document', { document_id: cfg.existingTestFileId, content: 'x', expected_version: '1', idempotency_key: key('c8') });
    assert(r.isError && ['FORBIDDEN', 'NOT_FOUND'].includes(r.body.error?.code), JSON.stringify(r.body).slice(0, 200));
    note(`code=${r.body.error?.code}`);
  });
  rec.skip('C9', '実 ChatGPT / 実 Cursor からの接続', '本スクリプトは SDK クライアントによる模擬。実クライアントは `serve` モードで手動接続して確認する(要: ユーザー操作)');

  const md = rec.markdown('MCP 経由の実 Drive 試験結果', `\n監査ログ件数: ${audits.length}(トークン・本文は含まない)\n`);
  console.log(rec.summary());
  console.log(`local: ${saveLocal(`mcp-${tag}.md`, md)}`);
  saveLocal(`mcp-${tag}.json`, JSON.stringify(rec.results, null, 2));
  try {
    const m = await scoped(drive, cfg.rootFolderId).create({ name: `${tag}-mcp-result.md`, content: md, mimeType: 'text/markdown', parentId: cfg.folders.testResults });
    console.log(`04_TestResults に保存: ${m.id}`);
  } catch (e) {
    console.log(`04_TestResults への保存に失敗: ${(e as Error).message}`);
  }
  process.exit(rec.results.some((r) => r.status === 'FAIL') ? 1 : 0);
}
