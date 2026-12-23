import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, clearAuth, getStoredUser, getToken, setAuth } from './api';
import type { User } from './types';

interface AuthResponse {
  token: string;
  user: User;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, displayName: string) => Promise<void>;
  setupAdmin: (username: string, password: string, displayName: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => getStoredUser<User>());
  const [loading, setLoading] = useState<boolean>(() => Boolean(getToken()));

  useEffect(() => {
    let cancelled = false;
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api<User>('/api/auth/me')
      .then((me) => {
        if (!cancelled) setUser(me);
      })
      .catch(() => {
        if (!cancelled) {
          clearAuth();
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener('webarchi:unauthorized', onUnauthorized);
    return () => window.removeEventListener('webarchi:unauthorized', onUnauthorized);
  }, []);

  const applyResponse = useCallback((response: AuthResponse) => {
    setAuth(response.token, response.user);
    setUser(response.user);
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      const response = await api<AuthResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      applyResponse(response);
    },
    [applyResponse],
  );

  const register = useCallback(
    async (username: string, password: string, displayName: string) => {
      const response = await api<AuthResponse>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, password, displayName }),
      });
      applyResponse(response);
    },
    [applyResponse],
  );

  const setupAdmin = useCallback(
    async (username: string, password: string, displayName: string) => {
      const response = await api<AuthResponse>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ username, password, displayName }),
      });
      applyResponse(response);
    },
    [applyResponse],
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const response = await api<AuthResponse>('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      applyResponse(response);
    },
    [applyResponse],
  );

  const logout = useCallback(() => {
    clearAuth();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, setupAdmin, changePassword, logout }),
    [user, loading, login, register, setupAdmin, changePassword, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}
