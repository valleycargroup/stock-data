import { useEffect, useState } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SettingUpdate, StockDataSettings } from "@/lib/api";

type Row = NonNullable<StockDataSettings["buyCenterFrom"]>[number];

// Settings > "Adding cars to the book": the "Bought from" name each CRM buy center gets on the cars the CRM adds.
// The book spots a Buy Center car by the words BUY CENTER, so the CRM's own name ("DDB Phoenix, AZ") is not used.
const BuyCenterFromCard = ({
  rows,
  busy,
  save,
}: {
  rows: Row[];
  busy: boolean;
  save: (update: SettingUpdate, done: string) => void;
}) => {
  const [typed, setTyped] = useState<Record<string, string>>({});
  useEffect(() => setTyped({}), [rows]);

  return (
    <div className="rounded-md border p-4 text-sm">
      <div className="font-medium">"Bought from" for each CRM buy center</div>
      <p className="mt-1 text-muted-foreground">
        The name a car the CRM adds gets in Bought from. Use the book's own name (with BUY CENTER in it) so the car counts as a Buy Center
        car. The name is copied onto each car when it is added: changing it here, or a buy center closing and a new one opening, never
        changes cars already in the book. A new CRM buy center shows here after its first purchase is pulled, starting with its state's name.
      </p>
      {rows.length === 0 ? (
        <p className="mt-3 text-muted-foreground">No CRM purchases name a buy center yet.</p>
      ) : (
        <Table className="mt-3">
          <TableHeader>
            <TableRow>
              <TableHead>CRM buy center</TableHead>
              <TableHead>CRM purchases</TableHead>
              <TableHead>Bought from in the book</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const value = typed[r.crmName] ?? r.bookName;
              const changed = value.trim().toUpperCase() !== r.bookName;
              return (
                <TableRow key={r.crmName}>
                  <TableCell>{r.crmName}</TableCell>
                  <TableCell>{r.cars}</TableCell>
                  <TableCell>
                    <Input
                      className="h-8 w-56"
                      value={value}
                      onChange={(e) => setTyped((t) => ({ ...t, [r.crmName]: e.target.value }))}
                    />
                    <div className="mt-1 text-xs text-muted-foreground">
                      {r.saved ? `Set by ${r.changedBy ?? "—"}${r.changedAt ? `, ${new Date(r.changedAt).toLocaleDateString()}` : ""}` : "Its state's name (not set yet)"}
                      {!value.toUpperCase().includes("BUY CENTER") && <span className="ml-1 text-destructive">Without BUY CENTER the car won't count as a Buy Center car.</span>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      disabled={busy || !value.trim() || (r.saved && !changed)}
                      onClick={() => save({ setting: "buyCenterFrom", crmName: r.crmName, bookName: value }, `${r.crmName}: new cars get ${value.trim().toUpperCase()}`)}>
                      Save
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
};

export default BuyCenterFromCard;
