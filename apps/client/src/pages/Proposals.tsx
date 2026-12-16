import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { proposalsApi, type Proposal } from "@/lib/proposalsApi";
import { Paged } from "@/components/layout/usePaged";

// Proposed changes (server lib/proposals.ts): changes asked for from outside Stock Data. Nothing in the book changes
// until one is approved here, as sent or edited first; a rejected one changes nothing. Approved ones go through the
// same code as a hand edit, so the car's history and Activity show them.

const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "—");
const who = (p: Proposal) => p.proposed_by_name || p.proposed_by_email;

function ProposalCard({ p, onDone }: { p: Proposal; onDone: () => void }) {
  const { toast } = useToast();
  const [edit, setEdit] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(p.payload).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const edited = Object.entries(p.payload).some(([k, v]) => String(v ?? "") !== edit[k]);

  // the edited values back in the payload's own types (numbers stay numbers, blanks are cleared)
  function payloadFromEdit(): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(p.payload).map(([k, v]) => {
        const t = edit[k].trim();
        if (typeof v === "boolean") return [k, t === "true"];
        if (typeof v === "number") return [k, t === "" ? null : Number(t.replace(/[$,]/g, ""))];
        return [k, t === "" ? null : t];
      }),
    );
  }

  async function approve() {
    setBusy(true);
    try {
      await proposalsApi.approve(p.id, edited ? payloadFromEdit() : null, note.trim() || null);
      toast({ title: "Approved", description: edited ? "Applied with your changes." : "Applied as proposed." });
      onDone();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not approve it", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }
  async function reject() {
    setBusy(true);
    try {
      await proposalsApi.reject(p.id, note.trim() || null);
      toast({ title: "Rejected", description: "Nothing was changed." });
      onDone();
    } catch (e) {
      toast({ variant: "destructive", title: "Could not reject it", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  const preview = p.preview;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-baseline gap-x-3 text-base">
          <span>{p.kind === "car" ? "Change to the car" : "Buy Center commission"}</span>
          {p.vehicle_id ? (
            <Link to={`/vehicles/${p.vehicle_id}`} className="font-mono text-sm underline">
              {p.vin}
            </Link>
          ) : (
            <span className="text-sm text-destructive">car no longer in the book</span>
          )}
          {p.stock_number && <span className="text-sm text-muted-foreground">stock {p.stock_number}</span>}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Proposed by <b>{who(p)}</b> on {when(p.created_at)}
          {p.reason ? (
            <>
              {" "}
              · Why: <span className="text-foreground">{p.reason}</span>
            </>
          ) : null}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {p.kind === "car" && preview && "fields" in preview ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Field</TableHead>
                <TableHead>Now</TableHead>
                <TableHead>Proposed (you can change it before approving)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.fields.map((f) => (
                <TableRow key={f.field}>
                  <TableCell>{f.label}</TableCell>
                  <TableCell className="text-muted-foreground">{f.now ?? "—"}</TableCell>
                  <TableCell>
                    <Input className={`h-8 w-64 ${edit[f.field] !== String(p.payload[f.field] ?? "") ? "border-orange-400" : ""}`} value={edit[f.field] ?? ""} onChange={(e) => setEdit({ ...edit, [f.field]: e.target.value })} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        {p.kind === "bc_commission" && preview && "person" in preview ? (
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-end gap-3">
              {(["person", "amount", "paidAt", "note"] as const)
                .filter((k) => k in p.payload || k === "person" || k === "amount")
                .map((k) => (
                  <label key={k} className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">{{ person: "Person", amount: "Amount", paidAt: "Paid on", note: "Note" }[k]}</span>
                    <Input className={`h-8 ${k === "note" ? "w-72" : "w-48"}`} value={edit[k] ?? ""} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
                  </label>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Lines on this car now:{" "}
              {preview.lines.length ? preview.lines.map((l) => `${l.person} $${l.amount.toLocaleString()}${l.paid ? " (paid)" : ""}`).join(", ") : "none"}.{" "}
              {preview.updates ? `Approving changes ${preview.person}'s unpaid line typed in by hand; it does not add a second.` : "Approving adds a new line."}
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Input className="h-8 w-80" placeholder="Note back to them (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" onClick={approve} disabled={busy || !p.vehicle_id}>
            {edited ? "Approve with my changes" : "Approve"}
          </Button>
          <Button size="sm" variant="outline" onClick={reject} disabled={busy}>
            Reject
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const FIELD_LABEL: Record<string, string> = {
  purchase_price: "Purchase price",
  purchase_date: "Purchase date",
  sale_price: "Sale price",
  sale_date: "Sale date",
  paid_for_at: "Paid for",
  funded_at: "Funded",
  pack_amount: "Pack",
  auction_fee: "Auction fee",
  stock_number: "Stock #",
  from_raw: "From",
  title_status: "Title status",
};
const label = (k: string) => FIELD_LABEL[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
// what was asked for and, when approved with changes, what was applied
function describe(p: Proposal): string {
  const shown = (o: Record<string, unknown>) =>
    Object.entries(o)
      .map(([k, v]) => `${label(k)} ${v ?? "—"}`)
      .join(", ");
  if (p.kind === "bc_commission") {
    const asked = `${p.payload.person} ${Number(p.payload.amount).toLocaleString()}`;
    const line = p.applied?.line;
    return p.applied?.edited && line ? `Asked: ${asked}. Applied: ${line.person} ${Number(line.amount).toLocaleString()}` : asked;
  }
  return p.applied?.edited ? `Asked: ${shown(p.payload)}. Applied: ${shown(p.applied.fields ?? {})}` : shown(p.payload);
}

const STATUS_LABEL: Record<Proposal["status"], string> = { pending: "Waiting", applying: "Being applied", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn by them" };

const Proposals = () => {
  const { toast } = useToast();
  const [pending, setPending] = useState<Proposal[] | null>(null);
  const [decided, setDecided] = useState<Proposal[] | null>(null);

  function load() {
    proposalsApi
      .list("pending")
      .then(setPending)
      .catch((e) => toast({ variant: "destructive", title: "Failed to load", description: e.message }));
    proposalsApi.list("decided").then(setDecided).catch(() => setDecided([]));
  }
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Proposed changes{pending ? ` (${pending.length})` : ""}</h1>
        <p className="text-sm text-muted-foreground">
          Changes asked for from outside Stock Data. Nothing in the book changes until you approve one: as proposed, or after changing a value. Rejecting
          changes nothing. The person who asked sees what you decided and your note.
        </p>
      </div>
      {!pending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : pending.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">Nothing waiting.</CardContent>
        </Card>
      ) : (
        pending.map((p) => <ProposalCard key={p.id} p={p} onDone={load} />)
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Decided{decided ? ` (${decided.length})` : ""}</CardTitle>
        </CardHeader>
        <CardContent>
          {!decided || decided.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <Paged rows={decided}>
              {(page) => (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Proposed</TableHead>
                      <TableHead>By</TableHead>
                      <TableHead>Car</TableHead>
                      <TableHead>What</TableHead>
                      <TableHead>Decision</TableHead>
                      <TableHead>Note</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="text-xs">{when(p.created_at)}</TableCell>
                        <TableCell>{who(p)}</TableCell>
                        <TableCell>
                          {p.vehicle_id ? (
                            <Link to={`/vehicles/${p.vehicle_id}`} className="font-mono text-xs hover:underline">
                              {p.vin}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {describe(p)}
                        </TableCell>
                        <TableCell className="text-xs">
                          {STATUS_LABEL[p.status]}
                          {p.decided_by && p.status !== "withdrawn" ? ` by ${p.decided_by}` : ""}, {when(p.decided_at)}
                        </TableCell>
                        <TableCell className="text-xs">{p.decision_note ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Paged>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default Proposals;
