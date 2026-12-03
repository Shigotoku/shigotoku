import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decryptWithCandidates, encryptWithSecret } from '../services/aiClient';

describe('AI キー暗号化: 用途分離と互換', () => {
  it('AI_KEY_SECRET で暗号化→復号できる', () => {
    const enc = encryptWithSecret('ai-secret', 'sk-user-key');
    const r = decryptWithCandidates([{ name: 'AI_KEY_SECRET', secret: 'ai-secret' }, { name: 'legacy', secret: 'stripe-whsec' }], enc);
    assert.equal(r.plain, 'sk-user-key');
    assert.equal(r.usedLegacy, false);
  });

  it('旧代用鍵（STRIPE_WEBHOOK_SECRET）で暗号化された既存データも復号でき、旧鍵使用を通知する', () => {
    const legacyEnc = encryptWithSecret('stripe-whsec', 'sk-old');
    const r = decryptWithCandidates([{ name: 'AI_KEY_SECRET', secret: 'ai-secret' }, { name: 'legacy', secret: 'stripe-whsec' }], legacyEnc);
    assert.equal(r.plain, 'sk-old');
    assert.equal(r.usedLegacy, true);
  });

  it('どちらの鍵でも復号できなければ失敗する', () => {
    const enc = encryptWithSecret('other', 'x');
    assert.throws(() => decryptWithCandidates([{ name: 'a', secret: 'ai-secret' }, { name: 'b', secret: 'stripe' }], enc));
  });

  it('鍵が未設定なら暗号化・復号とも失敗する', () => {
    assert.throws(() => encryptWithSecret('', 'x'));
    assert.throws(() => decryptWithCandidates([{ name: 'a', secret: '' }], { iv: '', tag: '', data: '' }));
  });
});
