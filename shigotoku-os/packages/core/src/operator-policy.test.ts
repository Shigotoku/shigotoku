import { describe, expect, it } from 'vitest';
import { DEFAULT_OPERATOR_POLICY, isOperatorAllowed } from './operator-policy.ts';

describe('運営者の入場ポリシー', () => {
  it('既定は admin@shigotoku.com だけ', () => {
    expect(isOperatorAllowed('admin@shigotoku.com', DEFAULT_OPERATOR_POLICY)).toBe(true);
    expect(isOperatorAllowed('ADMIN@Shigotoku.com', DEFAULT_OPERATOR_POLICY)).toBe(true);
    expect(isOperatorAllowed('staff@shigotoku.com', DEFAULT_OPERATOR_POLICY)).toBe(false);
  });
  it('ドメイン外・紛らわしいドメインは不可', () => {
    expect(isOperatorAllowed('admin@evil.com', DEFAULT_OPERATOR_POLICY)).toBe(false);
    expect(isOperatorAllowed('admin@shigotoku.com.evil.com', DEFAULT_OPERATOR_POLICY)).toBe(false);
    expect(isOperatorAllowed('admin@sub.shigotoku.com', { ...DEFAULT_OPERATOR_POLICY, domainOpen: true })).toBe(false);
    expect(isOperatorAllowed('', DEFAULT_OPERATOR_POLICY)).toBe(false);
  });
  it('許可リストにドメイン外のメールがあっても通さない', () => {
    expect(isOperatorAllowed('x@gmail.com', { ...DEFAULT_OPERATOR_POLICY, emails: ['x@gmail.com'] })).toBe(false);
  });
  it('domainOpen なら shigotoku.com の誰でも可', () => {
    expect(isOperatorAllowed('staff@shigotoku.com', { ...DEFAULT_OPERATOR_POLICY, domainOpen: true })).toBe(true);
  });
});
