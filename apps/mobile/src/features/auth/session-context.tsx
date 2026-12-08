import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import { getCurrentUser, verifyOtp, type CurrentUser } from './api';

type Session = {
  accessToken: string | null;
  user: CurrentUser | null;
  signIn(phone: string, otp: string): Promise<void>;
  signOut(): void;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<CurrentUser | null>(null);

  const session = useMemo<Session>(() => ({
    accessToken,
    user,
    async signIn(phone, otp) {
      const token = await verifyOtp(phone, otp);
      const currentUser = await getCurrentUser(token);
      if (currentUser.role !== 'consumer') {
        throw new Error('This account does not have Consumer access.');
      }
      setAccessToken(token);
      setUser(currentUser);
    },
    signOut() {
      setAccessToken(null);
      setUser(null);
    },
  }), [accessToken, user]);

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside SessionProvider.');
  return session;
}
