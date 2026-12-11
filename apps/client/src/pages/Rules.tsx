import ExportButton from "@/components/ExportButton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { can, rulesApi, type FleetAuditSummary } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import {
  rulesExtrasApi,
  type CheckLine,
  type CommissionRules,
  type FleetCredit,
  type GroupRow,
  type LeadSources,
} from "@/lib/rulesExtrasApi";
import RulesCarsDialog, { type RulesCarsTarget } from "@/components/rules/RulesCarsDialog";
import { bookConfigNow, kindLabel } from "@/lib/bookConfig";
// dashboard-d2d package (2026-12-04)
import AdjustmentsCard from "@/components/rules/AdjustmentsCard";
import UploadsCard from "@/components/rules/UploadsCard";

// Darren's Rules, Data check and Fleet audit tabs (17 Sept face), on one page. Every number is recomputed from the
// book each time the page opens; a count that is a set of cars opens the list.

const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}$${Math.round(Math.abs(n)).toLocaleString()}`);
const levelClass: Record<CheckLine["level"], string> = {
  ok: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
  warn: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  bad: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
};

function Badge({ level, children }: { level: CheckLine["level"]; children: React.ReactNode }) {
  return <span className={`inline-block min-w-[3.5rem] rounded px-2 py-0.5 text-center text-xs font-semibold tabular-nums ${levelClass[level]}`}>{children}</span>;
}

function CarsLink({ n, onClick }: { n: number; onClick: () => void }) {
  if (!n) return <span className="tabular-nums">0</span>;
  return (
    <button type="button" className="tabular-nums text-primary underline-offset-2 hover:underline" onClick={onClick}>
      {n.toLocaleString()}
    </button>
  );
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="rounded-md border border-border px-4 py-2">
      <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">{title}</summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}

function GpuCell({ row, min }: { row: GroupRow; min: number }) {
  if (!row.sold || row.gpu === null) return <span>—</span>;
  if (row.sold < min)
    return (
      <span className="text-muted-foreground">
        {money(row.gpu)} <span className="text-[10.5px]">({row.sold})</span>
      </span>
    );
  return <span className={row.gpu < 0 ? "text-destructive" : ""}>{money(row.gpu)}</span>;
}

const Rules = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [fleetAudit, setFleetAudit] = useState<FleetAuditSummary | null>(null);
  const [rules, setRules] = useState<CommissionRules | null>(null);
  const [checks, setChecks] = useState<CheckLine[] | null>(null);
  const [credit, setCredit] = useState<FleetCredit | null>(null);
  const [leads, setLeads] = useState<LeadSources | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<RulesCarsTarget | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const fail = useCallback(
    (title: string) => (error: unknown) => toast({ variant: "destructive", title, description: error instanceof Error ? error.message : undefined }),
    [toast],
  );

  const loadLeads = useCallback(() => rulesExtrasApi.leadSources().then(setLeads).catch(fail("Failed to load lead sources")), [fail]);

  useEffect(() => {
    Promise.all([
      rulesApi.fleetAudit().then(setFleetAudit),
      rulesExtrasApi.commission().then(setRules),
      rulesExtrasApi.checks().then((d) => setChecks(d.lines)),
      rulesExtrasApi.fleetCredit().then(setCredit),
      loadLeads(),
    ])
      .catch(fail("Failed to load rules / data check"))
      .finally(() => setIsLoading(false));
  }, [fail, loadLeads]);

  async function onLeadFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const r = await rulesExtrasApi.importLeadSource(file);
      toast({ title: "LEAD_SOURCE loaded", description: `${r.loaded.toLocaleString()} cars from ${r.rows.toLocaleString()} rows; ${r.matchedCars.toLocaleString()} are in the book.` });
      await loadLeads();
      rulesExtrasApi.checks().then((d) => setChecks(d.lines)).catch(() => undefined);
    } catch (error) {
      fail("LEAD_SOURCE upload failed")(error);
    } finally {
      setUploading(false);
    }
  }

  if (isLoading || !fleetAudit || !rules || !checks) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const groups = Array.from(new Set(checks.map((c) => c.group)));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Rules &amp; Data Check</h1>
      <p className="text-sm text-muted-foreground">
        Each rule is re-checked against what is in the book right now, with a real count behind it. Click a count to see the cars.
      </p>

      {/* ---- the money rules (Darren's Rules tab) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">The money — re-checked against the book</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rule</TableHead>
                <TableHead>Matched</TableHead>
                <TableHead>Hit rate</TableHead>
                <TableHead className="text-right">Cars that miss</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.rules.map((r) => {
                const perfect = r.n > 0 && r.ok === r.n;
                return (
                  <TableRow key={r.key}>
                    <TableCell>
                      <div className="font-medium">{r.label}</div>
                      {r.formula && <div className="font-mono text-xs text-muted-foreground">{r.formula}</div>}
                      {r.note && <div className="mt-1 max-w-xl text-xs text-muted-foreground">{r.note}</div>}
                    </TableCell>
                    <TableCell>
                      <Badge level={r.n === 0 ? "warn" : perfect ? "ok" : "bad"}>{r.n === 0 ? "no rows" : `${r.ok.toLocaleString()} / ${r.n.toLocaleString()}`}</Badge>
                    </TableCell>
                    <TableCell className={r.n && r.ok / r.n < 0.9 ? "text-destructive" : ""}>{r.n ? `${((r.ok / r.n) * 100).toFixed(1)}%` : "—"}</TableCell>
                    <TableCell className="text-right">
                      <CarsLink n={r.misses} onClick={() => setTarget({ set: `rule:${r.key}`, title: `${r.label} — cars that miss` })} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            Total cost, gross and net are compared with the sheet's own TOTAL COST, GROSS and NET columns, within $1. A car
            changed since the sheet (a live feed, or a hand edit) misses by the change. The flat rules read the sheet's BUYER and
            SELLER names, so a $0 flat still counts.
          </p>
          <Fold title="What the build applies">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {rules.applies.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </Fold>
          <Fold title="Open — not ruled">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {rules.open.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </Fold>
        </CardContent>
      </Card>

      {/* ---- the data check (Darren's Data check tab) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Data check</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {groups.map((g) => (
            <div key={g}>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</h3>
              <div className="divide-y divide-border rounded-md border border-border">
                {checks
                  .filter((c) => c.group === g)
                  .map((c) => (
                    <div key={c.key} className="flex items-start gap-3 px-3 py-2">
                      <Badge level={c.level}>{c.badge}</Badge>
                      <div className="flex-1">
                        <div className="text-sm font-semibold">{c.label}</div>
                        <div className="text-xs text-muted-foreground">{c.detail}</div>
                      </div>
                      {c.cars !== null && c.cars > 0 && (
                        <button
                          type="button"
                          className="whitespace-nowrap text-xs text-primary underline-offset-2 hover:underline"
                          onClick={() => setTarget({ set: `check:${c.key}`, title: c.label })}
                        >
                          {c.cars.toLocaleString()} cars
                        </button>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            The payroll packet lines read PAYROLL and BC_PAID (uploaded in the payroll packet on the Payroll page), the buyback
            lines read CHG_COLLECTED, the adjustment lines read ADJ_RULES and the goodwill register, and TOTAL GROSS is checked
            against its parts on every sold car that carries the retail columns. Still left out: the transport per-car columns,
            and Buy Center lines with no car (the upload drops those). "Every input, and when it was pulled" is the card below.
          </p>
        </CardContent>
      </Card>

      {/* titles-dealers-reps package (2026-12-04): the DELIVERED sheet, and when each sheet was last uploaded */}
      <UploadsCard onChanged={() => rulesExtrasApi.checks().then((d) => setChecks(d.lines)).catch(() => undefined)} />

      {/* ---- who is credited on fleet cars */}
      {credit && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
            <CardTitle className="text-sm font-semibold text-muted-foreground">Who is credited on Buy Center fleet cars · {credit.year}</CardTitle>
            <div className="flex gap-1">
              {credit.years.map((y) => (
                <Button
                  key={y}
                  size="sm"
                  variant={y === credit.year ? "default" : "outline"}
                  onClick={() => rulesExtrasApi.fleetCredit(y).then(setCredit).catch(fail("Failed to load fleet credit"))}
                >
                  {y}
                </Button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {credit.rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No Buy Center commission on a fleet car sold in {credit.year}.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Person</TableHead>
                    <TableHead className="text-right">Fleet cars</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">GPU</TableHead>
                    <TableHead className="text-right">Commission</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {credit.rows.map((r) => (
                    <TableRow key={r.key}>
                      <TableCell className="font-medium">{r.label}</TableCell>
                      <TableCell className="text-right">
                        <CarsLink n={r.cars} onClick={() => setTarget({ set: `credit:${credit.year}:${r.key}`, title: `${r.label} · ${kindLabel(bookConfigNow(), "fleet")} cars ${credit.year}` })} />
                      </TableCell>
                      <TableCell className={`text-right tabular-nums ${r.gross < 0 ? "text-destructive" : ""}`}>{money(r.gross)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.gpu)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(r.commission)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              <CarsLink n={credit.nobody} onClick={() => setTarget({ set: `credit:${credit.year}:__nobody`, title: `${kindLabel(bookConfigNow(), "fleet")} cars ${credit.year} that name nobody` })} /> of{" "}
              <CarsLink n={credit.fleetSold} onClick={() => setTarget({ set: `credit:${credit.year}:__all`, title: `${kindLabel(bookConfigNow(), "fleet")} cars sold in ${credit.year}` })} /> name nobody.
              Fleet cars do not count toward the ladder. As on Darren's board, James Onken (an override, held off the board) is
              not counted as a credit.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ---- lead source */}
      {leads && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
            <CardTitle className="text-sm font-semibold text-muted-foreground">
              Where the Buy Center cars came from · {(leads.bcCars - (leads.rows.find((r) => r.kind === "none")?.cars || 0)).toLocaleString()} of{" "}
              {leads.bcCars.toLocaleString()} named
            </CardTitle>
            <div className="flex flex-wrap gap-2">
              {can(user, "rules.upload_lead_sources") && (
                <>
                  <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={onLeadFile} />
                  <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
                    <Upload className="h-4 w-4" />
                    {uploading ? "Loading…" : "Import LEAD_SOURCE CSV"}
                  </Button>
                </>
              )}
              <ExportButton sheet="lead_source" tab="LEAD_SOURCE" permission="rules.export_lead_sources" />
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Came from</TableHead>
                  <TableHead className="text-right">Cars</TableHead>
                  <TableHead className="text-right">Share</TableHead>
                  <TableHead className="text-right">Sold</TableHead>
                  <TableHead className="text-right">Bought for</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">GPU</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leads.rows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className={r.kind === "none" ? "text-muted-foreground" : "font-medium"}>
                      {r.label}
                      {r.kind === "fleet" && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">fleet account</span>}
                    </TableCell>
                    <TableCell className="text-right">
                      <CarsLink n={r.cars} onClick={() => setTarget({ set: `lead:${r.key}`, title: `Buy Center · ${r.label}` })} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.share}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.sold.toLocaleString()}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.spend)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${r.gross < 0 ? "text-destructive" : ""}`}>{r.sold ? money(r.gross) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      <GpuCell row={r} min={leads.minGpuCars} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="mt-3 space-y-1 text-xs text-muted-foreground">
              <p>
                Two kinds of source, kept apart. A <b>fleet account</b> car is bought direct off United Rentals, EZ K, HERC or the
                Golf Cart Farm — no advertising bought it. A <b>lead</b> car is joined out of the CRM on the VIN; where a fleet car
                also has a CRM lead, the account wins. Facebook here is Facebook <b>Marketplace</b>: a listing the team found, not
                an advert anybody paid for. GPU is greyed under {leads.minGpuCars} cars sold.
              </p>
              <p>
                {leads.upload.rows
                  ? `LEAD_SOURCE sheet: ${leads.upload.rows.toLocaleString()} cars, loaded ${leads.upload.uploadedAt ? new Date(leads.upload.uploadedAt).toLocaleString() : ""}${leads.upload.uploadedBy ? ` by ${leads.upload.uploadedBy}` : ""}. `
                  : "No LEAD_SOURCE sheet loaded yet. "}
                Where the sheet has no row for a car, the CRM feed's lead source is used ({leads.fromCrm.toLocaleString()} cars). Each
                upload replaces the last.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ---- dashboard-d2d package (2026-12-04): standing adjustments (ADJ_RULES) */}
      <AdjustmentsCard />

      {/* ---- fleet audit (Darren's own tab, merged in) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">Fleet audit — worth reviewing ({fleetAudit.worthReviewing.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {fleetAudit.worthReviewing.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing flagged.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>FLEET BC value</TableHead>
                  <TableHead>Count</TableHead>
                  <TableHead>Ruled as</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fleetAudit.worthReviewing.map((v) => (
                  <TableRow key={v.value}>
                    <TableCell className="font-medium text-destructive">{v.value}</TableCell>
                    <TableCell>{v.count}</TableCell>
                    <TableCell>{v.channels.join(", ")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold text-muted-foreground">All FLEET BC values</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Value</TableHead>
                <TableHead>Count</TableHead>
                <TableHead>Ruled as</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fleetAudit.values.map((v) => (
                <TableRow key={v.value}>
                  <TableCell>{v.value}</TableCell>
                  <TableCell>{v.count}</TableCell>
                  <TableCell>{v.channels.join(", ")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <RulesCarsDialog target={target} onClose={() => setTarget(null)} />
    </div>
  );
};

export default Rules;
