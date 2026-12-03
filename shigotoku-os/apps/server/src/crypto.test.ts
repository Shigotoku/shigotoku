import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CloudKmsKeyProvider, CryptoError, LocalKeyProvider, openSecret, sealSecret, secretContext, type KmsLike } from './crypto.ts';

const ctx = secretContext('t1', 'u1', 'google-refresh-token');

describe('LocalKeyProvider', () => {
  it('暗号化 → 復号で元に戻り、暗号文に平文を含まない。毎回異なる暗号文になる', async () => {
    const kp = LocalKeyProvider.generate();
    const a = await sealSecret(kp, 'refresh-token-ABC', ctx);
    const b = await sealSecret(kp, 'refresh-token-ABC', ctx);
    expect(await openSecret(kp, a, ctx)).toBe('refresh-token-ABC');
    expect(a.data).not.toBe(b.data);
    expect(Buffer.from(a.data, 'base64').toString('latin1')).not.toContain('refresh-token-ABC');
  });
  it('別テナント・別用途の context では復号できない(暗号文の流用防止)', async () => {
    const kp = LocalKeyProvider.generate();
    const blob = await sealSecret(kp, 's', ctx);
    await expect(openSecret(kp, blob, secretContext('t2', 'u1', 'google-refresh-token'))).rejects.toBeInstanceOf(CryptoError);
    await expect(openSecret(kp, blob, secretContext('t1', 'u1', 'other'))).rejects.toBeInstanceOf(CryptoError);
  });
  it('改ざんされた暗号文は復号できない', async () => {
    const kp = LocalKeyProvider.generate();
    const blob = await sealSecret(kp, 's', ctx);
    const raw = Buffer.from(blob.data, 'base64');
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1;
    await expect(openSecret(kp, { ...blob, data: raw.toString('base64') }, ctx)).rejects.toBeInstanceOf(CryptoError);
  });
  it('鍵ローテーション: 新しい鍵で暗号化しつつ、古い鍵の暗号文も復号できる。古い鍵を外すと復号不可', async () => {
    const k1 = randomBytes(32);
    const old = new LocalKeyProvider({ k1 }, 'k1');
    const blob = await sealSecret(old, 'secret', ctx);
    const rotated = new LocalKeyProvider({ k1, k2: randomBytes(32) }, 'k2');
    expect(await openSecret(rotated, blob, ctx)).toBe('secret');
    expect((await sealSecret(rotated, 'x', ctx)).keyId).toBe('k2');
    const withoutOld = new LocalKeyProvider({ k2: randomBytes(32) }, 'k2');
    await expect(openSecret(withoutOld, blob, ctx)).rejects.toBeInstanceOf(CryptoError);
  });
  it('不正な鍵長は拒否', () => {
    expect(() => new LocalKeyProvider({ a: Buffer.alloc(16) }, 'a')).toThrow(CryptoError);
  });
});

describe('CloudKmsKeyProvider(偽クライアントで契約を確認。実 KMS は未接続)', () => {
  const NAME = 'projects/p/locations/asia-northeast1/keyRings/r/cryptoKeys/k';
  const key = randomBytes(32);
  const calls: Array<{ name: string; aad: string }> = [];
  const fake: KmsLike = {
    async encrypt(req) {
      calls.push({ name: req.name, aad: Buffer.from(req.additionalAuthenticatedData).toString() });
      const local = LocalKeyProvider.generate();
      void local;
      const xor = Buffer.from(req.plaintext).map((b, i) => b ^ key[i % 32]!);
      return [{ ciphertext: Buffer.concat([Buffer.from(req.additionalAuthenticatedData), Buffer.from([0]), xor]) }];
    },
    async decrypt(req) {
      const ct = Buffer.from(req.ciphertext);
      const sep = ct.indexOf(0);
      if (ct.subarray(0, sep).toString() !== Buffer.from(req.additionalAuthenticatedData).toString()) throw new Error('AAD mismatch');
      return [{ plaintext: ct.subarray(sep + 1).map((b, i) => b ^ key[i % 32]!) }];
    },
  };

  it('暗号化・復号に context(AAD)が渡り、KMS 側の AAD 不一致は復号失敗になる', async () => {
    const kp = new CloudKmsKeyProvider(fake, NAME);
    const blob = await sealSecret(kp, 'tok', ctx);
    expect(blob.provider).toBe('cloud-kms');
    expect(calls.at(-1)).toEqual({ name: NAME, aad: ctx });
    expect(await openSecret(kp, blob, ctx)).toBe('tok');
    await expect(openSecret(kp, blob, secretContext('t2', 'u1', 'x'))).rejects.toBeInstanceOf(CryptoError);
  });
  it('鍵名の形式が不正なら拒否。ローカル暗号文は KMS で復号しない', async () => {
    expect(() => new CloudKmsKeyProvider(fake, 'bad')).toThrow(CryptoError);
    const kp = new CloudKmsKeyProvider(fake, NAME);
    const local = await sealSecret(LocalKeyProvider.generate(), 's', ctx);
    await expect(openSecret(kp, local, ctx)).rejects.toBeInstanceOf(CryptoError);
  });
});
