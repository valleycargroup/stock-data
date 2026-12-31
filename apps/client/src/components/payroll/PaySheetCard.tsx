import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { payrollRunsApi, acctLabel, cents, fmtDate, METHOD_LABEL, type Lane, type PayAccount, type PaySheet, type PayMethod, type SheetDetail } from "@/lib/payrollRunsApi";

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

// One person's pay sheet (Darren's .sheet): the cars that pay him this run, bonus and chargeback
// lines, the total, and how the money goes out.
const PaySheetCard = ({ sheet, lane, accounts, onChanged }: { sheet: PaySheet; lane: Lane; accounts: PayAccount[]; onChanged: () => void }) => {
  const { toast } = useToast();
  const bc = lane === "bc";
  const one = lane !== "wholesale"; // Buy Center and retail have one gate date (we paid / funded)
  const [detail, setDetail] = useState<SheetDetail>(sheet.detail);
  const [bonusAmt, setBonusAmt] = useState("");
  const [bonusWhy, setBonusWhy] = useState("");
  const [cbCar, setCbCar] = useState("");
  const [cbAmt, setCbAmt] = useState("");
  const [cbWhy, setCbWhy] = useState("");
  const [cbMsg, setCbMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setDetail(sheet.detail), [sheet.detail]);

  const fail = (title: string, e: unknown) => toast({ variant: "destructive", title, description: e instanceof Error ? e.message : undefined });

  async function save(next: SheetDetail) {
    setDetail(next);
    try {
      await payrollRunsApi.saveDetail(lane, sheet.staff_id, next);
      onChanged();
    } catch (e) {
      fail("Payment details not saved", e);
    }
  }

  async function addBonus() {
    const amount = Number(bonusAmt.replace(/[$,]/g, ""));
    if (!(amount > 0)) return fail("Enter the bonus amount", null);
    if (!bonusWhy.trim()) return fail("Say what the bonus is for — it prints on the sheet", null);
    setBusy(true);
    try {
      await payrollRunsApi.addAdjustment({ lane, staff_id: sheet.staff_id, kind: "bonus", amount, reason: bonusWhy.trim() });
      setBonusAmt("");
      setBonusWhy("");
      onChanged();
    } catch (e) {
      fail("Bonus not added", e);
    } finally {
      setBusy(false);
    }
  }

  async function addChargeback() {
    setCbMsg(null);
    const amount = Number(cbAmt.replace(/[$,-]/g, ""));
    if (!cbCar.trim()) return setCbMsg("Enter the stock number (last 8 of the VIN) or the VIN.");
    if (!(amount > 0)) return setCbMsg("Enter the amount to charge back.");
    if (!cbWhy.trim()) return setCbMsg("Say why — it is required and prints on the sheet.");
    setBusy(true);
    try {
      await payrollRunsApi.addAdjustment({ lane, staff_id: sheet.staff_id, kind: "chargeback", amount, reason: cbWhy.trim(), stock_or_vin: cbCar.trim() });
      setCbCar("");
      setCbAmt("");
      setCbWhy("");
      onChanged();
    } catch (e) {
      setCbMsg(e instanceof Error ? e.message : "Chargeback not added");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await payrollRunsApi.removeAdjustment(id);
      onChanged();
    } catch (e) {
      fail("Not removed", e);
    }
  }

  const pos = sheet.lines.filter((l) => l.amount > 0);
  const neg = sheet.lines.filter((l) => l.amount < 0);

  return (
    <Card>
      <CardHeader className="flex flex-row items-baseline justify-between gap-2 pb-2">
        <CardTitle className="text-base font-semibold">{sheet.staff_id}</CardTitle>
        <span className="text-xs text-muted-foreground">
          {sheet.lines.length} unit{sheet.lines.length === 1 ? "" : "s"}
          {neg.length ? ` · ${neg.length} negative` : ""}
        </span>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Stock</TableHead>
              <TableHead>VIN</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>{bc ? "Bought from" : "Sold to"}</TableHead>
              <TableHead>{bc ? "We paid" : lane === "retail" ? "Funded" : "Delivered"}</TableHead>
              {!one && <TableHead>Collected</TableHead>}
              <TableHead className="text-right">Commission</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sheet.lines.map((l) => (
              <TableRow key={l.commission_id}>
                <TableCell className="font-medium">{l.stock_number || "—"}</TableCell>
                <TableCell>
                  <Link to={`/vehicles/${l.vehicle_id}`} className="hover:underline">
                    {l.vin}
                  </Link>
                </TableCell>
                <TableCell>{l.role}</TableCell>
                <TableCell>{l.other_party || "—"}</TableCell>
                <TableCell className="tabular-nums">{fmtDate(l.gate_date_1)}</TableCell>
                {!one && <TableCell className="tabular-nums">{fmtDate(l.gate_date_2)}</TableCell>}
                <TableCell className={`text-right tabular-nums ${l.amount < 0 ? "text-destructive" : ""}`}>{cents(l.amount)}</TableCell>
              </TableRow>
            ))}
            {sheet.adjustments.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="font-medium">{a.stock_number || "—"}</TableCell>
                <TableCell colSpan={bc ? 3 : 4}>
                  <span className={`mr-2 rounded px-1.5 py-0.5 text-xs ${a.kind === "bonus" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
                    {a.kind === "bonus" ? "bonus" : a.kind === "buyback" ? "buyback" : "chargeback"}
                  </span>
                  {a.reason}
                  <span className="ml-2 text-xs text-muted-foreground">added by {a.created_by ?? "—"}</span>
                </TableCell>
                <TableCell>
                  <button className="text-xs text-primary hover:underline" onClick={() => remove(a.id)}>
                    remove
                  </button>
                </TableCell>
                <TableCell className={`text-right tabular-nums ${a.amount < 0 ? "text-destructive" : ""}`}>{cents(a.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        <div className="grid gap-3 rounded-md border p-3 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <div className="text-xs font-semibold text-muted-foreground">Bonus <span className="font-normal">— discretionary: volume, a fleet deal, anything you decide</span></div>
            <div className="flex flex-wrap gap-2">
              <Input className="h-9 w-28" placeholder="500.00" value={bonusAmt} onChange={(e) => setBonusAmt(e.target.value)} />
              <Input className="h-9 min-w-48 flex-1" placeholder="What the bonus is for (prints on the sheet)" value={bonusWhy} onChange={(e) => setBonusWhy(e.target.value)} />
              <Button size="sm" variant="outline" disabled={busy} onClick={addBonus}>
                + Add bonus
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="text-xs font-semibold text-muted-foreground">Chargeback <span className="font-normal">— against a car he has already been paid on</span></div>
            <div className="flex flex-wrap gap-2">
              <Input className="h-9 w-40" placeholder="Stock # or VIN" value={cbCar} onChange={(e) => setCbCar(e.target.value)} />
              <Input className="h-9 w-24" placeholder="Amount" value={cbAmt} onChange={(e) => setCbAmt(e.target.value)} />
              <Input className="h-9 min-w-40 flex-1" placeholder="Why (required)" value={cbWhy} onChange={(e) => setCbWhy(e.target.value)} />
              <Button size="sm" variant="outline" disabled={busy} onClick={addChargeback}>
                + Charge it back
              </Button>
            </div>
            {cbMsg && <p className="text-xs text-destructive">{cbMsg}</p>}
            <p className="text-xs text-muted-foreground">It comes off this run with the reason. If he has not been paid on the car yet, it can't be charged back: the commission hasn't gone out, so pull it instead.</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
          <span className="text-muted-foreground">
            {pos.length} positive {cents(pos.reduce((s, l) => s + l.amount, 0))}
            {neg.length ? ` · ${neg.length} negative ${cents(neg.reduce((s, l) => s + l.amount, 0))}` : ""}
            {sheet.bonus_total ? ` · bonus ${cents(sheet.bonus_total)}` : ""}
            {sheet.chargeback_total ? ` · chargeback ${cents(sheet.chargeback_total)}` : ""}
          </span>
          <span>
            Pays this period · <b className={`tabular-nums ${sheet.total < 0 ? "text-destructive" : ""}`}>{cents(sheet.total)}</b>
          </span>
        </div>

        <div className="grid gap-3 rounded-md bg-muted/40 p-3 md:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground md:col-span-1">
            How they're paid
            <select className={selectClass} value={detail.method ?? ""} onChange={(e) => save({ ...detail, method: (e.target.value || null) as PayMethod | null })}>
              <option value="">— pick —</option>
              {(Object.keys(METHOD_LABEL) as PayMethod[]).map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {detail.method === "check" ? "Check number" : "Reference"}
            <Input
              className="h-9"
              placeholder={detail.method === "check" ? "30412" : detail.method === "pay_velocity" ? "from Pay Velocity (optional)" : "trace / batch"}
              value={detail.reference ?? ""}
              onChange={(e) => setDetail({ ...detail, reference: e.target.value })}
              onBlur={() => save(detail)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Date {detail.method === "check" ? "written" : "sent"}
            <Input className="h-9" type="date" value={detail.paid_date ?? ""} onChange={(e) => save({ ...detail, paid_date: e.target.value || null })} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            From which account
            <select className={selectClass} value={detail.account_id ?? ""} onChange={(e) => save({ ...detail, account_id: e.target.value || null })}>
              <option value="">—</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {acctLabel(a)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Email the sheet to
            <Input className="h-9" placeholder="name@vehiclebuyersautoauction.com" value={detail.email ?? ""} onChange={(e) => setDetail({ ...detail, email: e.target.value })} onBlur={() => save(detail)} />
          </label>
        </div>
        <p className={`text-xs ${sheet.missing.length ? "text-destructive" : "text-muted-foreground"}`}>
          {sheet.missing.length
            ? `Missing before the run can close: ${sheet.missing.join(", ")}.`
            : detail.method === "pay_velocity"
              ? "W-2: Pay Velocity deposits it. No check to write."
              : detail.method === "check"
                ? "1099: a check gets written."
                : "Paid by ACH."}{" "}
          The email address is kept with the run; Stock Data does not send the sheet.
        </p>
      </CardContent>
    </Card>
  );
};

export default PaySheetCard;
