import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  getActiveSessionUser,
  isLocalWorkspaceSessionActive,
  signOutAccount,
} from '../services/workspaceBackend';
import type { UserProfile } from '../types/auth';

interface AuthContextValue {
  user: UserProfile | null;
  isAuthReady: boolean;
  setUser: (user: UserProfile | null) => void;
  refreshUser: () => Promise<UserProfile | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  const refreshUser = useCallback(async (): Promise<UserProfile | null> => {
    try {
      const profile = await getActiveSessionUser();
      setUser(profile);
      return profile;
    } catch {
      setUser(null);
      return null;
    } finally {
      setIsAuthReady(true);
    }
  }, []);

  useEffect(() => {
    void refreshUser();

    if (isSupabaseConfigured && supabase) {
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange((event, session) => {
        if (!session?.user) {
          // Let refreshUser() resolve both Supabase and server-side admin sessions on startup,
          // and never clear an active server-side admin session when Supabase has no session.
          if (event === 'INITIAL_SESSION' || isLocalWorkspaceSessionActive()) {
            return;
          }
          setUser(null);
          setIsAuthReady(true);
          return;
        }
        void refreshUser();
      });
      return () => {
        subscription.unsubscribe();
      };
    }
    return undefined;
  }, [refreshUser]);

  const signOut = useCallback(async () => {
    await signOutAccount();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, isAuthReady, setUser, refreshUser, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
