import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";
import ConnectionsStrip from "@/components/feeds/ConnectionsStrip";

const AppShell = () => {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="flex-1 overflow-x-hidden p-6">
        {/* each app's feed and whether it is updating by itself (VB-811) */}
        <ConnectionsStrip />
        <Outlet />
      </main>
    </div>
  );
};

export default AppShell;
