import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { authApi, type AuthUser } from "@/lib/api";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  // Adopt a session the server has already issued (token + its user).
  applySession: (session: { token: string; user: AuthUser }) => void;
  logout: () => void;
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
    localStorage.removeItem(authApi.tokenStorageKey);
    setUser(null);
  }

  return <AuthContext.Provider value={{ user, loading, login, applySession, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
