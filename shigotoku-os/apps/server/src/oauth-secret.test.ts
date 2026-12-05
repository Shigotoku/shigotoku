import { describe, expect, it } from 'vitest';
import { LocalKeyProvider } from './crypto.ts';
import { MemoryRepository } from './domain.ts';
import { ShigotokuOAuthProvider } from './oauth.ts';

const mk = (repo: MemoryRepository, keys?: LocalKeyProvider) =>
  new ShigotokuOAuthProvider({ repo, resource: new URL('https://os.example/mcp'), consentUrl: new URL('https://os.example/oauth/consent'), keys });
const client = { client_id: 'c1', client_secret: 'PLAIN-SECRET-VALUE', redirect_uris: ['https://app.example/cb'] };

describe('機密クライアントの client_secret の保存時暗号化', () => {
  it('保存データに平文を残さず、読むときは復号できる', async () => {
    const repo = new MemoryRepository();
    const p = mk(repo, LocalKeyProvider.generate());
    await p.clientsStore.registerClient!(client as never);
    const stored = JSON.stringify(await repo.getOAuth('client', 'c1'));
    expect(stored).not.toContain('PLAIN-SECRET-VALUE');
    expect(stored).toContain('secret_sealed');
    expect((await p.clientsStore.getClient('c1'))?.client_secret).toBe('PLAIN-SECRET-VALUE');
  });
  it('鍵がない・別の鍵では復号できず、クライアントとして扱わない(安全側)', async () => {
    const repo = new MemoryRepository();
    await mk(repo, LocalKeyProvider.generate()).clientsStore.registerClient!(client as never);
    expect(await mk(repo).clientsStore.getClient('c1')).toBeUndefined();
    expect(await mk(repo, LocalKeyProvider.generate('other')).clientsStore.getClient('c1')).toBeUndefined();
  });
  it('公開クライアント(secret なし)と、鍵なしで登録された従来のクライアントはそのまま使える', async () => {
    const repo = new MemoryRepository();
    const p = mk(repo, LocalKeyProvider.generate());
    await p.clientsStore.registerClient!({ client_id: 'pub', redirect_uris: ['https://app.example/cb'] } as never);
    expect((await p.clientsStore.getClient('pub'))?.client_id).toBe('pub');
    await mk(repo).clientsStore.registerClient!(client as never);
    expect((await p.clientsStore.getClient('c1'))?.client_secret).toBe('PLAIN-SECRET-VALUE');
  });
});