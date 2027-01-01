import { Button } from "@/components/ui/button";

// The reasons people give most, to pick with one click; the box can still be typed in
export const VEHICLE_REASONS = ["Typing mistake", "Matches the paperwork", "Corrected by the dealer or seller", "Updated since the import"] as const;
export const PAYMENT_REASONS = ["Check was voided", "Wrong check number", "Wrong date", "Paid another way"] as const;
export const DATE_REASONS = PAYMENT_REASONS.filter((r) => r !== "Wrong check number"); // pages with a date only

export function QuickReasons({ reasons, value, onPick }: { reasons: readonly string[]; value: string; onPick: (reason: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Quick reasons">
      {reasons.map((r) => (
        <Button key={r} type="button" size="sm" className="h-8" variant={value === r ? "default" : "outline"} aria-pressed={value === r} onClick={() => onPick(r)}>
          {r}
        </Button>
      ))}
    </div>
  );
}

// Shown for as long as one reason is used for every change that needs one
export function KeptReason({ reason, onStop }: { reason: string; onStop: () => void }) {
  return (
    <span className="mt-1 block">
      Reason in use: <strong>{reason}</strong>. It goes on each change that needs one.{" "}
      <button type="button" className="underline" onClick={onStop}>
        Stop
      </button>
    </span>
  );
}
