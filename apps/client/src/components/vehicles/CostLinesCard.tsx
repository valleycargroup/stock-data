import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can, costLinesApi, type CostLineEntry, type CostLineKind, type VehicleCostLine } from "@/lib/api";

// A car's cost lines (recon, transport ...), and adding one by hand: what the sheet's PDI, RETAIL PDI, IN TRANS,
// OUT TRANS and KICKED TRANS tabs hold. A line added here counts in the car's total cost and gross at once, and no
// upload or Fleet Command pull touches it. Fleet Command's lines and the uploads' are shown, not changed here.

const KINDS: { kind: CostLineKind; label: string; sheet: string }[] = [
  { kind: "pdi", label: "Recon (PDI)", sheet: "PDI" },
  { kind: "transport_in", label: "Inbound transport", sheet: "IN TRANS" },
  { kind: "transport_out", label: "Outbound transport", sheet: "OUT TRANS" },
  { kind: "kicked", label: "Kicked transport", sheet: "KICKED TRANS" },
  { kind: "retail_pdi", label: "Retail PDI", sheet: "RETAIL PDI" },
];
const KICKED = "[KICKED]";

const kindOf = (l: VehicleCostLine): CostLineKind | null =>
  l.cost_type === "other" ? ((l.description || "").startsWith(KICKED) ? "kicked" : null) : KINDS.some((k) => k.kind === l.cost_type) ? (l.cost_type as CostLineKind) : null;
const kindLabel = (l: VehicleCostLine) => {
  const k = kindOf(l);
  return k ? KINDS.find((x) => x.kind === k)!.label : l.cost_type.replace(/_/g, " ");
};
const fromOf = (l: VehicleCostLine) => {
  const s = l.source_event_id || "";
  if (s.startsWith("fc:")) return "Fleet Command";
  if (s.startsWith("hand:")) return "Added here";
  if (!s) return "Sheet upload";
  return "Another app";
};
const money = (v: unknown) =>
  v === null || v === undefined || v === "" ? "—" : Number(v).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (v: string | null | undefined) => {
  if (!v) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : v;
};
const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local

type Draft = { kind: CostLineKind; amount: string; line_date: string; vendor: string; invoice_number: string; description: string; check_number: string; paid_date: string };
const emptyDraft = (): Draft => ({ kind: "pdi", amount: "", line_date: today(), vendor: "", invoice_number: "", description: "", check_number: "", paid_date: "" });

export default function CostLinesCard({ vehicleId, lines, onChanged }: { vehicleId: string; lines: VehicleCostLine[]; onChanged: () => void }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const canAdd = can(user, "vehicles.cost_lines");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // the line being changed, or null for a new one
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [busy, setBusy] = useState(false);

  const totals = KINDS.map((k) => ({ ...k, total: lines.filter((l) => kindOf(l) === k.kind).reduce((t, l) => t + (Number(l.amount) || 0), 0) }));
  const all = lines.reduce((t, l) => t + (Number(l.amount) || 0), 0);

  function openNew() {
    setEditing(null);
    setDraft(emptyDraft());
    setOpen(true);
  }
  function openEdit(l: VehicleCostLine) {
    setEditing(l.id);
    const kind = kindOf(l) ?? "pdi";
    setDraft({
      kind,
      amount: String(Number(l.amount)),
      line_date: (l.line_date || "").slice(0, 10),
      vendor: l.vendor || "",
      invoice_number: l.invoice_number || "",
      description: kind === "kicked" ? (l.description || "").replace(KICKED, "").trim().replace(/^transport$/, "") : l.description || "",
      check_number: l.check_number || "",
      paid_date: (l.paid_date || "").slice(0, 10),
    });
    setOpen(true);
  }
  async function save() {
    const amount = Number(draft.amount);
    if (!draft.amount.trim() || !Number.isFinite(amount) || amount === 0) {
      toast({ variant: "destructive", title: "Enter the amount" });
      return;
    }
    const entry: CostLineEntry = {
      kind: draft.kind,
      amount,
      line_date: draft.line_date || null,
      vendor: draft.vendor.trim() || null,
      invoice_number: draft.invoice_number.trim() || null,
      description: draft.description.trim() || null,
      check_number: draft.check_number.trim() || null,
      paid_date: draft.paid_date || null,
    };
    setBusy(true);
    try {
      if (editing) {
        await costLinesApi.update(vehicleId, editing, entry);
        toast({ title: "Line changed" });
      } else {
        const r = await costLinesApi.add(vehicleId, entry);
        toast({
          title: "Line added",
          description: r.fleetCommandHas
            ? `Fleet Command also sends this car's ${KINDS.find((k) => k.kind === draft.kind)!.label.toLowerCase()}. Both count: check it isn't the same cost twice.`
            : draft.kind === "retail_pdi" ? "It comes off the car's retail gross, not its total cost." : "The car's total cost and gross include it now.",
        });
      }
      setOpen(false);
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }
  async function remove(l: VehicleCostLine) {
    if (!window.confirm(`Remove this ${kindLabel(l).toLowerCase()} line of ${money(l.amount)}?`)) return;
    try {
      await costLinesApi.remove(vehicleId, l.id);
      toast({ title: "Line removed" });
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Not removed", description: e instanceof Error ? e.message : undefined });
    }
  }
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Cost lines</CardTitle>
        {canAdd && (
          <Button size="sm" variant="outline" onClick={openNew}>
            Add a line
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-6">
          {totals.map((t) => (
            <div key={t.kind} className="flex flex-col">
              <span className="text-xs text-muted-foreground">{t.label}</span>
              <span className="font-medium tabular-nums">{money(t.total)}</span>
            </div>
          ))}
          <div className="flex flex-col">
            <span className="text-xs text-muted-foreground">All lines</span>
            <span className="font-semibold tabular-nums">{money(all)}</span>
          </div>
        </div>
        {lines.some((l) => l.cost_type === "retail_pdi") && (
          <p className="text-xs text-muted-foreground">Retail PDI is not in the car's total cost or gross. It comes off the retail gross (retail total less retail PDI), so it is taken off once, the same as on the STOCK DATA sheet.</p>
        )}
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">No cost lines yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Invoice #</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Paid</TableHead>
                <TableHead>From</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => {
                const mine = (l.source_event_id || "").startsWith("hand:");
                return (
                  <TableRow key={l.id}>
                    <TableCell>{kindLabel(l)}</TableCell>
                    <TableCell className="max-w-xs">{(l.description || "").replace(KICKED, "").replace(" · from Fleet Command", "").trim() || "—"}</TableCell>
                    <TableCell>{l.vendor || "—"}</TableCell>
                    <TableCell>{l.invoice_number || "—"}</TableCell>
                    <TableCell>{day(l.line_date)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(l.amount)}</TableCell>
                    <TableCell>{l.paid_date ? `${day(l.paid_date)}${l.check_number ? `, check #${l.check_number}` : ""}` : l.check_number ? `check #${l.check_number}` : "—"}</TableCell>
                    <TableCell className="text-muted-foreground">{fromOf(l)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {mine && canAdd && !l.payment_id && (
                        <>
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => openEdit(l)}>
                            Change
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => remove(l)}>
                            Remove
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Change the line" : "Add a cost line"}</DialogTitle>
            <DialogDescription>
              What you would type on the sheet's {KINDS.find((k) => k.kind === draft.kind)!.sheet} tab. It counts in this car's total cost and gross straight away.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="cl-kind">Type</Label>
              <select id="cl-kind" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={draft.kind} onChange={set("kind")}>
                {KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label} ({k.sheet})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cl-amount">Amount</Label>
              <Input id="cl-amount" type="number" step="0.01" value={draft.amount} onChange={set("amount")} autoFocus />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cl-date">Date</Label>
              <Input id="cl-date" type="date" value={draft.line_date} onChange={set("line_date")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cl-vendor">Vendor</Label>
              <Input id="cl-vendor" value={draft.vendor} onChange={set("vendor")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cl-invoice">Invoice #</Label>
              <Input id="cl-invoice" value={draft.invoice_number} onChange={set("invoice_number")} />
            </div>
            <div className="col-span-2 flex flex-col gap-1.5">
              <Label htmlFor="cl-desc">Description</Label>
              <Input id="cl-desc" value={draft.description} onChange={set("description")} placeholder="e.g. detail, tires, Dallas to Phoenix" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cl-check">Check #</Label>
              <Input id="cl-check" value={draft.check_number} onChange={set("check_number")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cl-paid">Paid date</Label>
              <Input id="cl-paid" type="date" value={draft.paid_date} onChange={set("paid_date")} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={save} disabled={busy}>
              {busy ? "Saving…" : editing ? "Save" : "Add the line"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
