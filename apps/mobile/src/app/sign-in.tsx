import { useRouter } from 'expo-router';
import { useEffect } from 'react';

import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { useSession } from '@/features/auth/session-context';
import { getWorkspacePath } from '@/features/auth/role-access';
import { OtpSignInScreen } from '@/features/auth/otp-sign-in-screen';

export default function SignInRoute() {
  const router = useRouter();
  const { isRestoring, user } = useSession();
  const workspacePath = getWorkspacePath(user?.role);

  useEffect(() => {
    if (!isRestoring && workspacePath) router.replace(workspacePath);
  }, [isRestoring, router, workspacePath]);

  if (isRestoring || workspacePath) return <AppScreen><StatePanel kind="loading" title="Restoring your session" message="Checking your account securely." /></AppScreen>;
  return <OtpSignInScreen />;
}
