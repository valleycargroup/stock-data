import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, type AuthUser } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { firstAccessiblePath } from "@/lib/nav";

const ROLE_LABELS: Record<string, string> = {
  full_admin: "Full admin",
  tech_support: "Tech Support",
  wholesale_rep: "Wholesale rep",
  admin_title: "Title admin",
  transportation: "Transportation",
  d2d_admin: "D2D admin",
  accounts_payable: "Accounts Payable",
  admin_accounts_payable: "Admin + Accounts Payable",
};

// LOCAL DEVELOPMENT ONLY: pick any user and be signed in as them, no
// password. Only ever loaded through DevUserSwitcherSlot, which leaves this
// whole file out of a production build - which is also why the two API
// calls live here and not on the shared authApi. It stays hidden unless the
// server actually offers the dev-login routes (they don't exist outside
// local development - see apps/server/src/routes/dev-login.route.ts).
const DevUserSwitcher = () => {
  const { user, applySession } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ success: boolean; data: AuthUser[] }>("/api/auth/dev/users")
      .then((response) => setUsers(response.data.data))
      .catch(() => setUsers([]));
  }, []);

  if (!users.length) return null;

  async function switchTo(userId: string) {
    setError(null);
    try {
      const response = await api.post<{ success: boolean; data: { token: string; user: AuthUser } }>(
        "/api/auth/dev/login",
        { userId },
      );
      applySession(response.data.data);
      navigate(firstAccessiblePath(response.data.data.user), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch user");
    }
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-dashed p-2">
      <span className="text-xs font-medium text-muted-foreground">Local dev: sign in as</span>
      <Select value={user?.id ?? ""} onValueChange={switchTo}>
        <SelectTrigger className="h-8 text-xs">
          <SelectValue placeholder="Choose a user" />
        </SelectTrigger>
        <SelectContent>
          {users.map((u) => (
            <SelectItem key={u.id} value={u.id} className="text-xs">
              {u.group_label ?? ROLE_LABELS[u.role] ?? u.role} — {u.full_name || u.email}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
};

export default DevUserSwitcher;
