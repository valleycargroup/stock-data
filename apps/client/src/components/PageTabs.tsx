import type { LucideIcon } from "lucide-react";

// A page's own tabs, easy to see: the open one is filled in, the others look like buttons
export function PageTabs<K extends string>({ tabs, open, onOpen }: { tabs: { key: K; label: string; icon: LucideIcon; count?: number }[]; open: K; onOpen: (key: K) => void }) {
  return (
    <div className="flex flex-wrap gap-2 border-b-2 border-primary" role="group" aria-label="Page tabs">
      {tabs.map(({ key, label, icon: Icon, count }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === open}
          onClick={() => onOpen(key)}
          className={`inline-flex items-center gap-2 rounded-t-md border border-b-0 px-5 py-2.5 text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            key === open ? "border-primary bg-primary text-primary-foreground" : "border-input bg-muted text-foreground hover:bg-accent"
          }`}
        >
          <Icon className="h-4 w-4" aria-hidden />
          {label}
          {count !== undefined && <span className="tabular-nums font-normal opacity-80">{count.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  );
}
