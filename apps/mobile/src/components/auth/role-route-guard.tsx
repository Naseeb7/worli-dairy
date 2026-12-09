import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { useSession } from '@/features/auth/session-context';
import type { UserRole } from '@/types/api';
import { getRoleRouteRedirect } from '@/features/auth/role-access';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';

export function RoleRouteGuard({ role, children }: { role: UserRole; children: ReactNode }) {
  const { accessToken, user, isRestoring } = useSession();
  if (isRestoring) return <AppScreen><StatePanel kind="loading" title="Restoring your session" message="Checking your account securely." /></AppScreen>;
  const redirectPath = getRoleRouteRedirect(role, Boolean(accessToken), user?.role);

  if (redirectPath) return <Redirect href={redirectPath} />;

  return children;
}
