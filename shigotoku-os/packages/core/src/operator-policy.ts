// 運営者(シゴトク社内)の入場ポリシー。ADR-OS-0023 / Control 要件。
// 既定: shigotoku.com のメールを持つ人のうち、許可リストにある人だけ。許可リストの既定は admin@shigotoku.com のみ。
// domainOpen を true にすると、shigotoku.com のメールなら誰でも入れる(責任者が決めたら切り替える)。
export interface OperatorPolicy {
  /** 許可する運営者のメール(小文字) */
  emails: string[];
  /** 運営者として認めるメールドメイン */
  domain: string;
  /** true: ドメイン内なら誰でも / false: emails に載っている人だけ */
  domainOpen: boolean;
}

export const DEFAULT_OPERATOR_POLICY: OperatorPolicy = { emails: ['admin@shigotoku.com'], domain: 'shigotoku.com', domainOpen: false };

export function isOperatorAllowed(email: string, policy: OperatorPolicy): boolean {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1 || e.slice(at + 1) !== policy.domain.toLowerCase()) return false;
  return policy.domainOpen || policy.emails.map((x) => x.toLowerCase()).includes(e);
}
