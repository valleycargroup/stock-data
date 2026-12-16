import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { dealerKeepApartApi, type KeptApartName } from "@/lib/bookExtrasApi";

// titles-dealers-reps package (2026-12-04): spellings of a dealer's name that differ only by spaces, punctuation or
// capitals count as one dealer (Settings > Book Rules). Here a person keeps one apart, with a reason, and can undo it.

const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : "—");

export default function KeptApartCard({ onChanged }: { onChanged?: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<KeptApartName[] | null>(null);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [undoing, setUndoing] = useState<string | null>(null);
  const [undoWhy, setUndoWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const canEdit = can(user, "dealers.merge_names");

  const load = useCallback(
    () =>
      dealerKeepApartApi
        .list()
        .then(setRows)
        .catch((e) => toast({ variant: "destructive", title: "Not loaded", description: e instanceof Error ? e.message : undefined })),
    [toast],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function run(f: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await f();
      toast({ title: done });
      setName("");
      setReason("");
      setUndoing(null);
      setUndoWhy("");
      await load();
      onChanged?.();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Spellings kept apart</CardTitle>
        <p className="text-xs text-muted-foreground">
          Names that differ only by spaces, punctuation or capitals ("ABC MOTORS, LLC" and "abc motors llc") count as one dealer, under the spelling used most. If two such names are really
          different dealers, keep one apart here. To count two different names as one dealer, link both to it above.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Input className="h-9 w-64" placeholder="The name as written" value={name} onChange={(e) => setName(e.target.value)} />
            <Input className="h-9 w-80" placeholder="Why it is a different dealer" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button size="sm" disabled={busy || !name.trim() || reason.trim().length < 5} onClick={() => run(() => dealerKeepApartApi.keepApart(name, reason), "Kept apart")}>
              Keep apart
            </Button>
          </div>
        )}
        {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No name is kept apart.</p>}
        {rows && rows.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Why</TableHead>
                <TableHead>By</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell className="text-xs">{r.reason}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.created_by} · {day(r.created_at)}
                  </TableCell>
                  <TableCell className="text-xs">{r.undone_at ? `Merged again ${day(r.undone_at)} by ${r.undone_by}: ${r.undo_reason}` : "Kept apart"}</TableCell>
                  <TableCell>
                    {canEdit && !r.undone_at && undoing !== r.id && (
                      <Button size="sm" variant="outline" onClick={() => setUndoing(r.id)}>
                        Undo
                      </Button>
                    )}
                    {undoing === r.id && (
                      <div className="flex items-center gap-2">
                        <Input className="h-8 w-56" placeholder="Why merge it again" value={undoWhy} onChange={(e) => setUndoWhy(e.target.value)} />
                        <Button size="sm" disabled={busy || undoWhy.trim().length < 5} onClick={() => run(() => dealerKeepApartApi.undo(r.id, undoWhy), "Merged again")}>
                          Undo
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
