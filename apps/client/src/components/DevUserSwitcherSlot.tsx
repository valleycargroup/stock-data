import { lazy, Suspense } from "react";

// Where the local-development user picker goes. Any `vite build` runs in
// mode "production", so the comparison below is the constant `false` there
// and the import() is dead code: the picker and everything it calls are
// never bundled, not merely hidden. Keep every reference to DevUserSwitcher
// behind this file.
//
// Deliberately MODE, not `import.meta.env.DEV`: DEV follows the NODE_ENV of
// whatever shell runs the build, and a build machine with NODE_ENV set to
// anything but "production" (this one has NODE_ENV=local) would have shipped
// the picker. MODE is "development" only under the dev server.
const DevUserSwitcher =
  import.meta.env.MODE === "development" ? lazy(() => import("@/components/DevUserSwitcher")) : null;

const DevUserSwitcherSlot = ({ className }: { className?: string }) => {
  if (!DevUserSwitcher) return null;
  return (
    <div className={className}>
      <Suspense fallback={null}>
        <DevUserSwitcher />
      </Suspense>
    </div>
  );
};

export default DevUserSwitcherSlot;
