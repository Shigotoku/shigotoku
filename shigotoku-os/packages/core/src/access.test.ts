import { describe, expect, it } from 'vitest';
import { canOpenApp, canUseAppNow, canViewArea, hasFreeSeat, isAdmin } from './access.ts';

const t = { status: 'active' as const, contractedApps: ['buzzit'] };
describe('Core 判定', () => {
  it('isAdmin', () => {
    expect(isAdmin({ role: 'owner' })).toBe(true);
    expect(isAdmin({ role: 'admin' })).toBe(true);
    expect(isAdmin({ role: 'member' })).toBe(false);
  });
  it('アプリ: 契約 × appAccess', () => {
    expect(canOpenApp(t, {}, 'buzzit')).toBe(true);
    expect(canOpenApp(t, {}, 'runwith')).toBe(false);
    expect(canOpenApp(t, { appAccess: [] }, 'buzzit')).toBe(false);
    expect(canOpenApp(t, { appAccess: ['buzzit'] }, 'buzzit')).toBe(true);
    expect(canOpenApp(null, {}, 'buzzit')).toBe(false);
  });
  it('今使えるか: 会社・アカウントの状態も見る', () => {
    expect(canUseAppNow(t, { status: 'active' }, 'buzzit')).toBe(true);
    expect(canUseAppNow({ ...t, status: 'suspended' }, { status: 'active' }, 'buzzit')).toBe(false);
    expect(canUseAppNow(t, { status: 'removed' }, 'buzzit')).toBe(false);
  });
  it('席数', () => {
    expect(hasFreeSeat({}, 999)).toBe(true);
    expect(hasFreeSeat({ seatLimit: 3 }, 2)).toBe(true);
    expect(hasFreeSeat({ seatLimit: 3 }, 3)).toBe(false);
  });
  it('領域の閲覧', () => {
    const base = { restricted: true, myGroupIds: new Set(['g1']), mobileLimited: false };
    const me = { id: 'u1', role: 'member' as const };
    expect(canViewArea({ ...base, restricted: false, user: me })).toBe(true);
    expect(canViewArea({ ...base, user: me })).toBe(false);
    expect(canViewArea({ ...base, user: me, acl: { allowedUserIds: ['u1'] } })).toBe(true);
    expect(canViewArea({ ...base, user: me, acl: { allowedUserIds: [], allowedGroupIds: ['g1'] } })).toBe(true);
    expect(canViewArea({ ...base, user: me, acl: { allowedUserIds: [], allowedGroupIds: ['g2'] } })).toBe(false);
    expect(canViewArea({ ...base, user: { id: 'a', role: 'admin' } })).toBe(true);
    expect(canViewArea({ ...base, mobileLimited: true, user: { id: 'a', role: 'admin' } })).toBe(false);
    expect(canViewArea({ ...base, mobileLimited: true, restricted: false, user: me })).toBe(true);
  });
});
