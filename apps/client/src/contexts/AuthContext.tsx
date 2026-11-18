import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, authApi, type AuthUser } from "@/lib/api";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  // Adopt a session the server has already issued (token + its user).
  applySession: (session: { token: string; user: AuthUser }) => void;
  logout: () => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem(authApi.tokenStorageKey);
    if (!token) {
      setLoading(false);
      return;
    }
    authApi
      .me()
      .then(setUser)
      .catch(() => localStorage.removeItem(authApi.tokenStorageKey))
      .finally(() => setLoading(false));
  }, []);

  async function login(email: string, password: string) {
    const { token, user: loggedInUser } = await authApi.login(email, password);
    localStorage.setItem(authApi.tokenStorageKey, token);
    setUser(loggedInUser);
  }

  function applySession(session: { token: string; user: AuthUser }) {
    localStorage.setItem(authApi.tokenStorageKey, session.token);
    setUser(session.user);
  }

  function logout() {
    // tell the server first (Activity > Sign-ins; the person stops showing as On now), then drop the session
    // whatever it answers
    const token = localStorage.getItem(authApi.tokenStorageKey);
    if (token) void api.post("/api/auth/logout").catch(() => undefined);
    localStorage.removeItem(authApi.tokenStorageKey);
    setUser(null);
  }

  // read the person's permissions again (after a change in Settings > Access that may touch their own)
  async function refresh() {
    try {
      setUser(await authApi.me());
    } catch {
      /* keep what we have */
    }
  }

  return <AuthContext.Provider value={{ user, loading, login, applySession, logout, refresh }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
