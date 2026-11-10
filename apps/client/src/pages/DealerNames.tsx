import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import FindCarBox, { matchesFind, useFind } from "@/components/FindCarBox";
import {
  dealerBookApi,
  errorText,
  type DealerAlias,
  type DealerChoice,
  type DealerMatching,
  type UnmatchedDealerName,
} from "@/lib/dealerBookApi";

// Match dealer names (VB-811): the sheet's SOLD TO names that no dealer has yet, beside the Auction dealers
// whose names come closest. A person links each name, keeps it as a local dealer, or skips it; nothing is
// linked by a suggestion alone. Server: lib/dealerBook.ts. Full admin and Tech Support (the Dealers tab's access).

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const SHOW = 200;

const HOW: Record<DealerAlias["source"], string> = {
  auction: "the dealer's own name on the Auction",
  hand: "linked by a person",
  sheet: "kept as a local dealer",
};

const place = (c: { city: string | null; state: string | null }) => [c.city, c.state].filter(Boolean).join(", ");

// Search every dealer in Stock Data and link the name to one of them
function LinkPicker({ choices, onPick, busy }: { choices: DealerChoice[]; onPick: (d: DealerChoice) => void; busy: boolean }) {
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const f = q.trim();
    if (f.length < 2) return [];
    return choices.filter((c) => matchesFind(f, c.name, c.city, c.state)).slice(0, 8);
  }, [q, choices]);
  return (
    <div className="flex flex-col gap-1">
      <Input placeholder="Find a dealer on the Auction" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-64" autoFocus />
      {found.map((c) => (
        <div key={c.id} className="flex items-center justify-between gap-2 text-xs">
          <span>
            {c.name}
            <span className="text-muted-foreground">
              {place(c) ? ` · ${place(c)}` : ""}
              {c.source === "local" ? " · local dealer" : ""}
              {!c.active ? " · no longer on the Auction" : ""}
            </span>
          </span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={busy} onClick={() => onPick(c)}>
            Link
          </Button>
        </div>
      ))}
      {q.trim().length >= 2 && found.length === 0 && <span className="text-xs text-muted-foreground">No dealer matches that.</span>}
    </div>
  );
}

const DealerNames = () => {
  const { toast } = useToast();
  const [data, setData] = useState<DealerMatching | null>(null);
  const [choices, setChoices] = useState<DealerChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const names = useFind();
  const aliasFind = useFind();

  const refresh = useCallback(
    () =>
      Promise.all([dealerBookApi.matching(), dealerBookApi.choices()])
        .then(([m, c]) => {
          setData(m);
          setChoices(c);
        })
        .catch((error) => toast({ variant: "destructive", title: "Failed to load the names", description: errorText(error) })),
    [toast],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function act(what: () => Promise<void>, done: string) {
    setBusy(true);
    try {
      await what();
      toast({ title: done });
      setPicking(null);
      await refresh();
    } catch (error) {
      toast({ variant: "destructive", title: "Not done", description: errorText(error) });
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const skippedCount = data.unmatched.filter((u) => u.skipped).length;
  const unmatched = data.unmatched
    .filter((u) => showSkipped || !u.skipped)
    .filter((u) => matchesFind(names.find, u.name, ...u.spellings, ...u.suggestions.map((s) => s.name)));
  const aliases = data.aliases.filter((a) => matchesFind(aliasFind.find, a.alias, a.dealerName));
  const unmatchedCars = data.unmatched.reduce((s, u) => s + u.cars, 0);

  const nameCell = (u: UnmatchedDealerName) => (
    <TableCell className="align-top font-medium">
      {u.name}
      {u.spellings.length > 1 && <div className="text-xs font-normal text-muted-foreground">written as {u.spellings.join(" / ")}</div>}
      {u.skipped && (
        <div className="text-xs font-normal text-muted-foreground">
          skipped{u.skipped.by ? ` by ${u.skipped.by}` : ""} {new Date(u.skipped.at).toLocaleDateString()}
        </div>
      )}
    </TableCell>
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link to="/dealers" className="text-sm text-primary hover:underline">
          ← Dealers
        </Link>
        <h1 className="text-2xl font-semibold">Match dealer names</h1>
        <p className="text-sm text-muted-foreground">
          {data.dealers.auction.toLocaleString()} dealers copied from the Auction
          {data.dealers.lastPulledAt ? ` (last pulled ${new Date(data.dealers.lastPulledAt).toLocaleString()})` : ""}
          {data.dealers.local ? `, ${data.dealers.local.toLocaleString()} local dealers` : ""}. Cars linked to a dealer:{" "}
          {data.cars.byAuction.toLocaleString()} by the Auction's own sale, {data.cars.byAlias.toLocaleString()} by their SOLD TO name.{" "}
          {data.unmatched.length.toLocaleString()} names on {unmatchedCars.toLocaleString()} cars are not linked yet; those cars show on
          the Dealers tab under the name, as before.
        </p>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-sm font-semibold text-muted-foreground">Unmatched names ({unmatched.length})</CardTitle>
          <div className="flex flex-wrap items-center gap-3">
            {skippedCount > 0 && (
              <label className="flex items-center gap-1 text-xs text-muted-foreground">
                <input type="checkbox" checked={showSkipped} onChange={(e) => setShowSkipped(e.target.checked)} />
                Show the {skippedCount} skipped
              </label>
            )}
            <FindCarBox id="find-unmatched-name" value={names.q} onChange={names.setQ} placeholder="Find a name" className="h-8 w-64" />
          </div>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Biggest amount owed first. The suggestions are the closest Auction names; a dealer the Auction itself sold some of these
            cars to comes first. Nothing is linked until you press Link.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sheet name</TableHead>
                <TableHead className="text-right">Cars</TableHead>
                <TableHead className="text-right">Owed</TableHead>
                <TableHead>Suggestions</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {unmatched.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground">
                    {names.find ? "No name matches that." : "Every sheet name is linked to a dealer."}
                  </TableCell>
                </TableRow>
              )}
              {unmatched.slice(0, SHOW).map((u) => (
                <TableRow key={u.name}>
                  {nameCell(u)}
                  <TableCell className="text-right align-top tabular-nums">{u.cars.toLocaleString()}</TableCell>
                  <TableCell className="text-right align-top tabular-nums">
                    {u.owedN ? `${money(u.owedAmt)} on ${u.owedN}` : "—"}
                  </TableCell>
                  <TableCell className="align-top">
                    {u.suggestions.length === 0 && <span className="text-xs text-muted-foreground">no close name on the Auction</span>}
                    <div className="flex flex-col gap-1">
                      {u.suggestions.map((s) => (
                        <div key={s.dealerId} className="flex items-center justify-between gap-2 text-xs">
                          <span>
                            {s.name}
                            <span className="text-muted-foreground">
                              {place(s) ? ` · ${place(s)}` : ""}
                              {s.auctionCars
                                ? ` · the Auction sold ${s.auctionCars} of these cars to this dealer`
                                : ` · ${Math.round(s.score * 100)}% alike`}
                            </span>
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-xs"
                            disabled={busy}
                            onClick={() => act(() => dealerBookApi.link(u.name, s.dealerId), `${u.name} linked to ${s.name}`)}
                          >
                            Link
                          </Button>
                        </div>
                      ))}
                      {picking === u.name ? (
                        <LinkPicker
                          choices={choices}
                          busy={busy}
                          onPick={(d) => act(() => dealerBookApi.link(u.name, d.id), `${u.name} linked to ${d.name}`)}
                        />
                      ) : (
                        <button type="button" className="self-start text-xs text-primary hover:underline" onClick={() => setPicking(u.name)}>
                          Link to another dealer…
                        </button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="flex flex-col items-end gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => act(() => dealerBookApi.keepLocal(u.name), `${u.name} kept as a local dealer`)}
                      >
                        Keep as local dealer
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          act(() => dealerBookApi.skip(u.name, !u.skipped), u.skipped ? `${u.name} is back on the list` : `${u.name} skipped`)
                        }
                      >
                        {u.skipped ? "Bring back" : "Skip"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {unmatched.length > SHOW && (
            <p className="mt-3 text-xs text-muted-foreground">Showing the first {SHOW}. Use Find a name to reach the rest.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-sm font-semibold text-muted-foreground">Linked names ({aliases.length.toLocaleString()})</CardTitle>
          <FindCarBox id="find-linked-name" value={aliasFind.q} onChange={aliasFind.setQ} placeholder="Find a name or dealer" className="h-8 w-64" />
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Names a person linked come first. A dealer's own name on the Auction comes back with every pull, so it cannot be unlinked
            here; change the name on the Auction instead.
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Dealer</TableHead>
                <TableHead>How</TableHead>
                <TableHead className="text-right">Cars</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {aliases.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground">
                    {aliasFind.find ? "No name matches that." : "No names are linked yet."}
                  </TableCell>
                </TableRow>
              )}
              {aliases.slice(0, SHOW).map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium">{a.alias}</TableCell>
                  <TableCell>
                    <Link to={`/dealers/${encodeURIComponent(`dealer:${a.dealerId}`)}`} className="text-primary hover:underline">
                      {a.dealerName}
                    </Link>
                    {a.dealerSource === "local" && <span className="text-xs text-muted-foreground"> · local dealer</span>}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {HOW[a.source]}
                    {a.source !== "auction" && a.createdBy ? ` (${a.createdBy}, ${new Date(a.createdAt).toLocaleDateString()})` : ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{a.cars ? a.cars.toLocaleString() : "—"}</TableCell>
                  <TableCell className="text-right">
                    {a.source !== "auction" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => act(() => dealerBookApi.unlink(a.id), `${a.alias} unlinked`)}
                      >
                        Unlink
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {aliases.length > SHOW && (
            <p className="mt-3 text-xs text-muted-foreground">Showing the first {SHOW}. Use Find a name or dealer to reach the rest.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Recent changes</CardTitle>
        </CardHeader>
        <CardContent>
          {data.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.recent.map((r, i) => (
                  <TableRow key={`${r.at}-${i}`}>
                    <TableCell className="whitespace-nowrap text-xs">{new Date(r.at).toLocaleString()}</TableCell>
                    <TableCell className="text-xs">{r.by || "—"}</TableCell>
                    <TableCell className="text-xs">
                      {r.action}
                      {r.alias ? ` ${r.alias}` : ""}
                      {r.dealerName && r.dealerName !== r.alias ? ` → ${r.dealerName}` : ""}
                      {r.detail ? ` · ${r.detail}` : ""}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default DealerNames;
