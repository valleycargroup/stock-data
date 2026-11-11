import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { ForcedPasswordChange } from "@/components/ChangePassword";

const RouteGuard = () => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return null;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // signed in with a temporary password (Settings > Users): choose your own first; the server refuses the rest anyway
  if (user.must_change_password) return <ForcedPasswordChange />;

  return <Outlet />;
};

export default RouteGuard;
