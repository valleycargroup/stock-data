import { useState } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { authApi } from "@/lib/api";

// Choosing your own password (Settings > Users). Two places: the screen everyone sees after signing in with a
// temporary password (they can do nothing else until it is done), and "Change my password" at the bottom of the
// sidebar. The server checks the current password and the rules (apps/server/src/routes/auth.route.ts) and ends
// every other session; this browser gets a new one.

function PasswordForm({ forced, onDone }: { forced: boolean; onDone: () => void }) {
  const { applySession } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && next !== again;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next !== again) return setError("The two new passwords are not the same");
    setBusy(true);
    try {
      applySession(await authApi.changePassword(current, next));
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw-current">{forced ? "Temporary password (the one you just signed in with)" : "Current password"}</Label>
        <Input id="pw-current" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw-new">New password</Label>
        <Input id="pw-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
        <span className="text-xs text-muted-foreground">At least 10 characters; not your email, not the one you have now.</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pw-again">New password again</Label>
        <Input id="pw-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
        {mismatch && <span className="text-xs text-destructive">Not the same as the new password</span>}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy || !current || next.length < 10 || mismatch}>
        {busy ? "Saving…" : "Save my new password"}
      </Button>
    </form>
  );
}

// After signing in with a temporary password: nothing else is reachable (the server refuses the rest too)
export function ForcedPasswordChange() {
  const { user, logout } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Choose your own password</CardTitle>
          <p className="text-sm text-muted-foreground">
            You signed in as {user?.email} with a temporary password. Choose your own before you go on; nobody else will know it.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <PasswordForm forced onDone={() => undefined} />
          <Button variant="ghost" size="sm" onClick={logout}>
            Log out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

// "Change my password" in the sidebar's user area (everyone)
export function ChangePasswordButton() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="w-full justify-start gap-2" onClick={() => setOpen(true)}>
        <KeyRound className="h-4 w-4" />
        Change my password
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Change my password</DialogTitle>
            <DialogDescription>You stay signed in here; anywhere else you are signed in is signed out.</DialogDescription>
          </DialogHeader>
          {open && (
            <PasswordForm
              forced={false}
              onDone={() => {
                setOpen(false);
                toast({ title: "Password changed", description: "Use it the next time you sign in." });
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
