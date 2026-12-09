import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';

import type { UserRole } from '@/types/api';
import { getCurrentUser, verifyOtp, type CurrentUser } from './api';
import { isSupportedUserRole } from './role-access';
import { restoreStoredSession } from './session-persistence.mjs';

const ACCESS_TOKEN_KEY = 'worli-dairy-access-token';

type Session = {
  accessToken: string | null;
  user: CurrentUser | null;
  isRestoring: boolean;
  signIn(phone: string, otp: string): Promise<UserRole>;
  signOut(): void;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);

  useEffect(() => {
    let isMounted = true;
    const readToken = async () => await SecureStore.isAvailableAsync()
      ? SecureStore.getItemAsync(ACCESS_TOKEN_KEY)
      : null;
    const clearToken = async () => {
      if (await SecureStore.isAvailableAsync()) await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
    };

    void restoreStoredSession(readToken, getCurrentUser, isSupportedUserRole, clearToken).then((restored) => {
      if (!isMounted) return;
      if (restored) {
        setAccessToken(restored.accessToken);
        setUser(restored.user);
      }
    }).finally(() => {
      if (isMounted) setIsRestoring(false);
    });

    return () => { isMounted = false; };
  }, []);

  const session = useMemo<Session>(() => ({
    accessToken,
    user,
    isRestoring,
    async signIn(phone, otp) {
      setAccessToken(null);
      setUser(null);
      let secureStoreAvailable = false;
      try {
        secureStoreAvailable = await SecureStore.isAvailableAsync();
        if (secureStoreAvailable) await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);

        const token = await verifyOtp(phone, otp);
        const currentUser = await getCurrentUser(token);
        if (!isSupportedUserRole(currentUser.role)) throw new Error('This account has an unsupported role. Contact support.');
        if (secureStoreAvailable) await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token);
        setAccessToken(token);
        setUser(currentUser);
        return currentUser.role;
      } catch (cause) {
        if (secureStoreAvailable) {
          try {
            await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
          } catch {
            // Login remains failed; do not establish an in-memory session.
          }
        }
        setAccessToken(null);
        setUser(null);
        throw cause;
      }
    },
    signOut() {
      setAccessToken(null);
      setUser(null);
      void SecureStore.isAvailableAsync().then((available) => {
        if (available) return SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
      }).catch(() => {
        // Keep the in-memory session cleared if secure storage is unavailable.
      });
    },
  }), [accessToken, isRestoring, user]);

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside SessionProvider.');
  return session;
}
