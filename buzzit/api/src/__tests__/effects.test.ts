import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  ALLOWED_READ_OPS,
  EffectBlockedError,
  decideEffect,
  effectFetch,
  isPublishLive,
  readEffectConfig,
  type EffectKind,
} from '../config/effects';

const env = (o: Record<string, string>): NodeJS.ProcessEnv => o as NodeJS.ProcessEnv;
const KINDS: EffectKind[] = ['publish', 'line', 'slack', 'mail', 'billing', 'ai', 'read'];

describe('effects: フェイルクローズ', () => {
  it('未設定では全種別が拒否される', () => {
    for (const k of KINDS) assert.equal(decideEffect(k, 'insights.facebook', env({})).allowed, false, k);
  });

  it('不正値は off / false として扱う', () => {
    const c = readEffectConfig(env({ BUZZIT_PUBLISH_MODE: 'LIVE!!', BUZZIT_EXTERNAL_READ_ENABLED: '1', BUZZIT_AI_ENABLED: 'yes', BUZZIT_BILLING_ENABLED: 'TRUE' }));
    assert.equal(c.mode, 'off');
    assert.equal(c.readEnabled, false);
    assert.equal(c.aiEnabled, false);
    assert.equal(c.billingEnabled, false);
  });

  it('読取失敗（例外）でも off になる', () => {
    const evil = new Proxy({}, { get() { throw new Error('boom'); } }) as NodeJS.ProcessEnv;
    assert.equal(readEffectConfig(evil).mode, 'off');
    assert.equal(decideEffect('publish', 'x', evil).allowed, false);
  });

  it('live でも BUZZIT_ENV=prod でなければ投稿系は拒否', () => {
    for (const k of ['publish', 'line', 'slack', 'mail'] as const) {
      assert.equal(decideEffect(k, 'x', env({ BUZZIT_PUBLISH_MODE: 'live' })).allowed, false);
      assert.equal(decideEffect(k, 'x', env({ BUZZIT_PUBLISH_MODE: 'live', BUZZIT_ENV: 'rehearsal' })).allowed, false);
    }
  });

  it('dry は投稿系を実行しない', () => {
    for (const k of ['publish', 'line', 'slack', 'mail'] as const) {
      assert.equal(decideEffect(k, 'x', env({ BUZZIT_PUBLISH_MODE: 'dry', BUZZIT_ENV: 'prod' })).allowed, false);
    }
  });

  it('live+prod でも、投稿フラグだけでは決済・AI・外部取得は有効にならない（独立）', () => {
    const e = env({ BUZZIT_PUBLISH_MODE: 'live', BUZZIT_ENV: 'prod' });
    assert.equal(isPublishLive(e), true);
    assert.equal(decideEffect('publish', 'x', e).allowed, true);
    assert.equal(decideEffect('billing', 'x', e).allowed, false);
    assert.equal(decideEffect('ai', 'x', e).allowed, false);
    assert.equal(decideEffect('read', 'insights.facebook', e).allowed, false);
  });

  it('決済フラグだけでは本番決済不可（live+prod か テスト鍵が必要）', () => {
    assert.equal(decideEffect('billing', 'x', env({ BUZZIT_BILLING_ENABLED: 'true' })).allowed, false);
    assert.equal(decideEffect('billing', 'x', env({ BUZZIT_BILLING_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_live_dummy' })).allowed, false);
    assert.equal(decideEffect('billing', 'x', env({ BUZZIT_BILLING_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_dummy' })).allowed, true);
    // テスト鍵と本番鍵が混在する場合は拒否
    assert.equal(
      decideEffect('billing', 'x', env({ BUZZIT_BILLING_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_a', PAYJP_SECRET_KEY: 'sk_live_b' })).allowed,
      false,
    );
    assert.equal(decideEffect('billing', 'x', env({ BUZZIT_BILLING_ENABLED: 'true', BUZZIT_PUBLISH_MODE: 'live', BUZZIT_ENV: 'prod' })).allowed, true);
  });

  it('外部取得は許可リスト済みの操作だけ', () => {
    const e = env({ BUZZIT_EXTERNAL_READ_ENABLED: 'true' });
    assert.equal(decideEffect('read', 'insights.facebook', e).allowed, true);
    assert.equal(decideEffect('read', 'arbitrary.op', e).allowed, false);
    assert.equal(decideEffect('read', 'insights.facebook', env({ ...e, BUZZIT_EXTERNAL_READ_OPS: 'line.profile' })).allowed, false);
    assert.equal(decideEffect('read', 'line.profile', env({ ...e, BUZZIT_EXTERNAL_READ_OPS: 'line.profile' })).allowed, true);
    assert.ok(ALLOWED_READ_OPS.has('oauth.meta.exchange'));
  });

  it('AI は BUZZIT_AI_ENABLED=true のときだけ', () => {
    assert.equal(decideEffect('ai', 'ai.gemini', env({ BUZZIT_AI_ENABLED: 'true' })).allowed, true);
  });
});

describe('effectFetch', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const k of ['BUZZIT_PUBLISH_MODE', 'BUZZIT_ENV', 'BUZZIT_EXTERNAL_READ_ENABLED']) delete process.env[k];
  });

  it('拒否時は fetch を呼ばず EffectBlockedError を投げる', async () => {
    let called = 0;
    globalThis.fetch = (async () => {
      called += 1;
      return new Response('{}');
    }) as typeof fetch;
    for (const [kind, op] of [
      ['publish', 'x.tweet'],
      ['line', 'line.push'],
      ['slack', 'slack.webhook'],
      ['mail', 'mail.send'],
      ['billing', 'billing.stripe.checkout'],
      ['ai', 'ai.gemini'],
      ['read', 'insights.facebook'],
    ] as const) {
      await assert.rejects(() => effectFetch(kind, op, 'https://example.invalid/path?key=SECRET'), EffectBlockedError);
    }
    assert.equal(called, 0);
  });

  it('許可時だけ fetch が呼ばれる', async () => {
    let called = 0;
    globalThis.fetch = (async () => {
      called += 1;
      return new Response('{}');
    }) as typeof fetch;
    process.env.BUZZIT_EXTERNAL_READ_ENABLED = 'true';
    await effectFetch('read', 'insights.facebook', 'https://example.invalid/');
    assert.equal(called, 1);
  });

  it('ブロックのログにクエリ（鍵）を含めない', async () => {
    const logs: string[] = [];
    const orig = console.warn;
    console.warn = (m: unknown) => logs.push(String(m));
    try {
      await assert.rejects(() => effectFetch('ai', 'ai.gemini', 'https://example.invalid/v1?key=TOPSECRET'));
    } finally {
      console.warn = orig;
    }
    assert.ok(logs.length === 1);
    assert.ok(!logs[0].includes('TOPSECRET'));
  });
});
