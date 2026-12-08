import { Redirect, useSegments } from 'expo-router';
import type { ReactNode } from 'react';

import { useSession } from '@/features/auth/session-context';
import type { UserRole } from '@/types/api';
import { getRoleRouteRedirect } from '@/features/auth/role-access';

export function RoleRouteGuard({ role, children }: { role: UserRole; children: ReactNode }) {
  const { accessToken, user } = useSession();
  const segments = useSegments();
  const isSignInRoute = segments[1] === 'sign-in';
  const redirectPath = getRoleRouteRedirect(role, Boolean(accessToken), user?.role ?? null, isSignInRoute);

  if (redirectPath) return <Redirect href={redirectPath} />;

  return children;
}
