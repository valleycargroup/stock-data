import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "@/components/layout/AppShell";
import RouteGuard from "@/components/RouteGuard";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { Toaster } from "@/components/ui/toaster";
import { firstAccessiblePath } from "@/lib/nav";
import Login from "@/pages/Login";
import { ForgotPassword, ResetPassword } from "@/pages/ForgotPassword";
import DashboardMain from "@/pages/DashboardMain";
import VehiclesList from "@/pages/VehiclesList";
import VehicleDetail from "@/pages/VehicleDetail";
import AddVehicle from "@/pages/AddVehicle";
import EditVehicle from "@/pages/EditVehicle";
import RepsList from "@/pages/RepsList";
import RepDetail from "@/pages/RepDetail";
import BuyCenter from "@/pages/BuyCenter";
import BuyCenterDetail from "@/pages/BuyCenterDetail";
import Payroll from "@/pages/Payroll";
import ApReport from "@/pages/ApReport";
import ToPay from "@/pages/ToPay";
import PaymentReview from "@/pages/PaymentReview";
import ImportReports from "@/pages/ImportReports";
import Recon from "@/pages/Recon";
import Transport from "@/pages/Transport";
import Dealers from "@/pages/Dealers";
import DealerDetail from "@/pages/DealerDetail";
import DealerNames from "@/pages/DealerNames";
import D2D from "@/pages/D2D";
import D2dNew from "@/pages/D2dNew";
import D2dDetail from "@/pages/D2dDetail";
import Titles from "@/pages/Titles";
import TitleDetail from "@/pages/TitleDetail";
import Accounts from "@/pages/Accounts";
import FleetCommandFeed from "@/pages/FleetCommandFeed";
import CrmFeed from "@/pages/CrmFeed";
import AuctionFeed from "@/pages/AuctionFeed";
import Rules from "@/pages/Rules";
import Settings from "@/pages/Settings";
import Testing from "@/pages/Testing";
import Activity from "@/pages/Activity";
import Proposals from "@/pages/Proposals";
import QuickBooks from "@/pages/QuickBooks";
import People from "@/pages/People";
import { HelpTipsProvider } from "@/components/HelpTerm";
import { BookConfigProvider } from "@/lib/bookConfig";

// Not everyone can open /dashboard (VB-830): the index route lands each person on the first tab their
// permissions open, instead of a fixed redirect that would answer "Not permitted".
function DefaultRedirect() {
  const { user } = useAuth();
  return <Navigate to={firstAccessiblePath(user)} replace />;
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <HelpTipsProvider>
        <BookConfigProvider>
        <Routes>
          <Route path="login" element={<Login />} />
          <Route path="forgot-password" element={<ForgotPassword />} />
          <Route path="reset-password" element={<ResetPassword />} />
          <Route element={<RouteGuard />}>
            <Route element={<AppShell />}>
              <Route index element={<DefaultRedirect />} />
              <Route path="dashboard" element={<DashboardMain />} />
              <Route path="accounts-payable" element={<ApReport />} />
              <Route path="vehicles" element={<VehiclesList />} />
              <Route path="vehicles/new" element={<AddVehicle />} />
              <Route path="vehicles/:id" element={<VehicleDetail />} />
              <Route path="vehicles/:id/edit" element={<EditVehicle />} />
              <Route path="reps" element={<RepsList />} />
              <Route path="reps/:staffId" element={<RepDetail />} />
              <Route path="buy-center" element={<BuyCenter />} />
              <Route path="buy-center/:staffId" element={<BuyCenterDetail />} />
              <Route path="payroll" element={<Payroll />} />
              <Route path="payables" element={<ToPay />} />
              <Route path="to-pay" element={<Navigate to="/payables" replace />} />
              <Route path="import-reports" element={<ImportReports />} />
              <Route path="import-reports/:id" element={<ImportReports />} />
              <Route path="payment-review" element={<PaymentReview />} />
              <Route path="recon" element={<Recon />} />
              <Route path="transport" element={<Transport />} />
              <Route path="dealers" element={<Dealers />} />
              <Route path="dealers/:dealer" element={<DealerDetail />} />
              <Route path="dealer-names" element={<DealerNames />} />
              <Route path="d2d" element={<D2D />} />
              <Route path="d2d/new" element={<D2dNew />} />
              <Route path="d2d/:id" element={<D2dDetail />} />
              <Route path="titles" element={<Titles />} />
              <Route path="titles/:id" element={<TitleDetail />} />
              <Route path="accounts" element={<Accounts />} />
              <Route path="fleet-command" element={<FleetCommandFeed />} />
              <Route path="crm-feed" element={<CrmFeed />} />
              <Route path="auction-feed" element={<AuctionFeed />} />
              <Route path="rules" element={<Rules />} />
              <Route path="settings" element={<Settings />} />
              <Route path="testing" element={<Testing />} />
              <Route path="activity" element={<Activity />} />
              <Route path="proposals" element={<Proposals />} />
              <Route path="quickbooks" element={<QuickBooks />} />
              <Route path="people" element={<People />} />
            </Route>
          </Route>
        </Routes>
        </BookConfigProvider>
        </HelpTipsProvider>
        <Toaster />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
