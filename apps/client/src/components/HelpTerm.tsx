import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { api, can } from "@/lib/api";
import { explain } from "@/lib/glossary";

// Hover explanations on labels (GPU, pack, fully exposed …). Tech Support always sees them; everyone else only
// when Settings > "Explanations on labels for everyone" is on.

const HelpTipsContext = createContext(false);

export function HelpTipsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [everyone, setEveryone] = useState(false);
  useEffect(() => {
    if (!user) return;
    api
      .get<{ success: boolean; data: { everyone: boolean } }>("/api/help-tips")
      .then((r) => setEveryone(!!r.data?.data?.everyone))
      .catch(() => setEveryone(false));
  }, [user]);
  const on = can(user, "help.tips_always") || everyone;
  return <HelpTipsContext.Provider value={on}>{children}</HelpTipsContext.Provider>;
}

export const useHelpTips = () => useContext(HelpTipsContext);

// A label with its explanation on hover or keyboard focus. Positioned against the window so it isn't cut off
// inside scrolling tables.
export function HelpTerm({ text, children }: { text: string; children?: ReactNode }) {
  const on = useHelpTips();
  const tip = on ? explain(text) : null;
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  if (!tip) return <>{children ?? text}</>;
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - 300)) });
  };
  return (
    <span
      ref={ref}
      tabIndex={0}
      className="cursor-help underline decoration-dotted decoration-muted-foreground/60 underline-offset-4 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onMouseEnter={show}
      onMouseLeave={() => setPos(null)}
      onFocus={show}
      onBlur={() => setPos(null)}
      aria-label={`${text}: ${tip}`}
    >
      {children ?? text}
      {pos && (
        <span
          role="tooltip"
          style={{ position: "fixed", top: pos.top, left: pos.left }}
          className="z-[100] block w-72 whitespace-normal rounded-md border bg-popover px-3 py-2 text-left text-xs font-normal normal-case leading-snug tracking-normal text-popover-foreground shadow-md"
        >
          {tip}
        </span>
      )}
    </span>
  );
}

// Wraps a plain-text label in HelpTerm when the glossary knows it; anything else passes through untouched.
export function withHelp(children: ReactNode): ReactNode {
  return typeof children === "string" ? <HelpTerm text={children} /> : children;
}
