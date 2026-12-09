import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { useSession } from '@/features/auth/session-context';
import type { UserRole } from '@/types/api';
import { getRoleRouteRedirect } from '@/features/auth/role-access';

export function RoleRouteGuard({ role, children }: { role: UserRole; children: ReactNode }) {
  const { accessToken, user } = useSession();
  const redirectPath = getRoleRouteRedirect(role, Boolean(accessToken), user?.role);

  if (redirectPath) return <Redirect href={redirectPath} />;

  return children;
}
