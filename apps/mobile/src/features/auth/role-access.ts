import { USER_ROLES, type UserRole } from '@worli-dairy/shared';

export type WorkspacePath = '/consumer' | '/rider' | '/admin';
export type AuthRoute = WorkspacePath | '/sign-in';

export const WORKSPACE_PATHS: Record<UserRole, WorkspacePath> = {
  consumer: '/consumer',
  rider: '/rider',
  admin: '/admin',
};

export function isSupportedUserRole(role: unknown): role is UserRole {
  return typeof role === 'string' && USER_ROLES.some((supportedRole) => supportedRole === role);
}

export function getWorkspacePath(role: unknown): WorkspacePath | null {
  return isSupportedUserRole(role) ? WORKSPACE_PATHS[role] : null;
}

export function getRoleRouteRedirect(
  requiredRole: UserRole,
  accessTokenPresent: boolean,
  userRole: unknown,
): AuthRoute | null {
  if (!accessTokenPresent || !isSupportedUserRole(userRole)) return '/sign-in';
  if (userRole !== requiredRole) return WORKSPACE_PATHS[userRole];
  return null;
}
