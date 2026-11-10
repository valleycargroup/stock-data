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
  ArrowLeftRight,
  ShoppingCart,
  Gavel,
  Settings,
  FlaskConical,
} from "lucide-react";
import type { Role } from "@/lib/api";

// Mirrors app.ts's per-route role allow-list exactly (VB-829/VB-830) - a
// role not listed here would just get a 403 clicking through, so neither
// the nav nor the post-login landing page should offer it.
export const NAV_ITEMS: { to: string; label: string; icon: typeof LayoutDashboard; roles: Role[] }[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["full_admin", "tech_support"] },
  { to: "/vehicles", label: "Vehicles", icon: Car, roles: ["full_admin", "tech_support", "wholesale_rep"] },
  { to: "/reps", label: "Buyers & Sellers", icon: Users, roles: ["full_admin", "tech_support", "wholesale_rep"] },
  { to: "/buy-center", label: "Buy Center", icon: Building2, roles: ["full_admin", "tech_support"] },
  { to: "/payroll", label: "Payroll", icon: Wallet, roles: ["full_admin", "tech_support", "wholesale_rep"] },
  { to: "/recon", label: "Recon", icon: Wrench, roles: ["full_admin", "tech_support"] },
  { to: "/transport", label: "Transport", icon: Truck, roles: ["full_admin", "tech_support", "transportation"] },
  { to: "/dealers", label: "Dealers", icon: Handshake, roles: ["full_admin", "tech_support"] },
  { to: "/d2d", label: "Dealer to Dealer", icon: Repeat, roles: ["full_admin", "tech_support", "d2d_admin"] },
  { to: "/titles", label: "Titles", icon: FileText, roles: ["full_admin", "tech_support", "admin_title"] },
  { to: "/accounts", label: "Accounts", icon: Landmark, roles: ["full_admin", "tech_support"] },
  { to: "/fleet-command", label: "Fleet Command", icon: ArrowLeftRight, roles: ["full_admin", "tech_support"] },
  { to: "/crm-feed", label: "CRM", icon: ShoppingCart, roles: ["full_admin", "tech_support"] },
  { to: "/auction-feed", label: "Auction", icon: Gavel, roles: ["full_admin", "tech_support"] },
  { to: "/rules", label: "Rules & Data Check", icon: ShieldCheck, roles: ["full_admin", "tech_support"] },
  { to: "/settings", label: "Settings", icon: Settings, roles: ["tech_support"] },
  { to: "/testing", label: "Testing", icon: FlaskConical, roles: ["tech_support"] },
];

export function firstAccessiblePath(role: Role | undefined): string {
  const match = NAV_ITEMS.find((item) => !role || item.roles.includes(role));
  return match?.to ?? "/dashboard";
}
