import { Fragment, useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import CsvUploadButton from "@/components/CsvUploadButton";
import ExportButton from "@/components/ExportButton";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/api";
import { payrollRunsApi, cents, fmtDate, type PacketSheet, type PayrollPacket } from "@/lib/payrollRunsApi";

// payroll package (2026-12-04): THE PAYROLL PACKET, the cheques as they actually went out (Darren's part4c).
// The pay run above is worked out from the gates: who is owed. This is what was signed and handed out. They are
// kept apart on purpose; where they disagree it is shown here. Hours carry no dollars: the sheets show no rate.

const SHEETS: { sheet: PacketSheet; tab: string; exportKey: string; permission: string; what: string }[] = [
  { sheet: "payroll", tab: "PAYROLL", exportKey: "payroll", permission: "payroll.export_payroll", what: "one row per cheque" },
  { sheet: "bc-paid", tab: "BC_PAID", exportKey: "bc_paid", permission: "payroll.export_bc_paid", what: "cheque number and date per Buy Center commission line" },
  { sheet: "chg-collected", tab: "CHG_COLLECTED", exportKey: "chg_collected", permission: "payroll.export_chg_collected", what: "chargebacks already taken off people" },
];

const num = (n: unknown) => (typeof n === "number" ? n.toLocaleString() : String(n ?? 0));

function describe(sheet: PacketSheet, r: Record<string, unknown>): string {
  if (sheet === "payroll") return `${num(r.cheques)} cheques in ${num(r.runs)} run(s), ${cents(Number(r.cash ?? 0))} before tax; ${num(r.hourly)} hourly; ${num(r.skipped)} rows without a person skipped.`;
  if (sheet === "bc-paid")
    return `${num(r.kept)} lines read: ${num(r.filled)} commission lines given their cheque and date, ${num(r.already)} already keyed the same, ${num(r.clash)} keyed differently (left alone), ${num(r.orphan)} not on the commission file yet, ${num(r.notInBook)} cars not in the book, ${num(r.ambiguous)} stock numbers that could be more than one car.`;
  return `${num(r.blanket)} blanket row(s), ${num(r.perCar)} per-car row(s) (${num(r.carsFound)} cars found, ${num(r.carsNotFound)} not found); ${num(r.skipped)} rows skipped.`;
}

const PayPacket = ({ onUploaded }: { onUploaded?: () => void }) => {
  const { user } = useAuth();
  const [packet, setPacket] = useState<PayrollPacket | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    return payrollRunsApi
      .packet()
      .then((p) => {
        setPacket(p);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load the payroll packet"))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const canUpload = can(user, "payroll.upload");
  const uploads = packet?.uploads;
  const last = (tab: string) => {
    const u = uploads?.[tab as keyof NonNullable<typeof uploads>];
    return u ? `last upload ${fmtDate(u.uploaded_at.slice(0, 10))}${u.uploaded_by ? ` by ${u.uploaded_by}` : ""}, ${u.rows} rows` : "not uploaded yet";
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          The payroll packet — cheques as they went out{packet && packet.runs.length > 0 ? ` · ${packet.runs.length} run${packet.runs.length === 1 ? "" : "s"} · ${cents(packet.cash)} in cheques` : ""}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          {SHEETS.map((s) => (
            <div key={s.sheet} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-36 font-medium">{s.tab}</span>
              {canUpload && (
                <CsvUploadButton permission="payroll.upload"
                  label={`Import ${s.tab}`}
                  onUpload={(file) => payrollRunsApi.importSheet(s.sheet, file)}
                  describeResult={(r) => describe(s.sheet, r)}
                  onSuccess={() => {
                    load();
                    onUploaded?.();
                  }}
                />
              )}
              <ExportButton sheet={s.exportKey} tab={s.tab} permission={s.permission} />
              <span className="text-xs text-muted-foreground">
                {s.what} · {last(s.tab)}
              </span>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Each upload replaces that sheet's last upload. BC_PAID only fills a Buy Center commission line that has no paid date yet: a date already on the line (from the commission sheet, a run closed here, or typed in) is never changed, and a difference is listed below. Until a CHG_COLLECTED
            file is uploaded, Michelle's rule of 16 Sept stands: every buyback that came back on or before 9/16/26 was already taken off the seller.
          </p>
        </div>

        {loading && <Skeleton className="h-24 w-full" />}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!loading && packet && packet.runs.length === 0 && <p className="text-sm text-muted-foreground">No PAYROLL file has been uploaded yet, so there are no cheques to show.</p>}

        {!loading &&
          packet?.runs.map((run) => (
            <div key={run.key} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">
                {run.channel === "RETAIL" ? "Retail" : run.channel === "BUY CENTER" ? "Buy Center" : run.channel} · paid {run.pay_date ? fmtDate(run.pay_date) : "no date"}
                <span className="font-normal text-muted-foreground">
                  {" "}
                  — {run.cheques.length} cheque{run.cheques.length === 1 ? "" : "s"} · {cents(run.cash)} before tax
                  {run.hourly > 0 && ` · plus ${run.hourly} hourly ${run.hourly === 1 ? "wage" : "wages"} with no rate on the sheet`}
                </span>
              </h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Check</TableHead>
                    <TableHead>Who</TableHead>
                    <TableHead>Where</TableHead>
                    <TableHead className="text-right">Base</TableHead>
                    <TableHead className="text-right">Commission</TableHead>
                    <TableHead className="text-right">Other</TableHead>
                    <TableHead className="text-right">Cheque</TableHead>
                    <TableHead>Hours</TableHead>
                    <TableHead>Note</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {run.cheques.map((c, i) => {
                    const id = `${run.key}-${i}`;
                    return (
                      <Fragment key={id}>
                        <TableRow className={c.lines.length ? "cursor-pointer hover:bg-muted/50" : ""} onClick={() => c.lines.length && setOpen(open === id ? null : id)}>
                          <TableCell className="tabular-nums">{c.check_number || <span className="text-muted-foreground">none</span>}</TableCell>
                          <TableCell className="font-medium">
                            {c.person}
                            {c.lines.length > 0 && <span className="ml-1 text-xs text-primary">{open === id ? "▾" : "▸"} {c.lines.length} lines</span>}
                          </TableCell>
                          <TableCell>{c.entity || "—"}</TableCell>
                          <TableCell className="text-right tabular-nums">{c.base ? cents(c.base) : "—"}</TableCell>
                          <TableCell className="text-right tabular-nums">{c.commission ? cents(c.commission) : "—"}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {c.other ? cents(c.other) : "—"}
                            {c.other_note && <div className="text-xs text-muted-foreground">{c.other_note}</div>}
                          </TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">{c.cheque ? cents(c.cheque) : "—"}</TableCell>
                          <TableCell className="text-xs">{c.hourly ? `${c.hours ?? 0} hrs${c.ot ? ` · ${c.ot} OT` : ""}${c.holiday ? ` · ${c.holiday} hol` : ""}` : "—"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{c.note}</TableCell>
                        </TableRow>
                        {open === id && (
                          <TableRow>
                            <TableCell colSpan={9} className="bg-muted/30">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="text-left text-muted-foreground">
                                    <th className="py-1">Stock</th>
                                    <th>Car</th>
                                    <th>Check</th>
                                    <th>Paid</th>
                                    <th className="text-right">Amount</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {c.lines.map((l, j) => (
                                    <tr key={j}>
                                      <td className="py-0.5 font-mono">{l.stock || "—"}</td>
                                      <td>
                                        {l.in_book ? l.vin : <span className="text-destructive">not in the book yet</span>}
                                        {l.from_packet_only && <span className="ml-1 text-amber-700">(on the packet, not on the commission file yet)</span>}
                                        {!l.in_book && l.vehicle && <span className="ml-1 text-muted-foreground">{l.vehicle}</span>}
                                      </td>
                                      <td className="font-mono">{l.check_number || "—"}</td>
                                      <td>{fmtDate(l.paid)}</td>
                                      <td className="text-right tabular-nums">{cents(l.amount)}</td>
                                    </tr>
                                  ))}
                                  <tr className="font-semibold">
                                    <td colSpan={4} className="py-1">
                                      Together {c.lines_total !== c.commission && c.commission ? <span className="font-normal text-amber-700">(the cheque's commission is {cents(c.commission)})</span> : null}
                                    </td>
                                    <td className="text-right tabular-nums">{cents(c.lines_total)}</td>
                                  </tr>
                                </tbody>
                              </table>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    );
                  })}
                  <TableRow className="font-semibold">
                    <TableCell colSpan={3}>Together</TableCell>
                    <TableCell className="text-right tabular-nums">{cents(run.base)}</TableCell>
                    <TableCell className="text-right tabular-nums">{cents(run.commission)}</TableCell>
                    <TableCell className="text-right tabular-nums">{cents(run.other)}</TableCell>
                    <TableCell className="text-right tabular-nums">{cents(run.cash)}</TableCell>
                    <TableCell colSpan={2}></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          ))}

        {!loading && packet && (packet.runs.length > 0 || packet.bc_paid.rows > 0) && (
          <ul className="list-disc pl-5 text-xs text-muted-foreground">
            {packet.bc_paid.filled > 0 && <li><b>{packet.bc_paid.filled}</b> Buy Center commission lines had their cheque number and paid date filled by BC_PAID.</li>}
            {packet.bc_paid.already > 0 && <li><b>{packet.bc_paid.already}</b> BC_PAID lines were already keyed the same on the commission file.</li>}
            {packet.orphans.length > 0 && (
              <li>
                <b>{packet.orphans.length}</b> lines were paid that the commission file has not got yet ({packet.orphans.slice(0, 6).map((o) => `${o.stock} ${o.person}`).join(" · ")}
                {packet.orphans.length > 6 ? " …" : ""}); they are listed, not added.
              </li>
            )}
            {packet.clashes.length > 0 && (
              <li>
                <b>{packet.clashes.length}</b> lines are keyed differently on the two sources and the commission file was left alone:{" "}
                {packet.clashes.slice(0, 6).map((c) => `${c.stock} ${c.person} ${cents(c.amount)}: packet ${fmtDate(c.packet_date)} #${c.packet_check ?? "—"}, commission file ${fmtDate(c.line_date)} #${c.line_check ?? "—"}`).join(" · ")}
                {packet.clashes.length > 6 ? " …" : ""}
              </li>
            )}
            {packet.gaps.length > 0 && <li>Cheque numbers <b>{packet.gaps.join(", ")}</b> fall inside the packet's range and are not in it.</li>}
            {packet.zero.length > 0 && <li><b>{packet.zero.length}</b> row{packet.zero.length === 1 ? " has" : "s have"} no money and no hours ({packet.zero.map((z) => `${z.person}${z.note ? `: ${z.note}` : ""}`).join(" · ")}). Worth a look, not an error.</li>}
            <li>Cheque figures are gross, what the sheet authorises before tax and withholding. Hourly people are shown as hours because the sheets carry no rate; their wage is not in this total.</li>
          </ul>
        )}
      </CardContent>
    </Card>
  );
};

export default PayPacket;
