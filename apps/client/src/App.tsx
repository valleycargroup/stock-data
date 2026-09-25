import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AppShell from "@/components/layout/AppShell";
import RouteGuard from "@/components/RouteGuard";
import { AuthProvider } from "@/contexts/AuthContext";
import { Toaster } from "@/components/ui/toaster";
import Login from "@/pages/Login";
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
import Recon from "@/pages/Recon";
import Transport from "@/pages/Transport";
import Dealers from "@/pages/Dealers";
import DealerDetail from "@/pages/DealerDetail";
import D2D from "@/pages/D2D";
import Titles from "@/pages/Titles";
import Accounts from "@/pages/Accounts";
import Rules from "@/pages/Rules";

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="login" element={<Login />} />
          <Route element={<RouteGuard />}>
            <Route element={<AppShell />}>
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="dashboard" element={<DashboardMain />} />
              <Route path="vehicles" element={<VehiclesList />} />
              <Route path="vehicles/new" element={<AddVehicle />} />
              <Route path="vehicles/:id" element={<VehicleDetail />} />
              <Route path="vehicles/:id/edit" element={<EditVehicle />} />
              <Route path="reps" element={<RepsList />} />
              <Route path="reps/:staffId" element={<RepDetail />} />
              <Route path="buy-center" element={<BuyCenter />} />
              <Route path="buy-center/:staffId" element={<BuyCenterDetail />} />
              <Route path="payroll" element={<Payroll />} />
              <Route path="recon" element={<Recon />} />
              <Route path="transport" element={<Transport />} />
              <Route path="dealers" element={<Dealers />} />
              <Route path="dealers/:dealer" element={<DealerDetail />} />
              <Route path="d2d" element={<D2D />} />
              <Route path="titles" element={<Titles />} />
              <Route path="accounts" element={<Accounts />} />
              <Route path="rules" element={<Rules />} />
            </Route>
          </Route>
        </Routes>
        <Toaster />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
