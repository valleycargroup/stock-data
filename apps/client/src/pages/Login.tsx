import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import DevUserSwitcherSlot from "@/components/DevUserSwitcherSlot";
import { authApi, SIGNED_OUT_KEY } from "@/lib/api";

// why the last session ended (turned off, password reset), set by lib/api.ts. Read without removing it: the sign-in
// page can be rendered more than once (StrictMode's double render, a second load of /login), and a read that also
// removed it left the page that stays with nothing to show. It is forgotten when someone signs in (AuthContext).
function signedOutReason(): string | null {
  try {
    return sessionStorage.getItem(SIGNED_OUT_KEY);
  } catch {
    return null;
  }
}

const Login = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ended] = useState(signedOutReason);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // offered only while it is on and this server can send email
  const [canReset, setCanReset] = useState(false);
  useEffect(() => {
    authApi.options().then((o) => setCanReset(o.forgotPassword)).catch(() => undefined);
  }, []);

  // no page asked for: "/" sends each person to the first tab they may open (a rep cannot open the Dashboard)
  const from = (location.state as { from?: string })?.from ?? "/";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Stock Data</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
            {ended && !error && <p className="text-sm text-muted-foreground">{ended}</p>}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
          {canReset && (
            <Link to="/forgot-password" className="mt-4 block text-sm underline">
              Forgot your password?
            </Link>
          )}
          <DevUserSwitcherSlot className="mt-4" />
        </CardContent>
      </Card>
    </div>
  );
};

export default Login;
