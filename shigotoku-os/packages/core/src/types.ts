// Shigotoku Core: 全製品で共通の、テナント・ユーザー・グループ・領域の権限の型(ADR-OS-0023)。製品固有のデータは含めない。
export interface Tenant {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  /** 1 か月あたりの MCP 操作回数の上限 */
  monthlyOpLimit: number;
  /** 契約しているシゴトクのアプリ(apps-catalog の product の id)。契約はシゴトク側が管理し、顧客は変更できない */
  contractedApps?: string[];
  /** 発行できるアカウント数の上限(契約の席数)。未設定は無制限 */
  seatLimit?: number;
  /** スマホ(携帯端末)からの利用。allow: 制限なし / restrict(既定): 制限中の領域は見えない / block: 使えない */
  mobilePolicy?: 'allow' | 'restrict' | 'block';
  /** Google ログインで許可する組織ドメイン(hd)。設定時は、このドメインの Google アカウントだけがログインできる */
  allowedDomains?: string[];
  /** Microsoft ログインを許可する顧客の Microsoft Entra テナント ID(GUID)。未設定なら Microsoft ログインは使えない */
  microsoftTenantId?: string;
  /** 運営者が確認した、この会社のメールドメイン。Microsoft ログインのメールを、アプリへのシングルサインオンで『確認済み』として渡してよい範囲 */
  verifiedDomains?: string[];
}

export interface User {
  id: string;
  tenantId: string;
  email: string;
  role: 'owner' | 'admin' | 'member';
  status: 'active' | 'removed';
  /** このアカウントが開けるアプリ(契約中のものに限る)。未設定は契約中のすべて。OS の画面上の権限(アプリ側の権限は別) */
  appAccess?: string[];
  /** この時刻より前に作られたログインセッションは無効(全端末ログアウト) */
  sessionsValidFrom?: string;
}

/** 領域(労務・会計など)の閲覧設定。folderId 配下の資料は、restricted のとき allowedUserIds と owner/admin だけが見える */
export interface AreaAcl {
  tenantId: string;
  areaId: string;
  folderId?: string;
  restricted: boolean;
  allowedUserIds: string[];
  /** 許可するグループ(部署・チームなど)。そのグループのメンバーも見られる */
  allowedGroupIds?: string[];
  updatedBy: string;
  updatedAt: string;
}

/** グループ(部署・チームなど。階層はなく、1 人が複数に入れる)。領域の閲覧許可を、人ごとではなくグループ単位で行うために使う */
export interface Group {
  id: string;
  tenantId: string;
  name: string;
  memberIds: string[];
}
