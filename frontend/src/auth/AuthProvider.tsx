import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { ApiError, api } from '../lib/api';
import type { AuthUser, LoginInput, MeResponse } from './types';

const AUTH_KEY = ['auth', 'me'] as const;

/** Drop on-site retry drafts so the next identity cannot inherit them. */
function clearSessionDrafts() {
  for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
    const key = sessionStorage.key(index);
    if (key?.startsWith('factory:')) sessionStorage.removeItem(key);
  }
}

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  /** Non-401 failure while checking the session (network/5xx). */
  error: unknown;
  login: (input: LoginInput) => Promise<MeResponse>;
  logout: () => Promise<void>;
  retryMe: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const meQuery = useQuery<MeResponse | null>({
    queryKey: AUTH_KEY,
    queryFn: () => api.get<MeResponse>('/auth/me'),
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  const loginMutation = useMutation({
    mutationFn: (input: LoginInput) => api.post<MeResponse>('/auth/login', input),
    onSuccess: (data) => {
      // Never let the next identity inherit the previous one's cached lists,
      // drafts or task results.
      clearSessionDrafts();
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' });
      queryClient.setQueryData(AUTH_KEY, data);
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSuccess: () => {
      // Clearing every query is intentional: signing out must drop cached
      // business data even if the next person uses the same browser.
      clearSessionDrafts();
      queryClient.removeQueries();
      queryClient.setQueryData(AUTH_KEY, null);
    },
  });

  const login = useCallback(
    async (input: LoginInput) => {
      const result = await loginMutation.mutateAsync(input);
      return result;
    },
    [loginMutation],
  );

  const logout = useCallback(async () => {
    await logoutMutation.mutateAsync();
  }, [logoutMutation]);

  const retryMe = useCallback(() => {
    void meQuery.refetch();
  }, [meQuery]);

  const value = useMemo<AuthContextValue>(() => {
    const unauthorized = meQuery.error instanceof ApiError && meQuery.error.status === 401;
    return {
      user: meQuery.data?.user ?? null,
      isLoading: meQuery.isPending,
      error: meQuery.error && !unauthorized ? meQuery.error : null,
      login,
      logout,
      retryMe,
    };
  }, [meQuery.data, meQuery.error, meQuery.isPending, login, logout, retryMe]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
