import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authApi } from "@/lib/api";

// Forgot password, no session needed (server lib/passwordReset.ts). ForgotPassword asks for the link; ResetPassword is
// where the link opens. The answer is the same whether or not the email has a login.

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">{children}</CardContent>
      </Card>
    </div>
  );
}

const BackToSignIn = ({ label = "Back to sign in" }: { label?: string }) => (
  <Link to="/login" className="text-sm underline">
    {label}
  </Link>
);

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await authApi.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the link");
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Frame title="Check your email">
        <p>
          If <b>{email.trim()}</b> has a Stock Data sign-in, a link to choose a new password is on its way. It works once, for one hour.
        </p>
        <p className="text-muted-foreground">Nothing after a few minutes? Look in your spam folder, or ask Tech Support to reset your password.</p>
        <BackToSignIn />
      </Frame>
    );
  }
  return (
    <Frame title="Forgot your password?">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-muted-foreground">Type the email you sign in with. We will email you a link to choose a new password.</p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="forgot-email">Email</Label>
          <Input id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        </div>
        {error && <p className="text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>
          {busy ? "Sending…" : "Email me a link"}
        </Button>
      </form>
      <BackToSignIn />
    </Frame>
  );
}

export function ResetPassword() {
  // the link's code is after the #; taken out of the address bar (and the browser's history) once read
  const [code] = useState(() => window.location.hash.slice(1));
  const [welcome] = useState(() => window.location.search === "?welcome"); // someone new, from the welcome email
  useEffect(() => {
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mismatch = again.length > 0 && next !== again;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await authApi.resetPassword(code, next);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the new password");
    } finally {
      setBusy(false);
    }
  }

  const askAgain = (
    <Link to="/forgot-password" className="underline">
      Ask for a new link
    </Link>
  );
  if (!code) {
    return (
      <Frame title="This link is not complete">
        <p>Open the link from the email again, or ask for a new one.</p>
        {askAgain}
      </Frame>
    );
  }
  if (done) {
    return (
      <Frame title={welcome ? "You're all set" : "Password changed"}>
        <p>{welcome ? "Sign in with your email and the password you just chose." : "Sign in with your new password. Anywhere you were signed in before is signed out."}</p>
        <BackToSignIn label="Sign in" />
      </Frame>
    );
  }
  return (
    <Frame title={welcome ? "Welcome to Stock Data" : "Choose a new password"}>
      {welcome && <p className="text-muted-foreground">Choose the password you will sign in with.</p>}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-new">New password</Label>
          <Input id="reset-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
          <span className="text-xs text-muted-foreground">At least 10 characters; not your email.</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-again">New password again</Label>
          <Input id="reset-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
          {mismatch && <span className="text-xs text-destructive">Not the same as the new password</span>}
        </div>
        {error && <p className="text-destructive">{error}</p>}
        <Button type="submit" disabled={busy || next.length < 10 || next !== again}>
          {busy ? "Saving…" : welcome ? "Save my password" : "Save my new password"}
        </Button>
      </form>
      {error && askAgain}
    </Frame>
  );
}
