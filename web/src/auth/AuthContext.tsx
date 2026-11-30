import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Navigate, useLocation } from "react-router";

import { getSession, logout as endSession } from "../api/auth";

/** What the app knows about the visitor. */
export type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "user"; email: string };

type AuthValue = {
  state: AuthState;
  refresh(): Promise<void>;
  logout(): Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => character.charCodeAt(0) < 32);
}

/** Return the value when it is a path inside the app. Return "/" in any other case. */
export function safeNext(value: string | null): string {
  const isLocalPath =
    value !== null &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !hasControlCharacter(value);
  return isLocalPath ? value : "/";
}

function toState(user: { email: string } | null): AuthState {
  return user ? { status: "user", email: user.email } : { status: "anonymous" };
}

/** Load the session when it mounts and give its state to the app. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const refresh = useCallback(async () => {
    setState(toState(await getSession()));
  }, []);

  const logout = useCallback(async () => {
    await endSession();
    setState({ status: "anonymous" });
  }, []);

  useEffect(() => {
    let active = true;
    getSession()
      .then(toState, (): AuthState => ({ status: "anonymous" }))
      .then((next) => {
        if (active) {
          setState(next);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(
    () => ({ state, refresh, logout }),
    [state, refresh, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Return the auth state and its actions. */
export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error("useAuth needs an AuthProvider.");
  }
  return value;
}

/** Show the children to a logged-in user. Send an anonymous visitor to the login page. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const { pathname, search } = useLocation();
  if (state.status === "loading") {
    return null;
  }
  if (state.status === "anonymous") {
    const next = encodeURIComponent(`${pathname}${search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return children;
}
