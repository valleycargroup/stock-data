import { NavLink } from "react-router-dom";
import { LogOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { visibleNav } from "@/lib/nav";
import DevUserSwitcherSlot from "@/components/DevUserSwitcherSlot";
import { ChangePasswordButton } from "@/components/ChangePassword";

const Sidebar = () => {
  const { user, logout } = useAuth();
  const visibleItems = visibleNav(user);

  return (
    <aside className="flex h-screen w-56 shrink-0 flex-col border-r border-border bg-background">
      <div className="flex h-16 items-center border-b border-border px-4">
        <span className="text-lg font-semibold">Stock Data</span>
      </div>
      <nav className="flex flex-1 flex-col gap-1 p-2">
        {visibleItems.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
              )
            }
          >
            <Icon className="h-4 w-4" />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-border p-2">
        <DevUserSwitcherSlot className="mb-2" />
        {user && <div className="truncate px-3 py-1 text-xs text-muted-foreground">{user.email}</div>}
        <ChangePasswordButton />
        <Button variant="ghost" size="sm" className="w-full justify-start gap-2" onClick={logout}>
          <LogOut className="h-4 w-4" />
          Log out
        </Button>
      </div>
    </aside>
  );
};

export default Sidebar;
