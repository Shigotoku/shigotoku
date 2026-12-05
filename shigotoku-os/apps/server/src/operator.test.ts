import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRepository } from './domain.ts';
import { DEFAULT_OPERATOR_POLICY } from '@shigotoku-os/core';
import { mountOperator, parseTenantInput } from './operator.ts';

const TOKEN = 'op-secret-token';
let server: Server;
let base: string;
let repo: MemoryRepository;
let audits: Record<string, unknown>[];

beforeEach(async () => {
  repo = new MemoryRepository();
  audits = [];
  const app = express();
  mountOperator(app, repo, { tokens: [{ email: 'admin@shigotoku.com', sha256: createHash('sha256').update(TOKEN).digest('hex') }, { email: 'staff@shigotoku.com', sha256: createHash('sha256').update('staff-token').digest('hex') }, { email: 'x@gmail.com', sha256: createHash('sha256').update('gmail-token').digest('hex') }], policy: DEFAULT_OPERATOR_POLICY }, (e) => audits.push(e));
  await new Promise<void>((r) => {
    server = app.listen(0, () => r());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
});

const H = (t = TOKEN) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' });
const put = (id: string, body: unknown, t?: string) => fetch(`${base}/operator/api/tenants/${id}`, { method: 'PUT', headers: H(t), body: JSON.stringify(body) });

describe('運営用の契約管理', () => {
  it('入場は admin@shigotoku.com だけ。同じドメインの他の人・ドメイン外はトークンが正しくても 403', async () => {
    expect((await fetch(`${base}/operator/api/tenants`, { headers: H() })).status).toBe(200);
    expect((await fetch(`${base}/operator/api/tenants`, { headers: H('staff-token') })).status).toBe(403);
    expect((await fetch(`${base}/operator/api/tenants`, { headers: H('gmail-token') })).status).toBe(403);
    expect((await put('acme', { name: 'A', status: 'active', monthlyOpLimit: 100, contractedApps: [] }, 'staff-token')).status).toBe(403);
    expect(await repo.getTenant('acme')).toBeNull();
    expect(audits.filter((a) => a.event === 'operator_forbidden').map((a) => a.operator)).toContain('staff@shigotoku.com');
  });
  it('変更の記録に運営者のメールが残る', async () => {
    const r = await put('acme', { name: 'A社', status: 'active', monthlyOpLimit: 100, contractedApps: [] });
    expect(r.status).toBe(200);
    expect(audits.find((a) => a.event === 'operator_tenant_created')?.operator).toBe('admin@shigotoku.com');
  });
  it('トークンなし・違うトークンは拒否。続けて失敗すると一時的に拒否', async () => {
    expect((await fetch(`${base}/operator/api/tenants`)).status).toBe(401);
    expect((await fetch(`${base}/operator/api/tenants`, { headers: H('wrong') })).status).toBe(401);
    for (let i = 0; i < 4; i++) await fetch(`${base}/operator/api/tenants`, { headers: H('wrong') });
    expect((await fetch(`${base}/operator/api/tenants`, { headers: H() })).status).toBe(429);
    expect(audits.some((a) => a.event === 'operator_auth_failed')).toBe(true);
  });

  it('会社を作成・更新でき、契約アプリ・席数・ドメインが保存される。監査ログに残る', async () => {
    const r = await put('acme', { name: 'アクメ株式会社', contractedApps: ['buzzit', 'runwith'], seatLimit: 5, allowedDomains: ['Acme.co.jp'], verifiedDomains: ['acme.co.jp'], microsoftTenantId: '11111111-2222-3333-4444-555555555555', mobilePolicy: 'block' });
    expect(r.status).toBe(200);
    const t = await repo.getTenant('acme');
    expect(t).toMatchObject({ name: 'アクメ株式会社', contractedApps: ['buzzit', 'runwith'], seatLimit: 5, allowedDomains: ['acme.co.jp'], mobilePolicy: 'block', status: 'active' });
    expect((await put('acme', { name: 'アクメ', seatLimit: null })).status).toBe(200);
    expect((await repo.getTenant('acme'))?.seatLimit).toBeUndefined();
    expect((await repo.getTenant('acme'))?.contractedApps).toEqual(['buzzit', 'runwith']); // 未指定の項目は維持
    expect(audits.map((a) => a.event)).toEqual(['operator_tenant_created', 'operator_tenant_updated']);
    expect(audits.every((a) => a.tenant_id === 'acme' && !JSON.stringify(a).includes(TOKEN))).toBe(true);
  });

  it('不正な入力は保存しない(ID・存在しないアプリ・ドメイン・GUID・席数)', async () => {
    for (const [id, b] of [
      ['Bad ID', { name: 'x' }],
      ['ok-id', { name: '' }],
      ['ok-id', { name: 'x', contractedApps: ['nonexistent'] }],
      ['ok-id', { name: 'x', allowedDomains: ['not a domain'] }],
      ['ok-id', { name: 'x', microsoftTenantId: 'abc' }],
      ['ok-id', { name: 'x', seatLimit: 0 }],
      ['ok-id', { name: 'x', status: 'deleted' }],
    ] as const) {
      expect((await put(id, b)).status).toBe(400);
    }
    expect(await repo.getTenant('ok-id')).toBeNull();
  });

  it('現在のアカウント数より少ない席数にはできない。最初のオーナーを発行できる(重複・席数超過は不可)', async () => {
    await put('acme', { name: 'アクメ', seatLimit: 1 });
    const o = await fetch(`${base}/operator/api/tenants/acme/owner`, { method: 'POST', headers: H(), body: JSON.stringify({ email: 'Owner@Acme.co.jp' }) });
    expect(o.status).toBe(200);
    expect((await repo.findUserByEmail('owner@acme.co.jp'))?.role).toBe('owner');
    expect((await fetch(`${base}/operator/api/tenants/acme/owner`, { method: 'POST', headers: H(), body: JSON.stringify({ email: 'owner@acme.co.jp' }) })).status).toBe(409);
    expect((await fetch(`${base}/operator/api/tenants/acme/owner`, { method: 'POST', headers: H(), body: JSON.stringify({ email: 'second@acme.co.jp' }) })).status).toBe(409); // 席数 1 が満席
    await put('acme', { name: 'アクメ', seatLimit: 3 });
    repo.users.set('x2', { id: 'x2', tenantId: 'acme', email: 'x2@acme.co.jp', role: 'member', status: 'active' });
    expect((await put('acme', { name: 'アクメ', seatLimit: 1 })).status).toBe(409);
    expect((await fetch(`${base}/operator/api/tenants/none/owner`, { method: 'POST', headers: H(), body: JSON.stringify({ email: 'a@b.co.jp' }) })).status).toBe(404);
  });

  it('一覧は使用席数つき。画面は no-store で、トークンを画面に埋め込まない', async () => {
    await put('acme', { name: 'アクメ', contractedApps: ['buzzit'] });
    const l = (await (await fetch(`${base}/operator/api/tenants`, { headers: H() })).json()) as { tenants: unknown[]; products: Array<{ id: string }> };
    expect(l.tenants[0]).toMatchObject({ id: 'acme', seatsUsed: 0 });
    expect(l.products.map((p) => p.id)).toContain('buzzit');
    const page = await fetch(`${base}/operator`);
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(await page.text()).not.toContain(TOKEN);
  });

  it('parseTenantInput: 未指定の項目は現在値を維持する', () => {
    const r = parseTenantInput('acme', { name: '新名称' }, { id: 'acme', name: '旧', status: 'suspended', monthlyOpLimit: 5, contractedApps: ['clipit'], seatLimit: 3 });
    expect('tenant' in r && r.tenant).toMatchObject({ name: '新名称', status: 'suspended', monthlyOpLimit: 5, contractedApps: ['clipit'], seatLimit: 3 });
  });
});