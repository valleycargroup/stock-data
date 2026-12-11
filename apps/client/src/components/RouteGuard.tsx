import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { ForcedPasswordChange } from "@/components/ChangePassword";

const RouteGuard = () => {
  const { user, loading, signedOut } = useAuth();
  const location = useLocation();

  if (loading) return null;
  // a page opened before signing in (a link) is kept for after sign-in; after Log out it is not: the next person to
  // sign in may be someone else, who lands on their own first tab
  if (!user) return <Navigate to="/login" replace state={signedOut ? undefined : { from: location.pathname }} />;
  // signed in with a temporary password (Settings > Users): choose your own first; the server refuses the rest anyway
  if (user.must_change_password) return <ForcedPasswordChange />;

  return <Outlet />;
};

export default RouteGuard;
