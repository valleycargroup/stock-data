import { useState } from "react";
import { Paged } from "@/components/layout/usePaged";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { activeChannels, useBookConfig } from "@/lib/bookConfig";
import { channelCheckApi, type ChannelToCheck } from "@/lib/bookExtrasApi";

// titles-dealers-reps package (2026-12-04): the cars the CRM added whose channel nobody has checked yet. The CRM
// only says a buy center bought it; whether it was fleet or driveway is known here. Settings > Book Rules "Work out
// the channel of cars the CRM adds" sets BC driveway when the DRIVEWAY register has the VIN.

const selectClass = "h-8 rounded-md border border-input bg-background px-2 text-sm";

export default function ChannelCheckCard({ cars, onChanged }: { cars: ChannelToCheck[]; onChanged: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const book = useBookConfig();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const canConfirm = can(user, "crm_feed.confirm_channel");
  if (!cars.length) return null;

  async function confirm(c: ChannelToCheck) {
    const channel = picked[c.id] ?? c.channel ?? "";
    setBusy(c.id);
    try {
      await channelCheckApi.confirm(c.id, channel);
      toast({ title: "Channel confirmed", description: `${c.stock_number || c.vin}: ${channel}` });
      onChanged();
    } catch (e) {
      toast({ variant: "destructive", title: "Not saved", description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-semibold text-muted-foreground">Check the channel · {cars.length} car{cars.length === 1 ? "" : "s"}</CardTitle>
        <p className="text-xs text-muted-foreground">
          Cars the CRM added to the book. The CRM does not say whether a car was fleet or driveway, so its channel was worked out here (the reason is beside it). Confirm it, or pick the right one; a channel changed on the car's Edit page counts as checked too.
        </p>
      </CardHeader>
      <CardContent>
        <Paged rows={cars} size={50} resetKey={null}>
          {(page) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Stock</TableHead>
                  <TableHead>Bought from</TableHead>
                  <TableHead>Why this channel</TableHead>
                  <TableHead>Channel</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-xs">
                      <Link to={`/vehicles/${c.id}`} className="hover:underline">
                        {c.stock_number || c.vin}
                      </Link>
                    </TableCell>
                    <TableCell>{c.from_raw || "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{c.channel_check}</TableCell>
                    <TableCell>
                      {canConfirm ? (
                        <select aria-label="Channel" className={selectClass} value={picked[c.id] ?? c.channel ?? ""} onChange={(e) => setPicked({ ...picked, [c.id]: e.target.value })}>
                          {activeChannels(book).map((x) => (
                            <option key={x.name} value={x.name}>
                              {x.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        c.channel || "—"
                      )}
                    </TableCell>
                    <TableCell>
                      {canConfirm && (
                        <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => confirm(c)}>
                          Confirm
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Paged>
      </CardContent>
    </Card>
  );
}
