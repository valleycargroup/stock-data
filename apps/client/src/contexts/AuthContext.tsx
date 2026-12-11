import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, authApi, SIGNED_OUT_KEY, type AuthUser } from "@/lib/api";

// someone is signed in: the reason the last session ended (shown on the sign-in page) is no longer news
function forgetSignedOutReason() {
  try {
    sessionStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    /* private window */
  }
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  // Adopt a session the server has already issued (token + its user).
  applySession: (session: { token: string; user: AuthUser }) => void;
  logout: () => void;
  // true after Log out in this tab (until someone signs in): the sign-in page then forgets the page that was open,
  // so the next person lands on their own first tab, not the last person's page
  signedOut: boolean;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);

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
    forgetSignedOutReason();
    setSignedOut(false);
    setUser(loggedInUser);
  }

  function applySession(session: { token: string; user: AuthUser }) {
    localStorage.setItem(authApi.tokenStorageKey, session.token);
    forgetSignedOutReason();
    setSignedOut(false);
    setUser(session.user);
  }

  function logout() {
    // tell the server first (Activity > Sign-ins; the person stops showing as On now), then drop the session
    // whatever it answers. The token goes with the call itself: axios adds its headers only after this function
    // has removed the token from localStorage, so the call went without one and was refused (no "Signed out" row).
    const token = localStorage.getItem(authApi.tokenStorageKey);
    if (token) void api.post("/api/auth/logout", null, { headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
    localStorage.removeItem(authApi.tokenStorageKey);
    setSignedOut(true);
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

  return (
    <AuthContext.Provider value={{ user, loading, login, applySession, logout, signedOut, refresh }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
