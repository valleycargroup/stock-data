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
  Activity,
  Contact,
  Banknote,
  History,
  Inbox,
  BookCheck,
  ListChecks,
  ClipboardList,
} from "lucide-react";
import { can, type AuthUser } from "@/lib/api";

// Each tab needs one permission (Settings > Access); it is the same permission the server checks on that tab's
// routes (apps/server/src/app.ts), so the nav never offers a tab that would answer "Not permitted".
// Upload History (called Import Reports until 2027-01-01; the address is still /import-reports): open to anyone who may upload any sheet (each report is seen with its own sheet's upload permission)
export const UPLOAD_PERMISSIONS = [
  "vehicles.upload_stock_data", "reps.upload_comm", "buy_center.upload", "recon.upload", "transport.upload", "d2d.upload",
  "d2d.upload_goodwill", "d2d.upload_costs", "dealers.upload_check_status", "titles.upload", "titles.upload_driveway",
  "accounts.upload", "rules.upload_lead_sources", "rules.upload_adj_rules", "rules.upload_delivered", "payroll.upload",
];

// a tab's permission: one, or any of a list
export const canNav = (user: AuthUser | null | undefined, permission: string | string[]) =>
  Array.isArray(permission) ? permission.some((p) => can(user, p)) : can(user, permission);

export const NAV_ITEMS: { to: string; label: string; icon: typeof LayoutDashboard; permission: string | string[] }[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: "dashboard.view" },
  { to: "/vehicles", label: "Vehicles", icon: Car, permission: "vehicles.view" },
  { to: "/reps", label: "Buyers & Sellers", icon: Users, permission: "reps.view" },
  { to: "/buy-center", label: "Buy Center", icon: Building2, permission: "buy_center.view" },
  { to: "/payroll", label: "Payroll", icon: Wallet, permission: "payroll.view" },
  { to: "/accounts-payable", label: "Accounts Payable Report", icon: ClipboardList, permission: "ap_report.view" },
  { to: "/payables", label: "Seller Payments", icon: Banknote, permission: "paid_for.view" },
  { to: "/payment-review", label: "Payment Review", icon: ListChecks, permission: "payment_review.review" },
  { to: "/recon", label: "Recon", icon: Wrench, permission: "recon.view" },
  { to: "/transport", label: "Transport", icon: Truck, permission: "transport.view" },
  { to: "/dealers", label: "Dealers", icon: Handshake, permission: "dealers.view" },
  { to: "/d2d", label: "Dealer to Dealer", icon: Repeat, permission: "d2d.view" },
  { to: "/titles", label: "Titles", icon: FileText, permission: "titles.view" },
  { to: "/accounts", label: "Accounts", icon: Landmark, permission: "accounts.view" },
  { to: "/fleet-command", label: "Fleet Command", icon: ArrowLeftRight, permission: "fleet_command.view" },
  { to: "/crm-feed", label: "CRM", icon: ShoppingCart, permission: "crm_feed.view" },
  { to: "/auction-feed", label: "Auction", icon: Gavel, permission: "auction_feed.view" },
  { to: "/quickbooks", label: "QuickBooks", icon: BookCheck, permission: "quickbooks.view" },
  { to: "/rules", label: "Rules & Data Check", icon: ShieldCheck, permission: "rules.view" },
  { to: "/import-reports", label: "Upload History", icon: History, permission: UPLOAD_PERMISSIONS },
  { to: "/people", label: "People", icon: Contact, permission: "people.view" },
  { to: "/settings", label: "Settings", icon: Settings, permission: "settings.view" },
  { to: "/testing", label: "Testing", icon: FlaskConical, permission: "testing.view" },
  { to: "/activity", label: "Activity", icon: Activity, permission: "activity.view" },
  { to: "/proposals", label: "Proposed Changes", icon: Inbox, permission: "proposals.review" },
];

export const visibleNav = (user: AuthUser | null | undefined) => NAV_ITEMS.filter((item) => canNav(user, item.permission));

// where a person lands after signing in: the first tab they may open
export function firstAccessiblePath(user: AuthUser | null | undefined): string {
  return visibleNav(user)[0]?.to ?? "/dashboard";
}
