import type { UserRole } from '@/types/api';

export type WorkspacePath = '/consumer' | '/rider' | '/admin';
export type SignInPath = '/consumer/sign-in' | '/rider/sign-in' | '/admin/sign-in';
export type RolePath = WorkspacePath | SignInPath;

export const WORKSPACE_PATHS: Record<UserRole, WorkspacePath> = {
  consumer: '/consumer',
  rider: '/rider',
  admin: '/admin',
};

export const SIGN_IN_PATHS: Record<UserRole, SignInPath> = {
  consumer: '/consumer/sign-in',
  rider: '/rider/sign-in',
  admin: '/admin/sign-in',
};

export function hasExpectedRole(actualRole: UserRole, expectedRole: UserRole): boolean {
  return actualRole === expectedRole;
}

export function getRoleRouteRedirect(
  requiredRole: UserRole,
  accessTokenPresent: boolean,
  userRole: UserRole | null,
  isSignInRoute: boolean,
): RolePath | null {
  if (!accessTokenPresent || !userRole) {
    return isSignInRoute ? null : SIGN_IN_PATHS[requiredRole];
  }

  if (isSignInRoute || userRole !== requiredRole) return WORKSPACE_PATHS[userRole];
  return null;
}

export function roleDisplayName(role: UserRole): string {
  return role[0].toUpperCase() + role.slice(1);
}
