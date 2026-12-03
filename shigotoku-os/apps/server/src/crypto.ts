import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * 秘密(OAuth リフレッシュトークン等)の暗号化インターフェース。
 * 用途: Firestore に平文で置かない。実装は差し替え可能(ローカル鍵 / Cloud KMS)。
 * context(AAD)に「テナント・ユーザー・用途」を束ね、別テナントや別用途へ暗号文を流用しても復号できないようにする。
 */
export interface KeyProvider {
  /** 現在の鍵 ID(ローテーション時に変わる。暗号文に記録される) */
  readonly keyId: string;
  encrypt(plaintext: Uint8Array, context: string): Promise<EncryptedBlob>;
  decrypt(blob: EncryptedBlob, context: string): Promise<Uint8Array>;
}

export interface EncryptedBlob {
  v: 1;
  provider: string;
  keyId: string;
  /** base64 */
  data: string;
}

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoError';
  }
}

export const secretContext = (tenantId: string, userId: string, purpose: string): string => `sgk|${tenantId}|${userId}|${purpose}`;

/** ローカル/試験用。AES-256-GCM。鍵はメモリ上(または環境変数から)で、ファイル・ログ・Git に出さない。本番では使わない */
export class LocalKeyProvider implements KeyProvider {
  readonly keyId: string;
  private readonly keys = new Map<string, Buffer>();

  /** keys: keyId → 32 バイト鍵。先頭(current)で暗号化し、全部で復号できる(ローテーション) */
  constructor(keys: Record<string, Buffer>, current: string) {
    for (const [id, k] of Object.entries(keys)) {
      if (k.length !== 32) throw new CryptoError('鍵は 32 バイトが必要です');
      this.keys.set(id, k);
    }
    if (!this.keys.has(current)) throw new CryptoError('current の鍵がありません');
    this.keyId = current;
  }

  static generate(id = 'local-1'): LocalKeyProvider {
    return new LocalKeyProvider({ [id]: randomBytes(32) }, id);
  }

  async encrypt(plaintext: Uint8Array, context: string): Promise<EncryptedBlob> {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.keys.get(this.keyId)!, iv);
    c.setAAD(Buffer.from(context));
    const ct = Buffer.concat([c.update(plaintext), c.final()]);
    return { v: 1, provider: 'local', keyId: this.keyId, data: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') };
  }

  async decrypt(blob: EncryptedBlob, context: string): Promise<Uint8Array> {
    const key = this.keys.get(blob.keyId);
    if (blob.v !== 1 || blob.provider !== 'local' || !key) throw new CryptoError('復号できません');
    const raw = Buffer.from(blob.data, 'base64');
    if (raw.length < 28) throw new CryptoError('復号できません');
    try {
      const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      d.setAAD(Buffer.from(context));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
    } catch {
      throw new CryptoError('復号できません'); // 改ざん・context 不一致・鍵違いを区別しない
    }
  }
}

/** Cloud KMS クライアントの最小インターフェース(@google-cloud/kms の KeyManagementServiceClient と互換)。依存を増やさず差し替え可能 */
export interface KmsLike {
  encrypt(req: { name: string; plaintext: Uint8Array; additionalAuthenticatedData: Uint8Array }): Promise<[{ ciphertext?: Uint8Array | string | null }]>;
  decrypt(req: { name: string; ciphertext: Uint8Array; additionalAuthenticatedData: Uint8Array }): Promise<[{ plaintext?: Uint8Array | string | null }]>;
}

/**
 * Cloud KMS(東京)用。【実 KMS 未検証・未接続】鍵リング作成と権限付与後に、実クライアントを注入して検証する。
 * keyName: projects/…/locations/asia-northeast1/keyRings/…/cryptoKeys/…(バージョンは KMS が管理)
 * 小さな秘密(トークン)を直接 KMS で暗号化する。大きなデータが必要になったらエンベロープ暗号化へ拡張する。
 */
export class CloudKmsKeyProvider implements KeyProvider {
  readonly keyId: string;
  private readonly client: KmsLike;
  private readonly keyName: string;

  constructor(client: KmsLike, keyName: string) {
    if (!/^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/.test(keyName)) throw new CryptoError('KMS の鍵名の形式が不正です');
    this.client = client;
    this.keyName = keyName;
    this.keyId = createHash('sha256').update(keyName).digest('hex').slice(0, 12);
  }

  async encrypt(plaintext: Uint8Array, context: string): Promise<EncryptedBlob> {
    const [res] = await this.client.encrypt({ name: this.keyName, plaintext, additionalAuthenticatedData: Buffer.from(context) });
    if (!res.ciphertext) throw new CryptoError('暗号化に失敗しました');
    return { v: 1, provider: 'cloud-kms', keyId: this.keyId, data: Buffer.from(res.ciphertext as Uint8Array).toString('base64') };
  }

  async decrypt(blob: EncryptedBlob, context: string): Promise<Uint8Array> {
    if (blob.v !== 1 || blob.provider !== 'cloud-kms') throw new CryptoError('復号できません');
    try {
      const [res] = await this.client.decrypt({ name: this.keyName, ciphertext: Buffer.from(blob.data, 'base64'), additionalAuthenticatedData: Buffer.from(context) });
      if (!res.plaintext) throw new CryptoError('復号できません');
      return Buffer.from(res.plaintext as Uint8Array);
    } catch {
      throw new CryptoError('復号できません');
    }
  }
}

/** 文字列の秘密を暗号化して保存用の blob にする補助 */
export async function sealSecret(kp: KeyProvider, secret: string, context: string): Promise<EncryptedBlob> {
  return kp.encrypt(Buffer.from(secret, 'utf8'), context);
}
export async function openSecret(kp: KeyProvider, blob: EncryptedBlob, context: string): Promise<string> {
  return Buffer.from(await kp.decrypt(blob, context)).toString('utf8');
}
