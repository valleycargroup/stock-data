import { NavLink } from "react-router-dom";
import {
  Car,
  LayoutDashboard,
  Users,
  Building2,
  Wallet,
  Wrench,
  Truck,
  Handshake,
  Repeat,
  FileText,
  Landmark,
  ShieldCheck,
  LogOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";

// All eleven of Phase 1-8's tabs are live: Dashboard, Vehicles, Buyers &
// Sellers, Buy Center, Payroll, Recon, Transport, Dealers, D2D, Titles,
// Accounts, and Rules. Auth/roles (VB-823), the real ingestion pipeline
// (VB-824), and deployment (VB-825) are next - none of those add a nav
// entry of their own.
const NAV_ITEMS = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/vehicles", label: "Vehicles", icon: Car },
  { to: "/reps", label: "Buyers & Sellers", icon: Users },
  { to: "/buy-center", label: "Buy Center", icon: Building2 },
  { to: "/payroll", label: "Payroll", icon: Wallet },
  { to: "/recon", label: "Recon", icon: Wrench },
  { to: "/transport", label: "Transport", icon: Truck },
  { to: "/dealers", label: "Dealers", icon: Handshake },
  { to: "/d2d", label: "Dealer to Dealer", icon: Repeat },
  { to: "/titles", label: "Titles", icon: FileText },
  { to: "/accounts", label: "Accounts", icon: Landmark },
  { to: "/rules", label: "Rules & Data Check", icon: ShieldCheck },
];

const Sidebar = () => {
  const { user, logout } = useAuth();

  return (
    <aside className="flex h-screen w-56 shrink-0 flex-col border-r border-border bg-background">
      <div className="flex h-16 items-center border-b border-border px-4">
        <span className="text-lg font-semibold">Stock Data</span>
      </div>
      <nav className="flex flex-1 flex-col gap-1 p-2">
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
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
        {user && <div className="truncate px-3 py-1 text-xs text-muted-foreground">{user.email}</div>}
        <Button variant="ghost" size="sm" className="w-full justify-start gap-2" onClick={logout}>
          <LogOut className="h-4 w-4" />
          Log out
        </Button>
      </div>
    </aside>
  );
};

export default Sidebar;
