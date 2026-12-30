import { hasRole, type Role, type SessionUser } from "@hobbystall/shared";
import {
  type QueryClient,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
} from "react";
import { api, isApiError } from "@/lib/api-client";

interface AuthState {
  user: SessionUser | null;
  /** True when the session ended on its own, not by signing out. */
  sessionExpired: boolean;
  loading: boolean;
  error: unknown;
  setUser: (user: SessionUser | null) => void;
  /** True when the signed-in user has at least `role`. */
  can: (role: Role) => boolean;
  refetch: () => void;
}

const AuthContext = createContext<AuthState | null>(null);
export const ME_QUERY_KEY = ["auth", "me"] as const;
const EXPIRED_QUERY_KEY = ["auth", "expired"] as const;

/** Drops the signed-in user after a 401. `RequireAuth` then leads to sign in, which says that the session expired. */
export function expireSession(queryClient: QueryClient): void {
  if (!queryClient.getQueryData(ME_QUERY_KEY)) return;
  queryClient.setQueryData(EXPIRED_QUERY_KEY, true);
  queryClient.setQueryData(ME_QUERY_KEY, null);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: async ({ signal }) => {
      try {
        const answer = await api("auth.me", { signal, skipAuthRedirect: true });
        queryClient.setQueryData(EXPIRED_QUERY_KEY, false);
        return answer.user;
      } catch (error) {
        if (isApiError(error) && error.status === 401) {
          expireSession(queryClient);
          return null;
        }
        throw error;
      }
    },
    staleTime: 5 * 60_000,
    retry: (count, error) =>
      !(isApiError(error) && error.status < 500) && count < 2,
  });
  // Only `expireSession` and a new sign-in change this; there is nothing to fetch.
  const { data: expired } = useQuery({
    queryKey: EXPIRED_QUERY_KEY,
    queryFn: skipToken,
    initialData: false,
  });
  const user = me.data ?? null;
  const setUser = useCallback(
    (next: SessionUser | null) => {
      queryClient.setQueryData(EXPIRED_QUERY_KEY, false);
      queryClient.setQueryData(ME_QUERY_KEY, next);
    },
    [queryClient],
  );
  const value = useMemo<AuthState>(
    () => ({
      user,
      sessionExpired: !user && expired === true,
      loading: me.isPending,
      error: me.error,
      setUser,
      can: (role) => !!user && hasRole(user.role, role),
      refetch: () => void me.refetch(),
    }),
    [user, me.isPending, me.error, setUser, me, expired],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** Shorthand for role checks in components. */
export function useCan(role: Role): boolean {
  return useAuth().can(role);
}
