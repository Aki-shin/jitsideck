import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_MEMBER_PERMISSIONS,
  getFallbackRolePermissions,
  type RolePermissions,
  type UserDTO,
} from '@jitsideck/shared';
import { api, getStoredToken, setStoredToken } from '../api/client';
import { invalidateCache } from '../api/cache';
import { resetRealtimeConnection } from '../hooks/useRealtime';

const USER_CACHE_KEY = 'jitsideck_cached_user';

function readCachedUser(): UserDTO | null {
  if (!getStoredToken()) return null;
  try {
    const raw = sessionStorage.getItem(USER_CACHE_KEY);
    return raw ? (JSON.parse(raw) as UserDTO) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: UserDTO | null): void {
  try {
    if (user) {
      sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
    } else {
      sessionStorage.removeItem(USER_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

interface AuthContextValue {
  user: UserDTO | null;
  loading: boolean;
  permissions: RolePermissions;
  login: (email: string, password: string) => Promise<void>;
  completeSsoLogin: (code: string) => Promise<void>;
  updateProfile: (payload: { name: string; avatarUrl?: string | null }) => Promise<UserDTO>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const initialCached = readCachedUser();
  const [user, setUser] = useState<UserDTO | null>(initialCached);
  const [loading, setLoading] = useState<boolean>(() => Boolean(getStoredToken()) && !initialCached);

  const refreshUser = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      writeCachedUser(null);
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api.get<{ user: UserDTO }>('/api/auth/me');
      writeCachedUser(data.user);
      setUser(data.user);
    } catch {
      setStoredToken(null);
      writeCachedUser(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
    const handleUnauth = () => {
      setStoredToken(null);
      writeCachedUser(null);
      invalidateCache();
      setUser(null);
      resetRealtimeConnection();
    };
    window.addEventListener('jitsideck:unauthorized', handleUnauth);
    return () => window.removeEventListener('jitsideck:unauthorized', handleUnauth);
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await api.post<{ token: string; user: UserDTO }>(
      '/api/auth/login',
      { email, password },
      true,
    );
    invalidateCache();
    setStoredToken(data.token);
    writeCachedUser(data.user);
    setUser(data.user);
    resetRealtimeConnection();
  }, []);

  const completeSsoLogin = useCallback(async (code: string) => {
    const data = await api.post<{ token: string; user: UserDTO }>(
      '/api/auth/sso/exchange',
      { code },
      true,
    );
    invalidateCache();
    setStoredToken(data.token);
    writeCachedUser(data.user);
    setUser(data.user);
    resetRealtimeConnection();
  }, []);

  const updateProfile = useCallback(
    async (payload: { name: string; avatarUrl?: string | null }): Promise<UserDTO> => {
      const data = await api.patch<{ user: UserDTO; token?: string }>('/api/auth/profile', payload);
      if (data.token) {
        setStoredToken(data.token);
      }
      writeCachedUser(data.user);
      setUser(data.user);
      invalidateCache('/api/users');
      return data.user;
    },
    [],
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    writeCachedUser(null);
    invalidateCache();
    setUser(null);
    resetRealtimeConnection();
  }, []);

  const permissions = useMemo<RolePermissions>(() => {
    if (!user) return DEFAULT_MEMBER_PERMISSIONS;
    return user.permissions ?? getFallbackRolePermissions(user.role);
  }, [user]);

  const value = useMemo(
    () => ({
      user,
      loading,
      permissions,
      login,
      completeSsoLogin,
      updateProfile,
      logout,
      refreshUser,
    }),
    [user, loading, permissions, login, completeSsoLogin, updateProfile, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
