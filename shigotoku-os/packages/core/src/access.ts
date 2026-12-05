// Shigotoku Core の判定ロジック(契約・席数・権限)。ADR-OS-0023。
// 判定は Core のみで行い、各製品はこの結果を使う。副作用なし・入出力は引数のみ。
import type { AreaAcl, Tenant, User } from './types.ts';

export const isAdmin = (u: Pick<User, 'role'>): boolean => u.role === 'owner' || u.role === 'admin';

/** テナントが、そのアプリを契約しているか */
export const isAppContracted = (tenant: Pick<Tenant, 'contractedApps'> | null | undefined, appId: string): boolean =>
  (tenant?.contractedApps ?? []).includes(appId);

/** 契約中で、かつそのアカウントに開く許可(appAccess)があるか。appAccess 未設定は契約中のすべて */
export const canOpenApp = (
  tenant: Pick<Tenant, 'contractedApps'> | null | undefined,
  user: Pick<User, 'appAccess'>,
  appId: string,
): boolean => isAppContracted(tenant, appId) && (!user.appAccess || user.appAccess.includes(appId));

/** 今まさに使ってよいか(会社・アカウントとも有効で、契約と権限もある)。SSO の発行・引き渡しの判定に使う */
export const canUseAppNow = (
  tenant: Pick<Tenant, 'status' | 'contractedApps'> | null | undefined,
  user: Pick<User, 'status' | 'appAccess'>,
  appId: string,
): boolean => tenant?.status === 'active' && user.status === 'active' && canOpenApp(tenant, user, appId);

/** 契約の席数に空きがあるか。seatLimit 未設定は無制限 */
export const hasFreeSeat = (tenant: Pick<Tenant, 'seatLimit'> | null | undefined, activeUsers: number): boolean =>
  tenant?.seatLimit === undefined || activeUsers < tenant.seatLimit;

/**
 * 領域を見られるか。制限なし → 誰でも。制限あり → (携帯制限中でなく)かつ、管理者・許可された個人・許可されたグループのメンバー。
 */
export const canViewArea = (a: {
  restricted: boolean;
  acl?: Pick<AreaAcl, 'allowedUserIds' | 'allowedGroupIds'>;
  user: Pick<User, 'id' | 'role'>;
  myGroupIds: ReadonlySet<string>;
  mobileLimited: boolean;
}): boolean =>
  !a.restricted ||
  (!a.mobileLimited &&
    (isAdmin(a.user) ||
      (a.acl?.allowedUserIds ?? []).includes(a.user.id) ||
      (a.acl?.allowedGroupIds ?? []).some((g) => a.myGroupIds.has(g))));
