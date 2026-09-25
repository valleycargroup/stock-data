import { Outlet } from "react-router-dom";
import Sidebar from "./Sidebar";

const AppShell = () => {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="flex-1 overflow-x-hidden p-6">
        <Outlet />
      </main>
    </div>
  );
};

export default AppShell;
